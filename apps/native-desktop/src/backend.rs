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
    ToggleRule { id: String, enabled: bool },
    ResetRanking,
    CheckUpdates,
    SetUpdateChannel(String),
    DownloadUpdate,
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
        refresh_snapshot(&client, &base, &shared, tick > 1);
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

fn handle_command(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    command: BackendCommand,
) {
    match command {
        BackendCommand::Refresh => {}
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
            let body = json!({"revision": revision, "rules": rules});
            match api_send_json(
                client,
                base,
                reqwest::Method::PUT,
                "/api/multichat/rules",
                body,
            ) {
                Ok(updated) => {
                    if let Ok(mut guard) = shared.lock() {
                        apply_rules(&mut guard, &updated);
                        guard.notice = "Regla actualizada en el servidor local.".to_string();
                    }
                }
                Err(error) => set_notice(shared, format!("No se pudo guardar la regla: {error}")),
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
        BackendCommand::CheckUpdates => {
            let channel = shared
                .lock()
                .map(|guard| guard.update_channel.clone())
                .unwrap_or_else(|_| "canary".to_string());
            if let Err(error) = refresh_update_check(client, base, shared, &channel) {
                if let Ok(mut guard) = shared.lock() {
                    guard.update_check.error = error;
                }
            }
        }
        BackendCommand::SetUpdateChannel(channel) => {
            if channel != "canary" && channel != "stable" {
                return;
            }
            let result = api_send_json(
                client,
                base,
                reqwest::Method::PUT,
                "/api/updates/channel",
                json!({"channel": channel}),
            );
            if let Ok(mut guard) = shared.lock() {
                guard.update_channel = channel.clone();
            }
            match result {
                Ok(_) => {
                    let _ = refresh_update_check(client, base, shared, &channel);
                }
                Err(error) => set_notice(
                    shared,
                    format!("No se pudo cambiar el canal de actualización: {error}"),
                ),
            }
        }
        BackendCommand::DownloadUpdate => {
            let channel = shared
                .lock()
                .map(|guard| guard.update_channel.clone())
                .unwrap_or_else(|_| "canary".to_string());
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
    }
}

fn refresh_snapshot(
    client: &reqwest::blocking::Client,
    base: &str,
    shared: &Arc<Mutex<BackendSnapshot>>,
    include_rules: bool,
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
    if let Ok(mut guard) = shared.lock() {
        guard.connected = true;
        guard.error.clear();
        guard.platforms = platforms;
        guard.feed = feed;
    }
    if include_rules {
        if let Ok(rules) = api_get(client, base, "/api/multichat/rules") {
            if let Ok(mut guard) = shared.lock() {
                apply_rules(&mut guard, &rules);
            }
        }
    }
    if let Ok(media) = api_get(client, base, "/api/media") {
        let items = parse_media(&media);
        if let Ok(mut guard) = shared.lock() {
            guard.media = items;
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
                .and_then(|trigger| trigger.get("type"))
                .and_then(Value::as_str)
                .unwrap_or("evento")
                .to_string();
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
        let kind = match entry.get("kind").and_then(Value::as_str).unwrap_or("file") {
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
        items.push(MediaItem { name, kind, meta });
    }
    items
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
}
