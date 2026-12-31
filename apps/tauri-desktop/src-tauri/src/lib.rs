// Rust shell: the server sidecar lifecycle, the tray and the global soundboard
// shortcuts. Everything user-facing lives in the dashboard the sidecar serves
// (http://127.0.0.1:<port>/multichat.html); this process only supervises it.

mod audio;
mod hud;
mod localhttp;
mod server;
mod shortcuts;
mod startup;
pub mod tiktok_rtmp;
pub mod updates;

use crate::server::ServerBootState;
use crate::tiktok_rtmp::TikTokLiveState;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::path::PathBuf;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::Mutex;

use tauri::{ 
    Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_global_shortcut::{Shortcut, ShortcutState};

/// Desktop default port. 8090 keeps the sidecar clear of the CLI server's 8080
/// (set AFKLIVEDESK_DESKTOP_PORT to change).
pub const DEFAULT_PORT: u16 = 8090;

/// How long HUD geometry changes wait before being written to disk.
pub const HUD_SAVE_DEBOUNCE_MS: u64 = 300;

pub struct DesktopState {
    pub port: u16,
    /// The port the server actually bound to (after fallback). 0 = not yet known.
    pub actual_port: Mutex<Option<u16>>,
    /// The running server sidecar, if it started. Killed on every exit path.
    pub child: Mutex<Option<std::process::Child>>,
    /// Parsed accelerator → soundboard pad id, rebuilt on every refresh.
    pub pads: Mutex<Vec<(Shortcut, String)>>,
    /// HUD overlay settings (persisted per user).
    pub hud: Mutex<HudSettings>,
    /// True while the HUD is on screen because the main window was minimized.
    pub hud_auto_shown: Mutex<bool>,
    /// Visibility the HUD had before a minimize raised it automatically.
    pub hud_visible_before_auto: Mutex<Option<bool>>,
    /// Counter used to discard a stale minimize check: every new event bumps it, so a
    /// pending check that wakes up late does not act on an outdated state.
    pub minimize_epoch: Mutex<u64>,
    /// Server boot diagnostics state.
    pub boot_state: server::ServerBootState,
    /// Set only for an explicit full exit (tray Salir or updater). Closing the dashboard
    /// hides it to the tray while this stays false.
    pub exiting: AtomicBool,
    /// True while a boot thread is starting the sidecar; prevents overlapping boots.
    pub booting: AtomicBool,
    /// Windows Job Object that terminates the sidecar and its children if this shell dies.
    sidecar_job: Mutex<Option<process_job::JobHandle>>,
    /// Generation of the latest HUD geometry change; the debounce worker skips stale saves.
    hud_save_epoch: AtomicU64,
    /// Sender to the single HUD settings saver thread (debounced disk writes).
    hud_save_tx: Mutex<Option<mpsc::Sender<u64>>>,
    /// Sender to the single soundboard shortcut worker thread.
    shortcut_tx: Mutex<Option<mpsc::Sender<(u16, String)>>>,
}

fn default_true() -> bool {
    true
}

/// Content filters for what event types appear in the HUD.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HudFilters {
    /// Platforms connected right now. Missing in older configs, so it defaults to on.
    #[serde(default = "default_true")]
    pub platforms: bool,
    pub viewers: bool,
    /// Like totals. Missing in older configs, so it defaults to on.
    #[serde(default = "default_true")]
    pub likes: bool,
    pub chat: bool,
    pub gifts: bool,
    pub follows: bool,
    pub subscriptions: bool,
    pub shares: bool,
    pub special: bool,
}

impl Default for HudFilters {
    fn default() -> Self {
        Self {
            platforms: true,
            viewers: true,
            likes: true,
            chat: true,
            gifts: true,
            follows: true,
            subscriptions: true,
            shares: true,
            special: true,
        }
    }
}

/// Position preset for quick corner placement.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HudPositionPreset {
    TopLeft,
    TopRight,
    BottomLeft,
    BottomRight,
}

/// Persisted HUD overlay settings.
#[derive(Clone, Debug, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HudSettings {
    /// Whether to show the HUD automatically when the main window is minimized.
    pub auto_show_on_minimize: bool,
    /// Whether the HUD is currently visible (for manual toggle).
    pub visible: bool,
    /// Window position X.
    pub x: f64,
    /// Window position Y.
    pub y: f64,
    /// Window width.
    pub width: f64,
    /// Window height.
    pub height: f64,
    /// Whether click-through is enabled.
    pub click_through: bool,
    /// Background opacity (0.0 to 1.0).
    pub opacity: f64,
    /// Whether the HUD should stay always on top.
    pub always_on_top: bool,
    /// Content filters.
    pub filters: HudFilters,
    /// Custom HTML template for the HUD.
    pub custom_html: String,
    /// Custom CSS styles for the HUD.
    pub custom_css: String,
    /// Custom JavaScript for the HUD.
    pub custom_js: String,
    /// Last used position preset (for UI).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position_preset: Option<HudPositionPreset>,
}

impl Default for HudSettings {
    fn default() -> Self {
        Self {
            auto_show_on_minimize: true,
            visible: false,
            x: 100.0,
            y: 100.0,
            width: 420.0,
            height: 600.0,
            click_through: false,
            opacity: 0.85,
            always_on_top: true,
            filters: HudFilters::default(),
            custom_html: String::new(),
            custom_css: String::new(),
            custom_js: String::new(),
            position_preset: None,
        }
    }
}

pub fn run() {
    // Before anything can panic away silently (release has no console): log to file and show
    // a dialog on any panic, then refuse to continue without the webview runtime prerequisites.
    startup::install();
    startup::log(&format!(
        "arranque v{} [{}] exe={}",
        env!("CARGO_PKG_VERSION"),
        if cfg!(debug_assertions) { "dev" } else { "release" },
        std::env::current_exe()
            .map(|path| path.display().to_string())
            .unwrap_or_else(|_| "desconocida".to_string())
    ));
    if let Err(problem) = startup::check_prerequisites() {
        startup::fatal(&problem);
    }

    configure_webview2_audio();

    let port = std::env::var("AFKLIVEDESK_DESKTOP_PORT")
        .ok()
        .and_then(|value| value.trim().parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT);

    let state = DesktopState {
        port,
        actual_port: Mutex::new(None),
        child: Mutex::new(None),
        pads: Mutex::new(Vec::new()),
        hud: Mutex::new(HudSettings::default()),
        hud_auto_shown: Mutex::new(false),
        hud_visible_before_auto: Mutex::new(None),
        minimize_epoch: Mutex::new(0),
        boot_state: ServerBootState::default(),
        exiting: AtomicBool::new(false),
        booting: AtomicBool::new(false),
        sidecar_job: Mutex::new(process_job::create_kill_on_close()),
        hud_save_epoch: AtomicU64::new(0),
        hud_save_tx: Mutex::new(None),
        shortcut_tx: Mutex::new(None),
    };

    let built = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // The shortcut or a second launch lands here while the original process
            // may be hidden in the tray, minimized, or rebuilt after being closed.
            show_main_window(app);
        }))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state() != ShortcutState::Pressed {
                        return;
                    }
                    let pad_id = app
                        .state::<DesktopState>()
                        .pads
                        .lock()
                        .ok()
                        .and_then(|pads| {
                            pads.iter()
                                .find(|(registered, _)| registered == shortcut)
                                .map(|(_, id)| id.clone())
                        });
                    let Some(pad_id) = pad_id else { return };
                    // Use the actual port the server bound to (after fallback)
                    let port = app.state::<DesktopState>().actual_port.lock().ok().and_then(|p| *p).unwrap_or(app.state::<DesktopState>().port);
                    // Queue the request for the single worker thread: no thread or blocking
                    // HTTP call is created per key press.
                    let queued = app
                        .state::<DesktopState>()
                        .shortcut_tx
                        .lock()
                        .ok()
                        .and_then(|slot| slot.as_ref().map(|tx| tx.send((port, pad_id)).is_ok()))
                        .unwrap_or(false);
                    if !queued {
                        startup::log("aviso: no se pudo encolar el pad del atajo global");
                    }
                })
                .build(),
        )
        .manage(state)
        .manage(audio::NativeAudio::new(port))
        .manage(TikTokLiveState::default())
        .invoke_handler(tauri::generate_handler![
            updates::install_update_package,
            updates::open_installer_folder,
            updates::open_external,
            audio::audio_play,
            audio::audio_skip,
            audio::audio_clear,
            audio::audio_pause,
            audio::audio_resume,
            audio::audio_set_volume,
            audio::audio_status,
            audio::audio_list_devices,
            audio::audio_set_device,
            audio::audio_test_tone,
            audio::audio_selected_device,
            hud::hud_show,
            hud::hud_hide,
            hud::hud_toggle,
            hud::hud_set_position,
            hud::hud_get_position,
            hud::hud_start_drag,
            hud::hud_set_click_through,
            hud::hud_get_click_through,
            hud::hud_set_opacity,
            hud::hud_get_opacity,
            hud::hud_set_auto_show_on_minimize,
            hud::hud_get_auto_show_on_minimize,
            hud::hud_get_settings,
            hud::hud_get_config,
            hud::hud_save_config,
            hud::hud_refresh,
            hud::hud_restart,
            hud::hud_reset_defaults,
            hud::hud_set_always_on_top,
            hud::hud_get_always_on_top,
            hud::hud_set_filters,
            hud::hud_get_filters,
            hud::hud_set_custom_html,
            hud::hud_set_custom_css,
            hud::hud_set_custom_js,
            get_server_boot_status,
            get_server_port,
            retry_server_start,
            tiktok_rtmp::tiktok_check_eligibility,
            tiktok_rtmp::tiktok_start_stream,
            tiktok_rtmp::tiktok_stop_stream,
            tiktok_rtmp::tiktok_pause_stream,
            tiktok_rtmp::tiktok_resume_stream,
            tiktok_rtmp::tiktok_update_stream,
            tiktok_rtmp::tiktok_qr_start,
            tiktok_rtmp::tiktok_qr_poll,
            tiktok_rtmp::tiktok_qr_cancel,
            tiktok_rtmp::tiktok_import_live_studio,
            tiktok_rtmp::tiktok_browser_login_start,
            tiktok_rtmp::tiktok_browser_login_status,
            tiktok_rtmp::tiktok_golive_diagnostics,
            tiktok_rtmp::tiktok_sdk_status,
            tiktok_rtmp::tiktok_sdk_sync,
            tiktok_rtmp::tiktok_safety_status,
            tiktok_rtmp::tiktok_room_topics,
            tiktok_rtmp::tiktok_search_games,
        ])
        .setup(move |app| {
            let handle = app.handle().clone();
            build_tray(&handle);

            // Single long-lived workers: HUD geometry saves are debounced here instead of
            // writing the config file on every window Moved/Resized event, and global
            // shortcuts are served over HTTP by one thread instead of spawning one per press.
            let (hud_save_tx, hud_save_rx) = mpsc::channel::<u64>();
            spawn_hud_save_worker(handle.clone(), hud_save_rx);
            let (shortcut_tx, shortcut_rx) = mpsc::channel::<(u16, String)>();
            spawn_shortcut_worker(shortcut_rx);
            {
                let state = app.state::<DesktopState>();
                if let Ok(mut slot) = state.hud_save_tx.lock() {
                    *slot = Some(hud_save_tx);
                };
                if let Ok(mut slot) = state.shortcut_tx.lock() {
                    *slot = Some(shortcut_tx);
                };
            }

            // Reopen the output device remembered from the last run. The worker already
            // holds the system default, so this only swaps the stream when the user had
            // picked another device (a CABLE Input, for example).
            let audio_state = app.state::<audio::NativeAudio>();
            audio::restore_device(&handle, &audio_state);

            // Restore the HUD settings saved in the previous session. The HUD window itself
            // is created once the sidecar answers, because it needs the real port.
            let saved_hud = hud::load_settings(&handle).unwrap_or_default();
            if let Ok(mut hud) = app.state::<DesktopState>().hud.lock() {
                *hud = saved_hud;
            }

            // Boot off the main thread: spawn the sidecar with port fallback, wait for /api/health,
            // then open the dashboard window and sync the soundboard shortcuts.
            spawn_boot(handle, port);
            Ok(())
        })
        .on_window_event(|window, event| {
            let label = window.label().to_string();
            // Persist HUD window position/size when moved/resized. The OS reports physical
            // pixels, but the settings (and every set_position/set_size call) are logical,
            // so they are converted here or the overlay would drift on scaled displays.
            if label == "hud-overlay" {
                let app = window.app_handle();
                match event {
                    WindowEvent::Moved(position) => {
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let logical = position.to_logical(scale);
                        {
                            let state = app.state::<DesktopState>();
                            let mut hud = state.hud.lock().unwrap();
                            hud.x = logical.x;
                            hud.y = logical.y;
                        }
                        schedule_hud_save(app);
                    }
                    WindowEvent::Resized(size) => {
                        let scale = window.scale_factor().unwrap_or(1.0);
                        let logical = size.to_logical::<f64>(scale);
                        {
                            let state = app.state::<DesktopState>();
                            let mut hud = state.hud.lock().unwrap();
                            hud.width = logical.width;
                            hud.height = logical.height;
                        }
                        schedule_hud_save(app);
                    }
                    WindowEvent::CloseRequested { .. } => flush_hud_settings(app),
                    _ => {}
                }
                return;
            }
            // The dashboard floats on top of the game: minimizing it brings the HUD
            // overlay up, restoring it takes the HUD down again.
            if label == "main" {
                match event {
                    WindowEvent::Focused(false) => {
                        // Losing the focus is not the same as being minimized (clicking
                        // the HUD, alt-tabbing, opening a menu all trigger it), so the
                        // real state is checked after a short settle time.
                        schedule_minimize_check(window);
                    }
                    WindowEvent::Resized(size) => {
                        // Windows reports the minimized window with a zero size.
                        if size.width == 0 || size.height == 0 {
                            schedule_minimize_check(window);
                        } else {
                            on_main_restored(window);
                        }
                    }
                    WindowEvent::Focused(true) => on_main_restored(window),
                    WindowEvent::CloseRequested { api, .. } => {
                        let app = window.app_handle();
                        let exiting = app.state::<DesktopState>().exiting.load(Ordering::SeqCst);
                        if !exiting {
                            // X / Alt+F4 hides the dashboard to the tray instead of
                            // killing the sidecar and the global shortcuts.
                            api.prevent_close();
                            let _ = window.hide();
                            flush_hud_settings(&app);
                        }
                    }
                    WindowEvent::Destroyed => {
                        // The dashboard is gone: no ffmpeg copy relay may outlive it.
                        // shutdown_relays kills and reaps both children (no-op when
                        // no LIVE session was ever started).
                        let app = window.app_handle();
                        app.state::<TikTokLiveState>().shutdown_relays();
                    }
                    _ => {}
                }
            }
        })
        .build(tauri::generate_context!());
    // A build failure used to panic into the void (GUI subsystem, no console). Now it is
    // logged and surfaced: on a clean PC this is where a missing WebView2 runtime lands.
    let app = match built {
        Ok(app) => app,
        Err(error) => startup::fatal(&format!(
            "No se pudo crear la interfaz de AFK Live Desk: {error}.\n\n\
             Si menciona WebView2, instala el runtime desde \
             https://developer.microsoft.com/microsoft-edge/webview2/ y vuelve a abrir la app.\n\
             Registro de arranque: {}",
            startup::log_path().display()
        )),
    };
    app.run(|app, event| match event {
        RunEvent::ExitRequested { api, code, .. } => {
            let exiting = app.state::<DesktopState>().exiting.load(Ordering::SeqCst);
            if code.is_none() && !exiting {
                // Closing the last window must not tear down the tray-resident app.
                api.prevent_exit();
                return;
            }
            app.state::<DesktopState>()
                .exiting
                .store(true, Ordering::SeqCst);
            stop_sidecar(app);
        }
        RunEvent::Exit => {
            app.state::<DesktopState>()
                .exiting
                .store(true, Ordering::SeqCst);
            stop_sidecar(app);
        }
        _ => {}
    });
}

/// WebView2 blocks autoplay until the page receives a click. The hidden audio player never
/// gets one, so allow autoplay for every webview the app creates. Existing arguments set by
/// the environment are preserved.
fn configure_webview2_audio() {
    #[cfg(target_os = "windows")]
    {
        const FLAGS: [&str; 1] = ["--autoplay-policy=no-user-gesture-required"];
        let current = std::env::var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").unwrap_or_default();
        let mut args: Vec<&str> = current.split_whitespace().collect();
        for flag in FLAGS {
            if !args.contains(&flag) {
                args.push(flag);
            }
        }
        std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", args.join(" "));
    }
}

/// Starts a boot thread unless one is already running. Returns false when skipped.
fn spawn_boot(app: tauri::AppHandle, port: u16) -> bool {
    let state = app.state::<DesktopState>();
    if state.booting.swap(true, Ordering::SeqCst) {
        return false;
    }
    std::thread::spawn(move || {
        boot(app.clone(), port);
        app.state::<DesktopState>().booting.store(false, Ordering::SeqCst);
    });
    true
}

/// Resolves the per-user data directory. `AFKLIVEDESK_DATA_DIR` is an explicit
/// isolation override for tests and portable runs; production keeps Tauri's default.
pub(crate) fn resolve_app_data_dir(app: &tauri::AppHandle) -> PathBuf {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_DATA_DIR") {
        return PathBuf::from(explicit);
    }
    app.path()
        .app_data_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("afklivedesk-desktop"))
}

/// Resolves the per-user config directory, honoring `AFKLIVEDESK_CONFIG_DIR`.
pub(crate) fn resolve_app_config_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_CONFIG_DIR") {
        return Ok(PathBuf::from(explicit));
    }
    app.path()
        .app_config_dir()
        .map_err(|error| format!("Failed to get config dir: {error}"))
}

fn boot(app: tauri::AppHandle, port: u16) {
    let data_dir = resolve_app_data_dir(&app);
    let _ = std::fs::create_dir_all(&data_dir);

    let state = app.state::<DesktopState>();
    let boot_state = &state.boot_state;

    // Start the sidecar with port fallback
    let started = server::start_with_fallback(&app, port, &data_dir, boot_state).and_then(|(child, actual_port)| {
        // The Job Object keeps the sidecar (and the ffmpeg relays it spawns) from
        // outliving a crashed or force-closed shell.
        if let Ok(job) = state.sidecar_job.lock() {
            if let Some(job) = job.as_ref() {
                if !process_job::assign(&child, job) {
                    startup::log("aviso: no se pudo asociar el sidecar al Job Object");
                }
            }
        }
        // Store the actual port for later use (shortcuts, etc.)
        if let Ok(mut p) = state.actual_port.lock() {
            *p = Some(actual_port);
        }
        app.state::<DesktopState>()
            .child
            .lock()
            .map(|mut slot| {
                if let Some(mut previous) = slot.take() {
                    let _ = previous.kill();
                    let _ = previous.wait();
                }
                *slot = Some(child);
            })
            .map_err(|e| e.to_string())
    });
    
    if let Err(error) = started {
        boot_state.set_error(error.clone());
        eprintln!("afklivedesk: could not start the local server: {error}");
        return;
    }

    // Wait for health check on the actual port
    let actual_port = state.actual_port.lock().ok().and_then(|p| *p).unwrap_or(port);
    let healthy = server::wait_for_health(actual_port, std::time::Duration::from_secs(30));
    if !healthy {
        let error = format!("the local server did not become healthy on port {actual_port}");
        boot_state.set_error(error.clone());
        eprintln!("afklivedesk: {error}");
        return;
    }
    
    boot_state.set_healthy(true);

    // The HUD overlay needs the real port, so it is created once the server answers.
    let hud_settings = app.state::<DesktopState>().hud.lock().unwrap().clone();
    if let Err(error) = hud::configure_hud_window(&app, &hud_settings, actual_port) {
        eprintln!("afklivedesk: could not create the HUD window: {error}");
    }

    // The dashboard itself only shows what the server queues. The hidden player is the
    // webview that actually turns rule speech and sounds into audio, so it must exist
    // for chat TTS to be heard in the installed app.
    let player_url = format!(
        "http://127.0.0.1:{actual_port}/overlays/actions.html?app=1&visuals=0&obs=0&sounds=1&speech=1"
    );
    if let Err(error) = open_player(&app, &player_url) {
        eprintln!("afklivedesk: could not open the audio player window: {error}");
    }

    let url = format!("http://127.0.0.1:{actual_port}/multichat.html");
    if let Err(error) = show_dashboard(&app, &url) {
        eprintln!("afklivedesk: could not open the dashboard window: {error}");
    }

    // Initial sync, then keep pads fresh without stealing focus from a game: refresh is
    // idempotent and cheap (one local GET), and re-registering unchanged combos is a
    // no-op at the OS level. The thread dies with the process on exit.
    shortcuts::refresh_shortcuts(&app);
    loop {
        std::thread::sleep(std::time::Duration::from_secs(10));
        shortcuts::refresh_shortcuts(&app);
    }
}

fn build_tray(app: &tauri::AppHandle) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let open = MenuItem::with_id(app, "open", "Abrir panel", true, None::<&str>).unwrap();
    let refresh = MenuItem::with_id(app, "refresh", "Recargar atajos", true, None::<&str>).unwrap();
    let hud_toggle = MenuItem::with_id(app, "hud-toggle", "Mostrar/Ocultar HUD", true, None::<&str>).unwrap();
    let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>).unwrap();
    let menu = Menu::with_items(app, &[&open, &refresh, &hud_toggle, &quit]).unwrap();

    let mut builder = TrayIconBuilder::with_id("main-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .tooltip("AFK Live Desk")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "open" => show_main_window(app),
            "refresh" => shortcuts::refresh_shortcuts(app),
            "hud-toggle" => {
                let state = app.state::<DesktopState>();
                let mut hud = state.hud.lock().unwrap();
                hud.visible = !hud.visible;
                let visible = hud.visible;
                drop(hud);
                if visible {
                    let _ = hud::show_hud_window(app);
                } else {
                    let _ = hud::hide_hud_window(app);
                }
            }
            "quit" => request_app_exit(app),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let _ = builder.build(app);
}

/// Points the main window at the dashboard.
///
/// The window itself comes from `tauri.conf.json` (it shows the loading screen while the
/// sidecar boots), so it is navigated instead of built again: Tauri refuses to create a
/// window whose label already exists.
fn show_dashboard(app: &tauri::AppHandle, url: &str) -> Result<(), String> {
    let target: tauri::Url = url.parse().map_err(|e| format!("invalid dashboard url: {e}"))?;
    if let Some(window) = app.get_webview_window("main") {
        window
            .navigate(target)
            .map_err(|e| format!("could not navigate the dashboard window: {e}"))?;
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
        return Ok(());
    }
    // The window was closed to the tray: rebuild it against the running sidecar.
    WebviewWindowBuilder::new(app, "main", WebviewUrl::External(target))
        .title("AFK Live Desk")
        .inner_size(1280.0, 860.0)
        .min_inner_size(720.0, 480.0)
        .visible(true)
        .initialization_script(&updates::bridge_script())
        .build()
        .map(|_| ())
        .map_err(|e| format!("could not open the dashboard window: {e}"))
}

/// Hidden webview that runs the actions player (rule speech, sounds and soundboard pads).
/// It is never focused or shown, but it must stay alive: closing it silences the app.
/// The injected bridge points its playback at the Rust WASAPI worker, so the audio
/// session belongs to `AFK Live Desk.exe` instead of `msedgewebview2.exe`.
fn open_player(app: &tauri::AppHandle, url: &str) -> Result<(), String> {
    let target: tauri::Url = url.parse().map_err(|e| format!("invalid player url: {e}"))?;
    if let Some(window) = app.get_webview_window("player") {
        window
            .navigate(target)
            .map_err(|e| format!("could not navigate the audio player window: {e}"))?;
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "player", WebviewUrl::External(target))
        .title("AFK Live Desk audio")
        .visible(false)
        .skip_taskbar(true)
        .initialization_script(&updates::bridge_script())
        .build()
        .map(|_| ())
        .map_err(|e| format!("could not open the audio player window: {e}"))
}

/// The main window went to the tray: bring the floating HUD up when the user asked for it.
///
/// The check is delayed: a minimize is reported through several events (focus lost,
/// zero size) and the window may be restored right after. Only a window that is still
/// minimized once the state settles raises the HUD.
fn schedule_minimize_check(window: &tauri::Window) {
    let app = window.app_handle().clone();
    let epoch = bump_minimize_epoch(&app);
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(hud::MINIMIZE_DEBOUNCE_MS));
        if current_minimize_epoch(&app) != epoch {
            // The window was restored (or another event arrived) meanwhile.
            return;
        }
        let minimized = app
            .get_webview_window("main")
            .map(|window| window.is_minimized().unwrap_or(false))
            .unwrap_or(false);
        if minimized {
            on_main_minimized(&app);
        }
    });
}

/// Invalidates any pending minimize check and returns the new epoch.
fn bump_minimize_epoch(app: &tauri::AppHandle) -> u64 {
    app.state::<DesktopState>()
        .minimize_epoch
        .lock()
        .map(|mut epoch| {
            *epoch += 1;
            *epoch
        })
        .unwrap_or(0)
}

/// Reads the current minimize epoch.
fn current_minimize_epoch(app: &tauri::AppHandle) -> u64 {
    app.state::<DesktopState>()
        .minimize_epoch
        .lock()
        .map(|epoch| *epoch)
        .unwrap_or(0)
}

/// The main window went to the tray: bring the floating HUD up when the user asked for it.
fn on_main_minimized(app: &tauri::AppHandle) {
    let auto = app
        .state::<DesktopState>()
        .hud
        .lock()
        .map(|hud| hud.auto_show_on_minimize)
        .unwrap_or(false);
    if !auto {
        return;
    }
    // Remember the visibility the HUD had, so restoring the dashboard puts it back the
    // way the user left it instead of leaving it off for good.
    let visible = app
        .state::<DesktopState>()
        .hud
        .lock()
        .map(|hud| hud.visible)
        .unwrap_or(false);
    if let Ok(mut previous) = app.state::<DesktopState>().hud_visible_before_auto.lock() {
        *previous = Some(visible);
    }
    if let Ok(mut flag) = app.state::<DesktopState>().hud_auto_shown.lock() {
        *flag = true;
    }
    let _ = hud::show_hud_window(app);
}

/// The main window is back: the HUD that came up automatically goes down with it.
fn on_main_restored(window: &tauri::Window) {
    restore_hud_after_main_restore(window.app_handle());
}

fn restore_hud_after_main_restore(app: &tauri::AppHandle) {
    // Any pending minimize check is now stale.
    bump_minimize_epoch(app);
    let auto_shown = app
        .state::<DesktopState>()
        .hud_auto_shown
        .lock()
        .map(|flag| *flag)
        .unwrap_or(false);
    if !auto_shown {
        return;
    }
    if let Ok(mut flag) = app.state::<DesktopState>().hud_auto_shown.lock() {
        *flag = false;
    }
    let previous = app
        .state::<DesktopState>()
        .hud_visible_before_auto
        .lock()
        .ok()
        .and_then(|mut slot| slot.take());
    match previous {
        Some(true) => {
            let _ = hud::show_hud_window(app);
        }
        _ => {
            let _ = hud::hide_hud_window(app);
        }
    }
}

/// Shows, unminimizes and focuses the dashboard; rebuilds it if it no longer exists.
/// Used by the single-instance callback, the tray icon click and the tray menu.
fn restore_main_window(app: &tauri::AppHandle) -> Result<(), String> {
    restore_hud_after_main_restore(app);
    if let Some(window) = app.get_webview_window("main") {
        window
            .show()
            .map_err(|e| format!("could not show the dashboard window: {e}"))?;
        let _ = window.unminimize();
        window
            .set_focus()
            .map_err(|e| format!("could not focus the dashboard window: {e}"))?;
        return Ok(());
    }
    // The window was closed to the tray; rebuild it against the running sidecar.
    let state = app.state::<DesktopState>();
    let port = state
        .actual_port
        .lock()
        .ok()
        .and_then(|p| *p)
        .unwrap_or(state.port);
    let url = format!("http://127.0.0.1:{port}/multichat.html");
    show_dashboard(app, &url)
}

fn show_main_window(app: &tauri::AppHandle) {
    if let Err(error) = restore_main_window(app) {
        startup::log(&format!("no se pudo restaurar la ventana principal: {error}"));
    }
}

/// Explicit full exit: closes the tray-resident app and lets cleanup stop the sidecar.
pub(crate) fn request_app_exit(app: &tauri::AppHandle) {
    app.state::<DesktopState>()
        .exiting
        .store(true, Ordering::SeqCst);
    app.exit(0);
}

/// Terminates the sidecar once from any exit path. The compiled Bun server (or the
/// `bun` dev process) does not need a graceful handshake here: it flushes stores on
/// SIGTERM-like shutdown and pre-import snapshots keep user data safe.
fn stop_sidecar(app: &tauri::AppHandle) {
    flush_hud_settings(app);
    // Release the game's keys first so nothing fires while the server goes down.
    shortcuts::unregister_all(app);
    app.state::<TikTokLiveState>().shutdown_relays();
    let child = app
        .state::<DesktopState>()
        .child
        .lock()
        .ok()
        .and_then(|mut slot| slot.take());
    if let Some(mut child) = child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

/// Saves HUD settings to the app config directory.
fn save_hud_settings(app: &tauri::AppHandle, settings: &HudSettings) {
    let _ = hud::save_settings(app, settings);
}

/// Queues a debounced save of the current HUD settings. Geometry events arrive in
/// bursts while dragging or resizing, so only the last state after the quiet period
/// (HUD_SAVE_DEBOUNCE_MS) reaches disk.
fn schedule_hud_save(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    let epoch = state.hud_save_epoch.fetch_add(1, Ordering::SeqCst) + 1;
    let queued = state
        .hud_save_tx
        .lock()
        .ok()
        .and_then(|slot| slot.as_ref().map(|tx| tx.send(epoch).is_ok()))
        .unwrap_or(false);
    if !queued {
        // Worker not available: never lose the change.
        save_hud_snapshot(app, None);
    }
}

/// Writes the latest HUD settings immediately and invalidates any pending debounce.
pub(crate) fn flush_hud_settings(app: &tauri::AppHandle) {
    let state = app.state::<DesktopState>();
    state.hud_save_epoch.fetch_add(1, Ordering::SeqCst);
    save_hud_snapshot(app, None);
}

fn save_hud_snapshot(app: &tauri::AppHandle, expected_epoch: Option<u64>) {
    let state = app.state::<DesktopState>();
    if let Some(expected) = expected_epoch {
        if state.hud_save_epoch.load(Ordering::SeqCst) != expected {
            return;
        }
    }
    let settings = state.hud.lock().ok().map(|hud| hud.clone());
    if let Some(settings) = settings {
        save_hud_settings(app, &settings);
    }
}

fn spawn_hud_save_worker(app: tauri::AppHandle, rx: mpsc::Receiver<u64>) {
    std::thread::spawn(move || loop {
        let Ok(mut epoch) = rx.recv() else { break };
        loop {
            match rx.recv_timeout(std::time::Duration::from_millis(HUD_SAVE_DEBOUNCE_MS)) {
                Ok(next) => epoch = next,
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => {
                    save_hud_snapshot(&app, Some(epoch));
                    return;
                }
            }
        }
        save_hud_snapshot(&app, Some(epoch));
    });
}

fn spawn_shortcut_worker(rx: mpsc::Receiver<(u16, String)>) {
    std::thread::spawn(move || {
        while let Ok((port, pad_id)) = rx.recv() {
            if let Err(error) = localhttp::play_pad(port, &pad_id) {
                eprintln!("afklivedesk: shortcut soundboard request failed: {error}");
            }
        }
    });
}

/// Server boot status response for the frontend loading screen.
#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerBootStatus {
    /// The port the server actually bound to (after fallback), or 0 if not yet known.
    pub port: u16,
    /// Whether the health check has passed.
    pub healthy: bool,
    /// Whether the sidecar process has exited.
    pub exited: bool,
    /// Exit code of the sidecar process, if exited.
    pub exit_code: Option<i32>,
    /// Last error message from the sidecar process, if any.
    pub error: Option<String>,
    /// Captured stdout/stderr from the sidecar (last 5000 chars).
    pub output: String,
}

/// Gets the current server boot status for the loading screen.
#[tauri::command]
fn get_server_boot_status(app: tauri::AppHandle) -> ServerBootStatus {
    let state = app.state::<DesktopState>();
    let boot_state = &state.boot_state;
    ServerBootStatus {
        port: boot_state.get_port().unwrap_or(0),
        healthy: boot_state.is_healthy(),
        exited: boot_state.has_exited(),
        exit_code: boot_state.get_exit_code(),
        error: boot_state.get_error(),
        output: boot_state.get_output(),
    }
}

/// Gets the actual port the server bound to (after fallback).
#[tauri::command]
fn get_server_port(app: tauri::AppHandle) -> u16 {
    let state = app.state::<DesktopState>();
    state.actual_port.lock().ok().and_then(|p| *p).unwrap_or(state.port)
}

/// Retries starting the server (kills existing sidecar if any, starts fresh).
#[tauri::command]
fn retry_server_start(app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<DesktopState>();
    if state.booting.load(Ordering::SeqCst) {
        return Err("server is already starting".to_string());
    }
    let port = state.port;
    let boot_state = &state.boot_state;
    
    // Kill existing sidecar if running
    if let Ok(mut child_slot) = state.child.lock() {
        if let Some(mut child) = child_slot.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
    
    // Reset boot state
    boot_state.clear_error();
    boot_state.clear_port();
    boot_state.clear_ready_port();
    boot_state.set_healthy_direct(false);
    boot_state.set_exited_direct(false);
    boot_state.set_exit_code_direct(None);
    boot_state.clear_output();
    if let Ok(mut actual) = state.actual_port.lock() {
        *actual = None;
    }
    
    // Spawn new boot thread
    let handle = app.app_handle().clone();
    if !spawn_boot(handle, port) {
        return Err("server is already starting".to_string());
    }
    
    Ok(())
}

/// Windows Job Object with KILL_ON_JOB_CLOSE: the OS closes the handle when this
/// process terminates for any reason (normal exit, panic, Task Manager), and kills
/// the sidecar plus every child it inherited into the job.
mod process_job {
    #[cfg(target_os = "windows")]
    use std::os::windows::io::AsRawHandle;
    use std::process::Child;

    #[cfg(target_os = "windows")]
    pub struct JobHandle(isize);

    #[cfg(not(target_os = "windows"))]
    pub struct JobHandle;

    #[cfg(target_os = "windows")]
    pub fn create_kill_on_close() -> Option<JobHandle> {
        use std::ffi::c_void;
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::JobObjects::{
            CreateJobObjectW, SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, JobObjectExtendedLimitInformation,
        };
        unsafe {
            let raw = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if raw.is_null() {
                return None;
            }
            let mut limits: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let ok = SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                &limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION as *const c_void,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            if ok == 0 {
                CloseHandle(raw);
                return None;
            }
            Some(JobHandle(raw as isize))
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn create_kill_on_close() -> Option<JobHandle> {
        None
    }

    #[cfg(target_os = "windows")]
    pub fn assign(child: &Child, job: &JobHandle) -> bool {
        use windows_sys::Win32::Foundation::HANDLE;
        use windows_sys::Win32::System::JobObjects::AssignProcessToJobObject;
        unsafe { AssignProcessToJobObject(job.0 as HANDLE, child.as_raw_handle() as HANDLE) != 0 }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn assign(_child: &Child, _job: &JobHandle) -> bool {
        true
    }

    #[cfg(target_os = "windows")]
    impl Drop for JobHandle {
        fn drop(&mut self) {
            use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
            unsafe {
                CloseHandle(self.0 as HANDLE);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The ACL of the desktop app. A command missing here is rejected by Tauri v2.
    const PERMISSIONS: &str = include_str!("../permissions/afklivedesk.toml");
    /// The source of this file, used to check the invoke handler registration.
    const LIB_SOURCE: &str = include_str!("lib.rs");

    /// Every HUD command the dashboard and the overlay may call.
    const HUD_COMMANDS: [&str; 25] = [
        "hud_show",
        "hud_hide",
        "hud_toggle",
        "hud_set_position",
        "hud_get_position",
        "hud_start_drag",
        "hud_set_click_through",
        "hud_get_click_through",
        "hud_set_opacity",
        "hud_get_opacity",
        "hud_set_auto_show_on_minimize",
        "hud_get_auto_show_on_minimize",
        "hud_get_settings",
        "hud_get_config",
        "hud_save_config",
        "hud_refresh",
        "hud_restart",
        "hud_reset_defaults",
        "hud_set_always_on_top",
        "hud_get_always_on_top",
        "hud_set_filters",
        "hud_get_filters",
        "hud_set_custom_html",
        "hud_set_custom_css",
        "hud_set_custom_js",
    ];

    #[test]
    fn permissions_allow_every_hud_command() {
        for command in HUD_COMMANDS {
            assert!(
                PERMISSIONS.contains(&format!("\"{command}\"")),
                "the HUD command {command} is not authorized in permissions/afklivedesk.toml"
            );
        }
    }

    #[test]
    fn permissions_define_the_app_and_the_default_set() {
        assert!(PERMISSIONS.contains("identifier = \"allow-afklivedesk-app\""));
        assert!(PERMISSIONS.contains("identifier = \"default\""));
    }

    #[test]
    fn invoke_handler_registers_every_hud_command() {
        for command in HUD_COMMANDS {
            assert!(
                LIB_SOURCE.contains(&format!("hud::{command},")),
                "the HUD command {command} is not registered in the invoke handler"
            );
        }
    }

    #[test]
    fn update_commands_are_registered_and_allowed() {
        for command in [
            "install_update_package",
            "open_installer_folder",
            "open_external",
        ] {
            assert!(
                PERMISSIONS.contains(&format!("\"{command}\"")),
                "the update command {command} is not authorized in permissions/afklivedesk.toml"
            );
            assert!(
                LIB_SOURCE.contains(&format!("updates::{command},")),
                "the update command {command} is not registered in the invoke handler"
            );
        }
    }

    /// Phase 3: the TikTok LIVE commands and state must be wired up next to the
    /// existing registrations, without touching them.
    /// Phase 5: the three extra login methods (QR, LIVE Studio import, native
    /// browser window) add commands that must be wired like the Phase 3 ones.
    /// The SDK cache commands (status/sync) join the same registration contract.
    const TIKTOK_CATALOG_COMMANDS: [&str; 2] = ["tiktok_room_topics", "tiktok_search_games"];
    const TIKTOK_LOGIN_COMMANDS: [&str; 9] = [
        "tiktok_qr_start",
        "tiktok_qr_poll",
        "tiktok_qr_cancel",
        "tiktok_import_live_studio",
        "tiktok_browser_login_start",
        "tiktok_browser_login_status",
        "tiktok_golive_diagnostics",
        "tiktok_sdk_status",
        "tiktok_sdk_sync",
    ];

    #[test]
    fn tiktok_live_commands_are_registered_and_state_managed() {
        for command in [
            "tiktok_check_eligibility",
            "tiktok_start_stream",
            "tiktok_stop_stream",
            "tiktok_pause_stream",
            "tiktok_resume_stream",
            "tiktok_update_stream",
            "tiktok_safety_status",
        ]
        .into_iter()
        .chain(TIKTOK_LOGIN_COMMANDS)
        .chain(TIKTOK_CATALOG_COMMANDS)
        {
            assert!(
                LIB_SOURCE.contains(&format!("tiktok_rtmp::{command},")),
                "the TikTok LIVE command {command} is not registered in the invoke handler"
            );
        }
        assert!(LIB_SOURCE.contains(".manage(TikTokLiveState::default())"));
    }

    /// Phase 4: the Go Live dashboard panel calls these commands from a remote
    /// origin, so every one of them must be listed in both permission sets.
    #[test]
    fn tiktok_live_commands_are_allowed_in_both_permission_sets() {
        for command in [
            "tiktok_check_eligibility",
            "tiktok_start_stream",
            "tiktok_stop_stream",
            "tiktok_pause_stream",
            "tiktok_resume_stream",
            "tiktok_update_stream",
            "tiktok_safety_status",
        ]
        .into_iter()
        .chain(TIKTOK_LOGIN_COMMANDS)
        .chain(TIKTOK_CATALOG_COMMANDS)
        {
            let quoted = format!("\"{command}\",");
            let occurrences = PERMISSIONS.matches(&quoted).count();
            assert!(
                occurrences >= 2,
                "the TikTok LIVE command {command} must appear in the allow list of both \
                 permission sets, found {occurrences}"
            );
        }
    }

    /// The dashboard closing must stop the relays, or ffmpeg would stream forever.
    /// The ACL entries landed with the phase 4 frontend (see the test above).
    #[test]
    fn main_window_destroy_stops_the_relays() {
        assert!(LIB_SOURCE.contains("WindowEvent::Destroyed =>"));
        assert!(LIB_SOURCE.contains("shutdown_relays()"));
    }

    /// Launching the shortcut again, left-clicking the tray icon and choosing
    /// "Abrir panel" must all reach the same restore path; closing the dashboard hides
    /// it to the tray unless an explicit full exit is in progress.
    #[test]
    fn single_instance_tray_and_close_to_tray_share_restore() {
        assert!(LIB_SOURCE.contains("show_main_window(app);"));
        assert!(LIB_SOURCE.contains(".show_menu_on_left_click(false)"));
        assert!(LIB_SOURCE.contains("TrayIconEvent::Click"));
        assert!(LIB_SOURCE.contains("button: MouseButton::Left"));
        assert!(LIB_SOURCE.contains("button_state: MouseButtonState::Up"));
        assert!(LIB_SOURCE.contains("WindowEvent::CloseRequested { api, .. }"));
        assert!(LIB_SOURCE.contains("api.prevent_close();"));
        assert!(LIB_SOURCE.contains("window.hide()"));
        assert!(LIB_SOURCE.contains("fn restore_main_window("));
        assert!(LIB_SOURCE.contains("show_dashboard(app, &url)"));
    }

    /// Tray Salir and the updater must be full exits; closing the last window must
    /// not silently quit the tray-resident process.
    #[test]
    fn explicit_exit_paths_clean_up_sidecar_and_relays() {
        assert!(LIB_SOURCE.contains("pub(crate) fn request_app_exit("));
        assert!(LIB_SOURCE.contains("\"quit\" => request_app_exit(app)"));
        assert!(LIB_SOURCE.contains("code.is_none() && !exiting"));
        assert!(LIB_SOURCE.contains("api.prevent_exit();"));
        assert!(LIB_SOURCE.contains("app.state::<TikTokLiveState>().shutdown_relays();"));
        assert!(!LIB_SOURCE.contains("\"quit\" => app.exit(0)"));
        let updates = include_str!("updates.rs");
        assert!(updates.contains("crate::request_app_exit(&app)"));
        assert!(!updates.contains("app.exit(0)"));
    }

    /// A crashed shell must not orphan the Bun server or its relays on Windows.
    #[test]
    fn sidecar_is_bound_to_kill_on_close_job() {
        assert!(LIB_SOURCE.contains("JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE"));
        assert!(LIB_SOURCE.contains("process_job::assign(&child, job)"));
    }

    #[test]
    fn hud_config_lives_in_its_own_file() {
        assert!(hud::HUD_SETTINGS_FILE.ends_with("hud-config.json"));
    }

    #[test]
    fn hud_settings_default_is_a_transparent_overlay() {
        let settings = HudSettings::default();
        assert!(!settings.visible);
        assert!(settings.auto_show_on_minimize);
        assert!(settings.always_on_top);
        assert!(!settings.click_through);
        assert_eq!(settings.opacity, 0.85);
        assert!(settings.filters.platforms);
        assert!(settings.filters.viewers);
        assert!(settings.filters.likes);
        assert!(settings.filters.chat);
        assert!(settings.filters.gifts);
        assert!(settings.filters.follows);
        assert!(settings.filters.subscriptions);
        assert!(settings.filters.shares);
        assert!(settings.filters.special);
    }

    #[test]
    fn minimize_debounce_is_short() {
        assert!(hud::MINIMIZE_DEBOUNCE_MS <= 500);
        assert!(hud::MINIMIZE_DEBOUNCE_MS >= 50);
    }

    /// Bug 3 contract: the release exe must never fail silently on a clean PC. The panic
    /// hook goes first, the runtime prerequisites are checked before any window is built,
    /// and a builder failure ends in startup::fatal (dialog + log), not a bare expect.
    #[test]
    fn startup_diagnostics_wrap_the_boot() {
        assert!(LIB_SOURCE.contains("startup::install()"), "panic hook must be installed first");
        assert!(
            LIB_SOURCE.contains("startup::check_prerequisites()"),
            "WebView2/VC++ prerequisites must be checked before building the UI"
        );
        assert!(LIB_SOURCE.contains("startup::fatal("), "builder errors must surface, not panic");
        assert!(
            !LIB_SOURCE.contains(".expect(\"error while building"),
            "the silent-expect on build is exactly what crashed invisibly on other machines"
        );
        assert!(startup::STARTUP_LOG_NAME.ends_with(".log"));
    }
}