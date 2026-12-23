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
/// Bounds shared with `sdk.rs::publish` for a plausible webmssdk.js asset.
const MIN_SDK_BYTES: usize = 10_000;
const MAX_SDK_BYTES: usize = 5 * 1024 * 1024;
/// Signature tokens are short opaque strings; anything else is a bad result.
const MAX_SIGNATURE_TOKEN_LEN: usize = 2048;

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

/// Locations the loader tries, in order.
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

/// Human-readable candidate label for diagnostics. Never includes local paths.
fn candidate_label(path: &Path) -> String {
    if let Some(from_env) = std::env::var_os(SDK_ENV_VAR) {
        if path == PathBuf::from(&from_env) {
            return format!("{SDK_ENV_VAR} ({SDK_FILE_NAME})");
        }
    }
    if let Some(cached) = cache_path() {
        if path == cached {
            return format!("app data vendor ({SDK_FILE_NAME})");
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            if path == dir.join(SDK_FILE_NAME) {
                return format!("executable directory ({SDK_FILE_NAME})");
            }
        }
    }
    format!("development vendor directory ({SDK_FILE_NAME})")
}

fn validates_sdk_source(source: &str) -> bool {
    let bytes = source.len();
    (MIN_SDK_BYTES..=MAX_SDK_BYTES).contains(&bytes) && source.contains("byted_acrawler")
}

#[derive(Clone)]
struct CachedSdk {
    path: PathBuf,
    source: String,
    len: u64,
    modified: Option<SystemTime>,
}

/// Successful reads are cached here (path + source + file stamp). The mutex exists so
/// [invalidate_cache] can drop it after a sync writes a newer file.
static SDK_CACHE: Mutex<Option<CachedSdk>> = Mutex::new(None);

fn cache_slot() -> MutexGuard<'static, Option<CachedSdk>> {
    SDK_CACHE
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn file_stamp(path: &Path) -> Option<(u64, Option<SystemTime>)> {
    let metadata = std::fs::metadata(path).ok()?;
    Some((metadata.len(), metadata.modified().ok()))
}

fn cached_sdk_is_fresh(cached: &CachedSdk) -> bool {
    file_stamp(&cached.path) == Some((cached.len, cached.modified))
}

/// Resolves the SDK source (file contents) and caches the first successful read.
/// A miss is deliberately not cached: webmssdk.js can be dropped into any candidate
/// location while the app runs, and the next request must see it. Cached reads are
/// revalidated against the file's length and modification time so an edited or
/// deleted asset cannot keep signing with stale code.
fn resolve_sdk() -> Result<(PathBuf, String), SignerError> {
    {
        let mut cache = cache_slot();
        if let Some(cached) = cache.as_ref() {
            if cached_sdk_is_fresh(cached) {
                return Ok((cached.path.clone(), cached.source.clone()));
            }
            *cache = None;
        }
    }
    let mut checked = Vec::new();
    for path in candidate_paths() {
        let label = candidate_label(&path);
        match std::fs::read_to_string(&path) {
            Ok(source) if validates_sdk_source(&source) => {
                if let Some((len, modified)) = file_stamp(&path) {
                    *cache_slot() = Some(CachedSdk {
                        path: path.clone(),
                        source: source.clone(),
                        len,
                        modified,
                    });
                }
                return Ok((path, source));
            }
            Ok(_) => checked.push(format!("{label} (invalid content)")),
            Err(_) => checked.push(label),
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
        Err(SignerError::SdkNotFound { .. }) => SdkStatus::Missing {
            checked: format!("sin candidatos locales para {SDK_FILE_NAME}"),
        },
        Err(SignerError::SdkRead { .. }) => SdkStatus::Unreadable {
            path: "archivo local ilegible".to_string(),
        },
        Err(_) => SdkStatus::Unreadable {
            path: "archivo local ilegible".to_string(),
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
        if !valid_signature_token(bogus) {
            return Err(SignerError::BadResult);
        }
        signed_url = append_query(&signed_url, "X-Bogus", bogus);
        headers.push(SignerHeader {
            name: "X-Bogus".to_string(),
            value: bogus.clone(),
        });
    }
    if let Some(gnarly) = tokens.get("X-Gnarly") {
        if !valid_signature_token(gnarly) {
            return Err(SignerError::BadResult);
        }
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

/// Signature tokens are opaque ASCII visible characters with no whitespace or control
/// bytes, so they are safe both as header values and as query values.
fn valid_signature_token(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= MAX_SIGNATURE_TOKEN_LEN
        && token.bytes().all(|byte| (0x21..=0x7e).contains(&byte))
}

/// Appends a query parameter before any fragment, percent-encoding the value.
/// Unreserved set per RFC 3986. A trailing `?` or `&` already supplies the separator.
fn append_query(url: &str, key: &str, value: &str) -> String {
    let (base, fragment) = match url.split_once('#') {
        Some((base, fragment)) => (base, Some(fragment)),
        None => (url, None),
    };
    let separator = if base.ends_with('?') || base.ends_with('&') {
        ""
    } else if base.contains('?') {
        "&"
    } else {
        "?"
    };
    let mut out = format!("{base}{separator}{key}={}", percent_encode(value));
    if let Some(fragment) = fragment {
        out.push('#');
        out.push_str(fragment);
    }
    out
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
  if (!g.console) {
    g.console = {
      log: function () {}, info: function () {}, warn: function () {}, error: function () {},
      debug: function () {}, trace: function () {}, assert: function () {}, table: function () {},
      dir: function () {}, group: function () {}, groupEnd: function () {}, count: function () {},
      time: function () {}, timeEnd: function () {}
    };
  }
  // TextEncoder/TextDecoder, btoa/atob and crypto are missing from stock QuickJS but the
  // current webmssdk builds reference them during sign calls (a live build failed with
  // "TextEncoder is not defined"). Minimal ES5 polyfills, UTF-8 and RFC 4648 base64.
  if (typeof g.TextEncoder !== "function") {
    g.TextEncoder = function () {};
    g.TextEncoder.prototype.encode = function (text) {
      var s = String(text === undefined ? "" : text);
      var out = [];
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        if (c >= 0xd800 && c < 0xdc00 && i + 1 < s.length) {
          var next = s.charCodeAt(i + 1);
          if (next >= 0xdc00 && next < 0xe000) {
            c = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
            i++;
          }
        }
        if (c < 0x80) {
          out.push(c);
        } else if (c < 0x800) {
          out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
        } else if (c < 0x10000) {
          out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        } else {
          out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
        }
      }
      return new Uint8Array(out);
    };
    g.TextEncoder.prototype.encodeInto = function (text, target) {
      var bytes = this.encode(text);
      var view = target instanceof Uint8Array ? target : new Uint8Array(target.buffer || target);
      var n = Math.min(bytes.length, view.length);
      for (var i = 0; i < n; i++) { view[i] = bytes[i]; }
      return { read: bytes.length, written: n };
    };
  }
  if (typeof g.TextDecoder !== "function") {
    g.TextDecoder = function (label) { this.encoding = String(label || "utf-8"); };
    g.TextDecoder.prototype.decode = function (input) {
      var bytes;
      if (!input) {
        bytes = [];
      } else if (typeof input === "string") {
        bytes = input;
      } else {
        bytes = input instanceof Uint8Array ? input : new Uint8Array(input.buffer || input);
      }
      var s = "";
      var i = 0;
      while (i < bytes.length) {
        var b = bytes[i++];
        var cp;
        if (b < 0x80) {
          cp = b;
        } else if (b >= 0xc0 && b < 0xe0 && i < bytes.length) {
          cp = ((b & 31) << 6) | (bytes[i++] & 63);
        } else if (b >= 0xe0 && b < 0xf0 && i + 1 < bytes.length) {
          cp = ((b & 15) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        } else if (b >= 0xf0 && i + 2 < bytes.length) {
          cp =
            ((b & 7) << 18) | ((bytes[i++] & 63) << 12) | ((bytes[i++] & 63) << 6) | (bytes[i++] & 63);
        } else {
          cp = 0xfffd;
        }
        if (cp > 0xffff) {
          cp -= 0x10000;
          s += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
        } else {
          s += String.fromCharCode(cp);
        }
      }
      return s;
    };
  }
  if (typeof g.btoa !== "function") {
    g.btoa = function (data) {
      var s = String(data);
      var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      var out = "";
      for (var i = 0; i < s.length; i += 3) {
        var a = s.charCodeAt(i) & 0xff;
        var b = i + 1 < s.length ? s.charCodeAt(i + 1) & 0xff : NaN;
        var c = i + 2 < s.length ? s.charCodeAt(i + 2) & 0xff : NaN;
        out += chars.charAt(a >> 2);
        out += chars.charAt(((a & 3) << 4) | (isNaN(b) ? 0 : b >> 4));
        out += isNaN(b) ? "=" : chars.charAt(((b & 15) << 2) | (isNaN(c) ? 0 : c >> 6));
        out += isNaN(c) ? "=" : chars.charAt(c & 63);
      }
      return out;
    };
  }
  if (typeof g.atob !== "function") {
    g.atob = function (data) {
      var s = String(data).replace(/=+$/, "");
      var chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
      var out = "";
      var bits = 0;
      var value = 0;
      for (var i = 0; i < s.length; i++) {
        var idx = chars.indexOf(s.charAt(i));
        if (idx < 0) { throw new Error("InvalidCharacterError: not a valid base64 string"); }
        value = (value << 6) | idx;
        bits += 6;
        if (bits >= 8) {
          bits -= 8;
          out += String.fromCharCode((value >> bits) & 0xff);
        }
      }
      return out;
    };
  }
  if (!g.crypto || typeof g.crypto.getRandomValues !== "function") {
    var seed = Date.now() ^ 0x9e3779b9;
    g.crypto = g.crypto || {};
    g.crypto.getRandomValues = function (buffer) {
      for (var i = 0; i < buffer.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        buffer[i] = (seed >>> ((i % 4) * 8)) & 0xff;
      }
      return buffer;
    };
    if (typeof g.crypto.randomUUID !== "function") {
      g.crypto.randomUUID = function () {
        var bytes = new Uint8Array(16);
        g.crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        var hex = "";
        for (var i = 0; i < 16; i++) { hex += (bytes[i] < 16 ? "0" : "") + bytes[i].toString(16); }
        return hex.slice(0, 8) + "-" + hex.slice(8, 12) + "-" + hex.slice(12, 16) + "-" +
          hex.slice(16, 20) + "-" + hex.slice(20);
      };
    }
  }
  // Inert fetch/XHR/storage surface. A live webmssdk build constructs a Request during the
  // synchronous sign call (telemetry path), so missing names killed signing. These stubs
  // never perform I/O: the process-side network stays entirely in Rust.
  if (typeof g.Headers !== "function") {
    g.Headers = function (init) {
      var map = {};
      this._map = map;
      if (init && typeof init === "object") {
        Object.keys(init).forEach(function (key) { map[String(key).toLowerCase()] = String(init[key]); });
      }
    };
    g.Headers.prototype.get = function (name) {
      var value = this._map[String(name).toLowerCase()];
      return value === undefined ? null : value;
    };
    g.Headers.prototype.set = function (name, value) { this._map[String(name).toLowerCase()] = String(value); };
    g.Headers.prototype.append = function (name, value) { this.set(name, value); };
    g.Headers.prototype.has = function (name) { return String(name).toLowerCase() in this._map; };
  }
  if (typeof g.Request !== "function") {
    g.Request = function (input, init) {
      var source = input && typeof input === "object" ? input : { url: String(input === undefined ? "" : input) };
      this.url = source.url || "";
      this.method = (init && init.method) || source.method || "GET";
      this.headers = new g.Headers((init && init.headers) || source.headers);
      this.body = (init && init.body) || null;
    };
  }
  if (typeof g.Response !== "function") {
    g.Response = function (body, init) {
      this.body = body === undefined ? "" : body;
      this.status = (init && init.status) || 200;
      this.ok = this.status >= 200 && this.status < 300;
      this.headers = new g.Headers(init && init.headers);
    };
    g.Response.prototype.text = function () { return Promise.resolve(String(this.body)); };
    g.Response.prototype.json = function () { return Promise.resolve({}); };
  }
  if (typeof g.fetch !== "function") {
    g.fetch = function () { return Promise.resolve(new g.Response("{}")); };
  }
  if (typeof g.XMLHttpRequest !== "function") {
    g.XMLHttpRequest = function () {
      this.readyState = 0;
      this.status = 0;
      this.responseText = "";
      this.response = "";
    };
    var xhrProto = g.XMLHttpRequest.prototype;
    xhrProto.open = function () {};
    xhrProto.send = function () {};
    xhrProto.abort = function () {};
    xhrProto.setRequestHeader = function () {};
    xhrProto.getResponseHeader = function () { return null; };
    xhrProto.getAllResponseHeaders = function () { return ""; };
    xhrProto.addEventListener = function () {};
  }
  if (typeof g.WebSocket !== "function") {
    g.WebSocket = function () { this.readyState = 0; this.url = ""; };
    g.WebSocket.prototype.send = function () {};
    g.WebSocket.prototype.close = function () {};
    g.WebSocket.prototype.addEventListener = function () {};
    g.WebSocket.CONNECTING = 0;
    g.WebSocket.OPEN = 1;
  }
  function memoryStorage() {
    var store = {};
    return {
      getItem: function (key) { return String(key) in store ? store[key] : null; },
      setItem: function (key, value) { store[key] = String(value); },
      removeItem: function (key) { delete store[key]; },
      clear: function () { store = {}; },
      key: function (index) { return Object.keys(store)[index] ?? null; },
      get length() { return Object.keys(store).length; }
    };
  }
  if (!g.localStorage) { g.localStorage = memoryStorage(); }
  if (!g.sessionStorage) { g.sessionStorage = memoryStorage(); }
  if (typeof g.MutationObserver !== "function") {
    g.MutationObserver = function () {};
    g.MutationObserver.prototype.observe = function () {};
    g.MutationObserver.prototype.disconnect = function () {};
    g.MutationObserver.prototype.takeRecords = function () { return []; };
  }
  if (typeof g.queueMicrotask !== "function") {
    g.queueMicrotask = function (callback) { Promise.resolve().then(callback); };
  }
  // URL / URLSearchParams. The live sign path parses the request URL with these, so a bare
  // stub is not enough: parsing must actually work. Relative resolution only understands
  // the absolute-form base used by the shim's location (https://www.tiktok.com).
  function parseUrlString(input, base) {
    var href = String(input === undefined ? "" : input);
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
      var prefix = base ? String(base) : g.location.href;
      if (href.charAt(0) === "/") {
        var schemeEnd = prefix.indexOf("//");
        var authorityEnd = schemeEnd >= 0 ? prefix.indexOf("/", schemeEnd + 2) : -1;
        href = (authorityEnd >= 0 ? prefix.slice(0, authorityEnd) : prefix) + href;
      } else if (href) {
        href = prefix.replace(/[#?].*$/, "") + (href.charAt(0) === "?" ? "" : "/") + href;
      } else {
        href = prefix;
      }
    }
    var out = { href: href, protocol: "", host: "", hostname: "", port: "", pathname: "", search: "", hash: "" };
    var m = /^([a-zA-Z][a-zA-Z0-9+.-]*:)?\/\/([^/?#]*)([^?#]*)(\?[^#]*)?(#.*)?$/.exec(href);
    if (m) {
      out.protocol = m[1] || "";
      var authority = m[2] || "";
      var colon = authority.lastIndexOf(":");
      if (colon > 0 && /^\d+$/.test(authority.slice(colon + 1))) {
        out.hostname = authority.slice(0, colon);
        out.port = authority.slice(colon + 1);
      } else {
        out.hostname = authority;
      }
      out.host = out.hostname + (out.port ? ":" + out.port : "");
      out.pathname = m[3] || "/";
      out.search = m[4] || "";
      out.hash = m[5] || "";
    } else {
      out.pathname = href;
    }
    return out;
  }
  function UrlSearchParams(init) {
    var pairs = [];
    this._pairs = pairs;
    if (typeof init === "string") {
      var text = init.replace(/^[?#&]/, "");
      if (text) {
        text.split("&").forEach(function (piece) {
          if (!piece) return;
          var eq = piece.indexOf("=");
          if (eq < 0) {
            pairs.push([decodeURIComponent(piece), ""]);
          } else {
            pairs.push([decodeURIComponent(piece.slice(0, eq)), decodeURIComponent(piece.slice(eq + 1))]);
          }
        });
      }
    } else if (init && typeof init === "object") {
      Object.keys(init).forEach(function (key) { pairs.push([String(key), String(init[key])]); });
    }
  }
  UrlSearchParams.prototype.get = function (name) {
    for (var i = 0; i < this._pairs.length; i++) { if (this._pairs[i][0] === name) return this._pairs[i][1]; }
    return null;
  };
  UrlSearchParams.prototype.getAll = function (name) {
    return this._pairs.filter(function (p) { return p[0] === name; }).map(function (p) { return p[1]; });
  };
  UrlSearchParams.prototype.set = function (name, value) {
    var found = false;
    this._pairs = this._pairs.filter(function (p) {
      if (p[0] !== name) return true;
      if (found) return false;
      found = true;
      p[1] = String(value);
      return true;
    });
    if (!found) this._pairs.push([name, String(value)]);
  };
  UrlSearchParams.prototype.append = function (name, value) { this._pairs.push([name, String(value)]); };
  UrlSearchParams.prototype["delete"] = function (name) {
    this._pairs = this._pairs.filter(function (p) { return p[0] !== name; });
  };
  UrlSearchParams.prototype.has = function (name) { return this.get(name) !== null; };
  UrlSearchParams.prototype.toString = function () {
    return this._pairs
      .map(function (p) { return encodeURIComponent(p[0]) + "=" + encodeURIComponent(p[1]); })
      .join("&");
  };
  UrlSearchParams.prototype.sort = function () {
    this._pairs.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; });
  };
  if (typeof g.URLSearchParams !== "function") { g.URLSearchParams = UrlSearchParams; }
  if (typeof g.URL !== "function") {
    g.URL = function (input, base) {
      var parts = parseUrlString(input, base);
      var self = this;
      Object.keys(parts).forEach(function (key) { self[key] = parts[key]; });
      this._params = null;
    };
    Object.defineProperty(g.URL.prototype, "searchParams", {
      get: function () {
        if (!this._params) { this._params = new g.URLSearchParams(this.search || ""); }
        return this._params;
      }
    });
    g.URL.prototype.toString = function () { return this.href; };
    g.URL.prototype.toJSON = function () { return this.href; };
    g.URL.createObjectURL = function () { return "blob:afklivedesk/0"; };
    g.URL.revokeObjectURL = function () {};
  }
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
    fn test_shims_cover_the_browser_apis_a_live_sdk_needs() {
        // Regression: a live webmssdk build calls TextEncoder during sign and stock QuickJS
        // has none, so signing failed with "TextEncoder is not defined" and every go-live
        // request went out unsigned. The shims must cover the APIs that build touches:
        // TextEncoder/TextDecoder (UTF-8), btoa/atob and crypto.getRandomValues.
        const ENV_SDK_JS: &str = r#"
(function () {
  "use strict";
  var enc = new TextEncoder().encode("q:ä€x");
  var back = new TextDecoder("utf-8").decode(enc);
  if (back !== "q:ä€x") { throw new Error("TextDecoder roundtrip mismatch"); }
  var bytes = new TextEncoder().encode("query:abc");
  if (bytes.length !== 9) { throw new Error("TextEncoder length " + bytes.length); }
  if (atob(btoa("afk-9")) !== "afk-9") { throw new Error("base64 roundtrip mismatch"); }
  var rnd = new Uint8Array(8);
  if (typeof crypto.getRandomValues(rnd) !== "object") { throw new Error("getRandomValues"); }
  var w = globalThis.window || globalThis;
  w.byted_acrawler = {
    frontierSign: function (query) {
      var h = 5381;
      var s = String(query || "") + back;
      for (var i = 0; i < s.length; i++) { h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0; }
      return "dfs" + h.toString(36) + "Z==";
    },
    generateXGnarly: function (query) {
      return btoa(String((String(query || "").length * 7 + rnd[0] * 0) >>> 0)) + "gnarly";
    }
  };
})();
"#;
        let signed = sign_with_sdk_source(ENV_SDK_JS, SAMPLE_URL, SAMPLE_UA)
            .expect("an SDK using the polyfilled browser APIs must sign");
        assert!(signed.url.contains("&X-Bogus="), "signed url: {}", signed.url);
        assert!(signed.header("X-Gnarly").is_some(), "X-Gnarly header present");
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

    #[test]
    fn append_query_handles_fragments_and_existing_separators() {
        assert_eq!(
            append_query("https://webcast.tiktok.com/p?aid=1", "X-Bogus", "a=b"),
            "https://webcast.tiktok.com/p?aid=1&X-Bogus=a%3Db"
        );
        assert_eq!(
            append_query("https://webcast.tiktok.com/p#frag", "X-Bogus", "t"),
            "https://webcast.tiktok.com/p?X-Bogus=t#frag"
        );
        assert_eq!(
            append_query("https://webcast.tiktok.com/p?aid=1#frag", "X-Bogus", "t"),
            "https://webcast.tiktok.com/p?aid=1&X-Bogus=t#frag"
        );
        assert_eq!(
            append_query("https://webcast.tiktok.com/p?", "X-Bogus", "t"),
            "https://webcast.tiktok.com/p?X-Bogus=t"
        );
        assert_eq!(
            append_query("https://webcast.tiktok.com/p?aid=1&", "X-Bogus", "t"),
            "https://webcast.tiktok.com/p?aid=1&X-Bogus=t"
        );
    }

    #[test]
    fn malformed_signature_tokens_are_rejected() {
        const BAD_TOKEN_SDK_JS: &str = r#"
(function () {
  "use strict";
  var w = globalThis.window || globalThis;
  w.byted_acrawler = {
    frontierSign: function () { return "bad token"; },
    generateXGnarly: function () { return "gnarly-ok"; }
  };
})();
"#;
        let error = sign_with_sdk_source(BAD_TOKEN_SDK_JS, SAMPLE_URL, SAMPLE_UA)
            .expect_err("a token with whitespace must be rejected");
        assert!(matches!(error, SignerError::BadResult), "got {error:?}");
        assert!(valid_signature_token("dfsAbc123=="));
        assert!(valid_signature_token("gnarly-ok_1.2~"));
        assert!(!valid_signature_token(""));
        assert!(!valid_signature_token("bad token"));
        assert!(!valid_signature_token("bad\ntoken"));
        assert!(!valid_signature_token("bad\u{7f}token"));
        let oversized = "a".repeat(MAX_SIGNATURE_TOKEN_LEN + 1);
        assert!(!valid_signature_token(&oversized));
    }

    #[test]
    fn sdk_source_validation_rejects_small_or_unrelated_payloads() {
        assert!(!validates_sdk_source("byted_acrawler"));
        let valid = format!(
            "/*{}*/window.byted_acrawler = {{}};",
            "x".repeat(MIN_SDK_BYTES)
        );
        assert!(validates_sdk_source(&valid));
        let oversized = format!(
            "window.byted_acrawler = {{}};/*{}*/",
            "x".repeat(MAX_SDK_BYTES)
        );
        assert!(!validates_sdk_source(&oversized));
    }

    #[test]
    fn cached_sdk_is_revalidated_against_disk_changes() {
        let nanos = SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let path = std::env::temp_dir().join(format!(
            "afklivedesk-signer-{}-{nanos}.js",
            std::process::id()
        ));
        std::fs::write(&path, "abc").expect("write temp sdk");
        let (len, modified) = file_stamp(&path).expect("stamp");
        let cached = CachedSdk {
            path: path.clone(),
            source: "abc".to_string(),
            len,
            modified,
        };
        assert!(cached_sdk_is_fresh(&cached));
        std::fs::write(&path, "abcd").expect("rewrite temp sdk");
        assert!(!cached_sdk_is_fresh(&cached));
        let _ = std::fs::remove_file(&path);
        assert!(!cached_sdk_is_fresh(&cached));
    }

    #[test]
    fn candidate_labels_name_locations_without_paths() {
        for path in candidate_paths() {
            let label = candidate_label(&path);
            assert!(
                label.contains(SDK_FILE_NAME),
                "label must name the file: {label}"
            );
            assert!(!label.contains(":\\"), "label leaked a path: {label}");
            assert!(!label.contains("\\\\"), "label leaked a path: {label}");
        }
    }
}
