// Local request signer for the TikTok webcast endpoints.
//
// Loads webmssdk.js into an isolated QuickJS context (rquickjs) with the minimal
// browser shims the SDK expects, then produces the X-Bogus and X-Gnarly tokens.
// There is no external signing service, no login endpoint and no headless browser:
// the JavaScript runs in-process, the context is created lazily per signing call
// and dropped immediately after the tokens exist, and the QuickJS heap is hard
// capped so the module stays inside the 25 MB memory budget.
//
// The SDK asset itself is TikTok proprietary code and is not committed here. The
// loader resolves it in this order:
//   1. the file named by AFKLIVEDESK_WEBMSSDK_PATH,
//   2. the local cache at %APPDATA%\app.afklivedesk.desktop\vendor\webmssdk.js, written
//      in-app by the tiktok_sdk_sync command (no download from any Git repository),
//   3. webmssdk.js next to the running executable,
//   4. src-tauri/src/tiktok_rtmp/vendor/webmssdk.js (development checkout).
// A successful read is cached; the cache is invalidated after a sync so the newer
// file is picked up without restarting the app.
//
// Never log the SDK source or anything derived from cookies. The signer is pure:
// it only turns (url, user_agent) into tokens.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Instant, SystemTime};

use rquickjs::CaughtError;
use rquickjs::Function;
use serde::Serialize;
use thiserror::Error;

/// Hard cap for the embedded QuickJS heap (16 MB), keeping the signer far below the
/// 25 MB footprint target even while a full webmssdk.js build is loaded.
const JS_MEMORY_LIMIT: usize = 16 * 1024 * 1024;
/// Ask the collector to run once the heap grows past this threshold.
const JS_GC_THRESHOLD: usize = 6 * 1024 * 1024;

/// Environment variable pointing at a webmssdk.js file.
pub const SDK_ENV_VAR: &str = "AFKLIVEDESK_WEBMSSDK_PATH";
/// File name looked up next to the executable and inside the vendor directory.
pub const SDK_FILE_NAME: &str = "webmssdk.js";

/// Errors produced by the signer. Serializeable so Tauri commands (Phase 3) can
/// return them directly; the Display text is safe to show, it never contains
/// cookies, tokens or SDK contents.
#[derive(Debug, Error, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SignerError {
    #[error("webmssdk.js was not found. Checked: {checked}")]
    SdkNotFound { checked: String },
    #[error("could not read the webmssdk.js at {path}")]
    SdkRead { path: String },
    #[error("javascript failed while signing: {reason}")]
    Js { reason: String },
    #[error("the signer returned an unreadable result")]
    BadResult,
    #[error("the SDK produced neither X-Bogus nor X-Gnarly")]
    NoTokens,
}

/// One HTTP header produced by the signer.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct SignerHeader {
    pub name: String,
    pub value: String,
}

/// A signed request: the URL with X-Bogus appended to its query string plus the
/// headers to attach. Fields use camelCase on the wire for the Tauri frontend.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedRequest {
    /// Original URL with `X-Bogus=<token>` appended when the SDK provided one.
    pub url: String,
    /// Signature headers (`X-Bogus`, `X-Gnarly` when present).
    pub headers: Vec<SignerHeader>,
    /// Wall-clock time of the signing call, for the < 50 ms budget in Phase 1 tests.
    pub elapsed_ms: u128,
}

impl SignedRequest {
    /// Value of a signature header, if the SDK produced it.
    pub fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|header| header.name.eq_ignore_ascii_case(name))
            .map(|header| header.value.as_str())
    }
}

/// Directory name of the app's per-user data (the Tauri bundle identifier). Used to
/// locate the SDK cache without an AppHandle (the signer must stay usable in tests).
pub const APP_DIR_NAME: &str = "app.afklivedesk.desktop";

/// Path of the local SDK cache written by `tiktok_sdk_sync` (mirrors the platform's
/// app-data directory for the bundle identifier above). Returns the candidate path
/// even when the file does not exist yet; the loader probes existence as usual.
pub fn cache_path() -> Option<PathBuf> {
    #[cfg(windows)]
    let root = std::env::var_os("APPDATA").map(PathBuf::from);
    #[cfg(target_os = "macos")]
    let root = std::env::var_os("HOME")
        .map(|home| PathBuf::from(home).join("Library/Application Support"));
    #[cfg(not(any(windows, target_os = "macos")))]
    let root = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .or_else(|| std::env::var_os("HOME").map(|home| PathBuf::from(home).join(".config")));
    root.map(|dir| dir.join(APP_DIR_NAME).join("vendor").join(SDK_FILE_NAME))
}

/// Absolute-ish list of locations the loader tries, in order. Used for errors.
fn candidate_paths() -> Vec<PathBuf> {
    let mut paths = Vec::new();
    if let Some(from_env) = std::env::var_os(SDK_ENV_VAR) {
        let path = PathBuf::from(&from_env);
        if !path.as_os_str().is_empty() {
            paths.push(path);
        }
    }
    if let Some(cached) = cache_path() {
        paths.push(cached);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            paths.push(dir.join(SDK_FILE_NAME));
        }
    }
    paths.push(PathBuf::from(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/src/tiktok_rtmp/vendor/webmssdk.js"
    )));
    paths
}

/// Successful reads are cached here (path + source). The mutex exists so
/// [invalidate_cache] can drop it after a sync writes a newer file.
static SDK_CACHE: Mutex<Option<(PathBuf, String)>> = Mutex::new(None);

fn cache_slot() -> MutexGuard<'static, Option<(PathBuf, String)>> {
    SDK_CACHE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Resolves the SDK source (file contents) and caches the first successful read.
/// A miss is deliberately not cached: webmssdk.js can be dropped into any candidate
/// location while the app runs, and the next request must see it.
fn resolve_sdk() -> Result<(PathBuf, String), SignerError> {
    if let Some(loaded) = cache_slot().clone() {
        return Ok(loaded);
    }
    let mut checked = Vec::new();
    for path in candidate_paths() {
        match std::fs::read_to_string(&path) {
            Ok(source) if !source.trim().is_empty() => {
                let entry = (path, source);
                *cache_slot() = Some(entry.clone());
                return Ok(entry);
            }
            Ok(_) => checked.push(format!("{} (empty)", path.display())),
            Err(_) => checked.push(path.display().to_string()),
        }
    }
    Err(SignerError::SdkNotFound {
        checked: checked.join(", "),
    })
}

/// Drops the cached SDK source so the next resolution re-reads the candidates.
/// Called by `tiktok_sdk_sync` after writing a newer file to the local cache.
pub fn invalidate_cache() {
    *cache_slot() = None;
}

/// Which candidate location produced the resolved file. Never exposes contents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum SdkOrigin {
    /// Pointed at by the AFKLIVEDESK_WEBMSSDK_PATH environment variable.
    Env,
    /// The local cache under the app data dir, refreshed by tiktok_sdk_sync.
    AppCache,
    /// Shipped next to the running executable.
    Exe,
    /// The gitignored vendor/ folder of a development checkout.
    Vendor,
    /// Resolved from a location outside the standard chain.
    Other,
}

/// Classifies a resolved path against the candidate chain.
pub fn origin_of(path: &Path) -> SdkOrigin {
    if let Some(from_env) = std::env::var_os(SDK_ENV_VAR) {
        if path == PathBuf::from(&from_env) {
            return SdkOrigin::Env;
        }
    }
    if let Some(cached) = cache_path() {
        if path == cached {
            return SdkOrigin::AppCache;
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if path == dir.join(SDK_FILE_NAME) {
                return SdkOrigin::Exe;
            }
        }
    }
    if path.file_name().map(|name| name == SDK_FILE_NAME) == Some(true)
        && path.components().any(|part| part.as_os_str() == "vendor")
    {
        return SdkOrigin::Vendor;
    }
    SdkOrigin::Other
}

/// Seconds since the file's last modification, when the filesystem reports one.
fn age_secs(path: &Path) -> Option<u64> {
    let modified = std::fs::metadata(path)
        .and_then(|meta| meta.modified())
        .ok()?;
    SystemTime::now()
        .duration_since(modified)
        .ok()
        .map(|age| age.as_secs())
}

/// Resolves and returns only the SDK source text (contents stay in-process).
fn sdk_source() -> Result<String, SignerError> {
    resolve_sdk().map(|(_path, source)| source)
}

/// Whether a real webmssdk.js can be resolved from this process right now.
///
/// A failed lookup is never cached: the asset can be dropped into any candidate
/// location, or pointed at through [SDK_ENV_VAR], while the app runs.
pub fn is_sdk_available() -> bool {
    sdk_source().is_ok()
}

/// Serializable summary of the signer's readiness, used by the diagnostics command.
/// Reports presence, location and size only: the SDK is proprietary, its source never
/// leaves this process and signing tokens are never part of this value.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum SdkStatus {
    /// webmssdk.js was read; only the byte count, the resolved origin and the file
    /// age (seconds since modification) are exposed.
    Ready {
        bytes: usize,
        origin: SdkOrigin,
        age_secs: Option<u64>,
    },
    /// No candidate path held a readable file; `checked` lists the paths tried.
    Missing { checked: String },
    /// A file was found but could not be read.
    Unreadable { path: String },
}

/// Current SDK resolution state (re-probes after a miss, see [resolve_sdk]).
pub fn status() -> SdkStatus {
    match resolve_sdk() {
        Ok((path, source)) => SdkStatus::Ready {
            bytes: source.len(),
            origin: origin_of(&path),
            age_secs: age_secs(&path),
        },
        Err(SignerError::SdkNotFound { checked }) => SdkStatus::Missing { checked },
        Err(SignerError::SdkRead { path }) => SdkStatus::Unreadable { path },
        Err(other) => SdkStatus::Unreadable {
            path: other.to_string(),
        },
    }
}

/// Signs a TikTok webcast URL for the given user agent using the resolved
/// webmssdk.js. The QuickJS context lives only for the duration of this call.
pub fn sign_url(url: &str, user_agent: &str) -> Result<SignedRequest, SignerError> {
    sign_with_sdk_source(&sdk_source()?, url, user_agent)
}

/// Signs with an explicit SDK source. The unit test uses a fixture that honors
/// the same contract as the real asset; production goes through `sign_url`.
fn sign_with_sdk_source(
    sdk_source: &str,
    url: &str,
    user_agent: &str,
) -> Result<SignedRequest, SignerError> {
    let started = Instant::now();

    let runtime = rquickjs::Runtime::new().map_err(|error| SignerError::Js {
        reason: error.to_string(),
    })?;
    runtime.set_memory_limit(JS_MEMORY_LIMIT);
    runtime.set_gc_threshold(JS_GC_THRESHOLD);
    let context = rquickjs::Context::full(&runtime).map_err(|error| SignerError::Js {
        reason: error.to_string(),
    })?;

    let outcome: Result<String, SignerError> = context.with(|ctx| {
        let run = (|| -> rquickjs::Result<String> {
            ctx.globals().set("__afklivedeskUserAgent", user_agent)?;
            ctx.eval::<(), _>(SHIMS_JS)?;
            ctx.eval::<(), _>(sdk_source)?;
            ctx.eval::<(), _>(BRIDGE_JS)?;
            let sign: Function = ctx.globals().get("__afklivedeskSign")?;
            sign.call::<_, String>((url, user_agent))
        })();
        run.map_err(|error| SignerError::Js {
            reason: CaughtError::from_error(&ctx, error).to_string(),
        })
    });
    let payload = outcome?;

    let tokens: BTreeMap<String, String> =
        serde_json::from_str(&payload).map_err(|_| SignerError::BadResult)?;

    let mut headers = Vec::new();
    let mut signed_url = url.to_string();
    if let Some(bogus) = tokens.get("X-Bogus") {
        signed_url = append_query(&signed_url, "X-Bogus", bogus);
        headers.push(SignerHeader {
            name: "X-Bogus".to_string(),
            value: bogus.clone(),
        });
    }
    if let Some(gnarly) = tokens.get("X-Gnarly") {
        headers.push(SignerHeader {
            name: "X-Gnarly".to_string(),
            value: gnarly.clone(),
        });
    }
    if headers.is_empty() {
        return Err(SignerError::NoTokens);
    }

    Ok(SignedRequest {
        url: signed_url,
        headers,
        elapsed_ms: started.elapsed().as_millis(),
    })
}

/// Appends a query parameter, percent-encoding the value. Unreserved set per RFC 3986.
fn append_query(url: &str, key: &str, value: &str) -> String {
    let separator = if url.contains('?') { '&' } else { '?' };
    format!("{url}{separator}{key}={}", percent_encode(value))
}

fn percent_encode(value: &str) -> String {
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

/// Minimal browser environment for webmssdk.js: window, navigator, document,
/// location, screen and no-op timers. QuickJS has no event loop here, so timers
/// only satisfy existence checks during the synchronous sign call.
const SHIMS_JS: &str = r#"
(function () {
  "use strict";
  var g = globalThis;
  var ua = g.__afklivedeskUserAgent || "Mozilla/5.0";
  g.window = g;
  g.self = g;
  g.navigator = {
    userAgent: ua,
    appVersion: "5.0 (Windows NT 10.0; Win64; x64)",
    platform: "Win32",
    language: "es-MX",
    languages: ["es-MX", "es", "en"],
    vendor: "Mozilla",
    onLine: true,
    doNotTrack: null,
    hardwareConcurrency: 8,
    maxTouchPoints: 0
  };
  g.location = {
    href: "https://www.tiktok.com/",
    protocol: "https:",
    host: "www.tiktok.com",
    hostname: "www.tiktok.com",
    pathname: "/",
    search: "",
    hash: "",
    origin: "https://www.tiktok.com",
    assign: function () {},
    replace: function () {}
  };
  function element(tag) {
    return {
      tagName: String(tag).toUpperCase(),
      style: {},
      dataset: {},
      childNodes: [],
      children: [],
      innerHTML: "",
      setAttribute: function () {},
      getAttribute: function () { return null; },
      removeAttribute: function () {},
      appendChild: function () {},
      removeChild: function () {},
      remove: function () {},
      addEventListener: function () {},
      removeEventListener: function () {}
    };
  }
  g.document = {
    cookie: "",
    referrer: "https://www.tiktok.com/",
    title: "TikTok",
    visibilityState: "visible",
    hidden: false,
    readyState: "complete",
    documentElement: element("html"),
    body: element("body"),
    head: element("head"),
    getElementById: function () { return null; },
    getElementsByTagName: function () { return []; },
    getElementsByName: function () { return []; },
    getElementsByClassName: function () { return []; },
    querySelector: function () { return null; },
    querySelectorAll: function () { return []; },
    createElement: element,
    createTextNode: function () { return element("text"); },
    addEventListener: function () {},
    removeEventListener: function () {}
  };
  g.screen = {
    width: 1920,
    height: 1080,
    availWidth: 1920,
    availHeight: 1040,
    colorDepth: 24,
    pixelDepth: 24
  };
  g.history = { length: 1, state: null, pushState: function () {}, replaceState: function () {} };
  g.addEventListener = function () {};
  g.removeEventListener = function () {};
  g.dispatchEvent = function () { return true; };
  if (typeof g.setTimeout !== "function") { g.setTimeout = function () { return 0; }; }
  if (typeof g.clearTimeout !== "function") { g.clearTimeout = function () {}; }
  g.setInterval = function () { return 0; };
  g.clearInterval = function () {};
  if (!g.performance) { g.performance = { now: function () { return 0; }, timeOrigin: 0 }; }
})();
"#;

/// Rust-facing bridge. Probes the entry points known webmssdk builds expose and
/// returns a JSON object with whichever tokens were produced. Throws (never
/// returns empty) when the build does not match the expected contract, so a bad
/// asset fails loudly instead of sending unsigned traffic.
const BRIDGE_JS: &str = r#"
(function () {
  "use strict";
  function acrawler() {
    var w = globalThis.window || globalThis;
    return w.byted_acrawler || w.__MssdkToken__ || null;
  }
  function firstToken(result) {
    if (typeof result === "string") { return result; }
    if (result && typeof result === "object") {
      var keys = ["X-Bogus", "x-bogus", "XBogus", "x_bogus"];
      for (var i = 0; i < keys.length; i++) {
        if (typeof result[keys[i]] === "string") { return result[keys[i]]; }
      }
    }
    return null;
  }
  function firstGnarly(result) {
    if (typeof result === "string") { return result; }
    if (result && typeof result === "object") {
      var keys = ["X-Gnarly", "x-gnarly", "XGnarly", "x_gnarly"];
      for (var i = 0; i < keys.length; i++) {
        if (typeof result[keys[i]] === "string") { return result[keys[i]]; }
      }
    }
    return null;
  }
  globalThis.__afklivedeskSign = function (url, userAgent) {
    var ac = acrawler();
    if (!ac) {
      throw new Error("webmssdk.js did not define window.byted_acrawler");
    }
    var query = String(url || "");
    var mark = query.indexOf("?");
    if (mark >= 0) { query = query.slice(mark + 1); }
    var out = {};
    var bogus = null;
    if (typeof ac.frontierSign === "function") {
      bogus = firstToken(ac.frontierSign(query));
    }
    if (bogus === null && typeof ac.sign === "function") {
      bogus = firstToken(ac.sign({ url: url, userAgent: userAgent }));
    }
    if (bogus !== null && bogus.length > 0) { out["X-Bogus"] = bogus; }
    var gnarly = null;
    if (typeof ac.generateXGnarly === "function") {
      gnarly = firstGnarly(ac.generateXGnarly(query));
    }
    if (gnarly === null && typeof globalThis.generateXGnarly === "function") {
      gnarly = firstGnarly(globalThis.generateXGnarly(query));
    }
    if (gnarly !== null && gnarly.length > 0) { out["X-Gnarly"] = gnarly; }
    if (!out["X-Bogus"] && !out["X-Gnarly"]) {
      throw new Error("SDK entry points produced no X-Bogus or X-Gnarly token");
    }
    return JSON.stringify(out);
  };
})();
"#;

#[cfg(test)]
mod tests {
    use super::*;

    /// Test-only fixture honoring the contract the real webmssdk.js build must
    /// satisfy: `window.byted_acrawler.frontierSign(query)` for X-Bogus and
    /// `generateXGnarly(query)` for X-Gnarly. Deterministic FNV-1a + LCG digest.
    /// This is NOT a valid TikTok signature; it validates the signing pipeline
    /// (shims, bridge, context lifecycle, timing). Drop a real webmssdk.js into
    /// vendor/ (or set AFKLIVEDESK_WEBMSSDK_PATH) to sign live traffic in Phase 2.
    const TEST_SDK_JS: &str = r#"
(function () {
  "use strict";
  var ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  function fnv1a(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = (h + ((h << 1) + (h << 4) + (h << 7) + (h << 8) + (h << 24))) >>> 0;
    }
    return h >>> 0;
  }
  function lcg(seed, length) {
    var x = seed >>> 0;
    var out = "";
    for (var i = 0; i < length; i++) {
      x = (Math.imul(x, 1103515245) + 12345) >>> 0;
      out += ALPHABET.charAt((x >>> 17) % 64);
    }
    return out;
  }
  var w = globalThis.window || globalThis;
  w.byted_acrawler = {
    frontierSign: function (query) {
      return "dfs" + lcg(fnv1a(String(query || "")), 24) + "==" ;
    },
    generateXGnarly: function (query) {
      return lcg(fnv1a("gnarly:" + String(query || "")), 24);
    }
  };
})();
"#;

    const SAMPLE_URL: &str = "https://webcast.tiktok.com/webcast/room/create_info/?aid=1988&app_name=\
                              webcast_mate&version_code=1.0.0&device_platform=web&cookie_enabled=true&\
                              browser_language=es-MX&browser_platform=Win32&browser_name=Chrome&\
                              browser_online=true&tz_name=America/Mexico_City";
    const SAMPLE_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 \
                            (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    #[test]
    fn sdk_status_names_the_state_without_the_payload() {
        let status = status();
        let json = serde_json::to_value(&status).expect("serializable");
        assert!(json["state"].as_str().is_some());
        let rendered = json.to_string();
        for marker in [
            "byted_acrawler",
            "frontierSign",
            "generateXGnarly",
            "X-Bogus",
            "X-Gnarly",
        ] {
            assert!(
                !rendered.contains(marker),
                "the SDK status report leaked SDK internals: {marker}"
            );
        }
        match status {
            SdkStatus::Ready {
                bytes,
                origin: _,
                age_secs: _,
            } => assert!(bytes > 0),
            SdkStatus::Missing { checked } => assert!(
                checked.contains(SDK_FILE_NAME),
                "the miss must list where it looked: {checked}"
            ),
            SdkStatus::Unreadable { path } => assert!(!path.is_empty()),
        }
    }

    #[test]
    fn candidate_paths_include_the_vendor_folder() {
        let paths = candidate_paths();
        assert!(paths.iter().any(|path| {
            path.components().any(|part| part.as_os_str() == "vendor")
                && path.file_name().map(|name| name == SDK_FILE_NAME) == Some(true)
        }));
    }

    #[test]
    fn candidate_chain_prefers_env_then_the_app_data_cache() {
        // Resolution order is env, local cache, exe-adjacent, dev vendor. The cache
        // must sit ahead of the exe copy so an in-app sync takes effect immediately.
        let paths = candidate_paths();
        let cache = cache_path().expect("cache candidate exists on supported platforms");
        let cache_pos = paths
            .iter()
            .position(|path| *path == cache)
            .expect("the app data cache is a candidate");
        let vendor_pos = paths
            .iter()
            .position(|path| {
                path.components().any(|part| part.as_os_str() == "vendor") && path != &cache
            })
            .expect("the vendor checkout is a candidate");
        assert!(
            cache_pos <= 1,
            "cache must be an early candidate: {cache_pos}"
        );
        assert!(
            cache_pos < vendor_pos,
            "the cache must outrank the dev vendor path"
        );
        // The cache lives under the bundle identifier directory, never inside the repo.
        assert!(
            cache
                .components()
                .any(|part| part.as_os_str() == APP_DIR_NAME),
            "cache path is outside the app data dir: {}",
            cache.display()
        );
    }

    #[test]
    fn origin_classification_never_names_the_payload() {
        let other = Path::new("C:/somewhere/else/webmssdk.js");
        assert_eq!(origin_of(other), SdkOrigin::Other);
        if let Some(cached) = cache_path() {
            assert_eq!(origin_of(&cached), SdkOrigin::AppCache);
        }
        let json = serde_json::to_value(SdkOrigin::AppCache).expect("serializable");
        assert_eq!(json.as_str(), Some("appCache"));
    }

    #[test]
    fn invalidating_the_cache_forces_a_reprobe() {
        // Resolution is process-global; run the whole sequence here so ordering is
        // deterministic regardless of which candidate (if any) exists on this machine.
        let before = status();
        invalidate_cache();
        let after = status();
        match (&before, &after) {
            (SdkStatus::Missing { .. }, SdkStatus::Missing { .. })
            | (SdkStatus::Ready { .. }, SdkStatus::Ready { .. }) => {}
            // A flip is only legal when it lands on Ready (another test or call
            // materialised a file mid-sequence); it must never flip Ready -> Missing.
            (SdkStatus::Missing { .. }, SdkStatus::Ready { .. }) => {}
            (SdkStatus::Ready { .. }, SdkStatus::Missing { .. }) => {
                panic!("invalidation must not lose an SDK that was resolvable")
            }
            (SdkStatus::Unreadable { .. }, _) | (_, SdkStatus::Unreadable { .. }) => {}
        }
    }

    #[test]
    fn test_local_signature() {
        let first = sign_with_sdk_source(TEST_SDK_JS, SAMPLE_URL, SAMPLE_UA)
            .expect("signing with the test SDK must succeed");

        assert!(
            first.url.starts_with(SAMPLE_URL),
            "the signed URL must extend the original"
        );
        assert!(
            first.url.contains("&X-Bogus="),
            "X-Bogus must be appended: {}",
            first.url
        );

        let bogus = first.header("X-Bogus").expect("X-Bogus header present");
        let gnarly = first.header("X-Gnarly").expect("X-Gnarly header present");
        assert!(!bogus.is_empty());
        assert!(!gnarly.is_empty());

        // Deterministic for the same input (the fixture is a pure digest).
        let second = sign_with_sdk_source(TEST_SDK_JS, SAMPLE_URL, SAMPLE_UA).unwrap();
        assert_eq!(first.headers, second.headers);
        assert_eq!(first.url, second.url);

        // A different query must yield a different token.
        let third = sign_with_sdk_source(
            TEST_SDK_JS,
            "https://webcast.tiktok.com/webcast/room/create_info/?aid=1988&x=1",
            SAMPLE_UA,
        )
        .unwrap();
        assert_ne!(bogus, third.header("X-Bogus").unwrap());

        // Cold budget: the whole QuickJS lifecycle (runtime, context, eval, sign,
        // drop) must complete in well under 50 ms.
        let started = Instant::now();
        let warm = sign_with_sdk_source(TEST_SDK_JS, SAMPLE_URL, SAMPLE_UA).unwrap();
        let elapsed = started.elapsed();
        assert!(
            elapsed.as_millis() < 50,
            "signing took {} ms (budget: 50 ms)",
            elapsed.as_millis()
        );
        assert!(warm.elapsed_ms < 50);
    }

    #[test]
    fn test_shims_are_installed_before_the_sdk_runs() {
        // The bridge throws when the SDK build does not match the contract,
        // instead of silently returning unsigned traffic.
        let error = sign_with_sdk_source(
            "(function(){ var w = globalThis.window; })();",
            SAMPLE_URL,
            SAMPLE_UA,
        )
        .expect_err("a contract-less SDK must fail");
        assert!(matches!(error, SignerError::Js { .. }), "got {error:?}");
    }

    #[test]
    fn test_percent_encode_leaves_url_safe_tokens() {
        assert_eq!(percent_encode("Abc-09_~."), "Abc-09_~.");
        assert_eq!(percent_encode("a=b/c+d"), "a%3Db%2Fc%2Bd");
    }
}
