// Local webmssdk.js cache management.
//
// The signing SDK is TikTok proprietary code: it is never committed, never bundled in
// the NSIS/MSI installers and never logged. This module keeps a private copy under the
// app data dir (`%APPDATA%\app.tiklive.desktop\vendor\webmssdk.js`) so the signer can
// resolve it offline. Detection order, mirroring the app's own traffic:
//
//   1. the login WebView2 window: a tiny script lists the `script[src]` entries the
//      page already loaded and publishes the webmssdk URL through the window title
//      (the proven eval channel from the login watcher; no IPC, no remote capability,
//      nothing readable by the page about us beyond what the page already has),
//   2. the plain public www.tiktok.com HTML, scanned for the same asset URL.
//
// The file is then fetched with a normal browser UA, validated by size and the
// `byted_acrawler` marker, and written atomically. Nothing from the file body ever
// enters a report: the payloads here carry path, byte count, an FNV fingerprint (a
// change-detector, not a security primitive), URL host and timings.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use thiserror::Error;

use tauri::{Manager, WebviewWindow};

use super::login::{app_data_dir, BROWSER_WINDOW_LABEL};
use super::{room, signer};

/// Errors of the sync flow. Display text is safe: paths and stages, never content.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SdkSyncError {
    #[error("no TikTok page is open and tiktok.com did not reference webmssdk.js")]
    NoUrl,
    #[error("the webmssdk.js download failed during {stage}")]
    Network { stage: &'static str },
    #[error("the downloaded file is too small ({bytes} bytes) to be the signing SDK")]
    TooSmall { bytes: usize },
    #[error("the downloaded file does not look like the signing SDK (marker missing)")]
    BadContent,
    #[error("could not write the local cache at {path}")]
    Io { path: String },
    #[error("the app data directory is not available")]
    NoAppDataDir,
    #[error("the SDK sync did not finish in time")]
    Timeout,
}

/// Where the detected asset URL came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SdkUrlSource {
    /// Read from the open login WebView2 window.
    Webview,
    /// Found in the public www.tiktok.com HTML.
    Page,
}

/// Result of a successful sync. Never carries the SDK body or any cookie.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    /// False when a fresh-enough cache already existed (non-forced sync).
    pub updated: bool,
    /// Which detection channel produced the URL (absent when nothing was fetched).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url_source: Option<SdkUrlSource>,
    /// Host the file came from (path/asset names omitted: they are TikTok internals).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url_host: Option<String>,
    /// Bytes written to the local cache.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<usize>,
    /// FNV-1a 64-bit hash of the file, as hex. A cheap change/version fingerprint.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
    /// The signer state after the sync (now pointing at the refreshed cache).
    pub signer: signer::SdkStatus,
}

/// Everything the Go Live panel shows about the SDK: the signer resolution state
/// plus the local-cache file facts. Content-free by construction.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SdkStateReport {
    pub signer: signer::SdkStatus,
    /// True when the app data cache file exists (even if the signer picked env first).
    pub cache_present: bool,
    /// Seconds since the cache file was modified.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cache_age_secs: Option<u64>,
    /// True when the cache is older than the staleness window: syncing is advised.
    pub stale: bool,
    /// Absolute path of the local cache file (a user-owned path, not a secret).
    pub cache_path: Option<String>,
}

/// Seconds after which a cached webmssdk.js is considered stale. TikTok rotates the
/// asset on roughly weekly cadence; forcing keeps the offline signer usable.
const STALE_AFTER_SECS: u64 = 7 * 24 * 60 * 60;
/// Hard ceiling for a sane webmssdk.js build (guard against an HTML error page).
const MAX_SDK_BYTES: usize = 5 * 1024 * 1024;
/// Minimum size: real builds are hundreds of KB; anything smaller is an error page.
const MIN_SDK_BYTES: usize = 10_000;
/// Rounds of eval/title polling against the login window (~6 s total).
const WEBVIEW_PROBE_ROUNDS: usize = 20;
/// Pause between probe rounds.
const WEBVIEW_PROBE_TICK: Duration = Duration::from_millis(300);
/// Network timeouts for detection and download.
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
/// Overall worker ceiling enforced by the command.
const SYNC_DEADLINE: Duration = Duration::from_secs(60);

/// Title marker used by the probe script to publish the URL to Rust.
const TITLE_MARKER: &str = "__TIKLIVE_SDK__";

/// Evaluated inside the login window. It only inspects already-loaded script tags and
/// the document title: no cookies, no storage, no extra requests. The URL flows back
/// through window.title(), which is the same eval channel the login watcher uses.
const SDK_PROBE_JS: &str = r#"(function(){try{var t=document.title||"";if(t.indexOf("__TIKLIVE_SDK__")===0)return;var u="";var s=document.getElementsByTagName("script");for(var i=0;i<s.length;i++){var x=s[i].getAttribute("src")||"";if(x.indexOf("webmssdk")>=0){u=x;break}}if(!u&&window.webmssdkUrl){u=String(window.webmssdkUrl)}if(u){if(u.charAt(0)==="/"){u=location.protocol+u}document.title="__TIKLIVE_SDK__"+u}}catch(e){}})();"#;

/// Minimal percent-decoder for the URL that travels through the window title
/// (only %XX hex escapes; the title channel keeps everything else printable).
fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = &input[i + 1..i + 3];
            if let Ok(value) = u8::from_str_radix(hex, 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Host of an https URL, for reporting where the file came from (never the path).
fn url_host(url: &str) -> Option<String> {
    let rest = url.split_once("://").map(|(_, rest)| rest)?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or(rest);
    (!host.is_empty()).then(|| host.to_string())
}

/// FNV-1a 64-bit, printed as hex. Used only as a change fingerprint for the UI;
/// it is not a security measure and never maps back to the content.
fn fnv1a64(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in bytes {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// True when the marker-bearing URL scan should accept a candidate substring.
fn looks_like_sdk_url(candidate: &str) -> bool {
    candidate.starts_with("http") && candidate.ends_with(".js") && candidate.contains("webmssdk")
}

/// Scan TikTok HTML for a webmssdk.js URL. Manual expansion around each occurrence
/// of the marker (no regex dependency): walk left to a quote/whitespace boundary,
/// walk right the same way, unescape the JSON-style `\/` slashes pages embed.
fn extract_sdk_url(html: &str) -> Option<String> {
    let mut search_from = 0;
    while let Some(offset) = html[search_from..].find("webmssdk") {
        let at = search_from + offset;
        // Walk left to the start of the token containing the marker.
        let bytes = html.as_bytes();
        let mut start = at;
        while start > 0 {
            match bytes[start - 1] {
                b'"' | b'\'' | b' ' | b'\n' | b'\r' | b'\t' | b'(' | b'>' => break,
                _ => start -= 1,
            }
        }
        // Walk right to the end of the token.
        let mut end = at;
        while end < bytes.len() {
            match bytes[end] {
                b'"' | b'\'' | b' ' | b'\n' | b'\r' | b'\t' | b'<' | b')' => break,
                _ => end += 1,
            }
        }
        let token = html[start..end].replace("\\/", "/").replace("%2F", "/");
        // Protocol-relative assets get the web app scheme.
        let candidate = if let Some(rel) = token.strip_prefix("//") {
            format!("https://{rel}")
        } else {
            token
        };
        if looks_like_sdk_url(&candidate) {
            return Some(candidate);
        }
        search_from = at + "webmssdk".len();
    }
    None
}

/// The webview-side channel: poll the login window title after each eval round.
/// Runs on the dedicated worker thread, the same context the login watcher proved
/// safe on Windows (eval/cookie getters deadlock inside command handlers).
fn probe_webview(app: &tauri::AppHandle) -> Option<String> {
    let window: WebviewWindow<tauri::Wry> = app.get_webview_window(BROWSER_WINDOW_LABEL)?;
    for _ in 0..WEBVIEW_PROBE_ROUNDS {
        let _ = window.eval(SDK_PROBE_JS);
        std::thread::sleep(WEBVIEW_PROBE_TICK);
        if let Ok(title) = window.title() {
            if let Some(rest) = title.strip_prefix(TITLE_MARKER) {
                let url = percent_decode(rest.trim());
                if looks_like_sdk_url(&url) {
                    return Some(url);
                }
            }
        }
    }
    None
}

/// Browser-looking client for the detection + download fetches. Reuses the same UA
/// string every signed webcast call uses, so the CDN sees one consistent client.
fn fetch_client() -> Result<reqwest::Client, SdkSyncError> {
    reqwest::Client::builder()
        .user_agent(room::DEFAULT_USER_AGENT)
        .timeout(FETCH_TIMEOUT)
        .build()
        .map_err(|_| SdkSyncError::Network { stage: "client" })
}

/// Channel 2: fetch the public web app HTML and scan it for the asset URL.
async fn url_from_page(client: &reqwest::Client) -> Option<String> {
    let html = client
        .get("https://www.tiktok.com/")
        .header(reqwest::header::ACCEPT, "text/html,application/xhtml+xml")
        .header(reqwest::header::ACCEPT_LANGUAGE, "es-MX,es;q=0.9,en;q=0.8")
        .send()
        .await
        .ok()?
        .text()
        .await
        .ok()?;
    extract_sdk_url(&html)
}

/// Validate the payload, then publish it to the cache directory atomically:
/// tmp file -> backup old -> rename -> drop backup. The rename pair is the only
/// instant where the target name is briefly absent; a reader that lands exactly
/// there re-probes the other candidates and the next call sees the new file.
fn publish(cache_dir: &Path, bytes: &[u8]) -> Result<usize, SdkSyncError> {
    if bytes.len() < MIN_SDK_BYTES {
        return Err(SdkSyncError::TooSmall { bytes: bytes.len() });
    }
    if bytes.len() > MAX_SDK_BYTES
        || !bytes.windows(b"byted_acrawler".len()).any(|w| w == &b"byted_acrawler"[..])
    {
        return Err(SdkSyncError::BadContent);
    }
    std::fs::create_dir_all(cache_dir).map_err(|_| SdkSyncError::Io {
        path: cache_dir.display().to_string(),
    })?;
    let target = cache_dir.join(signer::SDK_FILE_NAME);
    let tmp = cache_dir.join(format!("{}.{}.tmp", signer::SDK_FILE_NAME, std::process::id()));
    let old = cache_dir.join(format!("{}.old", signer::SDK_FILE_NAME));
    if let Err(error) = std::fs::write(&tmp, bytes) {
        let _ = std::fs::remove_file(&tmp);
        let _ = error;
        return Err(SdkSyncError::Io {
            path: tmp.display().to_string(),
        });
    }
    let had_old = target.exists();
    if had_old {
        let _ = std::fs::remove_file(&old);
        std::fs::rename(&target, &old).map_err(|_| SdkSyncError::Io {
            path: target.display().to_string(),
        })?;
    }
    if let Err(error) = std::fs::rename(&tmp, &target) {
        // Roll the previous copy back so the cache is never left empty.
        if had_old {
            let _ = std::fs::rename(&old, &target);
        }
        let _ = std::fs::remove_file(&tmp);
        let _ = error;
        return Err(SdkSyncError::Io {
            path: target.display().to_string(),
        });
    }
    if had_old {
        let _ = std::fs::remove_file(&old);
    }
    Ok(bytes.len())
}

/// Cache file metadata (age seconds), used for staleness and the fresh-check.
fn cache_age(cache_path: &Option<PathBuf>) -> Option<u64> {
    let path = cache_path.as_ref()?;
    let modified = std::fs::metadata(path).and_then(|meta| meta.modified()).ok()?;
    SystemTime::now().duration_since(modified).ok().map(|a| a.as_secs())
}

/// The whole sync pipeline, running on the dedicated worker thread.
fn sync_worker(app: &tauri::AppHandle, force: bool) -> Result<SyncReport, SdkSyncError> {
    let dir = app_data_dir(app).map_err(|_| SdkSyncError::NoAppDataDir)?;
    let cache_dir = dir.join("vendor");
    let cache_path = cache_dir.join(signer::SDK_FILE_NAME);

    // Non-forced sync: a cache younger than the staleness window is left alone.
    if !force {
        if let Some(age) = cache_age(&Some(cache_path.clone())) {
            if age < STALE_AFTER_SECS {
                return Ok(SyncReport {
                    updated: false,
                    url_source: None,
                    url_host: None,
                    bytes: None,
                    fingerprint: None,
                    signer: signer::status(),
                });
            }
        }
    }

    // Detection: webview first (the page knows exactly what it loaded), then the HTML.
    let mut detected: Option<(String, SdkUrlSource)> = None;
    if let Some(url) = probe_webview(app) {
        detected = Some((url, SdkUrlSource::Webview));
    } else {
        let client = fetch_client()?;
        if let Some(url) = tauri::async_runtime::block_on(url_from_page(&client)) {
            detected = Some((url, SdkUrlSource::Page));
        }
    }
    let (url, source) = detected.ok_or(SdkSyncError::NoUrl)?;

    // Download with the browser UA and a matching referer, validate, publish. The URL
    // host is taken before the URL moves into the request; only metadata comes back.
    let host = url_host(&url);
    let client = fetch_client()?;
    let bytes = tauri::async_runtime::block_on(async move {
        client
            .get(&url)
            .header(reqwest::header::REFERER, "https://www.tiktok.com/")
            .send()
            .await?
            .bytes()
            .await
    })
    .map_err(|_| SdkSyncError::Network { stage: "download" })?;

    let written = publish(&cache_dir, bytes.as_ref())?;
    // The signer must re-read candidates on its next call.
    signer::invalidate_cache();

    Ok(SyncReport {
        updated: true,
        url_source: Some(source),
        url_host: host,
        bytes: Some(written),
        fingerprint: Some(fnv1a64(bytes.as_ref())),
        signer: signer::status(),
    })
}

/// Report the SDK situation for the Go Live panel: signer state (origin, size, age)
/// plus the local-cache facts. Runs the same resolution chain; no side effects.
#[tauri::command]
pub async fn tiktok_sdk_status(app: tauri::AppHandle) -> SdkStateReport {
    let cache_path = app_data_dir(&app).ok().map(|dir| dir.join("vendor").join(signer::SDK_FILE_NAME));
    let age = cache_age(&cache_path);
    SdkStateReport {
        signer: signer::status(),
        cache_present: cache_path.as_ref().is_some_and(|path| path.exists()),
        cache_age_secs: age,
        stale: age.is_none_or(|age| age >= STALE_AFTER_SECS),
        cache_path: cache_path.map(|path| path.display().to_string()),
    }
}

/// Detect the current webmssdk.js the app itself would load, and refresh the local
/// cache atomically. `force` defaults to true (the panel button); the login flow may
/// call it with false to only top up a stale cache. Nothing beyond metadata returns:
/// path, size, host, fingerprint. Never the SDK body, never a cookie.
#[tauri::command]
pub async fn tiktok_sdk_sync(
    app: tauri::AppHandle,
    force: Option<bool>,
) -> Result<SyncReport, SdkSyncError> {
    let force = force.unwrap_or(true);
    let (tx, rx) = mpsc::channel();
    // Dedicated thread: window.eval/title calls deadlock inside command handlers on
    // Windows (see the same pattern in the login watcher).
    std::thread::spawn(move || {
        let _ = tx.send(sync_worker(&app, force));
    });
    let waiter = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(SYNC_DEADLINE));
    match waiter.await {
        Ok(Ok(Ok(report))) => Ok(report),
        Ok(Ok(Err(error))) => Err(error),
        Ok(Err(_recv_timeout)) => Err(SdkSyncError::Timeout),
        Err(_join) => Err(SdkSyncError::Timeout),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probe_script_touches_no_credentials() {
        // The eval channel must stay content-free: no cookies, no storage, no requests.
        for banned in ["document.cookie", "localStorage", "fetch(", "XMLHttp", "credentials"] {
            assert!(
                !SDK_PROBE_JS.contains(banned),
                "the probe script must not use {banned}"
            );
        }
    }

    #[test]
    fn percent_decode_round_trips_title_channel() {
        assert_eq!(percent_decode("a%3Ab"), "a:b");
        assert_eq!(percent_decode("plain"), "plain");
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
    }

    #[test]
    fn html_scan_finds_plain_and_escaped_urls() {
        let plain = r#"<script src="https://sf16-static.tiktokcdn.com/webmssdk/v1.2.3/webmssdk.js"></script>"#;
        assert_eq!(
            extract_sdk_url(plain).as_deref(),
            Some("https://sf16-static.tiktokcdn.com/webmssdk/v1.2.3/webmssdk.js")
        );
        // JSON-escaped script payloads embed \/ sequences.
        let escaped = r#"{"url":"https:\/\/sf19-static.tiktokcdn.com\/webmssdk.svxjs\/sec_1.js"}"#;
        assert_eq!(
            extract_sdk_url(escaped).as_deref(),
            Some("https://sf19-static.tiktokcdn.com/webmssdk.svxjs/sec_1.js")
        );
        // Protocol-relative assets gain the https scheme.
        let relative = r#"<script src="//sf16-static.tiktokcdn.com/webmssdk/x/webmssdk.js"></script>"#;
        assert_eq!(
            extract_sdk_url(relative).as_deref(),
            Some("https://sf16-static.tiktokcdn.com/webmssdk/x/webmssdk.js")
        );
        // No marker, no match.
        assert_eq!(extract_sdk_url("<html><body>nothing</body></html>"), None);
        // A marker without a usable .js URL is rejected.
        assert_eq!(extract_sdk_url(r#"{"a":"webmssdk"}"#), None);
    }

    #[test]
    fn url_host_never_keeps_the_path() {
        let host = url_host("https://sf16-tnst.tiktokcdn.com/webmssdk/v2/webmssdk.js")
            .expect("host");
        assert_eq!(host, "sf16-tnst.tiktokcdn.com");
        assert_eq!(url_host("not a url"), None);
    }

    #[test]
    fn fingerprint_is_stable_and_content_free() {
        let a = fnv1a64(b"alpha");
        assert_eq!(a, fnv1a64(b"alpha"));
        assert_ne!(a, fnv1a64(b"beta"));
        assert_eq!(a.len(), 16);
        // 16 hex chars cannot contain SDK markers.
        assert!(a.chars().all(|ch| ch.is_ascii_hexdigit()));
    }

    #[test]
    fn publish_validates_before_touching_the_cache() {
        let dir = std::env::temp_dir().join(format!("tiklive-sdk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");

        // Too small: rejected, nothing written.
        assert!(matches!(
            publish(&dir, b"tiny"),
            Err(SdkSyncError::TooSmall { .. })
        ));
        // Right size, wrong content: rejected.
        let noise = vec![b' '; MIN_SDK_BYTES + 10];
        assert!(matches!(publish(&dir, &noise), Err(SdkSyncError::BadContent)));
        // Marker present and sized: accepted, overwritable, tmp/old cleaned up.
        let mut body = vec![b'a'; MIN_SDK_BYTES];
        body.extend_from_slice(b"window.byted_acrawler={};");
        let written = publish(&dir, &body).expect("accepted");
        assert_eq!(written, body.len());
        let target = dir.join(signer::SDK_FILE_NAME);
        assert_eq!(std::fs::metadata(&target).unwrap().len() as usize, written);
        // Second publish replaces it (old backup removed).
        let written2 = publish(&dir, &body).expect("second accepted");
        assert_eq!(written2, written);
        assert!(!dir.join(format!("{}.old", signer::SDK_FILE_NAME)).exists());
        assert!(!dir
            .join(format!("{}.{}.tmp", signer::SDK_FILE_NAME, std::process::id()))
            .exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn state_report_shape_carries_no_payload_or_secrets() {
        let report = SdkStateReport {
            signer: signer::SdkStatus::Missing {
                checked: "C:/x/webmssdk.js".to_string(),
            },
            cache_present: false,
            cache_age_secs: None,
            stale: true,
            cache_path: Some("C:/Users/x/AppData/Roaming/app.tiklive.desktop/vendor/webmssdk.js".to_string()),
        };
        let json = serde_json::to_value(&report).unwrap();
        assert_eq!(json["signer"]["state"].as_str(), Some("missing"));
        assert_eq!(json["cachePresent"].as_bool(), Some(false));
        assert_eq!(json["stale"].as_bool(), Some(true));
        assert!(json["cacheAgeSecs"].is_null());
        let rendered = json.to_string();
        for marker in ["byted_acrawler", "frontierSign", "X-Bogus", "sessionid"] {
            assert!(!rendered.contains(marker), "report leaked {marker}");
        }
    }
}
