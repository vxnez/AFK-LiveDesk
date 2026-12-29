use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::model::*;

// ---------------------------------------------------------------------------
// Pure helpers: probes, sanitization, URLs
// ---------------------------------------------------------------------------

pub(crate) fn configured_service_port() -> u16 {
    std::env::var("AFKLIVEDESK_DESKTOP_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(SERVICE_DEFAULT_PORT)
}

pub(crate) fn default_service_url() -> String {
    format!("http://{LOOPBACK_HOST}:{}", configured_service_port())
}

pub(crate) fn service_url(status: &BackendStatus) -> String {
    if status.address.is_empty() {
        default_service_url()
    } else {
        redact_diagnostic_text(&status.address)
    }
}

pub(crate) fn canonical_overlay_url(base: &str, path: &str) -> String {
    format!("{}{}", base.trim_end_matches('/'), path)
}

pub(crate) fn read_u16(bytes: &[u8], offset: usize) -> Option<u16> {
    let slice = bytes.get(offset..offset.checked_add(2)?)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

pub(crate) fn read_u32(bytes: &[u8], offset: usize) -> Option<u32> {
    let slice = bytes.get(offset..offset.checked_add(4)?)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

#[cfg(test)]
pub(crate) fn validate_pe_x64_bytes(bytes: &[u8]) -> bool {
    if bytes.len() < FFMPEG_MINIMUM_SIZE_BYTES as usize {
        return false;
    }
    if bytes.get(0..2) != Some(&b"MZ"[..]) {
        return false;
    }
    let Some(pe_offset) = read_u32(bytes, 0x3c).map(|offset| offset as usize) else {
        return false;
    };
    if pe_offset < 64 || bytes.get(pe_offset..pe_offset.saturating_add(4)) != Some(&b"PE\0\0"[..]) {
        return false;
    }
    let coff = pe_offset + 4;
    if read_u16(bytes, coff) != Some(IMAGE_FILE_MACHINE_AMD64) {
        return false;
    }
    let optional_size = read_u16(bytes, coff + 16).unwrap_or(0);
    if optional_size < 0xf0 {
        return false;
    }
    if read_u16(bytes, coff + 20) != Some(IMAGE_NT_OPTIONAL_HDR64_MAGIC) {
        return false;
    }
    (coff + 20 + usize::from(optional_size)) <= bytes.len()
}

pub(crate) fn validate_pe_x64_file(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() < FFMPEG_MINIMUM_SIZE_BYTES {
        return false;
    }
    let Ok(mut file) = File::open(path) else {
        return false;
    };
    let mut dos_header = [0u8; 64];
    if file.read_exact(&mut dos_header).is_err() || dos_header[0..2] != *b"MZ" {
        return false;
    }
    let Some(pe_offset) = read_u32(&dos_header, 0x3c).map(|offset| offset as usize) else {
        return false;
    };
    if pe_offset < 64 || file.seek(SeekFrom::Start(pe_offset as u64)).is_err() {
        return false;
    }
    let mut pe_header = [0u8; 26];
    if file.read_exact(&mut pe_header).is_err() || pe_header[0..4] != *b"PE\0\0" {
        return false;
    }
    let machine = read_u16(&pe_header, 4);
    let optional_size = read_u16(&pe_header, 20).unwrap_or(0);
    let optional_magic = read_u16(&pe_header, 24);
    let image_end = (pe_offset as u64)
        .checked_add(24)
        .and_then(|offset| offset.checked_add(u64::from(optional_size)));
    machine == Some(IMAGE_FILE_MACHINE_AMD64)
        && optional_size >= 0xf0
        && optional_magic == Some(IMAGE_NT_OPTIONAL_HDR64_MAGIC)
        && image_end.is_some_and(|end| end <= metadata.len())
}

pub(crate) fn validates_sdk_bytes(bytes: &[u8]) -> bool {
    let size = bytes.len() as u64;
    (SDK_MIN_BYTES..=SDK_MAX_BYTES).contains(&size)
        && bytes
            .windows(SDK_MARKER.len())
            .any(|window| window == SDK_MARKER)
}

pub(crate) fn strip_windows_extended_prefix(input: &str) -> String {
    let normalized = input.replace('/', "\\");
    let lower = normalized.to_ascii_lowercase();
    if lower.starts_with(r"\\?\unc\") {
        format!(r"\\{}", &normalized[8..])
    } else if lower.starts_with(r"\\?\") {
        normalized[4..].to_string()
    } else if input.contains('/') {
        input.to_string()
    } else {
        normalized
    }
}

pub(crate) fn redact_user_path(input: &str) -> String {
    let mut text = input.replace(r"\\?\UNC\", r"\\").replace(r"\\?\", "");
    let mut search_from = 0usize;
    loop {
        let lower = text.to_ascii_lowercase();
        let marker = lower.get(search_from..).and_then(|tail| {
            tail.find(r"\users\")
                .map(|index| (search_from + index, 7usize))
                .or_else(|| {
                    tail.find("/users/")
                        .map(|index| (search_from + index, 7usize))
                })
                .or_else(|| {
                    tail.find("/home/")
                        .map(|index| (search_from + index, 6usize))
                })
        });
        let Some((start, prefix_len)) = marker else {
            break;
        };
        let after = start + prefix_len;
        let end = text[after..]
            .find(['\\', '/'])
            .map(|offset| after + offset)
            .unwrap_or(text.len());
        let segment = &text[after..end];
        if segment == "[redacted]" {
            search_from = after + segment.len();
            continue;
        }
        text = format!("{}[redacted]{}", &text[..after], &text[end..]);
        search_from = after + "[redacted]".len();
    }
    text
}

pub(crate) fn redact_sensitive_params(input: &str) -> String {
    fn flush_segment(segment: &str, out: &mut String) {
        let trimmed = segment.trim_start_matches(['?', '&', ' ']);
        if let Some((key, _)) = trimmed.split_once('=') {
            let normalized = key.trim().trim_matches(['"', '\'']).to_ascii_lowercase();
            if SENSITIVE_KEYS
                .iter()
                .any(|sensitive| normalized == *sensitive || normalized.ends_with(sensitive))
            {
                if let Some(eq) = segment.find('=') {
                    out.push_str(&segment[..=eq]);
                    out.push_str("[redacted]");
                    return;
                }
            }
        }
        out.push_str(segment);
    }

    let mut out = String::with_capacity(input.len());
    let mut segment = String::new();
    for ch in input.chars() {
        if matches!(ch, '&' | '?' | ' ' | '\t' | '\n' | '\r' | ';' | ',') {
            flush_segment(&segment, &mut out);
            segment.clear();
            out.push(ch);
        } else {
            segment.push(ch);
        }
    }
    flush_segment(&segment, &mut out);
    out
}

pub(crate) fn redact_diagnostic_text(input: &str) -> String {
    redact_sensitive_params(&redact_user_path(input))
}

pub(crate) fn inspect_ffmpeg() -> ProbeStatus {
    let mut invalid: Option<String> = None;
    for (path, source) in ffmpeg_candidates() {
        if !path.is_file() {
            continue;
        }
        if validate_pe_x64_file(&path) {
            let display = redact_user_path(&strip_windows_extended_prefix(&path.to_string_lossy()));
            return ProbeStatus {
                state: ProbeState::Ready,
                source: source.to_string(),
                detail: format!("PE/x64 verificado · {display}"),
            };
        }
        if invalid.is_none() {
            let display = redact_user_path(&strip_windows_extended_prefix(&path.to_string_lossy()));
            invalid = Some(format!("{source} · {display}"));
        }
    }
    match invalid {
        Some(location) => ProbeStatus {
            state: ProbeState::Invalid,
            source: "ffmpeg.exe".to_string(),
            detail: format!("Archivo no PE/x64: {location}"),
        },
        None => ProbeStatus {
            state: ProbeState::Missing,
            source: "ffmpeg.exe".to_string(),
            detail: "No se encontró ffmpeg.exe en rutas locales.".to_string(),
        },
    }
}

pub(crate) fn ffmpeg_candidates() -> Vec<(PathBuf, &'static str)> {
    let mut candidates = Vec::new();
    if let Ok(executable) = std::env::current_exe() {
        if let Some(directory) = executable.parent() {
            for relative in ["ffmpeg.exe", "vendor/ffmpeg.exe", "resources/ffmpeg.exe"] {
                candidates.push((directory.join(relative), "Junto a la aplicación"));
            }
        }
    }
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_FFMPEG_PATH") {
        let path = PathBuf::from(explicit);
        if !path.as_os_str().is_empty() {
            candidates.push((path, "Variable AFKLIVEDESK_FFMPEG_PATH"));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let local = PathBuf::from(local);
        candidates.push((local.join(r"AFK Live Desk\ffmpeg.exe"), "Instalación local"));
        candidates.push((local.join(r"Microsoft\WinGet\Links\ffmpeg.exe"), "WinGet"));
        candidates.push((local.join(r"scoop\shims\ffmpeg.exe"), "Scoop"));
        candidates.push((local.join(r"Programs\LNV\Stremio-4\ffmpeg.exe"), "Stremio"));
    }
    if let Some(program_data) = std::env::var_os("ProgramData") {
        candidates.push((
            PathBuf::from(program_data).join(r"chocolatey\bin\ffmpeg.exe"),
            "Chocolatey",
        ));
    }
    if let Some(program_files) = std::env::var_os("ProgramFiles") {
        let root = PathBuf::from(program_files);
        candidates.push((root.join(r"Kdenlive\bin\ffmpeg.exe"), "Kdenlive"));
        candidates.push((root.join(r"ffmpeg\bin\ffmpeg.exe"), "Program Files"));
        candidates.push((root.join(r"Gyan\FFmpeg\bin\ffmpeg.exe"), "Gyan"));
    }
    if let Some(path) = std::env::var_os("PATH") {
        for directory in std::env::split_paths(&path) {
            candidates.push((directory.join("ffmpeg.exe"), "PATH del sistema"));
        }
    }
    candidates
}

pub(crate) fn inspect_sdk() -> ProbeStatus {
    let mut candidates: Vec<(PathBuf, &'static str)> = Vec::new();
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_WEBMSSDK_PATH") {
        let path = PathBuf::from(explicit);
        if !path.as_os_str().is_empty() {
            candidates.push((path, "Variable AFKLIVEDESK_WEBMSSDK_PATH"));
        }
    }
    if let Some(appdata) = std::env::var_os("APPDATA") {
        candidates.push((
            PathBuf::from(appdata).join(r"app.afklivedesk.desktop\vendor\webmssdk.js"),
            "Caché local de la app",
        ));
    }
    if let Ok(executable) = std::env::current_exe() {
        if let Some(directory) = executable.parent() {
            candidates.push((directory.join("webmssdk.js"), "Directorio del ejecutable"));
        }
    }
    candidates.push((
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../tauri-desktop/src-tauri/src/tiktok_rtmp/vendor/webmssdk.js"),
        "Vendor de desarrollo",
    ));

    let mut invalid = false;
    for (path, source) in candidates {
        let Ok(metadata) = std::fs::metadata(&path) else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        if !(SDK_MIN_BYTES..=SDK_MAX_BYTES).contains(&metadata.len()) {
            invalid = true;
            continue;
        }
        match std::fs::read(&path) {
            Ok(bytes) if validates_sdk_bytes(&bytes) => {
                return ProbeStatus {
                    state: ProbeState::Ready,
                    source: source.to_string(),
                    detail: format!("Copia local válida · {} bytes", bytes.len()),
                };
            }
            _ => invalid = true,
        }
    }
    if invalid {
        ProbeStatus {
            state: ProbeState::Invalid,
            source: "webmssdk.js".to_string(),
            detail: "Copia local fuera de rango o sin el marcador esperado.".to_string(),
        }
    } else {
        ProbeStatus {
            state: ProbeState::Missing,
            source: "webmssdk.js".to_string(),
            detail: "Sin copia local del SDK en las rutas comprobadas.".to_string(),
        }
    }
}

pub(crate) fn inspect_session() -> ProbeStatus {
    if let Some(appdata) = std::env::var_os("APPDATA") {
        let path = PathBuf::from(appdata).join(r"app.afklivedesk.desktop\cookies.json");
        if let Ok(metadata) = std::fs::metadata(&path) {
            if metadata.is_file() {
                if metadata.len() == 0 {
                    return ProbeStatus {
                        state: ProbeState::Warning,
                        source: "cookies.json".to_string(),
                        detail: "Archivo vacío · los valores nunca se leen ni se muestran."
                            .to_string(),
                    };
                }
                return ProbeStatus {
                    state: ProbeState::Ready,
                    source: "cookies.json".to_string(),
                    detail: format!(
                        "Archivo presente · {} bytes · contenido no leído.",
                        metadata.len()
                    ),
                };
            }
        }
    }
    ProbeStatus {
        state: ProbeState::Missing,
        source: "cookies.json".to_string(),
        detail: "Sin archivo de sesión en los datos de la app.".to_string(),
    }
}

pub(crate) fn log_port_open(port: u16) -> bool {
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    TcpStream::connect_timeout(&address, Duration::from_millis(180)).is_ok()
}

pub(crate) fn build_diagnostics_report(
    status: &BackendStatus,
    dark: bool,
    workspace: Workspace,
) -> String {
    let report = format!(
        "shell=afklivedesk-native-desktop {APP_VERSION}\nworkspace={}\ntheme={}\nservice.address={}\nservice.healthy={}\nrelay.landscape={}:{} listening={}\nrelay.portrait={}:{} listening={}\nffmpeg.state={} source={} detail={}\nsdk.state={} source={} detail={}\nsession.state={} source={} detail={}\n",
        workspace.code(),
        if dark { "dark" } else { "light" },
        service_url(status),
        status.healthy,
        LOOPBACK_HOST,
        LANDSCAPE_PORT,
        status.relay_landscape,
        LOOPBACK_HOST,
        PORTRAIT_PORT,
        status.relay_portrait,
        status.ffmpeg.state.code(),
        status.ffmpeg.source,
        status.ffmpeg.detail,
        status.sdk.state.code(),
        status.sdk.source,
        status.sdk.detail,
        status.session.state.code(),
        status.session.source,
        status.session.detail,
    );
    redact_diagnostic_text(&report)
}

// ---------------------------------------------------------------------------
// Monitor thread and health checks
// ---------------------------------------------------------------------------

pub(crate) fn start_backend_monitor(status: Arc<Mutex<BackendStatus>>) {
    std::thread::spawn(move || {
        let port = configured_service_port();
        let address = SocketAddr::from(([127, 0, 0, 1], port));
        loop {
            let manual_ffmpeg = status
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .ffmpeg_manual_path
                .clone();
            let healthy = check_health(address);
            let relay_landscape = log_port_open(LANDSCAPE_PORT);
            let relay_portrait = log_port_open(PORTRAIT_PORT);
            let ffmpeg = crate::acquisition::inspect_ffmpeg_with_override(manual_ffmpeg.as_deref());
            let sdk = inspect_sdk();
            let session = inspect_session();
            let mut current = status.lock().unwrap_or_else(|error| error.into_inner());
            current.checked = true;
            current.healthy = healthy;
            current.address = format!("http://{address}");
            current.relay_landscape = relay_landscape;
            current.relay_portrait = relay_portrait;
            current.ffmpeg = ffmpeg;
            current.sdk = sdk;
            current.session = session;
            current.ticks = current.ticks.wrapping_add(1);
            drop(current);
            std::thread::sleep(Duration::from_secs(3));
        }
    });
}

pub(crate) fn check_health(address: SocketAddr) -> bool {
    let Ok(mut stream) = TcpStream::connect_timeout(&address, Duration::from_millis(500)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(700)));
    let request =
        format!("GET /api/health HTTP/1.1\r\nHost: {address}\r\nConnection: close\r\n\r\n");
    if stream.write_all(request.as_bytes()).is_err() {
        return false;
    }
    let mut response = [0_u8; 128];
    matches!(
        stream.read(&mut response),
        Ok(length) if String::from_utf8_lossy(&response[..length]).starts_with("HTTP/1.1 200")
            || String::from_utf8_lossy(&response[..length]).starts_with("HTTP/1.0 200")
    )
}
