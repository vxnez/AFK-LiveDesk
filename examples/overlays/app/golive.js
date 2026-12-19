// Go Live panel (phase 4): dashboard control for TikTok LIVE publishing.
//
// Self-contained: no-ops in a plain browser (no Tauri bridge) and never touches the
// multichat logic in index.html. Talks only to the five ACL-granted commands
// tiktok_check_eligibility, tiktok_start_stream, tiktok_stop_stream, tiktok_pause_stream
// and tiktok_resume_stream. Privacy rule:
// localStorage keeps the cookies.json path only. Cookie contents, stream keys and signed
// URLs never appear in this module; the credential line shown is the backend's summary.

import { el, icon, toast } from "./shell.js";

const bridge = window.__afklivedeskTauri;

if (bridge && typeof bridge.invoke === "function") {
  mountPanel(bridge.invoke);
}

function mountPanel(invoke) {
  const LS_PATH = "afklivedesk.golive.cookiesPath";
  const LANDSCAPE_URL = "rtmp://127.0.0.1:19350/live/landscape";
  const PORTRAIT_URL = "rtmp://127.0.0.1:19351/live/portrait";

  let busy = false; // one IPC call at a time; also blocks double submits
  let streaming = false;
  let paused = false; // pause/resume is a desktop-side transition, mirrored locally
  let pauseSupported = true; // cleared when TikTok refuses the pause pairing (no stream id)
  let capabilities = null; // { canGoLive, allowMultiStream, rawStatus } or null
  let session = null; // last start response, kept in memory only, never persisted

  // ---------- text and error helpers ----------

  const clip = (value, max = 140) => {
    // Strip control characters without a control-char regex (keeps lint clean).
    const cleaned = Array.from(String(value ?? ""), (ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code < 32 || code === 127 ? " " : ch;
    }).join("");
    const text = cleaned.replace(/\s+/g, " ").trim();
    return text.length > max ? text.slice(0, max) + "..." : text;
  };

  // Maps the serialized TikTokLiveError rejections ({ kind, source: { kind, ... } }) into
  // short English sentences. Only whitelisted fields are interpolated; the backend never
  // puts secrets in them, and every value is clipped here as a second layer.
  const SOURCE_MESSAGES = {
    file_read: (s) => `Cannot read the cookies file at ${clip(s.path, 200)}.`,
    bad_json: (s) =>
      s.column !== undefined
        ? `cookies.json is not valid JSON (line ${clip(s.line, 10)}, column ${clip(s.column, 10)}).`
        : `cookies.json could not be parsed during ${clip(s.stage, 40)}.`,
    no_tiktok_cookies: () => "cookies.json does not contain any TikTok cookies.",
    missing_session_cookie: () => "cookies.json has no sessionid cookie. Sign in again and export it.",
    expired: (s) => `The cookie ${clip(s.name, 40)} has expired. Export a fresh cookies.json.`,
    client_config: () => "The desktop app could not configure its HTTP client.",
    sign: (s) => `Signing the room request failed: ${clip(s.reason, 120)}.`,
    network: (s) => `Network error while ${clip(s.stage, 60)}. Check the connection and retry.`,
    http: (s) => `TikTok answered HTTP ${clip(s.status, 8)} during ${clip(s.stage, 60)}.`,
    api: (s) => `TikTok rejected the request (code ${clip(s.code, 12)}) during ${clip(s.stage, 60)}.`,
    not_eligible: () => "This account is not eligible to go live right now.",
    multi_stream_not_allowed: () => "This account does not allow dual layout. Turn it off and start again.",
    missing_field: (s) => `The TikTok response was missing the ${clip(s.field, 60)} field.`,
    bad_push_url: () => "TikTok returned an unusable push URL. Stop and start the stream again.",
    sdk_not_found: (s) => `The signing SDK (webmssdk.js) was not found. Checked: ${clip(s.checked, 200)}.`,
    sdk_read: (s) => `The signing SDK could not be read from ${clip(s.path, 200)}.`,
    js: (s) => `The signing script failed: ${clip(s.reason, 120)}.`,
    bad_result: () => "The signing SDK returned an unexpected result.",
    no_tokens: () => "The signing SDK produced no tokens. The local SDK copy may be outdated.",
    ffmpeg_not_found: () => "ffmpeg was not found. Install it and make sure it is on PATH.",
    spawn_failed: (s) => `The relay process could not start: ${clip(s.reason, 120)}.`,
    already_running: () => "A local relay is already running for this output.",
    invalid_target: () => "The relay target URL is invalid.",
  };

  const TOP_MESSAGES = {
    already_active: () => "A stream is already active on this machine. End it before starting a new one.",
    already_paused: () => "This stream is already paused.",
    not_paused: () => "This stream is not paused; there is nothing to resume.",
    auth: () => "The TikTok session was rejected. Re-export cookies.json.",
    room: () => "The room request failed.",
    sign: () => "Request signing failed.",
    relay: () => "The local RTMP relay failed.",
  };

  function describeError(err) {
    if (typeof err === "string") return clip(err) || "The command failed.";
    if (!err || typeof err !== "object") return "The command failed (unknown error).";
    const kind = clip(err.kind, 40);
    const source = err.source && typeof err.source === "object" ? err.source : null;
    const sourceKind = source ? clip(source.kind, 40) : "";
    const fromSource = sourceKind ? SOURCE_MESSAGES[sourceKind] : undefined;
    if (fromSource) return fromSource(source);
    const fromTop = TOP_MESSAGES[kind];
    if (fromTop) return fromTop();
    return `The command failed (${kind || "unknown error"}).`;
  }

  // ---------- nodes ----------

  const panel = el("section", { class: "golive-panel", "aria-label": "Go Live", hidden: true });

  const statusDot = el("span", { class: "dot", "data-state": "idle" });
  const statusText = el("span", { class: "golive-status-text" }, "Idle");

  const pathInput = el("input", {
    class: "input",
    type: "text",
    placeholder: "C:\\Users\\you\\cookies.json",
    spellcheck: "false",
    autocomplete: "off",
  });
  try {
    pathInput.value = localStorage.getItem(LS_PATH) ?? "";
  } catch {
    // Private mode or blocked storage: the field simply starts empty.
  }

  const checkBtn = el("button", { class: "btn btn-ghost btn-small", type: "button" }, "Check eligibility");

  const goLiveDot = el("span", { class: "dot", "data-state": "idle" });
  const multiDot = el("span", { class: "dot", "data-state": "idle" });
  const capText = el("span", { class: "golive-cap-note" }, "Not checked yet");
  const chips = el("div", { class: "golive-chips" },
    el("span", { class: "golive-chip" }, goLiveDot, "Go live"),
    el("span", { class: "golive-chip" }, multiDot, "Dual layout"),
    capText,
  );

  const titleInput = el("input", {
    class: "input",
    type: "text",
    maxlength: "160",
    placeholder: "Stream title (required)",
  });
  const categoryInput = el("input", {
    class: "input",
    type: "number",
    min: "1",
    step: "1",
    inputmode: "numeric",
    placeholder: "Optional",
  });

  const dualSwitch = el("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-checked": "false",
    "aria-label": "Dual layout (landscape and portrait)",
    disabled: true,
  });
  const dualHint = el("span", { class: "hint" }, "Check eligibility first.");

  function portRow(label, url) {
    const dot = el("span", { class: "dot", "data-state": "idle" });
    const state = el("span", { class: "golive-port-state" }, "Idle");
    const body = el("span", { class: "golive-port-head" }, dot, el("span", {}, label), state);
    const code = el("code", { class: "golive-url" }, url);
    const copy = el("button", { class: "btn btn-ghost btn-small", type: "button" }, "Copy");
    copy.addEventListener("click", () => copyText(url, label));
    const row = el("div", { class: "golive-port off" }, body, el("div", { class: "golive-port-body" }, code, copy));
    return { row, dot, state };
  }

  const landscape = portRow("Horizontal · 19350", LANDSCAPE_URL);
  const portrait = portRow("Vertical · 19351", PORTRAIT_URL);

  const sessionBox = el("div", { class: "golive-session", hidden: true });

  const startBtn = el("button", { class: "btn btn-primary btn-small", type: "button" }, "Start stream");
  const pauseBtn = el("button", { class: "btn btn-ghost btn-small", type: "button", disabled: true }, "Pause");
  const resumeBtn = el("button", { class: "btn btn-ghost btn-small", type: "button", disabled: true }, "Resume");
  const stopBtn = el("button", { class: "btn btn-danger btn-small", type: "button", disabled: true }, "End LIVE");
  const errorBox = el("div", { class: "error-text", role: "alert", hidden: true });

  const closeBtn = el("button", { class: "golive-close", type: "button", "aria-label": "Close panel" }, icon("close", 16));

  panel.append(
    el("div", { class: "golive-head" },
      el("div", { class: "golive-title" }, icon("actions", 16), el("span", {}, "Go Live")),
      closeBtn,
    ),
    el("div", { class: "golive-status" }, statusDot, statusText),
    el("div", { class: "golive-field" },
      el("label", { class: "golive-label", for: "golive-cookies" }, "cookies.json path"),
      el("div", { class: "golive-inline" }, pathInput, checkBtn),
    ),
    chips,
    el("div", { class: "golive-field" },
      el("label", { class: "golive-label", for: "golive-title" }, "Title"),
      titleInput,
    ),
    el("div", { class: "golive-field" },
      el("label", { class: "golive-label", for: "golive-category" }, "Category id"),
      categoryInput,
    ),
    el("div", { class: "golive-field golive-toggle-row" },
      el("div", {},
        el("span", { class: "golive-label" }, "Dual layout"),
        dualHint,
      ),
      dualSwitch,
    ),
    el("div", { class: "golive-ports" }, landscape.row, portrait.row),
    sessionBox,
    el("div", { class: "golive-actions" }, startBtn, pauseBtn, resumeBtn, stopBtn),
    errorBox,
  );

  pathInput.id = "golive-cookies";
  titleInput.id = "golive-title";
  categoryInput.id = "golive-category";

  document.body.append(panel);

  // ---------- state rendering ----------

  function setError(text) {
    errorBox.textContent = text;
    errorBox.hidden = !text;
  }

  function setStatus(state, text) {
    statusDot.dataset.state = state;
    statusText.textContent = text;
  }

  function refresh() {
    checkBtn.disabled = busy;
    startBtn.disabled = busy || streaming;
    // Pause/resume need a live room with a paired stream id. When TikTok refuses that
    // pairing (no stream_id) we disable them and keep End LIVE working: graceful
    // capability handling, never a silent failure.
    pauseBtn.disabled = busy || !streaming || paused || !pauseSupported;
    resumeBtn.disabled = busy || !paused || !pauseSupported;
    stopBtn.disabled = busy || !streaming;
    dualSwitch.disabled = busy || streaming || !(capabilities && capabilities.allowMultiStream);
  }

  function renderCapabilities() {
    const has = Boolean(capabilities);
    if (!has || !capabilities.allowMultiStream) dualSwitch.setAttribute("aria-checked", "false");
    goLiveDot.dataset.state = has ? (capabilities.canGoLive ? "live" : "error") : "idle";
    multiDot.dataset.state = has ? (capabilities.allowMultiStream ? "live" : "idle") : "idle";
    capText.textContent = has
      ? `raw status ${capabilities.rawStatus ?? "n/a"}`
      : "Not checked yet";
    updateDualHint();
    refresh();
  }

  function renderPorts() {
    const listening = streaming && !paused;
    const dual = listening && Boolean(session && session.isDual);
    landscape.dot.dataset.state = listening ? "live" : "idle";
    landscape.state.textContent = listening ? "Listening" : paused ? "Paused" : "Idle";
    landscape.row.classList.toggle("off", !listening);
    portrait.dot.dataset.state = dual ? "live" : "idle";
    portrait.state.textContent = listening ? (dual ? "Listening" : "Not active") : paused ? "Paused" : "Idle";
    portrait.row.classList.toggle("off", !dual);
  }

  function renderSession() {
    sessionBox.replaceChildren();
    if (!session) {
      sessionBox.hidden = true;
      return;
    }
    const line = (label, value) =>
      el("div", { class: "golive-session-row" },
        el("span", { class: "golive-session-key" }, label),
        el("span", { class: "golive-session-value mono" }, clip(value, 220)),
      );
    sessionBox.append(
      line("Room", session.roomId ?? "unknown"),
      line("Layout", session.isDual ? "Dual (landscape + portrait)" : "Landscape only"),
      line("Credentials", session.redactedCredentials ?? "not reported"),
    );
    sessionBox.hidden = false;
  }

  // ---------- clipboard ----------

  async function copyText(url, label) {
    const shortLabel = label.includes("Horizontal") ? "Horizontal" : "Vertical";
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(url);
        toast(`${shortLabel} URL copied`);
        return;
      }
      throw new Error("clipboard unavailable");
    } catch {
      const area = el("textarea", { class: "golive-clip" });
      area.value = url;
      document.body.append(area);
      area.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch {
        ok = false;
      }
      area.remove();
      if (ok) toast(`${shortLabel} URL copied`);
      else toast("Copy failed. Select the URL manually.", { error: true });
    }
  }

  // ---------- commands ----------

  async function runCommand(fn) {
    if (busy) return; // double-click guard
    busy = true;
    setError("");
    refresh();
    try {
      await fn();
    } finally {
      busy = false;
      refresh();
    }
  }

  function savePath(path) {
    try {
      localStorage.setItem(LS_PATH, path);
    } catch {
      // Storage failures are cosmetic: the path stays in the field.
    }
  }

  async function onCheck() {
    const cookiesPath = pathInput.value.trim();
    if (!cookiesPath) {
      setError("Enter the path to cookies.json first.");
      return;
    }
    savePath(cookiesPath);
    setStatus("connecting", "Checking eligibility...");
    checkBtn.textContent = "Checking...";
    try {
      const res = await invoke("tiktok_check_eligibility", { cookiesPath });
      capabilities = {
        canGoLive: res?.canGoLive === true,
        allowMultiStream: res?.allowMultiStream === true,
        rawStatus: typeof res?.rawStatus === "number" ? res.rawStatus : null,
      };
      if (!capabilities.allowMultiStream) dualSwitch.setAttribute("aria-checked", "false");
      if (capabilities.canGoLive) setStatus("waiting", "Ready to start");
      else setStatus("error", "Account cannot go live");
    } catch (err) {
      capabilities = null;
      setStatus("idle", "Idle");
      setError(describeError(err));
    } finally {
      checkBtn.textContent = "Check eligibility";
      renderCapabilities();
    }
  }

  async function onStart() {
    const cookiesPath = pathInput.value.trim();
    if (!cookiesPath) {
      setError("Enter the path to cookies.json first.");
      return;
    }
    const title = titleInput.value.trim();
    if (!title) {
      setError("A stream title is required.");
      return;
    }
    let categoryId;
    const rawCategory = categoryInput.value.trim();
    if (rawCategory) {
      const parsed = Number(rawCategory);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > Number.MAX_SAFE_INTEGER) {
        setError("Category id must be a positive whole number, or leave it empty.");
        return;
      }
      categoryId = parsed;
    }
    savePath(cookiesPath);
    const config = {
      title,
      dualLayout: dualSwitch.getAttribute("aria-checked") === "true",
      ...(categoryId !== undefined ? { categoryId } : {}),
    };
    setStatus("connecting", "Starting...");
    startBtn.textContent = "Starting...";
    try {
      const res = await invoke("tiktok_start_stream", { cookiesPath, config });
      streaming = true;
      paused = false;
      pauseSupported = true;
      session = res && typeof res === "object" ? res : null;
      setStatus("live", "Streaming");
      renderSession();
      renderPorts();
      toast("Stream room is open. Point the encoder to the local URLs.");
    } catch (err) {
      const kind = err && typeof err === "object" ? err.kind : undefined;
      if (kind === "already_active") {
        // A session exists on this machine (started before a reload). Mirror its state so
        // the Stop button is reachable; tiktok_stop_stream is idempotent.
        streaming = true;
        paused = false;
        session = null;
        setStatus("live", "Streaming (already active)");
        renderSession();
        renderPorts();
      }
      setError(describeError(err));
    } finally {
      startBtn.textContent = "Start stream";
      refresh();
    }
  }

  async function onStop() {
    setStatus("connecting", "Ending...");
    stopBtn.textContent = "Ending...";
    try {
      const res = await invoke("tiktok_stop_stream", {});
      streaming = false;
      paused = false;
      session = null;
      const stopped = Number.isFinite(res?.relaysStopped) ? res.relaysStopped : 0;
      const finished = res?.roomFinished === true;
      const verified = res?.verified === true;
      const reason = typeof res?.finishReason === "string" ? res.finishReason : "";
      setStatus("idle", "Idle");
      renderSession();
      renderPorts();
      if (finished) {
        toast(
          verified
            ? `LIVE ended. The room is closed on TikTok. Relays stopped: ${stopped}.`
            : `LIVE ended. Relays stopped: ${stopped}.`,
        );
      } else {
        // Endpoints were refused or the room stayed open: never claim a clean end. Tell
        // the user to close it manually in TikTok. finishReason carries no secrets.
        setError(
          `The local relays stopped, but the TikTok room could not be confirmed closed` +
            `${reason ? ` (${clip(reason, 160)})` : ""}. End the LIVE manually in TikTok LIVE Studio.`,
        );
        toast("Stream stopped locally. The room may still be open on TikTok.", { error: true });
      }
    } catch (err) {
      const liveText = paused ? "Paused" : "Streaming";
      setStatus(streaming ? (paused ? "waiting" : "live") : "idle", streaming ? liveText : "Idle");
      setError(describeError(err));
    } finally {
      stopBtn.textContent = "End LIVE";
      refresh();
    }
  }

  async function onPause() {
    setStatus("connecting", "Pausing...");
    pauseBtn.textContent = "Pausing...";
    try {
      const res = await invoke("tiktok_pause_stream", {});
      paused = true;
      setStatus("waiting", "Paused");
      renderPorts();
      const stopped = Number.isFinite(res?.relaysStopped) ? res.relaysStopped : 0;
      toast(`Stream paused. Relays stopped: ${stopped}. The room stays open on TikTok.`);
    } catch (err) {
      const missing =
        err && err.kind === "room" && err.source && err.source.kind === "missing_field";
      if (missing) {
        // TikTok did not pair a stream_id, so it cannot be paused via the API. Disable
        // the transition for this session instead of retrying a request that will fail.
        pauseSupported = false;
        setStatus("live", "Streaming");
        setError("Pause is not available for this room. You can still use End LIVE.");
      } else {
        setStatus("live", "Streaming");
        setError(describeError(err));
      }
    } finally {
      pauseBtn.textContent = "Pause";
      refresh();
    }
  }

  async function onResume() {
    setStatus("connecting", "Resuming...");
    resumeBtn.textContent = "Resuming...";
    try {
      const res = await invoke("tiktok_resume_stream", {});
      paused = false;
      setStatus("live", "Streaming");
      renderPorts();
      const restarted = Number.isFinite(res?.relaysRestarted) ? res.relaysRestarted : 0;
      toast(`Stream resumed. Relays running: ${restarted}.`);
    } catch (err) {
      const kind = err && typeof err === "object" ? err.kind : undefined;
      if (kind === "not_paused") paused = false; // backend disagrees: trust it
      setStatus(paused ? "waiting" : "live", paused ? "Paused" : "Streaming");
      setError(describeError(err));
    } finally {
      resumeBtn.textContent = "Resume";
      refresh();
    }
  }

  function updateDualHint() {
    if (!capabilities) dualHint.textContent = "Check eligibility first.";
    else if (!capabilities.allowMultiStream) dualHint.textContent = "This account does not allow dual layout.";
    else if (dualSwitch.getAttribute("aria-checked") === "true")
      dualHint.textContent = "Portrait relay runs on 127.0.0.1:19351.";
    else dualHint.textContent = "Enabled for this account.";
  }

  // ---------- wiring ----------

  checkBtn.addEventListener("click", () => runCommand(onCheck));
  startBtn.addEventListener("click", () => runCommand(onStart));
  pauseBtn.addEventListener("click", () => runCommand(onPause));
  resumeBtn.addEventListener("click", () => runCommand(onResume));
  stopBtn.addEventListener("click", () => runCommand(onStop));
  dualSwitch.addEventListener("click", () => {
    if (dualSwitch.disabled) return;
    const next = dualSwitch.getAttribute("aria-checked") !== "true";
    dualSwitch.setAttribute("aria-checked", next ? "true" : "false");
    updateDualHint();
  });
  pathInput.addEventListener("change", () => savePath(pathInput.value.trim()));

  // ---------- open / close ----------

  const toggleBtn = el("button", {
    class: "btn btn-ghost btn-small",
    type: "button",
    "aria-expanded": "false",
    "aria-controls": "golive-panel",
  }, icon("actions", 14), "Go Live");
  panel.id = "golive-panel";

  function setOpen(open) {
    panel.hidden = !open;
    toggleBtn.setAttribute("aria-expanded", open ? "true" : "false");
    toggleBtn.classList.toggle("active", open);
  }

  toggleBtn.addEventListener("click", () => setOpen(panel.hidden));
  closeBtn.addEventListener("click", () => setOpen(false));
  document.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape" && !panel.hidden) setOpen(false);
  });

  function mountToggle() {
    const actions = document.querySelector("#page-header .page-actions");
    if (!actions) return false;
    if (!actions.contains(toggleBtn)) actions.prepend(toggleBtn);
    return true;
  }

  // The dashboard inline module builds the header; keep the button attached even when
  // mountShell re-renders the actions area.
  if (!mountToggle()) {
    let tries = 0;
    const wait = setInterval(() => {
      if (mountToggle() || ++tries >= 80) clearInterval(wait);
    }, 150);
  }
  const header = document.getElementById("page-header");
  if (header) {
    new MutationObserver(() => {
      if (!document.body.contains(toggleBtn)) mountToggle();
    }).observe(header, { childList: true, subtree: true });
  }

  // Hide the panel while onboarding is up (the app view is hidden).
  const app = document.getElementById("app");
  if (app) {
    new MutationObserver(() => {
      if (app.hasAttribute("hidden") && !panel.hidden) setOpen(false);
    }).observe(app, { attributes: true, attributeFilter: ["hidden"] });
  }

  renderCapabilities();
  renderPorts();
  refresh();
}
