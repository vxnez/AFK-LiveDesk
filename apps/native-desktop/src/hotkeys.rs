//! Normalización de aceleradores del soundboard para `global-hotkey`.

use std::str::FromStr;

use global_hotkey::hotkey::HotKey;

const MAX_MODIFIERS: usize = 2;

/// Convierte un acelerador estilo Tauri (`Ctrl+Shift+1`, `Alt+F7`, `F5`,
/// `CommandOrControl+A`) en una tecla global válida. Rechaza combinaciones con
/// más de dos modificadores o texto vacío.
pub(crate) fn parse_accelerator(raw: &str) -> Result<HotKey, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("El atajo está vacío.".to_string());
    }
    let parts: Vec<&str> = trimmed.split('+').map(str::trim).collect();
    if parts.iter().any(|part| part.is_empty()) {
        return Err(format!("Atajo inválido: {trimmed}"));
    }
    let modifiers = parts
        .iter()
        .filter(|part| {
            matches!(
                part.to_ascii_lowercase().as_str(),
                "ctrl"
                    | "control"
                    | "alt"
                    | "option"
                    | "shift"
                    | "cmd"
                    | "command"
                    | "super"
                    | "win"
                    | "meta"
                    | "commandorcontrol"
                    | "commandorctrl"
                    | "cmdorctrl"
                    | "cmdorcontrol"
            )
        })
        .count();
    if modifiers > MAX_MODIFIERS {
        return Err(format!(
            "Atajo con demasiados modificadores (máximo {MAX_MODIFIERS}): {trimmed}"
        ));
    }
    HotKey::from_str(trimmed).map_err(|error| format!("Atajo inválido '{trimmed}': {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use global_hotkey::hotkey::Code;

    #[test]
    fn accepts_tauri_style_accelerators() {
        let ctrl_shift_1 = parse_accelerator("Ctrl+Shift+1").expect("Ctrl+Shift+1");
        assert_eq!(ctrl_shift_1.key, Code::Digit1);
        assert!(ctrl_shift_1
            .mods
            .contains(global_hotkey::hotkey::Modifiers::CONTROL));
        assert!(ctrl_shift_1
            .mods
            .contains(global_hotkey::hotkey::Modifiers::SHIFT));

        assert_eq!(parse_accelerator("Alt+F7").expect("Alt+F7").key, Code::F7);
        assert_eq!(parse_accelerator("F5").expect("F5").key, Code::F5);
        let command_or_control = parse_accelerator("CommandOrControl+A").expect("CmdOrCtrl+A");
        assert_eq!(command_or_control.key, Code::KeyA);
        #[cfg(not(target_os = "macos"))]
        assert!(command_or_control
            .mods
            .contains(global_hotkey::hotkey::Modifiers::CONTROL));
    }

    #[test]
    fn rejects_empty_unknown_and_three_modifiers() {
        assert!(parse_accelerator("").is_err());
        assert!(parse_accelerator("Ctrl+").is_err());
        assert!(parse_accelerator("Ctrl+Alt+Shift+K").is_err());
        assert!(parse_accelerator("Hyper+Q").is_err());
    }
}
