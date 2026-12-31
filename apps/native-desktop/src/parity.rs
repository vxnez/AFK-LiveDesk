//! Constructores y validaciones puras para la paridad funcional de la shell nativa.
//!
//! Los formularios de reglas y simulación se traducen aquí a los contratos de
//! `packages/contracts/src/multichat.ts` sin tocar la red, lo que permite probar
//! cada regla de validación de forma aislada.

use serde_json::{json, Value};

pub(crate) const PLATFORMS: [&str; 4] = ["tiktok", "twitch", "kick", "youtube"];

pub(crate) const EVENT_TYPES: [&str; 17] = [
    "chat",
    "chatDelete",
    "gift",
    "like",
    "follow",
    "share",
    "join",
    "subscribe",
    "resubscribe",
    "giftSubscribe",
    "bits",
    "raid",
    "moderation",
    "viewers",
    "streamEnd",
    "system",
    "question",
];

pub(crate) const STEP_HINT: &str = "speak:Hola {nickname}\nsound:/media/alerta.mp3\nmedia:/media/alerta.png\nobsScene:Inicio\nwebhook:https://ejemplo.local/hook\ncounter:clics\nobs:set_scene:Inicio\nobs:toggle_source:Cámara";

fn valid_rule_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'-'))
}

fn valid_media_url(url: &str) -> bool {
    if url.len() > 2048 {
        return false;
    }
    if let Some(rest) = url.strip_prefix("/media/") {
        let mut bytes = rest.bytes();
        let Some(first) = bytes.next() else {
            return false;
        };
        return first.is_ascii_alphanumeric()
            && bytes
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'));
    }
    (url.starts_with("https://") || url.starts_with("http://"))
        && !url.contains(char::is_whitespace)
}

fn valid_http_url(url: &str) -> bool {
    url.len() <= 2048
        && (url.starts_with("https://") || url.starts_with("http://"))
        && !url.contains(char::is_whitespace)
}

/// Convierte las líneas de pasos del editor en `RuleStep` válidos del contrato.
pub(crate) fn parse_steps(text: &str) -> Result<Vec<Value>, String> {
    let mut steps = Vec::new();
    for (index, line) in text.lines().enumerate() {
        let line = line.trim();
        if line.is_empty() {
            continue;
        }
        let number = index + 1;
        let (kind, rest) = line
            .split_once(':')
            .map(|(kind, rest)| (kind.trim(), rest.trim()))
            .unwrap_or((line, ""));
        let step = match kind {
            "speak" => {
                if rest.is_empty() || rest.chars().count() > 300 {
                    return Err(format!(
                        "Línea {number}: speak necesita un texto de 1 a 300 caracteres."
                    ));
                }
                json!({"kind": "speak", "text": rest})
            }
            "sound" => {
                if !valid_media_url(rest) {
                    return Err(format!(
                        "Línea {number}: sound necesita /media/archivo o una URL http(s)."
                    ));
                }
                json!({"kind": "sound", "url": rest})
            }
            "media" => {
                if !valid_media_url(rest) {
                    return Err(format!(
                        "Línea {number}: media necesita /media/archivo o una URL http(s)."
                    ));
                }
                json!({"kind": "media", "url": rest})
            }
            "obsScene" => {
                if rest.is_empty() || rest.chars().count() > 200 {
                    return Err(format!(
                        "Línea {number}: obsScene necesita el nombre de la escena."
                    ));
                }
                json!({"kind": "obsScene", "scene": rest})
            }
            "webhook" => {
                if !valid_http_url(rest) {
                    return Err(format!("Línea {number}: webhook necesita una URL http(s)."));
                }
                json!({"kind": "webhook", "url": rest, "method": "POST"})
            }
            "counter" => {
                if !valid_rule_id(rest) {
                    return Err(format!(
                        "Línea {number}: counter necesita una clave de 1 a 64 caracteres [A-Za-z0-9_-]."
                    ));
                }
                json!({"kind": "counter", "op": "increment", "key": rest, "value": 1})
            }
            "obs" => {
                let parts: Vec<&str> = rest.split(':').map(str::trim).collect();
                match parts.as_slice() {
                    ["set_scene", scene] if !scene.is_empty() => {
                        json!({"kind": "obs", "action": "set_scene", "sceneName": scene})
                    }
                    ["toggle_source", source] if !source.is_empty() => {
                        json!({"kind": "obs", "action": "toggle_source", "sourceName": source})
                    }
                    ["set_source_visible", source, visible]
                        if !source.is_empty()
                            && matches!(*visible, "true" | "false" | "toggle") =>
                    {
                        let visible = match *visible {
                            "true" => json!(true),
                            "false" => json!(false),
                            _ => json!("toggle"),
                        };
                        json!({
                            "kind": "obs",
                            "action": "set_source_visible",
                            "sourceName": source,
                            "visible": visible
                        })
                    }
                    _ => {
                        return Err(format!(
                            "Línea {number}: usa obs:set_scene:Escena, obs:toggle_source:Fuente u obs:set_source_visible:Fuente:true|false|toggle."
                        ))
                    }
                }
            }
            other => {
                return Err(format!(
                    "Línea {number}: tipo de paso desconocido '{other}'. Usa speak, sound, media, obsScene, webhook, counter u obs."
                ))
            }
        };
        steps.push(step);
        if steps.len() > 10 {
            return Err("Una regla admite como máximo 10 pasos.".to_string());
        }
    }
    Ok(steps)
}

/// Formatea pasos guardados para volver a editarlos en el editor de líneas.
pub(crate) fn format_steps(raw: &Value) -> String {
    let Some(steps) = raw.get("steps").and_then(Value::as_array) else {
        return String::new();
    };
    let mut lines = Vec::new();
    for step in steps {
        let kind = step.get("kind").and_then(Value::as_str).unwrap_or_default();
        let line = match kind {
            "speak" => format!(
                "speak:{}",
                step.get("text").and_then(Value::as_str).unwrap_or_default()
            ),
            "sound" | "media" => format!(
                "{kind}:{}",
                step.get("url").and_then(Value::as_str).unwrap_or_default()
            ),
            "obsScene" => format!(
                "obsScene:{}",
                step.get("scene")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
            ),
            "webhook" => format!(
                "webhook:{}",
                step.get("url").and_then(Value::as_str).unwrap_or_default()
            ),
            "counter" => format!(
                "counter:{}",
                step.get("key").and_then(Value::as_str).unwrap_or_default()
            ),
            "obs" => match step
                .get("action")
                .and_then(Value::as_str)
                .unwrap_or_default()
            {
                "set_scene" => format!(
                    "obs:set_scene:{}",
                    step.get("sceneName")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                ),
                "toggle_source" => format!(
                    "obs:toggle_source:{}",
                    step.get("sourceName")
                        .and_then(Value::as_str)
                        .unwrap_or_default()
                ),
                "set_source_visible" => {
                    let visible = match step.get("visible") {
                        Some(Value::Bool(true)) => "true",
                        Some(Value::Bool(false)) => "false",
                        _ => "toggle",
                    };
                    format!(
                        "obs:set_source_visible:{}:{visible}",
                        step.get("sourceName")
                            .and_then(Value::as_str)
                            .unwrap_or_default()
                    )
                }
                _ => String::new(),
            },
            _ => String::new(),
        };
        if !line.is_empty() {
            lines.push(line);
        }
    }
    lines.join("\n")
}

/// Construye el objeto `UnifiedRule` completo a partir del formulario.
pub(crate) fn build_rule_payload(draft: &crate::model::RuleDraft) -> Result<Value, String> {
    let id = draft.id.trim();
    if !valid_rule_id(id) {
        return Err("El ID debe tener de 1 a 64 caracteres [A-Za-z0-9_-].".to_string());
    }
    let name = draft.name.trim();
    if name.is_empty() || name.chars().count() > 100 {
        return Err("El nombre es obligatorio y admite hasta 100 caracteres.".to_string());
    }
    let mut types = Vec::new();
    for raw in draft.trigger_types.split(',') {
        let value = raw.trim();
        if value.is_empty() {
            continue;
        }
        if !EVENT_TYPES.contains(&value) {
            return Err(format!("Tipo de evento desconocido: {value}"));
        }
        if !types.iter().any(|existing| *existing == value) {
            types.push(value);
        }
    }
    let mut trigger = serde_json::Map::new();
    trigger.insert("types".to_string(), json!(types));
    let keyword = draft.keyword.trim();
    if !keyword.is_empty() {
        if keyword.chars().count() > 100 {
            return Err("La palabra clave admite hasta 100 caracteres.".to_string());
        }
        trigger.insert("keyword".to_string(), json!(keyword));
    }
    let steps = parse_steps(&draft.steps)?;
    Ok(json!({
        "id": id,
        "name": name,
        "enabled": draft.enabled,
        "platforms": PLATFORMS,
        "trigger": Value::Object(trigger),
        "steps": steps
    }))
}

/// Rellena el editor a partir de una regla cruda devuelta por el servidor.
pub(crate) fn rule_draft_from_raw(raw: &Value, original_id: &str) -> crate::model::RuleDraft {
    let trigger = raw.get("trigger");
    let types = trigger
        .and_then(|trigger| trigger.get("types"))
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(", ")
        })
        .or_else(|| {
            trigger
                .and_then(|trigger| trigger.get("type"))
                .and_then(Value::as_str)
                .map(str::to_string)
        })
        .unwrap_or_default();
    crate::model::RuleDraft {
        original_id: original_id.to_string(),
        id: raw
            .get("id")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        name: raw
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        trigger_types: types,
        keyword: trigger
            .and_then(|trigger| trigger.get("keyword"))
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
        steps: format_steps(raw),
        enabled: raw.get("enabled").and_then(Value::as_bool).unwrap_or(true),
    }
}

/// Convierte el formulario de simulación en `SimulateEventRequest` aislado.
pub(crate) fn build_sim_payload(draft: &crate::model::SimDraft) -> Result<Value, String> {
    let platform = draft.platform.trim();
    if !PLATFORMS.contains(&platform) {
        return Err(format!("Plataforma de simulación inválida: {platform}"));
    }
    let event_type = draft.event_type.trim();
    if !EVENT_TYPES.contains(&event_type) {
        return Err(format!(
            "Tipo de evento de simulación inválido: {event_type}"
        ));
    }
    let mut payload = serde_json::Map::new();
    payload.insert("platform".to_string(), json!(platform));
    payload.insert("type".to_string(), json!(event_type));
    payload.insert("live".to_string(), json!(false));
    let username = draft.username.trim();
    if !username.is_empty() {
        if username.chars().count() > 64 {
            return Err("El usuario de simulación admite hasta 64 caracteres.".to_string());
        }
        payload.insert("username".to_string(), json!(username));
    }
    let message = draft.message.trim();
    if !message.is_empty() {
        if message.chars().count() > 500 {
            return Err("El mensaje de simulación admite hasta 500 caracteres.".to_string());
        }
        payload.insert("message".to_string(), json!(message));
    }
    let gift_name = draft.gift_name.trim();
    if !gift_name.is_empty() {
        if gift_name.chars().count() > 100 {
            return Err("El regalo de simulación admite hasta 100 caracteres.".to_string());
        }
        payload.insert("giftName".to_string(), json!(gift_name));
    }
    if draft.gift_count > 10_000 {
        return Err("giftCount debe estar entre 0 y 10000.".to_string());
    }
    if draft.gift_count > 0 {
        payload.insert("giftCount".to_string(), json!(draft.gift_count));
    }
    Ok(Value::Object(payload))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{RuleDraft, SimDraft};

    #[test]
    fn rule_payload_covers_all_supported_steps_and_roundtrips() {
        let draft = RuleDraft {
            original_id: String::new(),
            id: "regalo_feliz".to_string(),
            name: "Regalo feliz".to_string(),
            trigger_types: "gift, bits".to_string(),
            keyword: "hola".to_string(),
            steps: "speak:Hola {nickname}\nsound:/media/alerta.mp3\nmedia:/media/foto.png\nobsScene:Inicio\nwebhook:https://ejemplo.local/hook\ncounter:clics\nobs:set_scene:Juego\nobs:toggle_source:Cámara\nobs:set_source_visible:Cámara:false".to_string(),
            enabled: true,
        };
        let payload = build_rule_payload(&draft).expect("valid rule");
        assert_eq!(payload["id"], "regalo_feliz");
        assert_eq!(payload["trigger"]["types"], json!(["gift", "bits"]));
        assert_eq!(payload["trigger"]["keyword"], "hola");
        let steps = payload["steps"].as_array().expect("steps");
        assert_eq!(steps.len(), 9);
        assert_eq!(steps[0]["kind"], "speak");
        assert_eq!(steps[6]["action"], "set_scene");
        assert_eq!(steps[8]["visible"], false);

        let restored = rule_draft_from_raw(&payload, "");
        assert_eq!(restored.trigger_types, "gift, bits");
        assert_eq!(restored.keyword, "hola");
        assert_eq!(restored.steps, draft.steps);
        assert!(build_rule_payload(&restored).is_ok());
    }

    #[test]
    fn rule_validation_rejects_bad_ids_names_types_and_steps() {
        let base = RuleDraft {
            original_id: String::new(),
            id: "ok".to_string(),
            name: "Nombre".to_string(),
            trigger_types: "chat".to_string(),
            keyword: String::new(),
            steps: "speak:Hola".to_string(),
            enabled: true,
        };
        let mut bad = base.clone();
        bad.id = "id con espacios".to_string();
        assert!(build_rule_payload(&bad).is_err());
        bad.id = "x".repeat(65);
        assert!(build_rule_payload(&bad).is_err());

        let mut bad = base.clone();
        bad.name = "   ".to_string();
        assert!(build_rule_payload(&bad).is_err());

        let mut bad = base.clone();
        bad.trigger_types = "gift, desconocido".to_string();
        assert!(build_rule_payload(&bad).is_err());

        let mut bad = base.clone();
        bad.steps = "unknown:hola".to_string();
        assert!(build_rule_payload(&bad).is_err());

        let mut bad = base.clone();
        bad.steps = "sound:javascript:alert(1)".to_string();
        assert!(build_rule_payload(&bad).is_err());

        let mut bad = base;
        bad.steps = (0..11)
            .map(|index| format!("speak:Hola {index}"))
            .collect::<Vec<_>>()
            .join("\n");
        assert!(build_rule_payload(&bad).is_err());
    }

    #[test]
    fn simulation_payload_is_always_isolated_and_trims_fields() {
        let draft = SimDraft {
            platform: "tiktok".to_string(),
            event_type: "gift".to_string(),
            username: " afk ".to_string(),
            message: String::new(),
            gift_name: " Rosa ".to_string(),
            gift_count: 3,
        };
        let payload = build_sim_payload(&draft).expect("valid simulation");
        assert_eq!(payload["live"], false);
        assert_eq!(payload["username"], "afk");
        assert_eq!(payload["giftName"], "Rosa");
        assert_eq!(payload["giftCount"], 3);

        let mut bad = draft.clone();
        bad.platform = "discord".to_string();
        assert!(build_sim_payload(&bad).is_err());
        let mut bad = draft.clone();
        bad.event_type = "unknown".to_string();
        assert!(build_sim_payload(&bad).is_err());
        let mut bad = draft;
        bad.gift_count = 10_001;
        assert!(build_sim_payload(&bad).is_err());
    }
}
