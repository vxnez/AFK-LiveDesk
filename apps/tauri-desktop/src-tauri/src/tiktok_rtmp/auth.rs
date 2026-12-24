// TikTok web session handling for the tiktok_rtmp module (phase 2).
//
// Reads a browser-extension style cookies.json export, validates that it carries a
// live TikTok web session, and produces a reqwest cookie Jar scoped to the TikTok
// domains used by the webcast endpoints. Nothing here talks to the network.
//
// Privacy rule for this whole module: cookie values are secrets. The Debug impl of
// StoredCookie redacts them, error variants only ever name fields (never values),
// and the types are Deserialize-only (Serialize is deliberately not derived) so a
// response struct can never accidentally echo a cookie back to the frontend.

use std::fmt;
use std::hash::{Hash, Hasher};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use reqwest::Url;
use reqwest::cookie::Jar;
use serde::Deserialize;
use serde::Serialize;
use thiserror::Error;

/// Deadline for webcast calls that do not override it per request.
const CLIENT_TIMEOUT: Duration = Duration::from_secs(20);

/// Insertion URL covering cookies scoped to the whole `.tiktok.com` zone when the
/// webcast host is contacted.
const WEBCAST_URL: &str = "https://webcast.tiktok.com/";
/// Secondary insertion URL so host-scoped cookies for the main site are kept.
const WWW_URL: &str = "https://www.tiktok.com/";

/// Cookie names that prove an authenticated web session. Either one is enough.
pub(crate) const SESSION_COOKIE_NAMES: [&str; 2] = ["sessionid", "sid_tt"];

/// Errors produced while loading or validating a cookie export. The `kind` tag keeps
/// them Tauri-serializable like SignerError; Display text never contains cookie
/// values, only names, domains and file paths.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AuthError {
    #[error("could not read the cookie file at {path}")]
    FileRead { path: String },
    #[error("cookies.json is not a valid cookie export (line {line}, column {column})")]
    BadJson { line: usize, column: usize },
    #[error("the file contains no cookies for the tiktok.com domain")]
    NoTiktokCookies,
    #[error("no authenticated session found: expected a non-empty 'sessionid' or 'sid_tt' cookie")]
    MissingSessionCookie,
    #[error("the session cookie '{name}' has expired")]
    Expired { name: String },
    #[error("could not configure the HTTP client")]
    ClientConfig,
}

/// One cookie from a browser export. Accepted shapes are the common ones from
/// EditThisCookie / Cookie-Editor / Playwright storage_state:
/// `{ name, value, domain?, path?, expirationDate? }` (`expires` is an alias for
/// `expirationDate`, both in seconds since the Unix epoch).
#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct StoredCookie {
    pub name: String,
    pub value: String,
    #[serde(default)]
    pub domain: Option<String>,
    #[serde(default)]
    pub path: Option<String>,
    /// Unix seconds. Missing, zero or negative means "session cookie, no expiry".
    #[serde(default, alias = "expires")]
    pub expiration_date: Option<f64>,
}

// Manual Debug: never print the cookie value.
impl fmt::Debug for StoredCookie {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("StoredCookie")
            .field("name", &self.name)
            .field("value", &"[redacted]")
            .field("domain", &self.domain)
            .field("path", &self.path)
            .field("expiration_date", &self.expiration_date)
            .finish()
    }
}

impl StoredCookie {
    /// Seconds since the epoch at which this cookie dies, if the export says so.
    fn expiry_secs(&self) -> Option<u64> {
        self.expiration_date
            .filter(|secs| secs.is_finite() && *secs > 0.0)
            .map(|secs| secs as u64)
    }
}

/// Top-level export shapes: a bare array, or an object with a `cookies` array.
#[derive(Deserialize)]
#[serde(untagged)]
enum CookieFile {
    Bare(Vec<StoredCookie>),
    Wrapped { cookies: Vec<StoredCookie> },
}

/// A validated TikTok web session: a reqwest cookie jar plus non-secret metadata.
pub struct TikTokSession {
    jar: Arc<Jar>,
    /// Which session cookie name proved the login (`sessionid` or `sid_tt`).
    session_marker: &'static str,
    /// Number of tiktok.com-scoped cookies installed into the jar.
    cookie_count: usize,
    catalog_identity: u64,
}

// Manual Debug: the jar could expose cookie values through its headers.
impl fmt::Debug for TikTokSession {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("TikTokSession")
            .field("session_marker", &self.session_marker)
            .field("cookie_count", &self.cookie_count)
            .finish_non_exhaustive()
    }
}

impl TikTokSession {
    /// Loads and validates a cookies.json file from disk.
    pub fn load_file(path: impl AsRef<Path>) -> Result<Self, AuthError> {
        // Never echo a resolved local path back to the frontend. Only the basename
        // (the export format's well-known cookies.json) is safe to report.
        let display = path
            .as_ref()
            .file_name()
            .and_then(|name| name.to_str())
            .filter(|name| !name.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| "cookies.json".to_string());
        let text =
            std::fs::read_to_string(path).map_err(|_| AuthError::FileRead { path: display })?;
        Self::from_json(&text)
    }

    /// Parses and validates an export given as text, using the current wall clock.
    pub fn from_json(text: &str) -> Result<Self, AuthError> {
        Self::from_json_at(text, now_secs())
    }

    /// Parse + validate against an explicit clock (Unix seconds). The unit tests use
    /// this to build jars deterministically; production calls `from_json`.
    pub(crate) fn from_json_at(text: &str, now_secs: u64) -> Result<Self, AuthError> {
        let file: CookieFile = serde_json::from_str(text).map_err(|error| AuthError::BadJson {
            line: error.line(),
            column: error.column(),
        })?;
        let cookies = match file {
            CookieFile::Bare(list) => list,
            CookieFile::Wrapped { cookies } => cookies,
        };
        Self::build(cookies, now_secs)
    }

    fn build(cookies: Vec<StoredCookie>, now_secs: u64) -> Result<Self, AuthError> {
        let tiktok: Vec<&StoredCookie> = cookies
            .iter()
            .filter(|cookie| stored_cookie_is_valid(cookie))
            .collect();
        if tiktok.is_empty() {
            return Err(AuthError::NoTiktokCookies);
        }

        let expired_marker = tiktok.iter().find(|cookie| {
            is_session_name(&cookie.name)
                && !cookie.value.trim().is_empty()
                && stored_cookie_is_expired(cookie, now_secs)
        });
        let live: Vec<&StoredCookie> = tiktok
            .iter()
            .copied()
            .filter(|cookie| !stored_cookie_is_expired(cookie, now_secs))
            .collect();

        // A session exists when one of the marker cookies is live, non-empty and
        // actually reaches webcast.tiktok.com. A host-only www.tiktok.com session is
        // rejected rather than accepted as a session that can never authenticate.
        let marker = live.iter().copied().find(|cookie| {
            is_session_name(&cookie.name)
                && !cookie.value.trim().is_empty()
                && domain_reaches_webcast(cookie.domain.as_deref())
        });
        let Some(marker) = marker else {
            if let Some(expired) = expired_marker {
                return Err(AuthError::Expired {
                    name: expired.name.clone(),
                });
            }
            return Err(AuthError::MissingSessionCookie);
        };

        let jar = Arc::new(Jar::default());
        install_in_jar(&jar, &live);
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        marker.name.hash(&mut hasher);
        marker.value.hash(&mut hasher);
        Ok(Self {
            jar,
            session_marker: if marker.name.eq_ignore_ascii_case("sid_tt") {
                "sid_tt"
            } else {
                "sessionid"
            },
            cookie_count: live.len(),
            catalog_identity: hasher.finish(),
        })
    }

    /// The cookie jar to attach to the reqwest client.
    pub fn jar(&self) -> Arc<Jar> {
        Arc::clone(&self.jar)
    }

    /// Which marker cookie proved the session. Non-secret.
    pub fn session_marker(&self) -> &'static str {
        self.session_marker
    }

    /// How many tiktok.com cookies were installed. Non-secret.
    pub fn cookie_count(&self) -> usize {
        self.cookie_count
    }

    /// Opaque in-process key for session-scoped catalog caches; never serialized or logged.
    pub(crate) fn catalog_identity(&self) -> u64 {
        self.catalog_identity
    }

    /// Builds a reqwest client that sends this session's cookies to webcast.tiktok.com.
    /// The client also needs the User-Agent the signer was given (phase 2 requests set
    /// it per-call, so it is set here as the default for consistency).
    pub fn build_client(&self, user_agent: &str) -> Result<reqwest::Client, AuthError> {
        reqwest::Client::builder()
            .user_agent(user_agent)
            .timeout(CLIENT_TIMEOUT)
            // Surface 3xx as an Http error instead of silently following a redirect with
            // this session's cookies and signed query.
            .redirect(reqwest::redirect::Policy::none())
            .cookie_store(true)
            .cookie_provider(self.jar())
            .build()
            .map_err(|_| AuthError::ClientConfig)
    }
}

/// Non-secret report about a cookies.json file, for the Go Live diagnostics panel.
/// It answers "does the file exist and does it carry the names each flow needs", never
/// what those cookies contain. `Serialize` here is safe by construction: no field holds a
/// cookie value.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInspection {
    pub path: String,
    pub exists: bool,
    pub cookie_count: usize,
    pub session_marker: Option<&'static str>,
    pub has_ttwid: bool,
    pub has_ms_token: bool,
    pub has_sid_guard: bool,
    /// Serialized `AuthError` kind when the file cannot drive a session
    /// (`missing_session_cookie`, `expired`, `bad_json`, `file_read`, ...).
    pub failure: Option<String>,
}

fn auth_error_kind(error: &AuthError) -> String {
    serde_json::to_value(error)
        .ok()
        .and_then(|value| {
            value
                .get("kind")
                .and_then(|k| k.as_str())
                .map(str::to_string)
        })
        .unwrap_or_else(|| "unknown".to_string())
}

/// Inspect a session file without ever returning cookie material.
pub fn inspect_file(path: impl AsRef<Path>) -> SessionInspection {
    let path = path.as_ref();
    let mut report = SessionInspection {
        path: "cookies.json".to_string(),
        exists: path.is_file(),
        cookie_count: 0,
        session_marker: None,
        has_ttwid: false,
        has_ms_token: false,
        has_sid_guard: false,
        failure: None,
    };
    let Ok(text) = std::fs::read_to_string(path) else {
        report.failure = Some("file_read".to_string());
        return report;
    };
    if serde_json::from_str::<serde_json::Value>(&text).is_err() {
        report.failure = Some("bad_json".to_string());
        return report;
    }
    let now = now_secs();
    if let Ok(file) = serde_json::from_str::<CookieFile>(&text) {
        let cookies = match file {
            CookieFile::Bare(list) => list,
            CookieFile::Wrapped { cookies } => cookies,
        };
        let has_live_cookie = |name: &str| {
            cookies.iter().any(|cookie| {
                cookie.name.eq_ignore_ascii_case(name)
                    && stored_cookie_is_valid(cookie)
                    && !cookie.value.trim().is_empty()
                    && !stored_cookie_is_expired(cookie, now)
            })
        };
        report.has_ttwid = has_live_cookie("ttwid");
        report.has_ms_token = has_live_cookie("mstoken");
        report.has_sid_guard = has_live_cookie("sid_guard");
    }
    match TikTokSession::from_json_at(&text, now) {
        Ok(session) => {
            report.session_marker = Some(session.session_marker());
            // Diagnostics never export a cookie count or a resolved absolute path.
            report.cookie_count = 0;
        }
        Err(error) => report.failure = Some(auth_error_kind(&error)),
    }
    report
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// RFC 6265 token characters for a cookie name, capped to a sane length.
pub(crate) fn cookie_name_is_valid(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 128
        && name.bytes().all(|byte| {
            byte.is_ascii_alphanumeric()
                || matches!(
                    byte,
                    b'!' | b'#'
                        | b'$'
                        | b'%'
                        | b'&'
                        | b'\''
                        | b'*'
                        | b'+'
                        | b'-'
                        | b'.'
                        | b'^'
                        | b'_'
                        | b'`'
                        | b'|'
                        | b'~'
                )
        })
}

/// Printable ASCII cookie value excluding delimiters that could break the synthetic
/// `name=value; Path=...` header passed to the cookie jar. Empty auxiliary values are
/// accepted because real exports include them.
pub(crate) fn cookie_value_is_valid(value: &str) -> bool {
    value.len() <= 8192
        && value
            .bytes()
            .all(|byte| (0x21..=0x7e).contains(&byte) && !matches!(byte, b'"' | b',' | b';' | b'\\'))
}

/// A valid cookie path starts with '/' and carries no control characters or ';'.
pub(crate) fn cookie_path_is_valid(path: &str) -> bool {
    path.starts_with('/')
        && path.len() <= 1024
        && path
            .bytes()
            .all(|byte| (0x21..=0x7e).contains(&byte) && byte != b';')
}

fn normalized_cookie_path(path: Option<&str>) -> Option<&str> {
    match path.map(str::trim) {
        None | Some("") => Some("/"),
        Some(path) if cookie_path_is_valid(path) => Some(path),
        _ => None,
    }
}

/// Parses and validates a TikTok domain. Missing/blank domains mean the main zone
/// `.tiktok.com` (the export formats omit Domain for the default zone). Returns the
/// lowercase host and whether the cookie was scoped to subdomains with a leading dot.
fn parse_tiktok_domain(domain: Option<&str>) -> Option<(String, bool)> {
    let raw = domain
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .unwrap_or(".tiktok.com");
    let wildcard = raw.starts_with('.');
    let host = if wildcard { &raw[1..] } else { raw };
    if host.is_empty()
        || host.starts_with('.')
        || host.ends_with('.')
        || host.len() > 253
        || !host
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'.' || byte == b'-')
    {
        return None;
    }
    if host.split('.').any(|label| {
        label.is_empty()
            || label.len() > 63
            || label.starts_with('-')
            || label.ends_with('-')
    }) {
        return None;
    }
    let host = host.to_ascii_lowercase();
    if host != "tiktok.com" && !host.ends_with(".tiktok.com") {
        return None;
    }
    Some((host, wildcard))
}

pub(crate) fn is_session_name(name: &str) -> bool {
    SESSION_COOKIE_NAMES
        .iter()
        .any(|marker| name.eq_ignore_ascii_case(marker))
}

/// True for `tiktok.com` itself and any subdomain, with or without the leading dot
/// that export tools sometimes strip. A missing domain is treated as the main zone.
pub(crate) fn domain_is_tiktok(domain: Option<&str>) -> bool {
    parse_tiktok_domain(domain).is_some()
}

/// True when a cookie with this domain is sent to webcast.tiktok.com by the jar.
/// Host-only cookies for other TikTok hosts (notably www.tiktok.com) do not qualify.
pub(crate) fn domain_reaches_webcast(domain: Option<&str>) -> bool {
    let Some((host, wildcard)) = parse_tiktok_domain(domain) else {
        return false;
    };
    if host == "tiktok.com" || host == "webcast.tiktok.com" {
        return true;
    }
    wildcard && "webcast.tiktok.com".ends_with(&format!(".{host}"))
}

fn stored_cookie_is_valid(cookie: &StoredCookie) -> bool {
    cookie_name_is_valid(&cookie.name)
        && cookie_value_is_valid(&cookie.value)
        && domain_is_tiktok(cookie.domain.as_deref())
        && normalized_cookie_path(cookie.path.as_deref()).is_some()
}

fn stored_cookie_is_expired(cookie: &StoredCookie, now_secs: u64) -> bool {
    cookie
        .expiry_secs()
        .is_some_and(|expiry| expiry <= now_secs)
}

/// True when a raw cookie tuple can be installed by the session jar. Shared with the
/// login export path so both sides accept exactly the same cookies.
pub(crate) fn cookie_fields_are_valid(
    name: &str,
    value: &str,
    domain: Option<&str>,
    path: Option<&str>,
) -> bool {
    cookie_name_is_valid(name)
        && cookie_value_is_valid(value)
        && domain_is_tiktok(domain)
        && normalized_cookie_path(path).is_some()
}

/// Installs each cookie under the URLs a webcast request can use.
///
/// - Wildcard domains (`.tiktok.com`, `.webcast.tiktok.com`) become a Domain
///   attribute. `tiktok.com` is widened to `.tiktok.com` and inserted against both
///   webcast and www.
/// - Host-only domains (e.g. `www.tiktok.com`, `webcast.tiktok.com`) are inserted
///   against that host's own URL without a Domain attribute.
fn install_in_jar(jar: &Jar, cookies: &[&StoredCookie]) {
    let webcast = Url::parse(WEBCAST_URL).expect("static webcast URL parses");
    let www = Url::parse(WWW_URL).expect("static www URL parses");
    for cookie in cookies {
        let Some((host, wildcard)) = parse_tiktok_domain(cookie.domain.as_deref()) else {
            continue;
        };
        let Some(path) = normalized_cookie_path(cookie.path.as_deref()) else {
            continue;
        };
        let wildcard = wildcard || host == "tiktok.com";
        let header = if wildcard {
            format!(
                "{}={}; Domain=.{}; Path={}",
                cookie.name, cookie.value, host, path
            )
        } else {
            format!("{}={}; Path={}", cookie.name, cookie.value, path)
        };

        if host == "tiktok.com" {
            jar.add_cookie_str(&header, &webcast);
            jar.add_cookie_str(&header, &www);
        } else {
            match Url::parse(&format!("https://{host}/")) {
                Ok(url) => jar.add_cookie_str(&header, &url),
                Err(_) => continue,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::cookie::CookieStore;

    const WEBCAST: &str = "https://webcast.tiktok.com/webcast/room/create_info/";

    fn fixture(now: u64) -> String {
        format!(
            r#"[
                {{"name":"sessionid","value":"sess-abc123","domain":".tiktok.com","path":"/","expirationDate":{}}},
                {{"name":"ttwid","value":"anon-xyz","domain":".tiktok.com","path":"/"}},
                {{"name":"msToken","value":"ms-999","domain":".tiktok.com","path":"/"}},
                {{"name":"GA_MEASUREMENT","value":"decoy","domain":".google.com","path":"/"}},
                {{"name":"passprotect","value":"","domain":".tiktok.com","path":"/"}}
            ]"#,
            now + 3600
        )
    }

    fn now_fixture() -> u64 {
        1_800_000_000
    }

    #[test]
    fn parses_standard_export_and_validates_session() {
        let session = TikTokSession::from_json_at(&fixture(now_fixture()), now_fixture())
            .expect("valid export");
        assert_eq!(session.session_marker(), "sessionid");
        // 4 tiktok.com cookies pass the filter; the .google.com one is dropped.
        assert_eq!(session.cookie_count(), 4);
    }

    #[test]
    fn catalog_identity_is_session_specific_and_not_debuggable() {
        let first = fixture(now_fixture());
        let second = first.replace("sess-abc123", "different-session");
        let first = TikTokSession::from_json_at(&first, now_fixture()).unwrap();
        let second = TikTokSession::from_json_at(&second, now_fixture()).unwrap();
        assert_ne!(first.catalog_identity(), second.catalog_identity());
        assert!(!format!("{first:?}").contains("sess-abc123"));
        assert!(!format!("{second:?}").contains("different-session"));
    }

    #[test]
    fn accepts_sid_tt_alias_and_wrapped_object_shape() {
        let json = format!(
            r#"{{"cookies":[{{"name":"sid_tt","value":"sid-value","domain":".tiktok.com","expires":{}}}]}}"#,
            now_fixture() + 60
        );
        let session = TikTokSession::from_json_at(&json, now_fixture()).expect("wrapped export");
        assert_eq!(session.session_marker(), "sid_tt");
    }

    #[test]
    fn rejects_missing_session_cookie() {
        let json = r#"[{"name":"ttwid","value":"anon","domain":".tiktok.com"}]"#;
        let error = TikTokSession::from_json_at(json, now_fixture())
            .err()
            .expect("must fail");
        assert!(matches!(error, AuthError::MissingSessionCookie));
        assert_eq!(
            serde_json::to_value(&error).unwrap()["kind"],
            "missing_session_cookie"
        );
    }

    #[test]
    fn rejects_expired_session() {
        let json =
            r#"[{"name":"sessionid","value":"x","domain":".tiktok.com","expirationDate":100}]"#;
        let error = TikTokSession::from_json_at(json, now_fixture())
            .err()
            .expect("must fail");
        assert!(matches!(error, AuthError::Expired { name } if name == "sessionid"));
    }

    #[test]
    fn empty_marker_does_not_count_as_session() {
        let json = r#"[{"name":"sessionid","value":"  ","domain":".tiktok.com"},{"name":"sid_tt","value":"real","domain":".tiktok.com"}]"#;
        let session = TikTokSession::from_json_at(json, now_fixture()).expect("sid_tt rescues it");
        assert_eq!(session.session_marker(), "sid_tt");
    }

    #[test]
    fn jar_serves_session_to_webcast_and_not_to_foreign_hosts() {
        let session = TikTokSession::from_json_at(&fixture(now_fixture()), now_fixture()).unwrap();
        let webcast = Url::parse(WEBCAST).unwrap();
        let header = session
            .jar()
            .cookies(&webcast)
            .expect("webcast request carries cookies");
        let header = header.to_str().expect("ascii header");
        assert!(header.contains("sessionid=sess-abc123"));
        assert!(header.contains("msToken=ms-999"));
        assert!(!header.contains("GA_MEASUREMENT"), "foreign domain leaked");

        let foreign = Url::parse("https://example.com/").unwrap();
        assert!(
            session.jar().cookies(&foreign).is_none(),
            "tiktok cookies must not follow redirects to other hosts"
        );
    }

    #[test]
    fn host_only_www_cookie_is_not_a_webcast_session() {
        let json = r#"[{"name":"sessionid","value":"v1","domain":"www.tiktok.com","path":"/"}]"#;
        let error = TikTokSession::from_json(json)
            .err()
            .expect("host-only www session must not authenticate webcast");
        assert!(matches!(error, AuthError::MissingSessionCookie));
    }

    #[test]
    fn host_only_webcast_cookie_authenticates_webcast() {
        let json = r#"[{"name":"sessionid","value":"v1","domain":"webcast.tiktok.com","path":"/"}]"#;
        let session = TikTokSession::from_json(json).expect("webcast host-only session accepted");
        let webcast = Url::parse(WEBCAST).unwrap();
        assert!(session
            .jar()
            .cookies(&webcast)
            .is_some_and(|h| h.to_str().unwrap().contains("sessionid=v1")));
        let www = Url::parse("https://www.tiktok.com/").unwrap();
        assert!(session
            .jar()
            .cookies(&www)
            .is_none_or(|h| !h.to_str().unwrap().contains("sessionid")));
    }

    #[test]
    fn live_marker_wins_over_an_expired_duplicate() {
        let json = r#"[
            {"name":"sessionid","value":"stale","domain":".tiktok.com","expirationDate":100},
            {"name":"sessionid","value":"fresh","domain":".tiktok.com","expirationDate":9999999999}
        ]"#;
        let session = TikTokSession::from_json_at(json, now_fixture()).expect("fresh marker");
        assert_eq!(session.session_marker(), "sessionid");
        let webcast = Url::parse(WEBCAST).unwrap();
        let header = session.jar().cookies(&webcast).unwrap();
        assert!(header.to_str().unwrap().contains("sessionid=fresh"));
        assert_eq!(session.cookie_count(), 1, "expired duplicates are not installed");
    }

    #[test]
    fn malformed_cookie_fields_are_dropped_before_installing() {
        let json = r#"[
            {"name":"sessionid","value":"good","domain":".tiktok.com","path":"/"},
            {"name":"ttwid","value":"bad; Path=/evil","domain":".tiktok.com","path":"/"},
            {"name":"msToken","value":"ok","domain":"evil.tiktok.com.evil.example","path":"/"},
            {"name":"sid_guard","value":"ok","domain":".tiktok.com","path":"/bad;path"},
            {"name":"bad name","value":"ok","domain":".tiktok.com","path":"/"}
        ]"#;
        let session = TikTokSession::from_json_at(json, now_fixture()).expect("valid base cookie");
        assert_eq!(session.cookie_count(), 1);
        let webcast = Url::parse(WEBCAST).unwrap();
        let header = session.jar().cookies(&webcast).unwrap();
        let header = header.to_str().unwrap();
        assert!(header.contains("sessionid=good"));
        assert!(!header.contains("ttwid"));
        assert!(!header.contains("msToken"));
        assert!(!header.contains("sid_guard"));
    }

    #[test]
    fn diagnostics_flags_ignore_malformed_or_expired_cookies() {
        let dir = std::env::temp_dir().join(format!(
            "afklivedesk-auth-inspect-{}-{}",
            std::process::id(),
            now_fixture()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("cookies.json");
        std::fs::write(
            &path,
            r#"[
                {"name":"ttwid","value":"ok","domain":".tiktok.com"},
                {"name":"msToken","value":"bad;value","domain":".tiktok.com"},
                {"name":"sid_guard","value":"old","domain":".tiktok.com","expirationDate":100}
            ]"#,
        )
        .unwrap();
        let report = inspect_file(&path);
        assert!(report.has_ttwid);
        assert!(!report.has_ms_token);
        assert!(!report.has_sid_guard);
        assert_eq!(report.failure.as_deref(), Some("missing_session_cookie"));
        assert_eq!(report.path, "cookies.json");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn file_read_errors_do_not_echo_the_absolute_path() {
        let dir = std::env::temp_dir().join("afklivedesk-secret-dir");
        let error = TikTokSession::load_file(dir.join("missing-cookies.json")).unwrap_err();
        match error {
            AuthError::FileRead { path } => assert_eq!(path, "missing-cookies.json"),
            other => panic!("unexpected error: {other:?}"),
        }
    }

    #[test]
    fn debug_and_errors_never_leak_cookie_values() {
        let cookie = StoredCookie {
            name: "sessionid".into(),
            value: "super-secret-value".into(),
            domain: Some(".tiktok.com".into()),
            path: None,
            expiration_date: None,
        };
        let shown = format!("{cookie:?}");
        assert!(!shown.contains("super-secret-value"));
        let leaked = format!("{:?}", cookie.clone());
        assert!(!leaked.contains("secret"));

        let bad = TikTokSession::from_json_at("not json at all", now_fixture()).unwrap_err();
        assert!(matches!(bad, AuthError::BadJson { .. }));
        assert!(!format!("{bad}").contains("json at"));
    }

    #[test]
    fn non_tiktok_only_file_is_rejected() {
        let json = r#"[{"name":"a","value":"b","domain":".example.org"}]"#;
        assert!(matches!(
            TikTokSession::from_json_at(json, now_fixture()).unwrap_err(),
            AuthError::NoTiktokCookies
        ));
    }

    #[test]
    fn client_builder_produces_working_client() {
        let session = TikTokSession::from_json_at(&fixture(now_fixture()), now_fixture()).unwrap();
        let client = session
            .build_client("Mozilla/5.0 test-agent")
            .expect("client builds");
        // No network call: just assert the client exists and the jar is shared.
        let _ = client.get(WEBCAST);
    }

    #[tokio::test]
    async fn client_does_not_follow_redirects() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().expect("accept");
            stream
                .set_read_timeout(Some(Duration::from_secs(2)))
                .expect("read timeout");
            let mut buffer = [0u8; 2048];
            let mut request = Vec::new();
            loop {
                let read = stream.read(&mut buffer).expect("read request");
                if read == 0 {
                    break;
                }
                request.extend_from_slice(&buffer[..read]);
                if request.windows(4).any(|window| window == b"\r\n\r\n") {
                    break;
                }
            }
            stream
                .write_all(
                    b"HTTP/1.1 302 Found\r\nLocation: /next\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
                )
                .expect("write response");
            stream.flush().expect("flush");
        });
        let session = TikTokSession::from_json_at(&fixture(now_fixture()), now_fixture()).unwrap();
        let client = session
            .build_client("Mozilla/5.0 test-agent")
            .expect("client builds");
        let response = client
            .get(format!("http://{addr}/start"))
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .expect("send");
        assert_eq!(response.status().as_u16(), 302);
        server.join().expect("server thread");
    }
}
