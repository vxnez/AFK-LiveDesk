//! Runtime bridge for the native desktop shell.
//!
//! Starts the real `afklivedesk` server sidecar (or reuses a healthy one), polls its
//! REST API for multichat state, rules, media, points and update status, and runs the
//! shared TikTok LIVE stream lifecycle exposed by the desktop backend crate.

use std::io::{BufRead, BufReader};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use afklivedesk_tauri_desktop::tiktok_rtmp::{self, room, TikTokLiveState};
use serde_json::{json, Value};

use crate::model::*;
use crate::relay_diag::{check_health, configured_service_port, redact_diagnostic_text};

const FALLBACK_PORTS: u16 = 12;
const HISTORY_LIMIT: usize = 100;

#[derive(Clone, Default)]
pub(crate) struct PlatformSnapshot {
    pub(crate) platform: String,
    pub(crate) name: String,
    pub(crate) state: String,
    pub(crate) viewers: u32,
    pub(crate) detail: String,
}

#[derive(Clone, Default)]
pub(crate) struct UpdateCheck {
    pub(crate) available: bool,
    pub(crate) channel: String,
    pub(crate) current_version: String,
    pub(crate) latest_tag: String,
    pub(crate) latest_title: String,
    pub(crate) notes: String,
    pub(crate) asset_name: String,
    pub(crate) asset_size: u64,
    pub(crate) expected_sha256: String,
    pub(crate) source: String,
    pub(crate) error: String,
}

#[derive(Clone, Default)]
pub(crate) struct UpdateInstall {
    pub(crate) status: String,
    pub(crate) tag: String,
    pub(crate) asset_name: String,
    pub(crate) percent: f64,
    pub(crate) file_path: String,
    pub(crate) size: u64,
    pub(crate) sha256: String,
    pub(crate) checksum_verified: bool,
    pub(crate) message: String,
}

#[derive(Clone)]
pub(crate) struct BackendSnapshot {
    pub(crate) server_url: String,
    pub(crate) connected: bool,
    pub(crate) error: String,
    pub(crate) platforms: Vec<PlatformSnapshot>,
    pub(crate) feed: Vec<FeedMessage>,
    pub(crate) rules: Vec<AutomationRule>,
    pub(crate) rules_raw: Value,
    pub(crate) rules_revision: u64,
    pub(crate) media: Vec<MediaItem>,
    pub(crate) ranking: Vec<RankEntry>,
    pub(crate) ranking_handle: String,
    pub(crate) ranking_notice: String,
    pub(crate) update_channel: String,
    pub(crate) update_check: UpdateCheck,
    pub(crate) update_install: UpdateInstall,
    pub(crate) obs: ObsSnapshot,
    pub(crate) tts: TtsSnapshot,
    pub(crate) media_search: Vec<MediaSearchResult>,
    pub(crate) soundboard: Vec<SoundboardPad>,
    pub(crate) overlay_source: OverlaySource,
    pub(crate) media_preview: Option<MediaPreview>,
    pub(crate) simulate_actions: Vec<String>,
    pub(crate) ops_notice: String,
    pub(crate) restart_requested: bool,
    pub(crate) notice: String,
}

impl Default for BackendSnapshot {
    fn default() -> Self {
        Self {
            server_url: String::new(),
            connected: false,
            error: String::new(),
            platforms: Vec::new(),
            feed: Vec::new(),
            rules: Vec::new(),
            rules_raw: Value::Null,
            rules_revision: 0,
            media: Vec::new(),
            ranking: Vec::new(),
            ranking_handle: String::new(),
            ranking_notice: String::new(),
            update_channel: "canary".to_string(),
            update_check: UpdateCheck::default(),
            update_install: UpdateInstall {
                status: "idle".to_string(),
                ..UpdateInstall::default()
            },
            obs: ObsSnapshot::default(),
            tts: TtsSnapshot::default(),
            media_search: Vec::new(),
            soundboard: Vec::new(),
            overlay_source: OverlaySource::default(),
            media_preview: None,
            simulate_actions: Vec::new(),
            ops_notice: String::new(),
            restart_requested: false,
            notice: String::new(),
        }
    }
}

#[derive(Clone)]
pub(crate) struct StreamUi {
    pub(crate) phase: RoomPhase,
    pub(crate) busy: bool,
    pub(crate) message: String,
    pub(crate) room_id: String,
    pub(crate) can_go_live: bool,
    pub(crate) eligibility_checked: bool,
    pub(crate) blocked_reason: String,
    pub(crate) error: String,
}

impl Default for StreamUi {
    fn default() -> Self {
        Self {
            phase: RoomPhase::Draft,
            busy: false,
            message: "Sin sesión de emisión activa.".to_string(),
            room_id: String::new(),
            can_go_live: false,
            eligibility_checked: false,
            blocked_reason: String::new(),
            error: String::new(),
        }
    }
}

pub(crate) enum BackendCommand {
    Refresh,
    ToggleRule {
        id: String,
        enabled: bool,
    },
    SaveRule {
        raw: Value,
    },
    DeleteRule {
        id: String,
    },
    Simulate {
        request: Value,
    },
    ResetRanking,
    Connect {
        platform: String,
        value: String,
    },
    Disconnect {
        platform: String,
    },
    RefreshObsScenes,
    SetObsScene {
        scene: String,
    },
    UploadMedia {
        name: String,
        content_type: String,
        bytes: Vec<u8>,
    },
    RenameMedia {
        id: String,
        name: String,
    },
    DeleteMedia {
        id: String,
    },
    PreviewMedia {
        id: String,
        url: String,
    },
    SearchMedia {
        query: String,
        media_type: String,
    },
    ImportMedia {
        url: String,
        name: String,
        kind: String,
    },
    RevealMedia {
        id: String,
    },
    LoadOverlaySource {
        name: String,
    },
    SaveOverlaySource {
        name: String,
        html: String,
        css: String,
        js: String,
    },
    ResetOverlaySource {
        name: String,
    },
    AlertControl {
        action: String,
    },
    TtsControl {
        action: String,
    },
    PlaySoundboard {
        id: String,
    },
    CheckUpdates,
    SetUpdateChannel(String),
    DownloadUpdate,
    InstallUpdate,
}

pub(crate) enum StreamAction {
    CheckEligibility,
    Start { title: String, dual_layout: bool },
    Stop,
    Pause,
    Resume,
}

pub(crate) struct BackendRuntime {
    pub(crate) base_url: String,
    pub(crate) snapshot: Arc<Mutex<BackendSnapshot>>,
    tx: Sender<BackendCommand>,
    pub(crate) stream: Arc<TikTokLiveState>,
    pub(crate) stream_ui: Arc<Mutex<StreamUi>>,
}

impl BackendRuntime {
    pub(crate) fn send(&self, command: BackendCommand) {
        let _ = self.tx.send(command);
    }

    pub(crate) fn snapshot(&self) -> BackendSnapshot {
        self.snapshot
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub(crate) fn stream_ui(&self) -> StreamUi {
        self.stream_ui
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub(crate) fn submit_stream(&self, action: StreamAction) {
        submit_stream_action(self.stream.clone(), self.stream_ui.clone(), action);
    }
}

/// Child process guard. Dropping the native shell terminates the sidecar.
pub(crate) struct Sidecar {
    child: Child,
}

impl Drop for Sidecar {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

pub(crate) fn app_data_dir() -> PathBuf {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_DATA_DIR") {
        let dir = PathBuf::from(explicit);
        let _ = std::fs::create_dir_all(&dir);
        return dir;
    }
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let dir = base.join("app.afklivedesk.desktop");
    let _ = std::fs::create_dir_all(&dir);
    dir
}

pub(crate) fn cookies_path() -> String {
    app_data_dir().join("cookies.json").display().to_string()
}

enum SidecarLaunch {
    Binary(PathBuf),
    DevBun { bun: PathBuf, script: PathBuf },
}

impl SidecarLaunch {
    fn command(&self) -> Command {
        match self {
            Self::Binary(path) => Command::new(path),
            Self::DevBun { bun, script } => {
                let mut command = Command::new(bun);
                command.arg(script);
                command
            }
        }
    }
}

fn workspace_root() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        let mut cursor = exe.parent();
        for _ in 0..5 {
            if let Some(dir) = cursor {
                candidates.push(dir.to_path_buf());
                cursor = dir.parent();
            }
        }
    }
    for candidate in candidates {
        for ancestor in candidate.ancestors() {
            if ancestor.join("packages/server/src/bin.ts").is_file() {
                return Some(ancestor.to_path_buf());
            }
        }
    }
    None
}

fn resolve_sidecar() -> Option<SidecarLaunch> {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_SIDECAR") {
        let path = PathBuf::from(explicit);
        if path.is_file() {
            return Some(SidecarLaunch::Binary(path));
        }
    }
    let mut roots = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            roots.push(dir.to_path_buf());
            if let Some(parent) = dir.parent() {
                roots.push(parent.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Some(root) = workspace_root() {
        roots.push(root.join("apps/tauri-desktop/src-tauri/binaries"));
        roots.push(root);
    }
    for root in roots {
        for relative in [
            "afklivedesk-server.exe",
            "afklivedesk-server-x86_64-pc-windows-msvc.exe",
            "apps/tauri-desktop/src-tauri/binaries/afklivedesk-server-x86_64-pc-windows-msvc.exe",
            "binaries/afklivedesk-server-x86_64-pc-windows-msvc.exe",
        ] {
            let candidate = root.join(relative);
            if candidate.is_file() {
                return Some(SidecarLaunch::Binary(candidate));
            }
        }
    }
    if let Some(root) = workspace_root() {
        let bun = std::env::var_os("AFKLIVEDESK_BUN")
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("bun"));
        return Some(SidecarLaunch::DevBun {
            bun,
            script: root.join("packages/server/src/bin.ts"),
        });
    }
    None
}

fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
}

fn spawn_sidecar_at(
    launch: &SidecarLaunch,
    port: u16,
    data_dir: &Path,
) -> Result<(Sidecar, u16), String> {
    let mut command = launch.command();
    command
        .arg("--host")
        .arg(LOOPBACK_HOST)
        .arg("--port")
        .arg(port.to_string())
        .arg("--data-dir")
        .arg(data_dir)
        .env("AFKLIVEDESK_PORT", port.to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("No se pudo iniciar el servidor local: {error}"))?;
    let stdout = child.stdout.take();
    let (line_tx, line_rx) = mpsc::channel::<String>();
    if let Some(stdout) = stdout {
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(value) = line.strip_prefix("AFKLIVEDESK_READY_PORT=") {
                    let _ = line_tx.send(value.trim().to_string());
                }
            }
        });
    }
    let deadline = Instant::now() + Duration::from_secs(25);
    let mut ready_port = None;
    while Instant::now() < deadline {
        if let Ok(value) = line_rx.try_recv() {
            if let Ok(parsed) = value.parse::<u16>() {
                ready_port = Some(parsed);
                break;
            }
        }
        match child.try_wait() {
            Ok(Some(status)) => {
                return Err(format!(
                    "El servidor local terminó antes de iniciar ({status})"
                ));
            }
            Ok(None) => {}
            Err(error) => return Err(format!("No se pudo consultar el servidor local: {error}")),
        }
        std::thread::sleep(Duration::from_millis(80));
    }
    let bound = match ready_port {
        Some(port) => port,
        None => {
            let _ = child.kill();
            let _ = child.wait();
            return Err("El servidor local no anunció su puerto a tiempo.".to_string());
        }
    };
    let health_deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < health_deadline {
        let url = format!("http://{LOOPBACK_HOST}:{bound}");
        if server_health_ok(&url) {
            return Ok((Sidecar { child }, bound));
        }
        if let Ok(Some(status)) = child.try_wait() {
            return Err(format!(
                "El servidor local salió durante el arranque ({status})"
            ));
        }
        std::thread::sleep(Duration::from_millis(120));
    }
    let _ = child.kill();
    let _ = child.wait();
    Err("El servidor local no respondió su chequeo de salud.".to_string())
}

fn server_health_ok(base: &str) -> bool {
    let client = match reqwest::blocking::Client::builder()
        .timeout(Duration::from_millis(600))
        .no_proxy()
        .build()
    {
        Ok(client) => client,
        Err(_) => return false,
    };
    let url = format!("{}/api/health", base.trim_end_matches('/'));
    match client.get(url).send() {
        Ok(response) => response.status().is_success(),
        Err(_) => false,
    }
}

fn start_sidecar(initial_port: u16) -> Result<(String, Sidecar), String> {
    let data_dir = app_data_dir();
    let preferred = format!("http://{LOOPBACK_HOST}:{initial_port}");
    if server_health_ok(&preferred) {
        let addr = SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 1)), initial_port);
        let _ = check_health(addr);
        return Err("__reuse__".to_string());
    }
    let launch = resolve_sidecar().ok_or_else(|| {
        "No se encontró el servidor afklivedesk (binario o modo desarrollo con bun).".to_string()
    })?;
    let mut last_error = String::new();
    for offset in 0..FALLBACK_PORTS {
        let port = initial_port.saturating_add(offset);
        match spawn_sidecar_at(&launch, port, &data_dir) {
            Ok((sidecar, bound)) => {
                return Ok((format!("http://{LOOPBACK_HOST}:{bound}"), sidecar));
            }
            Err(error) => {
                last_error = error;
            }
        }
    }
    Err(if last_error.is_empty() {
        "El servidor local no pudo iniciar.".to_string()
    } else {
        last_error
    })
}

pub(crate) fn start_backend(
    status: &Arc<Mutex<BackendStatus>>,
) -> (BackendRuntime, Option<Sidecar>) {
    let preferred_port = configured_service_port();
    let preferred_url = format!("http://{LOOPBACK_HOST}:{preferred_port}");
    let (base_url, sidecar, startup_error) = match start_sidecar(preferred_port) {
        Ok((base_url, sidecar)) => (base_url, Some(sidecar), String::new()),
        Err(error) if error == "__reuse__" => (preferred_url, None, String::new()),
        Err(error) => (preferred_url, None, error),
    };
    if let Ok(mut guard) = status.lock() {
        guard.address = base_url.clone();
        guard.healthy = false;
        guard.checked = true;
    }
    let snapshot = Arc::new(Mutex::new(BackendSnapshot {
        server_url: base_url.clone(),
        error: startup_error.clone(),
        ..BackendSnapshot::default()
    }));
    let (tx, rx) = mpsc::channel();
    let stream = Arc::new(TikTokLiveState::default());
    let stream_ui = Arc::new(Mutex::new(StreamUi::default()));
    let runtime = BackendRuntime {
        base_url: base_url.clone(),
        snapshot: snapshot.clone(),
        tx,
        stream,
        stream_ui,
    };
    let worker_snapshot = snapshot;
    std::thread::Builder::new()
        .name("afklivedesk-api".to_string())
        .spawn(move || api_worker(base_url, worker_snapshot, rx))
        .ok();
    (runtime, sidecar)
}

pub(crate) fn submit_stream_action(
    stream: Arc<TikTokLiveState>,
    ui: Arc<Mutex<StreamUi>>,
    action: StreamAction,
) {
    {
        let mut guard = match ui.lock() {
            Ok(guard) => guard,
            Err(_) => return,
        };
        if guard.busy {
            return;
        }
        guard.busy = true;
        guard.error.clear();
        guard.message = match action {
            StreamAction::CheckEligibility => {
                "Consultando elegibilidad de la cuenta...".to_string()
            }
            StreamAction::Start { .. } => "Creando sala y arrancando relés RTMP...".to_string(),
            StreamAction::Stop => "Deteniendo relés y finalizando sala...".to_string(),
            StreamAction::Pause => "Pausando sala en TikTok...".to_string(),
            StreamAction::Resume => "Reanudando sala en TikTok...".to_string(),
        };
    }
    std::thread::Builder::new()
        .name("afklivedesk-stream".to_string())
        .spawn(move || {
            let cookies = cookies_path();
            let result: Result<(), String> = match action {
                StreamAction::CheckEligibility => {
                    match tiktok_rtmp::block_on(tiktok_rtmp::check_eligibility_shared(
                        &cookies, None, None,
                    )) {
                        Ok(caps) => {
                            if let Ok(mut guard) = ui.lock() {
                                guard.eligibility_checked = true;
                                guard.can_go_live = caps.can_go_live;
                                guard.blocked_reason = caps.blocked_reason.unwrap_or_default().to_string();
                                guard.phase = if caps.can_go_live {
                                    RoomPhase::Ready
                                } else {
                                    RoomPhase::Draft
                                };
                                guard.message = if caps.can_go_live {
                                    if caps.allow_multi_stream {
                                        "Cuenta habilitada para emitir; multistream permitido.".to_string()
                                    } else {
                                        "Cuenta habilitada para emitir en un diseño.".to_string()
                                    }
                                } else if guard.blocked_reason.is_empty() {
                                    "La cuenta no está habilitada para emitir.".to_string()
                                } else {
                                    format!("Cuenta no habilitada: {}", guard.blocked_reason)
                                };
                            }
                            Ok(())
                        }
                        Err(error) => Err(safe_error("elegibilidad", &error)),
                    }
                }
                StreamAction::Start {
                    title,
                    dual_layout,
                } => {
                    let config = room::RoomConfig {
                        title,
                        category_id: None,
                        game_tag_id: None,
                        topic_id: None,
                        region: None,
                        dual_layout,
                        gen_replay: false,
                        age_restricted: false,
                    };
                    match tiktok_rtmp::block_on(tiktok_rtmp::start_stream_shared(
                        &stream, &cookies, &config, None,
                    )) {
                        Ok(response) => {
                            if let Ok(mut guard) = ui.lock() {
                                guard.phase = RoomPhase::Live;
                                guard.room_id = response.room_id.clone();
                                guard.can_go_live = true;
                                guard.blocked_reason.clear();
                                guard.message = if response.is_dual {
                                    format!(
                                        "Sala {} en vivo. Relés RTMP activos en {} y {}.",
                                        response.room_id,
                                        LANDSCAPE_PORT,
                                        PORTRAIT_PORT
                                    )
                                } else {
                                    format!(
                                        "Sala {} en vivo. Relé RTMP activo en {}.",
                                        response.room_id, LANDSCAPE_PORT
                                    )
                                };
                            }
                            Ok(())
                        }
                        Err(error) => Err(safe_error("inicio", &error)),
                    }
                }
                StreamAction::Stop => {
                    match tiktok_rtmp::block_on(tiktok_rtmp::stop_stream_shared(&stream)) {
                        Ok(response) => {
                            if let Ok(mut guard) = ui.lock() {
                                guard.phase = RoomPhase::Ended;
                                guard.message = if response.room_finished {
                                    format!(
                                        "Sala {} finalizada ({} relés detenidos, verificación {}).",
                                        response.room_id.unwrap_or_default(),
                                        response.relays_stopped,
                                        if response.verified { "confirmada" } else { "pendiente" }
                                    )
                                } else {
                                    format!(
                                        "Relés detenidos ({}). La sala sigue abierta en TikTok: {}.",
                                        response.relays_stopped,
                                        response.finish_reason.unwrap_or_else(|| "sin detalle".to_string())
                                    )
                                };
                                if response.room_finished {
                                    guard.room_id.clear();
                                }
                            }
                            Ok(())
                        }
                        Err(error) => Err(safe_error("detención", &error)),
                    }
                }
                StreamAction::Pause => {
                    match tiktok_rtmp::block_on(tiktok_rtmp::pause_stream_shared(&stream)) {
                        Ok(response) => {
                            if let Ok(mut guard) = ui.lock() {
                                guard.phase = RoomPhase::Paused;
                                guard.message = format!(
                                    "Sala {} pausada ({} relés detenidos).",
                                    response.room_id, response.relays_stopped
                                );
                            }
                            Ok(())
                        }
                        Err(error) => Err(safe_error("pausa", &error)),
                    }
                }
                StreamAction::Resume => {
                    match tiktok_rtmp::block_on(tiktok_rtmp::resume_stream_shared(&stream)) {
                        Ok(response) => {
                            if let Ok(mut guard) = ui.lock() {
                                guard.phase = RoomPhase::Live;
                                guard.message = format!(
                                    "Sala {} reanudada ({} relés reiniciados).",
                                    response.room_id, response.relays_restarted
                                );
                            }
                            Ok(())
                        }
                        Err(error) => Err(safe_error("reanudación", &error)),
                    }
                }
            };
            if let Ok(mut guard) = ui.lock() {
                guard.busy = false;
                if let Err(error) = result {
                    guard.error = error.clone();
                    guard.message = format!("No se pudo completar la operación de emisión: {error}");
                }
            }
        })
        .ok();
}

fn safe_error(stage: &str, error: &impl serde::Serialize) -> String {
    let detail = serde_json::to_string(error).unwrap_or_else(|_| "error desconocido".to_string());
    redact_diagnostic_text(&format!("{stage}: {detail}"))
}

fn build_client() -> reqwest::blocking::Client {
    reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(4))
        .no_proxy()
        .build()
        .unwrap_or_else(|_| reqwest::blocking::Client::new())
}

fn api_get(client: &reqwest::blocking::Client, base: &str, path: &str) -> Result<Value, String> {
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    let response = client
        .get(url)
        .send()
        .map_err(|error| redact_diagnostic_text(&error.to_string()))?;
    let status = response.status();
    let text = response.text().unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            sanitize_api_error(&text)
        ));
    }
    serde_json::from_str(&text).map_err(|error| format!("Respuesta JSON inválida: {error}"))
}

fn api_send_json(
    client: &reqwest::blocking::Client,
    base: &str,
    method: reqwest::Method,
    path: &str,
    body: Value,
) -> Result<Value, String> {
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    let response = client
        .request(method, url)
        .json(&body)
        .send()
        .map_err(|error| redact_diagnostic_text(&error.to_string()))?;
    let status = response.status();
    let text = response.text().unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            sanitize_api_error(&text)
        ));
    }
    if text.trim().is_empty() {
        Ok(json!({}))
    } else {
        serde_json::from_str(&text).map_err(|error| format!("Respuesta JSON inválida: {error}"))
    }
}

fn sanitize_api_error(text: &str) -> String {
    let trimmed = text.trim();
    let short: String = trimmed.chars().take(240).collect();
    redact_diagnostic_text(&short)
}

fn response_result(response: reqwest::blocking::Response) -> Result<Value, String> {
    let status = response.status();
    let text = response.text().unwrap_or_default();
    if !status.is_success() {
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            sanitize_api_error(&text)
        ));
    }
    if text.trim().is_empty() {
        Ok(json!({}))
    } else {
        serde_json::from_str(&text).map_err(|error| format!("Respuesta JSON inválida: {error}"))
    }
}

fn api_upload_media(
    client: &reqwest::blocking::Client,
    base: &str,
    name: &str,
    content_type: &str,
    bytes: Vec<u8>,
) -> Result<Value, String> {
    if !name.is_ascii() || name.trim().is_empty() {
        return Err("El nombre del archivo debe ser ASCII y no estar vacío.".to_string());
    }
    let url = format!("{}/api/media", base.trim_end_matches('/'));
    let response = client
        .post(url)
        .header("x-file-name", name.trim())
        .header(reqwest::header::CONTENT_TYPE, content_type)
        .body(bytes)
        .send()
        .map_err(|error| redact_diagnostic_text(&error.to_string()))?;
    response_result(response)
}

fn api_get_bytes(
    client: &reqwest::blocking::Client,
    base: &str,
    path: &str,
) -> Result<Vec<u8>, String> {
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    let response = client
        .get(url)
        .send()
        .map_err(|error| redact_diagnostic_text(&error.to_string()))?;
    let status = response.status();
    if !status.is_success() {
        let text = response.text().unwrap_or_default();
        return Err(format!(
            "HTTP {}: {}",
            status.as_u16(),
            sanitize_api_error(&text)
        ));
    }
    response
        .bytes()
        .map(|bytes| bytes.to_vec())
        .map_err(|error| format!("No se pudo leer la vista previa: {error}"))
}

fn percent_encode(raw: &str) -> String {
    let mut out = String::new();
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

fn api_worker(base: String, shared: Arc<Mutex<BackendSnapshot>>, rx: Receiver<BackendCommand>) {
    let client = build_client();
    let mut tick: u64 = 0;
    let mut update_deadline = Instant::now();
    loop {
        let command = rx.recv_timeout(Duration::from_millis(1200));
        if let Ok(command) = command {
            handle_command(&client, &base, &shared, command);
            while let Ok(next) = rx.try_recv() {
                handle_command(&client, &base, &shared, next);
            }
        }
        tick += 1;
        refresh_snapshot(&client, &base, &shared, tick > 1, tick);
        if Instant::now() >= update_deadline {
            let channel = shared
                .lock()
                .map(|guard| guard.update_channel.clone())
                .unwrap_or_else(|_| "canary".to_string());
            let _ = refresh_update_check(&client, &base, &shared, &channel);
            update_deadline = Instant::now() + Duration::from_secs(45);
        }
        let _ = refresh_update_status(&client, &base, &shared);
    }
}

fn set_notice(shared: &Arc<Mutex<BackendSnapshot>>, message: impl Into<String>) {
    if let Ok(mut guard) = shared.lock() {
        guard.notice = message.into();
    }
}

fn set_ops_notice(shared: &Arc<Mutex<BackendSnapshot>>, message: impl Into<String>) {
    if let Ok(mut guard) = shared.lock() {
        guard.ops_notice = message.into();
    }
}

fn current_channel(shared: &Arc<Mutex<BackendSnapshot>>) -> String {
    shared
        .lock()
        .map(|guard| guard.update_channel.clone())
        .unwrap_or_else(|_| "canary".to_string())
}

/// Envía una lista de reglas completa al servidor y aplica la revisión devuelta.
fn put_rules(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    rules: Vec<Value>,
    revision: u64,
) -> Result<(), String> {
    let updated = api_send_json(
        client,
        base,
        reqwest::Method::PUT,
        "/api/multichat/rules",
        json!({"revision": revision, "rules": rules}),
    )?;
    if let Ok(mut guard) = shared.lock() {
        apply_rules(&mut guard, &updated);
    }
    Ok(())
}

fn handle_command(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    command: BackendCommand,
) {
    match command {
        BackendCommand::Refresh => {
            refresh_snapshot(client, base, shared, true, 0);
            set_notice(shared, "Estado actualizado desde el servidor local.");
        }
        BackendCommand::ToggleRule { id, enabled } => {
            let (mut raw, revision) = match shared.lock() {
                Ok(guard) => (guard.rules_raw.clone(), guard.rules_revision),
                Err(_) => return,
            };
            let Some(rules) = raw.get_mut("rules").and_then(Value::as_array_mut) else {
                set_notice(shared, "No hay reglas cargadas del servidor local.");
                return;
            };
            for rule in rules.iter_mut() {
                if rule.get("id").and_then(Value::as_str) == Some(id.as_str()) {
                    rule["enabled"] = Value::Bool(enabled);
                }
            }
            match put_rules(client, base, shared, rules.clone(), revision) {
                Ok(()) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.notice = "Regla actualizada en el servidor local.".to_string();
                    }
                }
                Err(error) => set_notice(
                    shared,
                    format!(
                        "No se pudo guardar la regla: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::SaveRule { raw } => {
            let Some(rule_id) = raw.get("id").and_then(Value::as_str).map(str::to_string) else {
                set_notice(shared, "La regla necesita un identificador válido.");
                return;
            };
            let (existing, revision) = match shared.lock() {
                Ok(guard) => (
                    guard
                        .rules_raw
                        .get("rules")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default(),
                    guard.rules_revision,
                ),
                Err(_) => return,
            };
            let mut rules = existing;
            if let Some(slot) = rules
                .iter_mut()
                .find(|item| item.get("id").and_then(Value::as_str) == Some(rule_id.as_str()))
            {
                *slot = raw;
            } else {
                rules.push(raw);
            }
            match put_rules(client, base, shared, rules, revision) {
                Ok(()) => set_notice(shared, format!("Regla {rule_id} guardada.")),
                Err(error) => set_notice(
                    shared,
                    format!(
                        "No se pudo guardar la regla: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::DeleteRule { id } => {
            let (existing, revision) = match shared.lock() {
                Ok(guard) => (
                    guard
                        .rules_raw
                        .get("rules")
                        .and_then(Value::as_array)
                        .cloned()
                        .unwrap_or_default(),
                    guard.rules_revision,
                ),
                Err(_) => return,
            };
            let rules: Vec<Value> = existing
                .into_iter()
                .filter(|item| item.get("id").and_then(Value::as_str) != Some(id.as_str()))
                .collect();
            match put_rules(client, base, shared, rules, revision) {
                Ok(()) => set_notice(shared, format!("Regla {id} eliminada.")),
                Err(error) => set_notice(
                    shared,
                    format!(
                        "No se pudo eliminar la regla: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::Simulate { request } => {
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/multichat/simulate",
                request,
            ) {
                Ok(result) => {
                    let (actions, summary) = summarize_simulation(&result);
                    if let Ok(mut guard) = shared.lock() {
                        guard.simulate_actions = actions;
                        guard.ops_notice = summary;
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo simular el evento: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::ResetRanking => {
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/multichat/ranking/reset",
                json!({}),
            ) {
                Ok(_) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.ranking_notice =
                            "Ranking y puntos de sala reiniciados en el servidor.".to_string();
                        guard.notice = guard.ranking_notice.clone();
                    }
                }
                Err(error) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.ranking_notice = format!("No se pudo reiniciar el ranking: {error}");
                    }
                }
            }
        }
        BackendCommand::Connect { platform, value } => {
            let trimmed = value.trim();
            let result = match platform.as_str() {
                "tiktok" => {
                    if trimmed.is_empty() {
                        Err("Escribe el usuario de TikTok antes de conectar.".to_string())
                    } else {
                        api_send_json(
                            client,
                            base,
                            reqwest::Method::POST,
                            "/api/multichat/tiktok",
                            json!({"username": trimmed}),
                        )
                    }
                }
                "twitch" => api_send_json(
                    client,
                    base,
                    reqwest::Method::POST,
                    "/api/multichat/twitch",
                    json!({}),
                ),
                "kick" => api_send_json(
                    client,
                    base,
                    reqwest::Method::POST,
                    "/api/multichat/connectors/kick/connect",
                    if trimmed.is_empty() {
                        json!({})
                    } else {
                        json!({"channel": trimmed})
                    },
                ),
                "youtube" => api_send_json(
                    client,
                    base,
                    reqwest::Method::POST,
                    "/api/multichat/connectors/youtube/connect",
                    if trimmed.is_empty() {
                        json!({})
                    } else {
                        json!({"source": trimmed})
                    },
                ),
                "obs" => api_send_json(
                    client,
                    base,
                    reqwest::Method::POST,
                    "/api/multichat/obs",
                    json!({}),
                ),
                _ => Err("Plataforma desconocida.".to_string()),
            };
            match result {
                Ok(_) => {
                    refresh_snapshot(client, base, shared, false, 0);
                    set_notice(
                        shared,
                        format!(
                            "Conexión de {} actualizada.",
                            platform_display_name(&platform)
                        ),
                    );
                }
                Err(error) => set_notice(
                    shared,
                    format!(
                        "No se pudo conectar {}: {}",
                        platform_display_name(&platform),
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::Disconnect { platform } => {
            let result = match platform.as_str() {
                "tiktok" => api_send_json(
                    client,
                    base,
                    reqwest::Method::DELETE,
                    "/api/multichat/tiktok",
                    json!({}),
                ),
                "twitch" => api_send_json(
                    client,
                    base,
                    reqwest::Method::DELETE,
                    "/api/multichat/twitch",
                    json!({}),
                ),
                "kick" | "youtube" => api_send_json(
                    client,
                    base,
                    reqwest::Method::POST,
                    &format!("/api/multichat/connectors/{platform}/disconnect"),
                    json!({}),
                ),
                "obs" => api_send_json(
                    client,
                    base,
                    reqwest::Method::DELETE,
                    "/api/multichat/obs",
                    json!({}),
                ),
                _ => Err("Plataforma desconocida.".to_string()),
            };
            match result {
                Ok(_) => {
                    refresh_snapshot(client, base, shared, false, 0);
                    set_notice(
                        shared,
                        format!("{} desconectado.", platform_display_name(&platform)),
                    );
                }
                Err(error) => set_notice(
                    shared,
                    format!(
                        "No se pudo desconectar {}: {}",
                        platform_display_name(&platform),
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::RefreshObsScenes => {
            match api_get(client, base, "/api/multichat/obs/scenes") {
                Ok(value) => {
                    let scenes = parse_scene_list(&value);
                    if let Ok(mut guard) = shared.lock() {
                        let count = scenes.len();
                        guard.obs.scenes = scenes;
                        guard.ops_notice = format!("Escenas de OBS actualizadas: {count}.");
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudieron leer las escenas de OBS: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::SetObsScene { scene } => {
            let result = api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/multichat/obs/scenes",
                json!({"scene": scene}),
            );
            match result {
                Ok(_) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.obs.current_scene = scene.clone();
                        guard.ops_notice = format!("Escena de OBS activada: {scene}");
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo cambiar de escena: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::UploadMedia {
            name,
            content_type,
            bytes,
        } => match api_upload_media(client, base, &name, &content_type, bytes) {
            Ok(_) => {
                refresh_media(client, base, shared);
                set_ops_notice(shared, format!("Media subida: {name}"));
            }
            Err(error) => set_ops_notice(
                shared,
                format!(
                    "No se pudo subir la media: {}",
                    redact_diagnostic_text(&error)
                ),
            ),
        },
        BackendCommand::RenameMedia { id, name } => {
            match api_send_json(
                client,
                base,
                reqwest::Method::PATCH,
                &format!("/api/media/{id}"),
                json!({"name": name.trim()}),
            ) {
                Ok(_) => {
                    refresh_media(client, base, shared);
                    set_ops_notice(shared, format!("Media renombrada: {}", name.trim()));
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo renombrar la media: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::DeleteMedia { id } => {
            match api_send_json(
                client,
                base,
                reqwest::Method::DELETE,
                &format!("/api/media/{id}"),
                json!({}),
            ) {
                Ok(_) => {
                    refresh_media(client, base, shared);
                    if let Ok(mut guard) = shared.lock() {
                        if guard
                            .media_preview
                            .as_ref()
                            .map(|preview| preview.id == id)
                            .unwrap_or(false)
                        {
                            guard.media_preview = None;
                        }
                    }
                    set_ops_notice(shared, "Media eliminada de la biblioteca.");
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo eliminar la media: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::PreviewMedia { id, url } => {
            if url.starts_with("http://") || url.starts_with("https://") {
                set_ops_notice(
                    shared,
                    "La vista previa solo acepta archivos servidos por el servidor local.",
                );
                return;
            }
            let path = if url.starts_with('/') {
                url.clone()
            } else {
                format!("/media/{url}")
            };
            let (name, kind) = shared
                .lock()
                .ok()
                .and_then(|guard| {
                    guard
                        .media
                        .iter()
                        .find(|item| item.id == id)
                        .map(|item| (item.name.clone(), item.raw_kind.clone()))
                })
                .unwrap_or_else(|| (id.clone(), String::new()));
            match api_get_bytes(client, base, &path) {
                Ok(bytes) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.media_preview = Some(MediaPreview {
                            id,
                            name,
                            kind,
                            bytes,
                            error: String::new(),
                        });
                        guard.ops_notice = "Vista previa actualizada.".to_string();
                    }
                }
                Err(error) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.media_preview = Some(MediaPreview {
                            id,
                            name,
                            kind,
                            bytes: Vec::new(),
                            error: redact_diagnostic_text(&error),
                        });
                    }
                }
            }
        }
        BackendCommand::SearchMedia { query, media_type } => {
            let trimmed = query.trim();
            if trimmed.is_empty() {
                set_ops_notice(shared, "Escribe un término para buscar media.");
                return;
            }
            let encoded = percent_encode(trimmed);
            let path = if media_type == "audio" {
                format!("/api/sounds/search?q={encoded}&page=1")
            } else {
                format!("/api/media/search?type={media_type}&q={encoded}&page=1")
            };
            match api_get(client, base, &path) {
                Ok(value) => {
                    let results = parse_media_search(&value);
                    let count = results.len();
                    if let Ok(mut guard) = shared.lock() {
                        guard.media_search = results;
                        guard.ops_notice = format!("Búsqueda de media: {count} resultados.");
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo buscar media: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::ImportMedia { url, name, kind } => {
            let trimmed_url = url.trim();
            if !(trimmed_url.starts_with("https://")
                || trimmed_url.starts_with("http://127.0.0.1")
                || trimmed_url.starts_with("http://localhost"))
            {
                set_ops_notice(shared, "La URL de importación debe usar https.");
                return;
            }
            let mut body = json!({"url": trimmed_url});
            if !name.trim().is_empty() {
                body["name"] = json!(name.trim());
            }
            if !kind.trim().is_empty() {
                body["kind"] = json!(kind.trim());
            }
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/media/import",
                body,
            ) {
                Ok(_) => {
                    refresh_media(client, base, shared);
                    set_ops_notice(shared, "Media importada a la biblioteca.");
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo importar la media: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::RevealMedia { id } => {
            let path = if id.is_empty() {
                "/api/media/reveal".to_string()
            } else {
                format!("/api/media/{id}/reveal")
            };
            match api_send_json(client, base, reqwest::Method::POST, &path, json!({})) {
                Ok(_) => set_ops_notice(shared, "Carpeta de media abierta en el explorador."),
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo abrir la carpeta de media: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::LoadOverlaySource { name } => {
            match api_get(client, base, &format!("/api/overlays/{name}/source")) {
                Ok(value) => {
                    let source = parse_overlay_source(&name, &value);
                    if let Ok(mut guard) = shared.lock() {
                        guard.overlay_source = source;
                        guard.ops_notice = format!("Fuente de overlay {name} cargada.");
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo leer la fuente del overlay: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::SaveOverlaySource {
            name,
            html,
            css,
            js,
        } => {
            if html.trim().is_empty() {
                set_ops_notice(shared, "El HTML del overlay no puede estar vacío.");
                return;
            }
            match api_send_json(
                client,
                base,
                reqwest::Method::PUT,
                &format!("/api/overlays/{name}/source"),
                json!({"html": html, "css": css, "js": js}),
            ) {
                Ok(_) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.overlay_source = OverlaySource {
                            name: name.clone(),
                            html,
                            css,
                            js,
                            customized: true,
                            loaded: true,
                        };
                        guard.ops_notice = format!("Overlay {name} personalizado y guardado.");
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo guardar el overlay: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::ResetOverlaySource { name } => {
            match api_send_json(
                client,
                base,
                reqwest::Method::DELETE,
                &format!("/api/overlays/{name}/source"),
                json!({}),
            ) {
                Ok(_) => {
                    if let Ok(guard) =
                        api_get(client, base, &format!("/api/overlays/{name}/source"))
                    {
                        let source = parse_overlay_source(&name, &guard);
                        if let Ok(mut state) = shared.lock() {
                            state.overlay_source = source;
                            state.ops_notice = format!("Overlay {name} restaurado al diseño base.");
                        }
                    }
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo restaurar el overlay: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::AlertControl { action } => {
            if action != "skip" && action != "clear" {
                return;
            }
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/overlays/alerts/control",
                json!({"action": action}),
            ) {
                Ok(_) => set_ops_notice(
                    shared,
                    if action == "skip" {
                        "Alerta actual omitida."
                    } else {
                        "Cola de alertas vaciada."
                    },
                ),
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo controlar las alertas: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::TtsControl { action } => {
            if !matches!(action.as_str(), "skip" | "clear" | "mute" | "unmute") {
                return;
            }
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                "/api/tts/control",
                json!({"action": action}),
            ) {
                Ok(_) => {
                    refresh_snapshot(client, base, shared, false, 0);
                    set_ops_notice(shared, format!("Control TTS aplicado: {action}."));
                }
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo controlar TTS: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::PlaySoundboard { id } => {
            match api_send_json(
                client,
                base,
                reqwest::Method::POST,
                &format!("/api/soundboard/{id}/play"),
                json!({}),
            ) {
                Ok(_) => set_ops_notice(shared, format!("Soundboard reproducido: {id}.")),
                Err(error) => set_ops_notice(
                    shared,
                    format!(
                        "No se pudo reproducir el pad: {}",
                        redact_diagnostic_text(&error)
                    ),
                ),
            }
        }
        BackendCommand::CheckUpdates => {
            let channel = current_channel(shared);
            if let Err(error) = refresh_update_check(client, base, shared, &channel) {
                if let Ok(mut guard) = shared.lock() {
                    guard.update_check.error = error;
                }
            }
        }
        BackendCommand::SetUpdateChannel(channel) => {
            let channel = match crate::updater::normalize_channel(&channel) {
                Ok(channel) => channel,
                Err(error) => {
                    set_notice(shared, error);
                    return;
                }
            };
            let result = api_send_json(
                client,
                base,
                reqwest::Method::PUT,
                "/api/updates/channel",
                json!({"channel": channel}),
            );
            match result {
                Ok(_) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.update_channel = channel.to_string();
                    }
                    let _ = refresh_update_check(client, base, shared, channel);
                }
                Err(error) => set_notice(
                    shared,
                    format!("No se pudo cambiar el canal de actualización: {error}"),
                ),
            }
        }
        BackendCommand::DownloadUpdate => {
            let channel = current_channel(shared);
            let path = format!("/api/updates/install?channel={channel}");
            match api_send_json(client, base, reqwest::Method::POST, &path, json!({})) {
                Ok(_) => set_notice(shared, "Descarga del instalador iniciada.".to_string()),
                Err(error) => {
                    if let Ok(mut guard) = shared.lock() {
                        guard.update_install = UpdateInstall {
                            status: "error".to_string(),
                            message: format!("No se pudo iniciar la descarga: {error}"),
                            ..UpdateInstall::default()
                        };
                    }
                }
            }
        }
        BackendCommand::InstallUpdate => match install_downloaded_update(shared) {
            Ok(tag) => {
                let notice = if tag.is_empty() {
                    "Instalador verificado e iniciado en modo silencioso.".to_string()
                } else {
                    format!("Instalador {tag} verificado e iniciado; la shell se reiniciará.")
                };
                if let Ok(mut guard) = shared.lock() {
                    guard.ops_notice = notice.clone();
                    guard.update_install.status = "installing".to_string();
                    guard.update_install.message = notice;
                    guard.restart_requested = true;
                }
            }
            Err(error) => {
                if let Ok(mut guard) = shared.lock() {
                    guard.ops_notice = error.clone();
                    guard.update_install.status = "error".to_string();
                    guard.update_install.message = error;
                }
            }
        },
    }
}

fn install_downloaded_update(shared: &Arc<Mutex<BackendSnapshot>>) -> Result<String, String> {
    let (path, size, expected, tag) = shared
        .lock()
        .map(|guard| {
            (
                guard.update_install.file_path.clone(),
                guard.update_install.size,
                if !guard.update_check.expected_sha256.is_empty() {
                    guard.update_check.expected_sha256.clone()
                } else {
                    guard.update_install.sha256.clone()
                },
                guard.update_install.tag.clone(),
            )
        })
        .map_err(|_| "No se pudo leer el estado de actualización.".to_string())?;
    if path.trim().is_empty() {
        return Err("No hay un instalador descargado para ejecutar.".to_string());
    }
    if expected.trim().is_empty() {
        return Err(
            "El instalador no tiene SHA-256 de referencia; se cancela la instalación.".to_string(),
        );
    }
    let digest =
        crate::updater::verify_downloaded_package(std::path::Path::new(&path), &expected, size)?;
    crate::updater::install_verified_package(std::path::Path::new(&path), &digest, size, true)?;
    let data_dir = app_data_dir();
    crate::updater::write_restart_notice(&data_dir, &tag)?;
    Ok(tag)
}

fn summarize_simulation(result: &Value) -> (Vec<String>, String) {
    let matched = result
        .get("matched")
        .and_then(Value::as_u64)
        .or_else(|| {
            result
                .get("actions")
                .and_then(Value::as_array)
                .map(|a| a.len() as u64)
        })
        .unwrap_or(0);
    let mut lines = Vec::new();
    if let Some(actions) = result.get("actions").and_then(Value::as_array) {
        for action in actions {
            let rule = action
                .get("ruleName")
                .and_then(Value::as_str)
                .unwrap_or("regla");
            let steps = action
                .get("steps")
                .and_then(Value::as_array)
                .map(|steps| {
                    steps
                        .iter()
                        .filter_map(|step| step.get("kind").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            lines.push(format!("{rule}: {steps}"));
        }
    }
    if let Some(conflicts) = result.get("conflicts").and_then(Value::as_array) {
        for conflict in conflicts {
            let names = conflict
                .get("ruleNames")
                .and_then(Value::as_array)
                .map(|names| {
                    names
                        .iter()
                        .filter_map(Value::as_str)
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .unwrap_or_default();
            lines.push(format!("Conflicto entre reglas: {names}"));
        }
    }
    let summary = if lines.is_empty() {
        format!("Simulación completada: {matched} acciones.")
    } else {
        format!("Simulación: {matched} acciones. {}", lines.join(" · "))
    };
    (lines, summary)
}

fn refresh_media(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
) {
    if let Ok(media) = api_get(client, base, "/api/media") {
        let items = parse_media(&media);
        if let Ok(mut guard) = shared.lock() {
            guard.media = items;
        }
    }
}

fn refresh_snapshot(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    include_rules: bool,
    tick: u64,
) {
    let Ok(status) = api_get(client, base, "/api/multichat/status") else {
        if let Ok(mut guard) = shared.lock() {
            guard.connected = false;
            guard.error = "Servidor local sin respuesta en /api/multichat/status.".to_string();
        }
        return;
    };
    let history = api_get(
        client,
        base,
        &format!("/api/multichat/history?limit={HISTORY_LIMIT}"),
    )
    .ok();
    let (feed, viewers) = history
        .as_ref()
        .map(parse_history)
        .unwrap_or_else(|| (Vec::new(), Vec::new()));
    let platforms = parse_platforms(&status, &viewers);
    let obs_status = parse_obs_status(&status);
    let tts = parse_tts(&status);
    if let Ok(mut guard) = shared.lock() {
        guard.connected = true;
        guard.error.clear();
        guard.platforms = platforms;
        guard.feed = feed;
        guard.obs = obs_status;
        guard.tts = tts;
    }
    if include_rules {
        if let Ok(rules) = api_get(client, base, "/api/multichat/rules") {
            if let Ok(mut guard) = shared.lock() {
                apply_rules(&mut guard, &rules);
            }
        }
    }
    refresh_media(client, base, shared);
    if tick == 0 || tick % 10 == 1 {
        if let Ok(soundboard) = api_get(client, base, "/api/soundboard") {
            let pads = parse_soundboard(&soundboard);
            if let Ok(mut guard) = shared.lock() {
                guard.soundboard = pads;
            }
        }
    }
    refresh_ranking(client, base, shared);
}

fn apply_rules(snapshot: &mut BackendSnapshot, rules: &Value) {
    let revision = rules.get("revision").and_then(Value::as_u64).unwrap_or(0);
    let mut parsed = Vec::new();
    if let Some(items) = rules.get("rules").and_then(Value::as_array) {
        for item in items {
            let id = item
                .get("id")
                .and_then(Value::as_str)
                .unwrap_or_default()
                .to_string();
            let name = item
                .get("name")
                .and_then(Value::as_str)
                .unwrap_or("Regla sin nombre")
                .to_string();
            let trigger = item
                .get("trigger")
                .and_then(|trigger| {
                    trigger
                        .get("types")
                        .and_then(Value::as_array)
                        .map(|types| {
                            types
                                .iter()
                                .filter_map(Value::as_str)
                                .collect::<Vec<_>>()
                                .join(", ")
                        })
                        .filter(|text| !text.is_empty())
                        .or_else(|| {
                            trigger
                                .get("type")
                                .and_then(Value::as_str)
                                .map(str::to_string)
                        })
                })
                .unwrap_or_else(|| "evento".to_string());
            let steps = item
                .get("steps")
                .and_then(Value::as_array)
                .map(|steps| {
                    steps
                        .iter()
                        .filter_map(|step| step.get("kind").and_then(Value::as_str))
                        .map(str::to_string)
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .filter(|text| !text.is_empty())
                .unwrap_or_else(|| "accion del servidor".to_string());
            let enabled = item
                .get("enabled")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            parsed.push(AutomationRule {
                id,
                name,
                trigger,
                action: steps,
                enabled,
            });
        }
    }
    snapshot.rules = parsed;
    snapshot.rules_raw = rules.clone();
    snapshot.rules_revision = revision;
}

fn parse_platforms(status: &Value, viewers: &[(String, u32)]) -> Vec<PlatformSnapshot> {
    let mut platforms = Vec::new();
    for key in ["tiktok", "twitch", "kick", "youtube"] {
        let Some(item) = status.get(key) else {
            continue;
        };
        let state = item
            .get("state")
            .and_then(Value::as_str)
            .unwrap_or("disconnected")
            .to_string();
        let detail = item
            .get("error")
            .and_then(Value::as_str)
            .map(str::to_string)
            .or_else(|| {
                item.get("account")
                    .and_then(|account| account.get("displayName"))
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .or_else(|| {
                item.get("channel")
                    .and_then(Value::as_str)
                    .map(str::to_string)
            })
            .unwrap_or_default();
        let view = viewers
            .iter()
            .find(|(platform, _)| platform == key)
            .map(|(_, count)| *count)
            .unwrap_or(0);
        platforms.push(PlatformSnapshot {
            platform: key.to_string(),
            name: platform_display_name(key).to_string(),
            state,
            viewers: view,
            detail,
        });
    }
    platforms
}

fn parse_history(history: &Value) -> (Vec<FeedMessage>, Vec<(String, u32)>) {
    let mut feed = Vec::new();
    let mut viewers: Vec<(String, u32)> = Vec::new();
    let Some(events) = history.get("events").and_then(Value::as_array) else {
        return (feed, viewers);
    };
    let mut ordered: Vec<&Value> = events.iter().collect();
    ordered.reverse();
    for event in ordered.into_iter().take(HISTORY_LIMIT) {
        let platform = event
            .get("platform")
            .and_then(Value::as_str)
            .unwrap_or("system")
            .to_string();
        let kind_name = event
            .get("type")
            .and_then(Value::as_str)
            .unwrap_or("system");
        if kind_name == "viewers" {
            if let Some(count) = event.get("viewers").and_then(Value::as_u64) {
                let count = count.min(u32::MAX as u64) as u32;
                if let Some(entry) = viewers.iter_mut().find(|(key, _)| key == &platform) {
                    entry.1 = count;
                } else {
                    viewers.push((platform, count));
                }
            }
            continue;
        }
        let user = event.get("user");
        let user_name = user
            .and_then(|user| {
                user.get("displayName")
                    .and_then(Value::as_str)
                    .or_else(|| user.get("username").and_then(Value::as_str))
            })
            .unwrap_or("Sistema")
            .to_string();
        let body = match kind_name {
            "chat" => event
                .get("message")
                .and_then(|message| message.get("text"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string(),
            "gift" => {
                let gift = event.get("gift");
                let name = gift
                    .and_then(|gift| gift.get("name"))
                    .and_then(Value::as_str)
                    .unwrap_or("regalo");
                let count = gift
                    .and_then(|gift| gift.get("count"))
                    .and_then(Value::as_u64)
                    .unwrap_or(1);
                format!("Envió {name} x{count}")
            }
            "follow" => "Empezó a seguir".to_string(),
            "share" => "Compartió el directo".to_string(),
            "subscribe" => "Se suscribió".to_string(),
            "resubscribe" => "Renovó su suscripción".to_string(),
            "giftSubscribe" | "gift_subscribe" => "Envió una suscripción de regalo".to_string(),
            "bits" => {
                let count = event.get("bits").and_then(Value::as_u64).unwrap_or(0);
                format!("Envió {count} bits")
            }
            "raid" => {
                let count = event.get("viewers").and_then(Value::as_u64).unwrap_or(0);
                format!("Llegó con un raid de {count} espectadores")
            }
            "like" => {
                let count = event.get("count").and_then(Value::as_u64).unwrap_or(0);
                format!("Envió {count} me gusta")
            }
            "question" => event
                .get("question")
                .and_then(Value::as_str)
                .unwrap_or("Pregunta recibida")
                .to_string(),
            "system" => event
                .get("message")
                .and_then(Value::as_str)
                .unwrap_or("Evento del sistema")
                .to_string(),
            "join" => continue,
            "streamEnd" => "Transmisión finalizada".to_string(),
            _ => return_unknown_event(kind_name),
        };
        if body.trim().is_empty() && kind_name == "chat" {
            continue;
        }
        let kind = feed_kind(kind_name);
        let audience = audience_for(user);
        let time = event
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(|timestamp| timestamp.get(11..16))
            .unwrap_or("")
            .to_string();
        let id = event
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        feed.push(FeedMessage {
            id,
            platform,
            user: user_name,
            body,
            kind,
            audience,
            time,
        });
    }
    (feed, viewers)
}

fn return_unknown_event(kind: &str) -> String {
    format!("Evento: {kind}")
}

fn feed_kind(kind: &str) -> FeedKind {
    match kind {
        "gift" | "giftSubscribe" | "gift_subscribe" | "bits" | "raid" => FeedKind::Gift,
        "follow" => FeedKind::Follow,
        "share" => FeedKind::Share,
        "chat" | "question" | "like" => FeedKind::Chat,
        _ => FeedKind::System,
    }
}

fn audience_for(user: Option<&Value>) -> Audience {
    let Some(user) = user else {
        return Audience::Stranger;
    };
    if user
        .get("isSubscriber")
        .and_then(Value::as_bool)
        .unwrap_or(false)
        || user
            .get("isModerator")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || user
            .get("isBroadcaster")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        || user.get("isVip").and_then(Value::as_bool).unwrap_or(false)
    {
        Audience::Friend
    } else if user
        .get("isFollower")
        .and_then(Value::as_bool)
        .unwrap_or(false)
    {
        Audience::Follower
    } else {
        Audience::Stranger
    }
}

fn parse_media(media: &Value) -> Vec<MediaItem> {
    let mut items = Vec::new();
    let Some(entries) = media.get("media").and_then(Value::as_array) else {
        return items;
    };
    for entry in entries {
        let name = entry
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or("archivo")
            .to_string();
        let raw_kind = entry
            .get("kind")
            .and_then(Value::as_str)
            .unwrap_or("file")
            .to_string();
        let kind = match raw_kind.as_str() {
            "image" => "Imagen",
            "video" => "Video",
            "audio" => "Audio",
            other => other,
        }
        .to_string();
        let content_type = entry
            .get("contentType")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let size = entry.get("size").and_then(Value::as_u64).unwrap_or(0);
        let meta = if content_type.is_empty() {
            format!("{} bytes", size)
        } else {
            format!("{} · {} bytes", content_type, size)
        };
        let id = entry
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let url = entry
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        items.push(MediaItem {
            id,
            name,
            kind,
            raw_kind,
            meta,
            url,
            content_type,
            size,
        });
    }
    items
}

fn parse_obs_status(status: &Value) -> ObsSnapshot {
    let Some(obs) = status.get("obs") else {
        return ObsSnapshot {
            state: "disconnected".to_string(),
            ..ObsSnapshot::default()
        };
    };
    let state = obs
        .get("state")
        .and_then(Value::as_str)
        .unwrap_or("disconnected")
        .to_string();
    let current_scene = obs
        .get("currentScene")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let scenes = obs
        .get("scenes")
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let error = obs
        .get("error")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    ObsSnapshot {
        state,
        current_scene,
        scenes,
        error,
    }
}

fn parse_tts(status: &Value) -> TtsSnapshot {
    let Some(tts) = status.get("tts") else {
        return TtsSnapshot::default();
    };
    TtsSnapshot {
        pending: tts
            .get("pendingCount")
            .and_then(Value::as_u64)
            .unwrap_or(0)
            .min(u32::MAX as u64) as u32,
        speaking: tts
            .get("speakingText")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        muted: tts.get("muted").and_then(Value::as_bool).unwrap_or(false),
    }
}

fn parse_soundboard(value: &Value) -> Vec<SoundboardPad> {
    value
        .get("pads")
        .and_then(Value::as_array)
        .map(|pads| {
            pads.iter()
                .map(|pad| SoundboardPad {
                    id: pad
                        .get("id")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    label: pad
                        .get("label")
                        .and_then(Value::as_str)
                        .unwrap_or("Pad")
                        .to_string(),
                    shortcut: pad
                        .get("shortcut")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                })
                .filter(|pad| !pad.id.is_empty())
                .collect()
        })
        .unwrap_or_default()
}

fn parse_scene_list(value: &Value) -> Vec<String> {
    let array = value
        .as_array()
        .or_else(|| value.get("scenes").and_then(Value::as_array));
    array
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn parse_media_search(value: &Value) -> Vec<MediaSearchResult> {
    value
        .get("results")
        .and_then(Value::as_array)
        .map(|results| {
            results
                .iter()
                .map(|item| MediaSearchResult {
                    title: item
                        .get("title")
                        .and_then(Value::as_str)
                        .unwrap_or("Sin título")
                        .to_string(),
                    url: item
                        .get("url")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    thumb: item
                        .get("thumb")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                    page_url: item
                        .get("pageUrl")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                        .to_string(),
                })
                .collect()
        })
        .unwrap_or_default()
}

fn parse_overlay_source(name: &str, value: &Value) -> OverlaySource {
    OverlaySource {
        name: value
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or(name)
            .to_string(),
        html: value
            .get("html")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        css: value
            .get("css")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        js: value
            .get("js")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        customized: value
            .get("customized")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        loaded: true,
    }
}

fn refresh_ranking(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
) {
    let sessions = match api_get(client, base, "/api/sessions") {
        Ok(value) => value,
        Err(_) => return,
    };
    let Some(handle) = sessions
        .get("sessions")
        .and_then(Value::as_array)
        .and_then(|sessions| sessions.first())
        .and_then(|session| session.get("username"))
        .and_then(Value::as_str)
        .map(str::to_string)
    else {
        if let Ok(mut guard) = shared.lock() {
            guard.ranking.clear();
            guard.ranking_handle.clear();
        }
        return;
    };
    let points = match api_get(
        client,
        base,
        &format!("/api/sessions/{handle}/points?limit=12"),
    ) {
        Ok(value) => value,
        Err(_) => return,
    };
    let mut ranking: Vec<RankEntry> = points
        .get("viewers")
        .and_then(Value::as_array)
        .map(|viewers| {
            viewers
                .iter()
                .map(|viewer| RankEntry {
                    name: viewer
                        .get("nickname")
                        .and_then(Value::as_str)
                        .or_else(|| viewer.get("uniqueId").and_then(Value::as_str))
                        .unwrap_or("espectador")
                        .to_string(),
                    points: viewer.get("points").and_then(Value::as_u64).unwrap_or(0) as u32,
                })
                .collect()
        })
        .unwrap_or_default();
    ranking.sort_by(|a, b| b.points.cmp(&a.points));
    ranking.truncate(10);
    if let Ok(mut guard) = shared.lock() {
        guard.ranking = ranking;
        guard.ranking_handle = handle;
    }
}

fn refresh_update_check(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    channel: &str,
) -> Result<(), String> {
    let value = api_get(
        client,
        base,
        &format!("/api/updates/check?channel={channel}"),
    )?;
    let text = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let check = UpdateCheck {
        available: value
            .get("available")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        channel: text("channel"),
        current_version: text("currentVersion"),
        latest_tag: text("latestTag"),
        latest_title: text("latestTitle"),
        notes: text("notes"),
        asset_name: text("assetName"),
        asset_size: value.get("assetSize").and_then(Value::as_u64).unwrap_or(0),
        expected_sha256: text("expectedSha256"),
        source: text("source"),
        error: text("error"),
    };
    if let Ok(mut guard) = shared.lock() {
        guard.update_check = check;
    }
    Ok(())
}

fn refresh_update_status(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
) -> Result<(), String> {
    let value = api_get(client, base, "/api/updates/status")?;
    let status = value
        .get("status")
        .and_then(Value::as_str)
        .unwrap_or("idle")
        .to_string();
    let text = |key: &str| {
        value
            .get(key)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    let install = UpdateInstall {
        status,
        tag: text("tag"),
        asset_name: text("assetName"),
        percent: value.get("percent").and_then(Value::as_f64).unwrap_or(0.0),
        file_path: text("filePath"),
        size: value.get("size").and_then(Value::as_u64).unwrap_or(0),
        sha256: text("sha256"),
        checksum_verified: value
            .get("checksumVerified")
            .and_then(Value::as_bool)
            .unwrap_or(false),
        message: text("message"),
    };
    if let Ok(mut guard) = shared.lock() {
        guard.update_install = install;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_history_into_owned_feed_and_latest_viewer_count() {
        let history = json!({
            "events": [
                {"id": "1", "type": "chat", "platform": "tiktok", "timestamp": "2026-01-02T12:04:00Z",
                 "user": {"username": "luna", "displayName": "Luna", "isFollower": true},
                 "message": {"text": "Hola"}},
                {"id": "2", "type": "gift", "platform": "twitch", "timestamp": "2026-01-02T12:05:00Z",
                 "user": {"username": "mateo", "displayName": "Mateo", "isSubscriber": true},
                 "gift": {"name": "Rosa", "count": 5}},
                {"id": "3", "type": "viewers", "platform": "twitch", "viewers": 42}
            ]
        });
        let (feed, viewers) = parse_history(&history);
        assert_eq!(feed.len(), 2);
        assert_eq!(feed[0].user, "Mateo");
        assert_eq!(feed[0].kind, FeedKind::Gift);
        assert_eq!(feed[0].audience, Audience::Friend);
        assert_eq!(feed[1].body, "Hola");
        assert_eq!(feed[1].audience, Audience::Follower);
        assert_eq!(feed[1].time, "12:04");
        assert_eq!(viewers, vec![("twitch".to_string(), 42)]);
    }

    #[test]
    fn parses_rules_media_and_update_status() {
        let rules = json!({"revision": 7, "rules": [{"id": "r1", "name": "Regalo", "enabled": true,
            "trigger": {"type": "gift"}, "steps": [{"kind": "alert"}, {"kind": "points"}]}]});
        let mut snapshot = BackendSnapshot::default();
        apply_rules(&mut snapshot, &rules);
        assert_eq!(snapshot.rules_revision, 7);
        assert_eq!(snapshot.rules[0].trigger, "gift");
        assert_eq!(snapshot.rules[0].action, "alert, points");
        assert!(snapshot.rules[0].enabled);

        let media = json!({"media": [{"id": "m1", "name": "brillo.webm", "kind": "video",
            "contentType": "video/webm", "size": 2048}]});
        let items = parse_media(&media);
        assert_eq!(items[0].name, "brillo.webm");
        assert_eq!(items[0].kind, "Video");
    }

    #[test]
    fn platform_states_and_viewers_are_merged() {
        let status = json!({
            "tiktok": {"platform": "tiktok", "state": "connected", "account": {"displayName": "AFK"}},
            "twitch": {"platform": "twitch", "state": "error", "error": "token vencido"},
            "kick": {"platform": "kick", "state": "disconnected"},
            "youtube": {"platform": "youtube", "state": "disconnected"}
        });
        let platforms = parse_platforms(&status, &[("tiktok".to_string(), 120)]);
        assert_eq!(platforms.len(), 4);
        assert_eq!(platforms[0].name, "TikTok");
        assert_eq!(platforms[0].viewers, 120);
        assert_eq!(platforms[0].detail, "AFK");
        assert_eq!(platforms[1].viewers, 0);
        assert_eq!(platforms[1].detail, "token vencido");
    }

    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};
    use std::sync::atomic::{AtomicBool, Ordering};

    struct MockServer {
        base: String,
        address: SocketAddr,
        stop: Arc<AtomicBool>,
        requests: Arc<Mutex<Vec<(String, String, String)>>>,
        handle: Option<std::thread::JoinHandle<()>>,
    }

    impl MockServer {
        fn start(
            handler: impl Fn(&str, &str, &[u8]) -> (u16, String) + Send + Sync + 'static,
        ) -> Self {
            let listener = TcpListener::bind(("127.0.0.1", 0)).expect("bind mock server");
            listener
                .set_nonblocking(true)
                .expect("nonblocking listener");
            let address = listener.local_addr().expect("mock address");
            let stop = Arc::new(AtomicBool::new(false));
            let requests = Arc::new(Mutex::new(Vec::new()));
            let stop_thread = Arc::clone(&stop);
            let requests_thread = Arc::clone(&requests);
            let handle = std::thread::spawn(move || {
                let handler = std::sync::Arc::new(handler);
                while !stop_thread.load(Ordering::SeqCst) {
                    match listener.accept() {
                        Ok((mut stream, _)) => {
                            let _ = stream.set_nonblocking(false);
                            let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                            let mut raw = Vec::new();
                            let mut buffer = [0_u8; 4096];
                            let header_end = loop {
                                match stream.read(&mut buffer) {
                                    Ok(0) => break None,
                                    Ok(read) => {
                                        raw.extend_from_slice(&buffer[..read]);
                                        if let Some(pos) =
                                            raw.windows(4).position(|window| window == b"\r\n\r\n")
                                        {
                                            break Some(pos + 4);
                                        }
                                    }
                                    Err(_) => break None,
                                }
                            };
                            let Some(header_end) = header_end else {
                                continue;
                            };
                            let headers = String::from_utf8_lossy(&raw[..header_end]).to_string();
                            let mut lines = headers.lines();
                            let request_line = lines.next().unwrap_or_default();
                            let mut parts = request_line.split_whitespace();
                            let method = parts.next().unwrap_or_default().to_string();
                            let path = parts.next().unwrap_or_default().to_string();
                            let mut content_length = 0_usize;
                            for line in lines {
                                if let Some((key, value)) = line.split_once(':') {
                                    if key.eq_ignore_ascii_case("content-length") {
                                        content_length = value.trim().parse().unwrap_or_default();
                                    }
                                }
                            }
                            while raw.len() < header_end + content_length {
                                match stream.read(&mut buffer) {
                                    Ok(0) => break,
                                    Ok(read) => raw.extend_from_slice(&buffer[..read]),
                                    Err(_) => break,
                                }
                            }
                            let body = raw
                                [header_end..(header_end + content_length).min(raw.len())]
                                .to_vec();
                            if let Ok(mut log) = requests_thread.lock() {
                                log.push((
                                    method.clone(),
                                    path.clone(),
                                    String::from_utf8_lossy(&body).to_string(),
                                ));
                            }
                            let (status, response_body) = handler(&method, &path, body.as_slice());
                            let reason = match status {
                                200 => "OK",
                                201 => "Created",
                                204 => "No Content",
                                400 => "Bad Request",
                                404 => "Not Found",
                                409 => "Conflict",
                                _ => "Status",
                            };
                            let response = format!(
                                "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                                response_body.len(),
                                response_body
                            );
                            let _ = stream.write_all(response.as_bytes());
                            let _ = stream.flush();
                        }
                        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                            std::thread::sleep(Duration::from_millis(5));
                        }
                        Err(_) => break,
                    }
                }
            });
            Self {
                base: format!("http://{address}"),
                address,
                stop,
                requests,
                handle: Some(handle),
            }
        }

        fn saw(&self, method: &str, path_prefix: &str) -> bool {
            self.requests
                .lock()
                .map(|log| {
                    log.iter()
                        .any(|(m, p, _)| m == method && p.starts_with(path_prefix))
                })
                .unwrap_or(false)
        }

        fn last_body(&self, method: &str, path_prefix: &str) -> Option<String> {
            self.requests.lock().ok().and_then(|log| {
                log.iter()
                    .rev()
                    .find(|(m, p, _)| m == method && p.starts_with(path_prefix))
                    .map(|(_, _, body)| body.clone())
            })
        }
    }

    impl Drop for MockServer {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            let _ = TcpStream::connect(self.address);
            if let Some(handle) = self.handle.take() {
                let _ = handle.join();
            }
        }
    }

    fn status_fixture() -> String {
        json!({
            "tiktok": {"platform": "tiktok", "state": "connected", "account": {"displayName": "AFK"}},
            "twitch": {"platform": "twitch", "state": "disconnected"},
            "kick": {"platform": "kick", "state": "disconnected"},
            "youtube": {"platform": "youtube", "state": "disconnected"},
            "obs": {"state": "connected", "currentScene": "Inicio", "scenes": ["Inicio", "Charlando"]},
            "tts": {"pendingCount": 2, "speakingText": "Hola", "muted": false}
        })
        .to_string()
    }

    fn base_routes(method: &str, path: &str, body: &[u8]) -> Option<(u16, String)> {
        let path_only = path.split('?').next().unwrap_or(path);
        match (method, path_only) {
            ("GET", "/api/multichat/status") => Some((200, status_fixture())),
            ("GET", "/api/multichat/history") => Some((200, json!({"events": []}).to_string())),
            ("GET", "/api/sessions") => Some((200, json!({"sessions": []}).to_string())),
            ("GET", "/api/media") => Some((
                200,
                json!({"media": [{
                    "id": "m1", "name": "brillo.webm", "kind": "video",
                    "contentType": "video/webm", "size": 2048, "url": "/media/brillo.webm"
                }]})
                .to_string(),
            )),
            ("GET", "/api/soundboard") => Some((
                200,
                json!({"pads": [{"id": "pad1", "label": "Aplausos", "shortcut": "Ctrl+Shift+1"}]})
                    .to_string(),
            )),
            ("GET", "/api/multichat/obs/scenes") => {
                Some((200, json!(["Inicio", "Charlando"]).to_string()))
            }
            ("POST", "/api/multichat/obs/scenes") => Some((200, json!({"ok": true}).to_string())),
            ("GET", "/api/multichat/rules") => Some((
                200,
                json!({"revision": 7, "rules": [{
                    "id": "r1", "name": "Regalo", "enabled": true,
                    "trigger": {"types": ["gift", "bits"]},
                    "steps": [{"kind": "alert"}, {"kind": "points"}]
                }]})
                .to_string(),
            )),
            ("POST", "/api/multichat/tiktok") => Some((200, json!({"ok": true}).to_string())),
            ("DELETE", "/api/multichat/tiktok") => Some((200, json!({"ok": true}).to_string())),
            ("POST", "/api/multichat/simulate") => Some((
                200,
                json!({
                    "matched": 1,
                    "actions": [{"ruleName": "Regalo", "steps": [{"kind": "alert"}]}],
                    "conflicts": []
                })
                .to_string(),
            )),
            ("POST", "/api/media") => {
                let upload = String::from_utf8_lossy(body);
                let created = json!({
                    "id": "m2", "name": "clip.png", "kind": "image",
                    "contentType": "image/png", "size": upload.len(), "url": "/media/clip.png"
                });
                Some((201, created.to_string()))
            }
            ("PATCH", "/api/media/m1") => Some((
                200,
                json!({"id": "m1", "name": "nuevo.webm", "kind": "video",
                    "contentType": "video/webm", "size": 2048, "url": "/media/nuevo.webm"})
                .to_string(),
            )),
            ("DELETE", "/api/media/m1") => Some((200, json!({"ok": true}).to_string())),
            ("GET", "/media/brillo.webm") => Some((200, "PNGDATA".to_string())),
            ("GET", "/api/media/search") => Some((
                200,
                json!({"results": [{"title": "Brillo", "url": "https://example.com/a.mp4",
                    "thumb": "https://example.com/t.jpg", "pageUrl": "https://example.com/a"}],
                    "page": 1, "hasMore": false})
                .to_string(),
            )),
            ("POST", "/api/media/import") => Some((
                201,
                json!({"id": "m3", "name": "importado.mp3", "kind": "audio",
                    "contentType": "audio/mpeg", "size": 10, "url": "/media/importado.mp3"})
                .to_string(),
            )),
            ("POST", "/api/media/reveal") => Some((200, json!({"ok": true}).to_string())),
            ("POST", "/api/media/m1/reveal") => Some((200, json!({"ok": true}).to_string())),
            ("GET", "/api/overlays/chat/source") => Some((
                200,
                json!({"name": "chat", "html": "<div>chat</div>", "css": "body{}", "js": "",
                    "customized": false})
                .to_string(),
            )),
            ("PUT", "/api/overlays/chat/source") => {
                let _ = body;
                Some((
                    200,
                    json!({"ok": true, "name": "chat", "customized": true}).to_string(),
                ))
            }
            ("DELETE", "/api/overlays/chat/source") => Some((
                200,
                json!({"ok": true, "name": "chat", "customized": false}).to_string(),
            )),
            ("POST", "/api/overlays/alerts/control") => {
                Some((200, json!({"ok": true, "action": "skip"}).to_string()))
            }
            ("POST", "/api/tts/control") => Some((
                200,
                json!({"ok": true, "state": {"pendingCount": 0}}).to_string(),
            )),
            ("POST", "/api/soundboard/pad1/play") => Some((
                200,
                json!({"ok": true, "url": "/media/pad1.mp3", "volume": 80}).to_string(),
            )),
            ("PUT", "/api/updates/channel") => Some((200, json!({"ok": true}).to_string())),
            ("GET", "/api/updates/check") => Some((
                200,
                json!({
                    "available": true, "channel": "stable", "currentVersion": "0.1.0",
                    "latestTag": "stable-20261230-test-1200", "latestTitle": "Estable",
                    "notes": "Mejoras", "assetName": "AFK.exe", "assetSize": 190738203,
                    "expectedSha256": "a".repeat(64), "source": "github", "error": ""
                })
                .to_string(),
            )),
            ("GET", "/api/updates/status") => Some((
                200,
                json!({
                    "status": "downloaded", "tag": "stable-20261230-test-1200",
                    "assetName": "AFK.exe", "percent": 100.0,
                    "filePath": "C:/tmp/afk-missing-setup.exe", "size": 190738203,
                    "sha256": "b".repeat(64), "checksumVerified": true, "message": "Listo"
                })
                .to_string(),
            )),
            ("POST", "/api/updates/install") => Some((
                200,
                json!({"ok": true, "status": "downloading"}).to_string(),
            )),
            ("PUT", "/api/multichat/rules") => {
                let request: Value = serde_json::from_slice(body).unwrap_or_default();
                let revision = request.get("revision").and_then(Value::as_u64).unwrap_or(0) + 1;
                let mut rules = request.get("rules").cloned().unwrap_or_else(|| json!([]));
                if let Some(array) = rules.as_array_mut() {
                    for rule in array {
                        rule["enabled"] = rule.get("enabled").cloned().unwrap_or(json!(true));
                    }
                }
                Some((
                    200,
                    json!({"revision": revision, "rules": rules}).to_string(),
                ))
            }
            _ => None,
        }
    }

    #[test]
    fn parses_unified_rule_types_and_media_obs_tts_soundboard() {
        let rules = json!({"revision": 3, "rules": [{
            "id": "r1", "name": "Eventos", "enabled": true,
            "trigger": {"types": ["gift", "bits"]},
            "steps": [{"kind": "alert"}, {"kind": "speak"}]
        }]});
        let mut snapshot = BackendSnapshot::default();
        apply_rules(&mut snapshot, &rules);
        assert_eq!(snapshot.rules[0].trigger, "gift, bits");
        assert_eq!(snapshot.rules[0].action, "alert, speak");

        let media = json!({"media": [{
            "id": "m1", "name": "voz.mp3", "kind": "audio",
            "contentType": "audio/mpeg", "size": 99, "url": "/media/voz.mp3"
        }]});
        let items = parse_media(&media);
        assert_eq!(items[0].id, "m1");
        assert_eq!(items[0].raw_kind, "audio");
        assert_eq!(items[0].url, "/media/voz.mp3");
        assert_eq!(items[0].content_type, "audio/mpeg");
        assert_eq!(items[0].size, 99);

        let status = json!({
            "obs": {"state": "connected", "currentScene": "Inicio",
                "scenes": ["Inicio", "Juego"], "error": ""},
            "tts": {"pendingCount": 3, "speakingText": "Hola", "muted": true}
        });
        let obs = parse_obs_status(&status);
        assert_eq!(obs.state, "connected");
        assert_eq!(obs.current_scene, "Inicio");
        assert_eq!(obs.scenes, vec!["Inicio".to_string(), "Juego".to_string()]);
        let tts = parse_tts(&status);
        assert_eq!(tts.pending, 3);
        assert_eq!(tts.speaking, "Hola");
        assert!(tts.muted);

        let pads = parse_soundboard(&json!({"pads": [
            {"id": "p1", "label": "Aplausos", "shortcut": "Ctrl+Shift+1"}
        ]}));
        assert_eq!(pads.len(), 1);
        assert_eq!(pads[0].shortcut, "Ctrl+Shift+1");
        assert_eq!(
            parse_scene_list(&json!(["A", "B"])),
            vec!["A".to_string(), "B".to_string()]
        );
    }

    #[test]
    fn mock_commands_drive_connections_rules_and_simulation() {
        let server = MockServer::start(|method, path, body| {
            base_routes(method, path, body).unwrap_or((404, json!({"error": "no"}).to_string()))
        });
        let client = build_client();
        let shared = Arc::new(Mutex::new(BackendSnapshot::default()));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::Connect {
                platform: "tiktok".to_string(),
                value: "afk".to_string(),
            },
        );
        let body = server
            .last_body("POST", "/api/multichat/tiktok")
            .expect("connect body");
        assert!(body.contains("afk"));
        assert!(shared.lock().unwrap().connected);
        assert_eq!(shared.lock().unwrap().obs.current_scene, "Inicio");

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::Disconnect {
                platform: "tiktok".to_string(),
            },
        );
        assert!(server.saw("DELETE", "/api/multichat/tiktok"));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::SaveRule {
                raw: json!({
                    "id": "r2", "name": "Nueva", "enabled": true,
                    "trigger": {"types": ["chat"]},
                    "steps": [{"kind": "speak"}]
                }),
            },
        );
        let put_body = server
            .last_body("PUT", "/api/multichat/rules")
            .expect("rules put");
        assert!(put_body.contains("r2"));
        assert_eq!(shared.lock().unwrap().rules.len(), 1);
        assert_eq!(shared.lock().unwrap().rules_revision, 1);

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::Simulate {
                request: json!({"platform": "tiktok", "type": "gift"}),
            },
        );
        assert!(server.saw("POST", "/api/multichat/simulate"));
        let snapshot = shared.lock().unwrap();
        assert_eq!(snapshot.simulate_actions.len(), 1);
        assert!(snapshot.ops_notice.contains("1 acciones"));
    }

    #[test]
    fn mock_commands_cover_media_overlays_controls_and_updates() {
        let server = MockServer::start(|method, path, body| {
            base_routes(method, path, body).unwrap_or((404, json!({"error": "no"}).to_string()))
        });
        let client = build_client();
        let shared = Arc::new(Mutex::new(BackendSnapshot::default()));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::UploadMedia {
                name: "clip.png".to_string(),
                content_type: "image/png".to_string(),
                bytes: b"hello".to_vec(),
            },
        );
        assert!(server.saw("POST", "/api/media"));
        assert_eq!(shared.lock().unwrap().media[0].name, "brillo.webm");

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::PreviewMedia {
                id: "m1".to_string(),
                url: "/media/brillo.webm".to_string(),
            },
        );
        let snapshot = shared.lock().unwrap();
        assert_eq!(
            snapshot.media_preview.as_ref().map(|p| p.bytes.clone()),
            Some(b"PNGDATA".to_vec())
        );
        drop(snapshot);

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::SearchMedia {
                query: "brillo".to_string(),
                media_type: "video".to_string(),
            },
        );
        assert_eq!(shared.lock().unwrap().media_search.len(), 1);

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::RenameMedia {
                id: "m1".to_string(),
                name: "nuevo.webm".to_string(),
            },
        );
        assert!(server.saw("PATCH", "/api/media/m1"));
        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::DeleteMedia {
                id: "m1".to_string(),
            },
        );
        assert!(server.saw("DELETE", "/api/media/m1"));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::LoadOverlaySource {
                name: "chat".to_string(),
            },
        );
        assert_eq!(
            shared.lock().unwrap().overlay_source.html,
            "<div>chat</div>"
        );
        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::SaveOverlaySource {
                name: "chat".to_string(),
                html: "<b>nuevo</b>".to_string(),
                css: "b{}".to_string(),
                js: String::new(),
            },
        );
        assert!(shared.lock().unwrap().overlay_source.customized);
        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::ResetOverlaySource {
                name: "chat".to_string(),
            },
        );
        assert!(server.saw("DELETE", "/api/overlays/chat/source"));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::AlertControl {
                action: "skip".to_string(),
            },
        );
        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::TtsControl {
                action: "clear".to_string(),
            },
        );
        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::PlaySoundboard {
                id: "pad1".to_string(),
            },
        );
        assert!(server.saw("POST", "/api/overlays/alerts/control"));
        assert!(server.saw("POST", "/api/tts/control"));
        assert!(server.saw("POST", "/api/soundboard/pad1/play"));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::SetUpdateChannel("estable".to_string()),
        );
        let channel_body = server
            .last_body("PUT", "/api/updates/channel")
            .expect("channel body");
        assert!(channel_body.contains("\"stable\""));
        assert_eq!(shared.lock().unwrap().update_channel, "stable");
        assert_eq!(
            shared.lock().unwrap().update_check.expected_sha256,
            "a".repeat(64)
        );
        refresh_update_status(&client, &server.base, &shared).expect("update status");
        assert_eq!(shared.lock().unwrap().update_install.sha256, "b".repeat(64));

        handle_command(
            &client,
            &server.base,
            &shared,
            BackendCommand::InstallUpdate,
        );
        let snapshot = shared.lock().unwrap();
        assert_eq!(snapshot.update_install.status, "error");
        assert!(!snapshot.update_install.message.is_empty());
        assert!(!snapshot.restart_requested);
    }
}
