//! Persistencia de geometría y preferencias del HUD nativo.
//!
//! El archivo vive en el directorio de configuración aislado
//! (`AFKLIVEDESK_CONFIG_DIR` o `%APPDATA%\app.afklivedesk.desktop`). Nunca toca
//! los datos de producción cuando la variable de aislamiento está definida.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::model::{apply_hud_preset, CornerPreset, HudState, HUD_STAGE_HEIGHT, HUD_STAGE_WIDTH};

pub(crate) const HUD_SETTINGS_FILE: &str = "hud-config.json";
const MIN_WIDTH: f32 = 240.0;
const MIN_HEIGHT: f32 = 200.0;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub(crate) struct HudConfigFile {
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default = "default_true")]
    pub auto_show_on_minimize: bool,
    #[serde(default = "default_true")]
    pub always_on_top: bool,
    #[serde(default)]
    pub click_through: bool,
    #[serde(default = "default_opacity")]
    pub opacity: f32,
    pub x: f32,
    pub y: f32,
    pub width: f32,
    pub height: f32,
    #[serde(default = "default_true")]
    pub show_viewers: bool,
    #[serde(default = "default_true")]
    pub show_chat: bool,
    #[serde(default = "default_true")]
    pub show_gifts: bool,
    #[serde(default = "default_true")]
    pub show_follows: bool,
    #[serde(default = "default_true")]
    pub show_subscriptions: bool,
    #[serde(default = "default_true")]
    pub show_shares: bool,
    #[serde(default = "default_true")]
    pub show_special: bool,
}

fn default_true() -> bool {
    true
}

fn default_opacity() -> f32 {
    0.72
}

impl HudConfigFile {
    pub(crate) fn from_hud(hud: &HudState) -> Self {
        Self {
            enabled: hud.enabled,
            auto_show_on_minimize: hud.auto_show_on_minimize,
            always_on_top: hud.always_on_top,
            click_through: hud.click_through,
            opacity: hud.opacity,
            x: hud.x,
            y: hud.y,
            width: hud.width,
            height: hud.height,
            show_viewers: hud.show_viewers,
            show_chat: hud.show_chat,
            show_gifts: hud.show_gifts,
            show_follows: hud.show_follows,
            show_subscriptions: hud.show_subscriptions,
            show_shares: hud.show_shares,
            show_special: hud.show_special,
        }
    }

    pub(crate) fn sanitize(mut self) -> Self {
        if !self.opacity.is_finite() {
            self.opacity = default_opacity();
        }
        self.opacity = self.opacity.clamp(0.10, 1.0);
        if !self.width.is_finite() {
            self.width = 420.0;
        }
        if !self.height.is_finite() {
            self.height = 600.0;
        }
        self.width = self.width.clamp(MIN_WIDTH, HUD_STAGE_WIDTH);
        self.height = self.height.clamp(MIN_HEIGHT, HUD_STAGE_HEIGHT);
        if !self.x.is_finite() {
            self.x = 24.0;
        }
        if !self.y.is_finite() {
            self.y = 24.0;
        }
        // La geometría se conserva dentro del lienzo de referencia; si una
        // pantalla es más pequeña el SO recorta la ventana sin perder el valor.
        self.x = self.x.clamp(0.0, HUD_STAGE_WIDTH);
        self.y = self.y.clamp(0.0, HUD_STAGE_HEIGHT);
        self
    }

    pub(crate) fn apply_to(self, hud: &mut HudState) {
        let clean = self.sanitize();
        hud.enabled = clean.enabled;
        hud.auto_show_on_minimize = clean.auto_show_on_minimize;
        hud.always_on_top = clean.always_on_top;
        hud.click_through = clean.click_through;
        hud.opacity = clean.opacity;
        hud.x = clean.x;
        hud.y = clean.y;
        hud.width = clean.width;
        hud.height = clean.height;
        hud.show_viewers = clean.show_viewers;
        hud.show_chat = clean.show_chat;
        hud.show_gifts = clean.show_gifts;
        hud.show_follows = clean.show_follows;
        hud.show_subscriptions = clean.show_subscriptions;
        hud.show_shares = clean.show_shares;
        hud.show_special = clean.show_special;
    }
}

pub(crate) fn config_dir() -> PathBuf {
    if let Some(explicit) = std::env::var_os("AFKLIVEDESK_CONFIG_DIR") {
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

pub(crate) fn settings_path() -> PathBuf {
    config_dir().join(HUD_SETTINGS_FILE)
}

pub(crate) fn load() -> Option<HudConfigFile> {
    let text = std::fs::read_to_string(settings_path()).ok()?;
    serde_json::from_str::<HudConfigFile>(&text)
        .ok()
        .map(HudConfigFile::sanitize)
}

pub(crate) fn load_into(hud: &mut HudState) -> bool {
    if let Some(config) = load() {
        config.apply_to(hud);
        true
    } else {
        false
    }
}

pub(crate) fn save(hud: &HudState) -> Result<(), String> {
    let config = HudConfigFile::from_hud(hud).sanitize();
    let body = serde_json::to_string_pretty(&config)
        .map_err(|error| format!("No se pudo serializar el HUD: {error}"))?;
    let path = settings_path();
    std::fs::write(&path, body).map_err(|error| {
        format!(
            "No se pudo guardar la configuración del HUD en {}: {error}",
            path.display()
        )
    })
}

pub(crate) fn reset(hud: &mut HudState) {
    let previous_platforms = std::mem::take(&mut hud.preview_platforms);
    *hud = HudState::default();
    if !previous_platforms.is_empty() {
        hud.preview_platforms = previous_platforms;
    }
    apply_hud_preset(hud, CornerPreset::TopLeft);
    let _ = save(hud);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_clamps_geometry_opacity_and_rejects_nan() {
        let config = HudConfigFile {
            enabled: true,
            auto_show_on_minimize: false,
            always_on_top: true,
            click_through: true,
            opacity: 3.4,
            x: f32::NAN,
            y: -50.0,
            width: 10.0,
            height: 5000.0,
            show_viewers: false,
            show_chat: true,
            show_gifts: false,
            show_follows: true,
            show_subscriptions: false,
            show_shares: true,
            show_special: false,
        }
        .sanitize();
        assert_eq!(config.opacity, 1.0);
        assert_eq!(config.x, 24.0);
        assert_eq!(config.y, 0.0);
        assert_eq!(config.width, MIN_WIDTH);
        assert_eq!(config.height, HUD_STAGE_HEIGHT);
    }

    #[test]
    fn from_hud_round_trips_through_json_without_dropping_fields() {
        let mut hud = HudState::default();
        hud.click_through = true;
        hud.opacity = 0.42;
        hud.x = 300.0;
        hud.y = 180.0;
        hud.width = 480.0;
        hud.height = 640.0;
        hud.show_gifts = false;
        let file = HudConfigFile::from_hud(&hud);
        let json = serde_json::to_string(&file).expect("serialize hud");
        let parsed: HudConfigFile = serde_json::from_str(&json).expect("deserialize hud");
        let mut restored = HudState::default();
        parsed.apply_to(&mut restored);
        assert!(restored.click_through);
        assert_eq!(restored.opacity, 0.42);
        assert_eq!(restored.x, 300.0);
        assert_eq!(restored.y, 180.0);
        assert_eq!(restored.width, 480.0);
        assert_eq!(restored.height, 640.0);
        assert!(!restored.show_gifts);
    }
}
