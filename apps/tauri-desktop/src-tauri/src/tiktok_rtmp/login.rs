//! Alternative ways to obtain a TikTok web session for the Go Live panel, next to
//! the manual cookies.json flow:
//!
//! 1. QR login (`passport/web/get_qrcode` + `check_qrconnect` + `qrcode_login`).
//! 2. Importing the session TikTok LIVE Studio left on disk (JSON stores only;
//!    Chromium SQLite stores are DPAPI-protected and reported as such).
//! 3. A native WebView2 window pointed at the official login page, watched from a
//!    background thread until the session cookies appear.
//!
//! Privacy rules inherited from `auth.rs`: cookie values are never serialized to
//! the frontend, never printed and never stored in logs. Commands only return the
//! path of the written cookies.json and stable error kinds.

use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use cookie::Cookie;
use reqwest::cookie::Jar;
use reqwest::Url;
use serde::Serialize;
use thiserror::Error;

use super::auth::{
    cookie_fields_are_valid, domain_is_tiktok, domain_reaches_webcast, is_session_name,
    TikTokSession,
};
use super::room::DEFAULT_USER_AGENT;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Label of the secondary window used for the native browser login.
pub const BROWSER_WINDOW_LABEL: &str = "tiktok-login";
/// Official login page opened in that window.
pub const BROWSER_LOGIN_URL: &str = "https://www.tiktok.com/login";
/// A QR ticket is only usable for this long before we force a refresh.
pub const QR_TICKET_TTL: Duration = Duration::from_secs(180);
/// How long the watcher thread waits for the user to finish the browser login.
pub const BROWSER_WATCH_TIMEOUT: Duration = Duration::from_secs(300);
/// Watcher rounds during which the QR helper script is injected (the login page is
/// a client-rendered SPA, so the QR control only exists a few seconds into it).
const QR_INJECT_ROUNDS: u32 = 40;

/// Script injected in the login window so the page shows its own QR code.
///
/// Measured on this machine: `/login` answers 200 and its bundle carries the QR
/// strings (`common_login_panel_button_qrcode`, `web_login_qrCode_useCode_btn`) while
/// the direct paths do not exist (`/login/qr` redirects to `/404`). The QR panel is
/// therefore reachable only through the page's own control, which also signs its own
/// passport requests; the plain HTTPS QR flow cannot do that, so this is the path that
/// actually yields a code. The script is idempotent, stops once a code is on screen,
/// gives up after a few clicks and never reads cookie material.
const QR_SWITCH_JS: &str = r#"(function () {
  try {
    var d = document;
    if (!d || !d.querySelectorAll) return;
    var visible = function (n) {
      var r = n.getBoundingClientRect();
      return r.width > 1 && r.height > 1;
    };
    var codes = d.querySelectorAll('canvas, img, [class*="qrcode" i], [class*="qr-code" i]');
    for (var i = 0; i < codes.length; i += 1) {
      var code = codes[i];
      if (!visible(code)) continue;
      var cls = code.getAttribute("class") || "";
      if (/qr[-_]?code/i.test(cls)) { window.__afklivedeskQr = "shown"; return; }
      if (code.tagName === "CANVAS") { window.__afklivedeskQr = "shown"; return; }
      if (code.tagName === "IMG" && (code.naturalWidth || 0) > 90) {
        window.__afklivedeskQr = "shown";
        return;
      }
    }
    var tries = window.__afklivedeskQrTries || 0;
    if (tries >= 8) return;
    var words = ["use qr", "codigo qr", "qr code", "qr"];
    var nodes = d.querySelectorAll('button, a, [role="button"], [aria-label], [data-e2e]');
    for (var j = 0; j < nodes.length; j += 1) {
      var node = nodes[j];
      if (!visible(node)) continue;
      var label = [
        node.textContent,
        node.getAttribute("aria-label"),
        node.getAttribute("title"),
        node.getAttribute("data-e2e"),
        node.getAttribute("class")
      ].filter(Boolean).join(" ").toLowerCase();
      for (var k = 0; k < words.length; k += 1) {
        if (label.indexOf(words[k]) !== -1) {
          window.__afklivedeskQrTries = tries + 1;
          node.click();
          return;
        }
      }
    }
  } catch (e) {}
})();"#;

const GET_QRCODE_URL: &str = "https://www.tiktok.com/passport/web/get_qrcode/";
const CHECK_QRCONNECT_URL: &str = "https://www.tiktok.com/passport/web/check_qrconnect/";
const QRCODE_LOGIN_URL: &str = "https://www.tiktok.com/passport/web/qrcode_login/";
const WWW_URL: &str = "https://www.tiktok.com/";

/// Query params shared by every passport call, mirroring what the web client sends.
const PASSPORT_PARAMS: &[(&str, &str)] = &[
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

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

/// Errors for the three login methods. Display text never contains cookie values,
/// tokens or secrets, only stage names, paths and stable kinds.
#[derive(Debug, Error, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum LoginError {
    #[error("the QR request failed at stage {stage}")]
    Network { stage: &'static str },
    #[error("the QR service at stage {stage} answered HTTP {status} ({hint})")]
    Http {
        status: u16,
        stage: &'static str,
        hint: String,
    },
    #[error("TikTok demands a verification step before the QR login can continue ({hint})")]
    Challenge { stage: &'static str, hint: String },
    #[error("TikTok rejected the QR request (code {code}{hint_part})", hint_part = qr_hint_suffix(hint))]
    Api {
        code: i64,
        #[serde(skip)]
        hint: String,
    },
    #[error("unexpected response from the QR service")]
    Malformed,
    #[error("the QR code expired, generate a new one")]
    QrExpired,
    #[error("the QR code was denied on the phone")]
    QrDenied,
    #[error("QR login was cancelled")]
    Cancelled,
    #[error("there is no active QR session, generate a code first")]
    NoQrSession,
    #[error("the QR login finished but returned no tiktok session cookie")]
    NoSessionCookies,
    #[error("could not find TikTok LIVE Studio session files in the usual folders")]
    StudioNotFound,
    #[error("the LIVE Studio session file is in use; close TikTok LIVE Studio and try again")]
    StudioLocked,
    #[error(
        "the LIVE Studio cookie store is encrypted by Windows (DPAPI); close TikTok LIVE \
         Studio and use the browser or QR login instead"
    )]
    StudioEncrypted,
    #[error("the LIVE Studio session file is not a readable cookie export")]
    StudioBadJson,
    #[error("could not open the TikTok login window")]
    BrowserWindow,
    #[error("the TikTok login window was closed before the session finished")]
    BrowserClosed,
    #[error("the TikTok login window timed out without an active session")]
    BrowserTimeout,
    #[error("could not write the session file at {path}")]
    FileWrite { path: String },
    #[error("could not resolve the app data folder")]
    NoAppDataDir,
    #[error("could not configure the HTTP client")]
    ClientConfig,
}

// ---------------------------------------------------------------------------
// Cookie materialisation (shared by all three methods)
// ---------------------------------------------------------------------------

/// Ownes the fields of one live cookie we care about, decoupled from the crate
/// version behind `reqwest::cookie::Cookie` and `tauri`'s re-export.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LiveCookie {
    pub name: String,
    pub value: String,
    pub domain: Option<String>,
    pub path: Option<String>,
    pub expiry_secs: Option<i64>,
}

fn live_from_cookie(cookie: &Cookie<'_>) -> LiveCookie {
    LiveCookie {
        name: cookie.name().to_string(),
        value: cookie.value().to_string(),
        domain: cookie.domain().map(str::to_string),
        path: cookie.path().map(str::to_string),
        expiry_secs: cookie.expires_datetime().map(|t| t.unix_timestamp()),
    }
}

/// True when the list carries a live, well-formed session marker that webcast can
/// actually receive. Mirrors `auth::TikTokSession::build` so the login flow cannot
/// save a cookies.json that the session loader would later reject.
pub fn has_session_marker(cookies: &[LiveCookie]) -> bool {
    let now = unix_now();
    cookies.iter().any(|cookie| {
        is_session_name(&cookie.name)
            && cookie_fields_are_valid(
                &cookie.name,
                &cookie.value,
                cookie.domain.as_deref(),
                cookie.path.as_deref(),
            )
            && domain_reaches_webcast(cookie.domain.as_deref())
            && !cookie.value.trim().is_empty()
            && cookie
                .expiry_secs
                .map(|expiry| (expiry.max(0) as u64) > now)
                .unwrap_or(true)
    })
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Serialise tiktok-scoped, non-expired, well-formed cookies into the browser-export
/// shape `{ cookies: [ { name, value, domain, path, expirationDate } ] }` that
/// `auth::TikTokSession::load_file` accepts. Malformed and expired entries are
/// dropped; session cookies (no expiry) are kept with a null expirationDate.
pub fn cookies_to_export(cookies: &[LiveCookie], now_secs: u64) -> serde_json::Value {
    let list: Vec<serde_json::Value> = cookies
        .iter()
        .filter(|cookie| {
            cookie_fields_are_valid(
                &cookie.name,
                &cookie.value,
                cookie.domain.as_deref(),
                cookie.path.as_deref(),
            )
        })
        .filter(|cookie| {
            cookie
                .expiry_secs
                .map(|e| (e.max(0) as u64) > now_secs)
                .unwrap_or(true)
        })
        .map(|cookie| {
            let path = cookie
                .path
                .as_deref()
                .map(str::trim)
                .filter(|p| !p.is_empty())
                .unwrap_or("/");
            serde_json::json!({
                "name": cookie.name,
                "value": cookie.value,
                "domain": cookie.domain.clone().unwrap_or_else(|| ".tiktok.com".to_string()),
                "path": path,
                "expirationDate": cookie.expiry_secs.map(|e| e as f64),
            })
        })
        .collect();
    serde_json::json!({ "cookies": list })
}

/// Turn the live cookie list into the saved file. The path lives under the app
/// data dir; only the path (never the values) is ever returned to the frontend.
/// The write is atomic (temp file in the same directory + rename) so a crash or
/// concurrent reader never observes a truncated cookies.json.
pub fn save_cookies_file(
    app_data_dir: &Path,
    cookies: &[LiveCookie],
) -> Result<PathBuf, LoginError> {
    let now_secs = unix_now();
    if !has_session_marker(cookies) {
        return Err(LoginError::NoSessionCookies);
    }
    let export = cookies_to_export(cookies, now_secs);
    let path = app_data_dir.join("cookies.json");
    let file_write_error = || LoginError::FileWrite {
        path: "cookies.json".to_string(),
    };
    let text = serde_json::to_string_pretty(&export).map_err(|_| file_write_error())?;
    // Never hand the loader a file it would reject (for example if the export shape
    // changed or a marker stopped reaching webcast after serialization).
    TikTokSession::from_json_at(&text, now_secs).map_err(|_| LoginError::NoSessionCookies)?;
    std::fs::create_dir_all(app_data_dir).map_err(|_| file_write_error())?;
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let tmp = app_data_dir.join(format!(
        ".cookies.json.{}.{}.tmp",
        std::process::id(),
        nonce
    ));
    let write_result = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        std::io::Write::write_all(&mut file, text.as_bytes())?;
        file.sync_all()?;
        Ok(())
    })();
    if write_result.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err(file_write_error());
    }
    if std::fs::rename(&tmp, &path).is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err(file_write_error());
    }
    Ok(path)
}

/// Collect every `Set-Cookie` header of a response into owned live cookies.
/// Malformed lines are skipped; a missing Domain is left as None, which
/// `auth.rs` reads as the main tiktok.com zone.
pub fn parse_set_cookie_lines<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<LiveCookie> {
    lines
        .filter_map(|line| Cookie::parse(line).ok())
        .map(|cookie| live_from_cookie(&cookie))
        .collect()
}

// ---------------------------------------------------------------------------
// QR login (pure pieces)
// ---------------------------------------------------------------------------

/// One parsed `get_qrcode` response. `image_base64` is the PNG the UI shows; the
/// uuid/verify_ticket pair drives the poll and the final login call.
#[derive(Debug, Clone)]
pub struct QrTicket {
    pub image_base64: String,
    pub uuid: String,
    pub verify_ticket: Option<String>,
}

fn passport_error_code(body: &serde_json::Value) -> i64 {
    body.get("data")
        .and_then(|d| d.get("error_code"))
        .and_then(|c| c.as_i64())
        .or_else(|| body.get("error_code").and_then(|c| c.as_i64()))
        .unwrap_or(0)
}

fn passport_message_ok(body: &serde_json::Value) -> bool {
    body.get("message")
        .and_then(|m| m.as_str())
        .map(|m| m.eq_ignore_ascii_case("success"))
        .unwrap_or(true)
}

fn qr_hint_suffix(hint: &str) -> String {
    if hint.is_empty() {
        String::new()
    } else {
        format!(": {hint}")
    }
}

/// Best available human text from a passport body. URLs are cut by `sanitize_hint`
/// so an error never carries an endpoint, a ticket or a token.
fn passport_hint(body: &serde_json::Value) -> String {
    // Fields are scanned from the most specific to the most generic, and a status
    // word alone is not a reason: TikTok answers {"message":"error"} together with
    // a real `description`, and the description is what the user needs to read.
    let candidate = |raw: &str| -> Option<String> {
        let clean = super::room::sanitize_hint(raw);
        if clean.is_empty() || is_placeholder_hint(&clean) {
            return None;
        }
        Some(clean)
    };
    for key in ["status_msg", "description", "desc_url", "message"] {
        if let Some(raw) = body.get(key).and_then(|v| v.as_str()) {
            if let Some(hint) = candidate(raw) {
                return hint;
            }
        }
    }
    for path in [["data", "status_msg"], ["data", "description"]] {
        if let Some(raw) = body
            .get("data")
            .and_then(|d| d.get(path[1]))
            .and_then(|v| v.as_str())
        {
            if let Some(hint) = candidate(raw) {
                return hint;
            }
        }
    }
    String::new()
}

/// A hint that names no cause: the API's own status words.
fn is_placeholder_hint(text: &str) -> bool {
    matches!(
        text.trim().to_ascii_lowercase().as_str(),
        "error" | "success" | "ok" | "fail" | "failed" | "internal error"
    )
}

/// True when the passport answer is a verification challenge (captcha, verify center,
/// check point) rather than a QR ticket. Measured on this machine: the QR endpoints
/// answer with a captcha payload, so this is the case the UI must name.
fn passport_is_challenge(body: &serde_json::Value) -> bool {
    let data = body.get("data");
    let flag = |key: &str| {
        body.get(key).is_some() || data.is_some_and(|d| d.get(key).is_some_and(|v| !v.is_null()))
    };
    flag("captcha")
        || flag("verify_center")
        || flag("verify_center_page")
        || flag("check_point")
        || data
            .and_then(|d| d.get("verify_type"))
            .and_then(|v| v.as_str())
            .is_some_and(|v| !v.trim().is_empty())
        || {
            let hint = passport_hint(body).to_ascii_lowercase();
            hint.contains("captcha") || hint.contains("verify")
        }
}

/// Read a passport response the way the measured endpoints require: never trust the
/// status code alone. `www.tiktok.com/passport/web/get_qrcode/` answers HTTP 500 with
/// the 25-byte non-JSON text "service discovery failure", which the previous
/// `error_for_status().json()` chain flattened into an unhelpful network error.
async fn read_passport_body(
    response: reqwest::Response,
    stage: &'static str,
) -> Result<serde_json::Value, LoginError> {
    let status = response.status().as_u16();
    let text = response
        .text()
        .await
        .map_err(|_| LoginError::Network { stage })?;
    let body: serde_json::Value = match serde_json::from_str(&text) {
        Ok(body) => body,
        Err(_) => {
            let hint = if text.trim().is_empty() {
                "empty response body".to_string()
            } else {
                super::room::sanitize_hint(&text)
            };
            return Err(LoginError::Http {
                status,
                stage,
                hint,
            });
        }
    };
    if passport_is_challenge(&body) {
        return Err(LoginError::Challenge {
            stage,
            hint: passport_hint(&body),
        });
    }
    if status >= 400 {
        return Err(LoginError::Api {
            code: passport_error_code(&body),
            hint: passport_hint(&body),
        });
    }
    Ok(body)
}

/// Parse the get_qrcode body. Tolerates a missing verify_ticket (some regions do
/// not return one) but not a missing uuid or image.
pub fn parse_qr_ticket(body: &serde_json::Value) -> Result<QrTicket, LoginError> {
    if !passport_message_ok(body) {
        return Err(LoginError::Api {
            code: passport_error_code(body),
            hint: passport_hint(body),
        });
    }
    let data = body.get("data").ok_or(LoginError::Malformed)?;
    let image_base64 = data
        .get("qrcode")
        .and_then(|q| q.as_str())
        .map(|q| q.chars().filter(|c| !c.is_whitespace()).collect::<String>())
        .filter(|q| !q.is_empty())
        .ok_or(LoginError::Malformed)?;
    let uuid = data
        .get("uuid")
        .and_then(|u| u.as_str())
        .filter(|u| !u.is_empty())
        .ok_or(LoginError::Malformed)?
        .to_string();
    let verify_ticket = data
        .get("verify_ticket")
        .and_then(|v| v.as_str())
        .filter(|v| !v.is_empty())
        .map(str::to_string);
    Ok(QrTicket {
        image_base64,
        uuid,
        verify_ticket,
    })
}

/// Non-terminal QR states. Expired/denied surface as `LoginError` instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum QrStatus {
    Waiting,
    Scanned,
    Confirmed,
}

/// Map a check_qrconnect body onto a status or a terminal error. Unknown status
/// strings are reported as malformed rather than silently waiting forever.
pub fn parse_qr_status(body: &serde_json::Value) -> Result<QrStatus, LoginError> {
    let data = body.get("data").ok_or(LoginError::Malformed)?;
    if let Some(message) = body.get("message").and_then(|m| m.as_str()) {
        if !message.eq_ignore_ascii_case("success") && data.get("status").is_none() {
            let code = data
                .get("error_code")
                .and_then(|c| c.as_i64())
                .or_else(|| body.get("error_code").and_then(|c| c.as_i64()))
                .unwrap_or(0);
            return Err(LoginError::Api {
                code,
                hint: passport_hint(body),
            });
        }
    }
    let status = data
        .get("status")
        .and_then(|s| s.as_str())
        .ok_or(LoginError::Malformed)?;
    match status.to_ascii_lowercase().as_str() {
        "unknown" | "new" | "waiting" | "pending" => Ok(QrStatus::Waiting),
        "scanned" => Ok(QrStatus::Scanned),
        "confirmed" | "authed" | "success" => Ok(QrStatus::Confirmed),
        "expired" => Err(LoginError::QrExpired),
        "denied" | "canceled" | "cancelled" | "refused" | "blocked" => Err(LoginError::QrDenied),
        _ => Err(LoginError::Malformed),
    }
}

/// Full poll URL for one ticket.
pub fn build_qr_poll_url(ticket: &QrTicket) -> Result<Url, LoginError> {
    let mut params: Vec<(&str, &str)> = PASSPORT_PARAMS.to_vec();
    params.push(("token", ticket.uuid.as_str()));
    params.push(("blue_screen", "0"));
    if let Some(t) = &ticket.verify_ticket {
        params.push(("verify_ticket", t.as_str()));
    }
    Url::parse_with_params(CHECK_QRCONNECT_URL, &params).map_err(|_| LoginError::Malformed)
}

/// Full login URL used once the poll reports Confirmed.
pub fn build_qr_login_url() -> Result<Url, LoginError> {
    Url::parse_with_params(QRCODE_LOGIN_URL, PASSPORT_PARAMS).map_err(|_| LoginError::Malformed)
}

/// JSON body for the final qrcode_login POST.
pub fn build_qr_login_body(ticket: &QrTicket) -> serde_json::Value {
    serde_json::json!({
        "token": ticket.uuid,
        "verify_ticket": ticket.verify_ticket.clone().unwrap_or_default(),
        "blog": false,
        "tangle": false,
        "sink": true,
    })
}

/// A ticket older than this is useless; the UI must regenerate.
pub fn is_qr_stale(elapsed: Duration) -> bool {
    elapsed > QR_TICKET_TTL
}

// ---------------------------------------------------------------------------
// QR login (network session)
// ---------------------------------------------------------------------------

/// Live QR session. Cheap to clone (Arc inner) so async commands can hold the
/// state lock only long enough to grab a handle.
#[derive(Clone)]
pub struct QrSession {
    inner: Arc<QrSessionInner>,
}

struct QrSessionInner {
    client: reqwest::Client,
    ticket: QrTicket,
    created: Instant,
    cancelled: Arc<AtomicBool>,
}

impl QrSession {
    /// Fetch a fresh QR ticket and build the session around it.
    ///
    /// The request is sent unsigned and no signing token is ever fabricated. That is a
    /// measured decision: webcast accepts unsigned requests on this account, and the
    /// failure here is not a missing signature but the passport QR service refusing to
    /// issue a ticket, so the body is read first and classified by `read_passport_body`
    /// instead of being collapsed into a generic network error.
    pub async fn start() -> Result<Self, LoginError> {
        let jar = Arc::new(Jar::default());
        let client = reqwest::Client::builder()
            .user_agent(DEFAULT_USER_AGENT)
            .cookie_provider(Arc::clone(&jar))
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| LoginError::ClientConfig)?;
        let url = Url::parse_with_params(GET_QRCODE_URL, PASSPORT_PARAMS)
            .map_err(|_| LoginError::Malformed)?;
        let response = client
            .get(url)
            .header("Referer", WWW_URL)
            .send()
            .await
            .map_err(|_| LoginError::Network { stage: "qr_fetch" })?;
        let body = read_passport_body(response, "qr_fetch").await?;
        let ticket = parse_qr_ticket(&body)?;
        Ok(Self {
            inner: Arc::new(QrSessionInner {
                client,
                ticket,
                created: Instant::now(),
                cancelled: Arc::new(AtomicBool::new(false)),
            }),
        })
    }

    pub fn image_base64(&self) -> &str {
        &self.inner.ticket.image_base64
    }

    pub fn cancel(&self) {
        self.inner.cancelled.store(true, Ordering::SeqCst);
    }

    fn is_cancelled(&self) -> bool {
        self.inner.cancelled.load(Ordering::SeqCst)
    }

    /// One poll round. On Confirmed it performs the final qrcode_login call and
    /// returns the saved cookies.json path; otherwise a waiting/scanned status.
    pub async fn poll(
        &self,
        app_data_dir: &Path,
    ) -> Result<(QrStatus, Option<PathBuf>), LoginError> {
        if self.is_cancelled() {
            return Err(LoginError::Cancelled);
        }
        if is_qr_stale(self.inner.created.elapsed()) {
            return Err(LoginError::QrExpired);
        }
        let url = build_qr_poll_url(&self.inner.ticket)?;
        let response = self
            .inner
            .client
            .get(url)
            .header("Referer", WWW_URL)
            .send()
            .await
            .map_err(|_| LoginError::Network { stage: "qr_poll" })?;
        let body = read_passport_body(response, "qr_poll").await?;
        let status = parse_qr_status(&body)?;
        if status != QrStatus::Confirmed {
            return Ok((status, None));
        }
        self.finalize(app_data_dir).await
    }

    /// Final handshake after Confirmed: exchange the ticket for session cookies
    /// and persist them. The session arrives on the response's Set-Cookie
    /// headers; reqwest's jar is write-only, so we parse the headers directly.
    async fn finalize(
        &self,
        app_data_dir: &Path,
    ) -> Result<(QrStatus, Option<PathBuf>), LoginError> {
        let url = build_qr_login_url()?;
        let response = self
            .inner
            .client
            .post(url)
            .header("Referer", WWW_URL)
            .header("Content-Type", "application/json")
            .json(&build_qr_login_body(&self.inner.ticket))
            .send()
            .await
            .map_err(|_| LoginError::Network { stage: "qr_login" })?;
        let status = response.status().as_u16();
        let set_cookies: Vec<String> = response
            .headers()
            .get_all(reqwest::header::SET_COOKIE)
            .iter()
            .filter_map(|value| value.to_str().ok().map(str::to_string))
            .collect();
        let text = response
            .text()
            .await
            .map_err(|_| LoginError::Network { stage: "qr_login" })?;
        let body: Option<serde_json::Value> = serde_json::from_str(&text).ok();
        let cookies = parse_set_cookie_lines(set_cookies.iter().map(String::as_str));
        let path = save_cookies_file(app_data_dir, &cookies).map_err(|err| match err {
            LoginError::NoSessionCookies => classify_failed_login(status, body.as_ref(), &text),
            other => other,
        })?;
        Ok((QrStatus::Confirmed, Some(path)))
    }
}

/// The ticket was confirmed but no tiktok session cookie arrived. Report the reason the
/// service actually gave: a verification challenge, an API rejection code, a non-JSON
/// gateway failure or a hard transport error. Never a cookie value.
fn classify_failed_login(status: u16, body: Option<&serde_json::Value>, text: &str) -> LoginError {
    let Some(body) = body else {
        if status >= 400 {
            let hint = if text.trim().is_empty() {
                "empty response body".to_string()
            } else {
                super::room::sanitize_hint(text)
            };
            return LoginError::Http {
                status,
                stage: "qr_login",
                hint,
            };
        }
        return LoginError::Malformed;
    };
    if passport_is_challenge(body) {
        return LoginError::Challenge {
            stage: "qr_login",
            hint: passport_hint(body),
        };
    }
    if status >= 400 || !passport_message_ok(body) {
        return LoginError::Api {
            code: passport_error_code(body),
            hint: passport_hint(body),
        };
    }
    LoginError::NoSessionCookies
}

// Manual Debug so a future println never exposes the ticket.
impl std::fmt::Debug for QrSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("QrSession")
            .field("cancelled", &self.is_cancelled())
            .field("elapsed", &self.inner.created.elapsed())
            .finish_non_exhaustive()
    }
}

// ---------------------------------------------------------------------------
// TikTok LIVE Studio import
// ---------------------------------------------------------------------------

/// File names LIVE Studio is known to use, relative to each of its data roots.
const STUDIO_JSON_CANDIDATES: &[&str] = &[
    "cookies.json",
    "storage/cookies.json",
    "User data/Default/Network/Cookies.json",
];
const STUDIO_SQLITE_CANDIDATES: &[&str] = &[
    "User data/Default/Network/Cookies",
    "User data/Default/Cookies",
];
const STUDIO_DIR_NAMES: &[&str] = &["TikTok LIVE Studio", "TikTokLive", "tiktok-live-studio"];

const SQLITE_MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// Every existing candidate file under the standard Windows roots, JSON stores
/// first. Pure function of the roots so tests can drive it with temp dirs.
pub fn live_studio_candidates(appdata: Option<&Path>, localappdata: Option<&Path>) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = Vec::new();
    for base in [localappdata, appdata] {
        let Some(base) = base else { continue };
        for dir in STUDIO_DIR_NAMES {
            roots.push(base.join(dir));
        }
    }
    let mut json_files: Vec<PathBuf> = Vec::new();
    let mut sqlite_files: Vec<PathBuf> = Vec::new();
    for root in &roots {
        for rel in STUDIO_JSON_CANDIDATES {
            let candidate = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            if candidate.is_file() {
                json_files.push(candidate);
            }
        }
        for rel in STUDIO_SQLITE_CANDIDATES {
            let candidate = root.join(rel.replace('/', std::path::MAIN_SEPARATOR_STR));
            if candidate.is_file() {
                sqlite_files.push(candidate);
            }
        }
    }
    json_files.extend(sqlite_files);
    json_files
}

/// Parse the JSON body of a Studio cookie file: bare array or `{ cookies: [...] }`.
pub fn studio_cookies_from_json(value: &serde_json::Value) -> Result<Vec<LiveCookie>, LoginError> {
    let list = if let Some(arr) = value.as_array() {
        arr
    } else if let Some(arr) = value.get("cookies").and_then(|c| c.as_array()) {
        arr
    } else {
        return Err(LoginError::StudioBadJson);
    };
    let mut out = Vec::new();
    for entry in list {
        let name = entry.get("name").and_then(|n| n.as_str()).unwrap_or("");
        let value_field = entry.get("value").and_then(|v| v.as_str()).unwrap_or("");
        if name.is_empty() {
            continue;
        }
        let expiry = entry
            .get("expirationDate")
            .or_else(|| entry.get("expires"))
            .and_then(|e| match e {
                serde_json::Value::Number(n) => n.as_f64().map(|f| f as i64),
                serde_json::Value::String(s) => s.trim().parse::<f64>().ok().map(|f| f as i64),
                _ => None,
            });
        out.push(LiveCookie {
            name: name.to_string(),
            value: value_field.to_string(),
            domain: entry
                .get("domain")
                .and_then(|d| d.as_str())
                .map(str::to_string),
            path: entry
                .get("path")
                .and_then(|p| p.as_str())
                .map(str::to_string),
            expiry_secs: expiry,
        });
    }
    Ok(out)
}

/// Read one candidate: JSON exports parse, SQLite stores report as encrypted,
/// an in-use file reports as locked.
pub fn read_studio_cookie_file(path: &Path) -> Result<Vec<LiveCookie>, LoginError> {
    let bytes = std::fs::read(path).map_err(|error| match error.kind() {
        ErrorKind::PermissionDenied | ErrorKind::WouldBlock => LoginError::StudioLocked,
        _ => LoginError::StudioLocked,
    })?;
    if bytes.starts_with(SQLITE_MAGIC) {
        return Err(LoginError::StudioEncrypted);
    }
    let text = String::from_utf8(bytes).map_err(|_| LoginError::StudioBadJson)?;
    let value: serde_json::Value =
        serde_json::from_str(&text).map_err(|_| LoginError::StudioBadJson)?;
    studio_cookies_from_json(&value)
}

/// Walk the candidates, take the first store that yields a live session, and
/// persist it under the app data dir.
pub fn import_live_studio_from_roots(
    app_data_dir: &Path,
    appdata: Option<&Path>,
    localappdata: Option<&Path>,
) -> Result<PathBuf, LoginError> {
    let candidates = live_studio_candidates(appdata, localappdata);
    let mut locked = false;
    let mut encrypted = false;
    for candidate in candidates {
        match read_studio_cookie_file(&candidate) {
            Ok(cookies) => match save_cookies_file(app_data_dir, &cookies) {
                Ok(path) => return Ok(path),
                // Store readable but sessionless: keep looking.
                Err(LoginError::NoSessionCookies) => continue,
                Err(other) => return Err(other),
            },
            Err(LoginError::StudioLocked) => locked = true,
            Err(LoginError::StudioEncrypted) => encrypted = true,
            Err(_) => continue,
        }
    }
    if locked {
        return Err(LoginError::StudioLocked);
    }
    if encrypted {
        return Err(LoginError::StudioEncrypted);
    }
    Err(LoginError::StudioNotFound)
}

// ---------------------------------------------------------------------------
// Browser login (watcher state)
// ---------------------------------------------------------------------------

/// Lifecycle of the native browser login attempt. `Failed` carries only the
/// error kind (never a message with paths beyond what LoginError already shows).
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStatus {
    pub state: BrowserState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cookies_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<LoginError>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BrowserState {
    Idle,
    Waiting,
    Saved,
    Failed,
}

impl Default for BrowserStatus {
    fn default() -> Self {
        Self {
            state: BrowserState::Idle,
            cookies_path: None,
            error: None,
        }
    }
}

/// Result of one watcher pass over the webview cookie list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WatchStep {
    /// Keep polling.
    Pending,
    /// Session cookies appeared; the export JSON is ready to persist.
    Ready(Vec<LiveCookie>),
}

/// Pure watcher decision: tiktok-scoped cookies with a live marker complete it.
pub fn watch_step(cookies: &[LiveCookie]) -> WatchStep {
    if has_session_marker(cookies) {
        WatchStep::Ready(
            cookies
                .iter()
                .filter(|c| domain_is_tiktok(c.domain.as_deref()))
                .cloned()
                .collect(),
        )
    } else {
        WatchStep::Pending
    }
}

/// The browser login slot stored in `TikTokLiveState`. The status lives behind an
/// Arc so the watcher thread and the commands share it without borrowing state.
#[derive(Default)]
pub struct BrowserSlot {
    pub status: Arc<Mutex<BrowserStatus>>,
}

/// Convert tauri's webview cookies into our owned shape (one bridge point to
/// `tauri::webview::Cookie`, everything else stays headless-testable).
pub(crate) fn lives_from_webview(cookies: Vec<Cookie<'static>>) -> Vec<LiveCookie> {
    cookies.iter().map(live_from_cookie).collect()
}

/// Whether the login window should drive the page's QR panel. Anything that is not
/// an explicit `qr` keeps the plain login page, so existing callers are unaffected.
pub(crate) fn mode_requests_qr(mode: Option<&str>) -> bool {
    mode.map(str::trim)
        .is_some_and(|value| value.eq_ignore_ascii_case("qr"))
}

// ---------------------------------------------------------------------------
// Tauri commands
// ---------------------------------------------------------------------------

/// Shared, poison-tolerant lock for the login slots in `TikTokLiveState`.
pub(crate) fn lock_slot<T>(slot: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    slot.lock().unwrap_or_else(|error| error.into_inner())
}

/// App data dir or a clean error kind.
pub(crate) fn app_data_dir(app: &tauri::AppHandle) -> Result<PathBuf, LoginError> {
    use tauri::Manager;
    app.path()
        .app_data_dir()
        .map_err(|_| LoginError::NoAppDataDir)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrStartResponse {
    /// Base64 PNG payload (data URL assembled by the UI; not logged).
    pub image_base64: String,
    pub status: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QrPollResponse {
    /// waiting | scanned | confirmed | cancelled
    pub status: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cookies_path: Option<String>,
}

/// Fetch a QR ticket and keep the session in shared state (replacing any
/// previous one). Only the PNG payload and a status cross to the frontend.
#[tauri::command]
pub async fn tiktok_qr_start(
    state: tauri::State<'_, super::TikTokLiveState>,
    app: tauri::AppHandle,
) -> Result<QrStartResponse, super::TikTokLiveError> {
    let _ = app_data_dir(&app)?;
    let session = QrSession::start().await?;
    let response = QrStartResponse {
        image_base64: session.image_base64().to_string(),
        status: "waiting",
    };
    let previous = lock_slot(&state.qr).replace(session);
    if let Some(previous) = previous {
        previous.cancel();
    }
    Ok(response)
}

/// Poll the active QR session. On success writes cookies.json in the app data
/// dir and returns its path; terminal states clear the slot.
#[tauri::command]
pub async fn tiktok_qr_poll(
    state: tauri::State<'_, super::TikTokLiveState>,
    app: tauri::AppHandle,
) -> Result<QrPollResponse, super::TikTokLiveError> {
    let dir = app_data_dir(&app)?;
    let session = lock_slot(&state.qr).clone();
    let Some(session) = session else {
        return Err(super::TikTokLiveError::from(LoginError::NoQrSession));
    };
    match session.poll(&dir).await {
        Ok((QrStatus::Confirmed, Some(path))) => {
            *lock_slot(&state.qr) = None;
            Ok(QrPollResponse {
                status: "confirmed",
                cookies_path: Some(path.display().to_string()),
            })
        }
        Ok((QrStatus::Confirmed, None)) => Err(super::TikTokLiveError::from(LoginError::Malformed)),
        Ok((QrStatus::Waiting, _)) => Ok(QrPollResponse {
            status: "waiting",
            cookies_path: None,
        }),
        Ok((QrStatus::Scanned, _)) => Ok(QrPollResponse {
            status: "scanned",
            cookies_path: None,
        }),
        Err(error) => {
            if matches!(
                error,
                LoginError::QrExpired | LoginError::QrDenied | LoginError::Cancelled
            ) {
                *lock_slot(&state.qr) = None;
            }
            Err(super::TikTokLiveError::from(error))
        }
    }
}

/// Abandon the active QR session. Idempotent: cancelling without one succeeds.
#[tauri::command]
pub async fn tiktok_qr_cancel(
    state: tauri::State<'_, super::TikTokLiveState>,
) -> Result<QrPollResponse, super::TikTokLiveError> {
    let previous = lock_slot(&state.qr).take();
    if let Some(previous) = previous {
        previous.cancel();
    }
    Ok(QrPollResponse {
        status: "cancelled",
        cookies_path: None,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResponse {
    pub cookies_path: String,
    pub cookie_count: usize,
    /// Which session marker the saved file carries. Non-secret metadata.
    pub session_marker: &'static str,
}

/// Scan the standard TikTok LIVE Studio folders and copy the session into the
/// app data cookies.json.
#[tauri::command]
pub async fn tiktok_import_live_studio(
    app: tauri::AppHandle,
) -> Result<ImportResponse, super::TikTokLiveError> {
    let dir = app_data_dir(&app)?;
    let path = import_live_studio_from_roots(
        &dir,
        std::env::var_os("APPDATA").as_ref().map(Path::new),
        std::env::var_os("LOCALAPPDATA").as_ref().map(Path::new),
    )?;
    let session = TikTokSession::load_file(&path)
        .map_err(|_| super::TikTokLiveError::from(LoginError::NoSessionCookies))?;
    Ok(ImportResponse {
        cookies_path: path.display().to_string(),
        cookie_count: session.cookie_count(),
        session_marker: session.session_marker(),
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserStartResponse {
    pub state: BrowserState,
}

/// Open the native WebView2 window at the official login page and start the
/// watcher thread. Re-invoking while waiting is harmless: the existing window
/// is focused and the same watcher keeps running.
///
/// With `mode = "qr"` the same window is used for the QR flow: the helper script
/// opens the page's own QR panel (the only one that works, see `QR_SWITCH_JS`) while
/// the watcher keeps saving cookies once the phone confirms the session.
#[tauri::command]
pub async fn tiktok_browser_login_start(
    app: tauri::AppHandle,
    state: tauri::State<'_, super::TikTokLiveState>,
    mode: Option<String>,
) -> Result<BrowserStartResponse, super::TikTokLiveError> {
    use tauri::Manager;
    let dir = app_data_dir(&app)?;
    let wants_qr = mode_requests_qr(mode.as_deref());

    // Reset the slot and hand the watcher its own handle to it.
    let status_slot = {
        let guard = lock_slot(&state.browser);
        Arc::clone(&guard.status)
    };
    let set_status = move |state_value: BrowserState,
                           cookies_path: Option<String>,
                           error: Option<LoginError>| {
        let mut guard = status_slot.lock().unwrap_or_else(|e| e.into_inner());
        guard.state = state_value;
        guard.cookies_path = cookies_path;
        guard.error = error;
    };
    set_status(BrowserState::Waiting, None, None);

    let url: Url = BROWSER_LOGIN_URL
        .parse()
        .map_err(|_| LoginError::BrowserWindow)?;
    let window = match tauri::WebviewWindowBuilder::new(
        &app,
        BROWSER_WINDOW_LABEL,
        tauri::WebviewUrl::External(url),
    )
    .title("Iniciar sesión en TikTok — AFK Live Desk")
    .inner_size(980.0, 780.0)
    .min_inner_size(640.0, 480.0)
    .resizable(true)
    .focused(true)
    .on_document_title_changed(|window, title| {
        let _ = window.set_title(&title);
    })
    .build()
    {
        Ok(window) => window,
        Err(_) => {
            set_status(BrowserState::Failed, None, Some(LoginError::BrowserWindow));
            return Err(super::TikTokLiveError::from(LoginError::BrowserWindow));
        }
    };
    let _ = window.set_focus();

    // Watch from a dedicated thread: tauri's cookie() deadlocks inside commands
    // and event handlers on Windows (documented WebView2 issue).
    let watcher_app = app.clone();
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut round: u32 = 0;
        loop {
            std::thread::sleep(Duration::from_millis(1500));
            let Some(window) = watcher_app.get_webview_window(BROWSER_WINDOW_LABEL) else {
                set_status(BrowserState::Failed, None, Some(LoginError::BrowserClosed));
                return;
            };
            round += 1;
            if wants_qr && round <= QR_INJECT_ROUNDS {
                // Rust-side eval runs as trusted script, so the page CSP does not
                // reject it. Errors stay silent: the QR panel is also selectable by
                // hand in that window, and the cookie watcher is what matters.
                let _ = window.eval(QR_SWITCH_JS);
            }
            let cookies = match window.cookies() {
                Ok(cookies) => lives_from_webview(cookies),
                Err(_) => Vec::new(),
            };
            if let WatchStep::Ready(live) = watch_step(&cookies) {
                match save_cookies_file(&dir, &live) {
                    Ok(path) => {
                        set_status(BrowserState::Saved, Some(path.display().to_string()), None);
                        let app_for_close = watcher_app.clone();
                        let _ = watcher_app.run_on_main_thread(move || {
                            if let Some(window) =
                                app_for_close.get_webview_window(BROWSER_WINDOW_LABEL)
                            {
                                let _ = window.close();
                            }
                        });
                        return;
                    }
                    Err(error) => {
                        set_status(BrowserState::Failed, None, Some(error));
                        return;
                    }
                }
            }
            if started.elapsed() > BROWSER_WATCH_TIMEOUT {
                set_status(BrowserState::Failed, None, Some(LoginError::BrowserTimeout));
                let app_for_close = watcher_app.clone();
                let _ = watcher_app.run_on_main_thread(move || {
                    if let Some(window) = app_for_close.get_webview_window(BROWSER_WINDOW_LABEL) {
                        let _ = window.close();
                    }
                });
                return;
            }
        }
    });

    Ok(BrowserStartResponse {
        state: BrowserState::Waiting,
    })
}

/// Poll the outcome of the browser login (the dashboard bridge has no event
/// channel, so the UI reads this every couple of seconds while waiting).
#[tauri::command]
pub async fn tiktok_browser_login_status(
    state: tauri::State<'_, super::TikTokLiveState>,
) -> Result<BrowserStatus, super::TikTokLiveError> {
    let slot = Arc::clone(&lock_slot(&state.browser).status);
    let guard = slot.lock().unwrap_or_else(|error| error.into_inner());
    Ok(guard.clone())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    fn cookie(name: &str, value: &str, domain: &str) -> LiveCookie {
        LiveCookie {
            name: name.to_string(),
            value: value.to_string(),
            domain: Some(domain.to_string()),
            path: Some("/".to_string()),
            expiry_secs: None,
        }
    }

    #[test]
    fn qr_mode_is_explicit_and_case_insensitive() {
        assert!(mode_requests_qr(Some("qr")));
        assert!(mode_requests_qr(Some("  QR  ")));
        assert!(!mode_requests_qr(Some("password")));
        assert!(!mode_requests_qr(Some("")));
        assert!(!mode_requests_qr(None));
    }

    /// The injected helper only drives the page's own control: it must not touch
    /// cookie material, must bound its retries and must carry no URL of its own.
    #[test]
    fn qr_helper_script_stays_inside_the_page() {
        let script = QR_SWITCH_JS;
        for forbidden in [
            "document.cookie",
            "sessionid",
            "sid_tt",
            "fetch(",
            "XMLHttpRequest",
            "localStorage",
            "tiktok.com",
            "https://",
        ] {
            assert!(
                !script.contains(forbidden),
                "the QR helper must not use {forbidden}"
            );
        }
        assert!(script.contains("querySelectorAll"));
        assert!(script.contains("__afklivedeskQr"));
        assert!(script.contains("tries >= 8"));
        assert!(script.len() < 4096, "helper script grew past its budget");
    }

    #[test]
    fn qr_failures_keep_the_real_reason() {
        // Measured: get_qrcode answers HTTP 500 with the plain text
        // "service discovery failure", never JSON. That must not look like a network
        // outage.
        let gateway = classify_failed_login(500, None, "service discovery failure");
        assert!(matches!(
            gateway,
            LoginError::Http {
                status: 500,
                stage: "qr_login",
                ..
            }
        ));
        assert!(gateway.to_string().contains("service discovery"));

        // Measured: the alternate passport host answers with a captcha challenge.
        let captcha = serde_json::json!({
            "captcha": "blob",
            "description": "scan the captcha at https://verify-center.example/x",
            "error_code": 7
        });
        let err = classify_failed_login(200, Some(&captcha), "");
        assert!(matches!(err, LoginError::Challenge { .. }));

        // A JSON rejection keeps its code.
        let rejected = serde_json::json!({"message": "error", "data": {"error_code": 7}});
        let err = classify_failed_login(200, Some(&rejected), "");
        assert!(matches!(err, LoginError::Api { code: 7, .. }));
    }

    #[test]
    fn qr_errors_never_carry_urls_or_ticket_material() {
        let body = serde_json::json!({
            "message": "error",
            "description": "verify at https://verify-center.example/get?ticket=TICKET-SECRET",
            "captcha": "blob"
        });
        let text = classify_failed_login(200, Some(&body), "").to_string();
        assert!(!text.contains("http"), "url leaked: {text}");
        assert!(!text.contains("TICKET-SECRET"), "ticket leaked: {text}");
        assert!(text.contains("verify"), "reason lost: {text}");
    }

    #[test]
    fn parse_qr_ticket_accepts_full_and_minimal_shapes() {
        let full = serde_json::json!({
            "message": "success",
            "data": { "qrcode": "iVBOR  w0=", "uuid": "u-1", "verify_ticket": "v-1" }
        });
        let ticket = parse_qr_ticket(&full).expect("ticket");
        assert_eq!(ticket.uuid, "u-1");
        assert_eq!(ticket.verify_ticket.as_deref(), Some("v-1"));
        assert_eq!(ticket.image_base64, "iVBORw0=");

        let minimal = serde_json::json!({ "data": { "qrcode": "AA", "uuid": "u-2" } });
        let ticket = parse_qr_ticket(&minimal).expect("minimal ticket");
        assert_eq!(ticket.verify_ticket, None);
    }

    #[test]
    fn parse_qr_ticket_rejects_error_messages_and_missing_fields() {
        let denied = serde_json::json!({ "message": "invalid_service", "error_code": 7 });
        let err = parse_qr_ticket(&denied).unwrap_err();
        assert!(matches!(err, LoginError::Api { code: 7, .. }));

        let no_uuid = serde_json::json!({ "data": { "qrcode": "AA" } });
        assert!(matches!(
            parse_qr_ticket(&no_uuid).unwrap_err(),
            LoginError::Malformed
        ));
    }

    #[test]
    fn parse_qr_status_maps_every_well_known_value() {
        let cases = [
            ("unknown", QrStatus::Waiting),
            ("new", QrStatus::Waiting),
            ("scanned", QrStatus::Scanned),
            ("CONFIRMED", QrStatus::Confirmed),
        ];
        for (raw, expected) in cases {
            let body = serde_json::json!({ "data": { "status": raw } });
            assert_eq!(parse_qr_status(&body).unwrap(), expected, "for {raw}");
        }
        for terminal in ["expired"] {
            let body = serde_json::json!({ "data": { "status": terminal } });
            assert!(matches!(
                parse_qr_status(&body).unwrap_err(),
                LoginError::QrExpired
            ));
        }
        for denied in ["denied", "canceled", "refused"] {
            let body = serde_json::json!({ "data": { "status": denied } });
            assert!(matches!(
                parse_qr_status(&body).unwrap_err(),
                LoginError::QrDenied
            ));
        }
        let weird = serde_json::json!({ "data": { "status": "quantum" } });
        assert!(matches!(
            parse_qr_status(&weird).unwrap_err(),
            LoginError::Malformed
        ));
    }

    #[test]
    fn qr_urls_and_bodies_carry_the_ticket_fields() {
        let ticket = QrTicket {
            image_base64: "AA".to_string(),
            uuid: "tok en/+".to_string(),
            verify_ticket: Some("verify/1".to_string()),
        };
        let poll = build_qr_poll_url(&ticket).expect("poll url");
        assert!(poll.as_str().starts_with(CHECK_QRCONNECT_URL));
        let query: Vec<(String, String)> = poll.query_pairs().into_owned().collect();
        assert!(query.iter().any(|(k, v)| k == "token" && v == "tok en/+"));
        assert!(query
            .iter()
            .any(|(k, v)| k == "verify_ticket" && v == "verify/1"));
        assert!(query.iter().any(|(k, _)| k == "aid"));

        let login_url = build_qr_login_url().expect("login url");
        assert!(login_url.as_str().starts_with(QRCODE_LOGIN_URL));

        let body = build_qr_login_body(&ticket);
        assert_eq!(body["token"], "tok en/+");
        assert_eq!(body["verify_ticket"], "verify/1");
    }

    #[test]
    fn stale_qr_tickets_expire() {
        assert!(!is_qr_stale(QR_TICKET_TTL - Duration::from_secs(1)));
        assert!(is_qr_stale(QR_TICKET_TTL + Duration::from_secs(1)));
    }

    #[test]
    fn export_keeps_only_live_tiktok_cookies() {
        let cookies = vec![
            cookie("sessionid", "SECRET", ".tiktok.com"),
            cookie("ttwid", "wide", "tiktok.com"),
            cookie("sid_tt", "live", "www.tiktok.com"),
            cookie("junk", "x", "example.com"),
            cookie("oldie", "y", ".tiktok.com"),
        ];
        let mut expired = cookie("oldie", "y", ".tiktok.com");
        expired.expiry_secs = Some(100);
        let cookies = {
            let mut list: Vec<LiveCookie> =
                cookies.into_iter().filter(|c| c.name != "oldie").collect();
            list.push(expired);
            list
        };
        assert!(has_session_marker(&cookies));
        let export = cookies_to_export(&cookies, 1_000);
        let saved = export["cookies"].as_array().expect("array");
        let names: Vec<&str> = saved.iter().map(|c| c["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["sessionid", "ttwid", "sid_tt"]);
        assert!(saved[0]["expirationDate"].is_null());
        assert_eq!(saved[2]["domain"], "www.tiktok.com");
    }

    #[test]
    fn session_marker_requires_tiktok_domain_and_value() {
        assert!(!has_session_marker(&[cookie(
            "sessionid",
            "  ",
            ".tiktok.com"
        )]));
        assert!(!has_session_marker(&[cookie(
            "sessionid",
            "ok",
            "example.com"
        )]));
        assert!(has_session_marker(&[cookie(
            "sid_tt",
            "ok",
            "webcast.tiktok.com"
        )]));
        assert!(
            !has_session_marker(&[cookie("sessionid", "ok", "www.tiktok.com")]),
            "host-only www marker cannot reach webcast"
        );
        let mut expired = cookie("sessionid", "ok", ".tiktok.com");
        expired.expiry_secs = Some(100);
        assert!(!has_session_marker(&[expired]));
    }

    #[test]
    fn saved_file_round_trips_through_the_session_loader() {
        let dir = std::env::temp_dir().join(format!("afklivedesk-login-{}", std::process::id()));
        let cookies = vec![
            cookie("sessionid", "S3CRET", ".tiktok.com"),
            cookie("ttwid", "wide", "tiktok.com"),
        ];
        let path = save_cookies_file(&dir, &cookies).expect("saved");
        let session = TikTokSession::load_file(&path).expect("loadable by auth");
        assert_eq!(session.cookie_count(), 2);
        assert_eq!(session.session_marker(), "sessionid");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_refuses_sessionless_cookie_lists() {
        let dir = std::env::temp_dir().join(format!("afklivedesk-login-none-{}", std::process::id()));
        let err = save_cookies_file(&dir, &[cookie("ttwid", "w", ".tiktok.com")]).unwrap_err();
        assert!(matches!(err, LoginError::NoSessionCookies));
        assert!(!dir.join("cookies.json").exists());
        let www_only = save_cookies_file(&dir, &[cookie("sessionid", "s", "www.tiktok.com")])
            .expect_err("www-only session must not be saved");
        assert!(matches!(www_only, LoginError::NoSessionCookies));
        let mut expired = cookie("sessionid", "s", ".tiktok.com");
        expired.expiry_secs = Some(100);
        let expired_err = save_cookies_file(&dir, &[expired]).expect_err("expired session");
        assert!(matches!(expired_err, LoginError::NoSessionCookies));
        assert!(!dir.join("cookies.json").exists());
    }

    #[test]
    fn write_errors_do_not_echo_the_absolute_path() {
        let dir = std::env::temp_dir().join(format!(
            "afklivedesk-login-path-test-{}",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&dir);
        std::fs::write(&dir, "blocks directory creation").unwrap();
        let cookies = vec![
            cookie("sessionid", "s", ".tiktok.com"),
            cookie("ttwid", "w", ".tiktok.com"),
        ];
        let error = save_cookies_file(&dir, &cookies).expect_err("cannot use a file as a folder");
        let json = serde_json::to_string(&error).unwrap();
        assert!(json.contains("cookies.json"));
        assert!(!json.contains(&dir.display().to_string()));
        assert!(!json.contains("afklivedesk-login-path-test"));
        let _ = std::fs::remove_file(&dir);
    }

    #[test]
    fn save_replaces_existing_file_atomically_without_temp_leftovers() {
        let dir =
            std::env::temp_dir().join(format!("afklivedesk-login-atomic-{}", std::process::id()));
        let first = vec![
            cookie("sessionid", "first-secret", ".tiktok.com"),
            cookie("ttwid", "wide", "tiktok.com"),
        ];
        let second = vec![
            cookie("sid_tt", "second-secret", ".tiktok.com"),
            cookie("ttwid", "wide", "tiktok.com"),
            cookie("msToken", "token", ".tiktok.com"),
        ];
        let path = save_cookies_file(&dir, &first).expect("first save");
        save_cookies_file(&dir, &second).expect("overwrite");
        let session = TikTokSession::load_file(&path).expect("loadable after overwrite");
        assert_eq!(session.session_marker(), "sid_tt");
        assert_eq!(session.cookie_count(), 3);
        let leftover: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|entry| entry.ok())
            .map(|entry| entry.file_name().to_string_lossy().to_string())
            .filter(|name| name.ends_with(".tmp"))
            .collect();
        assert!(leftover.is_empty(), "temporary files must be cleaned up");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn studio_candidates_prefer_json_and_are_ordered() {
        let root = std::env::temp_dir().join(format!("afklivedesk-studio-{}", std::process::id()));
        let local = root.join("Local");
        let roaming = root.join("Roam");
        let json = local.join("TikTok LIVE Studio").join("cookies.json");
        std::fs::create_dir_all(json.parent().unwrap()).unwrap();
        std::fs::write(&json, b"{\"cookies\":[]}").unwrap();
        let sqlite = local
            .join("TikTok LIVE Studio")
            .join("User data\\Default\\Network");
        std::fs::create_dir_all(&sqlite).unwrap();
        std::fs::write(sqlite.join("Cookies"), SQLITE_MAGIC).unwrap();

        let found = live_studio_candidates(Some(&roaming), Some(&local));
        assert_eq!(found.first().expect("json first"), &json);
        assert_eq!(found.len(), 2);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn studio_read_classifies_sqlite_and_bad_json() {
        let dir = std::env::temp_dir().join(format!("afklivedesk-sniff-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let sqlite = dir.join("Cookies");
        std::fs::write(&sqlite, SQLITE_MAGIC).unwrap();
        assert!(matches!(
            read_studio_cookie_file(&sqlite).unwrap_err(),
            LoginError::StudioEncrypted
        ));
        let junk = dir.join("cookies.json");
        std::fs::write(&junk, b"totamente-no-json").unwrap();
        assert!(matches!(
            read_studio_cookie_file(&junk).unwrap_err(),
            LoginError::StudioBadJson
        ));
        let bare = dir.join("bare.json");
        std::fs::write(
            &bare,
            br#"[{"name":"sessionid","value":"S","domain":".tiktok.com","path":"/"}]"#,
        )
        .unwrap();
        let parsed = read_studio_cookie_file(&bare).expect("bare array");
        assert_eq!(parsed[0].name, "sessionid");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn studio_import_prefers_working_store_and_reports_absence() {
        let base = std::env::temp_dir().join(format!("afklivedesk-import-{}", std::process::id()));
        let app_data = base.join("appdata-out");
        let local = base.join("local");
        let store = local.join("TikTok LIVE Studio");
        std::fs::create_dir_all(&store).unwrap();
        // First candidate is unusable JSON, second carries a real session.
        std::fs::write(store.join("cookies.json"), b"nope").unwrap();
        std::fs::create_dir_all(store.join("storage")).unwrap();
        std::fs::write(
            store.join("storage").join("cookies.json"),
            br#"{"cookies":[{"name":"sid_tt","value":"V","domain":".tiktok.com","path":"/"}]}"#,
        )
        .unwrap();

        let path = import_live_studio_from_roots(&app_data, None, Some(&local)).expect("imported");
        assert!(path.ends_with("cookies.json"));
        let session = TikTokSession::load_file(&path).expect("reloaded");
        assert_eq!(session.session_marker(), "sid_tt");
        assert_eq!(session.cookie_count(), 1);
        let _ = std::fs::remove_dir_all(&base);

        let empty = base.join("nothing");
        let err =
            import_live_studio_from_roots(&empty, None, Some(&base.join("absent"))).unwrap_err();
        assert!(matches!(err, LoginError::StudioNotFound));
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn watch_step_needs_a_live_session_cookie() {
        assert_eq!(
            watch_step(&[cookie("msToken", "x", ".tiktok.com")]),
            WatchStep::Pending
        );
        match watch_step(&[
            cookie("sessionid", "S", ".tiktok.com"),
            cookie("noise", "n", "example.com"),
        ]) {
            WatchStep::Ready(list) => {
                assert_eq!(list.len(), 1);
                assert_eq!(list[0].name, "sessionid");
            }
            other => panic!("expected ready, got {other:?}"),
        }
    }

    #[test]
    fn parse_set_cookie_lines_extracts_session_cookies() {
        let lines = [
            "sessionid=SECRET; Path=/; Domain=.tiktok.com; HttpOnly; Secure",
            "sid_tt=SECRET2; Path=/; Domain=.tiktok.com; Expires=Wed, 21 Oct 2099 07:28:00 GMT",
            "not-a-cookie",
        ];
        let cookies = parse_set_cookie_lines(lines.iter().copied());
        assert_eq!(cookies.len(), 2);
        assert!(has_session_marker(&cookies));
        assert_eq!(cookies[0].expiry_secs, None);
        assert!(cookies[1].expiry_secs.unwrap() > 1_700_000_000);
    }

    #[test]
    fn browser_status_wire_shape_is_camel_case_and_leak_free() {
        let saved = BrowserStatus {
            state: BrowserState::Saved,
            cookies_path: Some("C:\\appdata\\cookies.json".to_string()),
            error: None,
        };
        let json = serde_json::to_value(&saved).expect("serializable");
        assert_eq!(json["state"], "saved");
        assert_eq!(json["cookiesPath"], "C:\\appdata\\cookies.json");
        assert!(json.get("error").is_none());

        let failed = BrowserStatus {
            state: BrowserState::Failed,
            cookies_path: None,
            error: Some(LoginError::StudioLocked),
        };
        let json = serde_json::to_value(&failed).expect("serializable");
        assert_eq!(json["error"]["kind"], "studio_locked");
        // Error text mentions no secrets by construction; assert it at least
        // keeps the stable kind tag the UI switches on.
        assert!(!json["error"].to_string().contains("SECRET"));
    }

    #[test]
    fn login_errors_serialise_with_snake_case_kinds() {
        for (error, kind) in [
            (LoginError::QrExpired, "qr_expired"),
            (LoginError::QrDenied, "qr_denied"),
            (LoginError::Cancelled, "cancelled"),
            (LoginError::NoQrSession, "no_qr_session"),
            (LoginError::NoSessionCookies, "no_session_cookies"),
            (LoginError::StudioNotFound, "studio_not_found"),
            (LoginError::BrowserTimeout, "browser_timeout"),
        ] {
            let json = serde_json::to_value(&error).expect("serializable");
            assert_eq!(json["kind"], kind, "for {error}");
        }
    }

    #[test]
    fn qr_session_debug_never_shows_the_ticket() {
        // Build an inner directly (no network) to inspect Debug redaction.
        let jar = Arc::new(Jar::default());
        let client = reqwest::Client::builder()
            .cookie_store(true)
            .cookie_provider(Arc::clone(&jar))
            .build()
            .unwrap();
        let session = QrSession {
            inner: Arc::new(QrSessionInner {
                client,
                ticket: QrTicket {
                    image_base64: "IMAGEDATA".to_string(),
                    uuid: "TICKETUUID".to_string(),
                    verify_ticket: Some("TICKETVERIFY".to_string()),
                },
                created: Instant::now(),
                cancelled: Arc::new(AtomicBool::new(false)),
            }),
        };
        let debug = format!("{session:?}");
        assert!(!debug.contains("IMAGEDATA"));
        assert!(!debug.contains("TICKETUUID"));
        assert!(!debug.contains("TICKETVERIFY"));
    }
}
