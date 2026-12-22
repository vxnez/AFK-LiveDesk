// Local dual-RTMP relay manager for the tiktok_rtmp module (phase 3).
//
// OBS (or any encoder) pushes to a fixed local RTMP listener and ffmpeg copies the
// stream without re-encoding to the TikTok webcast push URLs returned by room/create:
//
//   landscape: rtmp://127.0.0.1:19350/live/landscape  ->  <landscape push url>
//   portrait:  rtmp://127.0.0.1:19351/live/portrait   ->  <portrait push url>  (dual only)
//
// Each relay is one `ffmpeg -listen 1 -i <local> -c copy -f flv <target>` child process
// with its stdio discarded, owned by the RelayManager. stop_all kills and reaps both
// children, the Drop impl runs it again as a safety net, and a failed second start is
// rolled back by the command layer in mod.rs.
//
// Privacy rule: push targets embed the stream key, so no RelayError variant carries a
// URL, spawn() uses null stdio (ffmpeg prints the target in its banner otherwise) and
// the availability probe discards its output. Nothing here logs anything.

use std::io;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};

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

/// Relay lifecycle errors. Same wire shape as SignerError/AuthError/RoomError: a
/// `kind` tag for the frontend plus sanitized Display text. No variant carries a URL,
/// a stream key or a command line.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RelayError {
    #[error("ffmpeg was not found. Install it or set AFKLIVEDESK_FFMPEG_PATH to its absolute path.")]
    FfmpegNotFound,
    #[error("ffmpeg could not be started: {reason}")]
    SpawnFailed { reason: String },
    #[error("a relay is already running for this layout; stop the stream first")]
    AlreadyRunning,
    #[error("the RTMP push target is missing or malformed")]
    InvalidTarget,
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

/// Resolve the ffmpeg program. Precedence: an explicit AFKLIVEDESK_FFMPEG_PATH file,
/// otherwise a `ffmpeg -version` probe on PATH with all stdio discarded so the probe
/// output cannot reach the app logs.
/// Every place ffmpeg is looked for, in priority order.
///
/// The old lookup was `AFKLIVEDESK_FFMPEG_PATH` else PATH, and it stopped on the first
/// answer: a set-but-wrong variable returned FfmpegNotFound without ever trying PATH,
/// and on a machine where ffmpeg is not on PATH at all (the measured case here: only
/// Kdenlive and Stremio ship one) the relays could never start. The scan now continues
/// through all candidates: variable, binary next to the app, PATH, known third-party
/// installs.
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
    if let Some(from_env) = std::env::var_os(FFMPEG_ENV_VAR) {
        let path = PathBuf::from(&from_env);
        if !path.as_os_str().is_empty() {
            candidates.push(path);
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            for rel in [
                "ffmpeg.exe",
                "ffmpeg",
                "vendor/ffmpeg.exe",
                "resources/ffmpeg.exe",
                "../ffmpeg.exe",
            ] {
                candidates.push(dir.join(rel));
            }
        }
    }
    candidates.push(PathBuf::from(FFMPEG_PATH_NAME));
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        candidates.push(local.join(r"Microsoft\WinGet\Links\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\shims\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\apps\ffmpeg\current\bin\ffmpeg.exe"));
        candidates.push(local.join(r"scoop\persist\ffmpeg\bin\ffmpeg.exe"));
        let winget_packages = local.join(r"Microsoft\WinGet\Packages");
        collect_ffmpeg_package_candidates(&winget_packages, 3, &mut candidates);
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

/// PATH probe: a bare name is only usable if it actually runs.
fn ffmpeg_runs_on_path() -> bool {
    ffmpeg_runs_at(std::path::Path::new(FFMPEG_PATH_NAME))
}

/// Executability probe for an explicit path: a file that cannot run `-version` is skipped.
fn ffmpeg_runs_at(program: &std::path::Path) -> bool {
    let mut command = Command::new(program);
    command
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    hide_child_window(&mut command);
    command.status().is_ok_and(|status| status.success())
}

fn resolve_ffmpeg_program() -> Result<PathBuf, RelayError> {
    for candidate in ffmpeg_candidates() {
        if candidate.as_os_str().is_empty() {
            continue;
        }
        if candidate.file_name().map(|n| n == FFMPEG_PATH_NAME) == Some(true)
            && candidate.parent().is_some_and(|p| p.as_os_str().is_empty())
        {
            if ffmpeg_runs_on_path() {
                return Ok(candidate);
            }
            continue;
        }
        if candidate.is_file() && ffmpeg_runs_at(&candidate) {
            return Ok(candidate);
        }
    }
    Err(RelayError::FfmpegNotFound)
}

/// The ffmpeg that the relays would use, for the diagnostics panel. A path only: never
/// command lines, output or credentials.
pub fn ffmpeg_path() -> Option<PathBuf> {
    resolve_ffmpeg_program().ok()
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

/// Owns the two ffmpeg copy-relay child processes. A child has exactly one owner, so
/// the manager is not Clone by design. Every method is safe from any state: starting
/// a live layout returns AlreadyRunning, stopping an empty manager is a no-op.
#[derive(Default)]
pub struct RelayManager {
    landscape: Option<Child>,
    portrait: Option<Child>,
}

impl RelayManager {
    /// Start the landscape relay, re-forwarding everything pushed to
    /// LANDSCAPE_LISTEN_URL into `target_url`.
    pub fn start_landscape(&mut self, target_url: &str) -> Result<(), RelayError> {
        Self::start_slot(&mut self.landscape, LANDSCAPE_LISTEN_URL, target_url)
    }

    /// Start the portrait relay (dual layout only), re-forwarding everything pushed
    /// to PORTRAIT_LISTEN_URL into `target_url`.
    pub fn start_portrait(&mut self, target_url: &str) -> Result<(), RelayError> {
        Self::start_slot(&mut self.portrait, PORTRAIT_LISTEN_URL, target_url)
    }

    /// Kill and reap both children. Returns how many were actually running. Calling
    /// it repeatedly is fine and the manager stays usable afterwards.
    pub fn stop_all(&mut self) -> usize {
        let mut stopped = 0usize;
        for slot in [&mut self.landscape, &mut self.portrait] {
            if let Some(mut child) = slot.take() {
                let running = matches!(child.try_wait(), Ok(None));
                if running {
                    let _ = child.kill();
                }
                // Always wait(): reaps the child so no zombie is left behind.
                let _ = child.wait();
                if running {
                    stopped += 1;
                }
            }
        }
        stopped
    }

    /// Current snapshot. Children that exited on their own (ffmpeg fails when the
    /// local port is busy or when the push is rejected) are detected and reaped here,
    /// so the status reflects reality and not just the handles.
    pub fn status(&mut self) -> RelayStatus {
        self.reap_finished();
        RelayStatus {
            landscape_active: self.landscape.is_some(),
            portrait_active: self.portrait.is_some(),
            landscape_listen_url: LANDSCAPE_LISTEN_URL.to_string(),
            portrait_listen_url: self
                .portrait
                .as_ref()
                .map(|_child| PORTRAIT_LISTEN_URL.to_string()),
        }
    }

    fn reap_finished(&mut self) {
        for slot in [&mut self.landscape, &mut self.portrait] {
            let finished = slot
                .as_mut()
                .is_some_and(|child| matches!(child.try_wait(), Ok(Some(_)) | Err(_)));
            if finished {
                if let Some(mut child) = slot.take() {
                    let _ = child.wait();
                }
            }
        }
    }

    /// Shared start path for both layouts: reject a live relay, reap a dead handle,
    /// resolve and validate, then spawn with null stdio.
    fn start_slot(
        slot: &mut Option<Child>,
        listen_url: &str,
        target_url: &str,
    ) -> Result<(), RelayError> {
        let running = slot
            .as_mut()
            .is_some_and(|child| matches!(child.try_wait(), Ok(None)));
        if running {
            return Err(RelayError::AlreadyRunning);
        }
        // Replace a finished handle: wait() reaps it before the new child arrives.
        if let Some(mut child) = slot.take() {
            let _ = child.wait();
        }
        let program = resolve_ffmpeg_program()?;
        if !is_valid_rtmp_target(target_url) {
            return Err(RelayError::InvalidTarget);
        }
        let mut command = Command::new(program);
        command
            .args(build_ffmpeg_args(listen_url, target_url))
            // Null stdio: ffmpeg prints the push target (stream key included) in its
            // banner, so nothing from the child may reach the app logs.
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        hide_child_window(&mut command);
        let child = command.spawn().map_err(spawn_error)?;
        *slot = Some(child);
        Ok(())
    }
}

impl Drop for RelayManager {
    fn drop(&mut self) {
        // Backstop for every teardown path: if a manager is dropped while relays are
        // still running (state replaced, app exiting), kill and reap them here.
        self.stop_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LANDSCAPE_TARGET: &str = "rtmp://p11-webcast.example.com/stream-010/land-key-1";
    const PORTRAIT_TARGET: &str = "rtmp://p11-webcast.example.com/stream-020/port-key-2";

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
    }

    /// The relays die before any network call when ffmpeg cannot be resolved, so
    /// the candidate list must cover an app-bundled binary, PATH and the known
    /// third-party installs on this platform.
    #[test]
    fn ffmpeg_candidates_cover_the_app_folder_and_path() {
        let candidates = ffmpeg_candidates();
        assert!(!candidates.is_empty());
        // Bare PATH entry: file_name is ffmpeg and it has no parent directory.
        assert!(candidates.iter().any(|path| {
            path.file_name().map(|name| name == FFMPEG_PATH_NAME) == Some(true)
                && path.parent().map(|parent| parent.as_os_str().is_empty()) == Some(true)
        }));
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
            RelayError::AlreadyRunning,
            RelayError::InvalidTarget,
            RelayError::SpawnFailed {
                reason: "permission denied".to_string(),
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
                "already_running",
                "invalid_target",
                "spawn_failed"
            ]
        );

        let serialized = serde_json::to_string(&cases).unwrap();
        assert!(!serialized.contains("rtmp"));
        assert!(!serialized.contains("key"));
    }
}
