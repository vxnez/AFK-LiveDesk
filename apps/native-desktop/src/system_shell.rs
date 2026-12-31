//! Integración con el sistema operativo: instancia única, bandeja y atajos globales.
//!
//! Todo el estado vive en el hilo principal de la shell. Los eventos de la bandeja
//! y de los atajos se traducen a `ShellEvent` para que la UI decida qué comando
//! enviar al backend sin acoplar las ventanas al transporte.

use crate::model::SoundboardPad;
use std::collections::HashMap;

pub(crate) enum ShellEvent {
    Open,
    Refresh,
    ToggleHud,
    Quit,
    Pad(String),
}

#[cfg(windows)]
mod imp {
    use super::*;
    use crate::hotkeys::parse_accelerator;
    use global_hotkey::hotkey::HotKey;
    use global_hotkey::{GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState};
    use tray_icon::menu::{Menu, MenuEvent, MenuItem};
    use tray_icon::{
        Icon, MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent,
    };

    pub(crate) struct SystemShell {
        _tray: Option<TrayIcon>,
        hotkeys: Option<GlobalHotKeyManager>,
        registered: Vec<(HotKey, String)>,
        pad_by_id: HashMap<u32, String>,
        labels: Vec<String>,
        warnings: Vec<String>,
        signature: String,
    }

    impl SystemShell {
        pub(crate) fn new() -> Self {
            let mut shell = Self {
                _tray: None,
                hotkeys: None,
                registered: Vec::new(),
                pad_by_id: HashMap::new(),
                labels: Vec::new(),
                warnings: Vec::new(),
                signature: String::new(),
            };
            match GlobalHotKeyManager::new() {
                Ok(manager) => shell.hotkeys = Some(manager),
                Err(error) => shell.warnings.push(format!(
                    "No se pudieron preparar los atajos globales: {error}"
                )),
            }
            if let Err(error) = shell.build_tray() {
                shell
                    .warnings
                    .push(format!("No se pudo crear el icono de bandeja: {error}"));
            }
            shell
        }

        fn build_tray(&mut self) -> Result<(), Box<dyn std::error::Error>> {
            let open = MenuItem::with_id("afk-open", "Abrir AFK Live Desk", true, None);
            let refresh = MenuItem::with_id("afk-refresh", "Actualizar ahora", true, None);
            let hud = MenuItem::with_id("afk-hud", "Mostrar u ocultar HUD", true, None);
            let quit = MenuItem::with_id("afk-quit", "Salir", true, None);
            let menu = Menu::with_items(&[&open, &refresh, &hud, &quit])?;
            let icon = Icon::from_rgba(tray_icon_rgba(), 32, 32)?;
            let tray = TrayIconBuilder::new()
                .with_id("afklivedesk-native")
                .with_menu(Box::new(menu))
                .with_tooltip("AFK Live Desk")
                .with_icon(icon)
                .with_menu_on_left_click(false)
                .with_menu_on_right_click(true)
                .build()?;
            self._tray = Some(tray);
            Ok(())
        }

        pub(crate) fn sync_hotkeys(&mut self, pads: &[SoundboardPad]) {
            let signature = pads
                .iter()
                .map(|pad| format!("{}\u{1f}{}", pad.id, pad.shortcut))
                .collect::<Vec<_>>()
                .join("\u{1e}");
            if signature == self.signature {
                return;
            }
            self.signature = signature;
            if let Some(manager) = &self.hotkeys {
                for (hotkey, _) in &self.registered {
                    let _ = manager.unregister(*hotkey);
                }
            }
            self.registered.clear();
            self.pad_by_id.clear();
            self.labels.clear();
            self.warnings.retain(|warning| {
                warning.starts_with("No se pudieron preparar")
                    || warning.starts_with("No se pudo crear")
            });
            for pad in pads {
                if pad.shortcut.trim().is_empty() {
                    continue;
                }
                let hotkey = match parse_accelerator(&pad.shortcut) {
                    Ok(hotkey) => hotkey,
                    Err(error) => {
                        self.warnings
                            .push(format!("Atajo inválido para {}: {error}", pad.label));
                        continue;
                    }
                };
                let Some(manager) = &self.hotkeys else {
                    continue;
                };
                match manager.register(hotkey) {
                    Ok(()) => {
                        self.registered.push((hotkey, pad.id.clone()));
                        self.pad_by_id.insert(hotkey.id(), pad.id.clone());
                        self.labels
                            .push(format!("{} · {}", pad.label, pad.shortcut));
                    }
                    Err(error) => self.warnings.push(format!(
                        "No se pudo registrar el atajo {} ({}): {error}",
                        pad.shortcut, pad.label
                    )),
                }
            }
        }

        pub(crate) fn registered_labels(&self) -> &[String] {
            &self.labels
        }

        pub(crate) fn warnings(&self) -> &[String] {
            &self.warnings
        }

        pub(crate) fn poll(&mut self) -> Vec<ShellEvent> {
            let mut events = Vec::new();
            while let Ok(event) = MenuEvent::receiver().try_recv() {
                let id = event.id().as_ref();
                let mapped = match id {
                    "afk-open" => Some(ShellEvent::Open),
                    "afk-refresh" => Some(ShellEvent::Refresh),
                    "afk-hud" => Some(ShellEvent::ToggleHud),
                    "afk-quit" => Some(ShellEvent::Quit),
                    _ => None,
                };
                if let Some(event) = mapped {
                    events.push(event);
                }
            }
            while let Ok(event) = TrayIconEvent::receiver().try_recv() {
                match event {
                    TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    }
                    | TrayIconEvent::DoubleClick {
                        button: MouseButton::Left,
                        ..
                    } => events.push(ShellEvent::Open),
                    _ => {}
                }
            }
            while let Ok(event) = GlobalHotKeyEvent::receiver().try_recv() {
                if event.state() != HotKeyState::Pressed {
                    continue;
                }
                if let Some(pad) = self.pad_by_id.get(&event.id()) {
                    events.push(ShellEvent::Pad(pad.clone()));
                }
            }
            events
        }
    }

    fn tray_icon_rgba() -> Vec<u8> {
        let mut rgba = vec![0_u8; 32 * 32 * 4];
        for y in 0..32 {
            for x in 0..32 {
                let index = (y * 32 + x) * 4;
                let corner = (x < 3 || x > 28) && (y < 3 || y > 28);
                if corner {
                    continue;
                }
                let accent = x >= 6 && x <= 25 && y >= 6 && y <= 25;
                // Marca "A" estilizada en blanco sobre el bloque azul.
                let a_stroke = accent
                    && ((y == 10 && x >= 10 && x <= 21)
                        || (y >= 15 && y <= 19 && (x >= 9 && x <= 12 || x >= 19 && x <= 22))
                        || (y == 23 && x >= 10 && x <= 21)
                        || (y >= 10 && y <= 23 && (x == 13 || x == 18)));
                let (r, g, b) = if a_stroke {
                    (255, 255, 255)
                } else {
                    (56, 139, 253)
                };
                rgba[index] = r;
                rgba[index + 1] = g;
                rgba[index + 2] = b;
                rgba[index + 3] = 255;
            }
        }
        rgba
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub(crate) struct SystemShell {
        warnings: Vec<String>,
        labels: Vec<String>,
    }

    impl SystemShell {
        pub(crate) fn new() -> Self {
            Self {
                warnings: vec![
                    "Bandeja y atajos globales solo están disponibles en Windows.".to_string(),
                ],
                labels: Vec::new(),
            }
        }

        pub(crate) fn sync_hotkeys(&mut self, _pads: &[SoundboardPad]) {}

        pub(crate) fn registered_labels(&self) -> &[String] {
            &self.labels
        }

        pub(crate) fn warnings(&self) -> &[String] {
            &self.warnings
        }

        pub(crate) fn poll(&mut self) -> Vec<ShellEvent> {
            Vec::new()
        }
    }
}

pub(crate) use imp::SystemShell;

#[cfg(windows)]
pub(crate) struct SingleInstanceGuard {
    handle: windows_sys::Win32::Foundation::HANDLE,
}

#[cfg(windows)]
impl SingleInstanceGuard {
    pub(crate) fn acquire() -> Option<Self> {
        use windows_sys::Win32::Foundation::{GetLastError, ERROR_ALREADY_EXISTS};
        use windows_sys::Win32::System::Threading::CreateMutexW;

        let name: Vec<u16> = "Local\\AFKLiveDeskNativeDesktopSingleInstance\0"
            .encode_utf16()
            .collect();
        let handle = unsafe { CreateMutexW(std::ptr::null(), 1, name.as_ptr()) };
        if handle.is_null() {
            return Some(Self {
                handle: std::ptr::null_mut(),
            });
        }
        if unsafe { GetLastError() } == ERROR_ALREADY_EXISTS {
            unsafe { windows_sys::Win32::Foundation::CloseHandle(handle) };
            return None;
        }
        Some(Self { handle })
    }
}

#[cfg(windows)]
impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe {
                windows_sys::Win32::System::Threading::ReleaseMutex(self.handle);
                windows_sys::Win32::Foundation::CloseHandle(self.handle);
            }
        }
    }
}

#[cfg(not(windows))]
pub(crate) struct SingleInstanceGuard;

#[cfg(not(windows))]
impl SingleInstanceGuard {
    pub(crate) fn acquire() -> Option<Self> {
        Some(Self)
    }
}
