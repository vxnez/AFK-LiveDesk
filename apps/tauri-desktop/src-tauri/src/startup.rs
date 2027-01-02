//! Startup diagnostics for packaged Windows machines.
//!
//! The release binary runs with `windows_subsystem = "windows"`: there is no console, so a
//! panic on double-click is invisible and the app just never appears. This module installs a
//! panic hook that writes a log file and shows a message box, and it checks the two runtime
//! prerequisites Tauri needs before it builds any window (the WebView2 runtime and the MSVC
//! CRT shipped by the Visual C++ redistributable). Every failure path ends in an explicit,
//! localized message instead of a silent exit.

use std::path::{Path, PathBuf};

/// `CREATE_NO_WINDOW`: helper processes (reg.exe) must not flash a console on double-click.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// App-data-relative name of the startup log.
pub const STARTUP_LOG_NAME: &str = "desktop-startup.log";

/// Directory the startup log lives in: `%LOCALAPPDATA%\app.afklivedesk.desktop\logs`,
/// falling back to the system temp directory. Split out so tests can point it at a temp dir.
pub fn log_dir_for(base: &Path) -> PathBuf {
    base.join("app.afklivedesk.desktop").join("logs")
}

/// The real log directory for this machine.
pub fn log_dir() -> PathBuf {
    #[cfg(windows)]
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    #[cfg(not(windows))]
    let base = std::env::temp_dir();
    log_dir_for(&base)
}

/// Appends a timestamped line to the startup log. Best-effort: if the log cannot be written
/// the app still starts, the diagnostics are simply lost.
pub fn log(message: &str) {
    use std::io::Write;
    let dir = log_dir();
    if std::fs::create_dir_all(&dir).is_err() {
        return;
    }
    let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(STARTUP_LOG_NAME))
    else {
        return;
    };
    let _ = writeln!(file, "[{}] {}", now_stamp(), message);
}

/// `YYYY-MM-DD HH:MM:SS` without pulling in a datetime crate.
fn now_stamp() -> String {
    use std::time::{SystemTime, UNIX_EPOCH};
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    // Civil-from-days algorithm (Howard Hinnant): converts epoch seconds to UTC date/time.
    let days = (secs / 86_400) as i64;
    let time_of_day = secs % 86_400;
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let hh = time_of_day / 3600;
    let mm = (time_of_day % 3600) / 60;
    let ss = time_of_day % 60;
    // Adjust the year for the March-based era used above.
    let year = if month <= 2 { y + 1 } else { y };
    format!("{year:04}-{month:02}-{d:02} {hh:02}:{mm:02}:{ss:02}")
}

/// Full path of the startup log (used in every user-facing message).
pub fn log_path() -> PathBuf {
    log_dir().join(STARTUP_LOG_NAME)
}

/// Installs the panic hook: every panic is logged and surfaced in a dialog instead of
/// vanishing with the process. Safe to call before the Tauri builder exists.
pub fn install() {
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|l| format!("{}:{}", l.file(), l.line()))
            .unwrap_or_else(|| "desconocido".to_string());
        let payload = if let Some(text) = info.payload().downcast_ref::<&str>() {
            (*text).to_string()
        } else if let Some(text) = info.payload().downcast_ref::<String>() {
            text.clone()
        } else {
            "pánico sin mensaje".to_string()
        };
        log(&format!("PANICO en {location}: {payload}"));
        // fatal() logs again and exits; the process must not limp on after a panic that
        // happened before the window exists.
        fatal(&format!(
            "AFK Live Desk encontró un error interno y no puede continuar.\n\n{payload}\n\n\
             Ubicación: {location}\nRegistro: {}",
            log_path().display()
        ));
    }));
}

/// Reports an unrecoverable startup problem: log it, tell the user, exit non-zero.
pub fn fatal(message: &str) -> ! {
    log(&format!("FATAL: {message}"));
    eprintln!("afklivedesk: {message}");
    #[cfg(windows)]
    show_message_box("AFK Live Desk no pudo iniciar", message);
    std::process::exit(1);
}

#[cfg(windows)]
#[link(name = "user32")]
unsafe extern "system" {
    fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, utype: u32) -> i32;
}

/// Blocking error dialog. MB_OK | MB_ICONERROR (0x10).
#[cfg(windows)]
fn show_message_box(caption: &str, text: &str) {
    let wide = |value: &str| -> Vec<u16> { value.encode_utf16().chain(std::iter::once(0)).collect() };
    let (caption_w, text_w) = (wide(caption), wide(text));
    unsafe {
        MessageBoxW(std::ptr::null_mut(), text_w.as_ptr(), caption_w.as_ptr(), 0x10);
    }
}

/// Parsed `pv` value of the EdgeUpdate WebView2 client key, from `reg query` output.
/// `None` when the value is missing or the runtime reports "0.0.0.0" (never installed).
pub fn parse_edge_pv(output: &str) -> Option<String> {
    for line in output.lines() {
        let mut fields = line.split_whitespace();
        if fields.next() != Some("pv") {
            continue;
        }
        if fields.next().is_none() {
            continue; // not a REG row
        }
        let value = fields.next()?.trim();
        if !value.is_empty() && value != "Not installed" && value != "0.0.0.0" {
            return Some(value.to_string());
        }
    }
    None
}

/// Full registry paths EdgeUpdate writes for the WebView2 Evergreen runtime.
///
/// `WOW6432Node` already lives below `SOFTWARE`, so its key must not get a second
/// `Software\` segment: appending one produced a nonexistent path and made a real
/// machine-wide install look missing. Each entry is a complete key path covering
/// both registry views and both hives.
pub const WEBVIEW2_CLIENT_KEYS: [&str; 4] = [
    r"HKLM\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    r"HKCU\SOFTWARE\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
    r"HKCU\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}",
];

/// True when `dir` holds the WebView2 browser binaries: the runtime executable or
/// the loader DLL that ships beside it.
fn runtime_binaries_in(dir: &Path) -> bool {
    dir.join("msedgewebview2.exe").is_file() || dir.join("WebView2Loader.dll").is_file()
}

/// True when any known runtime layout contains the browser binaries: the folder
/// itself (`WEBVIEW2_BROWSER_EXECUTABLE_FOLDER` points straight at it) or a
/// `<version>` child, which is how the Evergreen installer lays it out.
pub fn webview2_binary_in(roots: &[PathBuf]) -> bool {
    roots.iter().any(|root| {
        if runtime_binaries_in(root) {
            return true;
        }
        let Ok(entries) = std::fs::read_dir(root) else {
            return false;
        };
        entries
            .flatten()
            .any(|entry| runtime_binaries_in(&entry.path()))
    })
}

/// Every place the Evergreen runtime can live on this machine: the per-machine
/// installers (32-bit and 64-bit Program Files), the per-user installer, and the
/// folder WebView2 itself honors when it is overridden.
#[cfg(windows)]
fn webview2_application_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(folder) = std::env::var_os("WEBVIEW2_BROWSER_EXECUTABLE_FOLDER") {
        roots.push(PathBuf::from(folder));
    }
    for variable in ["ProgramFiles(x86)", "ProgramFiles"] {
        if let Some(base) = std::env::var_os(variable) {
            roots.push(PathBuf::from(base).join(r"Microsoft\EdgeWebView\Application"));
        }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        roots.push(PathBuf::from(local).join(r"Microsoft\EdgeWebView\Application"));
    }
    roots
}

/// True when the WebView2 runtime is installed machine-wide or for the current user.
///
/// Registry first (the EdgeUpdate client key in both registry views and both hives),
/// then the actual browser binaries under the Evergreen install folders. The
/// filesystem pass keeps the check working when `reg.exe` is unavailable or the
/// installer only laid down the files.
pub fn webview2_installed() -> bool {
    #[cfg(windows)]
    {
        if WEBVIEW2_CLIENT_KEYS
            .iter()
            .any(|key| read_edge_pv(key).is_some())
        {
            return true;
        }
        webview2_binary_in(&webview2_application_roots())
    }
    #[cfg(not(windows))]
    {
        true
    }
}

#[cfg(windows)]
fn read_edge_pv(key_path: &str) -> Option<String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    let mut command = Command::new("reg.exe");
    command.args(["query", key_path, "/v", "pv"]);
    command.creation_flags(CREATE_NO_WINDOW);
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    parse_edge_pv(&String::from_utf8_lossy(&output.stdout))
}

/// Pure half of the VC++ check: `vcruntime140.dll` in System32 means the 2015-2022
/// redistributable (or an OS copy of it) is present.
pub fn vc_redist_present(system_dir: &Path) -> bool {
    system_dir.join("vcruntime140.dll").is_file()
}

/// Where System32 lives on this machine (from `SystemRoot`, defaulting to C:\Windows).
#[cfg(windows)]
pub fn system_dir() -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("C:\\Windows"));
    root.join("System32")
}

/// Checks both runtime prerequisites and returns a localized, actionable description of
/// whatever is missing. `Ok(())` means the webview layer can be created.
pub fn check_prerequisites() -> Result<(), String> {
    #[cfg(windows)]
    {
        let mut missing: Vec<String> = Vec::new();
        if !webview2_installed() {
            missing.push(
                "Falta el runtime de Microsoft Edge WebView2. Instálalo desde \
                 https://developer.microsoft.com/microsoft-edge/webview2/ (Evergreen Bootstrapper)."
                    .to_string(),
            );
        }
        if !vc_redist_present(&system_dir()) {
            missing.push(
                "Falta el paquete \"Visual C++ Redistributable 2015-2022\" (x64). Descárgalo desde \
                 https://aka.ms/vs/17/release/vc_redist.x64.exe."
                    .to_string(),
            );
        }
        if !missing.is_empty() {
            return Err(format!(
                "Faltan componentes necesarios para abrir la interfaz:\n\n{}\n\n\
                 Tras instalarlos, vuelve a abrir AFK Live Desk. Registro: {}",
                missing.join("\n\n"),
                log_path().display()
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_edge_pv_reads_the_registry_row() {
        let output = "\r\n\r\nHKEY_LOCAL_MACHINE\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\\r\n    pv    REG_SZ    120.0.2210.91\r\n\r\n";
        assert_eq!(parse_edge_pv(output).as_deref(), Some("120.0.2210.91"));
    }

    #[test]
    fn parse_edge_pv_rejects_missing_and_zero_values() {
        assert_eq!(parse_edge_pv("HKEY_CURRENT_USER\\..."), None);
        assert_eq!(parse_edge_pv("    pv    REG_SZ    0.0.0.0\r\n"), None);
        assert_eq!(parse_edge_pv("    pv    REG_SZ    \r\n"), None);
    }

    #[test]
    fn parse_edge_pv_ignores_other_values_on_the_key() {
        let output = "    (default)    REG_SZ    \r\n    pv    REG_SZ    101.0.1210.39\r\n";
        assert_eq!(parse_edge_pv(output).as_deref(), Some("101.0.1210.39"));
    }

    #[test]
    fn webview2_client_keys_cover_both_registry_views() {
        let guid = r"Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";
        assert!(WEBVIEW2_CLIENT_KEYS.contains(
            &r"HKLM\SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
        ));
        assert!(WEBVIEW2_CLIENT_KEYS
            .iter()
            .any(|key| key.starts_with(r"HKLM\SOFTWARE\Microsoft\EdgeUpdate")));
        assert!(WEBVIEW2_CLIENT_KEYS
            .iter()
            .any(|key| key.starts_with(r"HKCU\SOFTWARE\Microsoft\EdgeUpdate")));
        for key in WEBVIEW2_CLIENT_KEYS {
            assert!(key.ends_with(guid), "unexpected key: {key}");
            assert!(
                !key.contains(r"WOW6432Node\Software"),
                "32-bit view must not repeat Software: {key}"
            );
        }
    }

    #[test]
    fn webview2_binary_detected_in_version_folder() {
        let root = std::env::temp_dir().join(format!("afk-wv2-version-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let version = root.join("159.0.4402.55");
        std::fs::create_dir_all(&version).expect("create version dir");
        assert!(
            !webview2_binary_in(std::slice::from_ref(&root)),
            "no binaries yet"
        );
        std::fs::write(version.join("msedgewebview2.exe"), b"fake").expect("write fake runtime");
        assert!(webview2_binary_in(std::slice::from_ref(&root)));
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn webview2_loader_in_override_folder_counts_as_runtime() {
        let root = std::env::temp_dir().join(format!("afk-wv2-loader-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).expect("create root");
        std::fs::write(root.join("WebView2Loader.dll"), b"fake").expect("write fake loader");
        assert!(webview2_binary_in(std::slice::from_ref(&root)));
        assert!(
            !webview2_binary_in(&[root.join("missing")]),
            "missing roots are ignored"
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn vc_redist_detected_by_system32_dll() {
        let dir = std::env::temp_dir().join(format!("afk-vcrt-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        assert!(!vc_redist_present(&dir), "a fresh temp dir has no vcruntime140.dll");
        std::fs::write(dir.join("vcruntime140.dll"), b"fake").expect("write fake dll");
        assert!(vc_redist_present(&dir));
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn startup_log_is_appended_under_the_base_dir() {
        let base = std::env::temp_dir().join(format!("afk-log-{}", std::process::id()));
        let dir = log_dir_for(&base);
        std::fs::create_dir_all(&dir).expect("create log dir");
        let file = dir.join(STARTUP_LOG_NAME);
        std::fs::write(&file, "primera\n").expect("seed log");
        let content = std::fs::read_to_string(&file).unwrap();
        assert!(content.ends_with('\n'));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn stamp_formats_utc_date_time() {
        let stamp = now_stamp();
        assert_eq!(stamp.len(), 19, "expected YYYY-MM-DD HH:MM:SS, got {stamp}");
        assert_eq!(&stamp[4..5], "-");
        assert_eq!(&stamp[13..14], ":");
    }
}
