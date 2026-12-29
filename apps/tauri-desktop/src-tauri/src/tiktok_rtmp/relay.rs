// Local dual-RTMP relay manager for the tiktok_rtmp module (phase 3).
//
// OBS (or any encoder) pushes to a fixed local RTMP listener and ffmpeg copies the
// stream without re-encoding to the TikTok webcast push URLs returned by room/create:
//
//   landscape: rtmp://127.0.0.1:19350/live/landscape  ->  <landscape push url>
//   portrait:  rtmp://127.0.0.1:19351/live/portrait   ->  <portrait push url>  (dual only)
//
// Each relay is one `ffmpeg -listen 1 -i <local> -c copy -f flv <target>` child process
// owned by a supervisor thread inside the RelayManager. stderr is captured through a
// bounded reader and sanitized before it can be shown as a failure detail; stop_all
// stops and joins both supervisors, the Drop impl runs it again as a safety net, and a
// failed second start is rolled back by the command layer in mod.rs.
//
// Privacy rule: push targets embed the stream key, so no RelayError variant or
// RelayFailure detail carries a URL, path or key, spawn() discards stdout/stdin and
// the availability probe discards its output. Nothing here logs anything.

use std::collections::VecDeque;
use std::io::{self, Read, Seek, SeekFrom};
use std::net::{Ipv4Addr, TcpListener};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use serde::Serialize;
use thiserror::Error;

/// Fixed local listener port for the landscape relay.
pub const LANDSCAPE_PORT: u16 = 19350;
/// Fixed local listener port for the portrait relay.
pub const PORTRAIT_PORT: u16 = 19351;
/// Local RTMP url OBS uses for the landscape (main) layout.
pub const LANDSCAPE_LISTEN_URL: &str = "rtmp://127.0.0.1:19350/live/landscape";
/// Local RTMP url OBS uses for the portrait layout (dual streams only).
pub const PORTRAIT_LISTEN_URL: &str = "rtmp://127.0.0.1:19351/live/portrait";
/// Environment variable pointing at the ffmpeg binary. Without it ffmpeg is probed
/// on PATH. Same override style as AFKLIVEDESK_WEBMSSDK_PATH from the signer.
pub const FFMPEG_ENV_VAR: &str = "AFKLIVEDESK_FFMPEG_PATH";

/// How long a resolved ffmpeg path stays valid before probing again. Diagnostics
/// poll every five seconds, so this keeps the `-version` probe out of the hot path.
const FFMPEG_CACHE_TTL: Duration = Duration::from_secs(60);
/// Bound for ffmpeg to bind its local listener after spawn. A child that exits or
/// never opens the port is treated as a failed start.
const RELAY_LISTEN_TIMEOUT: Duration = Duration::from_secs(3);
const RELAY_LISTEN_POLL: Duration = Duration::from_millis(50);
/// Sanitized stderr is shown to the user as a short failure detail, never as a log.
const RELAY_STDERR_MAX_LINE_BYTES: usize = 1024;
const RELAY_STDERR_MAX_LINES: usize = 8;
const RELAY_STDERR_MAX_CHARS: usize = 240;
const RELAY_SUPERVISOR_POLL: Duration = Duration::from_millis(50);
const RELAY_REDACTED: &str = "[redacted]";
/// Minimum bytes a valid PE32+ (x64) image header spans: 64-byte DOS header,
/// 4-byte PE signature, 20-byte COFF header and the 240-byte PE32+ optional
/// header. No real ffmpeg build is near this floor; the old 1 MB floor rejected
/// valid small builds (Kdenlive/Stremio ship ~330-490 KB binaries), and the
/// `-version` probe below is what proves the image actually runs.
const FFMPEG_MINIMUM_SIZE_BYTES: u64 = 64 + 4 + 20 + 0xf0;
const FFMPEG_APP_RELATIVE_PATHS: [&str; 5] = [
    "ffmpeg.exe",
    "ffmpeg",
    "vendor/ffmpeg.exe",
    "resources/ffmpeg.exe",
    "../ffmpeg.exe",
];
const IMAGE_FILE_MACHINE_AMD64: u16 = 0x8664;
const IMAGE_NT_OPTIONAL_HDR64_MAGIC: u16 = 0x20b;

/// Relay lifecycle errors. Same wire shape as SignerError/AuthError/RoomError: a
/// `kind` tag for the frontend plus sanitized Display text. No variant carries a URL,
/// a stream key or a command line.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RelayError {
    #[error("ffmpeg 64-bit no fue encontrado. Reemplaza o vuelve a extraer un binario ffmpeg.exe válido para Windows 64-bit.")]
    FfmpegNotFound,
    #[error("ffmpeg.exe encontrado no es un binario válido de 64-bit. Reemplázalo o vuelve a extraer una compilación ffmpeg.exe x64 válida.")]
    FfmpegInvalid,
    #[error("ffmpeg could not be started: {reason}")]
    SpawnFailed { reason: String },
    #[error("a relay is already running for this layout; stop the stream first")]
    AlreadyRunning,
    #[error("the RTMP push target is missing or malformed")]
    InvalidTarget,
    #[error("the local relay port {port} is already in use; close the other relay or app and try again")]
    PortInUse { port: u16 },
    #[error("ffmpeg stopped before the local relay started listening: {reason}")]
    ExitedEarly { reason: String },
    #[error("ffmpeg did not start listening on the local relay port {port} in time")]
    ListenTimeout { port: u16 },
}

/// Why a relay that had already been started stopped on its own. The detail is a
/// sanitized stderr line (or an exit code fallback) with URLs, paths and the stream
/// key redacted, so it is safe to send to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayFailure {
    pub exit_code: Option<i32>,
    pub detail: String,
}

/// Snapshot of the two relays, safe to send to the frontend.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayStatus {
    pub landscape_active: bool,
    pub portrait_active: bool,
    pub landscape_listen_url: String,
    /// Some while a portrait relay was started (dual layout), None otherwise.
    pub portrait_listen_url: Option<String>,
    /// Last unexpected exit for the landscape relay, cleared on stop/restart.
    pub landscape_failure: Option<RelayFailure>,
    /// Last unexpected exit for the portrait relay, cleared on stop/restart.
    pub portrait_failure: Option<RelayFailure>,
}

/// Build the exact argv (after the program name) of one copy relay. Pure, so unit
/// tests cover both layouts without ffmpeg installed and without any network traffic.
///
/// Stream copy only (`-c copy`): re-encoding would drop frames and drift A/V. The two
/// extra flags are muxer-level and safe for RTMP output, targeting low latency without
/// touching the codec pipeline:
///   - `-flvflags no_duration_filesize` omits the duration/filesize header TikTok's
///     edge re-muxes anyway, so a reconnect never inherits a stale value, and
///   - `-max_muxing_queue_size 4096` absorbs upstream bursts instead of erroring out
///     the relay on a transient interleave gap (which would desync audio and video).
/// Deliberately absent: `-reconnect`/`-rw_timeout` (not supported for RTMP outputs and
/// they kill the listen socket instead of retrying) and any bitrate/scaling flag.
pub fn build_ffmpeg_args(listen_url: &str, target_url: &str) -> Vec<String> {
    vec![
        "-listen".to_string(),
        "1".to_string(),
        "-i".to_string(),
        listen_url.to_string(),
        "-c".to_string(),
        "copy".to_string(),
        "-flvflags".to_string(),
        "no_duration_filesize".to_string(),
        "-max_muxing_queue_size".to_string(),
        "4096".to_string(),
        "-f".to_string(),
        "flv".to_string(),
        target_url.to_string(),
    ]
}

/// Preflight: resolve the ffmpeg binary without spawning a relay. The commands call
/// this before room/create so a missing binary can never leave an orphan TikTok room.
pub fn check_ffmpeg_available() -> Result<(), RelayError> {
    resolve_ffmpeg_program().map(|_program| ())
}

/// Preflight one loopback port by briefly binding it. The listener is closed before
/// returning, so ffmpeg can claim the fixed port immediately afterwards.
pub fn check_port_available(port: u16) -> Result<(), RelayError> {
    match TcpListener::bind((Ipv4Addr::LOCALHOST, port)) {
        Ok(listener) => {
            drop(listener);
            Ok(())
        }
        Err(_) => Err(RelayError::PortInUse { port }),
    }
}

/// Preflight the fixed relay ports before room/create. Portrait is only claimed when
/// the requested layout is dual; landscape is always required.
pub fn check_relay_ports_available(dual_layout: bool) -> Result<(), RelayError> {
    check_port_available(LANDSCAPE_PORT)?;
    if dual_layout {
        check_port_available(PORTRAIT_PORT)?;
    }
    Ok(())
}

fn port_is_listening(port: u16) -> bool {
    TcpListener::bind((Ipv4Addr::LOCALHOST, port)).is_err()
}

/// Validate a push target before handing it to ffmpeg: rtmp(s) scheme, non-empty host
/// and key path, no whitespace or control characters. Kept private: callers only see
/// RelayError::InvalidTarget, never the offending string.
fn is_valid_rtmp_target(url: &str) -> bool {
    let rest = match url
        .strip_prefix("rtmp://")
        .or_else(|| url.strip_prefix("rtmps://"))
    {
        Some(rest) => rest,
        None => return false,
    };
    if rest.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return false;
    }
    let Some((authority, path)) = rest.split_once('/') else {
        return false;
    };
    !authority.is_empty() && !path.is_empty()
}

fn read_u16(bytes: &[u8], offset: usize) -> Option<u16> {
    let slice = bytes.get(offset..offset.checked_add(2)?)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset.checked_add(4)?)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

#[cfg(test)]
fn validate_pe_x64_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < FFMPEG_MINIMUM_SIZE_BYTES as usize {
        return false;
    }
    if bytes.get(0..2) != Some(&b"MZ"[..]) {
        return false;
    }
    let pe_offset = read_u32(bytes, 0x3c).map(|offset| offset as usize);
    let Some(pe_offset) = pe_offset else {
        return false;
    };
    if pe_offset < 64 {
        return false;
    }
    if bytes.get(pe_offset..pe_offset.saturating_add(4)) != Some(&b"PE\0\0"[..]) {
        return false;
    }
    let coff = pe_offset.checked_add(4);
    let Some(coff) = coff else {
        return false;
    };
    if read_u16(bytes, coff) != Some(IMAGE_FILE_MACHINE_AMD64) {
        return false;
    }
    let Some(optional_size_offset) = coff.checked_add(16) else {
        return false;
    };
    let optional_size = read_u16(bytes, optional_size_offset).unwrap_or(0);
    if optional_size < 0xf0 {
        return false;
    }
    let Some(optional) = coff.checked_add(20) else {
        return false;
    };
    if optional.checked_add(usize::from(optional_size)).is_none_or(|end| end > bytes.len()) {
        return false;
    }
    read_u16(bytes, optional) == Some(IMAGE_NT_OPTIONAL_HDR64_MAGIC)
}

fn validate_pe_x64_file(program: &Path) -> bool {
    #[cfg(windows)]
    {
        let Ok(metadata) = std::fs::metadata(program) else {
            return false;
        };
        if !metadata.is_file() || metadata.len() < FFMPEG_MINIMUM_SIZE_BYTES {
            return false;
        }
        let Ok(mut file) = std::fs::File::open(program) else {
            return false;
        };
        let mut dos_header = [0u8; 64];
        if file.read_exact(&mut dos_header).is_err() || dos_header[0..2] != *b"MZ" {
            return false;
        }
        let Some(pe_offset) = read_u32(&dos_header, 0x3c) else {
            return false;
        };
        if pe_offset < 64 {
            return false;
        }
        if file.seek(SeekFrom::Start(u64::from(pe_offset))).is_err() {
            return false;
        }
        let mut pe_header = [0u8; 26];
        if file.read_exact(&mut pe_header).is_err() || pe_header[0..4] != *b"PE\0\0" {
            return false;
        }
        let machine = read_u16(&pe_header, 4);
        let optional_size = read_u16(&pe_header, 20).unwrap_or(0);
        let optional_magic = read_u16(&pe_header, 24);
        let image_end = u64::from(pe_offset)
            .checked_add(24)
            .and_then(|offset| offset.checked_add(u64::from(optional_size)));
        machine == Some(IMAGE_FILE_MACHINE_AMD64)
            && optional_size >= 0xf0
            && optional_magic == Some(IMAGE_NT_OPTIONAL_HDR64_MAGIC)
            && image_end.is_some_and(|end| end <= metadata.len())
    }
    #[cfg(not(windows))]
    {
        let _ = program;
        true
    }
}

/// Strips Win32 extended-length prefixes (`\\?\` and `\\?\UNC\`) and normalizes
/// separators without touching the rest of the path.
fn strip_windows_extended_prefix(path: &str) -> String {
    let normalized = path.replace('/', "\\");
    let lower = normalized.to_ascii_lowercase();
    if lower.starts_with(r"\\?\unc\") {
        format!(r"\\{}", &normalized[8..])
    } else if lower.starts_with(r"\\?\") {
        normalized[4..].to_string()
    } else {
        normalized
    }
}

/// Normalizes a diagnostics path and redacts the Windows account name under
/// `\Users\<name>\`, keeping the rest of the path readable.
pub fn normalize_diagnostic_path(path: &str) -> String {
    let normalized = strip_windows_extended_prefix(path);
    let lower = normalized.to_ascii_lowercase();
    let marker = r"\users\";
    if let Some(marker_index) = lower.find(marker) {
        let after_marker = marker_index + marker.len();
        if let Some(relative) = normalized[after_marker..].find('\\') {
            let end = after_marker + relative;
            return format!(
                "{}\\Users\\[redacted]{}",
                &normalized[..marker_index],
                &normalized[end..]
            );
        }
    }
    normalized
}

/// Compares two Windows paths ignoring case and extended-length prefixes, and
/// falls back to canonicalization when possible. Used only to recognize the
/// local AFK Live Desk ffmpeg candidate, never to display it.
fn windows_paths_match(left: &Path, right: &Path) -> bool {
    let fold = |path: &Path| {
        strip_windows_extended_prefix(&path.to_string_lossy())
            .trim_end_matches('\\')
            .to_lowercase()
    };
    if fold(left) == fold(right) {
        return true;
    }
    match (std::fs::canonicalize(left), std::fs::canonicalize(right)) {
        (Ok(left), Ok(right)) => fold(&left) == fold(&right),
        _ => false,
    }
}

fn redact_diagnostic_text(text: &str) -> String {
    let mut normalized = text.to_string();
    normalized = normalized.replace(r"\\?\UNC\", r"\\");
    normalized = normalized.replace(r"\\?\", "");
    let lower = normalized.to_ascii_lowercase();
    if let Some(marker_index) = lower.find(r"\users\") {
        let after_marker = marker_index + r"\users\".len();
        if let Some(relative) = normalized[after_marker..].find('\\') {
            let end = after_marker + relative;
            normalized = format!(
                "{}\\Users\\[redacted]\\{}",
                &normalized[..marker_index],
                &normalized[end + 1..]
            );
        }
    }
    normalized
}

#[cfg(windows)]
fn quarantine_invalid_local_ffmpeg(program: &Path) -> Option<PathBuf> {
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    quarantine_invalid_local_ffmpeg_under(&local, program)
}

/// Moves a broken `%LOCALAPPDATA%\AFK Live Desk\ffmpeg.exe` into its quarantine
/// folder so the cascade can continue and the invalid file stays available for
/// diagnosis. Never moves any other candidate and never deletes the file.
#[cfg(windows)]
fn quarantine_invalid_local_ffmpeg_under(local: &Path, program: &Path) -> Option<PathBuf> {
    let expected = local.join(r"AFK Live Desk").join("ffmpeg.exe");
    if !windows_paths_match(program, &expected) {
        return None;
    }
    let quarantine_dir = local.join(r"AFK Live Desk").join("quarantine");
    std::fs::create_dir_all(&quarantine_dir).ok()?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    for attempt in 0..1000u32 {
        let name = if attempt == 0 {
            format!("ffmpeg-invalid-{stamp}.exe")
        } else {
            format!("ffmpeg-invalid-{stamp}-{attempt}.exe")
        };
        let target = quarantine_dir.join(name);
        if target.exists() {
            continue;
        }
        match std::fs::rename(program, &target) {
            Ok(()) => return Some(target),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(_) => return None,
        }
    }
    None
}

/// Resolve the ffmpeg program. Precedence: the bundled resource next to the
/// executable (the Windows Tauri resource dir is the executable directory), an
/// explicit AFKLIVEDESK_FFMPEG_PATH file, PATH, and known local/third-party
/// installations. Every ffmpeg is probed with `-version` and all stdio is
/// discarded so probe output cannot reach the app logs.
///
/// The old lookup was `AFKLIVEDESK_FFMPEG_PATH` else PATH, and it stopped on the first
/// answer: a set-but-wrong variable returned FfmpegNotFound without ever trying PATH,
/// and on a machine where ffmpeg is not on PATH at all (the measured case here: only
/// Kdenlive and Stremio ship one) the relays could never start. The scan now continues
/// through all candidates: bundled binary, variable, PATH, known third-party installs.
fn collect_ffmpeg_package_candidates(root: &std::path::Path, depth: usize, out: &mut Vec<PathBuf>) {
    if depth == 0 {
        return;
    }
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_ffmpeg_package_candidates(&path, depth - 1, out);
        } else if path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case("ffmpeg.exe"))
        {
            out.push(path);
        }
    }
}

fn ffmpeg_candidates() -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    // 1. Bundled resource next to the executable (Windows Tauri resource_dir).
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for rel in FFMPEG_APP_RELATIVE_PATHS {
                candidates.push(dir.join(rel));
            }
        }
    }
    // 2. Explicit override.
    if let Some(from_env) = std::env::var_os(FFMPEG_ENV_VAR) {
        let path = PathBuf::from(&from_env);
        if !path.as_os_str().is_empty() {
            candidates.push(path);
        }
    }
    // 3. PATH, then local and known third-party installations.
    candidates.push(PathBuf::from(FFMPEG_PATH_NAME));
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        candidates.push(local.join(r"AFK Live Desk").join("ffmpeg.exe"));
        candidates.push(local.join(r"Microsoft\WinGet\Links\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\shims\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\apps\ffmpeg\current\bin\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\persist\ffmpeg\bin\ffmpeg.exe"));
        let winget_packages = local.join(r"Microsoft\WinGet\Packages");
        collect_ffmpeg_package_candidates(&winget_packages, 4, &mut candidates);
        candidates.push(
            local
                .join("Programs")
                .join("LNV")
                .join("Stremio-4")
                .join("ffmpeg.exe"),
        );
    }
    if let Some(program_data) = std::env::var_os("ProgramData") {
        candidates.push(
            PathBuf::from(program_data)
                .join(r"chocolatey\bin\ffmpeg.exe"),
        );
    }
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        let program_files = PathBuf::from(program_files);
        candidates.push(program_files.join(r"Kdenlive\bin\ffmpeg.exe"));
        candidates.push(program_files.join(r"ffmpeg\bin\ffmpeg.exe"));
        candidates.push(program_files.join(r"Gyan\FFmpeg\bin\ffmpeg.exe"));
    }
    if let Some(program_files_x86) = std::env::var_os("ProgramFiles(x86)") {
        candidates.push(
            PathBuf::from(program_files_x86)
                .join(r"ffmpeg\bin\ffmpeg.exe"),
        );
    }
    candidates
}

const FFMPEG_PATH_NAME: &str = "ffmpeg";

/// Windows: ffmpeg is a console binary, so spawning it from the GUI shell makes a black
/// window flash on screen (CREATE_NO_WINDOW suppresses that). No-op elsewhere.
#[cfg(windows)]
fn hide_child_window(command: &mut Command) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    command.creation_flags(CREATE_NO_WINDOW);
}

#[cfg(not(windows))]
fn hide_child_window(_command: &mut Command) {}

/// PATH probe: a bare name is only usable if it is a valid PE/x64 image and
/// `ffmpeg -version` succeeds. Every PATH entry is tried so a corrupt or broken
/// copy earlier on PATH does not hide a working one later.
fn find_ffmpeg_on_path() -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    let executable = if cfg!(windows) { "ffmpeg.exe" } else { "ffmpeg" };
    for directory in std::env::split_paths(&path) {
        let candidate = directory.join(executable);
        if candidate.is_file() && ffmpeg_runs_at(&candidate) {
            return Some(candidate);
        }
    }
    None
}

/// Executability probe for an explicit path: a file that cannot run `-version` is skipped.
fn ffmpeg_runs_at(program: &std::path::Path) -> bool {
    if !validate_pe_x64_file(program) {
        return false;
    }
    let mut command = Command::new(program);
    command
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_child_window(&mut command);
    command.status().is_ok_and(|status| status.success())
}

#[derive(Clone)]
struct ResolvedFfmpeg {
    program: PathBuf,
    label: &'static str,
}

#[derive(Clone)]
enum CachedResolution {
    Found(ResolvedFfmpeg),
    Missing,
    Invalid,
}

struct FfmpegCacheEntry {
    resolution: CachedResolution,
    validated_at: Instant,
}

static FFMPEG_CACHE: OnceLock<Mutex<Option<FfmpegCacheEntry>>> = OnceLock::new();

fn ffmpeg_cache() -> &'static Mutex<Option<FfmpegCacheEntry>> {
    FFMPEG_CACHE.get_or_init(|| Mutex::new(None))
}

/// Clear the short-lived resolution cache (used when a cached binary vanishes).
pub fn invalidate_ffmpeg_cache() {
    *ffmpeg_cache()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}

fn ffmpeg_candidate_label(candidate: &Path) -> &'static str {
    if candidate
        .parent()
        .is_some_and(|parent| parent.as_os_str().is_empty())
    {
        return "PATH del sistema";
    }
    if std::env::var_os(FFMPEG_ENV_VAR).is_some_and(|value| PathBuf::from(value) == candidate) {
        return "variable de entorno";
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for rel in FFMPEG_APP_RELATIVE_PATHS {
                if candidate == dir.join(rel) {
                    return "junto a la aplicación";
                }
            }
        }
    }
    "instalación local"
}

fn resolve_ffmpeg_uncached() -> Result<ResolvedFfmpeg, RelayError> {
    let mut invalid_found = false;
    for candidate in ffmpeg_candidates() {
        if candidate.as_os_str().is_empty() {
            continue;
        }
        if candidate.file_name().map(|n| n == FFMPEG_PATH_NAME) == Some(true)
            && candidate.parent().is_some_and(|p| p.as_os_str().is_empty())
        {
            if let Some(program) = find_ffmpeg_on_path() {
                return Ok(ResolvedFfmpeg {
                    label: ffmpeg_candidate_label(&candidate),
                    program,
                });
            }
            continue;
        }
        if candidate.is_file() {
            if validate_pe_x64_file(&candidate) && ffmpeg_runs_at(&candidate) {
                return Ok(ResolvedFfmpeg {
                    label: ffmpeg_candidate_label(&candidate),
                    program: candidate,
                });
            }
            invalid_found = true;
            #[cfg(windows)]
            quarantine_invalid_local_ffmpeg(&candidate);
        }
    }
    if invalid_found {
        Err(RelayError::FfmpegInvalid)
    } else {
        Err(RelayError::FfmpegNotFound)
    }
}

fn resolve_ffmpeg() -> Result<ResolvedFfmpeg, RelayError> {
    let now = Instant::now();
    {
        let guard = ffmpeg_cache()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(entry) = guard.as_ref() {
            if now.duration_since(entry.validated_at) < FFMPEG_CACHE_TTL {
                return match &entry.resolution {
                    CachedResolution::Found(resolved) => Ok(resolved.clone()),
                    CachedResolution::Missing => Err(RelayError::FfmpegNotFound),
                    CachedResolution::Invalid => Err(RelayError::FfmpegInvalid),
                };
            }
        }
    }
    let resolution = match resolve_ffmpeg_uncached() {
        Ok(resolved) => CachedResolution::Found(resolved),
        Err(RelayError::FfmpegNotFound) => CachedResolution::Missing,
        Err(RelayError::FfmpegInvalid) => CachedResolution::Invalid,
        Err(other) => return Err(other),
    };
    {
        let mut guard = ffmpeg_cache()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        *guard = Some(FfmpegCacheEntry {
            resolution: resolution.clone(),
            validated_at: now,
        });
    }
    match resolution {
        CachedResolution::Found(resolved) => Ok(resolved),
        CachedResolution::Missing => Err(RelayError::FfmpegNotFound),
        CachedResolution::Invalid => Err(RelayError::FfmpegInvalid),
    }
}

fn resolve_ffmpeg_program() -> Result<PathBuf, RelayError> {
    resolve_ffmpeg().map(|resolved| resolved.program)
}

/// The ffmpeg that the relays would use, for the diagnostics panel. A path only: never
/// command lines, output or credentials.
pub fn ffmpeg_path() -> Option<PathBuf> {
    resolve_ffmpeg_program().ok()
}

/// Sanitized origin label for the diagnostics panel. It never includes a local user
/// path, only which lookup source produced the binary.
pub fn ffmpeg_label() -> Option<String> {
    resolve_ffmpeg()
        .ok()
        .map(|resolved| resolved.label.to_string())
}

/// Machine-readable resolution state for diagnostics: "found", "invalid" or "missing".
pub fn ffmpeg_status() -> &'static str {
    match resolve_ffmpeg() {
        Ok(_) => "found",
        Err(RelayError::FfmpegInvalid) => "invalid",
        Err(_) => "missing",
    }
}

/// Sanitized resolution error for diagnostics, if the ffmpeg lookup failed.
pub fn ffmpeg_error() -> Option<String> {
    resolve_ffmpeg().err().map(|error| error.to_string())
}

/// Sanitized resolved path for diagnostics: extended-length prefixes are stripped
/// and the Windows account name is replaced with [redacted].
pub fn ffmpeg_diagnostic_path() -> Option<String> {
    ffmpeg_path().map(|path| normalize_diagnostic_path(&path.to_string_lossy()))
}

fn wait_until_listening(
    child: &mut Child,
    port: u16,
    timeout: Duration,
) -> Result<(), RelayError> {
    let deadline = Instant::now() + timeout;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return Err(RelayError::ExitedEarly {
                    reason: format!("exit code {}", status.code().unwrap_or(-1)),
                });
            }
            Ok(None) => {}
            Err(_) => {
                return Err(RelayError::ExitedEarly {
                    reason: "process status unavailable".to_string(),
                });
            }
        }
        if port_is_listening(port) {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(RelayError::ListenTimeout { port });
        }
        std::thread::sleep(RELAY_LISTEN_POLL);
    }
}

/// Map a spawn failure to a sanitized error. Only the io::ErrorKind is kept: the OS
/// message could echo the program path, and the kind is enough to tell a vanished
/// binary from a permissions problem.
fn spawn_error(error: io::Error) -> RelayError {
    match error.kind() {
        io::ErrorKind::NotFound => RelayError::FfmpegNotFound,
        io::ErrorKind::PermissionDenied => RelayError::SpawnFailed {
            reason: "the ffmpeg binary could not be executed (permission denied)".to_string(),
        },
        other => RelayError::SpawnFailed {
            reason: format!("operating system reported {:?}", other),
        },
    }
}

/// Values that must never survive sanitization of an ffmpeg stderr line.
struct StderrSecrets {
    listen_url: String,
    target_url: String,
    key: Option<String>,
}

impl StderrSecrets {
    fn from_targets(listen_url: &str, target_url: &str) -> Self {
        let key = target_url
            .rsplit('/')
            .next()
            .map(str::trim)
            .filter(|key| !key.is_empty())
            .map(ToOwned::to_owned);
        Self {
            listen_url: listen_url.to_string(),
            target_url: target_url.to_string(),
            key,
        }
    }

    fn matches(&self, token: &str) -> bool {
        if token.contains(&self.listen_url) || token.contains(&self.target_url) {
            return true;
        }
        match self.key.as_deref() {
            Some(key) => token == key || (key.len() >= 4 && token.contains(key)),
            None => false,
        }
    }
}

fn truncate_chars(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    text.chars().take(max).collect()
}

/// Removes ANSI escape sequences and turns control characters into spaces so a
/// captured line is plain single-line text.
fn strip_terminal_controls(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch == '\u{1b}' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for next in chars.by_ref() {
                    if ('@'..='~').contains(&next) {
                        break;
                    }
                }
            } else {
                chars.next();
            }
            continue;
        }
        if ch.is_control() {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    out
}

fn looks_like_windows_path(token: &str) -> bool {
    let bytes = token.as_bytes();
    if bytes.len() < 3 {
        return false;
    }
    let slash = |byte: u8| byte == b'\\' || byte == b'/';
    if bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && slash(bytes[2]) {
        return true;
    }
    for index in 1..bytes.len().saturating_sub(2) {
        if bytes[index].is_ascii_alphabetic()
            && bytes[index + 1] == b':'
            && slash(bytes[index + 2])
            && !bytes[index - 1].is_ascii_alphabetic()
        {
            return true;
        }
    }
    false
}

/// Reduces one stderr line to a short, safe token sequence: controls are stripped,
/// URLs, local paths and the stream key become `[redacted]`, and the result is capped.
fn sanitize_stderr_line(line: &str, secrets: &StderrSecrets) -> String {
    let cleaned = strip_terminal_controls(&redact_diagnostic_text(line));
    let mut tokens = Vec::new();
    let mut redact_next = false;
    for raw in cleaned.split_whitespace() {
        let probe = raw.trim_matches(|ch: char| {
            matches!(
                ch,
                '\'' | '"' | '`' | '(' | ')' | '[' | ']' | '{' | '}' | ',' | ';' | ':' | '.' | '!'
                    | '?'
            )
        });
        let is_bearer = probe.eq_ignore_ascii_case("bearer");
        let credential = redact_next || looks_like_credential_assignment(probe);
        redact_next = is_bearer;
        let redacted = probe.is_empty()
            || probe.contains("://")
            || raw.contains("://")
            || looks_like_windows_path(probe)
            || probe.starts_with("\\\\")
            || probe.starts_with('/')
            || credential
            || secrets.matches(probe)
            || secrets.matches(raw);
        if redacted {
            tokens.push(RELAY_REDACTED);
        } else {
            tokens.push(raw);
        }
    }
    truncate_chars(&tokens.join(" "), RELAY_STDERR_MAX_CHARS)
}

fn looks_like_credential_assignment(token: &str) -> bool {
    let Some(separator) = token.find(|ch| ch == '=' || ch == ':') else {
        return false;
    };
    let (name, value) = token.split_at(separator);
    let value = &value[1..];
    if value.is_empty() {
        return false;
    }
    matches!(
        name.trim_matches(|ch: char| ch == '"' || ch == '\'').to_ascii_lowercase().as_str(),
        "cookie"
            | "cookies"
            | "set-cookie"
            | "authorization"
            | "token"
            | "access_token"
            | "sessionid"
            | "sid_tt"
            | "stream_key"
            | "stream-key"
    )
}

fn push_stderr_line(
    raw: &[u8],
    secrets: &StderrSecrets,
    lines: &Arc<Mutex<VecDeque<String>>>,
) {
    let text = String::from_utf8_lossy(raw);
    let sanitized = sanitize_stderr_line(&text, secrets);
    if sanitized.is_empty() {
        return;
    }
    let mut guard = lines
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if guard.len() >= RELAY_STDERR_MAX_LINES {
        guard.pop_front();
    }
    guard.push_back(sanitized);
}

/// Reads stderr as lines, discarding any line longer than the raw byte cap so a
/// noisy or hostile child cannot grow memory or flood the ring.
fn read_stderr_lines(
    mut reader: impl Read,
    secrets: &StderrSecrets,
    lines: &Arc<Mutex<VecDeque<String>>>,
) {
    let mut buffer = [0u8; 512];
    let mut current: Vec<u8> = Vec::new();
    let mut overflow = false;
    loop {
        let read = match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => count,
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(_) => break,
        };
        for &byte in &buffer[..read] {
            if byte == b'\n' || byte == b'\r' {
                if !overflow && !current.is_empty() {
                    push_stderr_line(&current, secrets, lines);
                }
                current.clear();
                overflow = false;
                continue;
            }
            if overflow {
                continue;
            }
            if current.len() >= RELAY_STDERR_MAX_LINE_BYTES {
                overflow = true;
                current.clear();
                continue;
            }
            current.push(byte);
        }
    }
    if !overflow && !current.is_empty() {
        push_stderr_line(&current, secrets, lines);
    }
}

/// Background reader for a relay's stderr pipe. Holds the last sanitized lines in a
/// bounded ring; finish() joins the reader after the pipe closes.
struct StderrCapture {
    lines: Arc<Mutex<VecDeque<String>>>,
    handle: Option<JoinHandle<()>>,
}

impl StderrCapture {
    fn spawn(
        stderr: impl Read + Send + 'static,
        secrets: StderrSecrets,
    ) -> io::Result<Self> {
        let lines = Arc::new(Mutex::new(VecDeque::new()));
        let thread_lines = Arc::clone(&lines);
        let handle = std::thread::Builder::new()
            .name("relay-stderr".to_string())
            .spawn(move || read_stderr_lines(stderr, &secrets, &thread_lines))?;
        Ok(Self {
            lines,
            handle: Some(handle),
        })
    }

    fn last_line(&self) -> Option<String> {
        self.lines
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .back()
            .cloned()
    }

    fn finish(&mut self) {
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

/// Adds the last sanitized stderr line to an early-exit reason. Listen timeouts keep
/// their original shape; only the process-exit failure carries output detail.
fn attach_startup_detail(error: RelayError, detail: Option<String>) -> RelayError {
    match (error, detail) {
        (RelayError::ExitedEarly { reason }, Some(line)) if !line.trim().is_empty() => {
            RelayError::ExitedEarly {
                reason: truncate_chars(
                    &format!("{reason}: {}", line.trim()),
                    RELAY_STDERR_MAX_CHARS * 2,
                ),
            }
        }
        (error, _) => error,
    }
}

#[derive(Default)]
struct RelayRuntimeState {
    running: bool,
    failure: Option<RelayFailure>,
}

/// Shared state between a relay supervisor thread and the manager slot.
struct RelayRuntime {
    state: Mutex<RelayRuntimeState>,
    stop_requested: AtomicBool,
}

impl RelayRuntime {
    fn new() -> Self {
        Self {
            state: Mutex::new(RelayRuntimeState {
                running: true,
                failure: None,
            }),
            stop_requested: AtomicBool::new(false),
        }
    }

    fn request_stop(&self) {
        self.stop_requested.store(true, Ordering::SeqCst);
    }

    fn is_running(&self) -> bool {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .running
    }

    fn failure(&self) -> Option<RelayFailure> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .failure
            .clone()
    }

    fn mark_stopped(&self) {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .running = false;
    }

    fn mark_failed(&self, failure: RelayFailure) {
        let mut state = self
            .state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        state.running = false;
        state.failure = Some(failure);
    }
}

/// Child process plus its stderr capture. Dropping it guarantees kill/wait/join, so a
/// failed supervisor spawn never leaks a process or a reader thread.
struct SupervisedChild {
    child: Child,
    stderr: StderrCapture,
}

impl SupervisedChild {
    fn stop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.stderr.finish();
    }
}

impl Drop for SupervisedChild {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
        self.stderr.finish();
    }
}

fn spawn_supervisor(
    slot_name: &str,
    mut supervised: SupervisedChild,
    runtime: Arc<RelayRuntime>,
) -> io::Result<JoinHandle<()>> {
    std::thread::Builder::new()
        .name(slot_name.to_string())
        .spawn(move || loop {
            if runtime.stop_requested.load(Ordering::SeqCst) {
                supervised.stop();
                runtime.mark_stopped();
                return;
            }
            match supervised.child.try_wait() {
                Ok(Some(status)) => {
                    supervised.stderr.finish();
                    let exit_code = status.code();
                    let detail = supervised.stderr.last_line().unwrap_or_else(|| {
                        format!("exit code {}", exit_code.unwrap_or(-1))
                    });
                    runtime.mark_failed(RelayFailure { exit_code, detail });
                    return;
                }
                Ok(None) => {}
                Err(_) => {
                    supervised.stop();
                    let detail = supervised
                        .stderr
                        .last_line()
                        .unwrap_or_else(|| "process status unavailable".to_string());
                    runtime.mark_failed(RelayFailure {
                        exit_code: None,
                        detail,
                    });
                    return;
                }
            }
            std::thread::sleep(RELAY_SUPERVISOR_POLL);
        })
}

struct SupervisedRelay {
    runtime: Arc<RelayRuntime>,
    join: Option<JoinHandle<()>>,
}

impl SupervisedRelay {
    fn is_running(&self) -> bool {
        self.runtime.is_running()
    }

    fn finish(&mut self) -> Option<RelayFailure> {
        if let Some(handle) = self.join.take() {
            let _ = handle.join();
        }
        self.runtime.failure()
    }

    fn stop(&mut self) -> bool {
        let was_running = self.runtime.is_running();
        self.runtime.request_stop();
        let failure = self.finish();
        was_running && failure.is_none()
    }
}

#[derive(Default)]
struct RelaySlot {
    relay: Option<SupervisedRelay>,
    failure: Option<RelayFailure>,
}

impl RelaySlot {
    /// Collects a failed supervisor and returns whether the relay is still running.
    fn refresh(&mut self) -> bool {
        let finished = self
            .relay
            .as_ref()
            .is_some_and(|relay| !relay.is_running());
        if finished {
            if let Some(mut relay) = self.relay.take() {
                if let Some(failure) = relay.finish() {
                    self.failure = Some(failure);
                }
            }
        }
        self.relay
            .as_ref()
            .is_some_and(|relay| relay.is_running())
    }

    fn stop(&mut self) -> usize {
        self.failure = None;
        match self.relay.take() {
            Some(mut relay) => usize::from(relay.stop()),
            None => 0,
        }
    }
}

/// Owns the two supervised ffmpeg copy-relay child processes. A child has exactly one
/// owner, so the manager is not Clone by design. Every method is safe from any state:
/// starting a live layout returns AlreadyRunning, stopping an empty manager is a no-op.
#[derive(Default)]
pub struct RelayManager {
    landscape: RelaySlot,
    portrait: RelaySlot,
}

impl RelayManager {
    /// Start the landscape relay, re-forwarding everything pushed to
    /// LANDSCAPE_LISTEN_URL into `target_url`.
    pub fn start_landscape(&mut self, target_url: &str) -> Result<(), RelayError> {
        Self::start_slot(
            &mut self.landscape,
            LANDSCAPE_LISTEN_URL,
            target_url,
            LANDSCAPE_PORT,
        )
    }

    /// Start the portrait relay (dual layout only), re-forwarding everything pushed
    /// to PORTRAIT_LISTEN_URL into `target_url`.
    pub fn start_portrait(&mut self, target_url: &str) -> Result<(), RelayError> {
        Self::start_slot(
            &mut self.portrait,
            PORTRAIT_LISTEN_URL,
            target_url,
            PORTRAIT_PORT,
        )
    }

    /// Stop and join both relay supervisors. Returns how many were actually running.
    /// Calling it repeatedly is fine and the manager stays usable afterwards.
    pub fn stop_all(&mut self) -> usize {
        self.landscape.stop() + self.portrait.stop()
    }

    /// Current snapshot. A relay that exited on its own is collected here with its
    /// sanitized failure detail, so the status reflects reality and not just handles.
    pub fn status(&mut self) -> RelayStatus {
        let landscape_active = self.landscape.refresh();
        let portrait_active = self.portrait.refresh();
        RelayStatus {
            landscape_active,
            portrait_active,
            landscape_listen_url: LANDSCAPE_LISTEN_URL.to_string(),
            portrait_listen_url: portrait_active.then(|| PORTRAIT_LISTEN_URL.to_string()),
            landscape_failure: self.landscape.failure.clone(),
            portrait_failure: self.portrait.failure.clone(),
        }
    }

    /// Shared start path for both layouts: reject a live relay, clear a previous
    /// failure, resolve and validate, then spawn with piped stderr and verify the child
    /// opens the fixed local port before handing it to the supervisor thread.
    fn start_slot(
        slot: &mut RelaySlot,
        listen_url: &str,
        target_url: &str,
        port: u16,
    ) -> Result<(), RelayError> {
        if slot.refresh() {
            return Err(RelayError::AlreadyRunning);
        }
        slot.failure = None;
        let program = resolve_ffmpeg_program()?;
        if !is_valid_rtmp_target(target_url) {
            return Err(RelayError::InvalidTarget);
        }
        check_port_available(port)?;
        let secrets = StderrSecrets::from_targets(listen_url, target_url);
        let mut command = Command::new(program);
        command
            .args(build_ffmpeg_args(listen_url, target_url))
            // stdout/stderr: ffmpeg prints the push target (stream key included) in its
            // banner and logs, so output is never forwarded to app logs. stderr goes to
            // the sanitizer; stdout/stdin stay null.
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_child_window(&mut command);
        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                invalidate_ffmpeg_cache();
                return Err(spawn_error(error));
            }
        };
        let Some(stderr_pipe) = child.stderr.take() else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(RelayError::SpawnFailed {
                reason: "the relay error stream could not be captured".to_string(),
            });
        };
        let mut capture = match StderrCapture::spawn(stderr_pipe, secrets) {
            Ok(capture) => capture,
            Err(_) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(RelayError::SpawnFailed {
                    reason: "the relay error reader could not be started".to_string(),
                });
            }
        };
        if let Err(error) = wait_until_listening(&mut child, port, RELAY_LISTEN_TIMEOUT) {
            let _ = child.kill();
            let _ = child.wait();
            capture.finish();
            return Err(attach_startup_detail(error, capture.last_line()));
        }
        let runtime = Arc::new(RelayRuntime::new());
        let supervised = SupervisedChild {
            child,
            stderr: capture,
        };
        let slot_name = if port == LANDSCAPE_PORT {
            "relay-landscape"
        } else {
            "relay-portrait"
        };
        let join = match spawn_supervisor(slot_name, supervised, Arc::clone(&runtime)) {
            Ok(join) => join,
            Err(_) => {
                return Err(RelayError::SpawnFailed {
                    reason: "the relay supervisor could not be started".to_string(),
                });
            }
        };
        slot.relay = Some(SupervisedRelay {
            runtime,
            join: Some(join),
        });
        Ok(())
    }
}

impl Drop for RelayManager {
    fn drop(&mut self) {
        // Backstop for every teardown path: if a manager is dropped while relays are
        // still running (state replaced, app exiting), stop and join them here.
        self.stop_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LANDSCAPE_TARGET: &str = "rtmp://p11-webcast.example.com/stream-010/land-key-1";
    const PORTRAIT_TARGET: &str = "rtmp://p11-webcast.example.com/stream-020/port-key-2";

    fn synthetic_pe_x64(machine: u16, size: usize) -> Vec<u8> {
        let mut bytes = vec![0u8; size];
        bytes[0..2].copy_from_slice(b"MZ");
        bytes[0x3c..0x40].copy_from_slice(&64u32.to_le_bytes());
        bytes[64..68].copy_from_slice(b"PE\0\0");
        let coff = 68;
        bytes[coff..coff + 2].copy_from_slice(&machine.to_le_bytes());
        bytes[coff + 16..coff + 18].copy_from_slice(&240u16.to_le_bytes());
        bytes[coff + 20..coff + 22].copy_from_slice(&IMAGE_NT_OPTIONAL_HDR64_MAGIC.to_le_bytes());
        bytes
    }

    #[test]
    fn pe_gate_rejects_zero_byte_truncated_html_and_non_x64() {
        assert!(!validate_pe_x64_bytes(&[]), "zero-byte binary accepted");
        assert!(
            !validate_pe_x64_bytes(&synthetic_pe_x64(
                IMAGE_FILE_MACHINE_AMD64,
                FFMPEG_MINIMUM_SIZE_BYTES as usize - 1
            )),
            "truncated binary accepted"
        );
        assert!(
            !validate_pe_x64_bytes(b"<html>not a binary"),
            "HTML stub accepted"
        );
        assert!(
            !validate_pe_x64_bytes(&synthetic_pe_x64(
                0x014c,
                FFMPEG_MINIMUM_SIZE_BYTES as usize
            )),
            "x86 binary accepted"
        );
        assert!(
            validate_pe_x64_bytes(&synthetic_pe_x64(
                IMAGE_FILE_MACHINE_AMD64,
                FFMPEG_MINIMUM_SIZE_BYTES as usize
            )),
            "valid synthetic x64 PE rejected"
        );
    }

    #[test]
    fn small_valid_pe_x64_build_below_one_megabyte_is_accepted() {
        // Kdenlive/Stremio ship valid x64 ffmpeg binaries under 1 MB; the header
        // gate must not reject them before the -version probe runs.
        let small_build = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 332_264);
        assert!(
            validate_pe_x64_bytes(&small_build),
            "valid 332 KB x64 PE rejected"
        );
        assert!(validate_pe_x64_bytes(&synthetic_pe_x64(
            IMAGE_FILE_MACHINE_AMD64,
            487_955
        )));
    }

    #[test]
    fn pe_gate_rejects_malformed_headers_and_truncated_optional_data() {
        let mut bad_signature = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        bad_signature[64..68].copy_from_slice(b"PX\0\0");
        assert!(!validate_pe_x64_bytes(&bad_signature), "bad PE signature");

        let mut bad_magic = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        bad_magic[88..90].copy_from_slice(&0x010bu16.to_le_bytes());
        assert!(!validate_pe_x64_bytes(&bad_magic), "PE32 magic accepted");

        let mut short_optional = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        short_optional[84..86].copy_from_slice(&0x00efu16.to_le_bytes());
        assert!(
            !validate_pe_x64_bytes(&short_optional),
            "short optional header accepted"
        );

        let mut low_pe_offset = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        low_pe_offset[0x3c..0x40].copy_from_slice(&32u32.to_le_bytes());
        assert!(
            !validate_pe_x64_bytes(&low_pe_offset),
            "PE overlapping DOS header accepted"
        );

        let mut huge_pe_offset = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        huge_pe_offset[0x3c..0x40].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(
            !validate_pe_x64_bytes(&huge_pe_offset),
            "out-of-range PE offset accepted"
        );

        let mut clipped_optional = synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 1024);
        clipped_optional.truncate(300);
        assert!(
            !validate_pe_x64_bytes(&clipped_optional),
            "optional header past EOF accepted"
        );
    }

    #[cfg(windows)]
    #[test]
    fn pe_file_validator_accepts_small_x64_build_and_rejects_lfs_pointer() {
        let root =
            std::env::temp_dir().join(format!("afklivedesk-pe-file-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("temp dir");
        let valid = root.join("valid-small.exe");
        std::fs::write(
            &valid,
            synthetic_pe_x64(IMAGE_FILE_MACHINE_AMD64, 332_264),
        )
        .expect("write valid fixture");
        let lfs_pointer = root.join("lfs-ffmpeg.exe");
        std::fs::write(
            &lfs_pointer,
            "version https://git-lfs.github.com/spec/v1\noid sha256:abc\nsize 231078400\n",
        )
        .expect("write LFS fixture");
        let x86 = root.join("x86.exe");
        std::fs::write(&x86, synthetic_pe_x64(0x014c, 1024)).expect("write x86 fixture");
        assert!(validate_pe_x64_file(&valid));
        assert!(!validate_pe_x64_file(&lfs_pointer));
        assert!(!validate_pe_x64_file(&x86));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[cfg(windows)]
    #[test]
    fn invalid_local_ffmpeg_is_quarantined_preserving_content() {
        let root =
            std::env::temp_dir().join(format!("afklivedesk-quarantine-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let local = root.join("local");
        let app_dir = local.join("AFK Live Desk");
        std::fs::create_dir_all(&app_dir).expect("app dir");
        let program = app_dir.join("ffmpeg.exe");
        std::fs::write(&program, b"not a valid PE").expect("write invalid ffmpeg");
        let extended = PathBuf::from(format!(r"\\?\{}", program.display()));
        assert!(!validate_pe_x64_file(&extended));
        let moved = quarantine_invalid_local_ffmpeg_under(&local, &extended)
            .expect("invalid local ffmpeg moved to quarantine");
        assert!(!program.exists());
        assert!(moved.is_file());
        assert_eq!(std::fs::read(&moved).expect("read quarantined"), b"not a valid PE");
        assert!(moved.starts_with(local.join(r"AFK Live Desk").join("quarantine")));

        let other = root.join("other-ffmpeg.exe");
        std::fs::write(&other, b"not local").expect("write other");
        assert!(quarantine_invalid_local_ffmpeg_under(&local, &other).is_none());
        assert!(other.exists(), "non-local candidate must not be moved");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn extended_windows_paths_are_normalized_and_redacted() {
        assert_eq!(
            normalize_diagnostic_path(r"\\?\C:\Users\alice\AppData\Local\AFK Live Desk\ffmpeg.exe"),
            r"C:\Users\[redacted]\AppData\Local\AFK Live Desk\ffmpeg.exe"
        );
        assert_eq!(
            normalize_diagnostic_path(r"\\?\UNC\server\share\ffmpeg.exe"),
            r"\\server\share\ffmpeg.exe"
        );
        assert!(windows_paths_match(
            Path::new(r"\\?\C:\Users\alice\AppData\Local\AFK Live Desk\ffmpeg.exe"),
            Path::new(r"c:\users\ALICE\appdata\local\AFK Live Desk\FFMPEG.EXE"),
        ));
        assert!(!windows_paths_match(
            Path::new(r"C:\Users\alice\AppData\Local\AFK Live Desk\ffmpeg.exe"),
            Path::new(r"C:\Users\alice\AppData\Local\Other\ffmpeg.exe"),
        ));
        let redacted = redact_diagnostic_text(
            r"\\?\C:\Users\alice\AppData\Local\AFK Live Desk\ffmpeg.exe rtmp://host/live/stream-key cookie=secret",
        );
        assert!(redacted.contains(r"C:\Users\[redacted]"), "got {redacted}");
        assert!(!redacted.contains("alice"));
        assert!(redacted.contains("rtmp://"));
    }

    #[test]
    fn build_ffmpeg_args_landscape_is_pure_copy() {
        let args = build_ffmpeg_args(LANDSCAPE_LISTEN_URL, LANDSCAPE_TARGET);
        assert_eq!(args.len(), 13);
        assert_eq!(
            args.join(" "),
            format!(
                "-listen 1 -i {} -c copy -flvflags no_duration_filesize \
                 -max_muxing_queue_size 4096 -f flv {}",
                LANDSCAPE_LISTEN_URL, LANDSCAPE_TARGET
            )
        );
        // Fixed landscape port, no transcode flags beyond -c copy.
        assert!(args.contains(&"-c".to_string()));
        assert!(args.contains(&"copy".to_string()));
        assert!(!args
            .iter()
            .any(|arg| arg.starts_with('-') && arg.contains("b:v")));
    }

    #[test]
    fn build_ffmpeg_args_stays_reconnect_safe_for_rtmp() {
        // Flags TikTok's RTMP edge does not tolerate (and that would kill the listen
        // socket instead of retrying) must never appear; the copy pipeline must neither
        // rescale nor retime.
        let args = build_ffmpeg_args(LANDSCAPE_LISTEN_URL, LANDSCAPE_TARGET);
        for banned in [
            "-reconnect",
            "-rw_timeout",
            "-timeout",
            "-vsync",
            "-fps_mode",
            "-vf",
            "-s",
        ] {
            assert!(!args.contains(&banned.to_string()), "found {banned}");
        }
        // Muxer-level flags come before the output target, after the codec copy.
        let copy_at = args.iter().position(|a| a == "copy").expect("-c copy");
        let flv_flag_at = args
            .iter()
            .position(|a| a == "-flvflags")
            .expect("no_duration_filesize set");
        let target_at = args.len() - 1;
        assert!(copy_at < flv_flag_at && flv_flag_at < target_at);
    }

    #[test]
    fn build_ffmpeg_args_portrait_uses_the_second_port() {
        let args = build_ffmpeg_args(PORTRAIT_LISTEN_URL, PORTRAIT_TARGET);
        assert_eq!(args[3], PORTRAIT_LISTEN_URL);
        assert!(args[3].contains("19351"));
        assert_eq!(args[12], PORTRAIT_TARGET);
        assert!(PORTRAIT_LISTEN_URL.contains(&PORTRAIT_PORT.to_string()));
        assert!(LANDSCAPE_LISTEN_URL.contains(&LANDSCAPE_PORT.to_string()));
    }

    #[test]
    fn target_validation_rejects_everything_unusable() {
        assert!(is_valid_rtmp_target(LANDSCAPE_TARGET));
        assert!(is_valid_rtmp_target("rtmps://host/app/key"));
        assert!(!is_valid_rtmp_target("https://host/app/key"));
        assert!(!is_valid_rtmp_target("rtmp://host"));
        assert!(!is_valid_rtmp_target("rtmp://host/"));
        assert!(!is_valid_rtmp_target("rtmp:///app/key"));
        assert!(!is_valid_rtmp_target("rtmp://host/app key"));
        assert!(!is_valid_rtmp_target(""));
    }

    #[test]
    fn fresh_manager_is_idle_and_stop_is_idempotent() {
        let mut manager = RelayManager::default();
        let status = manager.status();
        assert!(!status.landscape_active);
        assert!(!status.portrait_active);
        assert_eq!(status.landscape_listen_url, LANDSCAPE_LISTEN_URL);
        assert_eq!(status.portrait_listen_url, None);
        assert_eq!(manager.stop_all(), 0);
        assert_eq!(manager.stop_all(), 0);
    }

    #[test]
    fn status_serializes_as_camel_case() {
        let mut manager = RelayManager::default();
        let value = serde_json::to_value(manager.status()).unwrap();
        assert_eq!(value["landscapeActive"], false);
        assert_eq!(value["portraitActive"], false);
        assert_eq!(value["landscapeListenUrl"], LANDSCAPE_LISTEN_URL);
        assert_eq!(value["portraitListenUrl"], serde_json::Value::Null);
        assert_eq!(value["landscapeFailure"], serde_json::Value::Null);
        assert_eq!(value["portraitFailure"], serde_json::Value::Null);
    }

    /// The relays die before any network call when ffmpeg cannot be resolved, so
    /// the candidate list must cover an app-bundled binary, PATH and the known
    /// third-party installs on this platform.
    #[test]
    fn ffmpeg_candidates_cover_the_app_folder_and_path() {
        let candidates = ffmpeg_candidates();
        assert!(!candidates.is_empty());
        // Bundled candidate next to the executable comes first.
        let exe_dir = std::env::current_exe()
            .expect("current exe")
            .parent()
            .map(Path::to_path_buf);
        if let Some(dir) = exe_dir {
            assert_eq!(candidates[0], dir.join("ffmpeg.exe"));
        }
        // Bare PATH entry: file_name is ffmpeg and it has no parent directory.
        let path_index = candidates
            .iter()
            .position(|path| {
                path.file_name().map(|name| name == FFMPEG_PATH_NAME) == Some(true)
                    && path.parent().map(|parent| parent.as_os_str().is_empty()) == Some(true)
            })
            .expect("PATH candidate");
        // The explicit environment override, when set, is considered before PATH.
        if let Some(from_env) = std::env::var_os(FFMPEG_ENV_VAR) {
            let env_path = PathBuf::from(from_env);
            let env_index = candidates
                .iter()
                .position(|path| path == &env_path)
                .expect("env candidate");
            assert!(env_index > 0 && env_index < path_index);
        }
        // Next to the executable, under the names the bundler can produce.
        let names: Vec<String> = candidates
            .iter()
            .filter(|path| path.parent().is_some_and(|p| !p.as_os_str().is_empty()))
            .map(|path| {
                path.file_name()
                    .map(|name| name.to_string_lossy().to_lowercase())
                    .unwrap_or_default()
            })
            .collect();
        assert!(
            names
                .iter()
                .any(|name| name == "ffmpeg.exe" || name == "ffmpeg"),
            "an app-local ffmpeg candidate is expected, got {names:?}"
        );
        // A candidate list never contains an empty path.
        assert!(candidates.iter().all(|path| !path.as_os_str().is_empty()));
    }

    #[test]
    fn ffmpeg_path_is_a_resolved_binary_or_none() {
        // Never mutates the environment: the other tests in this module run in
        // parallel and would race on AFKLIVEDESK_FFMPEG_PATH.
        if let Some(program) = ffmpeg_path() {
            assert!(!program.as_os_str().is_empty());
            assert!(check_ffmpeg_available().is_ok());
        } else {
            assert!(matches!(
                check_ffmpeg_available(),
                Err(RelayError::FfmpegNotFound)
            ));
        }
    }

    #[test]
    fn error_kinds_are_tagged_and_never_leak_urls() {
        let cases = [
            RelayError::FfmpegNotFound,
            RelayError::FfmpegInvalid,
            RelayError::AlreadyRunning,
            RelayError::InvalidTarget,
            RelayError::SpawnFailed {
                reason: "permission denied".to_string(),
            },
            RelayError::PortInUse {
                port: LANDSCAPE_PORT,
            },
            RelayError::ExitedEarly {
                reason: "exit code 1".to_string(),
            },
            RelayError::ListenTimeout {
                port: PORTRAIT_PORT,
            },
        ];
        let kinds: Vec<String> = cases
            .iter()
            .map(|error| {
                let value = serde_json::to_value(error).unwrap();
                value["kind"].as_str().expect("kind tag").to_string()
            })
            .collect();
        assert_eq!(
            kinds,
            [
                "ffmpeg_not_found",
                "ffmpeg_invalid",
                "already_running",
                "invalid_target",
                "spawn_failed",
                "port_in_use",
                "exited_early",
                "listen_timeout"
            ]
        );

        let serialized = serde_json::to_string(&cases).unwrap();
        assert!(!serialized.contains("rtmp"));
        assert!(!serialized.contains("key"));
    }

    #[test]
    fn port_preflight_detects_an_occupied_loopback_port() {
        let listener =
            std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).expect("bind test port");
        let port = listener.local_addr().expect("local addr").port();
        assert!(matches!(
            check_port_available(port),
            Err(RelayError::PortInUse { port: reported }) if reported == port
        ));
        drop(listener);
        assert!(check_port_available(port).is_ok());
    }

    #[test]
    fn early_exit_is_detected_without_leaking_the_command() {
        let listener =
            std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).expect("bind test port");
        let port = listener.local_addr().expect("local addr").port();
        drop(listener);
        #[cfg(windows)]
        let mut child = {
            let mut command = Command::new("cmd");
            command.args(["/C", "exit", "7"]);
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("spawn helper process")
        };
        #[cfg(not(windows))]
        let mut child = {
            let mut command = Command::new("sh");
            command.args(["-c", "exit 7"]);
            command
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .expect("spawn helper process")
        };
        let error = wait_until_listening(&mut child, port, Duration::from_secs(2))
            .expect_err("exited process must be detected");
        assert!(matches!(error, RelayError::ExitedEarly { .. }));
        let _ = child.wait();
        let serialized = serde_json::to_string(&error).unwrap();
        assert!(serialized.contains("\"kind\":\"exited_early\""));
        for banned in ["cmd", "sh", "rtmp", "key", "http"] {
            assert!(!serialized.contains(banned), "leaked {banned}");
        }
    }

    #[test]
    fn ffmpeg_label_never_exposes_a_local_path() {
        if let Some(label) = ffmpeg_label() {
            assert!(!label.contains(':'));
            assert!(!label.contains('/'));
            assert!(!label.contains('\\'));
            assert!(matches!(
                label.as_str(),
                "PATH del sistema"
                    | "variable de entorno"
                    | "junto a la aplicación"
                    | "instalación local"
            ));
        }
    }

    const SECRET_TARGET: &str =
        "rtmp://p11-webcast.example.com/stream-010/super-secret-key-123";

    fn free_loopback_port() -> u16 {
        let listener =
            std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).expect("bind test port");
        let port = listener.local_addr().expect("local addr").port();
        drop(listener);
        port
    }

    fn spawn_stderr_exit_fixture() -> Child {
        #[cfg(windows)]
        let mut command = {
            let mut command = Command::new("cmd");
            command.args([
                "/C",
                r#"echo Output #0, flv, to 'rtmp://p11-webcast.example.com/stream-010/super-secret-key-123' C:\Users\alice\ffmpeg.log 1>&2 & exit /b 3"#,
            ]);
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            let mut command = Command::new("sh");
            command.args([
                "-c",
                r#"printf '%s\n' "Output #0, flv, to 'rtmp://p11-webcast.example.com/stream-010/super-secret-key-123' C:\Users\alice\ffmpeg.log" >&2; exit 3"#,
            ]);
            command
        };
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_child_window(&mut command);
        command.spawn().expect("spawn stderr fixture")
    }

    fn attach_test_capture(child: &mut Child, secrets: StderrSecrets) -> StderrCapture {
        let pipe = child.stderr.take().expect("stderr pipe");
        StderrCapture::spawn(pipe, secrets).expect("start stderr reader")
    }

    #[test]
    fn stderr_sanitizer_redacts_urls_paths_keys_and_controls() {
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let line = format!(
            "\u{1b}[31mOutput #0\u{1b}[0m, flv, to '{SECRET_TARGET}' super-secret-key-123 C:\\Users\\alice\\ffmpeg.log \\\\server\\share /home/alice/x rtmp://other.example/live/key https://example.com/a"
        );
        let sanitized = sanitize_stderr_line(&line, &secrets);
        assert!(sanitized.contains("Output #0"), "got {sanitized}");
        assert!(sanitized.contains(RELAY_REDACTED), "got {sanitized}");
        assert!(sanitized.chars().count() <= RELAY_STDERR_MAX_CHARS);
        assert!(!sanitized.contains('\u{1b}'));
        for banned in [
            "rtmp", "http", "secret", "Users", "alice", "server", "home", "key",
        ] {
            assert!(
                !sanitized.contains(banned),
                "leaked {banned} in {sanitized}"
            );
        }
        let credential_line =
            sanitize_stderr_line("cookie=COOKIE_SECRET Authorization: Bearer TOKEN_SECRET", &secrets);
        assert!(!credential_line.contains("COOKIE_SECRET"), "{credential_line}");
        assert!(!credential_line.contains("TOKEN_SECRET"), "{credential_line}");
        assert_eq!(
            sanitize_stderr_line("Error\tat\r\nline\u{0}two", &secrets),
            "Error at line two"
        );
    }

    #[test]
    fn stderr_sanitizer_caps_line_length_and_ring_is_bounded() {
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let long = format!("word {}", "x".repeat(400));
        let sanitized = sanitize_stderr_line(&long, &secrets);
        assert!(sanitized.chars().count() <= RELAY_STDERR_MAX_CHARS);

        let lines = Arc::new(Mutex::new(VecDeque::new()));
        for index in 0..(RELAY_STDERR_MAX_LINES + 4) {
            push_stderr_line(format!("line-{index}").as_bytes(), &secrets, &lines);
        }
        let guard = lines.lock().unwrap();
        assert_eq!(guard.len(), RELAY_STDERR_MAX_LINES);
        assert_eq!(guard.front().map(String::as_str), Some("line-4"));
        assert_eq!(
            guard.back().expect("back line"),
            &format!("line-{}", RELAY_STDERR_MAX_LINES + 3)
        );
    }

    #[test]
    fn stderr_reader_discards_oversized_lines_and_keeps_last_sanitized() {
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let mut payload = Vec::new();
        payload.extend(std::iter::repeat(b'x').take(RELAY_STDERR_MAX_LINE_BYTES + 1));
        payload.extend_from_slice(
            b"\nwarning: rtmp://leak.example/live/secret-key\nsecond line\r\n",
        );
        let lines = Arc::new(Mutex::new(VecDeque::new()));
        read_stderr_lines(io::Cursor::new(payload), &secrets, &lines);
        let guard = lines.lock().unwrap();
        assert_eq!(guard.len(), 2, "got {guard:?}");
        assert!(guard[0].contains("warning:"));
        assert!(!guard[0].contains("rtmp"));
        assert_eq!(guard[1], "second line");
    }

    #[test]
    fn supervisor_reports_sanitized_failure_when_relay_exits() {
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let mut child = spawn_stderr_exit_fixture();
        let capture = attach_test_capture(&mut child, secrets);
        let runtime = Arc::new(RelayRuntime::new());
        let join = spawn_supervisor(
            "relay-test-failure",
            SupervisedChild {
                child,
                stderr: capture,
            },
            Arc::clone(&runtime),
        )
        .expect("spawn supervisor");
        let mut manager = RelayManager::default();
        manager.landscape.relay = Some(SupervisedRelay {
            runtime,
            join: Some(join),
        });

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut status = manager.status();
        while status.landscape_failure.is_none() && Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(20));
            status = manager.status();
        }
        assert!(!status.landscape_active);
        assert!(!status.portrait_active);
        let failure = status
            .landscape_failure
            .as_ref()
            .expect("failure must be collected");
        assert_eq!(failure.exit_code, Some(3));
        assert!(failure.detail.contains(RELAY_REDACTED), "got {}", failure.detail);
        for banned in ["rtmp", "secret", "Users", "alice", "key"] {
            assert!(
                !failure.detail.contains(banned),
                "leaked {banned} in {}",
                failure.detail
            );
        }
        let value = serde_json::to_value(&status).unwrap();
        assert_eq!(value["landscapeFailure"]["exitCode"].as_i64(), Some(3));
        assert_eq!(value["portraitFailure"], serde_json::Value::Null);
        assert_eq!(manager.stop_all(), 0);
        assert!(manager.status().landscape_failure.is_none());
    }

    #[test]
    fn exited_early_capture_keeps_only_sanitized_stderr() {
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let port = free_loopback_port();
        let mut child = spawn_stderr_exit_fixture();
        let mut capture = attach_test_capture(&mut child, secrets);
        let error = wait_until_listening(&mut child, port, Duration::from_secs(2))
            .expect_err("exited process must be detected");
        let _ = child.kill();
        let _ = child.wait();
        capture.finish();
        let with_detail = attach_startup_detail(error, capture.last_line());
        let serialized = serde_json::to_string(&with_detail).unwrap();
        assert!(serialized.contains("\"kind\":\"exited_early\""));
        assert!(serialized.contains(RELAY_REDACTED), "got {serialized}");
        for banned in ["rtmp", "secret", "Users", "alice", "key"] {
            assert!(!serialized.contains(banned), "leaked {banned}");
        }
        let timeout = attach_startup_detail(
            RelayError::ListenTimeout { port },
            Some("ignored".to_string()),
        );
        assert!(matches!(timeout, RelayError::ListenTimeout { port: p } if p == port));
    }

    #[test]
    fn supervisor_stops_a_live_relay_cleanly() {
        #[cfg(windows)]
        let mut command = {
            let mut command = Command::new("ping");
            command.args(["-n", "30", "127.0.0.1"]);
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            let mut command = Command::new("sleep");
            command.arg("30");
            command
        };
        command
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        hide_child_window(&mut command);
        let mut child = command.spawn().expect("spawn sleeping fixture");
        let secrets = StderrSecrets::from_targets(LANDSCAPE_LISTEN_URL, SECRET_TARGET);
        let capture = attach_test_capture(&mut child, secrets);
        let runtime = Arc::new(RelayRuntime::new());
        let join = spawn_supervisor(
            "relay-test-stop",
            SupervisedChild {
                child,
                stderr: capture,
            },
            Arc::clone(&runtime),
        )
        .expect("spawn supervisor");
        let mut manager = RelayManager::default();
        manager.landscape.relay = Some(SupervisedRelay {
            runtime,
            join: Some(join),
        });
        let status = manager.status();
        assert!(status.landscape_active);
        assert!(status.landscape_failure.is_none());
        assert_eq!(manager.stop_all(), 1);
        let status = manager.status();
        assert!(!status.landscape_active);
        assert!(status.landscape_failure.is_none());
        assert_eq!(manager.stop_all(), 0);
    }
}
