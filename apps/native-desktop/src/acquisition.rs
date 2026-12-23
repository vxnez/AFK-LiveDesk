//! Native acquisition flows for the Go Live panel.
//!
//! These workers reuse the same official HTTPS endpoints, validation rules and
//! privacy guarantees as the Tauri app: cookie values are never logged,
//! shown in diagnostics or included in error messages. All network and file
//! work runs on background threads and reports sanitized state through a channel.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use base64::Engine;
use eframe::egui;
use reqwest::blocking::Client;
use serde_json::{json, Value};

use crate::model::*;
use crate::relay_diag::*;

const DEFAULT_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const GET_QRCODE_URL: &str = "https://www.tiktok.com/passport/web/get_qrcode/";
const CHECK_QRCONNECT_URL: &str = "https://www.tiktok.com/passport/web/check_qrconnect/";
const QRCODE_LOGIN_URL: &str = "https://www.tiktok.com/passport/web/qrcode_login/";
const WWW_URL: &str = "https://www.tiktok.com/";
const LOGIN_PAGE_URL: &str = "https://www.tiktok.com/login";
const PASSPORT_PARAMS: [(&str, &str); 9] = [
    ("service", "https://www.tiktok.com/"),
    ("aid", "1770"),
    ("language", "es-MX"),
    ("device_platform", "webapp"),
    ("browser_language", "es-MX"),
    ("browser_platform", "Win32"),
    ("browser_name", "Chrome"),
    ("browser_version", "131.0.0.0"),
    ("tz_name", "America/Mexico_City"),
];
const QR_TICKET_TTL: Duration = Duration::from_secs(180);
const QR_POLL_INTERVAL: Duration = Duration::from_secs(2);
const SESSION_FILE_LIMIT: u64 = 2 * 1024 * 1024;
const MAX_SDK_CANDIDATES: usize = 4;
const STUDIO_DIR_NAMES: [&str; 3] = ["TikTok LIVE Studio", "TikTokLive", "tiktok-live-studio"];
const STUDIO_JSON_CANDIDATES: [&str; 3] = [
    "cookies.json",
    "storage/cookies.json",
    "User data/Default/Network/Cookies.json",
];
const STUDIO_SQLITE_CANDIDATES: [&str; 2] = [
    "User data/Default/Network/Cookies",
    "User data/Default/Cookies",
];

static TEMP_COUNTER: AtomicU64 = AtomicU64::new(0);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum ActionPhase {
    Idle,
    Running,
    Succeeded,
    Failed,
}

impl ActionPhase {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Idle => "Sin acción",
            Self::Running => "En curso",
            Self::Succeeded => "Completado",
            Self::Failed => "Error",
        }
    }

    pub(crate) fn tone(self) -> Tone {
        match self {
            Self::Idle => Tone::Neutral,
            Self::Running => Tone::Warn,
            Self::Succeeded => Tone::Good,
            Self::Failed => Tone::Bad,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ActionState {
    pub(crate) phase: ActionPhase,
    pub(crate) detail: String,
}

impl Default for ActionState {
    fn default() -> Self {
        Self {
            phase: ActionPhase::Idle,
            detail: "Sin acciones ejecutadas en esta sesión.".to_string(),
        }
    }
}

impl ActionState {
    pub(crate) fn running(detail: impl Into<String>) -> Self {
        Self {
            phase: ActionPhase::Running,
            detail: sanitize_detail(detail.into()),
        }
    }

    pub(crate) fn succeeded(detail: impl Into<String>) -> Self {
        Self {
            phase: ActionPhase::Succeeded,
            detail: sanitize_detail(detail.into()),
        }
    }

    pub(crate) fn failed(detail: impl Into<String>) -> Self {
        Self {
            phase: ActionPhase::Failed,
            detail: sanitize_detail(detail.into()),
        }
    }

    pub(crate) fn is_running(&self) -> bool {
        self.phase == ActionPhase::Running
    }
}

fn sanitize_detail(detail: String) -> String {
    redact_diagnostic_text(&detail)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum QrPhase {
    Idle,
    Loading,
    Waiting,
    Scanned,
    Confirmed,
    Error,
}

impl QrPhase {
    pub(crate) fn label(self) -> &'static str {
        match self {
            Self::Idle => "Inactivo",
            Self::Loading => "Solicitando",
            Self::Waiting => "Esperando escaneo",
            Self::Scanned => "Escaneado",
            Self::Confirmed => "Confirmado",
            Self::Error => "Error",
        }
    }

    pub(crate) fn tone(self) -> Tone {
        match self {
            Self::Idle => Tone::Neutral,
            Self::Loading => Tone::Warn,
            Self::Waiting => Tone::Accent,
            Self::Scanned => Tone::Warn,
            Self::Confirmed => Tone::Good,
            Self::Error => Tone::Bad,
        }
    }
}

pub(crate) struct QrState {
    pub(crate) phase: QrPhase,
    pub(crate) message: String,
    pub(crate) texture: Option<egui::TextureHandle>,
    pub(crate) image_size: Option<[usize; 2]>,
    pub(crate) job: Option<u64>,
    cancel: Option<Arc<AtomicBool>>,
}

impl Default for QrState {
    fn default() -> Self {
        Self {
            phase: QrPhase::Idle,
            message: "Sin flujo QR activo.".to_string(),
            texture: None,
            image_size: None,
            job: None,
            cancel: None,
        }
    }
}

impl QrState {
    fn cancel_active(&mut self) {
        if let Some(cancel) = self.cancel.take() {
            cancel.store(true, Ordering::SeqCst);
        }
        self.job = None;
        self.texture = None;
        self.image_size = None;
    }
}

enum ManualFfmpegUpdate {
    Keep,
    Set(Option<String>),
}

enum AcquisitionEvent {
    Ffmpeg {
        action: ActionState,
        probe: Option<ProbeStatus>,
        manual: ManualFfmpegUpdate,
    },
    Sdk {
        action: ActionState,
        probe: ProbeStatus,
    },
    Session {
        action: ActionState,
        probe: ProbeStatus,
    },
    QrTicket {
        job: u64,
        png: Vec<u8>,
    },
    QrStatus {
        job: u64,
        phase: QrPhase,
        message: String,
    },
    QrCompleted {
        job: u64,
        action: ActionState,
        probe: ProbeStatus,
        message: String,
    },
}

pub(crate) struct AcquisitionState {
    pub(crate) ffmpeg: ActionState,
    pub(crate) sdk: ActionState,
    pub(crate) session: ActionState,
    pub(crate) ffmpeg_path: String,
    pub(crate) sdk_path: String,
    pub(crate) session_path: String,
    pub(crate) confirm_clear_session: bool,
    pub(crate) qr: QrState,
    ffmpeg_override: Option<String>,
    tx: Sender<AcquisitionEvent>,
    rx: Receiver<AcquisitionEvent>,
    next_job: u64,
}

impl AcquisitionState {
    pub(crate) fn new() -> Self {
        let (tx, rx) = mpsc::channel();
        Self {
            ffmpeg: ActionState::default(),
            sdk: ActionState::default(),
            session: ActionState::default(),
            ffmpeg_path: String::new(),
            sdk_path: String::new(),
            session_path: String::new(),
            confirm_clear_session: false,
            qr: QrState::default(),
            ffmpeg_override: None,
            tx,
            rx,
            next_job: 1,
        }
    }

    pub(crate) fn can_clear_session(confirm: bool) -> bool {
        confirm
    }

    pub(crate) fn poll(&mut self, ctx: &egui::Context, backend: &Arc<Mutex<BackendStatus>>) {
        while let Ok(event) = self.rx.try_recv() {
            match event {
                AcquisitionEvent::Ffmpeg {
                    action,
                    probe,
                    manual,
                } => {
                    self.ffmpeg = action;
                    let mut current = backend.lock().unwrap_or_else(|error| error.into_inner());
                    if let Some(probe) = probe {
                        current.ffmpeg = probe;
                    }
                    match manual {
                        ManualFfmpegUpdate::Keep => {}
                        ManualFfmpegUpdate::Set(path) => {
                            self.ffmpeg_override = path.clone();
                            current.ffmpeg_manual_path = path;
                        }
                    }
                }
                AcquisitionEvent::Sdk { action, probe } => {
                    self.sdk = action;
                    backend
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .sdk = probe;
                }
                AcquisitionEvent::Session { action, probe } => {
                    self.session = action;
                    backend
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .session = probe;
                }
                AcquisitionEvent::QrTicket { job, png } => {
                    if self.qr.job != Some(job) {
                        continue;
                    }
                    match decode_png_texture(ctx, &png) {
                        Ok((texture, size)) => {
                            self.qr.texture = Some(texture);
                            self.qr.image_size = Some(size);
                            self.qr.phase = QrPhase::Waiting;
                            self.qr.message =
                                "Escanea el código QR con la app de TikTok y confirma el acceso."
                                    .to_string();
                        }
                        Err(_) => {
                            self.qr.phase = QrPhase::Error;
                            self.qr.message =
                                "TikTok devolvió una imagen QR no válida.".to_string();
                            if let Some(cancel) = self.qr.cancel.take() {
                                cancel.store(true, Ordering::SeqCst);
                            }
                            self.qr.job = None;
                        }
                    }
                }
                AcquisitionEvent::QrStatus {
                    job,
                    phase,
                    message,
                } => {
                    if self.qr.job != Some(job) {
                        continue;
                    }
                    if matches!(phase, QrPhase::Waiting | QrPhase::Scanned) {
                        self.qr.phase = phase;
                        self.qr.message = sanitize_detail(message);
                    } else {
                        self.qr.phase = phase;
                        self.qr.message = sanitize_detail(message);
                        self.qr.texture = None;
                        self.qr.image_size = None;
                        self.qr.cancel = None;
                        self.qr.job = None;
                    }
                }
                AcquisitionEvent::QrCompleted {
                    job,
                    action,
                    probe,
                    message,
                } => {
                    if self.qr.job != Some(job) {
                        continue;
                    }
                    self.qr.phase = if action.phase == ActionPhase::Succeeded {
                        QrPhase::Confirmed
                    } else {
                        QrPhase::Error
                    };
                    self.qr.message = sanitize_detail(message);
                    self.qr.texture = None;
                    self.qr.image_size = None;
                    self.qr.cancel = None;
                    self.qr.job = None;
                    self.session = action;
                    backend
                        .lock()
                        .unwrap_or_else(|error| error.into_inner())
                        .session = probe;
                }
            }
        }
    }

    pub(crate) fn start_ffmpeg_validate(&mut self) {
        if self.ffmpeg.is_running() {
            return;
        }
        let raw = self.ffmpeg_path.trim().to_string();
        if raw.is_empty() {
            self.ffmpeg = ActionState::failed("Indica la ruta local de ffmpeg.exe.");
            return;
        }
        self.ffmpeg = ActionState::running("Validando cabecera PE/x64 y ejecutando -version...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let event = match validate_ffmpeg_selected(&raw) {
                Ok(probe) => AcquisitionEvent::Ffmpeg {
                    action: ActionState::succeeded("ffmpeg.exe validado y seleccionado."),
                    probe: Some(probe),
                    manual: ManualFfmpegUpdate::Set(Some(raw)),
                },
                Err(message) => AcquisitionEvent::Ffmpeg {
                    action: ActionState::failed(message),
                    probe: None,
                    manual: ManualFfmpegUpdate::Keep,
                },
            };
            let _ = tx.send(event);
        });
    }

    pub(crate) fn start_ffmpeg_auto(&mut self) {
        if self.ffmpeg.is_running() {
            return;
        }
        self.ffmpeg = ActionState::running("Restableciendo la detección automática de ffmpeg...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let probe = inspect_ffmpeg_with_override(None);
            let _ = tx.send(AcquisitionEvent::Ffmpeg {
                action: ActionState::succeeded("Detección automática de ffmpeg actualizada."),
                probe: Some(probe),
                manual: ManualFfmpegUpdate::Set(None),
            });
        });
    }

    pub(crate) fn start_ffmpeg_probe(&mut self) {
        if self.ffmpeg.is_running() {
            return;
        }
        self.ffmpeg = ActionState::running("Re-sondeando ffmpeg.exe...");
        let override_path = self.ffmpeg_override.clone();
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let probe = inspect_ffmpeg_with_override(override_path.as_deref());
            let _ = tx.send(AcquisitionEvent::Ffmpeg {
                action: ActionState::succeeded("Sonda de ffmpeg actualizada."),
                probe: Some(probe),
                manual: ManualFfmpegUpdate::Keep,
            });
        });
    }

    pub(crate) fn start_sdk_probe(&mut self) {
        if self.sdk.is_running() {
            return;
        }
        self.sdk = ActionState::running("Re-sondeando la caché local de webmssdk.js...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let probe = inspect_sdk();
            let _ = tx.send(AcquisitionEvent::Sdk {
                action: ActionState::succeeded("Sonda del SDK actualizada."),
                probe,
            });
        });
    }

    pub(crate) fn start_sdk_import(&mut self) {
        if self.sdk.is_running() {
            return;
        }
        let raw = self.sdk_path.trim().to_string();
        if raw.is_empty() {
            self.sdk = ActionState::failed("Indica la ruta local de webmssdk.js.");
            return;
        }
        self.sdk = ActionState::running("Validando e importando webmssdk.js...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let (action, probe) = match import_sdk_file(Path::new(&raw)) {
                Ok(()) => (
                    ActionState::succeeded("webmssdk.js validado y publicado en la caché local."),
                    inspect_sdk(),
                ),
                Err(message) => (ActionState::failed(message), inspect_sdk()),
            };
            let _ = tx.send(AcquisitionEvent::Sdk { action, probe });
        });
    }

    pub(crate) fn start_sdk_sync(&mut self) {
        if self.sdk.is_running() {
            return;
        }
        self.sdk = ActionState::running("Buscando y validando webmssdk.js por HTTPS oficial...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let (action, probe) = match sync_sdk_from_web() {
                Ok(()) => (
                    ActionState::succeeded("SDK sincronizado desde la página oficial de TikTok."),
                    inspect_sdk(),
                ),
                Err(message) => (ActionState::failed(message), inspect_sdk()),
            };
            let _ = tx.send(AcquisitionEvent::Sdk { action, probe });
        });
    }

    pub(crate) fn start_session_import(&mut self) {
        if self.session.is_running() {
            return;
        }
        let raw = self.session_path.trim().to_string();
        if raw.is_empty() {
            self.session = ActionState::failed("Indica la ruta local de cookies.json.");
            return;
        }
        self.session = ActionState::running("Validando cookies.json sin mostrar valores...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let (action, probe) = match import_session_file(Path::new(&raw)) {
                Ok(count) => (
                    ActionState::succeeded(format!(
                        "cookies.json importado y validado · {count} cookies · sesión TikTok utilizable."
                    )),
                    inspect_session(),
                ),
                Err(message) => (ActionState::failed(message), inspect_session()),
            };
            let _ = tx.send(AcquisitionEvent::Session { action, probe });
        });
    }

    pub(crate) fn start_session_import_live_studio(&mut self) {
        if self.session.is_running() {
            return;
        }
        self.session = ActionState::running("Buscando la sesión JSON de TikTok LIVE Studio...");
        let tx = self.tx.clone();
        std::thread::spawn(move || {
            let (action, probe) = match import_live_studio_session() {
                Ok(count) => (
                    ActionState::succeeded(format!(
                        "Sesión de LIVE Studio importada y validada · {count} cookies."
                    )),
                    inspect_session(),
                ),
                Err(message) => (ActionState::failed(message), inspect_session()),
            };
            let _ = tx.send(AcquisitionEvent::Session { action, probe });
        });
    }

    pub(crate) fn start_session_clear(&mut self) {
        if self.session.is_running() || !Self::can_clear_session(self.confirm_clear_session) {
            return;
        }
        self.qr.cancel_active();
        self.qr.phase = QrPhase::Idle;
        self.qr.message = "Flujo QR cancelado.".to_string();
        self.session = ActionState::running("Eliminando la sesión local...");
        self.confirm_clear_session = false;
        let (action, probe) = match clear_session_file() {
            Ok(()) => (
                ActionState::succeeded("Archivo cookies.json eliminado de los datos de la app."),
                inspect_session(),
            ),
            Err(message) => (ActionState::failed(message), inspect_session()),
        };
        self.session = action.clone();
        let _ = self.tx.send(AcquisitionEvent::Session { action, probe });
    }

    pub(crate) fn start_qr_login(&mut self) {
        self.qr.cancel_active();
        let job = self.next_job;
        self.next_job = self.next_job.wrapping_add(1);
        let cancel = Arc::new(AtomicBool::new(false));
        self.qr = QrState {
            phase: QrPhase::Loading,
            message: "Solicitando código QR oficial de TikTok...".to_string(),
            texture: None,
            image_size: None,
            job: Some(job),
            cancel: Some(Arc::clone(&cancel)),
        };
        let tx = self.tx.clone();
        std::thread::spawn(move || run_qr_worker(tx, job, cancel));
    }

    pub(crate) fn cancel_qr_login(&mut self) {
        let had_job = self.qr.job.is_some();
        self.qr.cancel_active();
        self.qr.phase = QrPhase::Idle;
        self.qr.message = if had_job {
            "Inicio de sesión QR cancelado.".to_string()
        } else {
            "Sin flujo QR activo.".to_string()
        };
    }
}

pub(crate) fn action_line(ui: &mut egui::Ui, p: &crate::ui::Palette, state: &ActionState) {
    ui.horizontal_wrapped(|ui| {
        crate::ui::badge(ui, p, state.phase.label(), state.phase.tone());
        ui.label(
            egui::RichText::new(redact_diagnostic_text(&state.detail))
                .size(10.0)
                .color(p.muted),
        );
    });
}

fn decode_png_texture(
    ctx: &egui::Context,
    png: &[u8],
) -> Result<(egui::TextureHandle, [usize; 2]), ()> {
    let image =
        image::load_from_memory_with_format(png, image::ImageFormat::Png).map_err(|_| ())?;
    let rgba = image.to_rgba8();
    let size = [rgba.width() as usize, rgba.height() as usize];
    let color_image = egui::ColorImage::from_rgba_unmultiplied(size, rgba.as_raw());
    let texture = ctx.load_texture(
        "native-qr-login",
        color_image,
        egui::TextureOptions::NEAREST,
    );
    Ok((texture, size))
}

// ---------------------------------------------------------------------------
// FFmpeg selection and validation
// ---------------------------------------------------------------------------

pub(crate) fn inspect_ffmpeg_with_override(manual: Option<&str>) -> ProbeStatus {
    let Some(raw) = manual.map(str::trim).filter(|value| !value.is_empty()) else {
        return inspect_ffmpeg();
    };
    let path = Path::new(raw);
    if validate_pe_x64_file(path) {
        let display = redact_user_path(&strip_windows_extended_prefix(&path.to_string_lossy()));
        ProbeStatus {
            state: ProbeState::Ready,
            source: "Ruta seleccionada".to_string(),
            detail: format!("PE/x64 verificado · {display}"),
        }
    } else if path.exists() {
        ProbeStatus {
            state: ProbeState::Invalid,
            source: "Ruta seleccionada".to_string(),
            detail: "El archivo de la ruta seleccionada no es un ejecutable PE/x64 válido."
                .to_string(),
        }
    } else {
        ProbeStatus {
            state: ProbeState::Missing,
            source: "Ruta seleccionada".to_string(),
            detail: "La ruta de ffmpeg seleccionada ya no existe.".to_string(),
        }
    }
}

fn validate_ffmpeg_selected(raw: &str) -> Result<ProbeStatus, String> {
    let path = PathBuf::from(raw.trim());
    if raw.trim().is_empty() {
        return Err("Indica la ruta local de ffmpeg.exe.".to_string());
    }
    let metadata = fs::metadata(&path)
        .map_err(|_| "No se pudo leer el archivo ffmpeg seleccionado.".to_string())?;
    if !metadata.is_file() {
        return Err("La ruta seleccionada no apunta a un archivo ffmpeg.exe.".to_string());
    }
    if !validate_pe_x64_file(&path) {
        return Err("El archivo seleccionado no es un ejecutable PE/x64 válido.".to_string());
    }
    run_ffmpeg_version(&path)?;
    let display = redact_user_path(&strip_windows_extended_prefix(&path.to_string_lossy()));
    Ok(ProbeStatus {
        state: ProbeState::Ready,
        source: "Ruta seleccionada".to_string(),
        detail: format!("PE/x64 y -version verificados · {display}"),
    })
}

fn run_ffmpeg_version(path: &Path) -> Result<(), String> {
    let mut command = Command::new(path);
    command
        .arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "No se pudo ejecutar ffmpeg.exe -version.".to_string())?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => return Ok(()),
            Ok(Some(_)) => {
                return Err("ffmpeg.exe -version terminó con código de error.".to_string());
            }
            Ok(None) if started.elapsed() > Duration::from_secs(5) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("ffmpeg.exe no respondió a -version en 5 segundos.".to_string());
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(40)),
            Err(_) => return Err("No se pudo comprobar ffmpeg.exe -version.".to_string()),
        }
    }
}

// ---------------------------------------------------------------------------
// SDK cache, local import and HTTPS sync
// ---------------------------------------------------------------------------

fn appdata_dir() -> Result<PathBuf, String> {
    std::env::var_os("APPDATA")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .ok_or_else(|| "No se encontró la carpeta APPDATA del usuario.".to_string())
}

fn canonical_cookies_path() -> Result<PathBuf, String> {
    Ok(appdata_dir()?.join(r"app.afklivedesk.desktop\cookies.json"))
}

fn canonical_sdk_path() -> Result<PathBuf, String> {
    Ok(appdata_dir()?.join(r"app.afklivedesk.desktop\vendor\webmssdk.js"))
}

fn unique_sibling(path: &Path, tag: &str) -> PathBuf {
    let counter = TEMP_COUNTER.fetch_add(1, Ordering::Relaxed);
    let name = path
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("afklivedesk");
    path.with_file_name(format!(".{name}.{}.{}.{tag}", std::process::id(), counter))
}

fn atomic_write(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let parent = path
        .parent()
        .ok_or_else(|| "No se pudo preparar la carpeta de destino.".to_string())?;
    fs::create_dir_all(parent)
        .map_err(|_| "No se pudo crear la carpeta de destino.".to_string())?;
    let tmp = unique_sibling(path, "tmp");
    let write_result = (|| -> Result<(), String> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
            .map_err(|_| "No se pudo crear el archivo temporal.".to_string())?;
        file.write_all(bytes)
            .map_err(|_| "No se pudo escribir el archivo temporal.".to_string())?;
        file.sync_all()
            .map_err(|_| "No se pudo sincronizar el archivo temporal.".to_string())
    })();
    if let Err(message) = write_result {
        let _ = fs::remove_file(&tmp);
        return Err(message);
    }
    if path.exists() {
        let backup = unique_sibling(path, "old");
        let _ = fs::remove_file(&backup);
        if fs::rename(path, &backup).is_err() {
            let _ = fs::remove_file(&tmp);
            return Err("No se pudo reemplazar el archivo existente.".to_string());
        }
        match fs::rename(&tmp, path) {
            Ok(()) => {
                let _ = fs::remove_file(&backup);
                Ok(())
            }
            Err(_) => {
                let _ = fs::rename(&backup, path);
                let _ = fs::remove_file(&tmp);
                Err("No se pudo publicar el archivo actualizado.".to_string())
            }
        }
    } else {
        if fs::rename(&tmp, path).is_err() {
            let _ = fs::remove_file(&tmp);
            return Err("No se pudo publicar el archivo.".to_string());
        }
        Ok(())
    }
}

fn publish_sdk_bytes(bytes: &[u8]) -> Result<(), String> {
    if !validates_sdk_bytes(bytes) {
        return Err(
            "webmssdk.js no cumple el rango de tamaño ni contiene el marcador esperado."
                .to_string(),
        );
    }
    let path = canonical_sdk_path()?;
    atomic_write(&path, bytes)
}

pub(crate) fn import_sdk_file(path: &Path) -> Result<(), String> {
    let metadata =
        fs::metadata(path).map_err(|_| "No se pudo leer el archivo webmssdk.js indicado.")?;
    if !metadata.is_file() {
        return Err("La ruta del SDK no apunta a un archivo.".to_string());
    }
    if metadata.len() > SDK_MAX_BYTES {
        return Err("El archivo webmssdk.js supera el tamaño máximo permitido.".to_string());
    }
    let bytes = fs::read(path)
        .map_err(|_| "No se pudo leer el archivo webmssdk.js indicado.".to_string())?;
    publish_sdk_bytes(&bytes)
}

pub(crate) fn looks_like_sdk_url(candidate: &str) -> bool {
    let lower = candidate.trim().to_ascii_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return false;
    }
    let without_fragment = lower.split('#').next().unwrap_or("");
    let path_part = without_fragment
        .split('?')
        .next()
        .unwrap_or("")
        .split_once("://")
        .map(|(_, rest)| rest.split_once('/').map(|(_, path)| path).unwrap_or(""))
        .unwrap_or("");
    if !path_part.ends_with(".js") {
        return false;
    }
    if path_part.contains("mssdk") {
        return true;
    }
    if !path_part.contains("sdk") {
        return false;
    }
    [
        "tiktokcdn",
        "bytedance",
        "ttwstatic",
        "bytecdn",
        "sf16",
        "sf19",
        "sf26",
        "lf16",
        "lf19",
        "lf1-cdn",
        "p16",
        "p26",
    ]
    .iter()
    .any(|marker| path_part.contains(marker))
}

fn normalize_sdk_candidate(raw: &str) -> Option<String> {
    let mut candidate = raw
        .trim()
        .trim_matches(['"', '\'', ')', '(', '>', '<', ';', ','])
        .to_string();
    candidate = candidate
        .replace("\\u002F", "/")
        .replace("\\u002f", "/")
        .replace("\\/", "/")
        .replace("%2F", "/")
        .replace("%2f", "/");
    if candidate.starts_with("//") {
        candidate = format!("https:{candidate}");
    }
    if looks_like_sdk_url(&candidate) {
        Some(candidate)
    } else {
        None
    }
}

fn extract_sdk_urls_from(html: &str) -> Vec<String> {
    let mut urls = Vec::new();
    let bytes = html.as_bytes();
    let needle = b"webmssdk";
    let mut search_from = 0usize;
    while let Some(found) =
        html[search_from..].find(std::str::from_utf8(needle).unwrap_or("webmssdk"))
    {
        let index = search_from + found;
        let mut left = index;
        while left > 0 {
            let ch = bytes[left - 1] as char;
            if ch.is_whitespace() || matches!(ch, '"' | '\'' | '(' | '>' | '<' | ')') {
                break;
            }
            left -= 1;
        }
        let mut right = index + needle.len();
        while right < bytes.len() {
            let ch = bytes[right] as char;
            if ch.is_whitespace() || matches!(ch, '"' | '\'' | '(' | '>' | '<' | ')') {
                break;
            }
            right += 1;
        }
        if let Some(normalized) = normalize_sdk_candidate(&html[left..right]) {
            if !urls.contains(&normalized) {
                urls.push(normalized);
                if urls.len() >= MAX_SDK_CANDIDATES {
                    break;
                }
            }
        }
        let next = index + needle.len();
        if next <= search_from {
            break;
        }
        search_from = next;
    }
    urls
}

fn http_client() -> Result<Client, String> {
    Client::builder()
        .user_agent(DEFAULT_USER_AGENT)
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "No se pudo preparar el cliente HTTPS.".to_string())
}

pub(crate) fn sync_sdk_from_web() -> Result<(), String> {
    let client = http_client()?;
    let response = client
        .get(LOGIN_PAGE_URL)
        .header("Accept", "text/html,application/xhtml+xml")
        .header("Accept-Language", "es-MX,es;q=0.9,en;q=0.8")
        .send()
        .map_err(|_| "No se pudo consultar la página oficial de TikTok.".to_string())?;
    let html = response
        .text()
        .map_err(|_| "No se pudo leer la página oficial de TikTok.".to_string())?;
    let urls = extract_sdk_urls_from(&html);
    if urls.is_empty() {
        return Err("No se encontró webmssdk.js en la página oficial de TikTok.".to_string());
    }
    for url in urls.into_iter().take(MAX_SDK_CANDIDATES) {
        let Ok(response) = client.get(&url).header("Referer", WWW_URL).send() else {
            continue;
        };
        if !response.status().is_success() {
            continue;
        }
        let Ok(bytes) = response.bytes() else {
            continue;
        };
        if validates_sdk_bytes(&bytes) {
            publish_sdk_bytes(&bytes)?;
            return Ok(());
        }
    }
    Err("Ninguna copia descargada de webmssdk.js superó la validación local.".to_string())
}

// ---------------------------------------------------------------------------
// Session import, validation, LIVE Studio scan and clear
// ---------------------------------------------------------------------------

#[derive(Clone, Debug)]
struct ParsedCookie {
    name: String,
    domain: String,
    expiration: Option<f64>,
}

pub(crate) fn validate_session_json_bytes(bytes: &[u8], now_secs: f64) -> Result<usize, String> {
    let text = std::str::from_utf8(bytes)
        .map_err(|_| "cookies.json no es un archivo JSON UTF-8 válido.".to_string())?;
    let value: Value = serde_json::from_str(text)
        .map_err(|_| "cookies.json no contiene JSON válido.".to_string())?;
    let entries = match value {
        Value::Array(items) => items,
        Value::Object(mut object) => match object.remove("cookies") {
            Some(Value::Array(items)) => items,
            _ => return Err("cookies.json no contiene una lista de cookies.".to_string()),
        },
        _ => return Err("cookies.json no contiene una lista de cookies.".to_string()),
    };
    if entries.is_empty() {
        return Err("cookies.json no contiene cookies.".to_string());
    }
    let mut parsed = Vec::new();
    for item in entries {
        let Some(object) = item.as_object() else {
            continue;
        };
        let Some(name) = object.get("name").and_then(Value::as_str) else {
            continue;
        };
        if !valid_cookie_name(name) {
            continue;
        }
        let Some(value) = object.get("value").and_then(Value::as_str) else {
            continue;
        };
        if !valid_cookie_value(value) {
            continue;
        }
        let _path = object
            .get("path")
            .and_then(Value::as_str)
            .filter(|path| valid_cookie_path(path))
            .unwrap_or("/");
        let domain = match object.get("domain").and_then(Value::as_str) {
            Some(raw) if !raw.trim().is_empty() => raw.trim().to_ascii_lowercase(),
            _ => ".tiktok.com".to_string(),
        };
        if !valid_tiktok_domain(&domain) {
            continue;
        }
        let expiration = object
            .get("expirationDate")
            .or_else(|| object.get("expires"))
            .and_then(Value::as_f64);
        parsed.push(ParsedCookie {
            name: name.to_string(),
            domain,
            expiration,
        });
    }
    if parsed.is_empty() {
        return Err("cookies.json no contiene cookies válidas de TikTok.".to_string());
    }
    let has_session = parsed.iter().any(|cookie| {
        let is_session = cookie.name.eq_ignore_ascii_case("sessionid")
            || cookie.name.eq_ignore_ascii_case("sid_tt");
        let live = match cookie.expiration {
            Some(expiry) if expiry.is_finite() => expiry > now_secs,
            _ => true,
        };
        is_session && live && domain_reaches_webcast(&cookie.domain)
    });
    if !has_session {
        return Err(
            "No se encontró una cookie de sesión (sessionid o sid_tt) vigente para TikTok."
                .to_string(),
        );
    }
    Ok(parsed.len())
}

fn valid_cookie_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-' | b'.'))
}

fn valid_cookie_value(value: &str) -> bool {
    value.len() <= 8192
        && value.bytes().all(|byte| {
            (0x21..=0x7e).contains(&byte) && !matches!(byte, b'"' | b',' | b';' | b'\\')
        })
}

fn valid_cookie_path(path: &str) -> bool {
    path.starts_with('/')
        && path.len() <= 1024
        && path
            .bytes()
            .all(|byte| (0x21..=0x7e).contains(&byte) && byte != b';')
}

fn valid_tiktok_domain(domain: &str) -> bool {
    let host = domain.trim_start_matches('.');
    if host.is_empty() || host.len() > 253 {
        return false;
    }
    if !host.split('.').all(|label| {
        !label.is_empty()
            && label.len() <= 63
            && label
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-')
    }) {
        return false;
    }
    host == "tiktok.com" || host.ends_with(".tiktok.com")
}

fn domain_reaches_webcast(domain: &str) -> bool {
    let host = domain.trim_start_matches('.');
    host == "tiktok.com"
        || host == "webcast.tiktok.com"
        || (domain.starts_with('.') && "webcast.tiktok.com".ends_with(&format!(".{host}")))
}

pub(crate) fn import_session_file(path: &Path) -> Result<usize, String> {
    let metadata = fs::metadata(path)
        .map_err(|_| "No se pudo leer el archivo cookies.json indicado.".to_string())?;
    if !metadata.is_file() {
        return Err("La ruta de sesión no apunta a un archivo.".to_string());
    }
    if metadata.len() == 0 {
        return Err("El archivo cookies.json está vacío.".to_string());
    }
    if metadata.len() > SESSION_FILE_LIMIT {
        return Err("El archivo cookies.json supera el tamaño máximo permitido.".to_string());
    }
    let bytes = fs::read(path)
        .map_err(|_| "No se pudo leer el archivo cookies.json indicado.".to_string())?;
    let count = validate_session_json_bytes(&bytes, now_secs())?;
    let destination = canonical_cookies_path()?;
    atomic_write(&destination, &bytes)?;
    Ok(count)
}

fn now_secs() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs_f64())
        .unwrap_or(0.0)
}

fn clear_session_file() -> Result<(), String> {
    let path = canonical_cookies_path()?;
    match fs::remove_file(&path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(_) => Err("No se pudo eliminar el archivo cookies.json local.".to_string()),
    }
}

fn live_studio_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for variable in ["LOCALAPPDATA", "APPDATA"] {
        let Some(base) = std::env::var_os(variable).filter(|value| !value.is_empty()) else {
            continue;
        };
        let base = PathBuf::from(base);
        for directory in STUDIO_DIR_NAMES {
            roots.push(base.join(directory));
        }
    }
    roots
}

fn import_live_studio_session() -> Result<usize, String> {
    let mut sqlite_found = false;
    for root in live_studio_roots() {
        for candidate in STUDIO_JSON_CANDIDATES {
            let path = root.join(candidate);
            let Ok(metadata) = fs::metadata(&path) else {
                continue;
            };
            if !metadata.is_file() || metadata.len() == 0 || metadata.len() > SESSION_FILE_LIMIT {
                continue;
            }
            let Ok(bytes) = fs::read(&path) else {
                continue;
            };
            let Ok(count) = validate_session_json_bytes(&bytes, now_secs()) else {
                continue;
            };
            let destination = canonical_cookies_path()?;
            atomic_write(&destination, &bytes)?;
            return Ok(count);
        }
        for candidate in STUDIO_SQLITE_CANDIDATES {
            let path = root.join(candidate);
            let Ok(mut file) = fs::File::open(&path) else {
                continue;
            };
            let mut magic = [0_u8; 16];
            if std::io::Read::read_exact(&mut file, &mut magic).is_ok()
                && &magic == b"SQLite format 3\0"
            {
                sqlite_found = true;
            }
        }
    }
    if sqlite_found {
        Err(
            "LIVE Studio solo conserva una base SQLite cifrada por el sistema; exporta cookies.json desde un navegador o usa el flujo QR."
                .to_string(),
        )
    } else {
        Err("No se encontró una sesión JSON de TikTok LIVE Studio.".to_string())
    }
}

// ---------------------------------------------------------------------------
// QR login over official TikTok HTTPS endpoints
// ---------------------------------------------------------------------------

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum QrPollKind {
    Waiting,
    Scanned,
    Confirmed,
    Expired,
    Denied,
}

pub(crate) fn parse_qr_status_value(status: &str) -> Option<QrPollKind> {
    match status.trim().to_ascii_lowercase().as_str() {
        "waiting" | "unknown" | "new" | "pending" => Some(QrPollKind::Waiting),
        "scanned" => Some(QrPollKind::Scanned),
        "confirmed" | "authed" | "success" => Some(QrPollKind::Confirmed),
        "expired" => Some(QrPollKind::Expired),
        "denied" | "canceled" | "cancelled" | "refused" | "blocked" => Some(QrPollKind::Denied),
        _ => None,
    }
}

struct QrTicket {
    uuid: String,
    verify_ticket: Option<String>,
    png: Vec<u8>,
}

fn passport_json(text: &str) -> Result<Value, String> {
    let value: Value = serde_json::from_str(text)
        .map_err(|_| "TikTok devolvió una respuesta no válida.".to_string())?;
    if let Some(message) = value.get("message").and_then(Value::as_str) {
        let lower = message.to_ascii_lowercase();
        if !message.trim().is_empty() && lower != "success" && lower != "ok" {
            if lower.contains("captcha")
                || lower.contains("verify")
                || lower.contains("challenge")
                || lower.contains("verification")
            {
                return Err(
                    "TikTok solicitó verificación adicional para iniciar sesión.".to_string(),
                );
            }
            return Err("TikTok rechazó la solicitud de inicio de sesión.".to_string());
        }
    }
    let challenge = value
        .get("data")
        .and_then(Value::as_object)
        .is_some_and(|data| {
            data.contains_key("verify_center")
                || data.contains_key("captcha")
                || data.contains_key("verify_type")
        });
    if challenge {
        return Err("TikTok solicitó verificación adicional para iniciar sesión.".to_string());
    }
    Ok(value)
}

fn qr_ticket_from_body(body: &Value) -> Result<QrTicket, String> {
    let data = body
        .get("data")
        .and_then(Value::as_object)
        .ok_or_else(|| "TikTok no devolvió los datos del código QR.".to_string())?;
    let raw_image = data
        .get("qrcode")
        .and_then(Value::as_str)
        .map(|value| {
            value
                .chars()
                .filter(|ch| !ch.is_whitespace())
                .collect::<String>()
        })
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "TikTok no devolvió una imagen QR.".to_string())?;
    let uuid = data
        .get("uuid")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| "TikTok no devolvió un identificador de inicio de sesión.".to_string())?
        .to_string();
    let verify_ticket = data
        .get("verify_ticket")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToString::to_string);
    let png = base64::engine::general_purpose::STANDARD
        .decode(raw_image)
        .map_err(|_| "TikTok devolvió una imagen QR no válida.".to_string())?;
    Ok(QrTicket {
        uuid,
        verify_ticket,
        png,
    })
}

fn fetch_qr_ticket(client: &Client) -> Result<QrTicket, String> {
    let response = client
        .get(GET_QRCODE_URL)
        .query(&PASSPORT_PARAMS)
        .header("Referer", WWW_URL)
        .send()
        .map_err(|_| "No se pudo conectar con el inicio de sesión de TikTok.".to_string())?;
    let status = response.status();
    let text = response
        .text()
        .map_err(|_| "No se pudo leer la respuesta de TikTok.".to_string())?;
    if status.as_u16() >= 400 {
        return Err("TikTok rechazó la solicitud del código QR.".to_string());
    }
    let body = passport_json(&text)?;
    qr_ticket_from_body(&body)
}

fn poll_qr_ticket(client: &Client, ticket: &QrTicket) -> Result<QrPollKind, String> {
    let mut query: Vec<(&str, &str)> = PASSPORT_PARAMS.to_vec();
    query.push(("token", ticket.uuid.as_str()));
    query.push(("blue_screen", "0"));
    if let Some(verify_ticket) = ticket.verify_ticket.as_deref() {
        query.push(("verify_ticket", verify_ticket));
    }
    let response = client
        .get(CHECK_QRCONNECT_URL)
        .query(&query)
        .header("Referer", WWW_URL)
        .send()
        .map_err(|_| "No se pudo consultar el estado del código QR.".to_string())?;
    let status = response.status();
    let text = response
        .text()
        .map_err(|_| "No se pudo leer el estado del código QR.".to_string())?;
    if status.as_u16() >= 400 {
        return Err("TikTok rechazó la consulta del código QR.".to_string());
    }
    let body = passport_json(&text)?;
    let status_value = body
        .get("data")
        .and_then(|data| data.get("status"))
        .and_then(Value::as_str)
        .unwrap_or("");
    parse_qr_status_value(status_value)
        .ok_or_else(|| "TikTok devolvió un estado de código QR no reconocido.".to_string())
}

fn cookies_from_set_cookie_headers(response_headers: &reqwest::header::HeaderMap) -> Vec<Value> {
    let mut exported = Vec::new();
    for header in response_headers.get_all("set-cookie").iter() {
        let Ok(raw) = header.to_str() else {
            continue;
        };
        let mut parts = raw.split(';');
        let Some(first) = parts.next() else {
            continue;
        };
        let Some((name, value)) = first.split_once('=') else {
            continue;
        };
        let name = name.trim();
        let value = value.trim();
        if !valid_cookie_name(name) || !valid_cookie_value(value) {
            continue;
        }
        let mut domain = ".tiktok.com".to_string();
        let mut path = "/".to_string();
        for attr in parts {
            let attr = attr.trim();
            if let Some((key, val)) = attr.split_once('=') {
                match key.trim().to_ascii_lowercase().as_str() {
                    "domain" if !val.trim().is_empty() => {
                        domain = val.trim().to_ascii_lowercase();
                    }
                    "path" if val.trim().starts_with('/') => {
                        path = val.trim().to_string();
                    }
                    _ => {}
                }
            }
        }
        exported.push(json!({
            "name": name,
            "value": value,
            "domain": domain,
            "path": path,
            "expirationDate": Value::Null
        }));
    }
    exported
}

fn finalize_qr_login(client: &Client, ticket: &QrTicket) -> Result<usize, String> {
    let mut query: Vec<(&str, &str)> = PASSPORT_PARAMS.to_vec();
    query.push(("token", ticket.uuid.as_str()));
    let body = json!({
        "token": ticket.uuid,
        "verify_ticket": ticket.verify_ticket.clone().unwrap_or_default(),
        "blog": false,
        "tangle": false,
        "sink": true
    });
    let payload = serde_json::to_vec(&body)
        .map_err(|_| "No se pudo preparar la confirmación de inicio de sesión.".to_string())?;
    let response = client
        .post(QRCODE_LOGIN_URL)
        .query(&query)
        .header("Referer", WWW_URL)
        .header("Content-Type", "application/json")
        .body(payload)
        .send()
        .map_err(|_| "No se pudo finalizar el inicio de sesión con TikTok.".to_string())?;
    let status = response.status();
    let headers = response.headers().clone();
    let text = response.text().unwrap_or_default();
    if status.as_u16() >= 400 {
        return Err("TikTok rechazó la confirmación del inicio de sesión.".to_string());
    }
    if let Ok(value) = serde_json::from_str::<Value>(&text) {
        if let Some(message) = value.get("message").and_then(Value::as_str) {
            let lower = message.to_ascii_lowercase();
            if !message.trim().is_empty() && lower != "success" && lower != "ok" {
                return Err("TikTok rechazó la confirmación del inicio de sesión.".to_string());
            }
        }
    }
    let cookies = cookies_from_set_cookie_headers(&headers);
    if cookies.is_empty() {
        return Err(
            "TikTok confirmó el acceso pero no devolvió una sesión web válida.".to_string(),
        );
    }
    let export = json!({ "cookies": cookies });
    let bytes = serde_json::to_vec(&export)
        .map_err(|_| "No se pudo preparar el archivo de sesión.".to_string())?;
    let count = validate_session_json_bytes(&bytes, now_secs())?;
    let destination = canonical_cookies_path()?;
    atomic_write(&destination, &bytes)?;
    Ok(count)
}

fn run_qr_worker(tx: Sender<AcquisitionEvent>, job: u64, cancel: Arc<AtomicBool>) {
    let client = match http_client() {
        Ok(client) => client,
        Err(message) => {
            let _ = tx.send(AcquisitionEvent::QrStatus {
                job,
                phase: QrPhase::Error,
                message,
            });
            return;
        }
    };
    let ticket = match fetch_qr_ticket(&client) {
        Ok(ticket) => ticket,
        Err(message) => {
            let _ = tx.send(AcquisitionEvent::QrStatus {
                job,
                phase: QrPhase::Error,
                message,
            });
            return;
        }
    };
    if cancel.load(Ordering::SeqCst) {
        return;
    }
    if tx
        .send(AcquisitionEvent::QrTicket {
            job,
            png: ticket.png.clone(),
        })
        .is_err()
    {
        return;
    }
    let started = Instant::now();
    let mut last_reported = QrPhase::Waiting;
    loop {
        if cancel.load(Ordering::SeqCst) {
            return;
        }
        if started.elapsed() > QR_TICKET_TTL {
            let _ = tx.send(AcquisitionEvent::QrStatus {
                job,
                phase: QrPhase::Error,
                message: "El código QR caducó. Solicita uno nuevo.".to_string(),
            });
            return;
        }
        let polled = poll_qr_ticket(&client, &ticket);
        match polled {
            Ok(QrPollKind::Waiting) => {
                if last_reported != QrPhase::Waiting {
                    last_reported = QrPhase::Waiting;
                    let _ = tx.send(AcquisitionEvent::QrStatus {
                        job,
                        phase: QrPhase::Waiting,
                        message: "Esperando escaneo del código QR.".to_string(),
                    });
                }
            }
            Ok(QrPollKind::Scanned) => {
                if last_reported != QrPhase::Scanned {
                    last_reported = QrPhase::Scanned;
                    let _ = tx.send(AcquisitionEvent::QrStatus {
                        job,
                        phase: QrPhase::Scanned,
                        message: "Código escaneado. Confirma el acceso en la app de TikTok."
                            .to_string(),
                    });
                }
            }
            Ok(QrPollKind::Confirmed) => {
                match finalize_qr_login(&client, &ticket) {
                    Ok(count) => {
                        let probe = inspect_session();
                        let _ = tx.send(AcquisitionEvent::QrCompleted {
                            job,
                            action: ActionState::succeeded(format!(
                                "Sesión QR confirmada y cookies.json guardado · {count} cookies."
                            )),
                            probe,
                            message: "Sesión confirmada y cookies.json guardado.".to_string(),
                        });
                    }
                    Err(message) => {
                        let probe = inspect_session();
                        let _ = tx.send(AcquisitionEvent::QrCompleted {
                            job,
                            action: ActionState::failed(message.clone()),
                            probe,
                            message,
                        });
                    }
                }
                return;
            }
            Ok(QrPollKind::Expired) => {
                let _ = tx.send(AcquisitionEvent::QrStatus {
                    job,
                    phase: QrPhase::Error,
                    message: "El código QR caducó. Solicita uno nuevo.".to_string(),
                });
                return;
            }
            Ok(QrPollKind::Denied) => {
                let _ = tx.send(AcquisitionEvent::QrStatus {
                    job,
                    phase: QrPhase::Error,
                    message: "El acceso con código QR fue rechazado o cancelado.".to_string(),
                });
                return;
            }
            Err(message) => {
                let _ = tx.send(AcquisitionEvent::QrStatus {
                    job,
                    phase: QrPhase::Error,
                    message,
                });
                return;
            }
        }
        let wait_until = Instant::now() + QR_POLL_INTERVAL;
        while Instant::now() < wait_until {
            if cancel.load(Ordering::SeqCst) {
                return;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn action_state_transitions_are_explicit_and_sanitized() {
        let idle = ActionState::default();
        assert_eq!(idle.phase, ActionPhase::Idle);
        assert!(!idle.is_running());
        let running = ActionState::running("Trabajando");
        assert_eq!(running.phase, ActionPhase::Running);
        assert!(running.is_running());
        let failed =
            ActionState::failed(r"Error en C:\Users\alice\AppData\cookies.json?token=SECRET-9");
        assert_eq!(failed.phase, ActionPhase::Failed);
        assert!(!failed.detail.contains("alice"));
        assert!(!failed.detail.contains("SECRET-9"));
        let succeeded =
            ActionState::succeeded(r"Listo \\?\C:\Users\bob\AppData\ffmpeg.exe key=LEAK-1");
        assert_eq!(succeeded.phase, ActionPhase::Succeeded);
        assert!(!succeeded.detail.contains("bob"));
        assert!(!succeeded.detail.contains("LEAK-1"));
    }

    #[test]
    fn session_validation_accepts_wrapped_and_bare_cookie_lists_without_echoing_values() {
        let wrapped = br#"{"cookies":[{"name":"sessionid","value":"SECRET-1","domain":".tiktok.com","path":"/","expirationDate":null}]}"#;
        assert_eq!(validate_session_json_bytes(wrapped, 1_000.0), Ok(1));
        let bare = br#"[{"name":"sid_tt","value":"SECRET-2","domain":"tiktok.com"}]"#;
        assert_eq!(validate_session_json_bytes(bare, 1_000.0), Ok(1));
        let missing = br#"[{"name":"ttwid","value":"SECRET-3","domain":".tiktok.com"}]"#;
        let error = validate_session_json_bytes(missing, 1_000.0).unwrap_err();
        assert!(!error.contains("SECRET-3"));
        assert!(error.contains("sesión"));
        let other_domain = br#"[{"name":"sessionid","value":"SECRET-4","domain":".example.com"}]"#;
        assert!(validate_session_json_bytes(other_domain, 1_000.0).is_err());
        let expired = br#"[{"name":"sessionid","value":"SECRET-5","domain":".tiktok.com","expirationDate":10}]"#;
        let error = validate_session_json_bytes(expired, 1_000.0).unwrap_err();
        assert!(!error.contains("SECRET-5"));
    }

    #[test]
    fn sdk_url_discovery_accepts_escaped_official_urls_only() {
        let html = r#"<script src="https:\/\/sf16-website-login.neutral.ttwstatic.com\/obj\/static\/webmssdk.v1.js"></script>"#;
        let urls = extract_sdk_urls_from(html);
        assert_eq!(urls.len(), 1);
        assert!(urls[0].starts_with("https://"));
        assert!(urls[0].contains("webmssdk"));
        assert!(looks_like_sdk_url(&urls[0]));
        assert!(!looks_like_sdk_url("https://example.com/other.js"));
        assert!(!looks_like_sdk_url("javascript:alert(1)"));
        let clean = r#"<script src="https://cdn.example.com/app.js?token=SECRET-7"></script>"#;
        assert!(extract_sdk_urls_from(clean).is_empty());
    }

    #[test]
    fn qr_status_mapping_and_clear_confirmation_gate() {
        assert_eq!(parse_qr_status_value("waiting"), Some(QrPollKind::Waiting));
        assert_eq!(parse_qr_status_value("SCANNED"), Some(QrPollKind::Scanned));
        assert_eq!(
            parse_qr_status_value("confirmed"),
            Some(QrPollKind::Confirmed)
        );
        assert_eq!(parse_qr_status_value("expired"), Some(QrPollKind::Expired));
        assert_eq!(parse_qr_status_value("denied"), Some(QrPollKind::Denied));
        assert_eq!(parse_qr_status_value("weird"), None);
        assert!(!AcquisitionState::can_clear_session(false));
        assert!(AcquisitionState::can_clear_session(true));
    }

    #[test]
    fn selected_ffmpeg_probe_redacts_user_paths() {
        let probe =
            inspect_ffmpeg_with_override(Some(r"C:\Users\alice\AppData\Local\Programs\ffmpeg.exe"));
        assert_eq!(probe.state, ProbeState::Missing);
        assert!(!probe.detail.contains("alice"));
    }
}
