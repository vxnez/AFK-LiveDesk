// TikTok webcast room lifecycle for the tiktok_rtmp module (phase 2).
//
// Three endpoints, all signed through `signer::sign_url` and executed with the reqwest
// client built from `auth::TikTokSession`:
//   GET  /webcast/room/create_info/  -> account eligibility (can go live, multi-stream)
//   POST /webcast/room/create/       -> room id + RTMP credentials (2 or 4 values)
//   POST /webcast/room/finish/       -> end the stream
//
// Standard layout returns two credentials (landscape URL + stream key). Dual layout
// additionally returns the portrait pair, taken from `stream_url.multi_stream_url`.
//
// Privacy rule: rtmp_push_url values contain the stream key, so they are never placed
// in error messages (RoomError variants carry only field names and status codes), the
// redacted() summary masks keys, and reqwest errors are mapped to stage-tagged
// variants without their text because a reqwest error Display would echo the signed
// URL (which contains X-Bogus).

use serde::{Deserialize, Serialize};
use serde_json::Value;
use thiserror::Error;

use super::signer;

/// Base host for every webcast call.
pub const WEBCAST_BASE: &str = "https://webcast.tiktok.com";

/// Chrome on Windows UA. The same string must be used for signing and for the
/// request header; webmssdk binds the token to it.
pub const DEFAULT_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) \
    AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

/// Endpoint labels carried by errors; also used as the signature stage.
const STAGE_CREATE_INFO: &str = "create_info";
const STAGE_CREATE: &str = "create";
const STAGE_FINISH: &str = "finish";

/// Errors for the room lifecycle. Same shape as SignerError: a `kind` tag for the
/// frontend plus sanitized Display text.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum RoomError {
    #[error("request signing failed: {reason}")]
    Sign { reason: String },
    #[error("network failure during {stage}")]
    Network { stage: &'static str },
    #[error("webcast answered HTTP {status} during {stage}")]
    Http { status: u16, stage: &'static str },
    #[error("webcast sent a non-JSON body during {stage}")]
    BadJson { stage: &'static str },
    #[error("webcast rejected the request during {stage} (status_code={code})")]
    Api { code: i64, stage: &'static str },
    #[error("this account is not eligible to start a LIVE")]
    NotEligible,
    #[error("multi-stream (dual layout) is not enabled for this account")]
    MultiStreamNotAllowed,
    #[error("webcast response is missing the field '{field}'")]
    MissingField { field: &'static str },
    #[error("the RTMP push URL returned by webcast is malformed")]
    BadPushUrl,
}

/// What the account is allowed to do, parsed from create_info.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountCapabilities {
    pub can_go_live: bool,
    pub allow_multi_stream: bool,
    /// Raw `status_code` from the webcast body (0 = ok).
    pub raw_status: i64,
}

/// Parameters for a new room. Frontend-facing in phase 3, hence Deserialize.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomConfig {
    pub title: String,
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub dual_layout: bool,
}

/// The publishing credentials. Standard layout fills the two landscape fields; dual
/// layout additionally fills the portrait pair. Never serialize the raw values to
/// logs; use `redacted()` for display.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamCredentials {
    pub room_id: String,
    /// RTMP base ending in `/` (scheme + host + app), ready for ffmpeg.
    pub landscape_rtmp_url: String,
    pub landscape_stream_key: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub portrait_rtmp_url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub portrait_stream_key: Option<String>,
}

impl StreamCredentials {
    /// Whether the four-credential dual-layout set arrived.
    pub fn is_dual(&self) -> bool {
        self.portrait_rtmp_url.is_some() && self.portrait_stream_key.is_some()
    }

    /// A display-safe one-line summary: room id, RTMP bases (not secret) and masked
    /// keys. Safe for logs and for the phase 2 example.
    pub fn redacted(&self) -> String {
        let mut out = format!(
            "room {} | landscape {} [key {}]",
            self.room_id,
            self.landscape_rtmp_url,
            mask_secret(&self.landscape_stream_key)
        );
        if let (Some(url), Some(key)) = (
            self.portrait_rtmp_url.as_deref(),
            self.portrait_stream_key.as_deref(),
        ) {
            out.push_str(&format!(" | portrait {url} [key {}]", mask_secret(key)));
        }
        out
    }
}

/// Mask a secret keeping only its length and the final two characters, enough to tell
/// four credentials apart in a manual test without printing them.
fn mask_secret(value: &str) -> String {
    let tail: String = value
        .chars()
        .rev()
        .take(2)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!("***{tail} (len {})", value.len())
}

/// Percent-encode one query component (unreserved set per RFC 3986, same rule the
/// signer uses for X-Bogus).
fn encode_component(value: &str) -> String {
    const HEX: &[u8; 16] = b"0123456789ABCDEF";
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            other => {
                out.push('%');
                out.push(HEX[(other >> 4) as usize] as char);
                out.push(HEX[(other & 0x0f) as usize] as char);
            }
        }
    }
    out
}

/// Web-wide parameters every webcast call carries. Mirrors the browser session that
/// produced the cookies; keep them in sync with the signer's expected shape.
fn common_params() -> Vec<(&'static str, String)> {
    vec![
        ("aid", "1988".to_string()),
        ("app_name", "webcast_mate".to_string()),
        ("version_code", "1.0.0".to_string()),
        ("device_platform", "web".to_string()),
        ("cookie_enabled", "true".to_string()),
        ("browser_language", "es-MX".to_string()),
        ("browser_platform", "Win32".to_string()),
        ("browser_name", "Chrome".to_string()),
        ("browser_online", "true".to_string()),
        ("tz_name", "America/Mexico_City".to_string()),
    ]
}

/// Full endpoint URL: base + path + common params + endpoint extras, percent-encoded.
/// This exact string is what gets signed, so it must be built once per request.
fn build_url(path: &str, extra: &[(&str, String)]) -> String {
    let mut query = String::new();
    for (key, value) in common_params()
        .into_iter()
        .chain(extra.iter().map(|(k, v)| (*k, v.clone())))
    {
        if !query.is_empty() {
            query.push('&');
        }
        query.push_str(&encode_component(&key));
        query.push('=');
        query.push_str(&encode_component(&value));
    }
    format!("{WEBCAST_BASE}{path}?{query}")
}

/// Signed request + execution returning the parsed JSON body. The signature headers
/// and the appended X-Bogus query param are both sent, matching what the SDK produced
/// for the pre-sign URL.
async fn webcast_json(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    user_agent: &str,
    stage: &'static str,
) -> Result<Value, RoomError> {
    let signed = signer::sign_url(url, user_agent).map_err(|error| RoomError::Sign {
        reason: error.to_string(),
    })?;
    let mut request = client
        .request(method, signed.url.as_str())
        .header(reqwest::header::USER_AGENT, user_agent);
    for header in &signed.headers {
        request = request.header(header.name.as_str(), header.value.as_str());
    }
    let response = request
        .send()
        .await
        .map_err(|_| RoomError::Network { stage })?;
    let status = response.status();
    if !status.is_success() {
        return Err(RoomError::Http {
            status: status.as_u16(),
            stage,
        });
    }
    response
        .json()
        .await
        .map_err(|_| RoomError::BadJson { stage })
}

/// Reads a boolean-ish flag at a JSON path. Webcast mixes `true`, `1` and `"1"` for
/// the same switch, so all three count.
fn flag_at(body: &Value, path: &[&str]) -> Option<bool> {
    let mut node = body.get(path[0])?;
    for key in &path[1..] {
        node = node.get(*key)?;
    }
    match node {
        Value::Bool(value) => Some(*value),
        Value::Number(number) => number.as_f64().map(|value| value != 0.0),
        Value::String(text) => Some(matches!(text.as_str(), "1" | "true")),
        _ => None,
    }
}

fn any_flag(body: &Value, paths: &[&[&str]]) -> Option<bool> {
    paths.iter().find_map(|path| flag_at(body, path))
}

/// Pure parser for a create_info body, split from the HTTP call so unit tests do not
/// need the proprietary SDK.
fn parse_capabilities(body: &Value) -> Result<AccountCapabilities, RoomError> {
    let raw_status = body
        .get("status_code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    if raw_status != 0 {
        return Err(RoomError::Api {
            code: raw_status,
            stage: STAGE_CREATE_INFO,
        });
    }
    // can_go_live: an explicit capability flag when present; otherwise a successful
    // create_info that returned a user payload is the signal the web client uses.
    let can_go_live = any_flag(
        body,
        &[
            &["data", "capabilities", "can_go_live"],
            &["data", "capabilities", "go_living"],
            &["data", "can_go_live"],
            &["data", "user", "biz", "living_allowed"],
            &["data", "user", "biz", "can_live"],
        ],
    )
    .unwrap_or_else(|| {
        body.get("data")
            .and_then(|data| data.get("user"))
            .is_some_and(Value::is_object)
    });
    let allow_multi_stream = any_flag(
        body,
        &[
            &["data", "capabilities", "allow_multi_stream"],
            &["data", "capabilities", "can_use_multistream"],
            &["data", "capabilities", "multi_stream_enabled"],
            &["data", "multi_stream_allowed"],
            &["data", "user", "biz", "allow_multi_stream"],
        ],
    )
    .unwrap_or(false);
    Ok(AccountCapabilities {
        can_go_live,
        allow_multi_stream,
        raw_status,
    })
}

/// Split an rtmp push URL into (base-with-trailing-slash, stream-key). The key is the
/// final path segment; query and fragment are dropped (they are short-lived signing
/// parameters that ffmpeg does not need on TikTok webcast).
fn split_push_url(raw: &str) -> Option<(String, String)> {
    let path = raw.split(['?', '#']).next()?;
    if !path.starts_with("rtmp") {
        return None;
    }
    let idx = path.rfind('/')?;
    let base = &path[..idx];
    let key = &path[idx + 1..];
    // base is scheme://host/app...: it must keep a host plus at least one app
    // segment after the authority so rtmp://host (no key) is rejected.
    let after_authority = base.split_once("//")?.1;
    if key.is_empty() || !after_authority.contains('/') {
        return None;
    }
    Some((format!("{base}/"), key.to_string()))
}

/// Pull every push-URL string out of a `multi_stream_url` value. Observed shapes:
/// an array of strings, an array of objects (`{rtmp_push_url}` / `{push_url}` /
/// `{url}`, sometimes nested one level under `default_resolution`), or an object
/// keyed `landscape` / `portrait`. Order is preserved; landscape-before-portrait.
fn collect_multi_urls(node: &Value) -> Vec<String> {
    fn from_value(value: &Value) -> Option<String> {
        match value {
            Value::String(text) if text.starts_with("rtmp") => Some(text.clone()),
            Value::Object(_) => ["rtmp_push_url", "push_url", "url"]
                .iter()
                .find_map(|key| {
                    value
                        .get(*key)
                        .and_then(Value::as_str)
                        .filter(|text| text.starts_with("rtmp"))
                        .map(str::to_string)
                })
                .or_else(|| {
                    value
                        .get("default_resolution")
                        .and_then(|nested| nested.get("rtmp_push_url"))
                        .and_then(Value::as_str)
                        .filter(|text| text.starts_with("rtmp"))
                        .map(str::to_string)
                }),
            _ => None,
        }
    }

    let mut out = Vec::new();
    match node {
        Value::Array(items) => {
            for item in items {
                if let Some(url) = from_value(item) {
                    out.push(url);
                }
            }
        }
        Value::Object(_) => {
            for key in ["landscape", "portrait"] {
                if let Some(url) = node.get(key).and_then(from_value) {
                    out.push(url);
                }
            }
            if out.is_empty() {
                // Unknown object keys: keep serde-independent iteration order of
                // whatever looks like a push url, so at least the pairs survive.
                if let Some(map) = node.as_object() {
                    for value in map.values() {
                        if let Some(url) = from_value(value) {
                            out.push(url);
                        }
                    }
                }
            }
        }
        _ => {}
    }
    out
}

/// Read `data.room` id candidates as a string.
fn extract_room_id(data: &Value) -> Option<String> {
    let room = data.get("room").filter(|room| !room.is_null());
    if let Some(id) = room
        .as_ref()
        .and_then(|room| room.get("id_str"))
        .and_then(Value::as_str)
        .filter(|id| !id.is_empty())
    {
        return Some(id.to_string());
    }
    if let Some(id) = room.as_ref().and_then(|room| room.get("id")) {
        if let Some(text) = id.as_str().filter(|text| !text.is_empty()) {
            return Some(text.to_string());
        }
        if let Some(number) = id.as_i64() {
            return Some(number.to_string());
        }
    }
    if let Some(id) = data.get("room_id").or_else(|| data.get("roomId")).cloned() {
        if let Some(text) = id.as_str().filter(|text| !text.is_empty()) {
            return Some(text.to_string());
        }
        if let Some(number) = id.as_i64() {
            return Some(number.to_string());
        }
    }
    None
}

/// Pure parser for a room/create body: the 2-value standard set or the 4-value dual
/// set. Landscape comes from `stream_url.rtmp_push_url` when present; dual-layout
/// portrait is the `multi_stream_url` entry whose push URL differs from landscape.
fn parse_stream_credentials(body: &Value) -> Result<StreamCredentials, RoomError> {
    let status_code = body
        .get("status_code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    if status_code != 0 {
        return Err(RoomError::Api {
            code: status_code,
            stage: STAGE_CREATE,
        });
    }
    let data = body
        .get("data")
        .filter(|data| data.is_object())
        .ok_or(RoomError::MissingField { field: "data" })?;

    let room_id = extract_room_id(data).ok_or(RoomError::MissingField {
        field: "data.room.id",
    })?;
    let stream_url = data
        .get("stream_url")
        .filter(|stream_url| stream_url.is_object())
        .ok_or(RoomError::MissingField {
            field: "data.stream_url",
        })?;

    let primary = stream_url
        .get("rtmp_push_url")
        .and_then(Value::as_str)
        .filter(|url| !url.is_empty())
        .map(str::to_string);
    let multi = collect_multi_urls(stream_url.get("multi_stream_url").unwrap_or(&Value::Null));

    let Some(landscape_raw) = primary.or_else(|| multi.first().cloned()) else {
        return Err(RoomError::MissingField {
            field: "stream_url.rtmp_push_url",
        });
    };

    // Portrait: the first multi entry that is a different push URL from landscape
    // (when multi holds both, entry 1 is portrait; when rtmp_push_url was used for
    // landscape, scan for the non-matching one).
    let portrait_raw = multi.iter().find(|url| **url != landscape_raw).cloned();

    let (landscape_url, landscape_key) =
        split_push_url(&landscape_raw).ok_or(RoomError::BadPushUrl)?;
    let portrait = match portrait_raw.as_deref() {
        Some(raw) => {
            let (url, key) = split_push_url(raw).ok_or(RoomError::BadPushUrl)?;
            (Some(url), Some(key))
        }
        None => (None, None),
    };

    Ok(StreamCredentials {
        room_id,
        landscape_rtmp_url: landscape_url,
        landscape_stream_key: landscape_key,
        portrait_rtmp_url: portrait.0,
        portrait_stream_key: portrait.1,
    })
}

/// GET create_info and parse the account's go-live capabilities.
pub async fn check_eligibility(
    client: &reqwest::Client,
    user_agent: &str,
) -> Result<AccountCapabilities, RoomError> {
    let url = build_url("/webcast/room/create_info/", &[]);
    let body = webcast_json(
        client,
        reqwest::Method::GET,
        &url,
        user_agent,
        STAGE_CREATE_INFO,
    )
    .await?;
    parse_capabilities(&body)
}

/// POST room/create. For dual layout the account is re-checked first (the task spec
/// requires eligibility verification only on the dual path), `multi_stream_scene=1`
/// is added to the signed query, and a missing portrait pair is an error.
pub async fn create_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    config: &RoomConfig,
) -> Result<StreamCredentials, RoomError> {
    if config.dual_layout {
        let capabilities = check_eligibility(client, user_agent).await?;
        if !capabilities.can_go_live {
            return Err(RoomError::NotEligible);
        }
        if !capabilities.allow_multi_stream {
            return Err(RoomError::MultiStreamNotAllowed);
        }
    }

    let mut extra: Vec<(&str, String)> = vec![("title", config.title.clone())];
    if let Some(category_id) = config.category_id {
        extra.push(("category_id", category_id.to_string()));
    }
    if config.dual_layout {
        extra.push(("multi_stream_scene", "1".to_string()));
    }

    let url = build_url("/webcast/room/create/", &extra);
    let body = webcast_json(
        client,
        reqwest::Method::POST,
        &url,
        user_agent,
        STAGE_CREATE,
    )
    .await?;
    let credentials = parse_stream_credentials(&body)?;
    if config.dual_layout && !credentials.is_dual() {
        return Err(RoomError::MissingField {
            field: "stream_url.multi_stream_url",
        });
    }
    Ok(credentials)
}

/// POST room/finish for the given room. Success is any HTTP 2xx with status_code 0.
pub async fn finish_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
) -> Result<(), RoomError> {
    let extra = vec![("room_id", room_id.to_string())];
    let url = build_url("/webcast/room/finish/", &extra);
    let body = webcast_json(
        client,
        reqwest::Method::POST,
        &url,
        user_agent,
        STAGE_FINISH,
    )
    .await?;
    let status_code = body
        .get("status_code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    if status_code != 0 {
        return Err(RoomError::Api {
            code: status_code,
            stage: STAGE_FINISH,
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const LANDSCAPE: &str =
        "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/land-key-abcdef?x-expires=90";
    const PORTRAIT: &str =
        "rtmp://p11-webcast-rtmp.tiktokv.com/stream-020/port-key-987654?x-expires=90";

    #[test]
    fn build_url_encodes_and_orders_params() {
        let url = build_url(
            "/webcast/room/create/",
            &[
                ("title", "Hola mundo x2".to_string()),
                ("multi_stream_scene", "1".to_string()),
            ],
        );
        assert!(url.starts_with("https://webcast.tiktok.com/webcast/room/create/?aid=1988"));
        assert!(url.contains("&title=Hola%20mundo%20x2"));
        assert!(url.contains("&multi_stream_scene=1"));
        assert!(url.contains("&tz_name=America%2FMexico_City"));
    }

    #[test]
    fn split_push_url_separates_base_and_key() {
        let (base, key) = split_push_url(LANDSCAPE).unwrap();
        assert_eq!(base, "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/");
        assert_eq!(key, "land-key-abcdef");
        assert!(split_push_url("https://not-rtmp/x/y").is_none());
        assert!(split_push_url("rtmp://host/app/").is_none());
        assert!(split_push_url("rtmp://hostkeyonly").is_none());
    }

    #[test]
    fn parse_capabilities_reads_flags_and_fallbacks() {
        let explicit = json!({
            "status_code": 0,
            "data": { "capabilities": { "can_go_live": 1, "allow_multi_stream": "true" }, "user": {} }
        });
        let caps = parse_capabilities(&explicit).unwrap();
        assert!(caps.can_go_live);
        assert!(caps.allow_multi_stream);
        assert_eq!(caps.raw_status, 0);

        // No capability flags at all: success + user object implies eligibility,
        // multi-stream defaults off.
        let implicit = json!({ "status_code": 0, "data": { "user": { "id": 1 } } });
        let caps = parse_capabilities(&implicit).unwrap();
        assert!(caps.can_go_live);
        assert!(!caps.allow_multi_stream);

        let rejected = json!({ "status_code": 4009, "data": {} });
        let error = parse_capabilities(&rejected).unwrap_err();
        assert!(matches!(error, RoomError::Api { code: 4009, .. }));
    }

    #[test]
    fn parses_standard_two_credential_payload() {
        let body = json!({
            "status_code": 0,
            "data": {
                "room": { "id_str": "7456123456789012345", "status": 2 },
                "stream_url": { "rtmp_push_url": LANDSCAPE, "resolution": "SD" }
            }
        });
        let creds = parse_stream_credentials(&body).unwrap();
        assert_eq!(creds.room_id, "7456123456789012345");
        assert_eq!(
            creds.landscape_rtmp_url,
            "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/"
        );
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef");
        assert!(creds.portrait_rtmp_url.is_none());
        assert!(creds.portrait_stream_key.is_none());
        assert!(!creds.is_dual());
    }

    #[test]
    fn parses_dual_four_credential_payload_array_form() {
        let body = json!({
            "status_code": 0,
            "data": {
                "room": { "id": 12345 },
                "stream_url": {
                    "rtmp_push_url": LANDSCAPE,
                    "multi_stream_url": [
                        { "rtmp_push_url": LANDSCAPE },
                        { "default_resolution": { "rtmp_push_url": PORTRAIT } }
                    ]
                }
            }
        });
        let creds = parse_stream_credentials(&body).unwrap();
        assert_eq!(creds.room_id, "12345");
        assert!(creds.is_dual());
        assert_eq!(
            creds.portrait_rtmp_url.as_deref(),
            Some("rtmp://p11-webcast-rtmp.tiktokv.com/stream-020/")
        );
        assert_eq!(
            creds.portrait_stream_key.as_deref(),
            Some("port-key-987654")
        );
    }

    #[test]
    fn parses_dual_object_form_and_string_array_form() {
        let object_form = json!({
            "status_code": 0,
            "data": {
                "room_id": "99",
                "stream_url": {
                    "multi_stream_url": {
                        "landscape": LANDSCAPE,
                        "portrait": PORTRAIT
                    }
                }
            }
        });
        let creds = parse_stream_credentials(&object_form).unwrap();
        // No rtmp_push_url: multi[0] becomes landscape.
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef");
        assert_eq!(
            creds.portrait_stream_key.as_deref(),
            Some("port-key-987654")
        );
        assert_eq!(creds.room_id, "99");

        let strings = json!({
            "status_code": 0,
            "data": {
                "room": { "id_str": "100" },
                "stream_url": { "multi_stream_url": [LANDSCAPE, PORTRAIT] }
            }
        });
        let creds = parse_stream_credentials(&strings).unwrap();
        assert!(creds.is_dual());
    }

    #[test]
    fn create_payload_errors_are_typed() {
        let api_error = json!({ "status_code": 71001003, "data": null });
        assert!(matches!(
            parse_stream_credentials(&api_error).unwrap_err(),
            RoomError::Api {
                code: 71001003,
                stage: "create"
            }
        ));

        let no_stream = json!({ "status_code": 0, "data": { "room": { "id_str": "7" } } });
        assert!(matches!(
            parse_stream_credentials(&no_stream).unwrap_err(),
            RoomError::MissingField {
                field: "data.stream_url"
            }
        ));

        let bad_url = json!({
            "status_code": 0,
            "data": { "room": { "id_str": "7" }, "stream_url": { "rtmp_push_url": "http://wrong/x/y" } }
        });
        assert!(matches!(
            parse_stream_credentials(&bad_url).unwrap_err(),
            RoomError::BadPushUrl
        ));
    }

    #[test]
    fn serialized_errors_never_contain_credentials() {
        let creds = StreamCredentials {
            room_id: "7".into(),
            landscape_rtmp_url: "rtmp://h/app/".into(),
            landscape_stream_key: "secret-land-1".into(),
            portrait_rtmp_url: Some("rtmp://h/app2/".into()),
            portrait_stream_key: Some("secret-port-2".into()),
        };
        let summary = creds.redacted();
        assert!(summary.contains("room 7"));
        assert!(!summary.contains("secret-land-1"));
        assert!(!summary.contains("secret-port-2"));
        assert!(summary.contains("***-1 (len 13)"));
        assert!(summary.contains("***-2 (len 13)"));

        let error = RoomError::MissingField {
            field: "data.stream_url",
        };
        let value = serde_json::to_value(&error).unwrap();
        assert_eq!(value["kind"], "missing_field");
        assert_eq!(value["field"], "data.stream_url");
        assert!(!value.to_string().contains("rtmp://"));

        let sign = RoomError::Sign {
            reason: signer_sign_fixture_reason(),
        };
        let text = serde_json::to_value(&sign).unwrap()["kind"].to_string();
        assert_eq!(text, "\"sign\"");
    }

    fn signer_sign_fixture_reason() -> String {
        // SignerError Display values are already sanitized (paths only); the mapping
        // must not add anything else.
        "webmssdk.js was not found. Checked: x".to_string()
    }

    #[test]
    fn room_config_wire_shape_is_camel_case() {
        let config: RoomConfig =
            serde_json::from_str(r#"{"title":"hola","categoryId":3,"dualLayout":true}"#).unwrap();
        assert_eq!(config.category_id, Some(3));
        assert!(config.dual_layout);
        // Unknown keys are rejected so frontend typos fail fast in phase 3.
        assert!(serde_json::from_str::<RoomConfig>(r#"{"title":"h","foo":1}"#).is_err());
    }
}
