// Local webmssdk.js cache management.
//
// The signing SDK is TikTok proprietary code: it is never committed, never bundled in
// the NSIS/MSI installers and never logged. This module keeps a private copy under the
// app data dir (`%APPDATA%\app.afklivedesk.desktop\vendor\webmssdk.js`) so the signer can
// resolve it offline. Detection order, mirroring the app's own traffic:
//
//   1. the login WebView2 window: a small script lists candidate SDK asset URLs from the
//      `script[src]` tags and from the page's resource timing entries
//      (`performance.getEntriesByType("resource")`), and publishes them through the window
//      title. The window mirrors document.title to the native title through
//      `on_document_title_changed`; without that handler `window.title()` keeps the
//      builder title and the probe never sees the payload. No IPC, no remote
//      capability, nothing readable by the page about us beyond what the page already has),
//   2. a hidden WebView2 window on www.tiktok.com when the login window is not open: the
//      same app's own browser runtime (WebView2), not a third-party service and not an
//      external headless browser, navigated to the public page solely to let the page
//      itself reveal the asset URL, then closed,
//   3. the plain public www.tiktok.com HTML, scanned for the same asset URL.
//
// The file is then fetched with a normal browser UA, validated by size and the
// `byted_acrawler` marker, and written atomically. Nothing from the file body ever
// enters a report: the payloads here carry path, byte count, an FNV fingerprint (a
// change-detector, not a security primitive), URL host and timings. When nothing is
// detected, the `no_url` error carries a concrete `detail` built from the probe
// outcomes (window state, scan counts, rejected candidates) instead of a generic failure.

use std::path::{Path, PathBuf};
use std::sync::mpsc;
use std::time::{Duration, SystemTime};

use serde::Serialize;
use thiserror::Error;

use tauri::Manager;

use super::login::{app_data_dir, BROWSER_WINDOW_LABEL};
use super::{auth, room, signer};

/// Errors of the sync flow. Display text is safe: paths and stages, never content.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SdkSyncError {
    #[error("the webmssdk.js URL could not be detected: {detail}")]
    NoUrl { detail: String },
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
    /// Read from an open (or briefly opened, hidden) WebView2 window on a TikTok page.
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
    /// Non-blocking warning shown when URL detection timed out or failed but the
    /// local cached signer was valid and remains usable.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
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
/// Polling budget for the hidden probe window: it must load www.tiktok.com first,
/// and the SDK asset only appears in the resource timing once the page executes.
const HIDDEN_PROBE_ROUNDS: usize = 45;
const HIDDEN_PROBE_TICK: Duration = Duration::from_millis(400);
/// Label of the hidden probe window (created only when the login window is absent).
pub(crate) const SDK_PROBE_LABEL: &str = "tiktok-sdk-probe";
/// The page the hidden probe window loads: public marketing page, no login action.
const SDK_PROBE_URL: &str = "https://www.tiktok.com/login";
/// Network timeouts for detection and download.
const FETCH_TIMEOUT: Duration = Duration::from_secs(15);
/// Overall worker ceiling enforced by the command.
const SYNC_DEADLINE: Duration = Duration::from_secs(60);
/// Maximum candidate URLs tried per sync (ordered by specificity).
const MAX_CANDIDATES: usize = 4;

/// Title marker used by the probe script to publish the URL to Rust.
const TITLE_MARKER: &str = "__AFKLIVEDESK_SDK__";

/// Bytecode markers of the CDN families that serve the webmssdk bundle. Kept in sync
/// with the JS ranker below; a candidate only qualifies with one of these in its URL.
const SDK_CDN_MARKERS: &[&str] = &[
    "tiktokcdn",
    "bytedance",
    "ttwstatic",
    "bytecdn",
    "sf16",
    "sf19",
    "sf26",
    "lf16",
    "lf19",
    "lf1-cdn",
    "p16",
    "p26",
];

/// Evaluated inside a TikTok page window. It only inspects already-loaded script tags,
/// the resource timing entries and the document title: no cookies, no storage, no extra
/// requests. Up to four candidate URLs flow back through window.title(), pipe-joined and
/// ranked (webmssdk > mssdk family > CDN *.js with "sdk" in the name), followed by a
/// compact diagnostic (`#s<scripts>r<resources>`) so a zero-candidate probe still says
/// what the page exposed. The URL flows back through document.title, mirrored to the
/// native window title by `on_document_title_changed` on every window this probe reads.
const SDK_PROBE_JS: &str = r##"(function(){try{var m="__AFKLIVEDESK_SDK__";var t=document.title||"";if(t.indexOf(m)===0)return;window.__afkSdkTitle=t;function ab(u){if(!u)return"";u=String(u);if(u.indexOf("http")===0)return u;try{return new URL(u,location.href).href}catch(e){return""}}function rk(u){var x=u.toLowerCase();if(x.length>=2048)return-1;if(x.indexOf("webmssdk")>=0)return 0;if(x.indexOf("mssdk")>=0)return 1;var p=x.split("?")[0].split("#")[0];if(p.length>=3&&p.slice(-3)===".js"&&x.indexOf("sdk")>=0){var h=["tiktokcdn","bytedance","ttwstatic","bytecdn","sf16","sf19","sf26","lf16","lf19","lf1-cdn","p16","p26"];for(var i=0;i<h.length;i++){if(x.indexOf(h[i])>=0)return 2}}return-1}var seen={},rows=[],n=0,r=0;function add(u){var a=ab(u);if(!a||seen[a])return;var g=rk(a);if(g<0)return;seen[a]=1;rows.push({u:a,g:g})}var s=document.getElementsByTagName("script");for(var j=0;j<s.length;j++){n++;add(s[j].getAttribute("src")||"")}if(window.webmssdkUrl)add(String(window.webmssdkUrl));if(performance&&performance.getEntriesByType){var q=performance.getEntriesByType("resource")||[];r=q.length;for(var k=0;k<q.length;k++){add(q[k].name)}}rows.sort(function(a,b){return a.g-b.g});var out=[];for(var z=0;z<rows.length&&out.length<4;z++){out.push(rows[z].u)}document.title=m+encodeURIComponent(out.join("|")+"#s"+n+"r"+r);if(window.__afkSdkTitleTimer){clearTimeout(window.__afkSdkTitleTimer)}window.__afkSdkTitleTimer=setTimeout(function(){try{document.title=window.__afkSdkTitle||""}catch(e){}},1500)}catch(e){}})();"##;

const SDK_MEDIA_MUTE_JS: &str = r##"
(function () {
  try {
    HTMLMediaElement.prototype.play = function () {
      this.muted = true;
      this.volume = 0;
      return Promise.resolve();
    };
  } catch (_) {}
  function silence(root) {
    if (!root || !root.querySelectorAll) return;
    var nodes = root.querySelectorAll("video,audio");
    for (var i = 0; i < nodes.length; i++) {
      var node = nodes[i];
      node.muted = true;
      node.defaultMuted = true;
      node.volume = 0;
      try { node.pause(); } catch (_) {}
    }
  }
  function start() {
    silence(document);
    if (window.MutationObserver) {
      new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var added = records[i].addedNodes;
          for (var j = 0; j < added.length; j++) silence(added[j]);
        }
      }).observe(document.documentElement || document, {
        childList: true,
        subtree: true
      });
    }
  }
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }
})();
"##;

/// Minimal percent-decoder for the URL that travels through the window title
/// (only %XX hex escapes; the title channel keeps everything else printable).
pub(crate) fn percent_decode(input: &str) -> String {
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

/// True when a candidate URL is shaped like a served JavaScript asset of the signing
/// family: absolute http(s), a `.js` path (query/fragment ignored), and either an
/// `mssdk`/`webmssdk` name or a generic `sdk` name on a known ByteDance CDN marker.
/// The old check accepted only literal `webmssdk` URLs, which the current login page
/// no longer exposes as a plain `script[src]` tag.
fn looks_like_sdk_url(candidate: &str) -> bool {
    let lower = candidate.to_ascii_lowercase();
    if !lower.starts_with("http") {
        return false;
    }
    let path = lower.split(['?', '#']).next().unwrap_or(lower.as_str());
    if !path.ends_with(".js") {
        return false;
    }
    if lower.contains("mssdk") {
        return true;
    }
    lower.contains("sdk") && SDK_CDN_MARKERS.iter().any(|marker| lower.contains(marker))
}

/// Parse the probe payload published through the window title:
/// `url1|url2|...#s<scripts>r<resources>`. Returns only the validated candidates
/// plus a compact human-readable diagnostic of what the page exposed.
fn parse_probe_payload(payload: &str) -> (Vec<String>, String) {
    let (urls_part, diag) = match payload.split_once('#') {
        Some((urls, tail)) => (urls, tail.to_string()),
        None => (payload, String::new()),
    };
    let candidates: Vec<String> = urls_part
        .split('|')
        .map(str::trim)
        .filter(|url| !url.is_empty() && looks_like_sdk_url(url))
        .take(MAX_CANDIDATES)
        .map(|url| url.to_string())
        .collect();
    (candidates, diag)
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
        let token = html[start..end]
            .replace("\\/", "/")
            .replace("\\u002F", "/")
            .replace("\\u002f", "/")
            .replace("%2F", "/")
            .replace("%2f", "/");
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

/// Outcome of polling one TikTok-page window for SDK candidates.
enum WebviewProbe {
    /// No window with that label exists.
    NoWindow,
    /// The window exists but never published a payload (hidden/closed page, blocked
    /// renderer): the eval/title channel is not answering.
    NoResponse,
    /// The page published its inventory: validated candidates (possibly empty) and the
    /// raw `s<N>r<M>` diagnostic of how many scripts/resources it exposed.
    Found(Vec<String>, String),
}

/// The webview-side channel: poll one window's title after each eval round. Runs on the
/// dedicated worker thread, the same context the login watcher proved safe on Windows
/// (eval/cookie getters deadlock inside command handlers).
fn probe_window(
    app: &tauri::AppHandle,
    label: &str,
    rounds: usize,
    tick: Duration,
) -> WebviewProbe {
    let Some(window) = app.get_webview_window(label) else {
        return WebviewProbe::NoWindow;
    };
    let mut latest: Option<(Vec<String>, String)> = None;
    for _ in 0..rounds {
        let _ = window.eval(SDK_PROBE_JS);
        std::thread::sleep(tick);
        if let Ok(title) = window.title() {
            if let Some(rest) = title.strip_prefix(TITLE_MARKER) {
                let payload = percent_decode(rest.trim());
                let (candidates, diag) = parse_probe_payload(&payload);
                if candidates.is_empty() {
                    latest = Some((candidates, diag));
                } else {
                    return WebviewProbe::Found(candidates, diag);
                }
            }
        }
    }
    match latest {
        Some((candidates, diag)) => WebviewProbe::Found(candidates, diag),
        None => WebviewProbe::NoResponse,
    }
}

/// Open (or reuse) a hidden WebView2 window on the public TikTok page so the page can
/// reveal its own SDK asset URL. This is the same app's own browser runtime as the login
/// window — not a third-party signing service and not an external headless browser — and
/// it performs no interaction: it loads a lightweight login page, is polled, then closed.
/// Returns true when a window with the label is available for polling.
pub(crate) fn ensure_hidden_tiktok_window(app: &tauri::AppHandle, label: &str) -> bool {
    if app.get_webview_window(label).is_some() {
        return true;
    }
    let Ok(url) = SDK_PROBE_URL.parse::<tauri::Url>() else {
        return false;
    };
    let (tx, rx) = mpsc::channel();
    let creator = app.clone();
    let label_owned = label.to_string();
    let spawned = app
        .run_on_main_thread(move || {
            let built = tauri::WebviewWindowBuilder::new(
                &creator,
                label_owned,
                tauri::WebviewUrl::External(url),
            )
            .title("afklivedesk-probe")
            .inner_size(1280.0, 900.0)
            .visible(false)
            // Do not change additional_browser_args here: WebView2 rejects a second
            // environment for the same data directory with different browser args
            // (0x8007139F), which used to make this window "no disponible". The mute
            // is applied below through ICoreWebView2_8::SetIsMuted and the init script.
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(&title);
            })
            .initialization_script(SDK_MEDIA_MUTE_JS)
            .build();
            if let Ok(window) = built {
                #[cfg(windows)]
                {
                    let _ = window.with_webview(|webview| unsafe {
                        if let Ok(core) = webview.controller().CoreWebView2() {
                            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_8;
                            use windows_core::Interface;
                            if let Ok(core_8) = core.cast::<ICoreWebView2_8>() {
                                let _ = core_8.SetIsMuted(true);
                            }
                        }
                    });
                }
                let _ = tx.send(true);
            } else {
                let _ = tx.send(false);
            }
        })
        .is_ok();
    if !spawned {
        return false;
    }
    rx.recv_timeout(Duration::from_secs(5)).unwrap_or(false)
}

/// Close a hidden probe window created above. Best effort, never fatal.
pub(crate) fn close_probe_window(app: &tauri::AppHandle, label: &str) {
    let closer = app.clone();
    let label_owned = label.to_string();
    let _ = app.run_on_main_thread(move || {
        if let Some(window) = closer.get_webview_window(&label_owned) {
            let _ = window.close();
        }
    });
}

/// Probe the login window when it exists; otherwise (or when it stays silent) fall back
/// to a temporary hidden window. Returns validated candidates in priority order plus
/// diagnostic notes suitable for the `no_url` detail.
fn probe_sdk_candidates(app: &tauri::AppHandle) -> (Vec<String>, Vec<String>, bool) {
    let mut notes: Vec<String> = Vec::new();
    let mut any_response = false;
    match probe_window(
        app,
        BROWSER_WINDOW_LABEL,
        WEBVIEW_PROBE_ROUNDS,
        WEBVIEW_PROBE_TICK,
    ) {
        WebviewProbe::NoWindow => notes.push("ventana de sesion ausente".to_string()),
        WebviewProbe::NoResponse => notes.push("ventana de sesion sin respuesta".to_string()),
        WebviewProbe::Found(candidates, diag) => {
            any_response = true;
            if candidates.is_empty() {
                notes.push(format!("ventana de sesion: 0 candidatos ({diag})"));
            } else {
                return (candidates, notes, true);
            }
        }
    }
    // Hidden-window fallback: give the public page time to load and expose the asset.
    if ensure_hidden_tiktok_window(app, SDK_PROBE_LABEL) {
        match probe_window(app, SDK_PROBE_LABEL, HIDDEN_PROBE_ROUNDS, HIDDEN_PROBE_TICK) {
            WebviewProbe::NoWindow => notes.push("ventana oculta no creada".to_string()),
            WebviewProbe::NoResponse => notes.push("ventana oculta sin respuesta".to_string()),
            WebviewProbe::Found(candidates, diag) => {
                any_response = true;
                if !candidates.is_empty() {
                    close_probe_window(app, SDK_PROBE_LABEL);
                    return (candidates, notes, true);
                }
                notes.push(format!("ventana oculta: 0 candidatos ({diag})"));
            }
        }
        close_probe_window(app, SDK_PROBE_LABEL);
    } else {
        notes.push("ventana oculta no disponible".to_string());
    }
    (Vec::new(), notes, any_response)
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

/// Channel 3: fetch the public web app HTML and scan it for the asset URL.
async fn url_from_page(client: &reqwest::Client) -> Option<String> {
    let html = client
        .get("https://www.tiktok.com/login")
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
        || !bytes
            .windows(b"byted_acrawler".len())
            .any(|w| w == &b"byted_acrawler"[..])
    {
        return Err(SdkSyncError::BadContent);
    }
    std::fs::create_dir_all(cache_dir).map_err(|_| SdkSyncError::Io {
        path: cache_dir.display().to_string(),
    })?;
    let target = cache_dir.join(signer::SDK_FILE_NAME);
    let tmp = cache_dir.join(format!(
        "{}.{}.tmp",
        signer::SDK_FILE_NAME,
        std::process::id()
    ));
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
    let modified = std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()?;
    SystemTime::now()
        .duration_since(modified)
        .ok()
        .map(|a| a.as_secs())
}

fn cached_signer_fallback(app: &tauri::AppHandle) -> Option<SyncReport> {
    let dir = app_data_dir(app).ok()?;
    let cache_path = dir.join("vendor").join(signer::SDK_FILE_NAME);
    let cookies = auth::inspect_file(dir.join("cookies.json"));
    if cookies.session_marker.is_none() {
        return None;
    }
    let is_cache_ready = cache_path.is_file()
        && std::fs::metadata(&cache_path)
            .is_ok_and(|meta| meta.len() >= MIN_SDK_BYTES as u64);
    if !is_cache_ready {
        return None;
    }
    match signer::status() {
        signer::SdkStatus::Ready { .. } => Some(SyncReport {
            updated: false,
            warning: Some(
                "La detección de la URL tardó demasiado; se conserva la firma local cacheada."
                    .to_string(),
            ),
            url_source: None,
            url_host: None,
            bytes: None,
            fingerprint: None,
            signer: signer::status(),
        }),
        _ => None,
    }
}

/// Download one candidate and publish it. Ok on success; validation failures
/// (TooSmall/BadContent/Network) are returned for the caller to log and move on.
fn fetch_candidate(cache_dir: &Path, url: &str) -> Result<(usize, String), SdkSyncError> {
    let host = url_host(url).unwrap_or_else(|| "tiktok".to_string());
    let client = fetch_client()?;
    let bytes = tauri::async_runtime::block_on(async move {
        client
            .get(url)
            .header(reqwest::header::REFERER, "https://www.tiktok.com/")
            .send()
            .await?
            .bytes()
            .await
    })
    .map_err(|_| SdkSyncError::Network { stage: "download" })?;
    let written = publish(cache_dir, bytes.as_ref())?;
    Ok((written, format!("{host};{}", fnv1a64(bytes.as_ref()))))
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
                    warning: None,
                    url_source: None,
                    url_host: None,
                    bytes: None,
                    fingerprint: None,
                    signer: signer::status(),
                });
            }
        }
    }

    // Detection: webview channels first (the page knows exactly what it loaded),
    // then the public HTML. Every stage contributes notes for the `no_url` detail.
    let (mut candidates, mut notes, webview_notes, responded) = {
        let (c, n, r) = probe_sdk_candidates(app);
        (c, Vec::new(), n, r)
    };
    notes.extend(webview_notes);
    let mut source = SdkUrlSource::Webview;
    if !responded {
        notes.push("el puente de la pagina no contesto".to_string());
    }
    if candidates.is_empty() {
        let client = fetch_client()?;
        match tauri::async_runtime::block_on(url_from_page(&client)) {
            Some(url) => {
                candidates.push(url);
                source = SdkUrlSource::Page;
            }
            None => notes.push("el HTML publico de tiktok.com no referencio webmssdk".to_string()),
        }
    }

    if candidates.is_empty() {
        if let Some(fallback) = cached_signer_fallback(app) {
            return Ok(fallback);
        }
        let detail = if notes.is_empty() {
            "sin canales de deteccion disponibles".to_string()
        } else {
            notes.join("; ")
        };
        return Err(SdkSyncError::NoUrl { detail });
    }

    // Download with the browser UA and a matching referer, validate, publish. A candidate
    // that downloads something unusable is logged and the next one is tried, so a rotated
    // or CDN-cached error page does not abort the sync.
    let mut last_error: Option<SdkSyncError> = None;
    for url in candidates.iter().take(MAX_CANDIDATES) {
        match fetch_candidate(&cache_dir, url) {
            Ok((written, host_fp)) => {
                let (host, fingerprint) = host_fp.split_once(';').unwrap_or((host_fp.as_str(), ""));
                // The signer must re-read candidates on its next call.
                signer::invalidate_cache();
                return Ok(SyncReport {
                    updated: true,
                    warning: None,
                    url_source: Some(source),
                    url_host: Some(host.to_string()),
                    bytes: Some(written),
                    fingerprint: (!fingerprint.is_empty()).then(|| fingerprint.to_string()),
                    signer: signer::status(),
                });
            }
            Err(
                error @ (SdkSyncError::TooSmall { .. }
                | SdkSyncError::BadContent
                | SdkSyncError::Network { .. }),
            ) => {
                last_error = Some(error);
            }
            Err(error) => return Err(error),
        }
    }
    // Candidates existed but none produced a valid file: report the concrete failure.
    Err(last_error.unwrap_or(SdkSyncError::NoUrl {
        detail: format!(
            "{} candidatos detectados, ninguno descargable",
            MAX_CANDIDATES
        ),
    }))
}

/// Report the SDK situation for the Go Live panel: signer state (origin, size, age)
/// plus the local-cache facts. Runs the same resolution chain; no side effects.
#[tauri::command]
pub async fn tiktok_sdk_status(app: tauri::AppHandle) -> SdkStateReport {
    let cache_path = app_data_dir(&app)
        .ok()
        .map(|dir| dir.join("vendor").join(signer::SDK_FILE_NAME));
    let age = cache_age(&cache_path);
    SdkStateReport {
        signer: signer::status(),
        cache_present: cache_path.as_ref().is_some_and(|path| path.exists()),
        cache_age_secs: age,
        stale: age.is_none_or(|age| age >= STALE_AFTER_SECS),
        cache_path: None,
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
    let worker_app = app.clone();
    // Dedicated thread: window.eval/title calls deadlock inside command handlers on
    // Windows (see the same pattern in the login watcher).
    std::thread::spawn(move || {
        let _ = tx.send(sync_worker(&worker_app, force));
    });
    let waiter = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(SYNC_DEADLINE));
    match waiter.await {
        Ok(Ok(Ok(report))) => Ok(report),
        Ok(Ok(Err(error))) => Err(error),
        Ok(Err(_recv_timeout)) => match cached_signer_fallback(&app) {
            Some(report) => Ok(report),
            None => Err(SdkSyncError::Timeout),
        },
        Err(_join) => match cached_signer_fallback(&app) {
            Some(report) => Ok(report),
            None => Err(SdkSyncError::Timeout),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_probe_route_and_media_mute_are_silent_and_lightweight() {
        assert_eq!(SDK_PROBE_URL, "https://www.tiktok.com/login");
        for required in [
            "HTMLMediaElement.prototype.play",
            "muted = true",
            "defaultMuted = true",
            "volume = 0",
            "MutationObserver",
            "pause()",
        ] {
            assert!(SDK_MEDIA_MUTE_JS.contains(required), "missing mute guard: {required}");
        }
    }

    #[test]
    fn probe_script_touches_no_credentials() {
        // The eval channel must stay content-free: no cookies, no storage, no requests.
        // (The room-close fallback uses its own separate script, never this one.)
        for banned in [
            "document.cookie",
            "localStorage",
            "fetch(",
            "XMLHttp",
            "credentials",
        ] {
            assert!(
                !SDK_PROBE_JS.contains(banned),
                "the probe script must not use {banned}"
            );
        }
    }

    #[test]
    fn probe_script_scans_scripts_and_resource_timing() {
        // The two channels that actually carry the URL on the current login page.
        assert!(SDK_PROBE_JS.contains("getEntriesByType"));
        assert!(SDK_PROBE_JS.contains("getElementsByTagName(\"script\")"));
        assert!(SDK_PROBE_JS.contains("webmssdk"));
        assert!(SDK_PROBE_JS.contains("mssdk"));
        // Relative URLs (both "/path" and "//host" shapes) resolve against the full
        // page URL, never by concatenating the bare protocol.
        assert!(SDK_PROBE_JS.contains("new URL(u,location.href)"));
        assert!(!SDK_PROBE_JS.contains("location.protocol+u;"));
    }

    #[test]
    fn probe_script_restores_the_page_title_after_publishing() {
        // The title channel only works because the window mirrors document.title to the
        // native title; restore the page's own title shortly after so the visible login
        // window does not keep the internal marker.
        assert!(SDK_PROBE_JS.contains("window.__afkSdkTitle"));
        assert!(SDK_PROBE_JS.contains("window.__afkSdkTitleTimer"));
        assert!(SDK_PROBE_JS.contains("setTimeout"));
        assert!(SDK_PROBE_JS.contains("1500"));
    }

    #[test]
    fn percent_decode_round_trips_title_channel() {
        assert_eq!(percent_decode("a%3Ab"), "a:b");
        assert_eq!(percent_decode("plain"), "plain");
        assert_eq!(percent_decode("bad%zz"), "bad%zz");
        // Pipes and hashes travel percent-encoded through the title channel.
        assert_eq!(percent_decode("%7Cs2r3"), "|s2r3");
    }

    #[test]
    fn url_shape_check_covers_the_mssdk_family() {
        // Plain webmssdk and versioned/masked variants.
        assert!(looks_like_sdk_url(
            "https://sf16-static.tiktokcdn.com/webmssdk/v1/webmssdk.js"
        ));
        assert!(looks_like_sdk_url(
            "https://static.tiktokcdn.com/mssdk/v5/sec.js"
        ));
        // Query strings do not break the .js path check.
        assert!(looks_like_sdk_url(
            "https://lf16-cdn-tos.tiktokcdn.com/obj/mssdk/sdk.js?x=1"
        ));
        // Generic sdk-named assets only qualify on a known CDN marker.
        assert!(looks_like_sdk_url(
            "https://sf16-website-login.neutral.ttwstatic.com/obj/ttcas/sdk.js"
        ));
        assert!(!looks_like_sdk_url("https://example.com/vendor/sdk.js"));
        // Rejections: wrong shape or non-JS.
        assert!(!looks_like_sdk_url("/webmssdk/webmssdk.js"));
        assert!(!looks_like_sdk_url(
            "https://sf16-static.tiktokcdn.com/webmssdk/v1/style.css"
        ));
        assert!(!looks_like_sdk_url(
            "https://sf16-static.tiktokcdn.com/webmssdk"
        ));
    }

    #[test]
    fn probe_payload_splits_candidates_and_diagnostic() {
        let payload =
            "https://a.tiktokcdn.com/webmssdk/x.js|https://b.ttwstatic.com/sdk/y.js#s12r45";
        let (candidates, diag) = parse_probe_payload(payload);
        assert_eq!(candidates.len(), 2);
        assert_eq!(diag, "s12r45");
        // Invalid entries are dropped; an empty candidate list still yields the diagnostic.
        let (none, diag) = parse_probe_payload("#s3r101");
        assert!(none.is_empty());
        assert_eq!(diag, "s3r101");
        // Cap at MAX_CANDIDATES.
        let many = (0..6)
            .map(|i| format!("https://x.tiktokcdn.com/webmssdk/v{i}.js"))
            .collect::<Vec<_>>()
            .join("|")
            + "#s9r9";
        let (capped, _) = parse_probe_payload(&many);
        assert_eq!(capped.len(), MAX_CANDIDATES);
    }

    #[test]
    fn html_scan_finds_plain_and_escaped_urls() {
        let plain = r#"<script src="https://sf16-static.tiktokcdn.com/webmssdk/v1.2.3/webmssdk.js"></script>"#;
        assert_eq!(
            extract_sdk_url(plain).as_deref(),
            Some("https://sf16-static.tiktokcdn.com/webmssdk/v1.2.3/webmssdk.js")
        );
        // JSON-escaped script payloads embed \/ sequences, and JS-escaped JSON may use \u002F.
        let escaped = r#"{"url":"https:\/\/sf19-static.tiktokcdn.com\/webmssdk.svxjs\/sec_1.js"}"#;
        assert_eq!(
            extract_sdk_url(escaped).as_deref(),
            Some("https://sf19-static.tiktokcdn.com/webmssdk.svxjs/sec_1.js")
        );
        let unicode_escaped =
            r#"{"url":"https:\u002F\u002Fsf16-website-login.neutral.ttwstatic.com\u002Fobj\u002Fwebmssdk.js"}"#;
        assert_eq!(
            extract_sdk_url(unicode_escaped).as_deref(),
            Some("https://sf16-website-login.neutral.ttwstatic.com/obj/webmssdk.js")
        );
        // Protocol-relative assets gain the https scheme.
        let relative =
            r#"<script src="//sf16-static.tiktokcdn.com/webmssdk/x/webmssdk.js"></script>"#;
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
        let host =
            url_host("https://sf16-tnst.tiktokcdn.com/webmssdk/v2/webmssdk.js").expect("host");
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
        let dir = std::env::temp_dir().join(format!("afklivedesk-sdk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).expect("temp dir");

        // Too small: rejected, nothing written.
        assert!(matches!(
            publish(&dir, b"tiny"),
            Err(SdkSyncError::TooSmall { .. })
        ));
        // Right size, wrong content: rejected.
        let noise = vec![b' '; MIN_SDK_BYTES + 10];
        assert!(matches!(
            publish(&dir, &noise),
            Err(SdkSyncError::BadContent)
        ));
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
            .join(format!(
                "{}.{}.tmp",
                signer::SDK_FILE_NAME,
                std::process::id()
            ))
            .exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn no_url_error_serializes_with_detail() {
        let error = SdkSyncError::NoUrl {
            detail: "ventana de sesion ausente; el HTML publico no referencio webmssdk".to_string(),
        };
        let json = serde_json::to_value(&error).unwrap();
        assert_eq!(json["kind"].as_str(), Some("no_url"));
        assert!(json["detail"]
            .as_str()
            .unwrap()
            .contains("ventana de sesion"));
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
            cache_path: Some(
                "C:/Users/x/AppData/Roaming/app.afklivedesk.desktop/vendor/webmssdk.js".to_string(),
            ),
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
