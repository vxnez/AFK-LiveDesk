//! Update package verification and installation for the native desktop shell.
//!
//! The server downloads releases into the temp directory. Before the native shell
//! starts an installer it independently verifies the SHA-256 digest and size, then
//! runs the NSIS/MSI installer silently so the update can finish and restart the app.

use std::fs::File;
use std::io::{BufReader, Read};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

pub(crate) const RESTART_NOTICE_FILE: &str = "update-restart.json";

/// Maps UI labels (`estable`) to the server API channel identifier (`stable`).
pub(crate) fn normalize_channel(raw: &str) -> Result<&'static str, String> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "canary" => Ok("canary"),
        "stable" | "estable" => Ok("stable"),
        other => Err(format!("Canal de actualización no soportado: {other}")),
    }
}

/// Validates the release tag contract `<channel>-<YYYYMMDD>-<slug>-<HHMM>`.
pub(crate) fn valid_release_tag(tag: &str, channel: &str) -> bool {
    let Some(rest) = tag.strip_prefix(&format!("{channel}-")) else {
        return false;
    };
    let Some((before_time, hhmm)) = rest.rsplit_once('-') else {
        return false;
    };
    if hhmm.len() != 4 || !hhmm.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let hour: u32 = hhmm[0..2].parse().unwrap_or(99);
    let minute: u32 = hhmm[2..4].parse().unwrap_or(99);
    if hour > 23 || minute > 59 {
        return false;
    }
    let Some((date, slug)) = before_time.split_once('-') else {
        return false;
    };
    if date.len() != 8 || !date.bytes().all(|b| b.is_ascii_digit()) {
        return false;
    }
    let month: u32 = date[4..6].parse().unwrap_or(0);
    let day: u32 = date[6..8].parse().unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return false;
    }
    !slug.is_empty()
        && slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

#[cfg(test)]
fn sha256_bytes(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex_lower(&hasher.finalize())
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{byte:02x}");
    }
    out
}

pub(crate) fn sha256_file(path: &Path) -> Result<String, String> {
    let file = File::open(path)
        .map_err(|error| format!("No se pudo abrir el instalador descargado: {error}"))?;
    let mut reader = BufReader::new(file);
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 64 * 1024];
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|error| format!("No se pudo leer el instalador descargado: {error}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hex_lower(&hasher.finalize()))
}

/// Verifies a downloaded installer against the expected lowercase hex SHA-256 and size.
pub(crate) fn verify_downloaded_package(
    path: &Path,
    expected_sha256: &str,
    expected_size: u64,
) -> Result<String, String> {
    let expected = expected_sha256.trim().to_ascii_lowercase();
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err("El servidor no entregó un SHA-256 válido para el instalador.".to_string());
    }
    let metadata = std::fs::metadata(path)
        .map_err(|error| format!("No se encontró el instalador descargado: {error}"))?;
    if !metadata.is_file() {
        return Err("La ruta del instalador no es un archivo.".to_string());
    }
    if expected_size > 0 && metadata.len() != expected_size {
        return Err(format!(
            "Tamaño del instalador incorrecto: {} bytes (esperados {expected_size}).",
            metadata.len()
        ));
    }
    let actual = sha256_file(path)?;
    if actual != expected {
        return Err(format!(
            "SHA-256 del instalador no coincide: esperado {expected}, obtenido {actual}."
        ));
    }
    Ok(actual)
}

pub(crate) fn installer_extension(path: &Path) -> Result<&'static str, String> {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("exe") => Ok("exe"),
        Some("msi") => Ok("msi"),
        _ => Err("El instalador debe ser un archivo .exe o .msi.".to_string()),
    }
}

/// Arguments used to run a verified installer. NSIS accepts `/S` for a silent in-place update.
pub(crate) fn installer_args(path: &Path, silent: bool) -> Result<Vec<String>, String> {
    match installer_extension(path)? {
        "exe" => Ok(if silent {
            vec!["/S".to_string()]
        } else {
            Vec::new()
        }),
        "msi" => Ok(if silent {
            vec![
                "/i".to_string(),
                path.display().to_string(),
                "/qn".to_string(),
                "/norestart".to_string(),
            ]
        } else {
            vec!["/i".to_string(), path.display().to_string()]
        }),
        _ => Err("Extensión de instalador no soportada.".to_string()),
    }
}

/// Verifies and launches the downloaded installer in silent mode.
pub(crate) fn install_verified_package(
    path: &Path,
    expected_sha256: &str,
    expected_size: u64,
    silent: bool,
) -> Result<String, String> {
    let digest = verify_downloaded_package(path, expected_sha256, expected_size)?;
    let args = installer_args(path, silent)?;
    let program = match installer_extension(path)? {
        "exe" => path.to_path_buf(),
        _ => PathBuf::from("msiexec.exe"),
    };
    let mut command = std::process::Command::new(program);
    command.args(&args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS keeps the installer running independently of the shell exit.
        command.creation_flags(0x0000_0008);
    }
    command
        .spawn()
        .map_err(|error| format!("No se pudo iniciar el instalador: {error}"))?;
    Ok(digest)
}

pub(crate) fn data_dir() -> PathBuf {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_DATA_DIR") {
        return PathBuf::from(explicit);
    }
    std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("app.afklivedesk.desktop")
}

/// Records the installed tag so the next startup can show a completion notice.
pub(crate) fn write_restart_notice(data_dir: &Path, tag: &str) -> Result<(), String> {
    std::fs::create_dir_all(data_dir)
        .map_err(|error| format!("No se pudo crear la carpeta de datos: {error}"))?;
    let payload = serde_json::json!({"installedTag": tag, "pending": true});
    std::fs::write(
        data_dir.join(RESTART_NOTICE_FILE),
        serde_json::to_string_pretty(&payload).unwrap_or_default(),
    )
    .map_err(|error| format!("No se pudo guardar el aviso de reinicio: {error}"))
}

/// Reads and clears the startup notice left by an in-place update.
pub(crate) fn take_restart_notice(data_dir: &Path) -> Option<String> {
    let path = data_dir.join(RESTART_NOTICE_FILE);
    let body = std::fs::read_to_string(&path).ok()?;
    let _ = std::fs::remove_file(&path);
    let value: serde_json::Value = serde_json::from_str(&body).ok()?;
    if value.get("pending").and_then(|v| v.as_bool()) != Some(true) {
        return None;
    }
    value
        .get("installedTag")
        .and_then(|v| v.as_str())
        .map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn sample_installer(bytes: &[u8]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("afklivedesk-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join(format!("AFK-LiveDesk-Setup-{}.exe", sha256_bytes(bytes)));
        let mut file = File::create(&path).expect("create sample installer");
        file.write_all(bytes).expect("write sample installer");
        path
    }

    #[test]
    fn channel_labels_map_to_server_identifiers() {
        assert_eq!(normalize_channel("estable").unwrap(), "stable");
        assert_eq!(normalize_channel("stable").unwrap(), "stable");
        assert_eq!(normalize_channel(" CANARY ").unwrap(), "canary");
        assert!(normalize_channel("beta").is_err());
    }

    #[test]
    fn release_tag_contract_requires_channel_date_slug_and_time() {
        assert!(valid_release_tag(
            "stable-20261230-2.1.2-abc-1830",
            "stable"
        ));
        assert!(valid_release_tag("canary-20261231-abc-def-0000", "canary"));
        assert!(!valid_release_tag(
            "stable-20261230-2.1.2-abc-1830",
            "canary"
        ));
        assert!(!valid_release_tag("stable-20261330-abc-1830", "stable"));
        assert!(!valid_release_tag("stable-20261230-abc-2460", "stable"));
        assert!(!valid_release_tag("stable-20261230--1830", "stable"));
    }

    #[test]
    fn sha256_matches_known_vector_and_verifies_size() {
        let bytes = b"abc";
        assert_eq!(
            sha256_bytes(bytes),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        let path = sample_installer(bytes);
        let digest = verify_downloaded_package(&path, &sha256_bytes(bytes), 3).unwrap();
        assert_eq!(digest, sha256_bytes(bytes));
        assert!(verify_downloaded_package(&path, &sha256_bytes(bytes), 4).is_err());
        assert!(verify_downloaded_package(&path, &"0".repeat(64), 3).is_err());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn installer_arguments_are_silent_for_nsis_and_msi() {
        let exe = PathBuf::from("C:/tmp/AFK-LiveDesk-Setup.exe");
        assert_eq!(installer_args(&exe, true).unwrap(), vec!["/S"]);
        assert!(installer_args(&exe, false).unwrap().is_empty());
        let msi = PathBuf::from(r"C:\tmp\AFK-LiveDesk-Setup.msi");
        assert_eq!(
            installer_args(&msi, true).unwrap(),
            vec!["/i", r"C:\tmp\AFK-LiveDesk-Setup.msi", "/qn", "/norestart"]
        );
        assert!(installer_args(Path::new("C:/tmp/evil.bat"), true).is_err());
    }

    #[test]
    fn startup_notice_is_read_once_in_isolated_data_dir() {
        let dir = std::env::temp_dir().join(format!("afklivedesk-notice-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        write_restart_notice(&dir, "stable-20261230-test-1200").unwrap();
        assert_eq!(
            take_restart_notice(&dir).as_deref(),
            Some("stable-20261230-test-1200")
        );
        assert_eq!(take_restart_notice(&dir), None);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
