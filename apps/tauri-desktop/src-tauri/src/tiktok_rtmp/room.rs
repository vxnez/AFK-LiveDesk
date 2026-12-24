// TikTok webcast room lifecycle for the tiktok_rtmp module (phase 2).
//
// Three endpoints, executed with the reqwest client built from `auth::TikTokSession`:
//   GET  /webcast/room/create_info/  -> account eligibility (can go live, multi-stream)
//   POST /webcast/room/create/       -> room id + RTMP credentials (2 or 4 values)
//   POST /webcast/room/finish/       -> end the stream (with a controlled fallback ladder)
//
// Each call is signed through `signer::sign_url` when webmssdk.js is present, and sent
// unsigned when it is not: live probes on this account returned HTTP 200 / status_code 0
// for create_info and room/create without X-Bogus, while the SDK asset is proprietary,
// gitignored and usually absent. Refusing to send turned a missing optional file into
// "could not open the room" with no way to tell the two apart.
//
// Standard layout returns two credentials (landscape URL + stream key). Dual layout
// additionally returns the portrait pair: `stream_url.rtmp_push_url` is the portrait
// (vertical) canvas, and the sibling `multi_stream_url` carries the landscape
// (horizontal) canvas.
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
const STAGE_PING: &str = "ping";
const STAGE_UPDATE: &str = "update";
const STAGE_ANCHOR: &str = "anchor";
const STAGE_ROOM_INFO: &str = "room_info";

/// Hard ceiling for any webcast response body so a malformed or hostile reply cannot
/// force unbounded buffering. Oversized bodies reuse the existing `bad_json` kind so
/// the frontend needs no new message.
const MAX_RESPONSE_BYTES: usize = 1024 * 1024;
/// Fallback deadline for calls that do not pass an explicit per-request timeout.
const DEFAULT_REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(20);

/// Lifecycle states the `room/ping/anchor/` endpoint moves a creator session through.
/// Live Studio itself drives these: 2 keeps the room living (heartbeat), 3 pauses it
/// (viewers see the pause card, the room stays open and resumable), 4 ends it. 4 is
/// also the last-resort variant the finish ladder sends when it has a stream id.
pub const ANCHOR_STATUS_LIVING: i64 = 2;
pub const ANCHOR_STATUS_PAUSE: i64 = 3;
pub const ANCHOR_STATUS_FINISH: i64 = 4;

/// Room lifecycle values carried by `room/info` (same numbering as the anchor states).
/// 2 = currently living, 4 = already finished. Anything else is reported verbatim and
/// treated as unknown by the caller.
pub const ROOM_STATUS_LIVING: i64 = 2;
pub const ROOM_STATUS_FINISHED: i64 = 4;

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
    #[error("webcast rejected the request during {stage} (status_code={code}; {hint})")]
    Api {
        code: i64,
        stage: &'static str,
        hint: String,
    },
    #[error(
        "the TikTok session is no longer accepted by webcast during {stage} (status_code={code})"
    )]
    SessionInvalid { code: i64, stage: &'static str },
    #[error("webcast asked for a verification challenge during {stage}")]
    Challenge { stage: &'static str },
    #[error("this account is not eligible to start a LIVE")]
    NotEligible,
    #[error("multi-stream (dual layout) is not enabled for this account")]
    MultiStreamNotAllowed,
    #[error("webcast response is missing the field '{field}'")]
    MissingField { field: &'static str },
    #[error("the RTMP push URL returned by webcast is malformed")]
    BadPushUrl,
    #[error("the stream title is empty after validation")]
    InvalidTitle,
}

/// What the account is allowed to do, parsed from create_info.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountCapabilities {
    pub can_go_live: bool,
    pub allow_multi_stream: bool,
    /// Raw `status_code` from the webcast body (0 = ok).
    pub raw_status: i64,
    /// Stable code explaining why `can_go_live` is false (`banned`, `geo_blocked`,
    /// `locale_restricted`, `empty_payload`, `api_flag_off`, `no_live_access`). Never
    /// carries response text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub blocked_reason: Option<&'static str>,
    /// `allow_multi_stream` as reported by the live-studio probe
    /// `game/basic/create_info?scene=1` (the signal the TikTok web client syncs its Dual
    /// Layout switch from on refresh). `None` means the probe returned no usable value:
    /// advisory signal only, never a hard gate on room/create (create decides for real).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub allow_multi_stream_scene: Option<bool>,
}

/// Parameters for a new room. Frontend-facing in phase 3, hence Deserialize.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomConfig {
    pub title: String,
    #[serde(default)]
    pub category_id: Option<i64>,
    /// Optional webcast game/content tag id sent as `game_tag_id` on room/create.
    /// Validated like `category_id`: non-positive values are dropped, never forwarded.
    #[serde(default)]
    pub game_tag_id: Option<i64>,
    /// Webcast topic (hashtag) id sent as `hashtag_id` on room/create — what makes the
    /// room discoverable under a topic feed (5 = Gaming, 6 = Music, 42 = Chat, ...).
    /// Only digits survive; anything else is dropped rather than sent.
    #[serde(default)]
    pub topic_id: Option<String>,
    /// ISO 3166-1 alpha-2 region applied as `priority_region` to every webcast request of
    /// this session (same param the web studio client carries). Two ASCII letters only.
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub dual_layout: bool,
    /// Ask TikTok to keep a replay of the room (`gen_replay`).
    #[serde(default)]
    pub gen_replay: bool,
    /// Mark the room as age restricted (`age_restricted`).
    #[serde(default)]
    pub age_restricted: bool,
}

/// Fields accepted when updating an active room in place.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RoomUpdate {
    pub title: String,
    #[serde(default)]
    pub category_id: Option<i64>,
    #[serde(default)]
    pub game_tag_id: Option<i64>,
}

/// The publishing credentials. Standard layout fills the two landscape fields; dual
/// layout additionally fills the portrait pair. Never serialize the raw values to
/// logs; use `redacted()` for display.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StreamCredentials {
    pub room_id: String,
    /// Webcast `stream_id_str` when the create body carries it. Not a secret; the finish
    /// ladder adds it as a query parameter on accounts that require it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_id: Option<String>,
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

/// Session-wide `priority_region`, set from the Go LIVE config (RoomConfig.region and the
/// eligibility check) and then carried by every webcast call of this process, exactly as
/// the web studio client keeps one region per session. Single-account desktop app: the
/// last caller wins. Poisoned locks are tolerated (the region is advisory, never a secret).
static PRIORITY_REGION: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Validate a region for `priority_region`: exactly two ASCII letters, uppercased (what
/// TikTok's own clients send); anything else is None.
fn normalize_region(region: Option<&str>) -> Option<String> {
    region.map(str::trim).and_then(|value| {
        let chars: Vec<char> = value.chars().collect();
        if chars.len() == 2 && chars.iter().all(char::is_ascii_alphabetic) {
            Some(value.to_ascii_uppercase())
        } else {
            None
        }
    })
}

/// Store a validated region for subsequent webcast calls; `None` (or any value that is not
/// two ASCII letters) clears it. Uppercase is what TikTok's own clients send.
pub fn set_priority_region(region: Option<&str>) {
    let normalized = normalize_region(region);
    if let Ok(mut slot) = PRIORITY_REGION.lock() {
        *slot = normalized;
    }
}

/// Web-wide parameters every webcast call carries. Mirrors the browser session that
/// produced the cookies; keep them in sync with the signer's expected shape.
fn common_params() -> Vec<(&'static str, String)> {
    let mut params = vec![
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
    ];
    if let Ok(slot) = PRIORITY_REGION.lock() {
        if let Some(region) = slot.as_ref() {
            params.push(("priority_region", region.clone()));
        }
    }
    params
}

/// Full endpoint URL on the standard webcast base: common params + endpoint extras,
/// percent-encoded. This exact string is what gets signed, so it must be built once
/// per request.
pub(crate) fn build_url(path: &str, extra: &[(&str, String)]) -> String {
    build_url_on(WEBCAST_BASE, path, extra)
}

/// Same as [build_url] for an alternative host (the finish ladder probes a host variant).
fn build_url_on(base: &str, path: &str, extra: &[(&str, String)]) -> String {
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
    format!("{base}{path}?{query}")
}

/// Origin the web player uses. Webcast accepts session-scoped calls only when they look
/// like they come from the site, so every request carries Referer/Origin from it.
const WEB_APP_ORIGIN: &str = "https://www.tiktok.com";

/// Webcast status_code that means the session cookie was not accepted (observed:
/// `{"status_code":20003,"status_msg":"User doesn't login"}` with an empty `data`).
const CODE_NOT_LOGGED_IN: i64 = 20003;

/// Signs a URL when the local SDK allows it. Returns the URL to request, the signature
/// headers to attach, and, when signing was impossible, the sanitized reason.
///
/// A signing failure is not fatal (see the module note): the request goes out unsigned and
/// the reason stays available for the diagnostics command.
fn try_sign(url: &str, user_agent: &str) -> (String, Vec<signer::SignerHeader>, Option<String>) {
    match signer::sign_url(url, user_agent) {
        Ok(signed) => (signed.url.clone(), signed.headers.clone(), None),
        Err(error) => (url.to_string(), Vec::new(), Some(error.to_string())),
    }
}

/// Reads a string at a JSON path.
pub(crate) fn string_at(body: &Value, path: &[&str]) -> Option<String> {
    let mut node = body.get(path[0])?;
    for key in &path[1..] {
        node = node.get(*key)?;
    }
    match node {
        Value::String(text) if !text.trim().is_empty() => Some(text.clone()),
        _ => None,
    }
}

/// Whether a JSON path holds a non-empty, non-false value (a challenge marker).
fn present(body: &Value, path: &[&str]) -> bool {
    let mut node = match body.get(path[0]) {
        Some(node) => node,
        None => return false,
    };
    for key in &path[1..] {
        node = match node.get(*key) {
            Some(inner) => inner,
            None => return false,
        };
    }
    match node {
        Value::Null => false,
        Value::Bool(value) => *value,
        Value::String(text) => !text.trim().is_empty(),
        Value::Array(items) => !items.is_empty(),
        Value::Object(map) => !map.is_empty(),
        Value::Number(_) => true,
    }
}

/// Keeps human-readable text from a webcast rejection safe to show: no URLs (verify-center
/// links carry one-time tokens), collapsed whitespace, hard length cap.
pub(crate) fn sanitize_hint(raw: &str) -> String {
    // Strip any embedded URL first: a verify-center link is a redirect, never an explanation.
    let mut text = String::new();
    let mut rest = raw;
    while let Some(index) = rest.find("http") {
        text.push_str(&rest[..index]);
        match rest[index..].find(char::is_whitespace) {
            Some(offset) => rest = &rest[index + offset..],
            None => {
                rest = "";
                break;
            }
        }
    }
    text.push_str(rest);

    let mut collapsed = String::with_capacity(text.len());
    for ch in text.chars() {
        if ch.is_whitespace() || ch.is_control() {
            if !collapsed.ends_with(' ') {
                collapsed.push(' ');
            }
        } else {
            collapsed.push(ch);
        }
    }
    let trimmed = collapsed.trim();
    if trimmed.chars().count() > 120 {
        let head: String = trimmed.chars().take(117).collect();
        format!("{}...", head.trim_end())
    } else {
        trimmed.to_string()
    }
}

/// Normalizes display-only text from TikTok payloads: replaces control/whitespace runs
/// with single spaces, trims, and caps at `max_chars` characters. Callers only pass
/// display fields (topic names, game tags, moderation copy), never credentials.
pub(crate) fn sanitize_display_text(raw: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(raw.len().min(256));
    for ch in raw.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !out.is_empty() && !out.ends_with(' ') {
                out.push(' ');
            }
        } else {
            out.push(ch);
        }
    }
    let trimmed = out.trim_end();
    if trimmed.chars().count() > max_chars {
        trimmed
            .chars()
            .take(max_chars)
            .collect::<String>()
            .trim_end()
            .to_string()
    } else {
        trimmed.to_string()
    }
}

/// Human explanation carried by a rejected webcast body, if any. Field order follows what
/// live probes actually returned (`status_msg`, then `data.prompts`, `data.message`).
fn rejection_hint(body: &Value) -> String {
    const PATHS: &[&[&str]] = &[
        &["status_msg"],
        &["data", "status_msg"],
        &["data", "prompts"],
        &["data", "message"],
        &["data", "description"],
        &["message"],
        &["description"],
    ];
    let raw = PATHS.iter().find_map(|path| string_at(body, path));
    match raw {
        Some(text) => sanitize_hint(&text),
        None => String::new(),
    }
}

/// True when the body asks the client to solve a captcha / open a verify-center flow.
fn has_challenge(body: &Value) -> bool {
    const PATHS: &[&[&str]] = &[
        &["data", "verify_center"],
        &["data", "verify_center_page"],
        &["data", "captcha"],
        &["captcha"],
        &["data", "check_point"],
        &["data", "verify_type"],
    ];
    if PATHS.iter().any(|path| present(body, path)) {
        return true;
    }
    let hint = rejection_hint(body).to_ascii_lowercase();
    hint.contains("captcha") || hint.contains("verify") || hint.contains("security check")
}

/// Signed request + execution returning the parsed JSON body. Non-zero webcast
/// `status_code` values are classified here so every caller reports the real reason:
/// an unusable session, a verification challenge, or a plain API rejection.
pub(crate) async fn webcast_json(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    user_agent: &str,
    stage: &'static str,
) -> Result<Value, RoomError> {
    webcast_request(client, method, url, user_agent, stage, None, None).await
}

fn parse_webcast_body(bytes: &[u8], stage: &'static str) -> Result<Value, RoomError> {
    if bytes.len() > MAX_RESPONSE_BYTES {
        return Err(RoomError::BadJson { stage });
    }
    serde_json::from_slice(bytes).map_err(|_| RoomError::BadJson { stage })
}

/// Same transport with two finish-ladder options: a form-encoded body (webcast write
/// endpoints often read parameters from the body, not the query) and a per-request
/// timeout, so a rejected variant cannot stall the whole stop flow behind the default
/// connect timeout. The signed URL stays the query URL; the body is never signed.
pub(crate) async fn webcast_request(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    user_agent: &str,
    stage: &'static str,
    form: Option<&[(&str, String)]>,
    timeout: Option<std::time::Duration>,
) -> Result<Value, RoomError> {
    let (request_url, headers, _sign_failure) = try_sign(url, user_agent);
    let mut request = client
        .request(method, request_url.as_str())
        .header(reqwest::header::USER_AGENT, user_agent)
        .header(reqwest::header::REFERER, format!("{WEB_APP_ORIGIN}/"))
        .header(reqwest::header::ORIGIN, WEB_APP_ORIGIN)
        .header(reqwest::header::ACCEPT, "application/json, text/plain, */*");
    if let Some(fields) = form {
        if !fields.is_empty() {
            request = request.form(fields);
        }
    }
    request = request.timeout(timeout.unwrap_or(DEFAULT_REQUEST_TIMEOUT));
    for header in &headers {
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
    let mut response = response;
    if response
        .content_length()
        .is_some_and(|len| len > MAX_RESPONSE_BYTES as u64)
    {
        return Err(RoomError::BadJson { stage });
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| RoomError::BadJson { stage })?
    {
        if bytes.len().saturating_add(chunk.len()) > MAX_RESPONSE_BYTES {
            return Err(RoomError::BadJson { stage });
        }
        bytes.extend_from_slice(&chunk);
    }
    let body = parse_webcast_body(&bytes, stage)?;
    if let Some(error) = rejection_error(&body, stage) {
        return Err(error);
    }
    Ok(body)
}

/// Classifies a non-zero webcast `status_code` into the specific reason the user needs to
/// see. Returns None for an accepted body.
///
/// Field shapes come from live probes: `{"status_code":20003,"status_msg":"User doesn't
/// login","data":{}}` for a session webcast no longer accepts, and `status_msg "Url does not
/// match"` with code 10013 for the rejected room/finish call.
fn rejection_error(body: &Value, stage: &'static str) -> Option<RoomError> {
    let code = body.get("status_code").and_then(Value::as_i64)?;
    if code == 0 {
        return None;
    }
    if has_challenge(body) {
        return Some(RoomError::Challenge { stage });
    }
    let hint = rejection_hint(body);
    if code == CODE_NOT_LOGGED_IN || hint.to_ascii_lowercase().contains("login") {
        return Some(RoomError::SessionInvalid { code, stage });
    }
    Some(RoomError::Api { code, stage, hint })
}

/// Reads a boolean-ish flag at a JSON path. Webcast mixes `true`, `1` and `"1"` for
/// the same switch, so all three count.
pub(crate) fn flag_at(body: &Value, path: &[&str]) -> Option<bool> {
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

/// True when a JSON path holds a non-empty object (webcast uses `{}` for "no data").
fn object_present(body: &Value, path: &[&str]) -> bool {
    let mut node = match body.get(path[0]) {
        Some(node) => node,
        None => return false,
    };
    for key in &path[1..] {
        node = match node.get(*key) {
            Some(inner) => inner,
            None => return false,
        };
    }
    node.as_object().is_some_and(|map| !map.is_empty())
}

/// Pure parser for a create_info body, split from the HTTP call so unit tests do not need
/// the proprietary SDK.
///
/// Live probes on a real account show that create_info carries neither `data.user` nor a
/// `can_go_live` switch: the payload is the "prepare to go live" bundle (`ban_status`,
/// `block_status`, `webcast_ls_access_status`, `live_scenario`, `push_stream_info`, ...).
/// Eligibility is therefore derived from the gating fields, and an explicit capability
/// flag still wins when a build does send one.
fn parse_capabilities(
    body: &Value,
    multi_scene: Option<bool>,
) -> Result<AccountCapabilities, RoomError> {
    let raw_status = body
        .get("status_code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    if raw_status != 0 {
        return Err(RoomError::Api {
            code: raw_status,
            stage: STAGE_CREATE_INFO,
            hint: rejection_hint(body),
        });
    }

    let explicit = any_flag(
        body,
        &[
            &["data", "capabilities", "can_go_live"],
            &["data", "capabilities", "go_living"],
            &["data", "can_go_live"],
            &["data", "user", "biz", "living_allowed"],
            &["data", "user", "biz", "can_live"],
        ],
    );
    let banned = any_flag(
        body,
        &[
            &["data", "ban_status", "is_ban"],
            &["data", "advanced_live_ban_status", "is_ban"],
        ],
    )
    .unwrap_or(false);
    let block_status = flag_at(body, &["data", "block_status"]);
    let locale_restricted = flag_at(body, &["data", "golive_locale_restricted"]).unwrap_or(false);
    let has_payload = object_present(body, &["data"]);
    // The same signals the web Go LIVE page reads: LIVE access granted for this account, or
    // at least one RTMP push profile to publish with.
    let granted = any_flag(
        body,
        &[
            &["data", "webcast_ls_access_status", "user_access_status"],
            &["data", "live_scenario", "enable_live_studio"],
            &["data", "live_scenario", "enable_live_voice"],
        ],
    )
    .unwrap_or(false);
    let push_profiles = body
        .get("data")
        .and_then(|data| data.get("push_stream_info"))
        .and_then(Value::as_object);

    let mut blocked_reason: Option<&'static str> = None;
    let can_go_live = if banned {
        blocked_reason = Some("banned");
        false
    } else if block_status == Some(true) {
        blocked_reason = Some("geo_blocked");
        false
    } else if locale_restricted {
        blocked_reason = Some("locale_restricted");
        false
    } else if !has_payload {
        // status_code 0 with an empty payload is what a rejected session returns.
        blocked_reason = Some("empty_payload");
        false
    } else if let Some(value) = explicit {
        if !value {
            blocked_reason = Some("api_flag_off");
        }
        value
    } else {
        let allowed = granted || push_profiles.is_some_and(|profiles| !profiles.is_empty());
        if !allowed {
            blocked_reason = Some("no_live_access");
        }
        allowed
    };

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
    .unwrap_or_else(|| {
        // No explicit switch in the probed payload. One push_stream_info entry per profile
        // family was observed ('1' and '4'); two of them is the signal the web client uses
        // to offer the dual (landscape + portrait) layout.
        push_profiles.is_some_and(|profiles| profiles.len() >= 2)
    });

    Ok(AccountCapabilities {
        can_go_live,
        allow_multi_stream,
        raw_status,
        blocked_reason,
        allow_multi_stream_scene: multi_scene,
    })
}

fn is_push_url_text(text: &str) -> bool {
    text.starts_with("rtmp://") || text.starts_with("rtmps://")
}

/// Split an rtmp push URL into (base-with-trailing-slash, stream-key). The key is the
/// final path segment, and it KEEPS the query/fragment: TikTok signs the push URL with
/// parameters on `rtmp_push_url`, and an ffmpeg target without them gets rejected by the
/// ingest server (the relay child dies seconds after spawning). The search for the final
/// slash runs only over the path portion so slashes inside the query cannot corrupt the
/// split. Only canonical `rtmp://` / `rtmps://` URLs with a non-empty host, at least one
/// app segment and a non-empty key segment are accepted; whitespace and control bytes
/// are rejected outright.
fn split_push_url(raw: &str) -> Option<(String, String)> {
    if raw.chars().any(|ch| ch.is_control() || ch.is_whitespace()) {
        return None;
    }
    let scheme_len = if raw.starts_with("rtmp://") {
        7
    } else if raw.starts_with("rtmps://") {
        8
    } else {
        return None;
    };
    let path_end = raw.find(['?', '#']).unwrap_or(raw.len());
    let path_portion = &raw[..path_end];
    let authority_end = path_portion[scheme_len..].find('/')? + scheme_len;
    let host = &raw[scheme_len..authority_end];
    if host.is_empty() {
        return None;
    }
    let idx = path_portion.rfind('/')?;
    if idx < authority_end {
        return None;
    }
    let base_path = &raw[authority_end..idx];
    if !base_path.split('/').any(|segment| !segment.is_empty()) {
        return None;
    }
    if idx + 1 >= path_end {
        return None;
    }
    let base = &raw[..idx];
    let key = &raw[idx + 1..];
    Some((format!("{base}/"), key.to_string()))
}

/// Pull every push-URL string out of a `multi_stream_url` value. Observed shapes: the real
/// webcast form (an object that carries `rtmp_push_url` itself, mirroring `stream_url`), an
/// array of strings, an array of objects (`{rtmp_push_url}` / `{push_url}` / `{url}`,
/// sometimes nested one level under `default_resolution`), or an object keyed `landscape` /
/// `portrait`. Order is preserved; landscape-before-portrait.
fn collect_multi_urls(node: &Value) -> Vec<String> {
    fn own_push_url(value: &Value) -> Option<String> {
        ["rtmp_push_url", "push_url", "url"].iter().find_map(|key| {
            value
                .get(*key)
                .and_then(Value::as_str)
                .filter(|text| is_push_url_text(text))
                .map(str::to_string)
        })
    }

    fn from_value(value: &Value) -> Option<String> {
        match value {
            Value::String(text) if is_push_url_text(text) => Some(text.clone()),
            Value::Object(_) => own_push_url(value).or_else(|| {
                value
                    .get("default_resolution")
                    .and_then(|nested| nested.get("rtmp_push_url"))
                    .and_then(Value::as_str)
                    .filter(|text| is_push_url_text(text))
                    .map(str::to_string)
            }),
            _ => None,
        }
    }

    let mut out = Vec::new();
    // Real shape: the sibling landscape stream is its own stream object, same keys as
    // stream_url.
    if let Some(url) = own_push_url(node) {
        out.push(url);
        return out;
    }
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

/// Read the room id of a room/create body as a string.
///
/// The probed payload IS the room object: the id arrives as `data.id_str` (with the numeric
/// `data.id` next to it), not as a nested `data.room`. The nested form is still accepted for
/// older builds.
fn extract_room_id(data: &Value) -> Option<String> {
    for key in ["id_str", "id", "room_id", "roomId"] {
        if let Some(value) = data.get(key) {
            if let Some(text) = value.as_str().filter(|text| !text.is_empty()) {
                return Some(text.to_string());
            }
            if let Some(number) = value.as_i64() {
                return Some(number.to_string());
            }
        }
    }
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
    None
}

/// Read the webcast stream id of a room/create body, if present. Live payloads carry it
/// as `data.stream_id_str` (string) or `data.stream_id` (number), sometimes only inside
/// `data.stream`. The finish ladder sends it when known because some sessions reject
/// room/finish without the stream pairing.
fn extract_stream_id(data: &Value) -> Option<String> {
    for key in ["stream_id_str", "stream_id"] {
        if let Some(value) = data.get(key) {
            if let Some(text) = value.as_str().filter(|text| !text.is_empty()) {
                return Some(text.to_string());
            }
            if let Some(number) = value.as_i64() {
                return Some(number.to_string());
            }
        }
    }
    let stream = data.get("stream").filter(|stream| stream.is_object());
    for key in ["id_str", "id"] {
        if let Some(value) = stream.and_then(|stream| stream.get(key)) {
            if let Some(text) = value.as_str().filter(|text| !text.is_empty()) {
                return Some(text.to_string());
            }
            if let Some(number) = value.as_i64() {
                return Some(number.to_string());
            }
        }
    }
    None
}

/// Pure parser for a room/create body: the 2-value standard set or the 4-value dual
/// set. In a standard (single-layout) body `data.stream_url.rtmp_push_url` is the
/// landscape pair. In a dual body TikTok makes the main `stream_url.rtmp_push_url` the
/// portrait (vertical) canvas and puts the landscape (horizontal) pair in the sibling
/// `multi_stream_url` object (older builds nest it inside `stream_url`).
fn parse_stream_credentials(body: &Value) -> Result<StreamCredentials, RoomError> {
    let status_code = body
        .get("status_code")
        .and_then(Value::as_i64)
        .unwrap_or(-1);
    if status_code != 0 {
        return Err(RoomError::Api {
            code: status_code,
            stage: STAGE_CREATE,
            hint: rejection_hint(body),
        });
    }
    let data = body
        .get("data")
        .filter(|data| data.is_object())
        .ok_or(RoomError::MissingField { field: "data" })?;

    let room_id = extract_room_id(data).ok_or(RoomError::MissingField {
        field: "data.id_str",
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
    let mut multi = collect_multi_urls(data.get("multi_stream_url").unwrap_or(&Value::Null));
    for url in collect_multi_urls(stream_url.get("multi_stream_url").unwrap_or(&Value::Null)) {
        if !multi.contains(&url) {
            multi.push(url);
        }
    }

    let (landscape_raw, portrait_raw) = match primary {
        Some(primary) => match multi.iter().find(|url| **url != primary).cloned() {
            // Dual: main stream_url is the portrait canvas; the first distinct multi
            // entry is the landscape canvas.
            Some(distinct) => (distinct, Some(primary)),
            // Standard single layout: the main stream_url is the landscape pair.
            None => (primary, None),
        },
        None => {
            let Some(landscape) = multi.first().cloned() else {
                return Err(RoomError::MissingField {
                    field: "stream_url.rtmp_push_url",
                });
            };
            let portrait = multi.iter().find(|url| **url != landscape).cloned();
            (landscape, portrait)
        }
    };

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
        stream_id: extract_stream_id(data),
        landscape_rtmp_url: landscape_url,
        landscape_stream_key: landscape_key,
        portrait_rtmp_url: portrait.0,
        portrait_stream_key: portrait.1,
    })
}

/// GET create_info and parse the account's go-live capabilities. A valid `region` is
/// remembered for the session (sent as `priority_region` on subsequent webcast calls, the
/// same parameter the web studio client carries). Then the dual-layout switch is probed
/// best-effort on `game/basic/create_info?scene=1`, the endpoint the web client syncs its
/// Dual Layout checkbox from on refresh. A failed probe never hides eligibility:
/// `allow_multi_stream_scene` simply stays `None` and room/create alone decides whether
/// the portrait pair actually arrives.
pub async fn check_eligibility(
    client: &reqwest::Client,
    user_agent: &str,
    region: Option<&str>,
) -> Result<AccountCapabilities, RoomError> {
    set_priority_region(region);
    let url = build_url("/webcast/room/create_info/", &[]);
    let body = webcast_json(
        client,
        reqwest::Method::GET,
        &url,
        user_agent,
        STAGE_CREATE_INFO,
    )
    .await?;
    let multi_scene = probe_allow_multi_stream(client, user_agent).await;
    parse_capabilities(&body, multi_scene)
}

/// Stage label for the secondary scene=1 probe (kept out of the create_info error space).
const STAGE_SCENE_PROBE: &str = "create_info_scene";

/// Pure extraction of `data.allow_multi_stream` from a scene=1 body. Anything other than
/// a zero status with a boolean/1/0/"true"/"false" flag yields None (the caller keeps the
/// create-time behavior instead of guessing).
fn parse_scene_flags(body: &Value) -> Option<bool> {
    if body.get("status_code").and_then(Value::as_i64) != Some(0) {
        return None;
    }
    flag_at(body, &["data", "allow_multi_stream"])
}

async fn probe_allow_multi_stream(
    client: &reqwest::Client,
    user_agent: &str,
) -> Option<bool> {
    let url = build_url(
        "/webcast/game/basic/create_info/",
        &[("scene", "1".to_string())],
    );
    match webcast_request(
        client,
        reqwest::Method::GET,
        &url,
        user_agent,
        STAGE_SCENE_PROBE,
        None,
        Some(std::time::Duration::from_secs(6)),
    )
    .await
    {
        Ok(body) => parse_scene_flags(&body),
        Err(_) => None,
    }
}

/// Longest title forwarded to webcast. TikTok caps broadcast titles around 80 chars;
/// truncating client-side keeps `room/create` from rejecting the whole request.
const MAX_TITLE_CHARS: usize = 80;

/// Validates and cleans a user-supplied stream title: trims whitespace and control
/// characters, collapses internal runs of spaces, and truncates to [MAX_TITLE_CHARS].
/// Returns None when nothing meaningful remains (the caller must not create a room
/// with an empty title). Output is safe to log: it is user text, never credentials.
pub fn sanitize_title(input: &str) -> Option<String> {
    let mut cleaned = String::new();
    let mut last_was_space = false;
    for ch in input.chars().filter(|ch| !ch.is_control()) {
        if ch.is_whitespace() {
            if !cleaned.is_empty() && !last_was_space {
                cleaned.push(' ');
                last_was_space = true;
            }
        } else {
            cleaned.push(ch);
            last_was_space = false;
        }
    }
    let trimmed = cleaned.trim();
    if trimmed.is_empty() {
        return None;
    }
    Some(trimmed.chars().take(MAX_TITLE_CHARS).collect())
}

/// POST room/ping: the keepalive webcast expects while a stream is live. Best-effort
/// by design: transient network/HTTP/API failures return `Ok(false)` and the caller
/// keeps the cadence, while `SessionInvalid`/`Challenge` propagate so the heartbeat
/// stops instead of hammering a dead or challenged session.
pub(crate) async fn ping_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
) -> Result<bool, RoomError> {
    let url = build_url("/webcast/room/ping/", &[("room_id", room_id.to_string())]);
    match webcast_json(client, reqwest::Method::POST, &url, user_agent, STAGE_PING).await {
        Ok(_body) => Ok(true),
        // Fatal for the session: the caller must tear the heartbeat down.
        Err(err @ RoomError::SessionInvalid { .. }) | Err(err @ RoomError::Challenge { .. }) => {
            Err(err)
        }
        // Everything else (network, HTTP status, non-zero status_code, parse) only
        // means this one ping did not land; the next one may.
        Err(_) => Ok(false),
    }
}

/// Query and form halves of an anchor ping, split out so the shape stays testable.
/// Both ids travel in the query (the signature covers exactly that URL, the same
/// pairing `room/create` established) and are repeated in the form body, which is where
/// the Live Studio flow posts them. `status` is body-only: it must never diverge from
/// the lifecycle constant the caller picked.
fn anchor_params<'a>(room_id: &'a str, stream_id: &'a str, status: i64) -> (Vec<(&'a str, String)>, Vec<(&'a str, String)>) {
    let query = vec![("room_id", room_id.to_string()), ("stream_id", stream_id.to_string())];
    let form = vec![
        ("status", status.to_string()),
        ("room_id", room_id.to_string()),
        ("stream_id", stream_id.to_string()),
    ];
    (query, form)
}

/// POST `room/ping/anchor/`: the creator-lifecycle signal (see ANCHOR_STATUS_*). A
/// non-zero status_code is a rejection and propagates typed (Api / SessionInvalid /
/// Challenge), so pause/resume callers can tell "TikTok refuses this transition" apart
/// from "the session died". Never logs URLs, tokens or cookies.
pub(crate) async fn anchor_room_status(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    stream_id: &str,
    status: i64,
) -> Result<(), RoomError> {
    let (query_extra, form_body) = anchor_params(room_id, stream_id, status);
    let url = build_url("/webcast/room/ping/anchor/", &query_extra);
    webcast_request(
        client,
        reqwest::Method::POST,
        &url,
        user_agent,
        STAGE_ANCHOR,
        Some(form_body.as_slice()),
        Some(FINISH_ATTEMPT_TIMEOUT),
    )
    .await
    .map(|_| ())
}

/// Pause the live room on TikTok's side (anchor status 3). The room stays open and can
/// be resumed; accounts or sessions that do not allow the transition get a typed Api
/// rejection and the caller must not treat the session as paused.
pub async fn pause_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    stream_id: &str,
) -> Result<(), RoomError> {
    anchor_room_status(client, user_agent, room_id, stream_id, ANCHOR_STATUS_PAUSE).await
}

/// Resume a paused room (anchor status 2), returning it to the living state.
pub async fn resume_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    stream_id: &str,
) -> Result<(), RoomError> {
    anchor_room_status(client, user_agent, room_id, stream_id, ANCHOR_STATUS_LIVING).await
}

/// Paused-session heartbeat: the same anchor ping (status 3) Live Studio keeps sending
/// while a room is paused, best-effort with the exact failure policy of
/// [ping_live_room]: transient misses return false, a dead session or a challenge
/// returns Err so the loop stops.
pub(crate) async fn ping_paused_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    stream_id: &str,
) -> Result<bool, RoomError> {
    match anchor_room_status(client, user_agent, room_id, stream_id, ANCHOR_STATUS_PAUSE).await {
        Ok(()) => Ok(true),
        Err(err @ RoomError::SessionInvalid { .. }) | Err(err @ RoomError::Challenge { .. }) => {
            Err(err)
        }
        Err(_) => Ok(false),
    }
}

/// Pull the lifecycle `status` out of a room/info body: `data.room.status` first (the
/// standard shape), then `data.status` (the create-style flat shape). Absent or
/// non-numeric payloads read as unknown (None), never as an error.
fn parse_room_status(body: &Value) -> Option<i64> {
    let data = body.get("data")?;
    data.get("room")
        .and_then(|room| room.get("status"))
        .and_then(Value::as_i64)
        .or_else(|| data.get("status").and_then(Value::as_i64))
}

/// GET `room/info?room_id=...`: the authoritative server-side state of a room, used to
/// verify an end actually landed. Status_code rejections propagate as typed errors (the
/// caller reads them as "unverified", not "still open"); a status-0 body is parsed by
/// [parse_room_status]. Read-only, sanitized by construction.
pub async fn fetch_room_status(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
) -> Result<Option<i64>, RoomError> {
    let url = build_url("/webcast/room/info/", &[("room_id", room_id.to_string())]);
    let body = webcast_json(client, reqwest::Method::GET, &url, user_agent, STAGE_ROOM_INFO).await?;
    Ok(parse_room_status(&body))
}

/// Topic ids arrive as strings from the UI catalog; only digit runs survive (max 12 chars,
/// never leading zeros beyond the id itself). Anything else is dropped rather than sent.
fn sanitize_topic(topic: &Option<String>) -> Option<String> {
    let trimmed = topic.as_deref()?.trim();
    if trimmed.is_empty()
        || trimmed.len() > 12
        || !trimmed.chars().all(|c| c.is_ascii_digit())
        || trimmed.starts_with('0')
    {
        return None;
    }
    Some(trimmed.to_string())
}

/// Room-create fields shared by both wire shapes: the user's title/ids plus the flags the
/// web Go LIVE page posts (topic `hashtag_id` for discoverability, `live_studio`/
/// `game_bitrate_type`/`screenshot_cover_status` for the studio pipeline, explicit
/// `multi_stream_scene` for the dual layout). Pure and secret-free by construction: nothing
/// here touches URLs, cookies or keys.
fn create_fields(config: &RoomConfig, title: String) -> Vec<(&'static str, String)> {
    let mut fields: Vec<(&'static str, String)> = vec![("title", title)];
    if let Some(category_id) = config.category_id.filter(|id| *id > 0) {
        fields.push(("category_id", category_id.to_string()));
    }
    if let Some(game_tag_id) = config.game_tag_id.filter(|id| *id > 0) {
        fields.push(("game_tag_id", game_tag_id.to_string()));
    }
    if let Some(hashtag_id) = sanitize_topic(&config.topic_id) {
        fields.push(("hashtag_id", hashtag_id));
    }
    fields.push((
        "multi_stream_scene",
        if config.dual_layout { "1" } else { "0" }.to_string(),
    ));
    fields.push(("live_studio", "1".to_string()));
    fields.push(("game_bitrate_type", "high".to_string()));
    fields.push(("screenshot_cover_status", "1".to_string()));
    fields.push((
        "gen_replay",
        if config.gen_replay { "true" } else { "false" }.to_string(),
    ));
    fields.push((
        "age_restricted",
        if config.age_restricted { "1" } else { "0" }.to_string(),
    ));
    fields.push(("close_room_when_close_stream", "true".to_string()));
    if config.dual_layout {
        fields.push(("multi_stream_source", "1".to_string()));
    }
    fields.push(("is_group_live_session", "false".to_string()));
    fields.push(("rtc_net_enabled", "false".to_string()));
    fields
}

/// Whether a failed studio-shape attempt may be followed by the legacy query shape.
/// Only a webcast rejection of the request itself (non-zero status_code, which means the
/// room was never created) is safe to retry: a network, HTTP-status, challenge or parse
/// failure could have created the room already, and a second POST would orphan a twin.
fn should_retry_legacy(err: &RoomError) -> bool {
    matches!(err, RoomError::Api { .. })
}

/// POST room/create. `multi_stream_scene` is sent explicitly (1 when the UI requested the
/// dual layout). The account is never pre-rejected here: whether the portrait pair exists is
/// decided by the response alone (`data.multi_stream_url`), which is the authoritative
/// signal. Two wire shapes are tried: the current web-studio one (signed query with common
/// params only, create fields in the form body — the shape whose topic/dual flags actually
/// reach the room) and, only after a clean API rejection, the legacy all-in-query shape kept
/// for older edges.
pub async fn create_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    config: &RoomConfig,
) -> Result<StreamCredentials, RoomError> {
    // Validate before touching the network: an empty title is the user's error, not an
    // API failure, and non-positive ids are dropped rather than sent to webcast.
    let title = sanitize_title(&config.title).ok_or(RoomError::InvalidTitle)?;
    let fields = create_fields(config, title);

    let studio_url = build_url("/webcast/room/create/", &[]);
    let studio_attempt = webcast_request(
        client,
        reqwest::Method::POST,
        &studio_url,
        user_agent,
        STAGE_CREATE,
        Some(&fields),
        None,
    )
    .await;

    let body = match studio_attempt {
        Ok(body) => body,
        Err(err) if should_retry_legacy(&err) => {
            let url = build_url("/webcast/room/create/", &fields);
            webcast_json(
                client,
                reqwest::Method::POST,
                &url,
                user_agent,
                STAGE_CREATE,
            )
            .await?
        }
        Err(err) => return Err(err),
    };

    let credentials = parse_stream_credentials(&body)?;
    // A dual request TikTok answers without the portrait pair degrades to landscape-only:
    // the room already exists, so failing here would leave it orphaned on TikTok. The
    // start response reports `isDual: false` and the panel tells the user what happened.
    Ok(credentials)
}

/// One shape the live-update ladder tries. TikTok has no documented public endpoint for
/// editing an active room; the webcast family exposes these route names, so each is
/// tried with the ids in the query and in a form body. The first status_code 0 wins.
struct UpdateAttempt {
    label: &'static str,
    path: &'static str,
    in_query: bool,
}

/// Per-attempt ceiling for the update ladder, same reasoning as the finish ladder.
const UPDATE_ATTEMPT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

fn update_attempts() -> Vec<UpdateAttempt> {
    vec![
        UpdateAttempt {
            label: "update-query",
            path: "/webcast/room/update/",
            in_query: true,
        },
        UpdateAttempt {
            label: "update-form",
            path: "/webcast/room/update/",
            in_query: false,
        },
        UpdateAttempt {
            label: "update-info-query",
            path: "/webcast/room/update_info/",
            in_query: true,
        },
        UpdateAttempt {
            label: "update-info-form",
            path: "/webcast/room/update_info/",
            in_query: false,
        },
    ]
}

/// Join the per-variant status codes into the sanitized hint of the final error:
/// `update-query=10013 ...`. Codes only, never URLs, never bodies.
fn update_attempts_hint(attempted: &[(&'static str, i64)]) -> String {
    let text = attempted
        .iter()
        .map(|(label, code)| format!("{label}={code}"))
        .collect::<Vec<_>>()
        .join(" ");
    sanitize_hint(&text)
}

/// Update the title and category of an active room in place. Never stops the stream or
/// touches the local relays: the caller keeps its session on any error. Returns the
/// sanitized title that was sent.
pub async fn update_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    update: &RoomUpdate,
) -> Result<String, RoomError> {
    let title = sanitize_title(&update.title).ok_or(RoomError::InvalidTitle)?;
    let mut fields: Vec<(&str, String)> =
        vec![("room_id", room_id.to_string()), ("title", title.clone())];
    if let Some(category_id) = update.category_id.filter(|id| *id > 0) {
        fields.push(("category_id", category_id.to_string()));
    }
    if let Some(game_tag_id) = update.game_tag_id.filter(|id| *id > 0) {
        fields.push(("game_tag_id", game_tag_id.to_string()));
    }
    let mut attempted: Vec<(&'static str, i64)> = Vec::new();
    let mut first_code: Option<i64> = None;
    let mut first_typed: Option<RoomError> = None;
    for attempt in update_attempts() {
        let (query_extra, form_body): (Vec<(&str, String)>, Vec<(&str, String)>) =
            if attempt.in_query {
                (fields.clone(), Vec::new())
            } else {
                (Vec::new(), fields.clone())
            };
        let url = build_url(attempt.path, &query_extra);
        match webcast_request(
            client,
            reqwest::Method::POST,
            &url,
            user_agent,
            STAGE_UPDATE,
            if form_body.is_empty() {
                None
            } else {
                Some(form_body.as_slice())
            },
            Some(UPDATE_ATTEMPT_TIMEOUT),
        )
        .await
        {
            Ok(_) => return Ok(title),
            Err(error) => match error {
                RoomError::SessionInvalid { .. } | RoomError::Challenge { .. } => {
                    return Err(error)
                }
                RoomError::Api { code, .. } => {
                    attempted.push((attempt.label, code));
                    if first_code.is_none() {
                        first_code = Some(code);
                    }
                }
                RoomError::Http { status, .. } => {
                    let value = i64::from(status);
                    attempted.push((attempt.label, value));
                    if first_code.is_none() {
                        first_code = Some(value);
                    }
                }
                other => {
                    if first_typed.is_none() {
                        first_typed = Some(other);
                    }
                }
            },
        }
    }
    if attempted.is_empty() {
        return Err(first_typed.unwrap_or(RoomError::Network {
            stage: STAGE_UPDATE,
        }));
    }
    Err(RoomError::Api {
        code: first_code.unwrap_or(-1),
        stage: STAGE_UPDATE,
        hint: update_attempts_hint(&attempted),
    })
}

/// One shape the finish ladder tries against webcast. Every field is static except the
/// room/stream ids; labels exist for the sanitized diagnostics hint.
struct FinishAttempt {
    label: &'static str,
    base: &'static str,
    path: &'static str,
    method: reqwest::Method,
    /// true = send room_id (and stream_id when known) as query parameters;
    /// false = send them as a form-encoded body with a common-params-only query.
    in_query: bool,
    /// Include the `stream_id` parameter alongside `room_id`.
    with_stream_id: bool,
    /// Skip this shape entirely when the session has no stream id (the anchor ping has
    /// nothing to address without one).
    requires_stream_id: bool,
    /// Some(status): POST this anchor `status` in the form body (the studio end signal).
    anchor_status: Option<i64>,
    /// Include the `enter_from=webcast_ls` parameter.
    with_enter_from: bool,
}

/// Per-attempt ceiling: webcast answers the rejected shapes in well under a second, so
/// a slow response means the variant is dead and the ladder should move on.
const FINISH_ATTEMPT_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(8);

/// The controlled fallback ladder, in order. Measured baseline: POST with `room_id` in
/// the query answers `status_code 10013` "Url does not match" on this account family
/// (that is the webcast route/URL validator, not the session: `create_info` and
/// `room/create` succeed with the same cookies and parameters, and an expired session
/// answers 20003 instead). The remaining shapes cover the untested possibilities the
/// validator is known to reject: parameters read from the form body instead of the
/// query, the `stream_id` pairing, the alternative `room/close` route name, GET, and the
/// `www.tiktok.com` host variant that the browser creator page proxies through.
fn finish_attempts() -> Vec<FinishAttempt> {
    const WEB: &[(&str, &str)] = &[
        ("post-query", "/webcast/room/finish/"),
        ("post-form", "/webcast/room/finish/"),
        ("post-query-stream", "/webcast/room/finish/"),
        ("post-close", "/webcast/room/close/"),
        ("get-query", "/webcast/room/finish/"),
        ("post-host-variant", "/webcast/room/finish/"),
        ("post-anchor-finish", "/webcast/room/ping/anchor/"),
    ];
    WEB.iter()
        .map(|(label, path)| {
            let anchor = *label == "post-anchor-finish";
            FinishAttempt {
                label,
                base: match *label {
                    "post-host-variant" => "https://www.tiktok.com",
                    _ => WEBCAST_BASE,
                },
                path,
                method: if *label == "get-query" {
                    reqwest::Method::GET
                } else {
                    reqwest::Method::POST
                },
                // The anchor ping reads its ids from the form body (Live Studio's shape).
                in_query: *label != "post-form" && !anchor,
                with_stream_id: *label == "post-query-stream" || anchor,
                requires_stream_id: anchor,
                anchor_status: if anchor { Some(ANCHOR_STATUS_FINISH) } else { None },
                with_enter_from: *label == "post-query-stream",
            }
        })
        .collect()
}

/// Join the per-variant status codes into the sanitized hint of the final error:
/// `query=10013 form=10013 ...`. Codes only, never URLs, never bodies.
fn finish_attempts_hint(attempted: &[(&'static str, i64)]) -> String {
    let text = attempted
        .iter()
        .map(|(label, code)| format!("{label}={code}"))
        .collect::<Vec<_>>()
        .join(" ");
    sanitize_hint(&text)
}

/// End the live room. Success is any ladder variant answering status_code 0. A session
/// rejection (expired cookies) or a verification challenge stops the ladder immediately:
/// retrying other shapes cannot fix those. When every variant fails the error keeps the
/// first webcast code and a code-per-variant hint, so the stop report says what TikTok
/// answered without exposing any request URL.
pub async fn finish_live_room(
    client: &reqwest::Client,
    user_agent: &str,
    room_id: &str,
    stream_id: Option<&str>,
) -> Result<(), RoomError> {
    let mut attempted: Vec<(&'static str, i64)> = Vec::new();
    let mut first_code: Option<i64> = None;
    let mut first_typed: Option<RoomError> = None;
    for attempt in finish_attempts() {
        // The anchor finish (and any shape that declares it) cannot address a room
        // without the stream id webcast paired at create time; skip rather than send
        // an unpaired call the validator would reject anyway.
        if attempt.requires_stream_id && stream_id.is_none() {
            continue;
        }
        let mut ids: Vec<(&str, String)> = vec![("room_id", room_id.to_string())];
        if attempt.with_stream_id {
            if let Some(value) = stream_id {
                ids.push(("stream_id", value.to_string()));
            }
        }
        if attempt.with_enter_from {
            ids.push(("enter_from", "webcast_ls".to_string()));
        }
        // The anchor ping mirrors Live Studio exactly: the ids ride both the signed
        // query and the form body, which additionally carries the lifecycle status.
        let form_body: Vec<(&str, String)> = match attempt.anchor_status {
            Some(status) => {
                let mut body = ids.clone();
                body.push(("status", status.to_string()));
                body
            }
            None => {
                if attempt.in_query {
                    Vec::new()
                } else {
                    ids.clone()
                }
            }
        };
        let query_extra: Vec<(&str, String)> = if attempt.anchor_status.is_some() || attempt.in_query {
            ids
        } else {
            Vec::new()
        };
        let url = build_url_on(attempt.base, attempt.path, &query_extra);
        match webcast_request(
            client,
            attempt.method.clone(),
            &url,
            user_agent,
            STAGE_FINISH,
            if form_body.is_empty() {
                None
            } else {
                Some(form_body.as_slice())
            },
            Some(FINISH_ATTEMPT_TIMEOUT),
        )
        .await
        {
            Ok(_) => return Ok(()),
            Err(error) => match error {
                // A dead session or a challenge will not change between shapes: report
                // it directly; the real cause the user needs is already typed.
                RoomError::SessionInvalid { .. } | RoomError::Challenge { .. } => {
                    return Err(error)
                }
                RoomError::Api { code, .. } => {
                    attempted.push((attempt.label, code));
                    if first_code.is_none() {
                        first_code = Some(code);
                    }
                }
                RoomError::Http { status, .. } => {
                    let value = i64::from(status);
                    attempted.push((attempt.label, value));
                    if first_code.is_none() {
                        first_code = Some(value);
                    }
                }
                // A network failure or a non-JSON body is endpoint-independent; keep the
                // first one as the fallback report and still try the remaining shapes.
                other => {
                    if first_typed.is_none() {
                        first_typed = Some(other);
                    }
                }
            },
        }
    }
    if attempted.is_empty() {
        // Nothing ever produced a webcast code (all attempts failed at the network
        // layer): surface the first typed failure instead of inventing an Api error.
        return Err(first_typed.unwrap_or(RoomError::Network {
            stage: STAGE_FINISH,
        }));
    }
    Err(RoomError::Api {
        code: first_code.unwrap_or(-1),
        stage: STAGE_FINISH,
        hint: finish_attempts_hint(&attempted),
    })
}

/// Scheme-less host+path label of the finish endpoint. Used in the stop report so the
/// user sees the exact endpoint TikTok rejected. It deliberately carries no scheme:
/// [sanitize_hint] strips anything containing "http", and the serialized-hint tests
/// assert no URL ever reaches the UI.
pub(crate) const FINISH_ENDPOINT_LABEL: &str = "webcast.tiktok.com/webcast/room/finish/";

/// Build the room/finish URL for the WebView2 fallback: the same base, common params
/// (aid 1988 / app_name webcast_mate) and query shape as `create`, so the webcast URL
/// validator sees the pairing that created the room. Returns None unless `room_id` (and
/// `stream_id` when present) are pure ASCII digits: this URL is embedded into a script
/// evaluated in the page, so nothing else may ever reach it.
pub(crate) fn finish_url_for_webview(room_id: &str, stream_id: Option<&str>) -> Option<String> {
    let numeric = |value: &str| !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit());
    if !numeric(room_id) {
        return None;
    }
    let mut extra: Vec<(&str, String)> = vec![("room_id", room_id.to_string())];
    if let Some(value) = stream_id {
        if numeric(value) {
            extra.push(("stream_id", value.to_string()));
        }
    }
    extra.push(("enter_from", "webcast_ls".to_string()));
    Some(build_url("/webcast/room/finish/", &extra))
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

    fn config(title: &str, dual: bool) -> RoomConfig {
        RoomConfig {
            title: title.to_string(),
            category_id: None,
            game_tag_id: None,
            topic_id: None,
            region: None,
            dual_layout: dual,
            gen_replay: false,
            age_restricted: false,
        }
    }

    #[test]
    fn create_fields_carries_topic_dual_and_studio_defaults() {
        let mut base = config("Hola", true);
        base.category_id = Some(103);
        base.game_tag_id = Some(1234);
        base.topic_id = Some("5".to_string());
        let fields = create_fields(&base, "Hola".to_string());
        let get = |name: &str| {
            fields
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.clone())
        };
        assert_eq!(get("title").as_deref(), Some("Hola"));
        assert_eq!(get("hashtag_id").as_deref(), Some("5"));
        assert_eq!(get("multi_stream_scene").as_deref(), Some("1"));
        assert_eq!(get("multi_stream_source").as_deref(), Some("1"));
        assert_eq!(get("live_studio").as_deref(), Some("1"));
        assert_eq!(get("game_bitrate_type").as_deref(), Some("high"));
        assert_eq!(get("category_id").as_deref(), Some("103"));
        assert_eq!(get("game_tag_id").as_deref(), Some("1234"));
        assert_eq!(get("gen_replay").as_deref(), Some("false"));
        assert_eq!(get("age_restricted").as_deref(), Some("0"));
        // Nothing secret-shaped can appear here: the builder takes no URLs or cookies.
        assert!(fields.iter().all(|(_, value)| !value.contains("rtmp")));
    }

    #[test]
    fn create_fields_sends_age_and_replay_when_enabled() {
        let mut selected = config("Hola", false);
        selected.gen_replay = true;
        selected.age_restricted = true;
        let fields = create_fields(&selected, "Hola".to_string());
        let get = |name: &str| {
            fields
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.clone())
        };
        assert_eq!(get("gen_replay").as_deref(), Some("true"));
        assert_eq!(get("age_restricted").as_deref(), Some("1"));
    }

    #[test]
    fn create_fields_binds_selected_hashtag_and_game_tag() {
        let mut selected = config("Directo", false);
        selected.topic_id = Some("42".to_string());
        selected.game_tag_id = Some(5655);
        let fields = create_fields(&selected, "Directo".to_string());
        let get = |name: &str| {
            fields
                .iter()
                .find(|(key, _)| *key == name)
                .map(|(_, value)| value.as_str())
        };
        assert_eq!(get("hashtag_id"), Some("42"));
        assert_eq!(get("game_tag_id"), Some("5655"));
        assert_eq!(get("category_id"), None);
    }

    #[test]
    fn create_fields_drops_invalid_ids_and_single_layout_extras() {
        let mut base = config("x", false);
        base.category_id = Some(0);
        base.game_tag_id = Some(-2);
        base.topic_id = Some("rose".to_string());
        let fields = create_fields(&base, "x".to_string());
        let names: Vec<&str> = fields.iter().map(|(key, _)| *key).collect();
        assert!(!names.contains(&"category_id"));
        assert!(!names.contains(&"game_tag_id"));
        assert!(!names.contains(&"hashtag_id"));
        assert!(!names.contains(&"multi_stream_source"));
        assert_eq!(
            fields
                .iter()
                .find(|(key, _)| *key == "multi_stream_scene")
                .map(|(_, value)| value.as_str()),
            Some("0")
        );
    }

    #[test]
    fn sanitize_topic_accepts_only_digit_ids() {
        assert_eq!(sanitize_topic(&Some(" 42 ".to_string())).as_deref(), Some("42"));
        assert_eq!(sanitize_topic(&Some("0".to_string())), None);
        assert_eq!(sanitize_topic(&Some("05".to_string())), None);
        assert_eq!(sanitize_topic(&Some("5x".to_string())), None);
        assert_eq!(sanitize_topic(&Some("".to_string())), None);
        assert_eq!(sanitize_topic(&None), None);
    }

    #[test]
    fn normalize_region_rules() {
        assert_eq!(normalize_region(Some(" mx ")).as_deref(), Some("MX"));
        assert_eq!(normalize_region(Some("US")).as_deref(), Some("US"));
        assert_eq!(normalize_region(Some("MEX")), None);
        assert_eq!(normalize_region(Some("1x")), None);
        assert_eq!(normalize_region(None), None);
    }

    #[test]
    fn scene_probe_parses_only_zero_status_with_boolean_flag() {
        assert_eq!(
            parse_scene_flags(&json!({ "status_code": 0, "data": { "allow_multi_stream": true } })),
            Some(true)
        );
        assert_eq!(
            parse_scene_flags(&json!({ "status_code": 0, "data": { "allow_multi_stream": "false" } })),
            Some(false)
        );
        assert_eq!(
            parse_scene_flags(&json!({ "status_code": 7, "data": { "allow_multi_stream": true } })),
            None
        );
        assert_eq!(parse_scene_flags(&json!({ "status_code": 0, "data": {} })), None);
    }

    #[test]
    fn legacy_create_retry_only_after_clean_api_rejection() {
        assert!(should_retry_legacy(&RoomError::Api {
            code: 8,
            stage: "create",
            hint: String::new(),
        }));
        // Anything that could hide a created room must not trigger a second POST.
        assert!(!should_retry_legacy(&RoomError::Network { stage: "create" }));
        assert!(!should_retry_legacy(&RoomError::Http {
            status: 500,
            stage: "create"
        }));
        assert!(!should_retry_legacy(&RoomError::BadJson { stage: "create" }));
        assert!(!should_retry_legacy(&RoomError::SessionInvalid {
            code: 20003,
            stage: "create"
        }));
        assert!(!should_retry_legacy(&RoomError::Challenge { stage: "create" }));
        assert!(!should_retry_legacy(&RoomError::InvalidTitle));
    }

    #[test]
    fn split_push_url_separates_base_and_key() {
        let (base, key) = split_push_url(LANDSCAPE).unwrap();
        assert_eq!(base, "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/");
        assert_eq!(key, "land-key-abcdef?x-expires=90");
        assert!(split_push_url("https://not-rtmp/x/y").is_none());
        assert!(split_push_url("rtmp://host/app/").is_none());
        assert!(split_push_url("rtmp://hostkeyonly").is_none());
        // A signed push URL keeps its query inside the key so push_target can rebuild the
        // exact ingest URL; slashes inside the query must not move the split point.
        let (base, key) = split_push_url("rtmp://p.live.com/live-app/abc?signature=x%2Fy&t=1").unwrap();
        assert_eq!(base, "rtmp://p.live.com/live-app/");
        assert_eq!(key, "abc?signature=x%2Fy&t=1");
    }

    /// create_info body as returned by the live probes: no `data.user`, no capability flags,
    /// gating fields only. This is the account that must read as eligible.
    fn realistic_create_info() -> Value {
        json!({
            "status_code": 0,
            "data": {
                "live_status": 4,
                "stream_status": 0,
                "block_status": 0,
                "golive_locale_restricted": false,
                "ban_status": { "is_ban": false, "end_time": 0 },
                "advanced_live_ban_status": { "is_ban": false },
                "webcast_ls_access_status": { "user_access_status": true },
                "live_scenario": {
                    "enable_live_studio": true,
                    "enable_live_third_party": false,
                    "enable_live_voice": false
                },
                "push_stream_info": {
                    "1": { "default_quality": { "sdk_key": "sd" } },
                    "4": { "default_quality": { "sdk_key": "sd" } }
                }
            }
        })
    }

    #[test]
    fn parse_capabilities_reads_the_real_create_info_shape() {
        let caps = parse_capabilities(&realistic_create_info(), None).unwrap();
        assert!(caps.can_go_live, "real payload must not read as ineligible");
        assert!(
            caps.allow_multi_stream,
            "two push profiles offer the dual layout"
        );
        assert_eq!(caps.raw_status, 0);
        assert_eq!(caps.blocked_reason, None);
    }

    #[test]
    fn parse_capabilities_reports_why_an_account_cannot_go_live() {
        let mut banned = realistic_create_info();
        banned["data"]["ban_status"]["is_ban"] = json!(true);
        let caps = parse_capabilities(&banned, None).unwrap();
        assert!(!caps.can_go_live);
        assert_eq!(caps.blocked_reason, Some("banned"));

        // The shape that produced the reported symptom: status 0 with nothing in data.
        let empty = json!({ "status_code": 0, "data": {} });
        let caps = parse_capabilities(&empty, None).unwrap();
        assert!(!caps.can_go_live);
        assert_eq!(caps.blocked_reason, Some("empty_payload"));

        // An explicit flag still wins over the derived signal.
        let explicit_off = json!({
            "status_code": 0,
            "data": { "can_go_live": false, "push_stream_info": { "1": {} } }
        });
        let caps = parse_capabilities(&explicit_off, None).unwrap();
        assert!(!caps.can_go_live);
        assert_eq!(caps.blocked_reason, Some("api_flag_off"));

        // No push profiles and no grant flag: nothing says this account may publish.
        let no_access = json!({ "status_code": 0, "data": { "live_status": 4 } });
        let caps = parse_capabilities(&no_access, None).unwrap();
        assert!(!caps.can_go_live);
        assert_eq!(caps.blocked_reason, Some("no_live_access"));

        let rejected = json!({ "status_code": 4009, "status_msg": "internal error", "data": {} });
        let error = parse_capabilities(&rejected, None).unwrap_err();
        assert!(matches!(
            error,
            RoomError::Api {
                code: 4009,
                stage: "create_info",
                ..
            }
        ));
    }

    #[test]
    fn hints_strip_urls_and_keep_the_text_short() {
        assert_eq!(
            sanitize_hint("Please  see\nhttps://zjsms.com/?token=abc for help"),
            "Please see for help"
        );
        let long = "x".repeat(400);
        let hint = sanitize_hint(&long);
        assert!(hint.ends_with("..."));
        assert!(hint.chars().count() <= 120, "hint too long: {}", hint.len());
        // Non-ASCII text must not panic on the truncation boundary.
        let unicode = "ñ".repeat(200);
        assert!(sanitize_hint(&unicode).chars().count() <= 120);
    }

    #[test]
    fn create_credentials_read_the_real_room_payload() {
        // Probed shape: `data` IS the room (id_str at the top level). In dual layout the
        // main `stream_url.rtmp_push_url` is the portrait (vertical) canvas; the sibling
        // `data.multi_stream_url` object carries the landscape (horizontal) canvas.
        let body = json!({
            "status_code": 0,
            "data": {
                "id_str": "7456123456789012345",
                "status": 1,
                "stream_status": 0,
                "stream_url": { "rtmp_push_url": PORTRAIT, "resolution_name": "SD" },
                "multi_stream_url": { "rtmp_push_url": LANDSCAPE, "resolution_name": "HD" },
                "multi_stream_scene": 1
            }
        });
        let creds = parse_stream_credentials(&body).unwrap();
        assert_eq!(creds.room_id, "7456123456789012345");
        assert!(creds.is_dual());
        // Horizontal output must use the landscape key from multi_stream_url.
        assert_eq!(
            creds.landscape_rtmp_url,
            "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/"
        );
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef?x-expires=90");
        // Vertical output must use the portrait key from the main stream_url.
        assert_eq!(
            creds.portrait_rtmp_url.as_deref(),
            Some("rtmp://p11-webcast-rtmp.tiktokv.com/stream-020/")
        );
        assert_eq!(
            creds.portrait_stream_key.as_deref(),
            Some("port-key-987654?x-expires=90")
        );
    }

    #[test]
    fn single_stream_payload_is_not_mistaken_for_dual() {
        let body = json!({
            "status_code": 0,
            "data": {
                "id_str": "7456",
                "stream_url": { "rtmp_push_url": LANDSCAPE },
                "multi_stream_url": {}
            }
        });
        let creds = parse_stream_credentials(&body).unwrap();
        assert!(!creds.is_dual());
        assert_eq!(creds.room_id, "7456");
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
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef?x-expires=90");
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
                    "rtmp_push_url": PORTRAIT,
                    "multi_stream_url": [
                        { "rtmp_push_url": PORTRAIT },
                        { "default_resolution": { "rtmp_push_url": LANDSCAPE } }
                    ]
                }
            }
        });
        let creds = parse_stream_credentials(&body).unwrap();
        assert_eq!(creds.room_id, "12345");
        assert!(creds.is_dual());
        assert_eq!(
            creds.landscape_rtmp_url,
            "rtmp://p11-webcast-rtmp.tiktokv.com/stream-010/"
        );
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef?x-expires=90");
        assert_eq!(
            creds.portrait_rtmp_url.as_deref(),
            Some("rtmp://p11-webcast-rtmp.tiktokv.com/stream-020/")
        );
        assert_eq!(
            creds.portrait_stream_key.as_deref(),
            Some("port-key-987654?x-expires=90")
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
        assert_eq!(creds.landscape_stream_key, "land-key-abcdef?x-expires=90");
        assert_eq!(
            creds.portrait_stream_key.as_deref(),
            Some("port-key-987654?x-expires=90")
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
                stage: "create",
                ..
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
            stream_id: None,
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
    fn rejections_keep_the_real_cause() {
        let expired_session = json!({
            "status_code": 20003,
            "status_msg": "User doesn't login",
            "data": {}
        });
        let error = rejection_error(&expired_session, "create_info").unwrap();
        assert!(matches!(
            error,
            RoomError::SessionInvalid {
                code: 20003,
                stage: "create_info"
            }
        ));
        assert_eq!(
            serde_json::to_value(&error).unwrap()["kind"],
            "session_invalid"
        );

        // Observed on room/finish: an endpoint TikTok does not accept for this session.
        let mismatch = json!({ "status_code": 10013, "status_msg": "Url does not match" });
        match rejection_error(&mismatch, "finish").unwrap() {
            RoomError::Api { code, stage, hint } => {
                assert_eq!(code, 10013);
                assert_eq!(stage, "finish");
                assert_eq!(hint, "Url does not match");
            }
            other => panic!("expected an api rejection, got {other:?}"),
        }

        let challenge = json!({
            "status_code": 7,
            "data": { "verify_center": { "url": "https://verification.tiktok.com/?x=1" } }
        });
        assert!(matches!(
            rejection_error(&challenge, "create"),
            Some(RoomError::Challenge { stage: "create" })
        ));

        assert!(
            rejection_error(&json!({ "status_code": 0, "data": { "x": 1 } }), "create").is_none()
        );
        assert!(rejection_error(&json!({ "data": {} }), "create").is_none());
    }

    #[test]
    fn serialized_rejections_never_carry_urls_or_tokens() {
        let body = json!({
            "status_code": 10013,
            "status_msg": "Url does not match; open https://verify.tiktok.com/detail?ticket=SECRET"
        });
        let value = serde_json::to_value(rejection_error(&body, "finish").unwrap()).unwrap();
        let text = value.to_string();
        assert!(text.contains("Url does not match"), "got {text}");
        assert!(!text.contains("SECRET"));
        assert!(!text.contains("http"));
    }

    #[test]
    fn room_config_wire_shape_is_camel_case() {
        let config: RoomConfig = serde_json::from_str(
            r#"{"title":"hola","categoryId":103,"topicId":"5","gameTagId":1234,"region":"MX","dualLayout":true}"#,
        )
        .unwrap();
        assert_eq!(config.category_id, Some(103));
        assert_eq!(config.topic_id.as_deref(), Some("5"));
        assert_eq!(config.game_tag_id, Some(1234));
        assert_eq!(config.region.as_deref(), Some("MX"));
        assert!(config.dual_layout);
        // Unknown keys are rejected so frontend typos fail fast in phase 3.
        assert!(serde_json::from_str::<RoomConfig>(r#"{"title":"h","foo":1}"#).is_err());
        assert!(serde_json::from_str::<RoomConfig>(r#"{"title":"h","hashtagId":"5"}"#).is_err());
    }

    #[test]
    fn room_config_accepts_an_optional_game_tag_id() {
        let config: RoomConfig =
            serde_json::from_str(r#"{"title":"hola","gameTagId":42}"#).unwrap();
        assert_eq!(config.game_tag_id, Some(42));
        assert_eq!(config.category_id, None);
    }

    #[test]
    fn room_update_wire_shape_is_camel_case_and_rejects_unknown_keys() {
        let update: RoomUpdate =
            serde_json::from_str(r#"{"title":"Nuevo título","categoryId":103}"#).unwrap();
        assert_eq!(update.title, "Nuevo título");
        assert_eq!(update.category_id, Some(103));
        assert_eq!(update.game_tag_id, None);
        assert!(serde_json::from_str::<RoomUpdate>(r#"{"title":"x","extra":1}"#).is_err());
    }

    #[test]
    fn update_ladder_probes_query_and_form_shapes_with_sanitized_hints() {
        let attempts = update_attempts();
        assert!(attempts.iter().any(|attempt| attempt.in_query));
        assert!(attempts.iter().any(|attempt| !attempt.in_query));
        assert!(attempts
            .iter()
            .any(|attempt| attempt.path == "/webcast/room/update/"));
        let hint = update_attempts_hint(&[("update-query", 10013), ("update-form", 403)]);
        assert_eq!(hint, "update-query=10013 update-form=403");
        assert!(!hint.contains("http"));
    }

    #[test]
    fn sanitize_title_cleans_without_losing_meaning() {
        assert_eq!(
            sanitize_title("  Hola   Live  ").as_deref(),
            Some("Hola Live")
        );
        // Control characters (tabs, newlines, bell) never reach webcast.
        assert_eq!(
            sanitize_title("a\u{1}\u{7}b\n c").as_deref(),
            Some("ab c"),
            "controls are stripped, text is collapsed"
        );
        assert_eq!(sanitize_title("   \n\t ").as_deref(), None);
        assert_eq!(sanitize_title("").as_deref(), None);
        // Truncation is by chars, so multi-byte titles are not cut mid-codepoint.
        let long = "á".repeat(MAX_TITLE_CHARS + 20);
        let capped = sanitize_title(&long).expect("non-empty");
        assert_eq!(capped.chars().count(), MAX_TITLE_CHARS);
        assert!(capped.chars().all(|ch| ch == 'á'));
    }

    #[test]
    fn stream_id_reads_the_real_create_shapes() {
        let direct = json!({
            "status_code": 0,
            "data": {
                "id_str": "7456",
                "stream_id_str": "7000123",
                "stream_url": { "rtmp_push_url": LANDSCAPE }
            }
        });
        assert_eq!(
            parse_stream_credentials(&direct)
                .unwrap()
                .stream_id
                .as_deref(),
            Some("7000123")
        );

        let nested = json!({
            "status_code": 0,
            "data": {
                "id_str": "7456",
                "stream": { "id": 5 },
                "stream_url": { "rtmp_push_url": LANDSCAPE }
            }
        });
        assert_eq!(
            parse_stream_credentials(&nested)
                .unwrap()
                .stream_id
                .as_deref(),
            Some("5")
        );

        let missing = json!({
            "status_code": 0,
            "data": { "id_str": "7456", "stream_url": { "rtmp_push_url": LANDSCAPE } }
        });
        assert_eq!(parse_stream_credentials(&missing).unwrap().stream_id, None);
    }

    #[test]
    fn finish_hint_reports_codes_never_urls() {
        let hint = finish_attempts_hint(&[("post-query", 10013), ("post-form", 404)]);
        assert_eq!(hint, "post-query=10013 post-form=404");
        assert!(!hint.contains("http"));
    }

    #[test]
    fn finish_ladder_covers_query_form_route_and_host_shapes() {
        let attempts = finish_attempts();
        let labels: Vec<&str> = attempts.iter().map(|a| a.label).collect();
        assert_eq!(
            labels,
            vec![
                "post-query",
                "post-form",
                "post-query-stream",
                "post-close",
                "get-query",
                "post-host-variant",
                "post-anchor-finish",
            ]
        );
        assert_eq!(attempts[0].base, "https://webcast.tiktok.com");
        assert_eq!(attempts[5].base, "https://www.tiktok.com");
        assert!(
            !attempts[1].in_query,
            "post-form must read ids from the body"
        );
        assert!(attempts[2].with_stream_id && attempts[2].with_enter_from);
        assert_eq!(attempts[3].path, "/webcast/room/close/");
        assert_eq!(attempts[4].method, reqwest::Method::GET);
        // The studio-native end signal is last, needs a stream id, and posts status 4.
        let anchor = &attempts[6];
        assert_eq!(anchor.path, "/webcast/room/ping/anchor/");
        assert_eq!(anchor.method, reqwest::Method::POST);
        assert!(anchor.requires_stream_id);
        assert!(anchor.with_stream_id);
        assert!(!anchor.in_query);
        assert_eq!(anchor.anchor_status, Some(ANCHOR_STATUS_FINISH));
        // The other shapes never carry an anchor status.
        assert!(attempts[..6].iter().all(|a| a.anchor_status.is_none()));
        assert!(attempts[..6].iter().all(|a| !a.requires_stream_id));
    }

    #[test]
    fn anchor_params_pair_ids_in_query_and_status_in_body() {
        let (query, form) = anchor_params("772", "991", ANCHOR_STATUS_PAUSE);
        assert_eq!(query.len(), 2);
        assert!(query
            .iter()
            .any(|(k, v)| *k == "room_id" && v == "772"));
        assert!(query
            .iter()
            .any(|(k, v)| *k == "stream_id" && v == "991"));
        // The status is body-only and stringified exactly as the form encoder emits it.
        assert!(!query.iter().any(|(k, _)| *k == "status"));
        assert!(form.iter().any(|(k, v)| *k == "status" && v == "3"));
        assert!(form.iter().any(|(k, v)| *k == "room_id" && v == "772"));
        assert!(form.iter().any(|(k, v)| *k == "stream_id" && v == "991"));
        // Nothing credential-shaped ever appears in either half.
        let rendered = format!("{query:?}{form:?}");
        for banned in ["token", "cookie", "rtmp", "key", "signature"] {
            assert!(!rendered.to_lowercase().contains(banned));
        }
    }

    #[test]
    fn room_status_parses_nested_then_flat_then_unknown() {
        // The standard room/info shape carries the lifecycle under data.room.
        let nested = serde_json::json!({ "data": { "room": { "status": ROOM_STATUS_FINISHED } } });
        assert_eq!(parse_room_status(&nested), Some(ROOM_STATUS_FINISHED));
        // The create-style flat shape keeps it directly under data.
        let flat = serde_json::json!({ "data": { "status": ROOM_STATUS_LIVING } });
        assert_eq!(parse_room_status(&flat), Some(ROOM_STATUS_LIVING));
        // A room block without a numeric status, or no data at all, reads as unknown.
        assert_eq!(parse_room_status(&serde_json::json!({ "data": { "room": {} } })), None);
        assert_eq!(parse_room_status(&serde_json::json!({})), None);
        assert_eq!(
            parse_room_status(&serde_json::json!({ "data": { "status": "x" } })),
            None
        );
    }

    #[test]
    fn webview_finish_url_mirrors_create_shape_and_rejects_non_numeric_ids() {
        let url = finish_url_for_webview("7720443520846154516", Some("12345"))
            .expect("numeric ids produce a URL");
        // Same base and common identity params as `create` (the alignment the ladder
        // already keeps): aid 1988, app_name webcast_mate, room_id in the query.
        assert!(url.starts_with("https://webcast.tiktok.com/webcast/room/finish/?"));
        assert!(url.contains("aid=1988"));
        assert!(url.contains("app_name=webcast_mate"));
        assert!(url.contains("room_id=7720443520846154516"));
        assert!(url.contains("stream_id=12345"));
        assert!(url.contains("enter_from=webcast_ls"));
        // Only digits ever reach the embedded script.
        assert!(finish_url_for_webview("7720';evil(", None).is_none());
        assert!(finish_url_for_webview("", None).is_none());
        // A non-numeric stream id is dropped, the URL still builds.
        let url = finish_url_for_webview("123", Some("x?y")).expect("room id is numeric");
        assert!(!url.contains("stream_id"));
    }

    #[test]
    fn split_push_url_requires_canonical_scheme_host_app_and_key() {
        let (base, key) = split_push_url("rtmps://host.example/app/key?x=1#frag").unwrap();
        assert_eq!(base, "rtmps://host.example/app/");
        assert_eq!(key, "key?x=1#frag");
        let (base, key) = split_push_url("rtmp://host.example/app/sub/key#frag").unwrap();
        assert_eq!(base, "rtmp://host.example/app/sub/");
        assert_eq!(key, "key#frag");
        for bad in [
            "rtmpfoo://host/app/key",
            "rtmp:///app/key",
            "rtmp://host//key",
            "rtmp://host/app/?x=1",
            "rtmp://host/app/key with space",
            "rtmp://host/app/key\n",
            "rtmp://host/app/key\u{0007}",
            "http://host/app/key",
        ] {
            assert!(split_push_url(bad).is_none(), "must reject {bad:?}");
        }
        assert!(!is_push_url_text("http://host/app/key"));
        assert!(!is_push_url_text("rtmpfoo://host/app/key"));
        assert!(is_push_url_text("rtmp://host/app/key"));
        assert!(is_push_url_text("rtmps://host/app/key"));
    }

    #[test]
    fn parse_webcast_body_rejects_oversized_and_invalid_payloads() {
        let valid = parse_webcast_body(br#"{"status_code":0}"#, "create_info").unwrap();
        assert_eq!(valid["status_code"], 0);
        assert!(matches!(
            parse_webcast_body(b"not json", "create_info").unwrap_err(),
            RoomError::BadJson { stage: "create_info" }
        ));
        let oversized = vec![b' '; MAX_RESPONSE_BYTES + 1];
        assert!(matches!(
            parse_webcast_body(&oversized, "create_info").unwrap_err(),
            RoomError::BadJson { stage: "create_info" }
        ));
    }

    #[test]
    fn sanitize_display_text_collapses_controls_and_caps_chars() {
        assert_eq!(
            sanitize_display_text("  Hola\n\tmundo\u{0007}  ", 120),
            "Hola mundo"
        );
        assert_eq!(sanitize_display_text(" \n\t ", 120), "");
        let long: String = std::iter::repeat('ñ').take(150).collect();
        let capped = sanitize_display_text(&long, 120);
        assert_eq!(capped.chars().count(), 120);
        assert!(!capped.chars().any(char::is_control));
    }
}
