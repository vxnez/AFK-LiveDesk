/* AFK Live Desk dashboard. Talks only to the local server. */
(() => {
  "use strict";

  let appearanceListenersBound = false;
  let overlayInspector = null;

  // Canonical defaults for all appearance parameters (mirrors packages/contracts defaults).
  // Used by the per-card "Restablecer" buttons and the global "Restablecer todo".
  const DEFAULT_OVERLAY_APPEARANCE = {
    opacity: 1,
    translucentSurface: 0.86,
    transparentBackground: true,
    glassBlur: 20,
    borderRadius: 16,
    borderOpacity: 0.14,
    shadowIntensity: 0.12,
    density: 1,
    fontScale: 1,
    backgroundColor: "#121216",
    surfaceColor: "#121216",
    textColor: "#f2f4f7",
    mutedTextColor: "#abb2bd",
    borderColor: "#ffffff",
    backgroundTransparency: 0,
    maxWidth: null,
    maxHeight: null,
    design: "classic",
    fontFamily: "rubik",
    fontWeight: "auto",
    textEffect: "shadow",
    highlightColor: null,
    anchor: "auto",
    direction: "up",
    animation: "auto",
    options: {},
  };
  const OVERLAY_STYLE_CHOICES = {
    design: ["classic", "solid", "outline", "bubble", "stripe", "minimal", "poster", "banner", "compact", "segments", "ring", "podium", "cards", "digital", "spread", "mirror", "column"],
    fontFamily: ["rubik", "inter", "alata", "instrument-sans", "spline-mono"],
    fontWeight: ["auto", "regular", "medium", "bold"],
    textEffect: ["none", "shadow", "outline"],
    anchor: [
      "auto",
      ...["top", "middle", "bottom"].flatMap((r) => ["left", "center", "right"].map((c) => `${r}-${c}`)),
    ],
    direction: ["up", "down"],
    animation: ["auto", "none", "fade", "slide", "pop"],
  };
  const OVERLAY_STYLE_RANGES = {
    opacity: [0, 1],
    translucentSurface: [0, 1],
    glassBlur: [0, 100],
    borderRadius: [0, 50],
    borderOpacity: [0, 1],
    shadowIntensity: [0, 1],
    density: [0.5, 2],
    fontScale: [0.75, 1.5],
    backgroundTransparency: [0, 1],
    maxWidth: [200, 2000],
    maxHeight: [160, 2000],
  };

  const OVERLAY_LEGACY_KEYS = ["chat", "alerts", "goal", "leaderboard"];
  const OVERLAY_APPEARANCE_KEYS = [...OVERLAY_LEGACY_KEYS, "timer", "hud", "scene"];
  function hydrateOverlayProfiles(legacyAppearance, savedProfiles) {
    const legacy = { ...DEFAULT_OVERLAY_APPEARANCE, ...sanitizeOverlayAppearancePatch(legacyAppearance) };
    const profiles = {};
    for (const key of OVERLAY_APPEARANCE_KEYS) {
      const saved = savedProfiles && typeof savedProfiles[key] === "object" ? savedProfiles[key] : {};
      profiles[key] = {
        ...(OVERLAY_LEGACY_KEYS.includes(key) ? legacy : DEFAULT_OVERLAY_APPEARANCE),
        ...sanitizeOverlayAppearancePatch(saved),
        content: saved?.content && typeof saved.content === "object" ? { ...saved.content } : {},
      };
    }
    return profiles;
  }

  // Keeps only supported appearance parameters.
  function sanitizeOverlayAppearancePatch(patch) {
    const clean = {};
    if (!patch || typeof patch !== "object") return clean;
    for (const key of Object.keys(DEFAULT_OVERLAY_APPEARANCE)) {
      const value = patch[key];
      if (value === undefined) continue;
      const range = OVERLAY_STYLE_RANGES[key];
      if (range) {
        if (value === null && DEFAULT_OVERLAY_APPEARANCE[key] === null) clean[key] = null;
        else if (typeof value === "number" && Number.isFinite(value))
          clean[key] = Math.min(range[1], Math.max(range[0], value));
      } else if (OVERLAY_STYLE_CHOICES[key]) {
        if (OVERLAY_STYLE_CHOICES[key].includes(value)) clean[key] = value;
      } else if (key === "options") {
        if (!value || typeof value !== "object" || Array.isArray(value)) continue;
        clean.options = Object.fromEntries(
          Object.entries(value).filter(
            ([name, v]) =>
              /^[A-Za-z][A-Za-z0-9]{0,31}$/.test(name) &&
              (typeof v === "boolean" || Number.isFinite(v) || (typeof v === "string" && v.length <= 200)),
          ),
        );
      } else if (key === "transparentBackground") {
        if (typeof value === "boolean") clean[key] = value;
      } else if (value === null && key === "highlightColor") clean[key] = null;
      else if (typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value)) clean[key] = value;
    }
    return clean;
  }

  // The desktop shell injects `window.__afklivedeskTauri` in the windows it builds. The main
  // window comes from the Tauri config and only exposes the global API, so the bridge is
  // rebuilt on top of `window.__TAURI__.core` when it is missing.
  if (!window.__afklivedeskTauri && window.__TAURI__?.core?.invoke) {
    const platformName = window.__TAURI__.platform?.name;
    window.__afklivedeskTauri = {
      invoke: (command, args) => window.__TAURI__.core.invoke(command, args),
      platform: platformName === "windows" ? "win32" : platformName === "macos" ? "darwin" : "linux",
    };
  }

  const TOKEN = (() => {
    try {
      const fromUrl = new URLSearchParams(location.search).get("token");
      if (fromUrl) sessionStorage.setItem("afklivedesk.token", fromUrl);
      return fromUrl || sessionStorage.getItem("afklivedesk.token") || "";
    } catch {
      return "";
    }
  })();

  const state = {
    settings: null,
    status: null,
    rules: { revision: 0, rules: [] },
    events: [],
    seen: new Set(),
    platform: "all",
    typeFilter: "all",
    search: "",
    autoscroll: true,
    paused: false,
    pausedNew: 0,
    chatPauseLocked: false,
    ws: null,
    wsAttempts: 0,
    wsReconnectTimer: null,
    serverOnline: false,
    editingRule: null,
    simulation: { active: false, count: 0 },
    voices: [],
    piperVoices: [],
    piperAvailable: false,
    piperError: "",
    ruleHistory: [],
    catalog: null,
    gifts: null,
    giftsLoading: false,
    authTimer: null,
    authUri: "",
    updatesPollTimer: null,
    view: "inicio",
    obsPreviewOverlay: "chat",
    overlayAppearance: { ...DEFAULT_OVERLAY_APPEARANCE },
    overlaySelectedAppearance: "chat",
    overlayProfiles: {},
    overlayPresets: {},
    overlayPresetsUIInitialized: false,
    appearanceBroadcastDebounce: null,
  };

  const $ = (id) => document.getElementById(id);
  // Avisos para la capa de presentación (redesign.js).
  const emitUi = (name, detail) => document.dispatchEvent(new CustomEvent(`multichat:${name}`, { detail }));
  const el = (tag, className, ...children) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) {
      if (child === undefined || child === null) continue;
      if (child instanceof Node) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
    return node;
  };
  const dialogReturnFocus = new WeakMap();

  function activeDialogTrigger() {
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body ? active : null;
  }

  function showModalDialog(dialog, trigger = activeDialogTrigger()) {
    if (!dialog || dialog.open) return;
    if (trigger instanceof HTMLElement && trigger.isConnected) dialogReturnFocus.set(dialog, trigger);
    dialog.showModal();
  }

  function restoreDialogFocus(dialog) {
    if (!dialog) return;
    const trigger = dialogReturnFocus.get(dialog);
    dialogReturnFocus.delete(dialog);
    if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
  }

  // Shared confirmation and prompt dialog. Every destructive or naming action
  // uses this component instead of window.confirm/window.prompt.
  function confirmDialog(options = {}) {
    const dialog = $("confirm-dialog");
    if (!dialog || typeof dialog.showModal !== "function") return Promise.resolve(false);
    const title = $("confirm-title");
    const message = $("confirm-message");
    const inputWrap = $("confirm-input-wrap");
    const inputLabel = $("confirm-input-label");
    const input = $("confirm-input");
    const error = $("confirm-error");
    const cancel = $("confirm-cancel");
    const accept = $("confirm-accept");
    if (!title || !message || !inputWrap || !inputLabel || !input || !error || !cancel || !accept) {
      return Promise.resolve(false);
    }
    const trigger = activeDialogTrigger();
    const wantsInput = typeof options.input === "string";
    title.textContent = options.title || "Confirmar acción";
    message.textContent = options.message || "";
    message.hidden = !message.textContent;
    inputWrap.hidden = !wantsInput;
    inputLabel.textContent = options.inputLabel || "Nombre";
    input.value = wantsInput ? String(options.input) : "";
    input.placeholder = options.placeholder || "";
    error.hidden = true;
    error.textContent = "";
    accept.textContent = options.confirmLabel || "Confirmar";
    accept.classList.toggle("btn-danger", Boolean(options.danger));
    accept.classList.toggle("btn-primary", !options.danger);
    cancel.textContent = options.cancelLabel || "Cancelar";
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        accept.removeEventListener("click", onAccept);
        cancel.removeEventListener("click", onCancel);
        dialog.removeEventListener("cancel", onCancelEvent);
        dialog.removeEventListener("close", onClose);
        if (dialog.open) dialog.close();
        restoreDialogFocus(dialog);
        resolve(value);
      };
      const onAccept = () => {
        if (!wantsInput) {
          finish(true);
          return;
        }
        const value = input.value.trim();
        if (!value) {
          error.textContent = options.requiredMessage || "Escribe un nombre para continuar.";
          error.hidden = false;
          input.setAttribute("aria-invalid", "true");
          input.setAttribute("aria-describedby", "confirm-error");
          input.focus();
          return;
        }
        finish(value);
      };
      const onCancel = () => finish(wantsInput ? null : false);
      const onCancelEvent = (event) => {
        event.preventDefault();
        finish(wantsInput ? null : false);
      };
      const onClose = () => {
        if (!settled) finish(wantsInput ? null : false);
      };
      const onInput = () => {
        error.hidden = true;
        input.removeAttribute("aria-invalid");
      };
      input.addEventListener("input", onInput);
      accept.addEventListener("click", onAccept);
      cancel.addEventListener("click", onCancel);
      dialog.addEventListener("cancel", onCancelEvent);
      dialog.addEventListener("close", onClose);
      dialog.addEventListener(
        "click",
        (event) => {
          if (event.target === dialog) finish(wantsInput ? null : false);
        },
        { once: true },
      );
      showModalDialog(dialog, trigger);
      if (wantsInput) input.focus();
      else cancel.focus();
      input.select();
    });
  }

  window.afkConfirm = (options = {}) => confirmDialog(options);
  window.afkPrompt = (options = {}) => confirmDialog({ ...options, input: options.input ?? "" });
  const boundedNumber = (raw, min, max, fallback) => {
    const trimmed = String(raw ?? "").trim();
    if (trimmed === "") return fallback;
    const value = Number(trimmed);
    return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  };
  const numberFormat = new Intl.NumberFormat("es-MX");
  const formatNumber = (value) => numberFormat.format(Number.isFinite(Number(value)) ? Number(value) : 0);

  const activeToasts = new Map();
  const MAX_VISIBLE_TOASTS = 5;
  const TOAST_KINDS = {
    info: { title: "Información", ms: 5200, icon: ["M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0", "M12 16v-4", "M12 8h.01"] },
    ok: { title: "Listo", ms: 5200, icon: ["M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0", "m8.5 12 2.5 2.5 4.5-5"] },
    warn: {
      title: "Atención",
      ms: 7000,
      icon: ["m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01"],
    },
    error: {
      title: "Error",
      ms: 8000,
      icon: ["M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0", "m15 9-6 6", "m9 9 6 6"],
    },
    moderation: {
      title: "Alerta de moderación",
      ms: 12000,
      icon: [
        "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
        "M12 8v4",
        "M12 16h.01",
      ],
    },
  };
  const toastStill = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function toastIcon(paths, size) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [name, value] of Object.entries({
      viewBox: "0 0 24 24",
      width: size,
      height: size,
      fill: "none",
      stroke: "currentColor",
      "stroke-width": 1.85,
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
    })) svg.setAttribute(name, String(value));
    for (const d of paths) {
      const path = document.createElementNS(ns, "path");
      path.setAttribute("d", d);
      svg.appendChild(path);
    }
    return svg;
  }

  // Keeps the stack clear of the controls anchored at the bottom of the current view.
  function placeToasts() {
    const container = $("toasts");
    if (!container || !container.children.length) return;
    const box = container.getBoundingClientRect();
    let lift = 16;
    for (const bar of document.querySelectorAll("#composer, .rd-player, .rd-wizard-foot, .rule-form-actions")) {
      const rect = bar.getBoundingClientRect();
      if (!rect.height || rect.right < box.left || rect.left > box.right) continue;
      const offset = innerHeight - rect.top + 12;
      if (rect.bottom > innerHeight - 80 && offset < innerHeight / 2) lift = Math.max(lift, offset);
    }
    container.style.setProperty("--toast-bottom", `${Math.round(lift)}px`);
  }
  window.addEventListener("resize", placeToasts);
  document.addEventListener("click", () => requestAnimationFrame(placeToasts));

  function leaveToast(node) {
    if (node.classList.contains("is-leaving")) return;
    if (toastStill()) {
      node.remove();
      return;
    }
    node.classList.add("is-leaving");
    node.inert = true;
    setTimeout(() => node.remove(), 180);
  }

  function dismissToast(key) {
    const entry = activeToasts.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    activeToasts.delete(key);
    leaveToast(entry.node);
  }

  function armToast(key, entry) {
    clearTimeout(entry.timer);
    if (entry.node.matches(":hover") || entry.node.contains(document.activeElement)) return;
    entry.timer = setTimeout(() => dismissToast(key), entry.ms);
  }

  function setToastAction(key, entry, label, action) {
    entry.node.querySelector(".toast-action")?.remove();
    const button = el("button", "btn btn-small toast-action", label);
    button.type = "button";
    button.addEventListener("click", () => {
      dismissToast(key);
      action();
    });
    entry.node.querySelector(".toast-body").appendChild(button);
  }

  // Deduplicates repeated notifications (same kind + message) while a toast is visible,
  // refreshing its lifetime instead of stacking identical toasts.
  function toast(message, kind = "", dedupeKey = message) {
    const container = $("toasts");
    if (!container) return;
    const key = `${kind}\u0000${dedupeKey}`;
    const existing = activeToasts.get(key);
    if (existing) {
      clearTimeout(existing.timer);
      const messageNode = existing.node.querySelector(".toast-message");
      if (messageNode.textContent === String(message)) {
        existing.count += 1;
        const count = existing.node.querySelector(".toast-count");
        count.textContent = `×${existing.count}`;
        count.hidden = false;
      } else messageNode.textContent = message;
      if (!toastStill())
        existing.node.animate([{ transform: "scale(1.02)" }, { transform: "none" }], { duration: 220 });
      armToast(key, existing);
      return;
    }
    const severity = Object.prototype.hasOwnProperty.call(TOAST_KINDS, kind) ? kind : "info";
    const meta = TOAST_KINDS[severity];
    const node = el("div", `toast ${severity}`);
    node.setAttribute("role", severity === "error" || severity === "moderation" ? "alert" : "status");
    const count = el("span", "toast-count");
    count.hidden = true;
    const close = el("button", "toast-close", toastIcon(["M18 6 6 18", "m6 6 12 12"], 16));
    close.type = "button";
    close.setAttribute("aria-label", "Cerrar notificación");
    close.title = "Cerrar";
    close.addEventListener("click", () => dismissToast(key));
    node.append(
      el("span", "toast-icon", toastIcon(meta.icon, 18)),
      el(
        "div",
        "toast-body",
        el("div", "toast-head", el("strong", "toast-title", meta.title), count),
        el("span", "toast-message", message),
      ),
      close,
    );
    const entry = { node, timer: 0, ms: meta.ms, count: 1 };
    activeToasts.set(key, entry);
    node.addEventListener("mouseenter", () => clearTimeout(entry.timer));
    node.addEventListener("focusin", () => clearTimeout(entry.timer));
    const resume = () => setTimeout(() => activeToasts.get(key) === entry && armToast(key, entry));
    node.addEventListener("mouseleave", resume);
    node.addEventListener("focusout", resume);
    node.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      dismissToast(key);
    });
    while (activeToasts.size > MAX_VISIBLE_TOASTS) {
      // Ordinary notices give way before moderation alerts.
      const keys = [...activeToasts.keys()];
      const oldKey = keys.find((item) => !item.startsWith("moderation\u0000")) ?? keys[0];
      const old = activeToasts.get(oldKey);
      clearTimeout(old.timer);
      activeToasts.delete(oldKey);
      old.node.remove();
    }
    container.appendChild(node);
    placeToasts();
    armToast(key, entry);
  }

  function toastAction(message, label, action, kind = "ok", dedupeKey = `action:${message}`) {
    toast(message, kind, dedupeKey);
    const key = `${kind}\u0000${dedupeKey}`;
    const entry = activeToasts.get(key);
    if (!entry) return;
    setToastAction(key, entry, label, action);
    entry.ms = Math.max(entry.ms, 10000);
    armToast(key, entry);
  }

  function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
  }

  // Shared empty/loading/error placeholders so every module announces its state the same
  // way instead of mixing plain text with silent failures.
  function emptyState(message, kind = "") {
    const node = el(kind === "loading" ? "div" : "p", `empty${kind ? ` is-${kind}` : ""}`);
    if (kind === "loading") {
      node.setAttribute("role", "status");
      node.setAttribute("aria-label", message);
      for (let index = 0; index < 3; index += 1) node.appendChild(el("span", "skeleton-line"));
    } else {
      node.textContent = message;
    }
    if (kind === "error") node.setAttribute("role", "alert");
    return node;
  }

  function withToken(path) {
    if (!TOKEN) return path;
    const url = new URL(path, location.origin);
    url.searchParams.set("token", TOKEN);
    return url.pathname + url.search;
  }

  window.afkModerationHost = { api: (path, options) => api(path, options), toast: (m, k) => toast(m, k),
    alert: (message) =>
      toastAction(
        message,
        "Ver moderación",
        () => {
          showView("config");
          $("config-tab-moderacion")?.click();
        },
        "moderation",
        "moderation-alert",
      ),
  };
  window.afkToast = { toast, leave: leaveToast, place: placeToasts, icon: toastIcon };

  async function api(path, options = {}) {
    const response = await fetch(withToken(path), {
      method: options.method || "GET",
      headers: options.body ? { "content-type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      cache: "no-store",
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }
    if (!response.ok) {
      const message =
        data && typeof data === "object" && typeof data.error === "string"
          ? data.error
          : `Error ${response.status}`;
      const error = new Error(message);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  const PLATFORM_LABEL = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick", youtube: "YouTube" };

  // ---- Catálogo centralizado de iconos de plataforma (SVG oficial, ver sprite en multichat.html) ----
  const SVG_NS_LOCAL = "http://www.w3.org/2000/svg";
  const PLATFORM_SYMBOL = {
    tiktok: "#icon-tiktok",
    twitch: "#icon-twitch",
    kick: "#icon-kick",
    youtube: "#icon-youtube",
    obs: "#icon-obs",
  };
  function platformIconEl(platform, size = 11) {
    const ref = PLATFORM_SYMBOL[platform];
    if (!ref) return null;
    const svg = document.createElementNS(SVG_NS_LOCAL, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS_LOCAL, "use");
    use.setAttribute("href", ref);
    svg.appendChild(use);
    return svg;
  }
  function spriteIcon(symbol, size = 14) {
    const svg = document.createElementNS(SVG_NS_LOCAL, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(SVG_NS_LOCAL, "use");
    use.setAttribute("href", symbol.startsWith("#") ? symbol : `#${symbol}`);
    svg.appendChild(use);
    return svg;
  }
  function platformTagEl(platform, label) {
    const tag = el("span", `platform-tag ${platform}`);
    const icon = platformIconEl(platform);
    if (icon) tag.appendChild(icon);
    tag.appendChild(document.createTextNode(label || PLATFORM_LABEL[platform] || platform));
    return tag;
  }

  const STATE_LABEL = {
    disconnected: "Desconectado",
    initializing: "Iniciando",
    authenticating: "Autenticando",
    connecting: "Conectando",
    connected: "Conectado",
    reconnecting: "Reconectando",
    waiting: "Esperando",
    error: "Error",
    disabled: "Desactivado",
  };

  const EXCEPTION_STATES = new Set([
    "initializing",
    "authenticating",
    "connecting",
    "reconnecting",
    "waiting",
    "error",
  ]);
  const isExceptionState = (value) => EXCEPTION_STATES.has(value);

  const VIEW_META = {
    inicio: ["Inicio", "Resumen de transmisiones y servidor."],
    hud: ["HUD Flotante", "Feed y espectadores en ventana flotante."],
    chat: ["Multichat", "Chat unificado de TikTok, Twitch, Kick y YouTube."],
    alertas: ["Alertas y eventos", "Reglas y eventos en tiempo real."],
    golive: ["RTMP TikTok", "Directo de TikTok con RTMP local."],
    media: ["Biblioteca", "Sonidos, imágenes y clips."],
    obs: ["OBS Studio", "Overlays, apariencia y URLs."],
    config: ["Configuración", "Cuentas, interfaz, audio, moderación y datos."],
    updates: ["Actualizaciones", "Actualizaciones de la app."],
  };

  // Deep-linking: #<view> selects a panel on load and via back/forward.
  function viewFromLocation() {
    let raw = (location.hash || "").replace(/^#\/?/, "");
    try {
      raw = decodeURIComponent(raw);
    } catch {
      return "";
    }
    return Object.prototype.hasOwnProperty.call(VIEW_META, raw) ? raw : "";
  }
  state.view = viewFromLocation() || "inicio";

  // ---------- Navigation ----------
  function showView(view, options = {}) {
    if (!Object.prototype.hasOwnProperty.call(VIEW_META, view)) view = "inicio";
    state.view = view;
    document.querySelectorAll("[data-panel]").forEach((panel) => {
      panel.classList.toggle("is-active", panel.dataset.panel === view);
    });
    document.querySelectorAll("#nav [data-view]").forEach((button) => {
      const active = button.dataset.view === view;
      button.classList.toggle("is-active", active);
      if (active) button.setAttribute("aria-current", "page");
      else button.removeAttribute("aria-current");
    });
    const meta = VIEW_META[view];
    $("view-title").textContent = meta[0];
    document.title = `${meta[0]} · AFK Live Desk`;
    const targetHash = `#${view}`;
    const historyMode = options.history || "push";
    try {
      if (historyMode === "push" && location.hash !== targetHash) {
        history.pushState({ view }, "", targetHash);
      } else if (historyMode === "replace" && location.hash !== targetHash) {
        history.replaceState({ view }, "", targetHash);
      }
    } catch {
      /* history can be unavailable in sandboxed webviews */
    }
    if (view === "hud") {
      void loadHudConfig();
      startHudSync();
    } else stopHudSync();
    if (view === "golive") refreshGoLive();
    // View-specific renderers are paused while their panel is hidden; refresh the active
    // panel when navigation makes it visible again.
    if (view === "inicio") {
      renderCounters();
      renderHomeFeed();
      renderActivity();
    } else if (view === "chat") {
      renderChat();
    } else if (view === "alertas") {
      renderAlertFeed();
    }
    document.dispatchEvent(new CustomEvent("multichat:view", { detail: { view } }));
    if (view === "obs") {
      mountOverlayPreview();
      if (!state.overlayPresetsUIInitialized) {
        initOverlayPresetsUI();
        state.overlayPresetsUIInitialized = true;
      }
    } else unloadOverlayPreview();
    if (view === "updates") void renderUpdates();
    else stopUpdatesPoll();
  }

  function syncViewFromLocation() {
    const view = viewFromLocation() || "inicio";
    if (view !== state.view) showView(view, { history: "none" });
  }
  window.addEventListener("popstate", syncViewFromLocation);
  window.addEventListener("hashchange", syncViewFromLocation);

  const SIDEBAR_KEY = "multichat.sidebar";
  const sidebarApp = document.querySelector(".app");
  const sidebarNarrow = window.matchMedia("(max-width: 1099.98px)");
  const sidebarToggle = $("sidebar-toggle");
  const navTip = $("nav-tip");

  function readSidebarPref() {
    try {
      return localStorage.getItem(SIDEBAR_KEY) === "closed" ? "closed" : "docked";
    } catch {
      return "docked";
    }
  }

  function writeSidebarPref(mode) {
    try {
      localStorage.setItem(SIDEBAR_KEY, mode === "closed" ? "closed" : "docked");
    } catch {
      /* preference is optional */
    }
  }

  const sidebarStill = window.matchMedia("(prefers-reduced-motion: reduce)");
  let sidebarClosing = 0;

  function cancelSidebarClosing() {
    clearTimeout(sidebarClosing);
    sidebarClosing = 0;
    delete sidebarApp.dataset.sidebarClosing;
  }

  // El logo se repliega antes de que la barra se estreche, para que la animación se vea completa.
  function collapseSidebar() {
    if (sidebarClosing) return;
    if (sidebarStill.matches) return setSidebarMode("closed");
    sidebarApp.dataset.sidebarClosing = "";
    sidebarClosing = setTimeout(() => setSidebarMode("closed"), 420);
  }

  function setSidebarMode(mode) {
    cancelSidebarClosing();
    sidebarApp.dataset.sidebar = mode;
    const expanded = mode !== "closed";
    const label = expanded ? "Plegar el menú" : "Desplegar el menú";
    sidebarToggle.setAttribute("aria-expanded", String(expanded));
    sidebarToggle.setAttribute("aria-label", label);
    sidebarToggle.title = label;
    $("sidebar-scrim").hidden = mode !== "open";
    document.querySelector(".workspace").inert = mode === "open";
    navTip.hidden = true;
  }

  function closeFloatingSidebar() {
    if (sidebarApp.dataset.sidebar !== "open") return;
    collapseSidebar();
    sidebarToggle.focus({ preventScroll: true });
  }

  function syncSidebarMode() {
    setSidebarMode(sidebarNarrow.matches ? "closed" : readSidebarPref());
  }

  function showNavTip(event) {
    const item = event.target.closest?.("#nav [data-tip]");
    if (!item || sidebarApp.dataset.sidebar !== "closed") return;
    if (event.type === "focusin" && !item.matches(":focus-visible")) return;
    const box = item.getBoundingClientRect();
    navTip.textContent = item.dataset.tip;
    navTip.style.top = `${box.top + box.height / 2}px`;
    navTip.hidden = false;
  }
  const hideNavTip = () => (navTip.hidden = true);
  $("nav").addEventListener("mouseover", showNavTip);
  $("nav").addEventListener("focusin", showNavTip);
  for (const type of ["mouseout", "focusout", "scroll"]) $("nav").addEventListener(type, hideNavTip);

  document.querySelectorAll("#nav [data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      closeFloatingSidebar();
      showView(button.dataset.view);
    });
  });
  sidebarToggle.addEventListener("click", () => {
    if (sidebarClosing) {
      cancelSidebarClosing();
      if (!sidebarNarrow.matches) writeSidebarPref("docked");
      return;
    }
    if (sidebarNarrow.matches) {
      if (sidebarApp.dataset.sidebar === "open") closeFloatingSidebar();
      else setSidebarMode("open");
      return;
    }
    const next = sidebarApp.dataset.sidebar === "closed" ? "docked" : "closed";
    writeSidebarPref(next);
    if (next === "closed") collapseSidebar();
    else setSidebarMode(next);
  });
  $("sidebar-scrim").addEventListener("click", closeFloatingSidebar);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    hideNavTip();
    closeFloatingSidebar();
  });
  sidebarNarrow.addEventListener("change", syncSidebarMode);
  syncSidebarMode();
  document.querySelectorAll("[data-goto]").forEach((button) => {
    button.addEventListener("click", () => showView(button.dataset.goto));
  });
  $("sidebar-github").addEventListener("click", () => {
    window.open("https://github.com/vxnez/AFK-LiveDesk", "_blank", "noopener,noreferrer");
  });
  function selectConfigTab(tab, options = {}) {
    const tabs = [...document.querySelectorAll("#config-tabs [data-config-tab]")];
    const target = tabs.find((button) => button.dataset.configTab === tab) || tabs[0];
    if (!target) return;
    const name = target.dataset.configTab;
    tabs.forEach((button) => {
      const active = button === target;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll("[data-config-panel]").forEach((panel) => {
      panel.classList.toggle("is-active", panel.dataset.configPanel === name);
    });
    if (options.focus) target.focus();
    if (name === "interfaz") renderChatHistoryStatus();
    if (name === "datos") void refreshStorageSummary();
    if (name === "moderacion") void window.afkModeration?.load();
    if (name === "audio") void refreshAudioDevices();
  }
  document.querySelectorAll("#config-tabs [data-config-tab]").forEach((button) => {
    button.addEventListener("click", () => selectConfigTab(button.dataset.configTab));
    button.addEventListener("keydown", (event) => {
      const tabs = [...document.querySelectorAll("#config-tabs [data-config-tab]")];
      const index = tabs.indexOf(button);
      let next = -1;
      if (event.key === "ArrowRight") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "ArrowDown") next = (index + 1) % tabs.length;
      else if (event.key === "ArrowUp") next = (index - 1 + tabs.length) % tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = tabs.length - 1;
      if (next < 0) return;
      event.preventDefault();
      const nextTab = tabs[next];
      if (nextTab) selectConfigTab(nextTab.dataset.configTab, { focus: true });
    });
  });

  // ---------- Status ----------
  function platformState(status) {
    return status && status.state ? status.state : "disconnected";
  }

  function timeAgo(value) {
    if (!value) return "";
    const seconds = Math.max(0, Math.round((Date.now() - value) / 1000));
    if (seconds < 60) return `${seconds} s`;
    if (seconds < 3600) return `${Math.round(seconds / 60)} min`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ${Math.round((seconds % 3600) / 60)} min`;
    return `${Math.floor(seconds / 86400)} d`;
  }

  // Explicit per-platform health line used by the home cards and the connection
  // list: uptime, time since the last routed event, retry pressure and warnings.
  function healthDetail(key, status) {
    if (!status) return "";
    const parts = [];
    if (status.connectedSince) parts.push(`conectado hace ${timeAgo(status.connectedSince)}`);
    if (key !== "obs") {
      if (status.lastEventAt) parts.push(`último evento hace ${timeAgo(status.lastEventAt)}`);
      else parts.push("aún sin eventos recibidos");
    }
    const attempts = status.reconnectAttempts || 0;
    if (attempts > 0) parts.push(`${attempts} reintento${attempts === 1 ? "" : "s"}`);
    const warnings = Array.isArray(status.warnings) ? status.warnings.length : 0;
    if (warnings > 0)
      parts.push(`${warnings} aviso${warnings === 1 ? "" : "s"} activo${warnings === 1 ? "" : "s"}`);
    return parts.join(" · ");
  }

  function effectiveState(platform, status) {
    if (!status) return "disconnected";
    const enabled = platform === "obs" ? state.settings?.obs?.enabled : state.settings?.[platform]?.enabled;
    if (enabled === false) return "disabled";
    return platformState(status);
  }

  function stateDetail(status, value) {
    const attempt = status?.reconnectAttempts;
    switch (value) {
      case "initializing":
        return "Iniciando el servicio local…";
      case "authenticating":
        return "Esperando autorización de la plataforma…";
      case "connecting":
        return "Estableciendo conexión…";
      case "reconnecting":
        return `Reconectando${attempt ? ` · intento ${attempt}` : ""}…`;
      case "waiting":
        return "Esperando datos de la sesión.";
      case "error":
        return status?.error || "No se pudo establecer la conexión.";
      case "disabled":
        return "Desactivado en Configuración.";
      case "connected":
        return "Sesión activa.";
      default:
        return "Sin conexión.";
    }
  }

  function renderStatus() {
    const status = state.status;
    if (!status) return;
    renderTtsPanel(status);
    window.afkModeration?.status(status.moderation);
    renderAccountIdentity();
    renderChatHistoryStatus();
    const tiktok = status.tiktok || {};
    const twitch = status.twitch || {};
    const kick = status.kick || {};
    const youtube = status.youtube || {};
    const obs = status.obs || {};
    const values = {
      tiktok: effectiveState("tiktok", tiktok),
      twitch: effectiveState("twitch", twitch),
      kick: effectiveState("kick", kick),
      youtube: effectiveState("youtube", youtube),
      obs: effectiveState("obs", obs),
    };

    const pill = (id, value, detail, channel) => {
      const node = $(id);
      const stateText = STATE_LABEL[value] || value;
      const label = node.querySelector(".pill-label")?.textContent || "";
      const summary = `${label}: ${stateText}${channel && value !== "disabled" ? ` · ${channel}` : ""}`;
      node.dataset.state = value;
      node.dataset.exception = isExceptionState(value) ? "true" : "false";
      node.querySelector(".pill-state").textContent = stateText;
      node.title = `${summary}\n${detail}`;
      node.setAttribute("aria-label", `${summary}. ${detail}`);
    };
    pill("pill-tiktok", values.tiktok, stateDetail(tiktok, values.tiktok), tiktok.channel);
    pill(
      "pill-twitch",
      values.twitch,
      stateDetail(twitch, values.twitch),
      twitch.channel || twitch.account?.displayName,
    );
    pill("pill-kick", values.kick, stateDetail(kick, values.kick), kick.channel);
    pill("pill-youtube", values.youtube, stateDetail(youtube, values.youtube), youtube.channel);
    pill("pill-obs", values.obs, stateDetail(obs, values.obs), obs.currentScene);

    const card = (prefix, value, note, channel, platform) => {
      const badge = $(`home-${prefix}-state`);
      badge.hidden = !isExceptionState(value);
      badge.textContent = STATE_LABEL[value] || value;
      badge.dataset.state = value;
      const homeCard = badge.closest(".platform-card");
      if (homeCard) homeCard.dataset.state = value;
      const channelId = prefix === "obs" ? "home-obs-scene" : `home-${prefix}-channel`;
      $(channelId).textContent = channel || (prefix === "obs" ? "Sin escena" : "Sin canal");
      const health = platform ? healthDetail(prefix, platform) : "";
      const noteText =
        health && value !== "disabled" && value !== "disconnected" ? `${note} · ${health}` : note;
      const noteNode = $(`home-${prefix}-note`);
      noteNode.textContent = noteText;
      noteNode.title = noteText;
    };

    const tiktokNote =
      values.tiktok === "disabled"
        ? "TikTok está desactivado en Configuración. No se recibirán eventos hasta activarlo."
        : values.tiktok === "error"
          ? tiktok.error || "No se pudo conectar con TikTok."
          : values.tiktok === "connected"
            ? `Recibiendo eventos${tiktok.channel ? ` de ${tiktok.channel}` : ""}. TikTok es de solo lectura.`
            : values.tiktok === "reconnecting"
              ? `${stateDetail(tiktok, values.tiktok)} TikTok es de solo lectura.`
              : "Conexión de solo lectura. Los mensajes se reciben, no se envían.";
    card(
      "tiktok",
      values.tiktok,
      tiktokNote,
      tiktok.channel ||
        tiktok.account?.displayName ||
        (values.tiktok === "disabled" ? "Desactivado" : "Sin canal"),
      tiktok,
    );

    const twitchNote =
      values.twitch === "disabled"
        ? "Twitch está desactivado en Configuración. El envío de chat y EventSub están apagados."
        : values.twitch === "error"
          ? twitch.error || "No se pudo conectar con Twitch."
          : values.twitch === "connected"
            ? twitch.warnings && twitch.warnings.length
              ? twitch.warnings.join(" · ")
              : `EventSub conectado${twitch.subscriptions?.length ? ` · ${twitch.subscriptions.length} suscripciones` : ""}. Envío por Helix disponible.`
            : "EventSub + envío por Helix con tu cuenta autorizada.";
    card(
      "twitch",
      values.twitch,
      twitchNote,
      twitch.channel ||
        twitch.account?.displayName ||
        (values.twitch === "disabled" ? "Desactivado" : "Sin canal"),
      twitch,
    );

    const kickNote =
      values.kick === "disabled"
        ? "Kick está desactivado en Configuración. No se recibirán eventos hasta activarlo."
        : values.kick === "error"
          ? kick.error || "No se pudo conectar con Kick."
          : values.kick === "connected"
            ? kick.warnings && kick.warnings.length
              ? kick.warnings.join(" · ")
              : `Chat de Kick conectado${kick.channel ? ` · ${kick.channel}` : ""}. Solo lectura.`
            : "Chat en vivo por Pusher. Solo lectura: los mensajes se reciben, no se envían.";
    card(
      "kick",
      values.kick,
      kickNote,
      kick.channel || (values.kick === "disabled" ? "Desactivado" : "Sin canal"),
      kick,
    );

    const youtubeNote =
      values.youtube === "disabled"
        ? "YouTube está desactivado en Configuración. No se recibirán eventos hasta activarlo."
        : values.youtube === "error"
          ? youtube.error || "No se pudo conectar con YouTube."
          : values.youtube === "connected"
            ? `Live Chat conectado${youtube.channel ? ` · ${youtube.channel}` : ""}. Super Chats y miembros incluidos. Solo lectura.`
            : "Live Chat por polling ligero (InnerTube). Incluye Super Chats y miembros.";
    card(
      "youtube",
      values.youtube,
      youtubeNote,
      youtube.channel || (values.youtube === "disabled" ? "Desactivado" : "Sin directo"),
      youtube,
    );

    const obsNote =
      values.obs === "disabled"
        ? "OBS está desactivado en Configuración. Los overlays siguen funcionando en el navegador de OBS."
        : values.obs === "error"
          ? obs.error || "No se pudo conectar con OBS WebSocket."
          : values.obs === "connected"
            ? `WebSocket conectado${obs.currentScene ? ` · escena actual: ${obs.currentScene}` : ""}.`
            : "Control por WebSocket v5. Los overlays siguen usando el navegador de OBS.";
    card(
      "obs",
      values.obs,
      obsNote,
      obs.currentScene || obs.url || (values.obs === "disabled" ? "Desactivado" : "Sin escena"),
      obs,
    );

    const obsBadge = $("obs-state-badge");
    if (obsBadge) {
      obsBadge.hidden = !isExceptionState(values.obs);
      obsBadge.textContent = STATE_LABEL[values.obs] || values.obs;
      obsBadge.dataset.state = values.obs;
    }
    const obsNoteNode = $("obs-connection-note");
    if (obsNoteNode) {
      obsNoteNode.textContent =
        values.obs === "connected"
          ? `Conectado a ${obs.url || "OBS"}. Los overlays no dependen de esta conexión.`
          : values.obs === "disabled"
            ? "Los overlays funcionan sin esta conexión. Actívala solo si una regla debe hablar con OBS."
            : obs.error || "Los overlays funcionan sin esta conexión. Úsala solo para acciones de reglas.";
    }

    renderIssues();
    renderActionButtons(values);
    renderComposeState();
    updateServerBadge();
    renderSimulatorBanner();
    // The overlay URLs embed the connected channel (`username`) and token, so
    // regenerate them whenever the status (and thus the active session) changes.
    renderOverlayLinks();
  }

  function renderActionButtons(values) {
    const busyStates = new Set([
      "disabled",
      "connected",
      "connecting",
      "authenticating",
      "initializing",
      "reconnecting",
    ]);
    for (const platform of ["tiktok", "twitch", "kick", "youtube", "obs"]) {
      const value = values[platform];
      const connectDisabled = busyStates.has(value);
      const disconnectDisabled = value === "disabled" || value === "disconnected";
      document.querySelectorAll(`[data-action="${platform}-connect"]`).forEach((btn) => {
        const onHome = Boolean(btn.closest(".platform-card"));
        btn.disabled = connectDisabled && !(onHome && value === "disabled");
      });
      document.querySelectorAll(`[data-action="${platform}-disconnect"]`).forEach((btn) => {
        btn.disabled = disconnectDisabled;
      });
    }
    const refreshObs = $("obs-refresh");
    if (refreshObs) refreshObs.disabled = values.obs !== "connected";
  }

  function renderIssues() {
    const list = $("home-issues");
    list.replaceChildren();
    const issues = [];
    const ISSUE_LABEL = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick", youtube: "YouTube" };
    for (const platform of ["tiktok", "twitch", "kick", "youtube"]) {
      const status = state.status?.[platform] || {};
      if (effectiveState(platform, status) === "disabled") continue;
      if (status.error) issues.push({ text: `${ISSUE_LABEL[platform]}: ${status.error}`, error: true });
      for (const warning of status.warnings || []) issues.push({ text: warning, error: false });
    }
    const obs = state.status?.obs || {};
    if (effectiveState("obs", obs) !== "disabled" && obs.error)
      issues.push({ text: `OBS: ${obs.error}`, error: true });
    const issueCount = $("home-issues-count");
    issueCount.textContent = String(issues.length);
    issueCount.hidden = issues.length === 0;
    issueCount.dataset.state = issues.length ? "error" : "disabled";
    if (issues.length === 0) {
      list.appendChild(el("p", "empty", "Todo en orden."));
      return;
    }
    for (const issue of issues.slice(0, 8))
      list.appendChild(el("div", `issue${issue.error ? " error" : ""}`, issue.text));
  }

  function updateServerBadge() {
    const label = state.serverOnline ? "Servidor activo" : "Servidor sin conexión";
    $("server-dot").classList.toggle("is-live", state.serverOnline);
    if ($("server-label").textContent !== label) $("server-label").textContent = label;
    $("server-dot").parentElement.title = label;
  }

  function setUpdateAvailable(version) {
    const item = document.querySelector('#nav [data-view="updates"]');
    const label = version ? `Actualizaciones (nueva versión ${version})` : "Actualizaciones";
    $("nav-update-dot").hidden = !version;
    item.setAttribute("aria-label", label);
    item.dataset.tip = version ? "Actualizaciones · versión nueva" : "Actualizaciones";
  }

  function syncUpdateDot(check) {
    if (!check || (check.error && !check.latestTag)) return;
    setUpdateAvailable(check.available && check.latestTag ? String(check.latestTag) : "");
  }

  // El escritorio ya consulta al arrancar para su aviso; el navegador hace la misma consulta.
  async function checkStartupUpdate() {
    const desktop = window.afklivedeskDesktop?.updates;
    if (desktop && typeof desktop.check === "function" && window.AFKUpdateNotice) {
      desktop.onState?.((next) => {
        if (next?.status === "available" && next.availableVersion) setUpdateAvailable(next.availableVersion);
        else if (next?.status === "up-to-date") setUpdateAvailable("");
      });
      await window.AFKUpdateNotice.init({ onDetails: () => showView("updates") });
      return;
    }
    try {
      syncUpdateDot(await api("/api/updates/check"));
    } catch {
      // Sin respuesta de GitHub no se marca ninguna actualización.
    }
  }

  // ---------- Compose ----------
  function renderComposeState() {
    const twitch = state.status?.twitch;
    const option = $("compose-target").querySelector('option[value="twitch"]');
    if (option) option.disabled = !(twitch && twitch.state === "connected");
    const tiktok = state.status?.tiktok;
    const tiktokOption = $("compose-target").querySelector('option[value="tiktok"]');
    if (tiktokOption) {
      tiktokOption.disabled = true;
      tiktokOption.textContent =
        tiktok && tiktok.state === "connected" ? "TikTok (solo lectura)" : "TikTok (no conectado)";
    }
    const note = $("compose-note");
    if (state.status?.twitch?.state === "connected") {
      note.textContent = "El mensaje se envía únicamente a la cuenta seleccionada.";
      $("compose-text").disabled = false;
      $("compose-send").disabled = false;
    } else if (tiktok && tiktok.state === "connected") {
      note.textContent = "TikTok LIVE es de solo lectura: conéctalo para recibir, no para enviar.";
      $("compose-text").disabled = false;
    } else {
      note.textContent = "Conecta una cuenta para recibir eventos. El envío solo está disponible en Twitch.";
    }
  }

  $("composer").addEventListener("submit", async (event) => {
    event.preventDefault();
    const target = $("compose-target").value;
    const message = $("compose-text").value.trim();
    if (!target) return toast("Selecciona una cuenta de destino.", "error");
    if (target !== "twitch") return toast("TikTok no admite envío de chat en esta aplicación.", "error");
    if (!message) return;
    if (message.length > 500) return toast("El mensaje no puede superar 500 caracteres.", "error");
    const button = $("compose-send");
    button.disabled = true;
    try {
      const result = await api("/api/multichat/twitch/messages", { method: "POST", body: { message } });
      if (result && result.ok) {
        $("compose-text").value = "";
        toast("Mensaje enviado a Twitch.", "ok");
      } else {
        toast(
          `Twitch no aceptó el mensaje: ${result?.dropped || result?.error || "motivo desconocido"}`,
          "error",
        );
      }
    } catch (error) {
      toast(error.message, "error");
    } finally {
      button.disabled = false;
    }
  });

  // ---------- Chat ----------
  const MESSAGE_TYPES = new Set(["chat", "chatDelete"]);
  const GIFT_TYPES = new Set(["gift", "giftSubscribe", "bits"]);
  const FOLLOW_TYPES = new Set(["follow"]);
  const SUB_TYPES = new Set(["subscribe", "resubscribe", "giftSubscribe"]);
  const COUNTER_GROUPS = [
    ["messages", new Set(["chat"])],
    ["gifts", GIFT_TYPES],
    ["follows", FOLLOW_TYPES],
    ["subs", SUB_TYPES],
  ];
  const COUNTER_PLATFORMS = [
    ["tiktok", "TikTok"],
    ["twitch", "Twitch"],
    ["kick", "Kick"],
    ["youtube", "YouTube"],
  ];

  // Events are immutable once received, so their normalized search text can be cached
  // weakly per event. The search needle is only recomputed when the input changes.
  const eventSearchHaystacks = new WeakMap();
  let cachedSearchRaw = null;
  let cachedSearchNeedle = "";

  function currentSearchNeedle() {
    const raw = state.search;
    if (raw !== cachedSearchRaw) {
      cachedSearchRaw = raw;
      cachedSearchNeedle = String(raw || "").toLowerCase();
    }
    return cachedSearchNeedle;
  }

  function eventSearchHaystack(event) {
    let haystack = eventSearchHaystacks.get(event);
    if (haystack === undefined) {
      haystack = [
        event.user?.displayName,
        event.user?.username,
        event.message?.text,
        event.type === "gift" ? event.gift.name : "",
        event.type === "bits" ? event.message : "",
        event.type === "question" ? event.question : "",
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      eventSearchHaystacks.set(event, haystack);
    }
    return haystack;
  }

  function setTextIfChanged(id, value) {
    const node = $(id);
    if (node && node.textContent !== value) node.textContent = value;
  }

  function eventCategory(type) {
    if (MESSAGE_TYPES.has(type)) return "messages";
    if (GIFT_TYPES.has(type)) return "gifts";
    if (FOLLOW_TYPES.has(type)) return "follows";
    if (SUB_TYPES.has(type)) return "subs";
    return "special";
  }

  function eventMatchesType(event, filter) {
    if (filter === "all") return true;
    if (filter === "messages") return MESSAGE_TYPES.has(event.type);
    if (filter === "gifts") return GIFT_TYPES.has(event.type);
    if (filter === "follows") return FOLLOW_TYPES.has(event.type);
    if (filter === "subs") return SUB_TYPES.has(event.type);
    return eventCategory(event.type) === "special";
  }

  function eventText(event) {
    const user =
      event.user?.displayName ||
      event.user?.username ||
      (state.settings?.alertLanguage === "en" ? "Someone" : "Alguien");
    const en = state.settings?.alertLanguage === "en";
    switch (event.type) {
      case "gift":
        return {
          icon: "mod-gift",
          title: en
            ? `${user} sent ${formatNumber(event.gift.count)}× ${event.gift.name}`
            : `${user} envió ${formatNumber(event.gift.count)}× ${event.gift.name}`,
          sub: en
            ? `${formatNumber(event.gift.totalCoins)} coins`
            : `${formatNumber(event.gift.totalCoins)} monedas`,
        };
      case "giftSubscribe":
        return {
          icon: "mod-gift",
          title: en
            ? `${event.gifter?.displayName || user || "Anonymous"} gifted ${formatNumber(event.count)} subscription(s)`
            : `${event.gifter?.displayName || user || "Anónimo"} regaló ${formatNumber(event.count)} suscripción(es)`,
          sub: event.tier || "",
        };
      case "bits":
        return {
          icon: "mod-gem",
          title: en
            ? `${user} sent ${formatNumber(event.bits)} bits`
            : `${user} envió ${formatNumber(event.bits)} bits`,
          sub: event.message || "",
        };
      case "follow":
        return {
          icon: "mod-user-plus",
          title: en ? `${user} started following you` : `${user} empezó a seguirte`,
          sub: "",
        };
      case "share":
        return {
          icon: "mod-share-2",
          title: en ? `${user} shared the stream` : `${user} compartió la transmisión`,
          sub: "",
        };
      case "join":
        return {
          icon: "mod-log-in",
          title: en ? `${user} joined the channel` : `${user} entró al canal`,
          sub: "",
        };
      case "subscribe":
        return {
          icon: "mod-star",
          title: en ? `${user} subscribed` : `${user} se suscribió`,
          sub: event.tier || "",
        };
      case "resubscribe":
        return {
          icon: "mod-star",
          title: en ? `${user} renewed ${event.months} month(s)` : `${user} renovó ${event.months} mes(es)`,
          sub: event.message || "",
        };
      case "raid":
        return {
          icon: "mod-swords",
          title: en
            ? `${user} raided with ${formatNumber(event.viewers)} viewers`
            : `${user} hizo raid con ${formatNumber(event.viewers)} espectadores`,
          sub: "",
        };
      case "like":
        return {
          icon: "mod-heart",
          title: en
            ? `${user} sent ${formatNumber(event.count)} likes`
            : `${user} envió ${formatNumber(event.count)} likes`,
          sub: `Total ${formatNumber(event.total)}`,
        };
      case "viewers":
        return {
          icon: "mod-eye",
          title: en
            ? `${formatNumber(event.viewers)} viewers`
            : `${formatNumber(event.viewers)} espectadores`,
          sub: "",
        };
      case "question":
        return { icon: "mod-help", title: en ? `${user} asked` : `${user} preguntó`, sub: event.question };
      case "chatDelete":
        return {
          icon: "mod-trash",
          title: en ? "Messages removed" : "Mensajes eliminados",
          sub: en
            ? `${formatNumber(event.messageIds.length || event.userIds.length)} reference(s)`
            : `${formatNumber(event.messageIds.length || event.userIds.length)} referencia(s)`,
        };
      case "moderation":
        return {
          icon: "mod-shield",
          title: en ? `Moderation: ${event.action}` : `Moderación: ${event.action}`,
          sub: event.targetDisplayName || event.reason || "",
        };
      case "streamEnd":
        return { icon: "mod-video-off", title: en ? "Stream ended" : "Fin de transmisión", sub: event.reason };
      default:
        return { icon: "mod-chat", title: event.text || event.originalType || event.type, sub: "" };
    }
  }

  function passesBaseFilter(event) {
    if (state.platform !== "all" && event.platform !== state.platform) return false;
    if (event.type === "join" && state.settings?.chat?.showJoins === false) return false;
    if (event.type === "viewers" && state.settings?.chat?.showViewerCounts !== true) return false;
    if (state.search && !eventSearchHaystack(event).includes(currentSearchNeedle())) return false;
    return true;
  }

  function passesFilter(event) {
    return eventMatchesType(event, state.typeFilter) && passesBaseFilter(event);
  }

  function showTimestamps() {
    return state.settings?.chat?.timestamps !== false;
  }

  function appendFragments(container, event) {
    const fragments = event.message?.fragments?.length
      ? event.message.fragments
      : [{ type: "text", text: event.message?.text || "" }];
    for (const fragment of fragments) {
      if (fragment.type === "emote" && fragment.imageUrl) {
        const img = el("img", "emote");
        img.src = fragment.imageUrl;
        img.alt = fragment.text || "emote";
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.addEventListener("error", () => img.replaceWith(document.createTextNode(fragment.text || "")));
        container.appendChild(img);
      } else if (fragment.type === "mention") {
        container.appendChild(el("span", "frag-mention", fragment.text || `@${fragment.username || ""}`));
      } else if (fragment.type === "cheermote") {
        const span = el("span", "frag-bits");
        span.append(
          document.createTextNode(fragment.text || ""),
          el("small", "", ` (${fragment.bits} bits)`),
        );
        container.appendChild(span);
      } else {
        container.appendChild(document.createTextNode(fragment.text || ""));
      }
    }
  }

  function chatRow(event) {
    const row = el("div", event.simulated ? "chat-line is-simulated" : "chat-line");
    const avatar = el("img", "avatar");
    if (event.user?.avatarUrl) {
      avatar.src = event.user.avatarUrl;
      avatar.alt = "";
      avatar.loading = "lazy";
      avatar.referrerPolicy = "no-referrer";
      avatar.addEventListener("error", () =>
        avatar.replaceWith(
          el("div", "avatar avatar-fallback", (event.user.displayName || "?").slice(0, 1).toUpperCase()),
        ),
      );
    } else {
      row.appendChild(
        el("div", "avatar avatar-fallback", (event.user?.displayName || "?").slice(0, 1).toUpperCase()),
      );
    }
    if (event.user?.avatarUrl) row.appendChild(avatar);
    const body = el("div", "chat-body");
    const meta = el("div", "chat-meta");
    meta.appendChild(platformTagEl(event.platform, PLATFORM_LABEL[event.platform] || event.platform));
    if (event.simulated) meta.appendChild(el("span", "test-badge", "PRUEBA"));
    for (const badge of event.user?.badges || []) {
      const level =
        badge.setId === "gifter-level"
          ? badge.label
          : badge.label || (badge.id === "1" ? badge.setId : `${badge.setId} ${badge.id}`);
      if (level) meta.appendChild(el("span", "user-badge", level));
    }
    const name = el("span", "chat-name", event.user?.displayName || event.user?.username || "Anónimo");
    if (event.user?.color) name.style.color = event.user.color;
    meta.appendChild(name);
    if (showTimestamps())
      meta.appendChild(
        el(
          "span",
          "chat-time",
          new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        ),
      );
    body.appendChild(meta);
    const text = el("div", "chat-text");
    appendFragments(text, event);
    body.appendChild(text);
    row.appendChild(body);
    return row;
  }

  function specialRow(event) {
    const info = eventText(event);
    const row = el("div", event.simulated ? "event-line is-simulated" : "event-line");
    row.appendChild(el("div", "event-icon", spriteIcon(info.icon, 14)));
    const main = el("div", "event-main");
    const title = el("div", "event-title");
    title.appendChild(document.createTextNode(info.title));
    if (event.simulated) title.appendChild(el("span", "test-badge", "PRUEBA"));
    main.appendChild(title);
    if (info.sub) main.appendChild(el("div", "event-sub", info.sub));
    row.appendChild(main);
    if (showTimestamps())
      row.appendChild(
        el(
          "span",
          "event-time",
          new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        ),
      );
    return row;
  }

  function eventNode(event) {
    const row = event.type === "chat" ? chatRow(event) : specialRow(event);
    row.dataset.eventId = String(event.id ?? "");
    row.dataset.platform = event.platform || "";
    const value = eventValue(event);
    if (value >= BIG_GIFT_VALUE) {
      row.classList.add("is-highlight");
      row.dataset.value = String(value);
    }
    return row;
  }

  const BIG_GIFT_VALUE = 500;
  function eventValue(event) {
    if (event.type === "gift") return Number(event.gift?.totalCoins) || 0;
    if (event.type === "bits") return Number(event.bits) || 0;
    return 0;
  }

  // En pantallas anchas y sin filtro de tipo, los eventos van en una columna aparte.
  const chatSplitQuery = window.matchMedia("(min-width: 1100px)");
  const chatIsSplit = () => chatSplitQuery.matches && state.typeFilter === "all" && Boolean($("chat-events"));
  const goesToEvents = (event) => !MESSAGE_TYPES.has(event.type) && event.type !== "question";
  chatSplitQuery.addEventListener("change", () => {
    if (state.view === "chat") renderChat();
  });

  function appendChatEvents(events, split) {
    const main = document.createDocumentFragment();
    const side = document.createDocumentFragment();
    for (const event of events) (split && goesToEvents(event) ? side : main).appendChild(eventNode(event));
    $("chat-list").appendChild(main);
    if (split) $("chat-events").appendChild(side);
  }

  function syncChatColumns(split, visible) {
    const side = $("chat-events");
    if (!side) return;
    const host = $("chat-columns");
    host.dataset.split = split ? "true" : "false";
    const featured = $("chat-featured");
    featured.replaceChildren();
    featured.hidden = true;
    if (!split) {
      side.replaceChildren();
      return;
    }
    const fill = (node, text) => {
      const empty = node.querySelector(".empty");
      const hasRows = node.querySelector(".chat-line, .event-line");
      if (hasRows && empty) empty.remove();
      else if (!hasRows && !empty) node.appendChild(el("p", "empty", text));
    };
    fill($("chat-list"), "Esperando mensajes…");
    fill(side, "Los regalos, follows y suscripciones aparecerán aquí.");
    let best = null;
    for (const event of visible || state.events.filter(passesFilter)) {
      const value = eventValue(event);
      if (value >= BIG_GIFT_VALUE && (!best || value >= eventValue(best))) best = event;
    }
    if (best) {
      const info = eventText(best);
      featured.append(
        el("span", "rd-eyebrow", spriteIcon("mod-gift", 14), "Regalo destacado"),
        el("strong", "", info.title),
      );
      if (info.sub) featured.append(el("span", "muted", info.sub));
      featured.hidden = false;
    }
    if (state.autoscroll && !state.paused) side.scrollTop = side.scrollHeight;
  }

  function renderChatFilterChips() {
    const host = $("chat-active-filters");
    if (!host) return;
    host.replaceChildren();
    const active = [];
    const add = (label, clear) => {
      const chip = el("button", "filter-chip");
      chip.type = "button";
      chip.setAttribute("aria-label", `Quitar filtro: ${label}`);
      chip.append(el("span", "", label), el("span", "filter-chip-x", spriteIcon("mod-close", 11)));
      chip.addEventListener("click", () => {
        clear();
        renderChat();
      });
      active.push(chip);
    };
    if (state.platform !== "all") {
      const labels = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick", youtube: "YouTube" };
      add(`Plataforma: ${labels[state.platform] || state.platform}`, () => {
        state.platform = "all";
        document.querySelectorAll("#platform-filter button").forEach((button) => {
          button.classList.toggle("is-active", button.dataset.platform === "all");
        });
      });
    }
    if (state.typeFilter !== "all") {
      const labels = {
        messages: "Mensajes",
        gifts: "Regalos",
        follows: "Follows",
        subs: "Subs",
        special: "Especiales",
      };
      add(`Tipo: ${labels[state.typeFilter] || state.typeFilter}`, () => {
        state.typeFilter = "all";
        document.querySelectorAll("#type-filter button").forEach((button) => {
          button.classList.toggle("is-active", button.dataset.type === "all");
        });
      });
    }
    if (state.search) {
      add(`Búsqueda: ${state.search}`, () => {
        state.search = "";
        $("chat-search").value = "";
      });
    }
    host.hidden = active.length === 0;
    host.append(...active);
    if (active.length > 0) {
      const clear = el("button", "filter-clear", "Limpiar filtros");
      clear.type = "button";
      clear.addEventListener("click", () => {
        state.platform = "all";
        state.typeFilter = "all";
        state.search = "";
        $("chat-search").value = "";
        document.querySelectorAll("#platform-filter button").forEach((button) => {
          button.classList.toggle("is-active", button.dataset.platform === "all");
        });
        document.querySelectorAll("#type-filter button").forEach((button) => {
          button.classList.toggle("is-active", button.dataset.type === "all");
        });
        renderChat();
      });
      host.appendChild(clear);
    }
  }

  function chatRows() {
    return [...($("chat-columns") || $("chat-list")).querySelectorAll(".chat-line, .event-line")];
  }

  function renderChatFilterCounts() {
    const nodes = document.querySelectorAll("#type-filter [data-count-for]");
    if (nodes.length === 0) return;
    const filters = [];
    for (const node of nodes) {
      const filter = node.dataset.countFor;
      if (filter && !filters.includes(filter)) filters.push(filter);
    }
    const counts = new Map(filters.map((filter) => [filter, 0]));
    for (const event of state.events) {
      if (!passesBaseFilter(event)) continue;
      for (const filter of filters) {
        if (eventMatchesType(event, filter)) counts.set(filter, counts.get(filter) + 1);
      }
    }
    for (const node of nodes) {
      const value = String(counts.get(node.dataset.countFor) || 0);
      if (node.textContent !== value) node.textContent = value;
    }
  }

  function setChatPaused(paused, options = {}) {
    state.paused = paused;
    if (paused) state.pausedNew = options.keepCount ? state.pausedNew || 0 : 0;
    else {
      state.pausedNew = 0;
      state.chatPauseLocked = false;
    }
    if (options.lock) state.chatPauseLocked = true;
    const banner = $("chat-paused");
    banner.hidden = !paused;
    const label = $("chat-paused-label");
    if (label) {
      label.textContent = state.pausedNew
        ? `Chat en pausa · ${state.pausedNew} evento${state.pausedNew === 1 ? "" : "s"} nuevo${state.pausedNew === 1 ? "" : "s"}`
        : "Chat en pausa. Los eventos nuevos se guardan sin mover la vista.";
    }
    const pause = $("chat-pause");
    if (pause) {
      pause.textContent = paused ? "Reanudar" : "Pausar";
      pause.setAttribute("aria-pressed", String(paused));
    }
    const next = $("chat-next");
    if (next) next.disabled = !paused;
    if (!paused && options.scroll !== false) {
      const list = $("chat-list");
      list.scrollTop = list.scrollHeight;
      const side = $("chat-events");
      if (side) side.scrollTop = side.scrollHeight;
    }
  }

  function jumpChatEvent() {
    const rows = chatRows();
    if (rows.length === 0) return;
    const list = $("chat-list");
    const current = rows.findIndex((row) => row.classList.contains("is-current"));
    const nextIndex = current < 0 ? 0 : Math.min(rows.length - 1, current + 1);
    rows.forEach((row) => row.classList.remove("is-current"));
    const row = rows[nextIndex];
    row.classList.add("is-current");
    row.scrollIntoView({ block: "nearest" });
    list.focus({ preventScroll: true });
  }

  function renderChat() {
    renderChatFilterChips();
    renderChatFilterCounts();
    const list = $("chat-list");
    const previousTop = list.scrollTop;
    const currentIndex = chatRows().findIndex((row) => row.classList.contains("is-current"));
    const visible = state.events.filter(passesFilter);
    list.replaceChildren();
    const split = chatIsSplit();
    $("chat-events")?.replaceChildren();
    if (visible.length === 0) {
      syncChatColumns(split && state.events.length === 0, visible);
      list.replaceChildren();
      list.appendChild(
        el(
          "p",
          "empty",
          state.events.length
            ? "Ningún evento coincide con los filtros."
            : "Esperando eventos de TikTok o Twitch…",
        ),
      );
      return;
    }
    appendChatEvents(visible, split);
    syncChatColumns(split, visible);
    if (state.paused) {
      list.scrollTop = previousTop;
      const rows = chatRows();
      if (currentIndex >= 0 && rows[currentIndex]) rows[currentIndex].classList.add("is-current");
    } else if (state.autoscroll) {
      list.scrollTop = list.scrollHeight;
    }
  }

  function trimEvents() {
    const limit = Math.max(100, Math.min(5000, Number(state.settings?.chat?.historyLimit) || 1000));
    if (state.events.length <= limit) return [];
    const removed = state.events.splice(0, state.events.length - limit);
    state.seen = new Set(state.events.map((event) => event.id));
    return removed;
  }

  // TikTok combo chunks (streaking gifts) are intermediate frames of one gift; only the closing frame
  // renders. The server already filters them, so this only guards against old history snapshots.
  function isStreakChunk(event) {
    return event && event.type === "gift" && event.gift && event.gift.streaking === true;
  }

  // TikTok envía los mensajes hechos solo de emotes como evento aparte. En pantalla son chat.
  function asChatEvent(event) {
    if (!event || event.type !== "system" || event.originalType !== "emote") return event;
    const emotes = Array.isArray(event.source?.emotes) ? event.source.emotes : [];
    const fragments = emotes
      .filter((emote) => emote && (emote.imageUrl || emote.emoteId))
      .map((emote) => ({
        type: "emote",
        text: "[emote]",
        id: String(emote.emoteId || ""),
        imageUrl: emote.imageUrl || "",
      }));
    if (fragments.length === 0) fragments.push({ type: "text", text: "[emote]" });
    return { ...event, type: "chat", message: { text: "", fragments } };
  }

  function addEvents(events) {
    const fresh = [];
    let lastTimestamp = state.events.length ? state.events[state.events.length - 1].timestamp : -Infinity;
    let outOfOrder = false;
    for (const incoming of events) {
      const event = asChatEvent(incoming);
      if (!event || !event.id || isStreakChunk(event) || state.seen.has(event.id)) continue;
      state.seen.add(event.id);
      state.events.push(event);
      fresh.push(event);
      if (event.timestamp < lastTimestamp) outOfOrder = true;
      lastTimestamp = event.timestamp;
    }
    if (fresh.length === 0) return;
    if (outOfOrder) state.events.sort((a, b) => a.timestamp - b.timestamp);
    const removed = trimEvents();
    const removedIds = new Set(removed.map((event) => event.id));
    const activeView = state.view;
    if (activeView === "chat") {
      const list = $("chat-list");
      const split = chatIsSplit();
      if (outOfOrder || (!split && list.querySelector(".empty"))) renderChat();
      else {
        if (removedIds.size > 0) {
          for (const row of chatRows()) {
            if (removedIds.has(row.dataset.eventId)) row.remove();
          }
        }
        appendChatEvents(
          fresh.filter((event) => state.seen.has(event.id) && passesFilter(event)),
          split,
        );
        if (split) syncChatColumns(true);
        if (!split && !list.querySelector(".chat-line, .event-line")) renderChat();
        else {
          if (state.autoscroll && !state.paused) list.scrollTop = list.scrollHeight;
          renderChatFilterCounts();
        }
      }
    }
    if (state.paused) {
      state.pausedNew = (state.pausedNew || 0) + fresh.length;
      setChatPaused(true, { keepCount: true, scroll: false });
    }
    renderSimulatorBanner();
    if (activeView === "inicio") {
      renderCounters();
      renderHomeFeed();
      renderActivity();
    }
    if (activeView === "alertas") renderAlertFeed();
  }

  function renderCounters() {
    const counts = {};
    for (const [key] of COUNTER_GROUPS) {
      counts[key] = { total: 0, tiktok: 0, twitch: 0, kick: 0, youtube: 0 };
    }
    for (const event of state.events) {
      if (event.simulated) continue;
      for (const [key, types] of COUNTER_GROUPS) {
        if (!types.has(event.type)) continue;
        const bucket = counts[key];
        bucket.total += 1;
        if (Object.prototype.hasOwnProperty.call(bucket, event.platform) && event.platform !== "total") {
          bucket[event.platform] += 1;
        }
      }
    }
    const split = (bucket) =>
      COUNTER_PLATFORMS.map(([platform, label]) => `${label} ${bucket[platform]}`).join(" · ");
    setTextIfChanged("count-messages", String(counts.messages.total));
    setTextIfChanged("count-messages-split", split(counts.messages));
    setTextIfChanged("count-gifts", String(counts.gifts.total));
    setTextIfChanged("count-gifts-split", split(counts.gifts));
    setTextIfChanged("count-follows", String(counts.follows.total));
    setTextIfChanged("count-follows-split", split(counts.follows));
    setTextIfChanged("count-subs", String(counts.subs.total));
    setTextIfChanged("count-subs-split", split(counts.subs));
    for (const [key] of COUNTER_GROUPS) {
      const note = $(`count-${key}-split`);
      let bar = note.parentElement.querySelector(".rd-split");
      if (!bar) {
        bar = el("div", "rd-split");
        bar.setAttribute("aria-hidden", "true");
        for (const [platform] of COUNTER_PLATFORMS) {
          const part = el("span");
          part.dataset.platform = platform;
          bar.appendChild(part);
        }
        note.before(bar);
      }
      for (const part of bar.children) part.style.flexGrow = String(counts[key][part.dataset.platform]);
    }
  }

  function renderHomeFeed() {
    const feed = $("home-feed");
    const messages = [];
    for (let index = state.events.length - 1; index >= 0 && messages.length < 30; index -= 1) {
      const event = state.events[index];
      if (!event.simulated && event.type === "chat") messages.push(event);
    }
    messages.reverse();
    const fragment = document.createDocumentFragment();
    if (messages.length === 0) {
      fragment.appendChild(el("p", "empty", "Aún no hay mensajes. Conecta una cuenta para empezar."));
    } else {
      for (const event of messages) {
        const line = el("div", "mini-line");
        line.dataset.platform = event.platform || "";
        line.appendChild(el("span", "who", event.user?.displayName || event.user?.username || "Anónimo"));
        const what = el("span", "what", event.message?.text || "");
        if (!event.message?.text && event.message?.fragments?.length) appendFragments(what, event);
        line.appendChild(what);
        line.appendChild(
          el(
            "span",
            "chat-time",
            new Date(event.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          ),
        );
        fragment.appendChild(line);
      }
    }
    feed.replaceChildren(fragment);
    feed.scrollTop = feed.scrollHeight;
  }

  const ACTIVITY_LABEL = {
    chat: "Mensajes",
    gift: "Regalos",
    bits: "Bits",
    follow: "Follows",
    share: "Compartidos",
    join: "Entradas",
    like: "Likes",
    subscribe: "Suscripciones",
    resubscribe: "Renovaciones",
    giftSubscribe: "Subs regaladas",
    raid: "Raids",
    viewers: "Espectadores",
    question: "Preguntas",
  };

  function renderAlertFeed() {
    const feed = $("alert-feed");
    const specials = [];
    for (let index = state.events.length - 1; index >= 0 && specials.length < 10; index -= 1) {
      const event = state.events[index];
      if (eventCategory(event.type) !== "messages") specials.push(event);
    }
    specials.reverse();
    const fragment = document.createDocumentFragment();
    if (specials.length === 0) {
      fragment.appendChild(el("p", "empty", "Sin eventos especiales."));
    } else {
      for (const event of specials) {
        const info = eventText(event);
        const line = el("div", event.simulated ? "mini-line is-simulated" : "mini-line");
        line.appendChild(el("span", "who", spriteIcon(info.icon, 12)));
        const what = el("span", "what", info.title);
        if (event.simulated) what.appendChild(el("span", "test-badge", "PRUEBA"));
        line.appendChild(what);
        fragment.appendChild(line);
      }
    }
    feed.replaceChildren(fragment);
  }

  function renderActivity() {
    const container = $("home-activity");
    const counts = new Map();
    let total = 0;
    for (const event of state.events) {
      if (event.simulated) continue;
      total += 1;
      counts.set(event.type, (counts.get(event.type) || 0) + 1);
    }
    const top = [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
    setTextIfChanged("home-activity-total", `${formatNumber(total)} eventos`);
    const fragment = document.createDocumentFragment();
    if (top.length === 0) {
      fragment.appendChild(el("p", "empty", "Sin actividad todavía."));
    } else {
      const max = top[0][1] || 1;
      for (const [type, value] of top) {
        const row = el("div", "activity-row");
        row.appendChild(el("span", "", ACTIVITY_LABEL[type] || type));
        const bar = el("div", "bar");
        const fill = el("span");
        fill.style.width = `${Math.round((value / max) * 100)}%`;
        bar.appendChild(fill);
        row.append(bar, el("span", "", formatNumber(value)));
        fragment.appendChild(row);
      }
    }
    container.replaceChildren(fragment);
  }

  function renderAllChat() {
    state.events = state.events.map(asChatEvent);
    state.seen = new Set(state.events.map((event) => event.id));
    renderChat();
    renderChatHistoryStatus();
    renderSimulatorBanner();
    renderCounters();
    renderHomeFeed();
    renderAlertFeed();
    renderActivity();
  }

  $("chat-list").addEventListener("scroll", () => {
    const list = $("chat-list");
    const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 50;
    if (!nearBottom && state.autoscroll && !state.paused) {
      setChatPaused(true, { scroll: false });
    } else if (nearBottom && state.paused && !state.chatPauseLocked) {
      setChatPaused(false);
    }
  });
  $("chat-resume").addEventListener("click", () => setChatPaused(false));
  $("chat-pause").addEventListener("click", () => {
    if (state.paused) setChatPaused(false);
    else setChatPaused(true, { scroll: false, lock: true });
  });
  $("chat-next").addEventListener("click", () => {
    if (!state.paused) setChatPaused(true, { scroll: false, lock: true });
    jumpChatEvent();
  });
  $("chat-paused").hidden = true;
  $("chat-clear").addEventListener("click", () => {
    state.events = [];
    state.seen.clear();
    renderAllChat();
    toast("Chat limpiado solo en esta vista.");
  });
  $("chat-clear-tests").addEventListener("click", () => {
    clearSimulatedEvents();
    toast("Eventos de prueba eliminados. Los datos reales no se tocaron.");
  });
  $("chat-search").addEventListener("input", (event) => {
    state.search = event.target.value.trim();
    renderChat();
  });
  document.querySelectorAll("#platform-filter button").forEach((button) => {
    button.addEventListener("click", () => {
      state.platform = button.dataset.platform;
      document
        .querySelectorAll("#platform-filter button")
        .forEach((other) => other.classList.toggle("is-active", other === button));
      renderChat();
    });
  });
  document.querySelectorAll("#type-filter button").forEach((button) => {
    button.addEventListener("click", () => {
      state.typeFilter = button.dataset.type;
      document
        .querySelectorAll("#type-filter button")
        .forEach((other) => other.classList.toggle("is-active", other === button));
      renderChat();
    });
  });

  // ---------- Local event simulator ----------
  const SIM_TYPES = {
    tiktok: ["chat", "follow", "gift", "like", "share", "join", "question", "viewers", "streamEnd"],
    twitch: [
      "chat",
      "chatDelete",
      "follow",
      "gift",
      "subscribe",
      "resubscribe",
      "giftSubscribe",
      "bits",
      "raid",
      "moderation",
      "viewers",
      "question",
      "system",
      "streamEnd",
    ],
  };

  function renderSimulatorBanner() {
    const banner = $("test-banner");
    if (!banner) return;
    const simulated = state.events.filter((event) => event.simulated);
    const visible = simulated.length > 0;
    banner.hidden = !visible;
    $("test-banner-count").textContent =
      `${simulated.length} evento${simulated.length === 1 ? "" : "s"} de prueba en la vista`;
    state.simulation.count = simulated.length;
    if (!visible) state.simulation.active = false;
  }

  function syncSimFields() {
    const type = $("sim-type").value;
    document.querySelectorAll("#simulator .sim-field").forEach((field) => {
      const types = (field.dataset.types || "").split(/\s+/).filter(Boolean);
      field.hidden = !types.includes(type);
    });
  }

  function syncSimTypes() {
    const platform = $("sim-platform").value;
    const allowed = SIM_TYPES[platform] || SIM_TYPES.twitch;
    const select = $("sim-type");
    let firstEnabled = null;
    for (const option of select.options) {
      option.disabled = !allowed.includes(option.value);
      if (!option.disabled && firstEnabled === null) firstEnabled = option;
    }
    if (!select.selectedOptions[0] || select.selectedOptions[0].disabled) {
      if (firstEnabled) select.value = firstEnabled.value;
    }
    syncSimFields();
  }

  function openSimulator(open) {
    $("simulator").hidden = !open;
    $("sim-open").setAttribute("aria-expanded", String(open));
    if (open) {
      state.simulation.active = true;
      syncSimTypes();
      $("sim-username").focus();
    } else {
      renderSimulatorBanner();
    }
  }

  function simulationPayload() {
    const integer = (id, fallback) => {
      const value = Number($(id).value);
      return Number.isFinite(value) && value >= 0 ? Math.floor(value) : fallback;
    };
    const text = (id) => $(id).value.trim();
    const message = text("sim-message");
    const payload = {
      platform: $("sim-platform").value,
      type: $("sim-type").value,
      isModerator: $("sim-moderator").checked,
      live: true,
    };
    const username = text("sim-username");
    const displayName = text("sim-display");
    if (username) payload.username = username;
    if (displayName) payload.displayName = displayName;
    if (message) payload.message = message;
    if (payload.type === "gift") {
      const giftName = text("sim-gift-name");
      if (giftName) payload.giftName = giftName;
      payload.giftCount = integer("sim-gift-count", 1);
      payload.giftCoins = integer("sim-gift-coins", 1);
    }
    if (payload.type === "bits") payload.bits = integer("sim-bits", 100);
    if (payload.type === "like" || payload.type === "giftSubscribe") {
      payload.count = integer("sim-count", 1);
    }
    if (payload.type === "raid" || payload.type === "viewers") {
      payload.viewers = integer("sim-viewers", 10);
    }
    if (payload.type === "subscribe" || payload.type === "resubscribe" || payload.type === "giftSubscribe") {
      const tier = text("sim-tier");
      if (tier) payload.tier = tier;
      payload.months = integer("sim-months", 1);
    }
    return payload;
  }

  async function generateSimulation(times) {
    const status = $("sim-status");
    const buttons = [$("sim-generate"), $("sim-burst")];
    buttons.forEach((button) => {
      button.disabled = true;
    });
    status.textContent = "Generando eventos de prueba (pipeline real)…";
    const events = [];
    let matched = 0;
    let lastError = "";
    try {
      for (let index = 0; index < times; index += 1) {
        try {
          const result = await api("/api/multichat/simulate", { method: "POST", body: simulationPayload() });
          if (result?.event) events.push(result.event);
          matched += Number(result?.matched) || 0;
          recordRuleActions(result?.actions, true);
        } catch (error) {
          lastError = error.message;
        }
      }
      if (events.length > 0) {
        state.simulation.active = true;
        addEvents(events);
      }
      status.textContent = `${events.length} evento(s) generado(s) · ${matched} regla(s) activada(s)${lastError ? ` · ${lastError}` : ""}`;
      if (lastError) toast(lastError, "error");
      renderSimulatorBanner();
    } finally {
      buttons.forEach((button) => {
        button.disabled = false;
      });
    }
  }

  function clearSimulatedEvents() {
    const before = state.events.length;
    state.events = state.events.filter((event) => !event.simulated);
    if (before !== state.events.length) {
      state.seen = new Set(state.events.map((event) => event.id));
      renderAllChat();
    }
  }

  $("sim-open").addEventListener("click", () => openSimulator(true));
  $("sim-close").addEventListener("click", () => openSimulator(false));
  $("sim-platform").addEventListener("change", syncSimTypes);
  $("sim-type").addEventListener("change", syncSimFields);
  $("sim-generate").addEventListener("click", () => {
    void generateSimulation(1);
  });
  $("sim-burst").addEventListener("click", () => {
    void generateSimulation(5);
  });
  $("sim-clear").addEventListener("click", () => {
    clearSimulatedEvents();
    $("sim-status").textContent = "Eventos de prueba eliminados.";
    toast("Eventos de prueba eliminados. Los datos reales no se tocaron.");
  });
  $("sim-status").setAttribute("aria-live", "polite");
  $("test-clear").addEventListener("click", () => {
    clearSimulatedEvents();
    toast("Eventos de prueba eliminados. Los datos reales no se tocaron.");
  });
  $("test-exit").addEventListener("click", () => {
    clearSimulatedEvents();
    openSimulator(false);
    $("test-banner").hidden = true;
    toast("Modo de prueba desactivado. Vista normal restaurada.");
  });
  syncSimTypes();

  // ---------- Local TTS playback (browser / `bun run dev`) ----------
  // The installed desktop app plays rule speech in its hidden player webview. A normal
  // browser has no such player, so the dashboard speaks the queue itself. `__afklivedeskTauri`
  // only exists inside the desktop shell, which keeps both from playing at once.
  const IS_DESKTOP_APP = Boolean(window.__afklivedeskTauri);
  const ttsPlayer = {
    queue: [],
    playing: false,
    pausedForGesture: false,
    muted: false,
    finish: null,
    unlockBound: false,
    lastError: "",
    lastToastAt: 0,
  };

  function ttsReport(message) {
    console.error("afklivedesk tts:", message);
    if (ttsPlayer.lastError === message) return;
    ttsPlayer.lastError = message;
    const now = Date.now();
    if (now - ttsPlayer.lastToastAt < 4000) return;
    ttsPlayer.lastToastAt = now;
    toast(message, "error");
  }

  function ttsRequireGesture() {
    ttsPlayer.pausedForGesture = true;
    ttsReport("El navegador bloqueó el audio. Haz clic o pulsa una tecla para activar la lectura TTS.");
    ttsBindUnlock();
  }

  function ttsBindUnlock() {
    if (ttsPlayer.unlockBound) return;
    ttsPlayer.unlockBound = true;
    const unlock = () => {
      if (!ttsPlayer.pausedForGesture && !ttsPlayer.queue.length) return;
      ttsPlayer.pausedForGesture = false;
      ttsPlayer.lastError = "";
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) {
          const context = new AudioCtx();
          void context
            .resume()
            .then(() => {
              const source = context.createBufferSource();
              source.buffer = context.createBuffer(1, 1, 22050);
              source.connect(context.destination);
              source.start(0);
              setTimeout(() => void context.close(), 100);
            })
            .catch(() => {});
        }
      } catch {
        /* priming is best-effort */
      }
      if (!ttsPlayer.playing) void ttsPump();
    };
    document.addEventListener("pointerdown", unlock, { capture: true });
    document.addEventListener("keydown", unlock, { capture: true });
  }

  async function ttsFindVoice(synth, name) {
    if (!synth.getVoices().length) {
      await new Promise((resolve) => {
        let timer;
        const done = () => {
          clearTimeout(timer);
          synth.removeEventListener("voiceschanged", done);
          resolve();
        };
        timer = setTimeout(done, 1000);
        synth.addEventListener("voiceschanged", done);
      });
    }
    return synth.getVoices().find((voice) => voice.name === name);
  }

  function ttsEnqueueStep(step) {
    if (IS_DESKTOP_APP) return;
    if (!step || step.kind !== "speak" || ttsPlayer.muted) return;
    const text = typeof step.text === "string" ? step.text.trim() : "";
    if (!text) return;
    ttsPlayer.queue.push({ ...step, text });
    if (!ttsPlayer.playing && !ttsPlayer.pausedForGesture) void ttsPump();
  }

  function ttsStop() {
    if (ttsPlayer.finish) ttsPlayer.finish();
  }

  function ttsControl(action) {
    if (IS_DESKTOP_APP) return;
    if (action === "mute") {
      ttsPlayer.muted = true;
      ttsPlayer.queue.length = 0;
      ttsStop();
    } else if (action === "unmute") {
      ttsPlayer.muted = false;
    } else if (action === "skip") {
      ttsStop();
    } else if (action === "clear") {
      ttsPlayer.queue.length = 0;
      ttsStop();
    }
  }

  function ttsPiperError(url) {
    void (async () => {
      let message = "No se pudo reproducir la voz Piper. Revisa que el modelo esté instalado.";
      try {
        const response = await fetch(url, { cache: "no-store" });
        if (response.status === 422) return;
        if (!response.ok) {
          const body = await response.text();
          try {
            const parsed = JSON.parse(body);
            if (typeof parsed?.error === "string") message = `Piper TTS: ${parsed.error}`;
          } catch {
            if (body.trim()) message = `Piper TTS (${response.status}): ${body.trim()}`;
          }
        } else {
          void response.body?.cancel();
        }
      } catch {
        /* keep the generic message */
      }
      ttsReport(message);
    })();
  }

  // One speak step at a time. `finish` ends it early when the queue is skipped, muted or cleared.
  function ttsPlayStep(step) {
    return new Promise((resolve) => {
      let done = false;
      let timer = null;
      let teardown = () => {};
      const finish = () => {
        if (done) return;
        done = true;
        if (timer !== null) clearTimeout(timer);
        teardown();
        if (ttsPlayer.finish === finish) ttsPlayer.finish = null;
        resolve();
      };
      ttsPlayer.finish = finish;

      if (typeof step.voice === "string" && step.voice.startsWith("piper:")) {
        const voice = step.voice.slice("piper:".length);
        if (!voice) return finish();
        const query = new URLSearchParams({
          voice,
          text: step.text,
          rate: String(step.rate ?? 1),
        });
        const url = withToken(`/api/tts/speak?${query}`);
        const audio = new Audio(url);
        audio.volume = Math.min(1, Math.max(0, Number(step.volume ?? 1)));
        timer = setTimeout(finish, Math.max(15000, step.text.length * 250));
        audio.addEventListener("ended", finish, { once: true });
        audio.addEventListener(
          "error",
          () => {
            ttsPiperError(url);
            finish();
          },
          { once: true },
        );
        audio.play().catch((error) => {
          if (error?.name === "NotAllowedError") {
            ttsPlayer.queue.unshift(step);
            ttsRequireGesture();
          } else if (error?.name !== "AbortError") {
            ttsReport(`No se pudo reproducir la voz Piper: ${error.message}`);
          }
          finish();
        });
        teardown = () => {
          audio.pause();
          audio.removeAttribute("src");
          audio.load();
        };
        return;
      }

      const synth = window.speechSynthesis;
      if (!synth || typeof SpeechSynthesisUtterance === "undefined") {
        ttsReport("La síntesis de voz del sistema no está disponible en este navegador.");
        return finish();
      }
      const utterance = new SpeechSynthesisUtterance(step.text);
      utterance.rate = Math.min(2, Math.max(0.5, Number(step.rate ?? 1)));
      utterance.pitch = Math.min(2, Math.max(0, Number(step.pitch ?? 1)));
      utterance.volume = Math.min(1, Math.max(0, Number(step.volume ?? 1)));
      timer = setTimeout(
        () => {
          synth.cancel();
          finish();
        },
        Math.max(5000, step.text.length * 120),
      );
      utterance.addEventListener("end", finish);
      utterance.addEventListener("error", (event) => {
        if (event.error === "not-allowed") {
          ttsPlayer.queue.unshift(step);
          ttsRequireGesture();
        } else if (event.error !== "interrupted" && event.error !== "canceled") {
          ttsReport(`La voz del sistema falló: ${event.error}`);
        }
        finish();
      });
      const begin = () => {
        if (done) return;
        try {
          synth.speak(utterance);
        } catch (error) {
          ttsReport(`La voz del sistema falló: ${error.message}`);
          finish();
        }
      };
      if (step.voice) {
        ttsFindVoice(synth, step.voice)
          .then((voice) => {
            if (voice) utterance.voice = voice;
            begin();
          })
          .catch(begin);
      } else {
        begin();
      }
      teardown = () => synth.cancel();
    });
  }

  async function ttsPump() {
    if (ttsPlayer.playing) return;
    ttsPlayer.playing = true;
    try {
      while (ttsPlayer.queue.length && !ttsPlayer.muted && !ttsPlayer.pausedForGesture) {
        const step = ttsPlayer.queue.shift();
        await ttsPlayStep(step);
      }
    } finally {
      ttsPlayer.playing = false;
      if (ttsPlayer.queue.length && !ttsPlayer.muted && !ttsPlayer.pausedForGesture) {
        void ttsPump();
      }
    }
  }

  // ---------- WebSocket ----------
  function connectWs() {
    if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING))
      return;
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const tokenParam = TOKEN ? `&token=${encodeURIComponent(TOKEN)}` : "";
    const url = `${proto}//${location.host}/ws/multichat?subscribe=1&replay=1${tokenParam}`;
    let socket;
    try {
      socket = new WebSocket(url);
    } catch {
      scheduleReconnect();
      return;
    }
    state.ws = socket;
    socket.onopen = () => {
      state.serverOnline = true;
      state.wsAttempts = 0;
      updateServerBadge();
    };
    socket.onmessage = (message) => {
      let payload;
      try {
        payload = JSON.parse(message.data);
      } catch {
        return;
      }
      if (!payload || typeof payload !== "object") return;
      if (payload.type === "hello") {
        state.serverVersion = payload.serverVersion;
        updateServerBadge();
      } else if (payload.type === "snapshot") {
        state.events = (Array.isArray(payload.events) ? payload.events : []).filter(
          (event) => !isStreakChunk(event),
        );
        state.status = payload.status || state.status;
        renderAllChat();
        renderStatus();
      } else if (payload.type === "events") {
        addEvents(Array.isArray(payload.events) ? payload.events : []);
      } else if (payload.type === "status") {
        state.status = payload.status;
        renderStatus();
      } else if (payload.type === "action") {
        recordRuleActions([payload], false);
        const first = payload.steps && payload.steps[0];
        toast(`Alerta «${payload.ruleName}» disparada${first ? `: ${first.kind}` : ""}.`, "ok");
        for (const step of Array.isArray(payload.steps) ? payload.steps : []) ttsEnqueueStep(step);
      } else if (payload.type === "overlay.control") {
        if (payload.target === "tts") ttsControl(payload.action);
      } else if (payload.type === "soundboard.play") {
        flashPad(payload.padId);
      } else if (payload.type === "settings.update") {
        if (payload.overlayProfiles) {
          state.overlayProfiles = hydrateOverlayProfiles(
            payload.appearance ?? state.settings?.obs?.appearance,
            payload.overlayProfiles,
          );
          state.overlayAppearance = { ...state.overlayProfiles[state.overlaySelectedAppearance] };
          applyAppearancePatch(state.overlayAppearance);
        }
        if (payload.appearancePresets) {
          state.overlayPresets = hydrateOverlayPresets(payload.appearancePresets);
          saveOverlayPresetsToStorage();
          if (state.overlayPresetsUIInitialized) renderOverlayPresetsDropdown();
        }
        if (payload.settings) {
          state.settings = { ...state.settings, ...payload.settings };
          fillSettings();
        }
      } else if (payload.type === "error") {
        toast(payload.message || "Error del servidor", "error");
      }
    };
    socket.onerror = () => {
      state.serverOnline = false;
      updateServerBadge();
    };
    socket.onclose = () => {
      state.serverOnline = false;
      state.ws = null;
      updateServerBadge();
      scheduleReconnect();
    };
  }

  function scheduleReconnect() {
    if (state.wsReconnectTimer !== null) return;
    state.wsAttempts += 1;
    const delay = Math.min(15000, 700 * 2 ** Math.min(state.wsAttempts, 5));
    state.wsReconnectTimer = setTimeout(() => {
      state.wsReconnectTimer = null;
      connectWs();
    }, delay);
  }

  // ---------- Settings ----------
  function setHomeInput(id, value) {
    const node = $(id);
    if (!node || document.activeElement === node) return;
    node.value = value;
  }

  function fillSettings() {
    const settings = state.settings;
    if (!settings) return;
    $("tiktok-username").value = settings.tiktok.username || "";
    setHomeInput("tiktok-username-input", settings.tiktok.username || "");
    $("twitch-client-id").value = settings.twitch.clientId || "";
    $("twitch-channel").value = settings.twitch.channel || "";
    setHomeInput("twitch-channel-input", settings.twitch.channel || "");
    $("twitch-enabled").checked = settings.twitch.enabled !== false;
    $("twitch-autoconnect").checked = settings.twitch.autoConnect === true;
    $("kick-channel").value = settings.kick?.channel || "";
    setHomeInput("kick-channel-input", settings.kick?.channel || "");
    $("kick-enabled").checked = settings.kick?.enabled !== false;
    $("kick-autoconnect").checked = settings.kick?.autoConnect === true;
    $("youtube-source").value = settings.youtube?.source || "";
    setHomeInput("youtube-source-input", settings.youtube?.source || "");
    $("youtube-enabled").checked = settings.youtube?.enabled !== false;
    $("youtube-autoconnect").checked = settings.youtube?.autoConnect === true;
    renderAccountIdentity();
    renderChatHistoryStatus();
    $("chat-history").value = String(settings.chat.historyLimit);
    $("chat-autoscroll").checked = settings.chat.autoScroll !== false;
    state.autoscroll = settings.chat.autoScroll !== false;
    $("chat-show-joins").checked = settings.chat.showJoins !== false;
    $("chat-show-viewers").checked = settings.chat.showViewerCounts === true;
    $("chat-timestamps").checked = settings.chat.timestamps !== false;
    $("chat-compact").checked = settings.chat.compact === true;
    document.documentElement.dataset.compact = $("chat-compact").checked ? "1" : "";
    $("obs-enabled").checked = settings.obs.enabled === true;
    $("obs-url").value = settings.obs.url || "ws://127.0.0.1:4455";
    setHomeInput("obs-url-input", settings.obs.url || "ws://127.0.0.1:4455");
    $("obs-autoconnect").checked = settings.obs.autoConnect === true;
    $("obs-password").placeholder = settings.obs.hasPassword ? "Contraseña guardada" : "Sin contraseña";
    // Load overlay appearance from server settings
    const appearance = settings.obs?.appearance || {};
    state.overlayProfiles = hydrateOverlayProfiles(appearance, settings.obs?.overlayProfiles);
    state.overlayAppearance = { ...state.overlayProfiles[state.overlaySelectedAppearance] };
    renderOverlayAppearanceControls();
    initOverlayPresetsUI();
    renderOverlayLinks();
    renderComposeState();
  }

  async function loadSettings() {
    try {
      state.settings = await api("/api/multichat/settings");
      fillSettings();
      fillTtsSettings();
      updateServerBadge();
    } catch (error) {
      toast(`No se pudieron cargar los ajustes: ${error.message}`, "error");
    }
  }

  function accountIdentityLines() {
    const settings = state.settings || {};
    const status = state.status || {};
    const line = (label, value, platform) => {
      const stateLabel = STATE_LABEL[effectiveState(platform, status[platform])] || "Sin conexión";
      return `${label}: ${value || "sin configurar"} (${stateLabel})`;
    };
    return [
      line("TikTok", settings.tiktok?.username || status.tiktok?.channel, "tiktok"),
      line("Twitch", settings.twitch?.channel || status.twitch?.channel, "twitch"),
      line("Kick", settings.kick?.channel || status.kick?.channel, "kick"),
      line("YouTube", settings.youtube?.source || status.youtube?.channel, "youtube"),
    ];
  }

  function renderAccountIdentity() {
    const settings = state.settings || {};
    const status = state.status || {};
    const twitchAccount = status.twitch?.account?.displayName || "";
    const note = $("twitch-account-note");
    if (note) note.textContent = twitchAccount ? `Autorizada como ${twitchAccount}.` : "Sin cuenta autorizada.";
    const saved = (platform, value) => ({
      value: value || "",
      enabled: settings[platform]?.enabled !== false,
      autoConnect: settings[platform]?.autoConnect === true,
    });
    emitUi("accounts", {
      tiktok: saved("tiktok", settings.tiktok?.username || status.tiktok?.channel),
      twitch: { ...saved("twitch", settings.twitch?.channel || twitchAccount || status.twitch?.channel), authorized: Boolean(twitchAccount) },
      kick: saved("kick", settings.kick?.channel || status.kick?.channel),
      youtube: saved("youtube", settings.youtube?.source || status.youtube?.channel),
    });
  }

  function renderChatHistoryStatus() {
    const node = $("chat-history-status");
    if (!node) return;
    const limit = Math.max(100, Math.min(5000, Number(state.settings?.chat?.historyLimit) || 1000));
    const count = Array.isArray(state.events) ? state.events.length : 0;
    node.textContent = `Esta vista tiene ${count} evento${count === 1 ? "" : "s"}. El historial guarda hasta ${limit}.`;
  }

  function formatBytes(bytes) {
    const value = Math.max(0, Number(bytes) || 0);
    if (value < 1024) return `${value} B`;
    if (value < 1048576) return `${(value / 1024).toFixed(1)} KB`;
    return `${(value / 1048576).toFixed(1)} MB`;
  }

  async function refreshStorageSummary() {
    const node = $("storage-media-summary");
    if (!node) return;
    try {
      const data = await api("/api/media");
      const items = Array.isArray(data?.media) ? data.media : [];
      const bytes = items.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
      node.textContent = `${items.length} archivo${items.length === 1 ? "" : "s"} · ${formatBytes(bytes)}`;
    } catch (error) {
      node.textContent = `No se pudo leer la biblioteca: ${errorMessage(error)}`;
    }
  }

  async function retryDisconnectedPlatforms() {
    const button = $("connections-retry");
    const note = $("connections-retry-note");
    if (button) button.disabled = true;
    const settings = state.settings || {};
    const status = state.status || {};
    const jobs = [];
    const retryable = (platform) => {
      const value = effectiveState(platform, status[platform]);
      return value === "disconnected" || value === "error";
    };
    try {
      if (retryable("tiktok") && settings.tiktok?.username) {
        jobs.push(
          api("/api/multichat/tiktok", { method: "POST", body: { username: settings.tiktok.username } }),
        );
      }
      if (retryable("twitch") && settings.twitch?.channel) {
        jobs.push(api("/api/multichat/twitch", { method: "POST" }));
      }
      if (retryable("kick") && settings.kick?.channel) {
        jobs.push(
          api("/api/multichat/connectors/kick/connect", {
            method: "POST",
            body: { channel: settings.kick.channel },
          }),
        );
      }
      if (retryable("youtube") && settings.youtube?.source) {
        jobs.push(
          api("/api/multichat/connectors/youtube/connect", {
            method: "POST",
            body: { source: settings.youtube.source },
          }),
        );
      }
      if (!jobs.length) {
        if (note) note.textContent = "No hay plataformas desconectadas con canal guardado.";
        toast("No hay conexiones pendientes que reintentar.", "ok");
        return;
      }
      await Promise.all(jobs);
      await loadStatus();
      if (note)
        note.textContent = `Se pidió reconectar ${jobs.length} plataforma${jobs.length === 1 ? "" : "s"}.`;
      toast("Reconexión solicitada.", "ok");
    } catch (error) {
      if (note) note.textContent = errorMessage(error);
      toast(`No se pudo reconectar: ${errorMessage(error)}`, "error");
    } finally {
      if (button) button.disabled = false;
    }
  }

  async function loadStatus() {
    try {
      state.status = await api("/api/multichat/status");
      state.serverOnline = true;
      renderStatus();
    } catch {
      state.serverOnline = false;
      updateServerBadge();
    }
  }

  async function loadHistory() {
    try {
      const data = await api("/api/multichat/history?limit=500");
      state.events = Array.isArray(data.events) ? data.events : [];
      state.status = data.status || state.status;
      renderAllChat();
      renderStatus();
    } catch {
      /* the WS snapshot will fill it */
    }
  }

  // ---------- Forms ----------
  function setFormState(form, status, text) {
    let node = form.querySelector(".save-state");
    if (!node) {
      node = el("p", "save-state");
      node.setAttribute("role", "status");
      node.setAttribute("aria-live", "polite");
      form.appendChild(node);
    }
    if (!status || !text) {
      node.hidden = true;
      node.textContent = "";
      delete node.dataset.state;
      return;
    }
    node.hidden = false;
    node.dataset.state = status;
    node.textContent = text;
  }

  $("tiktok-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const username = $("tiktok-username").value.trim();
    if (!username) {
      setFormState(form, "error", "Escribe un usuario o enlace de TikTok LIVE.");
      $("tiktok-username").focus();
      return toast("Escribe un usuario de TikTok.", "error");
    }
    setFormState(form, "saving", "Iniciando conexión con TikTok…");
    try {
      state.status = await api("/api/multichat/tiktok", { method: "POST", body: { username } });
      renderStatus();
      await loadSettings();
      setFormState(form, "saved", "Conexión iniciada. El estado se actualizará en tiempo real.");
      toast("Conectando TikTok…", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  $("twitch-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const clientId = $("twitch-client-id").value.trim();
    const channel = $("twitch-channel").value.trim();
    if (clientId.length > 64 || channel.length > 64) {
      const message = "El Client ID y el canal admiten como máximo 64 caracteres.";
      setFormState(form, "error", message);
      return toast(message, "error");
    }
    setFormState(form, "saving", "Guardando configuración de Twitch…");
    try {
      state.settings = await api("/api/multichat/settings/twitch", {
        method: "PUT",
        body: {
          clientId,
          channel,
          enabled: $("twitch-enabled").checked,
          autoConnect: $("twitch-autoconnect").checked,
        },
      });
      fillSettings();
      setFormState(form, "saved", "Guardado. Si cambió la conexión, Twitch se reconectará automáticamente.");
      toast("Ajustes de Twitch guardados.", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  $("kick-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const channel = $("kick-channel").value.trim();
    if (channel.length > 64) {
      const message = "El canal de Kick admite como máximo 64 caracteres.";
      setFormState(form, "error", message);
      return toast(message, "error");
    }
    setFormState(form, "saving", "Guardando configuración de Kick…");
    try {
      state.settings = await api("/api/multichat/settings/kick", {
        method: "PUT",
        body: {
          channel,
          enabled: $("kick-enabled").checked,
          autoConnect: $("kick-autoconnect").checked,
        },
      });
      fillSettings();
      await loadStatus();
      setFormState(form, "saved", "Guardado. Conecta Kick desde la barra superior.");
      toast("Ajustes de Kick guardados.", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  $("youtube-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const source = $("youtube-source").value.trim();
    if (source.length > 300) {
      const message = "La URL o ID de YouTube admite como máximo 300 caracteres.";
      setFormState(form, "error", message);
      return toast(message, "error");
    }
    setFormState(form, "saving", "Guardando configuración de YouTube…");
    try {
      state.settings = await api("/api/multichat/settings/youtube", {
        method: "PUT",
        body: {
          source,
          enabled: $("youtube-enabled").checked,
          autoConnect: $("youtube-autoconnect").checked,
        },
      });
      fillSettings();
      await loadStatus();
      setFormState(form, "saved", "Guardado. Conecta YouTube desde la barra superior.");
      toast("Ajustes de YouTube guardados.", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  // Enter en los inputs de las tarjetas de Inicio dispara la conexión.
  const connectFromHome = (formId, action) => {
    $(formId).addEventListener("submit", (event) => {
      event.preventDefault();
      document.querySelector(`.platform-card [data-action="${action}"]`)?.click();
    });
  };
  connectFromHome("tiktok-card-form", "tiktok-connect");
  connectFromHome("twitch-card-form", "twitch-connect");
  connectFromHome("kick-card-form", "kick-connect");
  connectFromHome("youtube-card-form", "youtube-connect");
  connectFromHome("obs-card-form", "obs-connect");
  const mirrorHomeInput = (homeId, settingsId) => {
    $(homeId).addEventListener("input", () => {
      $(settingsId).value = $(homeId).value;
    });
  };
  mirrorHomeInput("tiktok-username-input", "tiktok-username");
  mirrorHomeInput("twitch-channel-input", "twitch-channel");
  mirrorHomeInput("kick-channel-input", "kick-channel");
  mirrorHomeInput("youtube-source-input", "youtube-source");
  mirrorHomeInput("obs-url-input", "obs-url");

  $("chat-settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const rawLimit = $("chat-history").value.trim();
    const historyLimit = Number(rawLimit);
    if (!rawLimit || !Number.isInteger(historyLimit) || historyLimit < 100 || historyLimit > 5000) {
      const message = "El historial debe ser un número entero entre 100 y 5000 mensajes.";
      setFormState(form, "error", message);
      $("chat-history").focus();
      return toast(message, "error");
    }
    setFormState(form, "saving", "Guardando preferencias del chat…");
    try {
      state.settings = await api("/api/multichat/settings/chat", {
        method: "PUT",
        body: {
          historyLimit,
          autoScroll: $("chat-autoscroll").checked,
          showJoins: $("chat-show-joins").checked,
          showViewerCounts: $("chat-show-viewers").checked,
          timestamps: $("chat-timestamps").checked,
          compact: $("chat-compact").checked,
        },
      });
      fillSettings();
      renderChat();
      setFormState(form, "saved", "Preferencias guardadas y aplicadas al chat.");
      toast("Ajustes del chat guardados.", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  $("obs-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const url = $("obs-url").value.trim();
    if (!/^wss?:\/\/[^\s]+$/i.test(url)) {
      const message = "La URL de OBS debe comenzar con ws:// o wss:// (ej. ws://127.0.0.1:4455).";
      setFormState(form, "error", message);
      $("obs-url").focus();
      return toast(message, "error");
    }
    setFormState(form, "saving", "Guardando conexión de OBS…");
    const password = $("obs-password").value;
    const body = {
      enabled: $("obs-enabled").checked,
      url,
      autoConnect: $("obs-autoconnect").checked,
      clearPassword: $("obs-clear-password").checked,
      ...(password ? { password } : {}),
    };
    try {
      state.settings = await api("/api/multichat/settings/obs", { method: "PUT", body });
      $("obs-password").value = "";
      $("obs-clear-password").checked = false;
      fillSettings();
      setFormState(form, "saved", "Conexión de OBS guardada. Reconectando si cambió la configuración.");
      toast("Conexión de OBS guardada.", "ok");
    } catch (error) {
      setFormState(form, "error", error.message);
      toast(error.message, "error");
    }
  });

  $("twitch-authorize").addEventListener("click", async () => {
    const trigger = $("twitch-authorize");
    try {
      const device = await api("/api/multichat/twitch/auth", { method: "POST" });
      state.authUri = device.verificationUri;
      $("device-code").textContent = device.userCode;
      $("auth-status").textContent = "Esperando autorización…";
      showModalDialog($("auth-dialog"), trigger);
      openExternal(device.verificationUri);
      clearInterval(state.authTimer);
      state.authTimer = setInterval(pollAuth, 3000);
    } catch (error) {
      toast(error.message, "error");
    }
  });

  $("auth-open").addEventListener("click", () => {
    if (state.authUri) openExternal(state.authUri);
  });
  $("auth-dialog").addEventListener("close", () => {
    if (state.authTimer) {
      clearInterval(state.authTimer);
      state.authTimer = null;
    }
    restoreDialogFocus($("auth-dialog"));
  });

  async function pollAuth() {
    try {
      const auth = await api("/api/multichat/twitch/auth");
      if (auth.status === "connected") {
        clearInterval(state.authTimer);
        state.authTimer = null;
        $("auth-dialog").close();
        toast(`Twitch autorizado como ${auth.account?.displayName || "tu cuenta"}.`, "ok");
        await loadStatus();
        await loadSettings();
      } else if (auth.status === "error") {
        clearInterval(state.authTimer);
        state.authTimer = null;
        $("auth-status").textContent = auth.error || "La autorización falló.";
      }
    } catch {
      /* keep polling */
    }
  }

  $("twitch-logout").addEventListener("click", async () => {
    const confirmed = await window.afkConfirm({
      title: "Cerrar sesión de Twitch",
      message:
        "¿Cerrar la sesión de Twitch en esta aplicación? Tendrás que autorizarla de nuevo para volver a usarla.",
      confirmLabel: "Cerrar sesión",
      danger: true,
    });
    if (!confirmed) return;
    try {
      await api("/api/multichat/twitch/auth", { method: "DELETE" });
      toast("Sesión de Twitch cerrada.", "ok");
      await loadStatus();
    } catch (error) {
      toast(error.message, "error");
    }
  });

  function openExternal(url) {
    if (!url) return;
    if (window.afklivedeskDesktop && typeof window.afklivedeskDesktop.openExternal === "function") {
      window.afklivedeskDesktop.openExternal(url);
      return;
    }
    window.open(url, "_blank", "noopener");
  }

  // ---------- Rule builder: catalog, conditions, voices, templates, tests, history ----------
  const PLATFORM_LABELS = {
    all: "Todas las plataformas",
    tiktok: "TikTok",
    twitch: "Twitch",
    kick: "Kick",
    youtube: "YouTube",
  };
  const ACTION_LABELS = {
    sound: "Sonido",
    speak: "Voz (TTS)",
    obsScene: "Cambiar escena OBS",
    obs: "Control de OBS",
    counter: "Contador",
    webhook: "Webhook",
  };
  const STEP_HELP = {
    sound: "Se reproduce un sonido en el reproductor de audio.",
    speak: "Se lee el texto con la voz del sistema o la voz elegida.",
    obsScene: "Se cambia la escena de OBS. La acción se ejecuta en el servidor.",
    obs: "Cambia de escena o muestra/oculta una fuente. Se ejecuta en el servidor contra OBS WebSocket.",
    counter: "Suma, resta, fija o reinicia un contador persistente del servidor. Léelo con {count:clave}.",
    webhook: "Se envía una petición HTTP al servicio indicado.",
  };
  const VARIABLE_HELP =
    "Variables disponibles: {nickname}, {username}, {message}, {comment}, {giftName}, {count}, {coins}, {bits}, {viewers}, {tier}, {months}, {likes}, {followers}, {points}. " +
    "En comandos: {args} (todo tras el comando), {arg1} y {arg2} (argumentos sueltos). En contadores: {count:clave}. " +
    "Las variables sin dato se dejan tal cual. Ejemplo: {nickname} dice: {comment}";
  const TTS_VARIABLES = [
    ["{nickname}", "Nombre visible del usuario"],
    ["{username}", "Usuario sin @ (retrocompatible con {user})"],
    ["{giftName}", "Nombre del regalo"],
    ["{count}", "Cantidad / repetido (o valor del contador de la regla)"],
    ["{coins}", "Coste en monedas"],
    ["{comment}", "Texto del mensaje"],
    ["{args}", "Resto del mensaje tras el comando"],
    ["{arg1}", "Primer argumento del comando"],
    ["{arg2}", "Segundo argumento del comando"],
    ["{count:clave}", "Valor del contador persistente «clave»"],
    ["{likes}", "Likes del evento"],
    ["{months}", "Meses de suscripción"],
    ["{followers}", "Followers del canal (cuando lo envíe la fuente)"],
    ["{points}", "Puntos del espectador (cuando lo envíe la fuente)"],
  ];
  const TTS_EXAMPLE_TEXT = "{nickname} dice: {comment}";

  function renderTtsVarChips() {
    const host = $("rule-tts-chips");
    if (!host || host.childElementCount) return;
    for (const [name, hint] of TTS_VARIABLES) {
      const chip = el("button", "tts-var-chip", name);
      chip.type = "button";
      chip.title = hint;
      chip.dataset.var = name;
      host.appendChild(chip);
    }
  }

  function insertIntoValue(text) {
    const input = $("rule-step-value");
    if (!input) return;
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    input.focus();
    input.setRangeText(text, start, end, "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  function catalogEvents() {
    return state.catalog && Array.isArray(state.catalog.events) ? state.catalog.events : [];
  }

  function currentCatalogEvent() {
    const id = $("rule-type").value;
    return catalogEvents().find((event) => event.id === id);
  }

  function platformListText(platforms) {
    const names = (platforms || []).map((item) => PLATFORM_LABELS[item] || item);
    if (names.length <= 1) return names[0] || "";
    return `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
  }

  function platformAllows(event, platform) {
    if (!event) return false;
    if (platform === "all") return event.compatibility === "shared";
    return Array.isArray(event.supportedPlatforms) && event.supportedPlatforms.includes(platform);
  }

  function compatibilityText(event, platform) {
    if (!event) return "Selecciona un evento para ver su compatibilidad.";
    const supported = platformListText(event.supportedPlatforms);
    if (platform === "all") {
      if (event.compatibility === "shared") {
        return `Evento compartido: la regla se ejecutará en ${supported} usando las mismas condiciones.`;
      }
      if (event.compatibility === "both-specific") {
        return `«${event.label}» existe en ${supported} con semántica distinta. Elige una plataforma concreta para no aplicar una condición con un significado distinto.`;
      }
      return `«${event.label}» solo existe en ${supported}. Elige esa plataforma para usar el evento.`;
    }
    if (!platformAllows(event, platform)) {
      return `Este evento pertenece a ${supported}; no se puede usar con ${PLATFORM_LABELS[platform] || platform}.`;
    }
    if (event.compatibility === "both-specific") {
      return `Evento disponible en ${supported} con semántica distinta. Esta regla se limita a ${PLATFORM_LABELS[platform]}.`;
    }
    if (event.compatibility === "shared") {
      return `Evento compartido: disponible en ${supported}. Esta regla se limita a ${PLATFORM_LABELS[platform]}.`;
    }
    return `Evento exclusivo de ${PLATFORM_LABELS[event.compatibility] || event.compatibility}.`;
  }

  // The rule builder's per-gift selector reuses the same TikTok gift catalog the
  // classic editor uses (GET /api/gifts, cached in memory). On fetch failure the
  // picker still keeps selected ids and the free-text giftName field remains.
  async function loadGifts() {
    if (state.gifts) return state.gifts;
    if (state.giftsLoading) return [];
    state.giftsLoading = true;
    try {
      const body = await api("/api/gifts");
      state.gifts = Array.isArray(body && body.gifts) ? body.gifts : [];
    } catch (error) {
      state.gifts = [];
      toast(`No se pudo cargar el catálogo de regalos: ${error.message}`, "error");
    } finally {
      state.giftsLoading = false;
    }
    return state.gifts;
  }

  /** Normalizes the catalog diamond price: accepts `diamondCount`, `diamonds` or `diamondCost`. */
  function giftDiamondCost(gift) {
    const raw = gift?.diamondCount ?? gift?.diamonds ?? gift?.diamondCost;
    if (raw === undefined || raw === null || raw === "") return null;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? Math.trunc(value) : null;
  }

  function ruleGiftIdList(trigger) {
    const ids = [];
    if (Array.isArray(trigger?.giftIds)) {
      for (const id of trigger.giftIds) {
        const value = String(id ?? "").trim();
        if (value) ids.push(value);
      }
    }
    const legacy = String(trigger?.giftId ?? "").trim();
    if (legacy) ids.push(legacy);
    return [...new Set(ids)];
  }

  function giftLabelForId(id) {
    const value = String(id);
    const gift = (state.gifts || []).find((item) => String(item.giftId) === value);
    return gift ? `${gift.name} (${value})` : `Regalo ${value}`;
  }

  function ruleGiftOverlaps(ids, excludeId, platforms = []) {
    const wanted = new Set(ids);
    if (!wanted.size) return [];
    const overlaps = [];
    for (const rule of state.rules?.rules || []) {
      if (!rule.enabled || rule.id === excludeId) continue;
      const otherPlatforms = rule.platforms || [];
      if (platforms.length && otherPlatforms.length && !platforms.some((p) => otherPlatforms.includes(p)))
        continue;
      const shared = ruleGiftIdList(rule.trigger).filter((id) => wanted.has(id));
      if (!shared.length) continue;
      const tier = Number(rule.trigger?.diamondTier);
      overlaps.push({
        name: rule.name || rule.id,
        giftIds: shared,
        ...(Number.isInteger(tier) && tier >= 0 ? { diamondTier: tier } : {}),
      });
    }
    return overlaps;
  }

  const giftPickerControllers = new WeakMap();

  function normalizeGiftSearch(value) {
    return String(value ?? "")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .trim();
  }

  function setupGiftPicker(wrapper, parameter, trigger) {
    const selected = new Set(ruleGiftIdList(trigger));
    wrapper.dataset.giftPicker = "1";
    const label = el("span", "condition-label", parameter.label);
    const help = el("small", "condition-help", parameter.help);
    const tools = el("div", "gift-picker-tools");
    const search = document.createElement("input");
    search.type = "search";
    search.placeholder = "Buscar regalo…";
    search.setAttribute("aria-label", "Buscar regalo");
    search.className = "gift-picker-search";
    const selectedOnlyLabel = el("label", "gift-picker-toggle");
    const selectedOnly = document.createElement("input");
    selectedOnly.type = "checkbox";
    selectedOnly.className = "gift-picker-selected-only";
    selectedOnlyLabel.append(selectedOnly, el("span", "", "Solo seleccionados"));
    const selectVisible = el("button", "btn btn-small gift-picker-select", "Seleccionar todos");
    selectVisible.type = "button";
    const deselectVisible = el("button", "btn btn-small gift-picker-deselect", "Quitar todos");
    deselectVisible.type = "button";
    const clear = el("button", "btn btn-small gift-picker-clear", "Limpiar");
    clear.type = "button";
    // Diamond tier filter: quick pills for common prices plus a min/max range for custom values.
    const tierRow = el("div", "gift-picker-tiers");
    const tierPills = el("div", "gift-picker-tier-pills");
    tierPills.setAttribute("role", "group");
    tierPills.setAttribute("aria-label", "Filtrar regalos por diamantes");
    const tierPresets = [
      { value: "all", label: "Todos" },
      { value: "1", label: "1 diamante" },
      { value: "5", label: "5 diamantes" },
      { value: "10", label: "10 diamantes" },
      { value: "50", label: "50 diamantes" },
      { value: "100", label: "100 diamantes" },
    ];
    const tierMin = document.createElement("input");
    tierMin.type = "number";
    tierMin.min = "0";
    tierMin.step = "1";
    tierMin.placeholder = "mín. diamantes";
    tierMin.className = "gift-picker-tier-input";
    tierMin.setAttribute("aria-label", "Diamantes mínimos");
    const tierMax = document.createElement("input");
    tierMax.type = "number";
    tierMax.min = "0";
    tierMax.step = "1";
    tierMax.placeholder = "máx. diamantes";
    tierMax.className = "gift-picker-tier-input";
    tierMax.setAttribute("aria-label", "Diamantes máximos");
    const applyTierRange = el("button", "btn btn-small gift-picker-tier-apply", "Filtrar");
    applyTierRange.type = "button";
    applyTierRange.title = "Aplicar un rango de diamantes (un solo valor = tier exacto)";
    const selectTier = el("button", "btn btn-small gift-picker-tier-select", "Seleccionar tier");
    selectTier.type = "button";
    selectTier.title = "Seleccionar todos los regalos del filtro de diamantes activo";
    const clearTier = el("button", "btn btn-small gift-picker-tier-clear", "Quitar tier");
    clearTier.type = "button";
    clearTier.title = "Quitar los regalos del filtro de diamantes activo";
    const tierRangeError = el("small", "condition-help gift-picker-tier-error");
    tierRangeError.hidden = true;
    const tierButtons = tierPresets.map((preset) => {
      const button = el("button", "btn btn-small gift-picker-tier-btn", preset.label);
      button.type = "button";
      button.dataset.tier = preset.value;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        tierMin.value = preset.value === "all" ? "" : preset.value;
        tierMax.value = "";
        tierRangeError.hidden = true;
        setTier(preset.value === "all" ? { mode: "all" } : { mode: "exact", exact: Number(preset.value) });
      });
      tierPills.appendChild(button);
      return button;
    });
    tierRow.append(tierPills, tierMin, tierMax, applyTierRange, selectTier, clearTier, tierRangeError);
    const grid = el("div", "gift-picker-grid");
    grid.setAttribute("role", "group");
    grid.setAttribute("aria-label", parameter.label);
    const status = el("span", "condition-help gift-picker-status");
    status.setAttribute("aria-live", "polite");
    const activeFilters = el("div", "chat-active-filters gift-picker-active-filters");
    activeFilters.hidden = true;
    const notice = el("p", "form-note rule-gift-overlap");
    notice.hidden = true;
    tools.append(search, selectedOnlyLabel, selectVisible, deselectVisible, clear, tierRow);
    wrapper.append(label, help, tools, activeFilters, grid, status, notice);
    giftPickerControllers.set(wrapper, {
      selectedIds: () => [...selected],
      selectedTier: () => selectedTier(),
    });

    let catalog = null;
    const originalTier = Number(trigger?.diamondTier);
    let tierFilter =
      Number.isInteger(originalTier) && originalTier >= 0
        ? { mode: "exact", exact: originalTier }
        : { mode: "all" };
    if (tierFilter.mode === "exact") tierMin.value = String(tierFilter.exact);

    const allItems = () => {
      const list = [];
      const seen = new Set();
      for (const gift of catalog || []) {
        const id = String(gift.giftId);
        const diamonds = giftDiamondCost(gift);
        seen.add(id);
        list.push({
          id,
          name: gift.name || `Regalo ${id}`,
          diamonds,
          price: diamonds === null ? "" : `${diamonds} diamantes`,
        });
      }
      for (const id of selected) {
        if (!seen.has(id))
          list.push({ id, name: `Regalo ${id} (fuera del catálogo)`, diamonds: null, price: "" });
      }
      return list;
    };

    const searchMatches = () => {
      const query = normalizeGiftSearch(search.value);
      const items = allItems();
      if (!query) return items;
      return items.filter(
        (item) => item.id.toLowerCase().includes(query) || normalizeGiftSearch(item.name).includes(query),
      );
    };

    const tierMatches = (item) => {
      if (tierFilter.mode === "exact") return item.diamonds === tierFilter.exact;
      if (tierFilter.mode === "range")
        return item.diamonds !== null && item.diamonds >= tierFilter.min && item.diamonds <= tierFilter.max;
      return true;
    };

    const tierLabel = () => {
      if (tierFilter.mode === "exact") return `${tierFilter.exact} diamantes`;
      if (tierFilter.mode === "range") return `${tierFilter.min}–${tierFilter.max} diamantes`;
      return "";
    };

    const tierMatchesAll = () => allItems().filter(tierMatches);

    const selectedTier = () => {
      if (!selected.size) return undefined;
      const items = allItems();
      const firstSelected = items.find((entry) => entry.id === [...selected][0]);
      const candidate =
        tierFilter.mode === "exact"
          ? tierFilter.exact
          : tierFilter.mode === "range" && firstSelected
            ? firstSelected.diamonds
            : originalTier;
      if (!Number.isInteger(candidate) || candidate < 0) return undefined;
      if (!items.length) return candidate;
      const matches = [...selected].every((id) => {
        const item = items.find((entry) => entry.id === id);
        return item !== undefined && item.diamonds === candidate;
      });
      return matches ? candidate : undefined;
    };

    const renderActiveFilters = () => {
      activeFilters.replaceChildren();
      const active = [];
      const addChip = (labelText, clearFilter) => {
        const chip = el("button", "filter-chip");
        chip.type = "button";
        chip.setAttribute("aria-label", `Quitar filtro: ${labelText}`);
        chip.append(el("span", "", labelText), el("span", "filter-chip-x", spriteIcon("mod-close", 11)));
        chip.addEventListener("click", () => {
          clearFilter();
          draw();
          updateSummary();
        });
        active.push(chip);
      };
      if (search.value.trim()) {
        addChip(`Búsqueda: ${search.value.trim()}`, () => {
          search.value = "";
        });
      }
      if (tierFilter.mode !== "all") {
        addChip(`Tier: ${tierLabel()}`, () => {
          tierMin.value = "";
          tierMax.value = "";
          tierFilter = { mode: "all" };
        });
      }
      if (selectedOnly.checked) {
        addChip("Solo seleccionados", () => {
          selectedOnly.checked = false;
        });
      }
      activeFilters.hidden = active.length === 0;
      activeFilters.append(...active);
      if (active.length > 1) {
        const clearAll = el("button", "filter-clear", "Limpiar filtros");
        clearAll.type = "button";
        clearAll.addEventListener("click", () => {
          search.value = "";
          selectedOnly.checked = false;
          tierMin.value = "";
          tierMax.value = "";
          setTier({ mode: "all" });
        });
        activeFilters.appendChild(clearAll);
      }
    };

    const visibleItems = () => {
      const items = searchMatches().filter(tierMatches);
      return selectedOnly.checked ? items.filter((item) => selected.has(item.id)) : items;
    };

    const setTier = (next) => {
      tierFilter = next;
      const active = next.mode === "all" ? "all" : next.mode === "exact" ? String(next.exact) : "";
      for (const button of tierButtons) {
        const on = button.dataset.tier === active;
        button.classList.toggle("is-active", on);
        button.setAttribute("aria-pressed", on ? "true" : "false");
      }
      draw();
      updateSummary();
    };

    const updateSummary = () => {
      const ids = [...selected];
      const tier = tierLabel();
      status.textContent = ids.length
        ? `${ids.length} regalo(s)${tier ? ` · tier ${tier}` : ""}: ${ids.map(giftLabelForId).join(", ")}`
        : tier
          ? `Sin regalos seleccionados · filtro tier ${tier}.`
          : "Cualquier regalo (sin filtro por ID).";
      const formPlatform = $("rule-platform").value;
      const conflicts = ruleGiftOverlaps(
        ids,
        state.editingRule,
        formPlatform === "all" ? [] : [formPlatform],
      );
      if (!conflicts.length) {
        notice.hidden = true;
        notice.textContent = "";
        return;
      }
      notice.hidden = false;
      const conflictText = `Posible solapamiento: ${conflicts
        .map(
          (item) =>
            `«${item.name}»${item.diamondTier !== undefined ? ` (tier ${item.diamondTier} diamantes)` : ""} comparte ${item.giftIds.map(giftLabelForId).join(", ")}`,
        )
        .join(
          "; ",
        )}. Se aplicará primero la coincidencia exacta y luego la prioridad; el audio duplicado se omite.`;
      notice.replaceChildren(spriteIcon("mod-alert-triangle", 14), document.createTextNode(conflictText));
    };

    const syncTierActions = () => {
      const matching = tierFilter.mode === "all" ? [] : tierMatchesAll();
      const remaining = matching.filter((item) => !selected.has(item.id));
      const selectedMatching = matching.filter((item) => selected.has(item.id));
      selectTier.textContent =
        tierFilter.mode === "all" ? "Seleccionar tier" : `Seleccionar tier (${matching.length})`;
      clearTier.textContent =
        tierFilter.mode === "all" ? "Quitar tier" : `Quitar tier (${selectedMatching.length})`;
      selectTier.disabled = !catalog || tierFilter.mode === "all" || remaining.length === 0;
      clearTier.disabled = tierFilter.mode === "all" || selectedMatching.length === 0;
    };

    const syncActions = () => {
      const hasQuery = search.value.trim().length > 0;
      const matches = catalog ? searchMatches().filter(tierMatches) : [];
      const remaining = matches.filter((item) => !selected.has(item.id));
      const selectedMatches = matches.filter((item) => selected.has(item.id));
      selectVisible.textContent = hasQuery ? "Seleccionar visibles" : "Seleccionar todos";
      deselectVisible.textContent = hasQuery ? "Quitar visibles" : "Quitar todos";
      selectVisible.disabled = !catalog || remaining.length === 0;
      deselectVisible.disabled = selectedMatches.length === 0;
      clear.disabled = selected.size === 0;
      syncTierActions();
    };

    const draw = () => {
      renderActiveFilters();
      syncActions();
      if (!catalog) {
        grid.replaceChildren(el("p", "condition-help", "Cargando catálogo de regalos…"));
        return;
      }
      const all = allItems();
      const items = visibleItems();
      if (!items.length) {
        const tier = tierLabel();
        let message = "Ningún regalo coincide con la búsqueda.";
        if (!all.length) {
          message =
            "No se pudo cargar el catálogo; puedes filtrar por nombre o escribir el ID en el campo de nombre.";
        } else if (selectedOnly.checked && !search.value.trim() && tierFilter.mode === "all") {
          message = "No hay regalos seleccionados.";
        } else if (selectedOnly.checked) {
          message = "Ningún regalo seleccionado coincide con la búsqueda.";
        } else if (tierFilter.mode !== "all") {
          message = `Ningún regalo coincide con el filtro de diamantes${tier ? ` (${tier})` : ""}.`;
        }
        grid.replaceChildren(el("p", "condition-help", message));
        return;
      }
      grid.replaceChildren(
        ...items.map((item) => {
          const chip = el("div", "gift-picker-chip");
          chip.dataset.giftId = item.id;
          const option = document.createElement("label");
          option.className = "gift-picker-item";
          const checkbox = document.createElement("input");
          checkbox.type = "checkbox";
          checkbox.dataset.giftId = item.id;
          checkbox.checked = selected.has(item.id);
          checkbox.addEventListener("change", () => {
            if (checkbox.checked) selected.add(item.id);
            else selected.delete(item.id);
            updateSummary();
            if (selectedOnly.checked) draw();
            else syncActions();
          });
          const name = el("span", "gift-picker-name", item.name);
          if (item.price) name.appendChild(el("small", "condition-help", ` · ${item.price}`));
          option.append(checkbox, name);
          const only = el("button", "btn btn-small gift-picker-only-btn", "Solo");
          only.type = "button";
          only.title = "Seleccionar solo este regalo";
          only.setAttribute("aria-label", `Seleccionar solo ${item.name}`);
          only.addEventListener("click", () => {
            selected.clear();
            selected.add(item.id);
            draw();
            updateSummary();
          });
          chip.append(option, only);
          return chip;
        }),
      );
    };

    search.addEventListener("input", draw);
    selectedOnly.addEventListener("change", draw);
    applyTierRange.addEventListener("click", () => {
      const minRaw = tierMin.value.trim();
      const maxRaw = tierMax.value.trim();
      if (!minRaw && !maxRaw) {
        tierRangeError.hidden = true;
        setTier({ mode: "all" });
        return;
      }
      const min = minRaw === "" ? 0 : Number(minRaw);
      const max = maxRaw === "" ? undefined : Number(maxRaw);
      const valid =
        Number.isInteger(min) && min >= 0 && (max === undefined || (Number.isInteger(max) && max >= min));
      if (!valid) {
        tierRangeError.hidden = false;
        tierRangeError.textContent = "Rango de diamantes inválido: usa enteros iguales o mayores que 0.";
        return;
      }
      tierRangeError.hidden = true;
      if (max === undefined || max === min) setTier({ mode: "exact", exact: min });
      else setTier({ mode: "range", min, max });
    });
    selectVisible.addEventListener("click", () => {
      if (!catalog) return;
      for (const item of searchMatches().filter(tierMatches)) selected.add(item.id);
      draw();
      updateSummary();
    });
    deselectVisible.addEventListener("click", () => {
      if (!catalog) return;
      for (const item of searchMatches().filter(tierMatches)) selected.delete(item.id);
      draw();
      updateSummary();
    });
    clear.addEventListener("click", () => {
      selected.clear();
      draw();
      updateSummary();
    });
    selectTier.addEventListener("click", () => {
      if (!catalog || tierFilter.mode === "all") return;
      for (const item of tierMatchesAll()) selected.add(item.id);
      draw();
      updateSummary();
    });
    clearTier.addEventListener("click", () => {
      if (tierFilter.mode === "all") return;
      for (const item of tierMatchesAll()) selected.delete(item.id);
      draw();
      updateSummary();
    });

    setTier(tierFilter);
    void loadGifts().then((gifts) => {
      if (!wrapper.isConnected) return;
      catalog = Array.isArray(gifts) ? gifts : [];
      draw();
      updateSummary();
    });
  }

  async function loadEventCatalog() {
    try {
      state.catalog = await api("/api/multichat/event-catalog");
    } catch (error) {
      state.catalog = { version: 1, events: [] };
      toast(`No se pudo cargar el catálogo de eventos: ${error.message}`, "error");
    }
    renderRuleTypeOptions();
    // The catalog may load after a submit failed with "selecciona un tipo";
    // the select is now populated with a valid option, so drop the stale error.
    clearFieldError($("rule-type"));
    renderRuleConditions({});
    renderRuleActions();
    renderRuleCompatibility();
    syncRuleTemplates();
  }

  function renderRuleTypeOptions(selected) {
    const select = $("rule-type");
    if (!select) return;
    const platform = $("rule-platform").value || "all";
    const events = catalogEvents().filter((event) => platformAllows(event, platform));
    select.replaceChildren();
    if (!events.length) {
      const option = new Option(
        state.catalog ? "No hay eventos para esta plataforma" : "Cargando catálogo…",
        "",
      );
      option.disabled = true;
      option.selected = true;
      select.appendChild(option);
      return;
    }
    for (const event of events) {
      const suffix = event.compatibility === "both-specific" ? " · específico por plataforma" : "";
      select.appendChild(new Option(`${event.label}${suffix}`, event.id));
    }
    const wanted = selected && events.some((event) => event.id === selected) ? selected : events[0].id;
    select.value = wanted;
  }

  function renderRuleConditions(trigger = {}) {
    const container = $("rule-conditions");
    if (!container) return;
    const event = currentCatalogEvent();
    container.replaceChildren();
    container.dataset.eventId = event ? event.id : "";
    // Re-rendering drops the inputs (and their inline errors) without going
    // through clearFieldError(), so refresh the surrounding error UI here.
    syncRuleAdvancedErrorState();
    refreshRuleErrorSummary();
    if (!event) {
      container.appendChild(el("p", "form-note", "Selecciona un evento para configurar sus condiciones."));
      $("rule-event-help").textContent = "El catálogo define qué condiciones admite cada evento.";
      return;
    }
    const parameters = event.parameters || [];
    if (!parameters.length) {
      container.appendChild(
        el(
          "p",
          "form-note",
          "Este evento no admite condiciones adicionales. Se ejecutará cada vez que ocurra.",
        ),
      );
    }
    for (const id of parameters) {
      const base = state.catalog && state.catalog.parameters ? state.catalog.parameters[id] : null;
      if (!base) continue;
      const amount =
        state.catalog && state.catalog.amountLabels ? state.catalog.amountLabels[event.id] : null;
      const parameter =
        amount && (id === "minAmount" || id === "maxAmount")
          ? {
              ...base,
              label: id === "minAmount" ? amount.min : amount.max,
              unit: amount.unit,
              help: amount.help,
            }
          : amount && (id === "minCount" || id === "maxCount") && amount.countMin
            ? {
                ...base,
                label: id === "minCount" ? amount.countMin : amount.countMax,
                unit: amount.countUnit,
                help: amount.countHelp,
              }
            : base;
      const label = document.createElement("label");
      label.className = parameter.type === "checkbox" ? "check rule-condition" : "rule-condition";
      const text = el("span", "condition-label", parameter.label);
      if (parameter.unit) text.appendChild(el("small", "condition-unit", ` (${parameter.unit})`));
      if (parameter.type === "gift") {
        const picker = el("div", "rule-condition rule-gift-picker");
        setupGiftPicker(picker, parameter, trigger);
        container.appendChild(picker);
        continue;
      }
      const input = document.createElement("input");
      input.dataset.param = id;
      input.id = `rule-param-${id}`;
      input.type =
        parameter.type === "checkbox" ? "checkbox" : parameter.type === "number" ? "number" : "text";
      if (parameter.type === "number") {
        if (parameter.min !== undefined) input.min = String(parameter.min);
        if (parameter.max !== undefined) input.max = String(parameter.max);
        input.step = String(parameter.step ?? 1);
      }
      if (parameter.maxLength) input.maxLength = parameter.maxLength;
      if (parameter.placeholder) input.placeholder = parameter.placeholder;
      const value = trigger[id];
      if (parameter.type === "checkbox") {
        input.checked = value === true;
        label.append(input, text);
      } else {
        input.value = value === undefined || value === null ? "" : String(value);
        label.append(text, input);
      }
      const help = el("small", "condition-help", parameter.help);
      label.appendChild(help);
      container.appendChild(label);
    }
    const limits = (event.limitations || []).filter(Boolean);
    $("rule-event-help").textContent = [event.description, ...limits].filter(Boolean).join(" ");
  }

  // Inline field errors for the rule form. The error node lives next to its field
  // and is created lazily, so dynamic catalog conditions get one too. Every node
  // gets an id unique in the document and its field references it through
  // aria-describedby, which keeps the message programmatically associated.
  function ruleErrorId(fieldId) {
    let id = `${fieldId}-error`;
    let suffix = 2;
    while (document.getElementById(id)) id = `${fieldId}-error-${suffix++}`;
    return id;
  }

  function ruleErrorNode(field, create = true) {
    if (!field || !field.id) return null;
    const scope = field.form || document;
    const existing = [...scope.querySelectorAll(".field-error")].find(
      (node) => node.dataset.for === field.id,
    );
    if (existing || !create) return existing || null;
    const node = el("span", "field-error");
    node.dataset.for = field.id;
    node.id = ruleErrorId(field.id);
    node.hidden = true;
    node.setAttribute("aria-live", "polite");
    field.insertAdjacentElement("afterend", node);
    return node;
  }

  function addDescribedBy(field, id) {
    const described = new Set((field.getAttribute("aria-describedby") || "").split(/\s+/).filter(Boolean));
    described.add(id);
    field.setAttribute("aria-describedby", [...described].join(" "));
  }

  function removeDescribedBy(field, id) {
    const described = (field.getAttribute("aria-describedby") || "")
      .split(/\s+/)
      .filter((item) => item && item !== id);
    if (described.length) field.setAttribute("aria-describedby", described.join(" "));
    else field.removeAttribute("aria-describedby");
  }

  function syncRuleAdvancedErrorState() {
    const advanced = $("rule-advanced");
    if (!advanced) return;
    advanced.classList.toggle("has-error", Boolean(advanced.querySelector(".field-error:not([hidden])")));
  }

  function setFieldError(field, message) {
    if (!field) return;
    const node = ruleErrorNode(field);
    if (!node) return;
    node.textContent = message;
    node.hidden = false;
    field.setAttribute("aria-invalid", "true");
    addDescribedBy(field, node.id);
    syncRuleAdvancedErrorState();
  }

  function clearFieldError(field) {
    if (!field) return;
    field.removeAttribute("aria-invalid");
    const node = ruleErrorNode(field, false);
    if (!node) return;
    node.hidden = true;
    node.textContent = "";
    removeDescribedBy(field, node.id);
    syncRuleAdvancedErrorState();
  }

  function clearRuleConditionErrors() {
    const container = $("rule-conditions");
    if (!container) return;
    for (const input of container.querySelectorAll("[data-param]")) clearFieldError(input);
  }

  function clearRuleFieldErrors() {
    const form = $("rule-form");
    if (!form) return;
    // Clear by node, not by aria-invalid, so no field keeps a dangling
    // aria-describedby pointing at an error that is no longer shown.
    for (const node of [...form.querySelectorAll(".field-error")]) {
      const field = node.dataset.for ? document.getElementById(node.dataset.for) : null;
      if (field && form.contains(field)) {
        field.removeAttribute("aria-invalid");
        removeDescribedBy(field, node.id);
      }
      node.hidden = true;
      node.textContent = "";
    }
    syncRuleAdvancedErrorState();
    refreshRuleErrorSummary();
  }

  function readRuleConditions({ mark = false } = {}) {
    const values = {};
    const errors = [];
    const invalidFields = [];
    const container = $("rule-conditions");
    const markInvalid = (input, message) => {
      errors.push(message);
      invalidFields.push(input);
      if (mark) setFieldError(input, message);
    };
    for (const input of container.querySelectorAll("[data-param]")) {
      const id = input.dataset.param;
      if (!id) continue;
      if (input.type === "checkbox") {
        if (input.checked) values[id] = true;
        continue;
      }
      const raw = input.value.trim();
      if (!raw) continue;
      if (input.type === "number") {
        const label = input.closest("label")?.querySelector(".condition-label")?.textContent || id;
        const number = Number(raw);
        if (!Number.isFinite(number) || number < 0) {
          markInvalid(input, `«${label}» debe ser un número igual o mayor que 0.`);
          continue;
        }
        if (input.min !== "" && number < Number(input.min)) {
          markInvalid(input, `«${label}» no puede ser menor que ${input.min}.`);
        }
        if (input.max !== "" && number > Number(input.max)) {
          markInvalid(input, `«${label}» no puede ser mayor que ${input.max}.`);
        }
        values[id] = number;
      } else {
        values[id] = raw;
      }
    }
    const giftPicker = container.querySelector("[data-gift-picker]");
    if (giftPicker) {
      const controller = giftPickerControllers.get(giftPicker);
      const ids = [
        ...new Set(
          (controller
            ? controller.selectedIds()
            : [...giftPicker.querySelectorAll("input[data-gift-id]")]
                .filter((input) => input.checked)
                .map((input) => input.dataset.giftId)
          )
            .map((id) => String(id ?? "").trim())
            .filter(Boolean),
        ),
      ];
      if (ids.length) values.giftIds = ids;
      const tier = controller?.selectedTier?.();
      if (Number.isInteger(tier) && tier >= 0) values.diamondTier = tier;
    }
    for (const [min, max, label] of [
      ["minLength", "maxLength", "longitud"],
      ["minWords", "maxWords", "palabras"],
      ["minAmount", "maxAmount", "cantidad"],
      ["minCount", "maxCount", "unidades"],
    ]) {
      if (values[min] !== undefined && values[max] !== undefined && values[min] > values[max]) {
        const message = `El mínimo de ${label} no puede ser mayor que el máximo.`;
        errors.push(message);
        for (const input of [
          container.querySelector(`input[data-param="${min}"]`),
          container.querySelector(`input[data-param="${max}"]`),
        ]) {
          if (!input) continue;
          invalidFields.push(input);
          if (mark) setFieldError(input, message);
        }
      }
    }
    return { values, errors, invalidFields };
  }

  function renderRuleActions(selected) {
    const select = $("rule-step-kind");
    if (!select) return;
    const event = currentCatalogEvent();
    const actions = event ? event.actions : ["sound", "speak", "obsScene", "obs", "counter", "webhook"];
    select.replaceChildren(...actions.map((kind) => new Option(ACTION_LABELS[kind] || kind, kind)));
    select.value = selected && actions.includes(selected) ? selected : actions[0];
    syncRuleActionFields();
  }

  const ROLE_LABELS = {
    everyone: "Todos",
    follower: "Seguidores",
    subscriber: "Suscriptores",
    moderator: "Moderadores",
    broadcaster: "Broadcaster",
  };

  function readRuleRoles() {
    const box = $("rule-roles");
    if (!box) return undefined;
    const checked = [...box.querySelectorAll("input[data-role]")]
      .filter((input) => input.checked)
      .map((input) => input.dataset.role);
    // Vacío o «Todos» = sin filtro (todos pueden activarla).
    if (!checked.length || checked.includes("everyone")) return undefined;
    return checked;
  }

  function setRuleRoles(roles) {
    const box = $("rule-roles");
    if (!box) return;
    const set = new Set(roles && roles.length ? roles : ["everyone"]);
    for (const input of box.querySelectorAll("input[data-role]")) input.checked = set.has(input.dataset.role);
  }

  function syncObsSceneList() {
    const list = $("rule-obs-scene-list");
    if (!list) return;
    const scenes = state.status?.obs?.scenes || [];
    list.replaceChildren(...scenes.map((scene) => el("option", "", scene)));
  }

  function syncObsStepFields() {
    const action = $("rule-obs-action")?.value || "set_scene";
    const source = action !== "set_scene";
    const sourceLabel = $("rule-obs-source-label");
    const visibleLabel = $("rule-obs-visible-label");
    if (sourceLabel) sourceLabel.hidden = !source;
    if (visibleLabel) visibleLabel.hidden = action !== "set_source_visible";
    const sceneLabel = $("rule-obs-scene-label");
    if (sceneLabel && sceneLabel.querySelector("small") === null && source) {
      // Guía breve: la escena es opcional para acciones de fuente.
      sceneLabel.appendChild(el("small", "condition-help", "Vacío = escena actual de OBS"));
    } else if (sceneLabel && !source) {
      sceneLabel.querySelector("small.condition-help")?.remove();
    }
  }

  function syncCounterStepFields() {
    const op = $("rule-counter-op")?.value || "increment";
    const valueLabel = $("rule-counter-value-label");
    if (valueLabel) valueLabel.hidden = op === "reset";
    const valueInput = $("rule-counter-value");
    if (valueInput) valueInput.placeholder = op === "set" ? "valor" : "1";
  }

  const soundLibraryNames = new Map();

  function refreshSoundPick() {
    const status = $("rule-sound-pick-status");
    if (!status) return;
    const url = ($("rule-step-value")?.value || "").trim();
    if (!url) {
      status.textContent = "Ningún sonido elegido.";
      return;
    }
    status.textContent = soundLibraryNames.get(url)
      ? `Elegido: ${soundLibraryNames.get(url)}`
      : `Elegido: ${url}`;
  }

  function syncRuleActionFields() {
    const kind = $("rule-step-kind").value;
    const usesValue = kind !== "counter" && kind !== "obs";
    const soundAction = kind === "sound";
    $("rule-speak-options").hidden = kind !== "speak";
    const ttsVars = $("rule-tts-vars");
    if (ttsVars) ttsVars.hidden = kind !== "speak";
    const valueLabel = $("rule-step-value-label");
    const valueInput = $("rule-step-value");
    if (valueLabel) valueLabel.hidden = !usesValue || soundAction;
    if (valueInput) {
      valueInput.required = usesValue && !soundAction;
      valueInput.hidden = soundAction;
    }
    const soundPick = $("rule-sound-pick");
    if (soundPick) soundPick.hidden = !soundAction;
    const audioBlock = $("rule-block-audio");
    if (audioBlock) audioBlock.classList.toggle("is-skipped", soundAction);
    if (soundAction) {
      refreshSoundPick();
      clearFieldError($("rule-intro-url"));
    }
    const counterBox = $("rule-counter-options");
    if (counterBox) counterBox.hidden = kind !== "counter";
    const obsBox = $("rule-obs-options");
    if (obsBox) obsBox.hidden = kind !== "obs";
    if (kind === "counter") syncCounterStepFields();
    if (kind === "obs") {
      syncObsStepFields();
      syncObsSceneList();
    }
    $("rule-step-help").textContent = STEP_HELP[kind] || "";
    $("rule-step-value").placeholder =
      kind === "speak"
        ? "Texto con variables, por ejemplo: {nickname} dice {message}"
        : kind === "obsScene"
          ? "Nombre exacto de la escena"
          : "URL http(s) o archivo /media/…";
    $("rule-value-help").hidden = soundAction;
    $("rule-value-help").textContent =
      kind === "speak"
        ? VARIABLE_HELP
        : kind === "counter" || kind === "obs"
          ? "Estos pasos se ejecutan en el servidor; no hacen falta URL ni texto aquí."
          : "El valor debe ser válido para la acción seleccionada.";
  }

  function syncRuleFields(trigger) {
    const platform = $("rule-platform").value || "all";
    const selected = $("rule-type").value;
    renderRuleTypeOptions(selected);
    const event = currentCatalogEvent();
    if (!event || !platformAllows(event, platform)) {
      renderRuleConditions({});
    } else if (trigger) {
      renderRuleConditions(trigger);
    } else if ($("rule-conditions").dataset.eventId !== event.id) {
      renderRuleConditions({});
    }
    renderRuleCompatibility();
    renderRuleActions($("rule-step-kind").value);
  }

  function renderRuleCompatibility() {
    const note = $("rule-compat");
    if (!note) return;
    const platform = $("rule-platform").value || "all";
    const event = currentCatalogEvent();
    note.textContent = compatibilityText(event, platform);
    note.dataset.compat = event ? event.compatibility : "";
  }

  async function populateVoices(reloadPiper = true) {
    const select = $("rule-voice");
    if (!select) return;
    const current = select.value;
    const voices = typeof speechSynthesis !== "undefined" ? speechSynthesis.getVoices() : [];
    state.voices = [...voices];
    if (reloadPiper) {
      try {
        const status = await api("/api/tts/voices");
        state.piperVoices = Array.isArray(status?.voices) ? status.voices : [];
        state.piperAvailable = Boolean(status?.available);
        state.piperError = typeof status?.error === "string" ? status.error : "";
      } catch (error) {
        state.piperVoices = [];
        state.piperAvailable = false;
        state.piperError = error.message;
      }
    }

    const systemGroup = document.createElement("optgroup");
    systemGroup.label = "Voces del sistema";
    for (const voice of [...voices].sort((a, b) =>
      `${a.lang}${a.name}`.localeCompare(`${b.lang}${b.name}`),
    )) {
      systemGroup.append(
        new Option(
          `${voice.name} — ${voice.lang} (${voice.localService ? "local" : "en línea"})`,
          voice.name,
        ),
      );
    }
    if (!voices.length) {
      const empty = new Option("No hay voces del sistema", "");
      empty.disabled = true;
      systemGroup.append(empty);
    }

    const piperGroup = document.createElement("optgroup");
    piperGroup.label = "Voces locales (Piper)";
    for (const voice of [...state.piperVoices].sort((a, b) =>
      `${a.language}${a.name}`.localeCompare(`${b.language}${b.name}`),
    )) {
      piperGroup.append(
        new Option(`${voice.name} — ${voice.language} (local, ${voice.quality})`, `piper:${voice.id}`),
      );
    }
    if (!state.piperVoices.length) {
      const empty = new Option("No hay voces Piper instaladas", "");
      empty.disabled = true;
      piperGroup.append(empty);
    }

    select.replaceChildren(new Option("Voz del sistema", ""), systemGroup, piperGroup);
    if ([...select.options].some((option) => option.value === current)) select.value = current;
    else select.value = "";
    const status = $("rule-voice-status");
    if (status) {
      const parts = [`${voices.length} voces del sistema`, `${state.piperVoices.length} voces Piper`];
      if (!state.piperAvailable && state.piperError) parts.push(state.piperError);
      status.textContent = `${parts.join(" · ")}.`;
    }
  }

  function findVoice(name) {
    return state.voices.find((voice) => voice.name === name);
  }

  const SAMPLE_VARIABLES = {
    nickname: "Espectador",
    username: "espectador",
    message: "Hola desde el chat",
    comment: "Hola desde el chat",
    giftName: "Rosa",
    count: "3",
    coins: "30",
    bits: "100",
    viewers: "25",
    tier: "1000",
    months: "4",
    likes: "12",
    followers: "10",
    points: "500",
  };

  // Same rule as `sanitizeTtsNickname` in @afklivedesk/contracts: letters with Spanish
  // accents, digits, emoji and single spaces; runs of 5+ digits cap to their first three,
  // and 3+ repeated letters collapse to two (`holaaaaaaa` → `holaa`). Keep both copies in sync.
  const TTS_EMOJI = String.raw`(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?(?:\u200D\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)`;
  const TTS_SPEAKABLE = new RegExp(`(?:${TTS_EMOJI})|[A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9\\s]`, "gu");
  const TTS_LETTER_SPAM = /([A-Za-zÁÉÍÓÚÜÑáéíóúüñ])\1{2,}/giu;
  function sanitizeTtsNickname(nickname, fallbackUsername = "") {
    const clean = (text) =>
      (
        String(text ?? "")
          .match(TTS_SPEAKABLE)
          ?.join("") ?? ""
      )
        .replace(/\s+/g, " ")
        .replace(/\d{5,}/g, (run) => run.slice(0, 3))
        .replace(TTS_LETTER_SPAM, "$1$1")
        .trim();
    const spoken = (text) =>
      clean(text)
        .split(" ")
        .filter((token) => token && !isRestrictedSpeechToken(token))
        .join(" ");
    return spoken(nickname) || spoken(fallbackUsername) || "Alguien";
  }

  const RESTRICTED_SPEECH = new Set(
    [
      "puta",
      "puto",
      "mierda",
      "pendejo",
      "pendeja",
      "cabron",
      "verga",
      "pito",
      "cono",
      "joder",
      "chinga",
      "mamada",
      "culo",
      "pinche",
      "maricon",
      "fuck",
      "shit",
      "bitch",
    ].map((word) => word.replace(/(.)\1+/g, "$1")),
  );

  function isRestrictedSpeechToken(token) {
    const folded = String(token ?? "")
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase()
      .replace(
        /[013457@$]/g,
        (char) => ({ 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "t", "@": "a", $: "s" })[char] ?? char,
      )
      .replace(/[^a-zñ]/g, "")
      .replace(/(.)\1+/g, "$1");
    return folded.length > 0 && RESTRICTED_SPEECH.has(folded);
  }

  function sampleTemplate(text) {
    return text.replace(/\{([a-z]+)\}/gi, (whole, name) => {
      const key = name.toLowerCase();
      if (key === "nickname") {
        return sanitizeTtsNickname(SAMPLE_VARIABLES.nickname, SAMPLE_VARIABLES.username);
      }
      return SAMPLE_VARIABLES[key] ?? whole;
    });
  }

  // In the desktop app previews also go through the Rust WASAPI player. Otherwise they
  // would be the last sounds coming out of msedgewebview2.exe.
  // Asks the app's native WASAPI player to preview a URL. Resolves true only after the
  // worker queued it. On failure it shows the exact error and resolves false so callers
  // fall back to the web player: preview never fails silently.
  function previewNatively(url, volume, status) {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri?.invoke) return Promise.resolve(false);
    return window.__afklivedeskTauri
      .invoke("audio_play", { url, volume: Math.min(1, Math.max(0, Number(volume) || 0)) })
      .then(
        () => true,
        (error) => {
          if (status) {
            status.textContent = `El audio nativo falló: ${String(error?.message ?? error)}. Usando el reproductor web.`;
          }
          return false;
        },
      );
  }

  let voicePreviewAudio;
  async function previewRuleVoice() {
    const status = $("rule-preview-status");
    if (voicePreviewAudio) {
      voicePreviewAudio.pause();
      voicePreviewAudio = undefined;
    }
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    const draft = sampleTemplate($("rule-step-value").value.trim() || "Hola, esta es una prueba de voz.");
    let text = "";
    try {
      const verdict = await api("/api/moderation/check", { method: "POST", body: { text: draft.slice(0, 2000), contentType: "tts" } });
      if (!verdict.allowed) {
        status.textContent = `La moderación bloqueó esta vista previa. ${verdict.reason}`;
        return;
      }
      text = verdict.tts;
    } catch {
      status.textContent = "No se pudo revisar el texto, así que no se leyó.";
      return;
    }
    if (!text) {
      status.textContent = "No hay nada que leer en este texto.";
      return;
    }
    const rate = Number($("rule-rate").value);
    const pitch = Number($("rule-pitch").value);
    const volume = Number($("rule-volume").value);
    const boundedRate = Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
    const boundedVolume = Number.isFinite(volume) ? Math.min(1, Math.max(0, volume)) : 1;
    const selected = $("rule-voice").value;

    if (selected.startsWith("piper:")) {
      const query = new URLSearchParams({
        voice: selected.slice("piper:".length),
        text,
        rate: String(boundedRate),
      });
      const url = withToken(`/api/tts/speak?${query}`);
      const previewLabel = `Vista previa Piper: «${text.slice(0, 90)}${text.length > 90 ? "…" : ""}»`;
      const playWebVoicePreview = () => {
        const audio = new Audio(url);
        voicePreviewAudio = audio;
        audio.volume = boundedVolume;
        audio.onerror = () => {
          if (voicePreviewAudio === audio) voicePreviewAudio = undefined;
          status.textContent = "No se pudo reproducir la vista previa de la voz Piper.";
        };
        audio.onended = () => {
          if (voicePreviewAudio === audio) voicePreviewAudio = undefined;
        };
        audio.play().catch((error) => {
          status.textContent = `No se pudo reproducir la vista previa: ${error.message}`;
        });
        status.textContent = previewLabel;
      };
      status.textContent = "Sintetizando en la app…";
      void previewNatively(url, boundedVolume, status).then((ok) => {
        if (ok) status.textContent = previewLabel;
        else playWebVoicePreview();
      });
      return;
    }

    if (IS_DESKTOP_APP) {
      status.textContent =
        "En la app de escritorio usa una voz Piper para la vista previa; las voces del sistema no se reproducen.";
      return;
    }
    if (typeof speechSynthesis === "undefined") {
      status.textContent = "Este sistema no expone voces desde la interfaz.";
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = boundedRate;
    utterance.pitch = Number.isFinite(pitch) ? Math.min(2, Math.max(0, pitch)) : 1;
    utterance.volume = boundedVolume;
    const voice = findVoice(selected);
    if (voice) utterance.voice = voice;
    utterance.onerror = () => {
      status.textContent = "No se pudo reproducir la vista previa de voz.";
    };
    speechSynthesis.speak(utterance);
    status.textContent = `Vista previa: «${text.slice(0, 90)}${text.length > 90 ? "…" : ""}»`;
  }

  let introPreviewAudio;
  function previewIntroSound() {
    const status = $("rule-intro-status");
    const url = $("rule-intro-url").value.trim();
    if (!/^(https?:\/\/|\/media\/)/.test(url)) {
      status.textContent = "Usa una URL http(s) o un archivo /media/…";
      return;
    }
    if (introPreviewAudio) {
      introPreviewAudio.pause();
      introPreviewAudio = undefined;
    }
    const volume = boundedNumber($("rule-intro-volume").value, 0, 1, 1);
    const playWebIntro = () => {
      const audio = new Audio(url);
      audio.volume = volume;
      audio.onerror = () => {
        status.textContent = "No se pudo reproducir el sonido.";
      };
      audio.onended = () => {
        status.textContent = "";
      };
      introPreviewAudio = audio;
      audio.play().then(
        () => {
          status.textContent = "Reproduciendo…";
        },
        () => {
          status.textContent = "No se pudo reproducir el sonido.";
        },
      );
    };
    status.textContent = "Preparando en la app…";
    void previewNatively(url, volume, status).then((ok) => {
      if (ok) status.textContent = "Reproduciendo en la app…";
      else playWebIntro();
    });
  }

  // ---------- Native output device (desktop app only) ----------
  // The Rust player owns the WASAPI stream, so the output device can only be picked
  // from the desktop app. In a browser there is no bridge: the browser chooses the
  // device itself, so the panel explains that instead of pretending to control it.
  const audioDeviceSelect = $("audio-device-select");
  const audioDeviceRefresh = $("audio-device-refresh");
  const audioDeviceTest = $("audio-device-test");
  const audioDeviceStatus = $("audio-device-status");
  const audioDeviceNote = $("audio-device-note");
  const audioLocalEnabled = $("audio-local-enabled");

  // Local playback enabled state (persisted in localStorage).
  // It picks the audio route: the desktop app plays through WASAPI and the browser stays
  // silent, while a browser/OBS source plays locally. Only one of them plays, so the
  // audio is never duplicated.
  const LOCAL_PLAYBACK_KEY = "afklivedesk.localPlayback";
  function getLocalPlaybackEnabled() {
    try {
      const saved = localStorage.getItem(LOCAL_PLAYBACK_KEY);
      // Default: the desktop app keeps the native route (this tab stays silent), a browser
      // or OBS source has no native route and plays locally.
      if (saved === null) return !IS_DESKTOP_APP;
      return saved === "true";
    } catch {
      return !IS_DESKTOP_APP;
    }
  }
  function setLocalPlaybackEnabled(enabled) {
    try {
      localStorage.setItem(LOCAL_PLAYBACK_KEY, String(enabled));
    } catch {}
    // Notify other tabs
    window.dispatchEvent(new CustomEvent("afklivedesk:localPlayback", { detail: enabled }));
  }

  function setAudioDeviceStatus(text, kind) {
    if (!audioDeviceStatus) return;
    audioDeviceStatus.hidden = !text;
    audioDeviceStatus.dataset.state = kind || "";
    audioDeviceStatus.textContent = text || "";
  }

  // `change.device` is the readable label of the output that is really open.
  function describeAudioDevice(change) {
    if (!change) return "Salida predeterminada del sistema";
    const name = change.device || "Dispositivo";
    return change.fellBack ? `${name} (no disponible, se usa el predeterminado)` : name;
  }

  // Fills the dropdown with the Windows output devices. The system default is always
  // the first entry (the Rust side puts it there), so there is always a safe choice.
  async function refreshAudioDevices() {
    if (!IS_DESKTOP_APP || !audioDeviceSelect) return;
    if (!window.__afklivedeskTauri?.invoke) return;
    try {
      const devices = await window.__afklivedeskTauri.invoke("audio_list_devices");
      const list = Array.isArray(devices) ? devices : [];
      const current = await window.__afklivedeskTauri.invoke("audio_selected_device");
      audioDeviceSelect.replaceChildren(
        ...list.map((device) => new Option(device.name || device.id, device.id)),
      );
      if (list.length) {
        const selected = list.find((device) => device.id === current);
        audioDeviceSelect.value = selected ? selected.id : list[0].id;
      }
      setAudioDeviceStatus(
        list.length ? `${list.length} dispositivo(s) disponible(s).` : "No se encontraron dispositivos.",
        "saved",
      );
    } catch (error) {
      setAudioDeviceStatus(`No se pudieron enumerar los dispositivos: ${errorMessage(error)}`, "error");
    }
  }

  // Applies the chosen output. The Rust side falls back to the system default when
  // the device is gone, and says so in `fellBack`.
  async function applyAudioDevice(deviceId) {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri?.invoke) return;
    setAudioDeviceStatus("Cambiando la salida de audio…", "pending");
    try {
      const change = await window.__afklivedeskTauri.invoke("audio_set_device", { deviceName: deviceId });
      setAudioDeviceStatus(
        `Salida activa: ${describeAudioDevice(change)}`,
        change?.fellBack ? "error" : "saved",
      );
    } catch (error) {
      setAudioDeviceStatus(`No se pudo cambiar la salida: ${errorMessage(error)}`, "error");
    }
  }

  async function testAudioOutput() {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri?.invoke) return;
    setAudioDeviceStatus("Reproduciendo un tono de prueba…", "pending");
    try {
      await window.__afklivedeskTauri.invoke("audio_test_tone");
      setAudioDeviceStatus("Tono de prueba enviado. Debería sonar en el dispositivo elegido.", "saved");
    } catch (error) {
      setAudioDeviceStatus(`No se pudo probar la salida: ${errorMessage(error)}`, "error");
    }
  }

  if (IS_DESKTOP_APP) {
    // The app controls the device, so the panel is fully usable here.
    if (audioDeviceRefresh) audioDeviceRefresh.hidden = false;
    if (audioDeviceTest) audioDeviceTest.hidden = false;
    if (audioDeviceSelect) audioDeviceSelect.disabled = false;
    audioDeviceSelect?.addEventListener("change", () => {
      void applyAudioDevice(audioDeviceSelect.value);
    });
    audioDeviceRefresh?.addEventListener("click", () => {
      void refreshAudioDevices();
    });
    audioDeviceTest?.addEventListener("click", () => {
      void testAudioOutput();
    });
    // Local playback toggle
    if (audioLocalEnabled) {
      audioLocalEnabled.checked = getLocalPlaybackEnabled();
      audioLocalEnabled.addEventListener("change", () => {
        setLocalPlaybackEnabled(audioLocalEnabled.checked);
      });
    }
    // Listen for changes from other tabs
    window.addEventListener("afklivedesk:localPlayback", (e) => {
      if (audioLocalEnabled) audioLocalEnabled.checked = e.detail;
    });
    void refreshAudioDevices();
  } else if (audioDeviceNote) {
    audioDeviceNote.textContent =
      "En el navegador el audio lo reproduce el propio navegador, así que no hay dispositivo que elegir aquí. Instala la app de escritorio (AFK Live Desk.exe) para elegir la salida WASAPI y mandarla directa a OBS Studio.";
    if (audioDeviceSelect) audioDeviceSelect.disabled = true;
    if (audioDeviceSelect) audioDeviceSelect.hidden = true;
    if (audioDeviceRefresh) audioDeviceRefresh.hidden = true;
    if (audioDeviceTest) audioDeviceTest.hidden = true;
    $("audio-device-actions").hidden = true;
    // En el navegador no hay otra salida: el interruptor no tiene efecto.
    if (audioLocalEnabled) audioLocalEnabled.closest("label").hidden = true;
  }

  async function loadMediaLibrary() {
    const list = $("rule-intro-list");
    if (!list) return;
    try {
      const data = await api("/api/media");
      const audio = (Array.isArray(data?.media) ? data.media : []).filter((item) => item.kind === "audio");
      soundLibraryNames.clear();
      for (const item of audio) soundLibraryNames.set(item.url, item.name);
      list.replaceChildren(...audio.map((item) => new Option(item.name, item.url)));
      refreshSoundPick();
    } catch {
      /* optional suggestions only */
    }
  }

  const INTRO_FILE_MAX_BYTES = 25 * 1024 * 1024;
  const INTRO_MIME_BY_EXT = { mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4" };

  async function uploadIntroSound(file) {
    const status = $("rule-intro-status");
    const button = $("rule-intro-local-upload");
    const urlInput = $("rule-intro-url");
    if (!file || !urlInput) return;
    const ext = (file.name.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() ?? "";
    const mime = INTRO_MIME_BY_EXT[ext] || file.type || "";
    if (!INTRO_MIME_BY_EXT[ext]) {
      const message = "Formato no soportado. Usa .mp3, .wav, .ogg o .m4a.";
      if (status) status.textContent = message;
      toast(message, "error");
      return;
    }
    if (file.size > INTRO_FILE_MAX_BYTES) {
      const message = "El archivo supera los 25 MB.";
      if (status) status.textContent = message;
      toast(message, "error");
      return;
    }
    if (button) button.disabled = true;
    if (status) status.textContent = "Subiendo archivo…";
    try {
      const response = await fetch(withToken("/api/media"), {
        method: "POST",
        body: file,
        headers: { "content-type": mime, "x-file-name": encodeURIComponent(file.name) },
      });
      const text = await response.text();
      let data = null;
      try {
        data = text ? JSON.parse(text) : null;
      } catch {
        data = null;
      }
      if (!response.ok || !data?.url) {
        const reason =
          response.status === 413
            ? "El archivo supera los 25 MB."
            : response.status === 415
              ? "Ese tipo de archivo no está permitido."
              : (data?.message ?? `Error ${response.status}.`);
        throw new Error(String(reason));
      }
      urlInput.value = data.url;
      clearFieldError(urlInput);
      refreshRuleErrorSummary();
      const enabled = $("rule-intro-enabled");
      if (enabled) enabled.checked = true;
      const options = $("rule-intro-options");
      if (options) options.hidden = false;
      if (status) status.textContent = `Subido: ${data.name || file.name}`;
      toast("Audio subido a la biblioteca.", "ok");
      await loadMediaLibrary();
    } catch (error) {
      const message = `No se pudo subir el audio: ${error}`;
      if (status) status.textContent = message;
      toast(message, "error");
    } finally {
      if (button) button.disabled = false;
      const fileInput = $("rule-intro-file");
      if (fileInput) fileInput.value = "";
    }
  }

  const RULE_TEMPLATES = {
    "tts-chat": {
      name: "Leer mensajes con TTS",
      type: "chat",
      text: "{nickname} dice: {message}",
      textEn: "{nickname} says: {message}",
    },
    follow: {
      name: "Agradecer follow",
      type: "follow",
      text: "Gracias por seguir, {nickname}",
      textEn: "Thanks for following, {nickname}",
    },
    gift: {
      name: "Alerta de regalo",
      type: "gift",
      text: "{nickname} envió {count} {giftName}",
      textEn: "{nickname} sent {count} {giftName}",
    },
    bits: {
      name: "Agradecer bits",
      type: "bits",
      text: "{nickname} envió {bits} bits",
      textEn: "{nickname} sent {bits} bits",
    },
    join: {
      name: "Entrada a TikTok",
      type: "join",
      text: "{nickname} entró al directo",
      textEn: "{nickname} joined the live",
      userCooldown: 20,
    },
    share: {
      name: "Agradecer compartido",
      type: "share",
      text: "Gracias por compartir, {nickname}",
      textEn: "Thanks for sharing, {nickname}",
      userCooldown: 15,
    },
    like: {
      name: "Agradecer likes",
      type: "like",
      text: "Gracias por los likes, {nickname}",
      textEn: "Thanks for the likes, {nickname}",
      userCooldown: 45,
    },
    subscribe: {
      name: "Agradecer suscripción",
      type: "subscribe",
      text: "Gracias por suscribirte, {nickname}",
      textEn: "Thanks for subscribing, {nickname}",
    },
  };

  function syncRuleTemplates() {
    const platform = $("rule-platform").value || "all";
    for (const button of document.querySelectorAll("#rule-templates [data-template]")) {
      const template = RULE_TEMPLATES[button.dataset.template];
      const event = template ? catalogEvents().find((item) => item.id === template.type) : null;
      const allowed = Boolean(event);
      button.disabled = !allowed;
      button.title = allowed
        ? platformAllows(event, platform)
          ? "Instala esta plantilla como una regla nueva."
          : "Instala esta plantilla y ajusta la plataforma al evento."
        : "El catálogo de eventos todavía no está disponible.";
    }
  }

  // Prefer a bundled Piper voice matching the dashboard language, so the built-in TTS
  // rule produces real WAV audio instead of depending on the system voices.
  function defaultTtsVoice() {
    if (!state.piperAvailable || !state.piperVoices.length) return "";
    const language = state.settings?.alertLanguage === "en" ? "en" : "es";
    const voice =
      state.piperVoices.find((item) =>
        String(item.language || "")
          .toLowerCase()
          .startsWith(language),
      ) ||
      state.piperVoices.find((item) =>
        String(item.language || "")
          .toLowerCase()
          .startsWith("es"),
      ) ||
      state.piperVoices[0];
    return voice ? `piper:${voice.id}` : "";
  }

  async function installTemplate(key) {
    const template = RULE_TEMPLATES[key];
    if (!template) return;
    const event = catalogEvents().find((item) => item.id === template.type);
    if (!event) {
      toast("El catálogo de eventos todavía no está disponible.", "error");
      return;
    }
    let name = template.name;
    let suffix = 2;
    while (state.rules.rules.some((rule) => rule.name === name)) {
      name = `${template.name} (${suffix})`;
      suffix += 1;
    }
    const platforms =
      event.compatibility === "shared"
        ? []
        : event.compatibility === "both-specific"
          ? [
              (() => {
                const chosen = $("rule-platform").value;
                return Array.isArray(event.supportedPlatforms) && event.supportedPlatforms.includes(chosen)
                  ? chosen
                  : event.supportedPlatforms[0];
              })(),
            ]
          : [event.compatibility];
    const speak = {
      kind: "speak",
      text: state.settings?.alertLanguage === "en" ? template.textEn : template.text,
      rate: 1,
      pitch: 1,
      volume: 1,
    };
    const voice = defaultTtsVoice();
    if (voice) speak.voice = voice;
    const rule = {
      id: `rule-tpl-${key}-${Date.now().toString(36)}`,
      name,
      enabled: true,
      platforms,
      trigger: { types: [template.type] },
      steps: [speak],
      ...(template.userCooldown ? { userCooldown: template.userCooldown } : {}),
    };
    if (await saveRuleList([...state.rules.rules, rule])) {
      toast(`Plantilla «${name}» instalada. Puedes editarla o desactivarla.`, "ok");
      emitUi("rule-editor", { open: false });
    }
  }

  function recordRuleActions(actions, simulated) {
    const list = [];
    for (const action of actions || []) {
      if (!action || !action.ruleName) continue;
      list.push({
        ruleName: action.ruleName,
        steps: Array.isArray(action.steps) ? action.steps : [],
        timestamp: action.timestamp || Date.now(),
        simulated: simulated === true,
      });
    }
    if (!list.length) return;
    state.ruleHistory = [...list, ...state.ruleHistory].slice(0, 50);
    renderRuleHistory();
  }

  function renderRuleHistory() {
    const feed = $("rule-history");
    if (!feed) return;
    feed.replaceChildren();
    if (!state.ruleHistory.length) {
      feed.appendChild(el("p", "empty", "Las reglas ejecutadas aparecerán aquí."));
      return;
    }
    for (const item of state.ruleHistory) {
      const line = el("div", "mini-line");
      if (item.simulated) line.classList.add("is-simulated");
      const time = new Date(item.timestamp).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      });
      const text = el("span", "mini-text", `${time} · ${item.ruleName}`);
      if (item.simulated) text.appendChild(el("span", "test-badge", "PRUEBA"));
      const kinds = [...new Set(item.steps.map((step) => step.kind))].join(", ");
      line.append(text, el("span", "mini-meta", kinds || "sin acciones visibles"));
      feed.appendChild(line);
    }
  }

  function ruleTestPayload(rule) {
    const type = rule.trigger.types[0] || "chat";
    const event = catalogEvents().find((item) => item.id === type);
    const platform =
      rule.platforms.length === 1
        ? rule.platforms[0]
        : event && event.compatibility !== "shared" && event.compatibility !== "both-specific"
          ? event.compatibility
          : "twitch";
    const payload = {
      platform,
      type,
      ruleId: rule.id,
      username: rule.trigger.username || "prueba_regla",
      displayName: "Prueba de regla",
    };
    if (rule.trigger.moderatorsOnly) payload.isModerator = true;
    const roles = rule.allowedRoles;
    if (Array.isArray(roles) && roles.length && !roles.includes("everyone")) {
      if (roles.includes("moderator")) payload.isModerator = true;
      if (roles.includes("subscriber")) payload.isSubscriber = true;
      if (roles.includes("follower")) payload.isFollower = true;
      if (roles.includes("broadcaster")) payload.isBroadcaster = true;
    }
    const command = (rule.trigger.command || "").trim();
    let message = command
      ? `${command.startsWith("!") ? command : `!${command}`} topo rojo`
      : rule.trigger.keyword || "Mensaje de prueba de la regla";
    const minimum = Math.max(rule.trigger.minLength || 0, 0);
    if (message.length < minimum) message = message.padEnd(minimum, " x");
    if (rule.trigger.maxLength && message.length > rule.trigger.maxLength)
      message = message.slice(0, rule.trigger.maxLength);
    const words = message.trim().split(/\s+/).filter(Boolean);
    const minWords = rule.trigger.minWords || 0;
    while (words.length < minWords) words.push("prueba");
    if (rule.trigger.maxWords && words.length > rule.trigger.maxWords) words.length = rule.trigger.maxWords;
    message = words.join(" ");
    payload.message = message;
    if (rule.trigger.tier) payload.tier = rule.trigger.tier;
    const amount = rule.trigger.minAmount ?? rule.trigger.maxAmount;
    const count = rule.trigger.minCount ?? rule.trigger.maxCount;
    if (type === "gift") {
      const giftCount = Math.max(1, count || 1);
      const giftIds = ruleGiftIdList(rule.trigger);
      const giftId = giftIds[0];
      const catalogGift = giftId
        ? (state.gifts || []).find((item) => String(item.giftId) === String(giftId))
        : null;
      payload.giftName = rule.trigger.giftName || catalogGift?.name || "Regalo de prueba";
      if (giftId) payload.giftId = giftId;
      payload.giftCount = giftCount;
      payload.giftCoins = Math.max(1, Math.round((amount || 1) / giftCount));
    }
    if (type === "bits") payload.bits = Math.max(1, amount || 100);
    if (type === "raid") payload.viewers = Math.max(1, amount || 10);
    if (type === "viewers") payload.viewers = Math.max(1, amount || 100);
    if (type === "like") payload.count = Math.max(1, amount || 1);
    if (type === "giftSubscribe") {
      payload.count = Math.max(1, count || 1);
      payload.months = 1;
    }
    if (type === "subscribe" || type === "resubscribe") {
      payload.months = Math.max(1, amount || 1);
    }
    return payload;
  }

  let ruleDemoToken = 0;
  let ruleDemoAudio;

  function unlockRuleDemo() {
    try {
      const context = new AudioContext();
      void context.resume();
      const source = context.createBufferSource();
      source.buffer = context.createBuffer(1, 1, 22050);
      source.connect(context.destination);
      source.start(0);
      setTimeout(() => void context.close(), 120);
    } catch {
      /* the click still counts as a gesture for the later playback */
    }
    if (typeof speechSynthesis !== "undefined") speechSynthesis.resume();
  }

  function demoMediaUrl(url) {
    return typeof url === "string" && /^(https?:\/\/|\/media\/)/.test(url) ? url : "";
  }

  function stopRuleDemo() {
    ruleDemoToken += 1;
    if (ruleDemoAudio) {
      ruleDemoAudio.pause();
      ruleDemoAudio = undefined;
    }
    ttsStop();
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
  }

  function playDemoSound(url, volume, token) {
    return new Promise((resolve) => {
      const finish = () => resolve();
      if (token !== ruleDemoToken) return finish();
      const playWeb = () => {
        if (token !== ruleDemoToken) return finish();
        const audio = new Audio(url);
        audio.volume = Math.min(1, Math.max(0, Number(volume ?? 1)));
        ruleDemoAudio = audio;
        audio.addEventListener("ended", finish, { once: true });
        audio.addEventListener("error", finish, { once: true });
        audio.play().catch(finish);
      };
      void previewNatively(url, volume ?? 1, null).then((played) => {
        if (played) finish();
        else playWeb();
      });
    });
  }

  async function playRuleDemo(actions) {
    const token = ++ruleDemoToken;
    if (ruleDemoAudio) {
      ruleDemoAudio.pause();
      ruleDemoAudio = undefined;
    }
    const steps = actions.flatMap((action) => (Array.isArray(action.steps) ? action.steps : []));
    const intro = steps.filter((step) => step.kind === "sound" && step.intro);
    const rest = steps.filter((step) => !(step.kind === "sound" && step.intro));
    for (const step of intro) {
      const url = demoMediaUrl(step.url);
      if (url) await playDemoSound(url, step.volume, token);
    }
    if (token !== ruleDemoToken) return [];
    const played = [];
    const jobs = [];
    for (const step of rest) {
      if (step.kind === "sound") {
        const url = demoMediaUrl(step.url);
        if (!url) continue;
        played.push("sonido");
        jobs.push(playDemoSound(url, step.volume, token));
      } else if (step.kind === "speak" && typeof step.text === "string" && step.text.trim()) {
        played.push(`TTS: «${step.text.trim()}»`);
        jobs.push(ttsPlayStep({ ...step, text: step.text.trim() }));
      }
    }
    await Promise.all(jobs);
    return played;
  }

  function demoSummary(actions) {
    const steps = actions.flatMap((action) => (Array.isArray(action.steps) ? action.steps : []));
    const parts = [];
    for (const step of steps) {
      if (step.kind === "sound") parts.push(step.intro ? "sonido de entrada" : "sonido");
      else if (step.kind === "speak" && step.text) parts.push(`TTS «${step.text}»`);
    }
    return parts.length
      ? ` Demo: ${parts.join(", ")}.`
      : " Esta regla no tiene sonido ni TTS para reproducir.";
  }

  async function testRule(rule) {
    unlockRuleDemo();
    stopRuleDemo();
    const result = $("rule-test-result");
    result.hidden = false;
    result.className = "rule-test-result";
    result.textContent = "Evaluando la regla con un evento local…";
    try {
      const outcome = await api("/api/multichat/simulate", { method: "POST", body: ruleTestPayload(rule) });
      addEvents(outcome.event ? [outcome.event] : []);
      const actions = Array.isArray(outcome.actions) ? outcome.actions : [];
      recordRuleActions(actions, true);
      const conflictNote =
        Array.isArray(outcome.conflicts) && outcome.conflicts.length
          ? ` Aviso de solapamiento: ${outcome.conflicts
              .map(
                (item) =>
                  `${giftLabelForId(item.giftId)} (${(item.ruleNames || item.ruleIds || []).join(" vs ")})`,
              )
              .join("; ")}.`
          : "";
      const matched = Number(outcome.matched) || 0;
      if (matched > 0) {
        result.classList.add("state-success");
        const steps = (actions[0]?.steps || []).map((step) => step.kind).join(", ");
        result.textContent = `La regla se ejecutó con ${matched} coincidencia(s). Acciones: ${steps || "sin acciones visibles"}. El evento de prueba está marcado en el chat.${conflictNote}${demoSummary(actions)}`;
        toast("Reproduciendo la demo de la regla.", "ok");
        void playRuleDemo(actions);
      } else {
        result.classList.add("state-warning");
        result.textContent =
          "La regla no se ejecutó con este evento de prueba. Revisa la plataforma, el tipo de evento y las condiciones.";
        toast("La regla no coincidió con el evento de prueba.", "error");
      }
      result.scrollIntoView({ block: "nearest" });
    } catch (error) {
      result.classList.add("state-error");
      result.textContent = `No se pudo probar la regla: ${error.message}`;
      toast(`No se pudo probar la regla: ${error.message}`, "error");
      result.scrollIntoView({ block: "nearest" });
    }
  }

  // ---------- Rules ----------
  async function loadRules() {
    try {
      state.rules = await api("/api/multichat/rules");
      renderRules();
    } catch (err) {
      const list = $("rule-list");
      if (list) {
        list.replaceChildren(emptyState(`No se pudieron leer las reglas: ${errorMessage(err)}`, "error"));
      }
      toast(`No se pudieron leer las reglas: ${errorMessage(err)}`, "error");
    }
  }

  function ruleSummary(rule) {
    const event = catalogEvents().find((item) => item.id === (rule.trigger.types[0] || ""));
    const type = event ? event.label : rule.trigger.types[0] || "cualquier evento";
    const extras = [];
    const giftIds = ruleGiftIdList(rule.trigger);
    if (giftIds.length) {
      const names = giftIds.map(giftLabelForId);
      extras.push(giftIds.length === 1 ? `regalo: ${names[0]}` : `regalos: ${names.join(", ")}`);
    }
    for (const [id, value] of Object.entries(rule.trigger)) {
      if (
        id === "types" ||
        id === "giftIds" ||
        id === "giftId" ||
        value === undefined ||
        value === "" ||
        value === false
      )
        continue;
      const parameter = state.catalog && state.catalog.parameters ? state.catalog.parameters[id] : null;
      const amount =
        event && state.catalog && state.catalog.amountLabels ? state.catalog.amountLabels[event.id] : null;
      let label = parameter ? parameter.label : id;
      if (amount && id === "minAmount") label = amount.min;
      if (amount && id === "maxAmount") label = amount.max;
      if (amount && id === "minCount" && amount.countMin) label = amount.countMin;
      if (amount && id === "maxCount" && amount.countMax) label = amount.countMax;
      extras.push(`${label}: ${value}`);
    }
    if (rule.priority !== undefined) extras.push(`prioridad ${rule.priority}`);
    if (rule.cooldown) extras.push(`enfriamiento ${rule.cooldown}s`);
    if (
      Array.isArray(rule.allowedRoles) &&
      rule.allowedRoles.length &&
      !rule.allowedRoles.includes("everyone")
    ) {
      extras.push(`roles: ${rule.allowedRoles.map((role) => ROLE_LABELS[role] || role).join("/")}`);
    }
    const platforms = rule.platforms.length
      ? rule.platforms.map((item) => PLATFORM_LABELS[item]).join(" + ")
      : "Todas las plataformas";
    return `${platforms} · ${type}${extras.length ? ` · ${extras.join(" · ")}` : ""}`;
  }

  function renderRules() {
    const list = $("rule-list");
    list.replaceChildren();
    if (!state.rules.rules.length) {
      list.appendChild(el("p", "empty", "Sin reglas todavía."));
      return;
    }
    for (const rule of state.rules.rules) {
      const row = el("div", "rule");
      row.dataset.enabled = String(rule.enabled);
      const toggle = el("label", "switch-field");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.checked = rule.enabled;
      input.setAttribute("aria-label", `Activar regla ${rule.name}`);
      input.addEventListener(
        "change",
        () =>
          void saveRuleList(
            state.rules.rules.map((item) =>
              item.id === rule.id ? { ...item, enabled: input.checked } : item,
            ),
          ),
      );
      toggle.title = rule.enabled ? "Regla activada" : "Regla desactivada";
      toggle.append(input, el("span"));
      const body = el("div", "rule-body");
      body.appendChild(el("div", "rule-name", rule.name));
      const summary = ruleSummary(rule);
      const meta = el("div", "rule-meta", summary);
      meta.title = summary;
      body.appendChild(meta);
      if (rule.enabled) {
        const overlaps = ruleGiftOverlaps(ruleGiftIdList(rule.trigger), rule.id, rule.platforms || []);
        if (overlaps.length) {
          const sharedIds = [...new Set(overlaps.flatMap((item) => item.giftIds))];
          const warningText = `Posible solapamiento con ${overlaps.map((item) => `«${item.name}»`).join(", ")} en ${sharedIds.map(giftLabelForId).join(", ")}.`;
          const warning = el(
            "div",
            "rule-meta rule-meta-warning",
            spriteIcon("mod-alert-triangle", 12),
            warningText,
          );
          warning.title = warningText;
          body.appendChild(warning);
        }
      }
      const actions = el("div", "rule-actions");
      const test = el("button", "btn btn-small", "Probar");
      test.type = "button";
      test.title = "Probar esta regla con un evento local";
      test.addEventListener("click", () => {
        unlockRuleDemo();
        void testRule(rule);
      });
      const edit = el("button", "btn btn-small", "Editar");
      edit.type = "button";
      edit.title = "Editar esta regla";
      edit.addEventListener("click", () => editRule(rule));
      const remove = el("button", "btn btn-small", "Eliminar");
      remove.type = "button";
      remove.title = "Eliminar esta regla";
      remove.addEventListener("click", async () => {
        const confirmed = await window.afkConfirm({
          title: "Eliminar regla",
          message: `¿Eliminar la regla «${rule.name}»? Esta acción no se puede deshacer.`,
          confirmLabel: "Eliminar regla",
          danger: true,
        });
        if (confirmed) await saveRuleList(state.rules.rules.filter((item) => item.id !== rule.id));
      });
      actions.append(test, edit, remove);
      row.append(toggle, body, actions);
      list.appendChild(row);
    }
  }

  async function saveRuleList(rules) {
    const form = $("rule-form");
    setFormState(form, "saving", "Guardando reglas…");
    try {
      state.rules = await api("/api/multichat/rules", {
        method: "PUT",
        body: { revision: state.rules.revision, rules },
      });
      renderRules();
      setFormState(form, "saved", "Reglas guardadas.");
      toast("Reglas guardadas.", "ok");
      return true;
    } catch (error) {
      if (error.status === 409) {
        setFormState(form, "error", "Las reglas cambiaron en otra ventana. Recargando…");
        toast("Las reglas cambiaron en otra ventana; recargando.", "error");
        await loadRules();
      } else {
        setFormState(form, "error", error.message);
        toast(error.message, "error");
      }
      return false;
    }
  }

  function editRule(rule) {
    state.editingRule = rule.id;
    clearRuleFieldErrors();
    $("rule-form-title").textContent = "Editar regla";
    $("rule-cancel").hidden = false;
    $("rule-name").value = rule.name;
    const triggerType = rule.trigger.types[0] || "chat";
    const triggerEvent = catalogEvents().find((item) => item.id === triggerType);
    const platform =
      rule.platforms.length === 1
        ? rule.platforms[0]
        : triggerEvent &&
            triggerEvent.compatibility !== "shared" &&
            triggerEvent.compatibility !== "both-specific"
          ? triggerEvent.compatibility
          : "all";
    $("rule-platform").value = platform;
    renderRuleTypeOptions(triggerType);
    renderRuleConditions(rule.trigger);
    renderRuleCompatibility();
    renderRuleActions(rule.steps[0]?.kind);
    syncRuleTemplates();
    $("rule-cooldown").value = rule.cooldown ?? "";
    $("rule-user-cooldown").value = rule.userCooldown ?? "";
    $("rule-priority").value = rule.priority ?? "";
    const advanced = $("rule-advanced");
    if (advanced) {
      const hasFilters = Object.entries(rule.trigger).some(
        ([key, value]) => key !== "types" && value !== undefined && value !== "" && value !== false,
      );
      advanced.open =
        hasFilters ||
        rule.cooldown != null ||
        rule.userCooldown != null ||
        rule.priority != null ||
        (Array.isArray(rule.allowedRoles) && rule.allowedRoles.length > 0);
    }
    setRuleRoles(rule.allowedRoles);
    const step = rule.steps[0];
    if (step) {
      $("rule-step-value").value =
        step.kind === "sound" || step.kind === "webhook"
          ? step.url
          : step.kind === "speak"
            ? step.text
            : step.kind === "obsScene"
              ? step.scene
              : "";
      if (step.kind === "speak") {
        $("rule-voice").value = step.voice || "";
        $("rule-rate").value = step.rate ?? 1;
        $("rule-pitch").value = step.pitch ?? 1;
        $("rule-volume").value = step.volume ?? 1;
      }
      if (step.kind === "counter") {
        $("rule-counter-op").value = step.op || "increment";
        $("rule-counter-key").value = step.key || "";
        $("rule-counter-value").value = step.value ?? "";
        syncCounterStepFields();
      }
      if (step.kind === "obs") {
        $("rule-obs-action").value = step.action || "set_scene";
        $("rule-obs-scene").value = step.sceneName || "";
        $("rule-obs-source").value = step.sourceName || "";
        $("rule-obs-visible").value =
          step.visible === true ? "true" : step.visible === false ? "false" : "toggle";
        syncObsStepFields();
        syncObsSceneList();
      }
    }
    const intro = rule.introSound;
    $("rule-intro-enabled").checked = Boolean(intro);
    $("rule-intro-url").value = intro?.url ?? "";
    $("rule-intro-volume").value = intro?.volume ?? 1;
    $("rule-intro-options").hidden = !intro;
    $("rule-intro-status").textContent = "";
    $("rule-test-result").hidden = true;
    $("rule-test-result").textContent = "";
    $("rule-test-result").className = "rule-test-result";
    syncRuleActionFields();
    emitUi("rule-editor", { open: true, mode: "edit" });
    $("rule-name").focus();
  }

  $("rule-cancel").addEventListener("click", () => {
    resetRuleForm();
    emitUi("rule-editor", { open: false });
  });
  function resetRuleForm() {
    state.editingRule = null;
    $("rule-form-title").textContent = "Nueva regla";
    $("rule-cancel").hidden = true;
    clearRuleFieldErrors();
    $("rule-form").reset();
    const advanced = $("rule-advanced");
    if (advanced) advanced.open = false;
    $("rule-test-result").hidden = true;
    $("rule-test-result").textContent = "";
    $("rule-test-result").className = "rule-test-result";
    $("rule-preview-status").textContent = "";
    $("rule-intro-options").hidden = true;
    $("rule-intro-status").textContent = "";
    renderRuleTypeOptions();
    renderRuleConditions({});
    renderRuleCompatibility();
    renderRuleActions();
    setRuleRoles();
    syncRuleTemplates();
  }

  $("rule-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    clearRuleFieldErrors();
    const invalidFields = new Set();
    const addInvalid = (field, message) => {
      if (!field) return;
      setFieldError(field, message);
      invalidFields.add(field);
    };

    const nameInput = $("rule-name");
    const name = nameInput.value.trim();
    if (!name) addInvalid(nameInput, "Escribe un nombre para la regla.");
    else if (name.length > 100) addInvalid(nameInput, "El nombre admite como máximo 100 caracteres.");

    const eventDef = currentCatalogEvent();
    const platform = $("rule-platform").value;
    if (!eventDef) {
      addInvalid($("rule-type"), "Selecciona un tipo de evento del catálogo.");
    } else if (!platformAllows(eventDef, platform)) {
      addInvalid(
        $("rule-type"),
        "El evento elegido no está disponible para esa plataforma. Cambia la plataforma o el tipo de evento.",
      );
    }

    const { values, invalidFields: conditionFields } = readRuleConditions({ mark: true });
    for (const field of conditionFields) invalidFields.add(field);

    const cooldownInput = $("rule-cooldown");
    const rawCooldown = cooldownInput.value.trim();
    if (rawCooldown !== "") {
      const cooldown = Number(rawCooldown);
      if (!Number.isFinite(cooldown) || cooldown < 0) {
        addInvalid(cooldownInput, "El enfriamiento global debe ser un número igual o mayor que 0.");
      }
    }
    const userCooldownInput = $("rule-user-cooldown");
    const rawUserCooldown = userCooldownInput.value.trim();
    if (rawUserCooldown !== "") {
      const userCooldown = Number(rawUserCooldown);
      if (!Number.isFinite(userCooldown) || userCooldown < 0) {
        addInvalid(userCooldownInput, "El enfriamiento por usuario debe ser un número igual o mayor que 0.");
      }
    }
    const priorityInput = $("rule-priority");
    const rawPriority = priorityInput?.value.trim() ?? "";
    if (rawPriority !== "") {
      const priority = Number(rawPriority);
      if (!Number.isInteger(priority) || priority < 0 || priority > 1000) {
        addInvalid(priorityInput, "La prioridad debe ser un número entero entre 0 y 1000.");
      }
    }

    const kind = $("rule-step-kind").value;
    const valueInput = $("rule-step-value");
    const value = valueInput.value.trim();
    const counterKeyInput = $("rule-counter-key");
    const counterOp = $("rule-counter-op")?.value || "increment";
    const counterKey = (counterKeyInput?.value || "").trim();
    const counterRawValue = $("rule-counter-value")?.value.trim() || "";
    const obsAction = $("rule-obs-action")?.value || "set_scene";
    const obsScene = ($("rule-obs-scene")?.value || "").trim();
    const obsSource = ($("rule-obs-source")?.value || "").trim();
    const obsVisible = $("rule-obs-visible")?.value || "toggle";
    if (kind === "counter") {
      if (!counterKey) addInvalid(counterKeyInput, "El contador necesita una clave, por ejemplo «visitas».");
      else if (!/^[A-Za-z0-9_-]{1,64}$/.test(counterKey)) {
        addInvalid(counterKeyInput, "La clave admite letras, números, guiones y guiones bajos (hasta 64).");
      }
      if (counterOp !== "reset" && counterRawValue !== "" && !Number.isInteger(Number(counterRawValue))) {
        addInvalid($("rule-counter-value"), "La cantidad debe ser un número entero igual o mayor que 0.");
      }
    } else if (kind === "obs") {
      if (obsAction === "set_scene" && !obsScene)
        addInvalid($("rule-obs-scene"), "Escribe o elige la escena de destino.");
      if (obsAction !== "set_scene" && !obsSource)
        addInvalid($("rule-obs-source"), "Escribe el nombre de la fuente en OBS.");
    } else if (!value) {
      addInvalid(
        kind === "sound" ? $("rule-sound-pick-btn") : valueInput,
        kind === "speak"
          ? "Escribe el texto que se leerá con TTS."
          : kind === "sound"
            ? "Selecciona un sonido de la biblioteca."
            : "La acción necesita un valor.",
      );
    } else if (kind === "speak" && value.length > 300) {
      addInvalid(valueInput, `El texto de voz admite como máximo 300 caracteres (actual: ${value.length}).`);
    } else if (
      (kind === "sound" || kind === "webhook") &&
      !/^(https?:\/\/|\/media\/)/.test(value)
    ) {
      addInvalid(
        kind === "sound" ? $("rule-sound-pick-btn") : valueInput,
        kind === "sound"
          ? "Selecciona un sonido de la biblioteca."
          : "Usa una URL http(s) o un archivo /media/…",
      );
    }

    const introEnabled = kind !== "sound" && $("rule-intro-enabled").checked;
    const introInput = $("rule-intro-url");
    const introUrl = introInput.value.trim();
    if (introEnabled) {
      $("rule-intro-options").hidden = false;
      if (!introUrl) addInvalid(introInput, "Selecciona el sonido de entrada o desactiva la opción.");
      else if (!/^(https?:\/\/|\/media\/)/.test(introUrl)) {
        addInvalid(introInput, "El sonido de entrada debe ser una URL http(s) o un archivo /media/…");
      }
    }

    const invalid = [...invalidFields];
    if (invalid.length) {
      const advanced = $("rule-advanced");
      // Any invalid field inside block B (conditions or cooldowns) must be
      // visible, otherwise it cannot receive focus and the message is unseen.
      if (advanced && invalid.some((field) => advanced.contains(field))) {
        advanced.open = true;
      }
      const summary =
        invalid.length === 1
          ? "Revisa el campo marcado antes de guardar."
          : `Revisa ${invalid.length} campos marcados antes de guardar.`;
      setFormState(form, "error", summary);
      invalid[0].focus({ preventScroll: true });
      invalid[0].scrollIntoView({ block: "nearest" });
      toast(summary, "error");
      return;
    }
    let step;
    if (kind === "sound" || kind === "webhook") step = { kind, url: value };
    else if (kind === "speak") {
      step = {
        kind,
        text: value,
        rate: boundedNumber($("rule-rate").value, 0.5, 2, 1),
        pitch: boundedNumber($("rule-pitch").value, 0, 2, 1),
        volume: boundedNumber($("rule-volume").value, 0, 1, 1),
      };
      if ($("rule-voice").value) step.voice = $("rule-voice").value;
    } else if (kind === "obsScene") step = { kind, scene: value };
    else if (kind === "counter") {
      step = { kind, op: counterOp, key: counterKey };
      if (counterOp !== "reset" && counterRawValue !== "") step.value = Number(counterRawValue);
    } else if (kind === "obs") {
      step = { kind, action: obsAction };
      if (obsAction === "set_scene") step.sceneName = obsScene;
      else {
        step.sourceName = obsSource;
        if (obsScene) step.sceneName = obsScene;
        if (obsAction === "set_source_visible") {
          step.visible = obsVisible === "toggle" ? "toggle" : obsVisible === "true";
        }
      }
    } else step = { kind, url: value };
    const previous = state.editingRule
      ? state.rules.rules.find((item) => item.id === state.editingRule)
      : null;
    const keepPlatforms = previous && platform === "all" && previous.platforms.length > 1;
    const platforms = keepPlatforms ? previous.platforms : platform === "all" ? [] : [platform];
    const trigger = { types: [eventDef.id, ...(previous?.trigger.types || []).slice(1)], ...values };
    const rule = {
      id: state.editingRule || `rule-${Date.now().toString(36)}`,
      name,
      enabled: true,
      platforms,
      trigger,
      steps: [step, ...(previous?.steps || []).slice(1)],
    };
    if (rawCooldown !== "") rule.cooldown = Number(rawCooldown);
    if (rawUserCooldown !== "") rule.userCooldown = Number(rawUserCooldown);
    if (rawPriority !== "") rule.priority = Number(rawPriority);
    const roles = readRuleRoles();
    if (roles) rule.allowedRoles = roles;
    if (introEnabled) {
      rule.introSound = {
        kind: "sound",
        url: introUrl,
        volume: boundedNumber($("rule-intro-volume").value, 0, 1, 1),
      };
    }
    const existing = state.editingRule
      ? state.rules.rules.find((item) => item.id === state.editingRule)
      : null;
    if (existing) rule.enabled = existing.enabled;
    const rules = existing
      ? state.rules.rules.map((item) => (item.id === rule.id ? rule : item))
      : [...state.rules.rules, rule];
    if (await saveRuleList(rules)) {
      resetRuleForm();
      emitUi("rule-editor", { open: false });
    }
  });

  function refreshRuleErrorSummary() {
    const form = $("rule-form");
    const saveState = form.querySelector(".save-state");
    if (!saveState || saveState.dataset.state !== "error") return;
    const count = form.querySelectorAll(".field-error:not([hidden])").length;
    if (!count) {
      setFormState(form, "", "");
      return;
    }
    setFormState(
      form,
      "error",
      count === 1
        ? "Revisa el campo marcado antes de guardar."
        : `Revisa ${count} campos marcados antes de guardar.`,
    );
  }

  function handleRuleFormEdit(target) {
    if (!(target instanceof Element)) return;
    const field = target.closest("input, select, textarea");
    if (!field || !$("rule-form").contains(field)) return;
    if ($("rule-conditions").contains(field)) clearRuleConditionErrors();
    else clearFieldError(field);
    if (field.id === "rule-platform") clearFieldError($("rule-type"));
    if (field.id === "rule-platform" || field.id === "rule-type" || field.id === "rule-step-kind") {
      clearFieldError($("rule-step-value"));
    }
    if (field.id === "rule-intro-enabled") clearFieldError($("rule-intro-url"));
    refreshRuleErrorSummary();
  }
  $("rule-form").addEventListener("input", (event) => handleRuleFormEdit(event.target));
  $("rule-form").addEventListener("change", (event) => handleRuleFormEdit(event.target));

  $("rule-new").addEventListener("click", () => {
    resetRuleForm();
    emitUi("rule-editor", { open: true, mode: "new" });
    $("rule-name").focus();
  });
  document.addEventListener("afklivedesk:media-use", (event) => {
    const { url, name } = event.detail || {};
    if (typeof url !== "string") return;
    showView("alertas");
    resetRuleForm();
    emitUi("rule-editor", { open: true, mode: "new" });
    const action = "sound";
    const select = $("rule-step-kind");
    if (![...select.options].some((option) => option.value === action)) {
      const match = catalogEvents().find((item) => item.actions?.includes(action));
      if (match) {
        $("rule-platform").value = "all";
        renderRuleTypeOptions(match.id);
        $("rule-type").dispatchEvent(new Event("change", { bubbles: true }));
        renderRuleActions(action);
      }
    }
    select.value = action;
    select.dispatchEvent(new Event("change", { bubbles: true }));
    $("rule-step-value").value = url;
    if (name) soundLibraryNames.set(url, name);
    refreshSoundPick();
    $("rule-name").focus();
  });

  $("rule-platform").addEventListener("change", () => {
    const { values } = readRuleConditions();
    syncRuleFields(values);
    syncRuleTemplates();
  });
  $("rule-type").addEventListener("change", () => {
    renderRuleConditions({});
    renderRuleCompatibility();
    renderRuleActions();
  });
  $("rule-step-kind").addEventListener("change", () => {
    if ($("rule-step-kind").value === "sound") {
      const current = $("rule-step-value").value.trim();
      if (current && !/^(https?:\/\/|\/media\/)/.test(current)) $("rule-step-value").value = "";
    }
    syncRuleActionFields();
  });
  $("rule-sound-pick-btn")?.addEventListener("click", () => {
    sessionStorage.setItem(
      "afklivedesk.mediaPick",
      JSON.stringify({ target: "rule-step-value", kind: "audio", returnView: "alertas" }),
    );
    showView("media");
  });
  $("rule-counter-op")?.addEventListener("change", syncCounterStepFields);
  $("rule-obs-action")?.addEventListener("change", syncObsStepFields);
  $("rule-preview").addEventListener("click", previewRuleVoice);
  $("rule-intro-enabled").addEventListener("change", () => {
    $("rule-intro-options").hidden = !$("rule-intro-enabled").checked;
    if (!$("rule-intro-enabled").checked) $("rule-intro-status").textContent = "";
  });
  $("rule-intro-preview").addEventListener("click", previewIntroSound);
  $("rule-intro-upload")?.addEventListener("click", () => {
    sessionStorage.setItem(
      "afklivedesk.mediaPick",
      JSON.stringify({ target: "rule-intro-url", kind: "audio", returnView: "alertas" }),
    );
    showView("media");
  });
  $("rule-intro-local-upload")?.addEventListener("click", () => $("rule-intro-file")?.click());
  $("rule-intro-file")?.addEventListener("change", (event) => {
    const file = event.target.files?.[0];
    if (file) void uploadIntroSound(file);
  });
  document.addEventListener("afklivedesk:media-picked", (event) => {
    const detail = event.detail || {};
    if (typeof detail.url !== "string") return;
    if (detail.target === "rule-step-value") {
      const input = $("rule-step-value");
      if (!input) return;
      input.value = detail.url;
      if (typeof detail.name === "string" && detail.name) soundLibraryNames.set(detail.url, detail.name);
      clearFieldError(input);
      clearFieldError($("rule-sound-pick-btn"));
      refreshSoundPick();
      refreshRuleErrorSummary();
      showView("alertas");
      $("rule-sound-pick")?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (detail.target !== "rule-intro-url") return;
    const input = $("rule-intro-url");
    if (!input) return;
    input.value = detail.url;
    clearFieldError(input);
    refreshRuleErrorSummary();
    $("rule-intro-enabled").checked = true;
    $("rule-intro-options").hidden = false;
    $("rule-intro-status").textContent = detail.name
      ? `Elegido: ${detail.name}`
      : "Sonido elegido de la biblioteca.";
    showView("alertas");
    $("rule-intro-options").scrollIntoView({ block: "nearest" });
  });
  document.addEventListener("afklivedesk:media-pick-cancel", () => {
    showView("alertas");
    if ($("rule-step-kind")?.value === "sound") $("rule-sound-pick")?.scrollIntoView({ block: "nearest" });
    else $("rule-intro-options")?.scrollIntoView({ block: "nearest" });
  });
  $("rule-tts-chips")?.addEventListener("click", (event) => {
    const chip = event.target.closest("[data-var]");
    if (chip) insertIntoValue(chip.dataset.var);
  });
  $("rule-tts-example")?.addEventListener("click", () => insertIntoValue(TTS_EXAMPLE_TEXT));
  renderTtsVarChips();
  $("rule-voice-refresh").addEventListener("click", async () => {
    $("rule-voice-status").textContent = "Buscando voces instaladas…";
    await populateVoices(true);
  });
  $("rule-templates").addEventListener("click", (event) => {
    const button = event.target.closest("[data-template]");
    if (button) void installTemplate(button.dataset.template);
  });
  $("rule-history-clear").addEventListener("click", () => {
    state.ruleHistory = [];
    renderRuleHistory();
  });
  if (typeof speechSynthesis !== "undefined") {
    speechSynthesis.addEventListener("voiceschanged", () => {
      void populateVoices(false);
    });
  }
  void populateVoices(true);
  renderRuleHistory();

  // ---------- Appearance ----------
  const THEME_KEY = "afklivedesk.theme";
  const THEMES = [
    "porcelain-light",
    "porcelain-dark",
    "graphite-light",
    "graphite-dark",
    "sandstone-light",
    "sandstone-dark",
    "slate-light",
    "slate-dark",
    "sage-light",
    "sage-dark",
    "espresso-light",
    "espresso-dark",
  ];

  function normalizeTheme(value) {
    return THEMES.includes(value) ? value : "graphite-dark";
  }

  function themeScheme(theme) {
    return theme.endsWith("-light") ? "light" : "dark";
  }

  function getTheme() {
    let raw = null;
    try {
      raw = localStorage.getItem(THEME_KEY);
    } catch {
      /* private mode */
    }
    const theme = normalizeTheme(raw);
    if (raw != null && raw !== theme) {
      try {
        localStorage.setItem(THEME_KEY, theme);
      } catch {
        /* private mode */
      }
    }
    return theme;
  }

  function applyTheme(theme) {
    const resolved = normalizeTheme(theme);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.scheme = themeScheme(resolved);
  }

  function withThemeCrossfade(fn) {
    const root = document.documentElement;
    if (!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      root.classList.add("theme-anim");
      fn();
      window.setTimeout(() => root.classList.remove("theme-anim"), 260);
      return;
    }
    fn();
  }

  function syncThemeChoice() {
    const current = getTheme();
    document.querySelectorAll("#theme-segmented [data-theme-choice]").forEach((button) => {
      const active = button.dataset.themeChoice === current;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function setTheme(theme) {
    const normalized = normalizeTheme(theme);
    if (!THEMES.includes(normalized)) {
      throw new Error(`Unknown theme: ${theme}`);
    }
    try {
      localStorage.setItem(THEME_KEY, normalized);
    } catch {
      /* private mode */
    }
    withThemeCrossfade(() => applyTheme(normalized));
    syncThemeChoice();
  }

  document.querySelectorAll("#theme-segmented [data-theme-choice]").forEach((button) => {
    button.addEventListener("click", () => setTheme(button.dataset.themeChoice));
  });
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === THEME_KEY) {
      applyTheme(getTheme());
      syncThemeChoice();
    }
  });
  syncThemeChoice();

  $("appearance-reset")?.addEventListener("click", () => {
    setTheme("graphite-dark");
    toast("Tema restablecido.", "ok");
  });
  $("account-identity-copy")?.addEventListener("click", async () => {
    const text = accountIdentityLines().join("\n");
    try {
      await navigator.clipboard.writeText(text);
      toast("Identidades copiadas.", "ok");
    } catch {
      toast("No se pudieron copiar las identidades.", "error");
    }
  });
  $("connections-retry")?.addEventListener("click", () => {
    void retryDisconnectedPlatforms();
  });
  $("chat-settings-clear")?.addEventListener("click", () => {
    $("chat-clear")?.click();
    renderChatHistoryStatus();
  });
  $("audio-tab-test")?.addEventListener("click", async () => {
    const status = $("audio-tab-test-status");
    if (!getLocalPlaybackEnabled()) {
      if (status) {
        status.textContent =
          "Esta pestaña no reproduce audio ahora. Activa la reproducción local o usa Probar salida en la app de escritorio.";
      }
      return;
    }
    try {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      gain.gain.value = 0.05;
      oscillator.frequency.value = 880;
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.28);
      oscillator.addEventListener("ended", () => {
        void context.close();
      });
      if (status) status.textContent = "Tono de prueba reproducido en esta pestaña.";
    } catch (error) {
      if (status) status.textContent = `No se pudo reproducir el tono: ${errorMessage(error)}`;
    }
  });
  $("storage-open-media")?.addEventListener("click", async () => {
    try {
      const data = await api("/api/media/reveal", { method: "POST" });
      toast(data?.directory ? "Carpeta de medios abierta." : "Carpeta de medios abierta.", "ok");
      await refreshStorageSummary();
    } catch (error) {
      toast(`No se pudo abrir la carpeta de medios: ${errorMessage(error)}`, "error");
    }
  });
  // ---------- Actions ----------
  document.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.action;
    button.disabled = true;
    try {
      const fromHome = Boolean(button.closest(".platform-card"));
      if (action === "tiktok-connect") {
        const typed = (fromHome ? $("tiktok-username-input")?.value : $("tiktok-username")?.value) || "";
        const username = (
          typed.trim() ||
          (fromHome ? "" : state.settings?.tiktok?.username || state.status?.tiktok?.channel || "")
        ).trim();
        if (username) {
          $("tiktok-username").value = username;
          $("tiktok-username-input").value = username;
          state.status = await api("/api/multichat/tiktok", { method: "POST", body: { username } });
          renderStatus();
          toast("Conectando TikTok…", "ok");
        } else {
          emitUi("connections", { platform: "tiktok" });
          toast("Escribe tu usuario de TikTok para conectar.", "error");
        }
      } else if (action === "tiktok-disconnect") {
        await api("/api/multichat/tiktok", { method: "DELETE" });
        await loadStatus();
        toast("TikTok desconectado.", "ok");
      } else if (action === "twitch-connect") {
        const channel = (
          (fromHome ? $("twitch-channel-input")?.value : $("twitch-channel")?.value) ||
          state.settings?.twitch?.channel ||
          ""
        ).trim();
        if (channel.length > 64) {
          return toast("El canal de Twitch admite como máximo 64 caracteres.", "error");
        }
        const twitch = state.settings?.twitch || {};
        if (fromHome && (channel !== (twitch.channel || "") || twitch.enabled === false)) {
          state.settings = await api("/api/multichat/settings/twitch", {
            method: "PUT",
            body: {
              clientId: twitch.clientId || $("twitch-client-id").value.trim(),
              channel,
              enabled: true,
              autoConnect: twitch.autoConnect === true,
            },
          });
          fillSettings();
        }
        await api("/api/multichat/twitch", { method: "POST" });
        await Promise.all([loadStatus(), loadSettings()]);
        toast("Conectando Twitch…", "ok");
      } else if (action === "twitch-disconnect") {
        await api("/api/multichat/twitch", { method: "DELETE" });
        await loadStatus();
        toast("Twitch desconectado.", "ok");
      } else if (action === "kick-connect") {
        const channel = (
          (fromHome
            ? $("kick-channel-input")?.value
            : $("kick-channel")?.value || $("kick-channel-input")?.value) ||
          (fromHome ? "" : state.settings?.kick?.channel || "")
        ).trim();
        if (!channel) {
          emitUi("connections", { platform: "kick" });
          return toast("Escribe el canal de Kick para conectar.", "error");
        }
        await api("/api/multichat/connectors/kick/connect", { method: "POST", body: { channel } });
        await Promise.all([loadStatus(), loadSettings()]);
        toast("Conectando Kick…", "ok");
      } else if (action === "kick-disconnect") {
        await api("/api/multichat/connectors/kick/disconnect", { method: "POST" });
        await loadStatus();
        toast("Kick desconectado.", "ok");
      } else if (action === "youtube-connect") {
        const source = (
          (fromHome
            ? $("youtube-source-input")?.value
            : $("youtube-source")?.value || $("youtube-source-input")?.value) ||
          (fromHome ? "" : state.settings?.youtube?.source || "")
        ).trim();
        if (!source) {
          emitUi("connections", { platform: "youtube" });
          return toast("Escribe la URL, videoId o @handle del directo de YouTube.", "error");
        }
        await api("/api/multichat/connectors/youtube/connect", { method: "POST", body: { source } });
        await Promise.all([loadStatus(), loadSettings()]);
        toast("Conectando YouTube Live…", "ok");
      } else if (action === "youtube-disconnect") {
        await api("/api/multichat/connectors/youtube/disconnect", { method: "POST" });
        await loadStatus();
        toast("YouTube desconectado.", "ok");
      } else if (action === "obs-connect") {
        const url = (
          (fromHome ? $("obs-url-input")?.value : $("obs-url")?.value) ||
          state.settings?.obs?.url ||
          ""
        ).trim();
        if (fromHome) {
          if (url && !/^wss?:\/\/[^\s]+$/i.test(url)) {
            $("obs-url-input")?.focus();
            return toast("La URL de OBS debe comenzar con ws:// o wss://.", "error");
          }
          const obs = state.settings?.obs || {};
          if (obs.enabled !== true || (url && url !== (obs.url || ""))) {
            state.settings = await api("/api/multichat/settings/obs", {
              method: "PUT",
              body: { enabled: true, ...(url ? { url } : {}) },
            });
            fillSettings();
          }
        }
        await api("/api/multichat/obs", { method: "POST" });
        await Promise.all([loadStatus(), loadSettings()]);
        toast("Conectando OBS…", "ok");
      } else if (action === "obs-disconnect") {
        await api("/api/multichat/obs", { method: "DELETE" });
        await loadStatus();
        toast("OBS desconectado.", "ok");
      }
    } catch (error) {
      toast(error.message, "error");
    } finally {
      renderStatus();
    }
  });

  // ---------- Overlay links / storage / updates ----------
  // ---------- Panel OBS Studio: parámetros, vista previa y eventos de prueba ----------
  const OBS_CANVAS_WIDTH = 1920;
  const OBS_OVERLAY_DEFS = [
    {
      id: "chat",
      label: "Chat",
      description: "Mensajes en pantalla, caducidad y eventos que se mezclan con el chat.",
      path: "/overlays/chat.html",
      needsUsername: true,
      fields: [
        { key: "max", label: "Mensajes", kind: "number", def: 12, min: 1, max: 50 },
        { key: "fade", label: "Ocultar tras (s)", kind: "number", def: 30, min: 0, max: 3600 },
        { key: "joins", label: "Entradas", kind: "switch", def: false },
        { key: "gifts", label: "Regalos", kind: "switch", def: false },
        { key: "follows", label: "Follows", kind: "switch", def: false },
        { key: "shares", label: "Shares", kind: "switch", def: false },
        { key: "subs", label: "Suscripciones", kind: "switch", def: false },
        { key: "multichat", label: "Feed multichat (sin sesión)", kind: "switch", def: true, always: true },
      ],
    },
    {
      id: "alerts",
      label: "Alertas",
      description: "Qué alertas se muestran, el mínimo de monedas y cuánto duran.",
      path: "/overlays/alerts.html",
      needsUsername: true,
      fields: [
        { key: "min", label: "Regalos ≥ (coins)", kind: "number", def: 1, min: 0, max: 1000000 },
        { key: "duration", label: "Duración (s)", kind: "number", def: 5, min: 1, max: 60 },
        { key: "follows", label: "Follows", kind: "switch", def: true },
        { key: "subs", label: "Suscripciones", kind: "switch", def: true },
        { key: "shares", label: "Shares", kind: "switch", def: true },
        { key: "multichat", label: "Feed multichat (sin sesión)", kind: "switch", def: true, always: true },
      ],
    },
    {
      id: "goal",
      label: "Objetivo",
      description: "Métrica, meta y etiqueta de la barra de objetivo.",
      path: "/overlays/goal.html",
      needsUsername: true,
      fields: [
        {
          key: "metric",
          label: "Métrica",
          kind: "select",
          def: "likes",
          always: true,
          options: [
            ["likes", "Likes"],
            ["diamonds", "Coins"],
            ["follows", "Follows"],
            ["shares", "Shares"],
            ["viewers", "Viewers"],
          ],
        },
        { key: "target", label: "Meta", kind: "number", def: 10000, min: 1, always: true },
        { key: "label", label: "Etiqueta", kind: "text", def: "", max: 60, placeholder: "Like goal" },
        { key: "multichat", label: "Feed multichat (sin sesión)", kind: "switch", def: true, always: true },
      ],
    },
    {
      id: "leaderboard",
      label: "Ranking",
      description: "Qué ranking se muestra, cuántas posiciones y el título.",
      path: "/overlays/leaderboard.html",
      needsUsername: true,
      fields: [
        {
          key: "metric",
          label: "Métrica",
          kind: "select",
          def: "gifts",
          options: [
            ["gifts", "Regalos"],
            ["likes", "Likes"],
            ["both", "Ambos"],
            ["points", "Puntos"],
          ],
        },
        { key: "limit", label: "Top (1-10)", kind: "number", def: 5, min: 1, max: 10 },
        { key: "title", label: "Título", kind: "text", def: "", max: 60, placeholder: "Top gifters" },
        { key: "id", label: "ID (varios paneles)", kind: "text", def: "default", max: 40 },
        { key: "multichat", label: "Feed multichat (sin sesión)", kind: "switch", def: true, always: true },
      ],
    },
    {
      id: "timer",
      label: "Temporizador",
      description: "Cuenta atrás que suma tiempo con regalos, seguidores y suscripciones.",
      path: "/overlays/timer.html",
      needsUsername: true,
      fields: [
        { key: "id", label: "ID", kind: "text", def: "default", max: 40 },
        { key: "multichat", label: "Feed multichat (sin sesión)", kind: "switch", def: true, always: true },
      ],
    },
    {
      id: "hud",
      label: "HUD",
      description: "Panel flotante con espectadores, eventos y chat.",
      path: "/overlays/hud.html",
      needsUsername: false,
      fields: [],
    },
    {
      id: "scene",
      label: "Escena completa",
      description: "Chat, alertas, objetivo y ranking en una sola fuente de OBS.",
      path: "/overlays/scene.html",
      needsUsername: true,
      fields: [],
    },
  ];
  const SCENE_QUERIES = { chat: "chatQuery", alerts: "alertsQuery", goal: "goalQuery", leaderboard: "boardQuery" };
  // Test events now use the multichat simulator (POST /api/multichat/simulate, live pipeline):
  // no open TikTok session required, and every event runs unified rules, sounds/TTS,
  // points and the /ws/multichat broadcast that feeds the previews and OBS Browser Sources.
  const OBS_TEST_USER = { username: "usuario_prueba", displayName: "Usuario de prueba" };
  const OBS_TEST_EVENTS = {
    chat: { label: "Mensaje de chat", body: { type: "chat", message: "¡Este es un mensaje de prueba!" } },
    gift: { label: "Regalo", body: { type: "gift", giftName: "Rose", giftCoins: 1, giftCount: 5 } },
    follow: { label: "Follow", body: { type: "follow" } },
    share: { label: "Share", body: { type: "share" } },
    subscribe: { label: "Suscripción", body: { type: "subscribe", months: 1 } },
    like: { label: "Ráfaga de likes", body: { type: "like", count: 10, total: 10 } },
  };
  const OBS_TEST_PLATFORMS = ["tiktok", "twitch", "kick", "youtube"];

  /** Platform for single test events: the first connected one, TikTok as fallback. */
  function simTestPlatform() {
    const status = state.status || {};
    for (const platform of OBS_TEST_PLATFORMS) {
      if (status[platform] && status[platform].state === "connected") return platform;
    }
    return "tiktok";
  }

  function overlayDefinition(id) {
    return OBS_OVERLAY_DEFS.find((item) => item.id === id);
  }

  function overlayUsername() {
    return state.settings?.tiktok?.username || state.status?.tiktok?.channel || "";
  }

  const OVERLAY_PARAMS_KEY = "multichat.overlayParams";

  function coerceOverlayField(field, raw, fromStorage) {
    if (field.kind === "number") {
      let value = typeof raw === "number" ? raw : Number.parseFloat(String(raw ?? ""));
      if (!Number.isFinite(value)) return field.def;
      if (field.min !== undefined) value = Math.max(field.min, value);
      if (field.max !== undefined) value = Math.min(field.max, value);
      return value;
    }
    if (field.kind === "switch") {
      if (raw === true) return true;
      if (raw === false) return false;
      if (raw === "1" || raw === "true") return true;
      if (raw === "0" || raw === "false") return false;
      if (fromStorage) return Boolean(field.def);
      return field.def;
    }
    if (field.kind === "select") {
      const match = field.options.find(([option]) => String(option) === String(raw ?? ""));
      return match ? match[0] : field.def;
    }
    return typeof raw === "string" ? raw.slice(0, field.max ?? 200) : field.def;
  }

  function loadOverlayParams() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(OVERLAY_PARAMS_KEY) || "{}") || {};
    } catch {
      saved = {};
    }
    const params = {};
    for (const def of OBS_OVERLAY_DEFS) {
      const entry = saved[def.id] ?? {};
      params[def.id] = {};
      for (const field of def.fields) {
        const raw = entry[field.key];
        params[def.id][field.key] =
          raw === undefined || raw === null ? field.def : coerceOverlayField(field, raw, true);
      }
    }
    return params;
  }

  let overlayParams = loadOverlayParams();

  function saveOverlayParams() {
    try {
      localStorage.setItem(OVERLAY_PARAMS_KEY, JSON.stringify(overlayParams));
    } catch {
      /* storage is a convenience only */
    }
  }

  function overlayQuery(id) {
    const def = overlayDefinition(id);
    const params = new URLSearchParams();
    const username = overlayUsername();
    if (def.needsUsername && username) params.set("username", username);
    if (TOKEN) params.set("token", TOKEN);
    for (const field of def.fields) {
      const value = overlayParams[id][field.key];
      if (!field.always && value === field.def) continue;
      // Saved live content reaches the overlay from the server, so the URL stays fixed.
      if (state.overlayProfiles[id]?.content?.[field.key] !== undefined) continue;
      params.set(field.key, field.kind === "switch" ? (value ? "1" : "0") : String(value));
    }
    if (id === "scene") {
      params.set("multichat", "1");
      // Each part keeps the options that only live in its own URL.
      for (const [part, key] of Object.entries(SCENE_QUERIES)) {
        const own = new URLSearchParams(overlayQuery(part));
        own.delete("username");
        own.delete("token");
        if (own.get("multichat") === "1") own.delete("multichat");
        if (own.toString()) params.set(key, own.toString());
      }
    }
    // OBS URL stays canonical: appearance is hydrated live, never encoded in the query.
    return params.toString();
  }

  function overlayUrl(id) {
    const def = overlayDefinition(id);
    const query = overlayQuery(id);
    return query ? `${location.origin}${def.path}?${query}` : `${location.origin}${def.path}`;
  }

  function overlayPreviewUrl(id) {
    const url = new URL(overlayUrl(id));
    return url.toString();
  }

  // True when two preview URLs point at the same overlay with the same per-overlay options,
  // differing only in ov_* appearance params (those are pushed live, never via reload).
  function overlayUrlsDifferOnlyInAppearance(a, b) {
    if (!a || !b) return false;
    try {
      const strip = (value) => {
        const url = new URL(value, location.origin);
        const ovKeys = [];
        url.searchParams.forEach((_v, key) => {
          const id = url.pathname.match(/\/overlays\/(\w+)\.html$/)?.[1];
          const live = id && window.afkInspector?.fieldsOf(id).some((f) => f.key === key && !f.url);
          if (key.startsWith("ov_") || live) ovKeys.push(key);
        });
        for (const key of ovKeys) url.searchParams.delete(key);
        return `${url.pathname}?${[...url.searchParams.entries()]
          .sort()
          .map(([k, v]) => `${k}=${v}`)
          .join("&")}`;
      };
      return strip(a) === strip(b);
    } catch {
      return false;
    }
  }

  function refreshOverlayPreview() {
    if (state.view !== "obs") return;
    const frame = $("obs-preview-frame");
    const url = overlayPreviewUrl(state.obsPreviewOverlay);
    // An appearance-only change must not reload the live preview: tokens already arrive via
    // postMessage/settings.update, and reloading would drop in-flight events during tests.
    // Keep the readiness bookkeeping aligned with the URL that would have been loaded.
    if (frame && frame.dataset.loaded === "1" && overlayUrlsDifferOnlyInAppearance(frame.dataset.url, url)) {
      frame.dataset.url = url;
      frame.dataset.readyUrl = url;
      return;
    }
    setOverlayPreviewSrc(url);
  }

  function selectObsPanelTab(tab, options = {}) {
    const tabs = [...document.querySelectorAll("#obs-panel-tabs [data-obs-panel-tab]")];
    const target = tabs.find((button) => button.dataset.obsPanelTab === tab) || tabs[0];
    if (!target) return;
    const name = target.dataset.obsPanelTab;
    tabs.forEach((button) => {
      const active = button === target;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      button.tabIndex = active ? 0 : -1;
    });
    document.querySelectorAll("[data-obs-panel]").forEach((panel) => {
      const active = panel.dataset.obsPanel === name;
      panel.classList.toggle("is-active", active);
      panel.hidden = !active;
    });
    if (options.focus) target.focus();
    target.scrollIntoView({ block: "nearest", inline: "nearest" });
    emitUi("obs-tab", { tab: name });
  }

  function renderSelectedOverlayPanel() {
    const def = overlayDefinition(state.obsPreviewOverlay || "chat");
    if (!def) return;
    const title = $("obs-overlay-title");
    if (title) title.textContent = def.label;
    const note = $("obs-overlay-note");
    if (note) note.textContent = def.description;
    const previewName = $("obs-preview-name");
    if (previewName) previewName.textContent = def.label;
    const appearanceTitle = $("ov-appearance-title");
    if (appearanceTitle) appearanceTitle.textContent = `Apariencia de ${def.label}`;
    const urlNode = $("obs-overlay-url");
    if (urlNode) {
      const url = overlayUrl(def.id);
      urlNode.textContent = url;
      urlNode.title = url;
    }
  }

  function renderOverlayControls() {
    if (!overlayDefinition(state.obsPreviewOverlay || "chat")) return;
    ensureOverlayInspector()?.refresh();
    renderSelectedOverlayPanel();
  }

  // ---------- Overlay Appearance (per-overlay profiles, edited in inspector.js) ----------
  function ensureOverlayInspector() {
    if (overlayInspector || !window.afkInspector || !$("overlay-params")) return overlayInspector;
    overlayInspector = window.afkInspector.create({
      defaults: DEFAULT_OVERLAY_APPEARANCE,
      keys: OVERLAY_APPEARANCE_KEYS,
      contentHost: $("overlay-params"),
      styleHost: $("ov-style"),
      barHost: $("ov-preset-bar"),
      selected: () => state.overlaySelectedAppearance,
      open: (id) => setOverlayPreview(id),
      profile: (id) => state.overlayProfiles[id],
      coerce: (field, value) => coerceOverlayField(field, value, false),
      urlValue: (id, key) => overlayParams[id]?.[key],
      setUrlValue: (id, key, value) => {
        overlayParams[id][key] = value;
        saveOverlayParams();
        scheduleOverlaySync();
      },
      saveStyle: (id, patch) => saveOverlayAppearance(patch, id),
      saveContent: (id, content) => saveOverlayAppearance({ content }, id),
      saveStyles: applyOverlayPreset,
      presets: () => state.overlayPresets,
      savePresets: saveOverlayPreset,
      readPreset: hydrateOverlayPreset,
      platformIcon: platformIconEl,
      toast,
      toastAction,
    });
    return overlayInspector;
  }

  function renderOverlayAppearanceControls() {
    ensureOverlayInspector()?.refresh();
    if (appearanceListenersBound) return;
    appearanceListenersBound = true;

    $("obs-copy-url")?.addEventListener("click", copySelectedOverlayUrl);
    $("obs-overlay-copy")?.addEventListener("click", copySelectedOverlayUrl);
    $("obs-open-url")?.addEventListener("click", openSelectedOverlayUrl);
    $("obs-overlay-open")?.addEventListener("click", openSelectedOverlayUrl);
    document.querySelectorAll("#obs-panel-tabs [data-obs-panel-tab]").forEach((button) => {
      button.addEventListener("click", () => selectObsPanelTab(button.dataset.obsPanelTab));
    });
  }

  function applyAppearancePatch(patch) {
    Object.assign(state.overlayAppearance, sanitizeOverlayAppearancePatch(patch));
    overlayInspector?.refresh();
    scheduleOverlaySync();
  }

  function postAppearanceToPreview(id) {
    try {
      $("obs-preview-frame")?.contentWindow?.postMessage(
        { source: "afklivedesk:appearance", overlay: id, appearance: { ...state.overlayProfiles[id] } },
        location.origin,
      );
    } catch {
      // Cross-origin, ignore
    }
  }

  async function responseErrorMessage(response, fallback) {
    try {
      const body = await response.clone().json();
      const message = body && typeof body.error === "string" ? body.error.trim() : "";
      if (message) return message;
    } catch {
      const text = await response.text().catch(() => "");
      if (text.trim()) return text.trim();
    }
    return `${fallback} (HTTP ${response.status}${response.statusText ? ` ${response.statusText}` : ""})`;
  }

  let lastAppearanceSaveError = "";

  function reportAppearanceSaveError(error) {
    const message = errorMessage(error);
    if (message !== lastAppearanceSaveError) {
      console.error("AfkLiveDesk: overlay appearance save failed:", message);
      lastAppearanceSaveError = message;
    }
    toast(`Error al guardar en servidor: ${message}`, "error", "overlay-appearance-save");
  }

  async function saveOverlayAppearance(patch, selected = state.overlaySelectedAppearance) {
    const cleanPatch = sanitizeOverlayAppearancePatch(patch);
    // Each edit belongs to one overlay, so it never goes into the shared legacy appearance.
    const profilePatch = patch.content ? { ...cleanPatch, content: patch.content } : cleanPatch;
    if (!Object.keys(profilePatch).length) return true;
    try {
      const res = await fetch(withToken("/api/multichat/settings/obs"), {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ overlayProfiles: { [selected]: profilePatch } }),
      });
      if (!res.ok) throw new Error(await responseErrorMessage(res, "Error al guardar la apariencia"));
      const settings = await res.json();
      if (!settings || typeof settings !== "object" || !settings.obs) {
        throw new Error("El servidor respondió sin los ajustes de OBS guardados.");
      }
      state.settings = settings;
      state.overlayProfiles = hydrateOverlayProfiles(settings.obs.appearance, settings.obs.overlayProfiles);
      state.overlayAppearance = { ...state.overlayProfiles[state.overlaySelectedAppearance] };
      lastAppearanceSaveError = "";
      postAppearanceToPreview(selected);
      broadcastAppearanceUpdate({ overlayProfiles: { [selected]: state.overlayProfiles[selected] } });
      scheduleOverlaySync();
      return true;
    } catch (error) {
      reportAppearanceSaveError(error);
      return false;
    }
  }

  async function saveOverlayProfiles(profiles) {
    const res = await fetch(withToken("/api/multichat/settings/obs"), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ overlayProfiles: profiles }),
    });
    if (!res.ok) throw new Error(await responseErrorMessage(res, "Error al guardar los perfiles"));
    const settings = await res.json();
    if (!settings || typeof settings !== "object" || !settings.obs) {
      throw new Error("El servidor respondió sin los ajustes de OBS guardados.");
    }
    state.settings = settings;
  }

  const pendingBroadcast = {};
  function broadcastAppearanceUpdate(patch) {
    Object.assign(pendingBroadcast, patch.overlayProfiles);
    if (state.appearanceBroadcastDebounce) clearTimeout(state.appearanceBroadcastDebounce);
    state.appearanceBroadcastDebounce = setTimeout(() => {
      const overlayProfiles = { ...pendingBroadcast };
      for (const key of Object.keys(pendingBroadcast)) delete pendingBroadcast[key];
      if (!window.BroadcastChannel) return;
      // The profile map travels inside `appearance`, which is what overlays read.
      const channel = new BroadcastChannel("afklivedesk:appearance");
      channel.postMessage({ source: "afklivedesk:appearance", appearance: { overlayProfiles } });
      channel.close();
    }, 50);
  }

  // ---- Overlay Appearance Presets ----
  const PRESETS_STORAGE_KEY = "multichat.overlayPresets";
  const PRESETS_VERSION = 1;

  function hydrateOverlayPreset(preset) {
    if (!preset || typeof preset !== "object") return null;
    const source =
      preset.overlays && typeof preset.overlays === "object"
        ? preset.overlays
        : Object.fromEntries(OVERLAY_LEGACY_KEYS.map((key) => [key, preset]));
    const overlays = {};
    for (const key of OVERLAY_APPEARANCE_KEYS) {
      const clean = sanitizeOverlayAppearancePatch(source[key]);
      if (Object.keys(clean).length) overlays[key] = { ...DEFAULT_OVERLAY_APPEARANCE, ...clean };
    }
    return Object.keys(overlays).length ? { overlays } : null;
  }

  function hydrateOverlayPresets(map) {
    return Object.fromEntries(
      Object.entries(map || {})
        .map(([name, preset]) => [name, hydrateOverlayPreset(preset)])
        .filter(([, preset]) => preset),
    );
  }

  function loadOverlayPresets() {
    const saved = state.settings?.obs?.appearancePresets;
    if (saved) {
      state.overlayPresets = hydrateOverlayPresets(saved);
      return;
    }
    try {
      const parsed = JSON.parse(localStorage.getItem(PRESETS_STORAGE_KEY) || "null");
      if (parsed?.version === PRESETS_VERSION) state.overlayPresets = hydrateOverlayPresets(parsed.presets);
    } catch {
      state.overlayPresets = {};
    }
  }

  function saveOverlayPresetsToStorage() {
    try {
      localStorage.setItem(
        PRESETS_STORAGE_KEY,
        JSON.stringify({
          version: PRESETS_VERSION,
          presets: state.overlayPresets,
          updatedAt: Date.now(),
        }),
      );
    } catch (error) {
      console.warn("No se pudieron guardar presets en localStorage:", error);
    }
  }

  async function saveOverlayPresetsToServer(presets) {
    const res = await fetch(withToken("/api/multichat/settings/obs"), {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ appearancePresets: presets, replaceAppearancePresets: true }),
    });
    if (!res.ok) throw new Error(await responseErrorMessage(res, "Error al guardar los presets"));
    state.settings = await res.json();
  }

  function renderOverlayPresetsDropdown() {
    overlayInspector?.refresh();
  }

  async function applyOverlayPreset(profiles) {
    if (state.presetApplyInFlight) return false; // avoid duplicated requests/notifications on double click
    state.presetApplyInFlight = true;
    try {
      await saveOverlayProfiles(profiles);
      const obs = state.settings.obs;
      state.overlayProfiles = hydrateOverlayProfiles(obs.appearance, obs.overlayProfiles);
      state.overlayAppearance = { ...state.overlayProfiles[state.overlaySelectedAppearance] };
      postAppearanceToPreview(state.overlaySelectedAppearance);
      broadcastAppearanceUpdate({ overlayProfiles: profiles });
      return true;
    } catch (error) {
      reportAppearanceSaveError(error);
      return false;
    } finally {
      state.presetApplyInFlight = false;
    }
  }

  async function saveOverlayPreset(presets) {
    try {
      await saveOverlayPresetsToServer(presets);
    } catch (error) {
      toast(`No se pudieron guardar los presets: ${errorMessage(error)}`, "error", "overlay-presets-save");
      return false;
    }
    state.overlayPresets = hydrateOverlayPresets(state.settings.obs.appearancePresets);
    saveOverlayPresetsToStorage();
    renderOverlayPresetsDropdown();
    return true;
  }

  function initOverlayPresetsUI() {
    loadOverlayPresets();
    renderOverlayPresetsDropdown();
  }

  function copySelectedOverlayUrl() {
    // The single live preview ("Vista previa del overlay") decides which overlay is copied.
    const id = state.obsPreviewOverlay || "chat";
    const url = overlayUrl(id);
    navigator.clipboard
      .writeText(url)
      .then(() => toast("URL completa copiada.", "ok"))
      .catch(() => toast("No se pudo copiar la URL.", "error"));
  }

  function openSelectedOverlayUrl() {
    const id = state.obsPreviewOverlay || "chat";
    openExternal(overlayUrl(id));
  }

  let overlaySyncTimer = null;

  function scheduleOverlaySync() {
    if (overlaySyncTimer) clearTimeout(overlaySyncTimer);
    overlaySyncTimer = setTimeout(() => {
      overlaySyncTimer = null;
      syncOverlayPanel();
    }, 400);
  }

  function syncOverlayPanel() {
    renderSelectedOverlayPanel();
    renderOverlayUrls();
    refreshOverlayPreview();
  }

  // Waiters resolved whenever the preview iframe finishes loading its current document.
  const previewReadyWaiters = new Set();

  function resolvePreviewReady() {
    for (const resolve of previewReadyWaiters) resolve(true);
    previewReadyWaiters.clear();
  }

  /** Resolves once the iframe has loaded `url` (or the current document after a timeout). */
  function waitForOverlayPreviewReady(url, timeoutMs = 3500) {
    const frame = $("obs-preview-frame");
    if (!frame) return Promise.resolve(false);
    const target = url || frame.dataset.url || "";
    const isReady = () => frame.dataset.loaded === "1" && (!target || frame.dataset.readyUrl === target);
    if (isReady()) return Promise.resolve(true);
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        previewReadyWaiters.delete(onReady);
        clearTimeout(timer);
        resolve(value);
      };
      const onReady = () => {
        if (isReady()) finish(true);
      };
      const timer = setTimeout(() => finish(isReady()), timeoutMs);
      previewReadyWaiters.add(onReady);
    });
  }

  function setOverlayPreviewSrc(url) {
    const frame = $("obs-preview-frame");
    if (!frame || frame.dataset.url === url) return;
    frame.dataset.url = url;
    // The new document is not ready until its `load` event fires; clear the old marker so a
    // test event never races the navigation.
    frame.dataset.loaded = "";
    frame.dataset.readyUrl = "";
    // Timer and HUD declare a dark scheme; a mismatch would paint an opaque backdrop.
    frame.style.colorScheme = /\/overlays\/(timer|hud)\.html/.test(url) ? "dark" : "";
    frame.setAttribute("src", url);
    applyPreviewScale();
  }

  function unloadOverlayPreview() {
    const frame = $("obs-preview-frame");
    if (!frame) return;
    frame.dataset.url = "";
    frame.dataset.loaded = "";
    frame.dataset.readyUrl = "";
    if (previewScaleObserver) {
      previewScaleObserver.disconnect();
      previewScaleObserver = undefined;
      previewScaleWatched = false;
    }
    frame.setAttribute("src", "about:blank");
  }

  window.addEventListener("pagehide", unloadOverlayPreview);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      unloadOverlayPreview();
    } else if (state.view === "obs") {
      mountOverlayPreview();
    }
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted && state.view === "obs") mountOverlayPreview();
  });

  let previewScaleObserver;
  let previewScaleWatched = false;
  let applyPreviewScale = () => {};

  // Caja que encierra el contenido visible del overlay, en coordenadas del lienzo.
  function previewContentBox(frame, width, height) {
    let doc;
    try {
      doc = frame.contentDocument;
    } catch {
      return null;
    }
    if (!doc?.body) return null;
    let box = null;
    const visit = (node, depth) => {
      for (const child of node.children) {
        if (["SCRIPT", "STYLE", "LINK", "TEMPLATE"].includes(child.tagName)) continue;
        if (child.matches(".tl-fx-layer, .tl-particle")) continue;
        const rect = child.getBoundingClientRect();
        const style = doc.defaultView.getComputedStyle(child);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) continue;
        const large = rect.width * rect.height > width * height * 0.6;
        if ((large || rect.width === 0 || rect.height === 0) && depth < 6) {
          visit(child, depth + 1);
          continue;
        }
        if (rect.width < 4 || rect.height < 4 || large) continue;
        box = box
          ? {
              left: Math.min(box.left, rect.left),
              top: Math.min(box.top, rect.top),
              right: Math.max(box.right, rect.right),
              bottom: Math.max(box.bottom, rect.bottom),
            }
          : { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom };
      }
    };
    visit(doc.body, 0);
    return box;
  }

  function ensurePreviewScale() {
    if (previewScaleWatched) return;
    const box = $("obs-preview");
    const frame = $("obs-preview-frame");
    if (!box || !frame) return;
    previewScaleWatched = true;
    const apply = (width, height) => {
      if (width <= 0 || height <= 0) return;
      const mode = box.dataset.format || "landscape";
      const hud = state.obsPreviewOverlay === "hud";
      const hudSize = (input, fallback, min) => Math.min(1600, Math.max(min, Number($(input)?.value) || fallback));
      const canvasWidth = hud ? hudSize("hud-width", 420, 280) : mode === "portrait" ? 1080 : OBS_CANVAS_WIDTH;
      const canvasHeight = hud ? hudSize("hud-height", 600, 320) : mode === "portrait" ? 1920 : 1080;
      frame.style.width = `${canvasWidth}px`;
      frame.style.height = `${canvasHeight}px`;
      let scale = Math.min(width / canvasWidth, height / canvasHeight, hud ? 1.25 : Infinity);
      let left = Math.max(0, (width - canvasWidth * scale) / 2);
      let top = Math.max(0, (height - canvasHeight * scale) / 2);
      if (mode === "zoom" && !hud && state.obsPreviewOverlay !== "scene") {
        const content = previewContentBox(frame, canvasWidth, canvasHeight);
        box.dataset.zoomEmpty = content ? "false" : "true";
        if (content) {
          const w = content.right - content.left + 80;
          const h = content.bottom - content.top + 80;
          scale = Math.max(scale, Math.min(1.5, width / w, height / h));
          // Un overlay tan ancho como el lienzo se acerca sobre su lado izquierdo.
          const wide = scale < 0.6 && w > canvasWidth * 0.7 && h < canvasHeight * 0.5;
          if (wide) scale = Math.min(1, height / h);
          const place = (view, size, center) => Math.min(0, Math.max(view - size, view / 2 - center));
          left = wide ? 0 : place(width, canvasWidth * scale, ((content.left + content.right) / 2) * scale);
          top = place(height, canvasHeight * scale, ((content.top + content.bottom) / 2) * scale);
        }
      } else delete box.dataset.zoomEmpty;
      frame.style.setProperty("--scale", String(scale));
      frame.style.left = `${left}px`;
      frame.style.top = `${top}px`;
    };
    applyPreviewScale = () => apply(box.clientWidth, box.clientHeight);
    applyPreviewScale();
    if (typeof ResizeObserver === "undefined") return;
    previewScaleObserver = new ResizeObserver((entries) => {
      for (const entry of entries) apply(entry.contentRect.width, entry.contentRect.height);
    });
    previewScaleObserver.observe(box);
  }

  document.addEventListener("afklivedesk:preview-format", (event) => {
    const box = $("obs-preview");
    if (!box) return;
    box.dataset.format = event.detail?.format || "landscape";
    applyPreviewScale();
    requestAnimationFrame(() => applyPreviewScale());
  });
  // El contenido del overlay aparece y desaparece: el zoom lo sigue mientras está activo.
  setInterval(() => {
    if (state.view === "obs" && $("obs-preview")?.dataset.format === "zoom") applyPreviewScale();
  }, 1000);

  function mountOverlayPreview() {
    ensurePreviewScale();
    const url = overlayPreviewUrl(state.obsPreviewOverlay);
    setOverlayPreviewSrc(url);
    schedulePreviewNudge(state.obsPreviewOverlay, url);
  }

  function setOverlayPreview(id) {
    if (!overlayDefinition(id)) return;
    state.obsPreviewOverlay = id;
    if (OVERLAY_APPEARANCE_KEYS.includes(id)) {
      state.overlaySelectedAppearance = id;
      if (!state.overlayProfiles[id]) {
        state.overlayProfiles[id] = { ...state.overlayAppearance };
      }
      state.overlayAppearance = { ...state.overlayProfiles[id] };
      renderOverlayAppearanceControls();
    }
    // The queue indicator only tracks the alerts overlay; reset it when leaving that tab.
    if (id !== "alerts") setAlertQueueCount(0);
    document.querySelectorAll("#obs-preview-tabs [data-overlay]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.overlay === id);
    });
    renderOverlayControls();
    if (state.view === "obs") {
      const url = overlayPreviewUrl(id);
      setOverlayPreviewSrc(url);
      schedulePreviewNudge(id, url);
    }
  }

  /**
   * While the continuous test is running, a tab switch reloads the iframe and would wait for
   * the next cycle tick. Send one matching event as soon as the new document is subscribed so
   * Chat and Alerts show something immediately.
   */
  function previewNudgePayload(id) {
    const base = { platform: "tiktok", username: "vista_previa", displayName: "Vista previa", live: true };
    if (id === "timer") return { ...base, type: "follow" };
    if (id === "chat" || id === "hud" || id === "scene") return { ...base, type: "chat", message: "Evento de prueba en la vista previa" };
    if (id === "alerts") return { ...base, type: "gift", giftName: "Rose", giftCoins: 1, giftCount: 1 };
    return null;
  }

  function schedulePreviewNudge(id, url) {
    if (!continuousSimTimer) return;
    const payload = previewNudgePayload(id);
    if (!payload) return;
    void waitForOverlayPreviewReady(url).then((ready) => {
      if (!ready || !continuousSimTimer || state.obsPreviewOverlay !== id) return;
      void postMultichatSimulation(payload).catch(() => {
        /* the continuous loop keeps running and reports its own errors */
      });
    });
  }

  function renderOverlayUrls() {
    const list = $("overlay-urls");
    if (!list) return;
    list.replaceChildren();
    for (const def of OBS_OVERLAY_DEFS) {
      const url = overlayUrl(def.id);
      const card = el("article", `overlay-url-card${def.id === state.obsPreviewOverlay ? " is-active" : ""}`);
      const head = el("div", "overlay-url-head");
      head.appendChild(el("strong", "", def.label));
      card.appendChild(head);
      card.appendChild(el("p", "overlay-url-desc", def.description));
      const code = el("code", "", url);
      code.title = url;
      card.appendChild(code);
      const actions = el("div", "overlay-url-actions");
      const copy = el("button", "btn btn-small", "Copiar URL");
      copy.type = "button";
      copy.addEventListener("click", () => {
        navigator.clipboard
          .writeText(url)
          .then(() => toast("URL copiada.", "ok"))
          .catch(() => toast("No se pudo copiar.", "error"));
      });
      const open = el("button", "btn btn-small", "Abrir en navegador");
      open.type = "button";
      open.addEventListener("click", () => openExternal(url));
      const customize = el("button", "btn btn-small", "Personalizar");
      customize.type = "button";
      customize.addEventListener("click", () => {
        setOverlayPreview(def.id);
        selectObsPanelTab("opciones");
        $("obs-overlay-title")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      });
      actions.append(copy, open, customize);
      card.appendChild(actions);
      list.appendChild(card);
    }
  }

  function setOverlayTestStatus(message) {
    const status = $("obs-preview-status");
    if (status) status.textContent = message;
  }

  // ---------- Prueba continua del panel OBS ----------
  // Drives POST /api/multichat/simulate (live pipeline) with a rotating, realistic
  // Spanish catalog: every event runs unified rules, sounds/TTS, points and reaches
  // the overlay previews and any OBS Browser Source over /ws/multichat. No open
  // TikTok session is required.
  const CONTINUOUS_SIM_PLATFORMS = [
    {
      platform: "tiktok",
      users: [
        { username: "sofi_mx", displayName: "Sofía Ramírez" },
        { username: "el_brayan", displayName: "Brayan López" },
        { username: "daniela.cr", displayName: "Daniela Castro" },
      ],
    },
    {
      platform: "twitch",
      users: [
        { username: "pixel_ana", displayName: "AnaPixel" },
        { username: "don_chuy", displayName: "Don Chuy" },
        { username: "la_pau", displayName: "Pau González" },
      ],
    },
    {
      platform: "kick",
      users: [
        { username: "richi_gt", displayName: "Richi GT" },
        { username: "majo_plays", displayName: "Majo Plays" },
        { username: "el_tito", displayName: "El Tito" },
      ],
    },
    {
      platform: "youtube",
      users: [
        { username: "carlos.mx", displayName: "Carlos Méndez" },
        { username: "lucy_vlogs", displayName: "Lucy Vlogs" },
        { username: "jorge_rdz", displayName: "Jorge Rodríguez" },
      ],
    },
  ];
  const CONTINUOUS_SIM_COMMENTS = [
    "¡Qué buen stream!",
    "Saludos desde Monterrey",
    "¿Jugamos otra ronda?",
    "Ese clip fue increíble jajaja",
    "Primera vez por aquí, me quedo",
    "¿Puedes saludar a mi hermana?",
    "La música de fondo está brutal",
    "¡Vamos por el objetivo!",
    "No puedo creer esa jugada",
    "Buenas noches desde Bogotá",
    "¿De qué país nos ves hoy?",
    "Ese regalo se merece un baile",
    "Ya seguí el canal, felicidades",
    "¿Cuánto falta para el sorteo?",
    "El chat está muy tranquilo hoy",
    "¡Dale like para que llegue a la meta!",
    "Me encanta la energía del directo",
    "¿Subes el clip a YouTube?",
    "Saludos a todos los que están viendo",
  ];
  const CONTINUOUS_SIM_GIFTS = [
    { name: "Rose", coins: 1, counts: [1, 2, 3, 5, 10] },
    { name: "Finger Heart", coins: 5, counts: [1, 2, 5] },
    { name: "Perfume", coins: 20, counts: [1, 2, 3] },
    { name: "Doughnut", coins: 30, counts: [1, 2] },
    { name: "Lion", coins: 500, counts: [1, 2] },
    { name: "Galaxy", coins: 1000, counts: [1] },
  ];
  // A 16-step cycle keeps chats landing on all four platforms while gifts,
  // follows, shares, likes and subscriptions fill the gaps.
  const CONTINUOUS_SIM_CYCLE = [
    "chat",
    "gift",
    "follow",
    "share",
    "like",
    "chat",
    "gift",
    "subscribe",
    "chat",
    "like",
    "chat",
    "gift",
    "follow",
    "share",
    "subscribe",
    "chat",
  ];

  let continuousSimTimer = null;
  let continuousSimInFlight = false;
  let continuousSimCount = 0;
  let continuousSimStep = 0;
  let continuousSimLikeTotal = 0;
  let continuousSimLastError = "";
  let continuousSimGeneration = 0;

  function continuousPick(items) {
    return items[Math.floor(Math.random() * items.length)];
  }

  function continuousSimRate() {
    const chatSelect = $("chat-continuous-rate");
    const obsSelect = $("obs-continuous-rate");
    const value = Number(chatSelect?.value || obsSelect?.value);
    return value === 3000 || value === 700 ? value : 1500;
  }

  function continuousSimPayload() {
    const platform = CONTINUOUS_SIM_PLATFORMS[continuousSimStep % CONTINUOUS_SIM_PLATFORMS.length];
    const type = CONTINUOUS_SIM_CYCLE[continuousSimStep % CONTINUOUS_SIM_CYCLE.length];
    const user = continuousPick(platform.users);
    const payload = {
      platform: platform.platform,
      type,
      username: user.username,
      displayName: user.displayName,
      live: true,
    };
    if (type === "chat") {
      payload.message = continuousPick(CONTINUOUS_SIM_COMMENTS);
      if (continuousSimStep % 13 === 0) payload.isModerator = true;
    } else if (type === "gift") {
      const gift = continuousPick(CONTINUOUS_SIM_GIFTS);
      payload.giftName = gift.name;
      payload.giftCoins = gift.coins;
      payload.giftCount = continuousPick(gift.counts);
    } else if (type === "like") {
      const count = 5 + Math.floor(Math.random() * 21);
      continuousSimLikeTotal += count;
      payload.count = count;
      payload.total = continuousSimLikeTotal;
    } else if (type === "subscribe") {
      payload.months = 1 + Math.floor(Math.random() * 12);
    }
    continuousSimStep += 1;
    return payload;
  }

  async function postMultichatSimulation(payload) {
    const result = await api("/api/multichat/simulate", { method: "POST", body: payload });
    if (result?.event) addEvents([result.event]);
    recordRuleActions(result?.actions, true);
    return result;
  }

  function renderContinuousSimulation(running) {
    const toggle = $("obs-continuous-toggle");
    const chatToggle = $("chat-continuous-toggle");
    const indicator = $("obs-continuous-indicator");
    const count = $("obs-continuous-count");
    if (toggle) {
      toggle.textContent = running ? "Detener prueba continua" : "Iniciar prueba continua";
      toggle.setAttribute("aria-pressed", String(running));
      toggle.classList.toggle("is-active", running);
    }
    if (chatToggle) {
      chatToggle.textContent = running ? "Detener prueba" : "Prueba continua";
      chatToggle.setAttribute("aria-pressed", String(running));
      chatToggle.classList.toggle("is-active", running);
    }
    if (indicator) indicator.hidden = !running;
    if (count) count.textContent = String(continuousSimCount);
  }

  async function runContinuousSimTick() {
    if (continuousSimInFlight) return;
    continuousSimInFlight = true;
    const generation = continuousSimGeneration;
    try {
      await postMultichatSimulation(continuousSimPayload());
      if (generation !== continuousSimGeneration) return;
      continuousSimCount += 1;
      continuousSimLastError = "";
      renderContinuousSimulation(true);
    } catch (error) {
      if (generation !== continuousSimGeneration) return;
      const message = `Prueba continua: ${error?.message || error}`;
      if (message !== continuousSimLastError) {
        continuousSimLastError = message;
        setOverlayTestStatus(message);
        toast(message, "error");
      }
    } finally {
      continuousSimInFlight = false;
    }
  }

  function startContinuousSimulation() {
    if (continuousSimTimer) return;
    continuousSimGeneration += 1;
    continuousSimCount = 0;
    continuousSimStep = 0;
    continuousSimLikeTotal = 0;
    continuousSimLastError = "";
    const rate = continuousSimRate();
    renderContinuousSimulation(true);
    setOverlayTestStatus(`Prueba continua activa: un evento cada ${(rate / 1000).toFixed(1)} s.`);
    toast(
      "Prueba continua iniciada: pipeline real (reglas, sonidos/TTS, puntos) hacia los 6 overlays.",
      "ok",
    );
    continuousSimTimer = setInterval(() => void runContinuousSimTick(), rate);
    void waitForOverlayPreviewReady().then(() => {
      if (!continuousSimTimer) return;
      // Give the visible tab an immediate event instead of waiting for a cycle tick that may
      // not match it (Chat only renders chats, Alerts only renders gifts/subs/etc.).
      schedulePreviewNudge(state.obsPreviewOverlay, $("obs-preview-frame")?.dataset.url || "");
      void runContinuousSimTick();
    });
  }

  function stopContinuousSimulation(silent) {
    if (continuousSimTimer) clearInterval(continuousSimTimer);
    continuousSimTimer = null;
    continuousSimGeneration += 1;
    continuousSimInFlight = false;
    renderContinuousSimulation(false);
    if (!silent) {
      setOverlayTestStatus("Prueba continua detenida.");
      toast("Prueba continua detenida.", "ok");
    }
  }

  function setContinuousSimulationRate() {
    if (!continuousSimTimer) return;
    clearInterval(continuousSimTimer);
    continuousSimTimer = setInterval(() => void runContinuousSimTick(), continuousSimRate());
    setOverlayTestStatus(
      `Prueba continua activa: un evento cada ${(continuousSimRate() / 1000).toFixed(1)} s.`,
    );
  }

  async function sendOverlayTestEvent(type) {
    const event = OBS_TEST_EVENTS[type];
    if (!event) return;
    setOverlayTestStatus(`Enviando prueba: ${event.label}…`);
    // Let the preview iframe finish loading and subscribe first, otherwise a reload started by
    // a tab switch can race the event and the canvas stays empty.
    const ready = await waitForOverlayPreviewReady();
    if (!ready) setOverlayTestStatus(`Enviando prueba: ${event.label} (la vista previa aún carga)…`);
    try {
      const result = await api("/api/multichat/simulate", {
        method: "POST",
        body: {
          platform: simTestPlatform(),
          username: OBS_TEST_USER.username,
          displayName: OBS_TEST_USER.displayName,
          live: true,
          ...event.body,
        },
      });
      if (result && result.event) addEvents([result.event]);
      recordRuleActions(result && result.actions, true);
      const matched = result && result.matched ? ` Reglas disparadas: ${result.matched}.` : "";
      setOverlayTestStatus(`Evento de prueba enviado: ${event.label}.${matched}`);
      toast(`${event.label} enviado al pipeline real.${matched}`, "ok");
    } catch (error) {
      const message = `No se pudo enviar la prueba: ${error}`;
      setOverlayTestStatus(message);
      toast(message, "error");
    }
  }

  // ---- Alert controls (saltar actual / vaciar cola) ----
  // The POST broadcasts "overlay.control" to every open alerts overlay (OBS browser
  // sources included). The direct postMessage also drives the local preview iframe
  // instantly, even if the server call is slow.
  async function sendAlertControl(action) {
    const frame = $("obs-preview-frame");
    if (["alerts", "scene"].includes(state.obsPreviewOverlay) && frame && frame.dataset.loaded && frame.contentWindow) {
      try {
        frame.contentWindow.postMessage(
          { source: "afklivedesk:overlay-control", overlay: "alerts", action },
          location.origin,
        );
      } catch {
        /* the server broadcast still reaches the preview */
      }
    }
    try {
      await api("/api/overlays/alerts/control", { method: "POST", body: { action } });
      setOverlayTestStatus(action === "skip" ? "Alerta actual saltada." : "Cola de alertas vaciada.");
    } catch (error) {
      const message = `No se pudo enviar el control de alertas: ${error}`;
      setOverlayTestStatus(message);
      toast(message, "error");
    }
  }

  function setAlertQueueCount(count) {
    state.alertQueue = count;
    document.querySelectorAll("[data-alert-queue]").forEach((badge) => {
      badge.textContent = String(count);
      badge.hidden = count <= 0;
    });
  }

  // Queue indicator reported by the embedded alerts overlay.
  window.addEventListener("message", (event) => {
    if (event.origin !== location.origin) return;
    const data = event.data;
    if (data && data.source === "afklivedesk:alerts" && data.overlay === "alerts") {
      setAlertQueueCount(Number(data.queueLength) || 0);
    }
  });

  // Delegated click handler: works for every "Saltar alerta" / "Saltar todas" button,
  // in the Alertas view and in the OBS Studio preview card alike.
  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-alert-control]");
    if (!button) return;
    const action = button.dataset.alertControl;
    if (action === "skip" || action === "clear") void sendAlertControl(action);
  });

  // ---- Audio y TTS: cola en vivo, ajustes y soundboard ----
  const TTS_PLATFORMS = [
    ["tiktok", "TikTok"],
    ["twitch", "Twitch"],
    ["kick", "Kick"],
    ["youtube", "YouTube"],
  ];

  function renderTtsPanel(status) {
    const badge = $("tts-pending");
    if (!badge) return;
    const tts = status && status.tts ? status.tts : null;
    const pending = tts && Number.isFinite(tts.pendingCount) ? tts.pendingCount : 0;
    badge.textContent = String(pending);
    badge.hidden = pending <= 0;
    badge.title = `${pending} mensaje(s) en cola`;
    const speaking = $("tts-speaking");
    if (speaking) {
      speaking.textContent = !tts
        ? ""
        : tts.muted
          ? "Lectura en pausa."
          : tts.speakingText
            ? `Sonando: «${tts.speakingText}»`
            : pending > 0
              ? "Cola lista."
              : "Sin mensajes ahora.";
    }
    const mute = $("tts-mute");
    if (mute) {
      const muted = tts ? tts.muted === true : false;
      mute.textContent = muted ? "Reanudar" : "Silenciar";
      mute.dataset.ttsControl = muted ? "unmute" : "mute";
    }
    const chatPending = $("chat-tts-pending");
    if (chatPending) {
      chatPending.textContent = String(pending);
      chatPending.hidden = pending <= 0;
    }
    const chatMute = $("chat-tts-mute");
    if (chatMute) {
      const muted = tts ? tts.muted === true : false;
      chatMute.textContent = muted ? "Reanudar TTS" : "Silenciar";
      chatMute.dataset.ttsControl = muted ? "unmute" : "mute";
    }
    const chatStatus = $("chat-tts-status");
    if (chatStatus) {
      chatStatus.textContent = !tts
        ? ""
        : tts.muted
          ? "TTS silenciado"
          : tts.speakingText
            ? "TTS sonando"
            : pending > 0
              ? `${pending} en cola`
              : "";
    }
  }

  async function sendTtsControl(action) {
    try {
      const data = await api("/api/tts/control", { method: "POST", body: { action } });
      if (data && data.state) {
        state.status = { ...state.status, tts: data.state };
        renderTtsPanel(state.status);
      }
    } catch (error) {
      toast(`No se pudo controlar la cola TTS: ${error.message}`, "error");
    }
  }

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-tts-control]");
    if (!button) return;
    const action = button.dataset.ttsControl;
    if (action === "skip" || action === "clear" || action === "mute" || action === "unmute") {
      void sendTtsControl(action);
    }
  });

  function fillTtsSettings() {
    const alertLanguage = $("tts-alert-language");
    if (alertLanguage) alertLanguage.value = state.settings?.alertLanguage === "en" ? "en" : "es-MX";
    const onlySpanish = $("tts-only-spanish");
    if (onlySpanish) onlySpanish.checked = state.settings?.ttsOnlySpanish !== false;
    const tts = state.settings && state.settings.tts ? state.settings.tts : null;
    if (!tts) return;
    const enabled = $("tts-enabled");
    if (enabled) enabled.checked = tts.enabled !== false;
    const maxChars = $("tts-max-chars");
    if (maxChars) maxChars.value = String(tts.policy?.maxChars ?? 180);
    const dedupe = $("tts-dedupe");
    if (dedupe) dedupe.value = String(tts.policy?.dedupeWindowSec ?? 10);
    const rateUser = $("tts-rate-user");
    if (rateUser) rateUser.value = tts.policy?.ratePerUserSec ? String(tts.policy.ratePerUserSec) : "";
    const grid = $("tts-profiles");
    if (!grid) return;
    grid.replaceChildren(
      ...TTS_PLATFORMS.map(([platform, label]) => {
        const profile = (tts.profiles || {})[platform] || {};
        const row = el("div", "tts-profile-row");
        row.dataset.ttsProfile = platform;
        const name = el("span", "tts-profile-name", label);
        const reserved = platform === "kick" || platform === "youtube";
        if (reserved) {
          name.title = "Se aplica cuando el conector de esa plataforma esté activo";
          row.classList.add("is-reserved");
        }
        const voice = el("input", "tts-profile-voice");
        voice.placeholder = "voz (piper:… o nombre)";
        voice.setAttribute("aria-label", `Voz para ${label}`);
        voice.value = profile.voice || "";
        const rate = el("input", "tts-profile-rate");
        rate.type = "number";
        rate.min = "0.5";
        rate.max = "2";
        rate.step = "0.1";
        rate.placeholder = "vel.";
        rate.setAttribute("aria-label", `Velocidad para ${label}`);
        if (profile.rate !== undefined) rate.value = String(profile.rate);
        const volume = el("input", "tts-profile-volume");
        volume.type = "number";
        volume.min = "0";
        volume.max = "1";
        volume.step = "0.05";
        volume.placeholder = "vol.";
        volume.setAttribute("aria-label", `Volumen para ${label}`);
        if (profile.volume !== undefined) volume.value = String(profile.volume);
        row.append(name, voice, rate, volume);
        return row;
      }),
    );
  }

  function collectTtsSettings() {
    const intField = (node, fallback, min, max) => {
      const raw = node && node.value.trim() !== "" ? Number(node.value) : fallback;
      if (!Number.isFinite(raw)) return fallback;
      return Math.min(max, Math.max(min, Math.round(raw)));
    };
    const profiles = {};
    document.querySelectorAll("#tts-profiles [data-tts-profile]").forEach((row) => {
      const voice = row.querySelector(".tts-profile-voice").value.trim();
      const rateRaw = row.querySelector(".tts-profile-rate").value.trim();
      const volumeRaw = row.querySelector(".tts-profile-volume").value.trim();
      const profile = {};
      if (voice) profile.voice = voice;
      if (rateRaw !== "" && Number.isFinite(Number(rateRaw)))
        profile.rate = Math.min(2, Math.max(0.5, Number(rateRaw)));
      if (volumeRaw !== "" && Number.isFinite(Number(volumeRaw)))
        profile.volume = Math.min(1, Math.max(0, Number(volumeRaw)));
      if (Object.keys(profile).length > 0) profiles[row.dataset.ttsProfile] = profile;
    });
    const policy = {
      maxChars: intField($("tts-max-chars"), 180, 20, 600),
      dedupeWindowSec: intField($("tts-dedupe"), 10, 0, 3600),
    };
    const rateUser = intField($("tts-rate-user"), 0, 0, 3600);
    if (rateUser > 0) policy.ratePerUserSec = rateUser;
    return { enabled: $("tts-enabled")?.checked !== false, policy, profiles };
  }

  function collectAlertSettings() {
    return {
      alertLanguage: $("tts-alert-language")?.value === "en" ? "en" : "es-MX",
      ttsOnlySpanish: $("tts-only-spanish")?.checked !== false,
    };
  }

  function wireTtsForm() {
    const form = $("tts-settings-form");
    if (!form) return;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const statusNode = $("tts-settings-status");
      if (statusNode) statusNode.textContent = "Guardando…";
      try {
        await api("/api/multichat/settings/tts", { method: "PUT", body: collectTtsSettings() });
        state.settings = await api("/api/multichat/settings/alerts", {
          method: "PUT",
          body: collectAlertSettings(),
        });
        if (statusNode) statusNode.textContent = "Ajustes guardados.";
        toast("Ajustes de voz y cola TTS guardados.", "ok");
      } catch (error) {
        if (statusNode) statusNode.textContent = "Error al guardar.";
        toast(`Ajustes TTS: ${error.message}`, "error");
      }
    });
  }

  async function loadSoundboardMedia() {
    const select = $("pad-media");
    if (!select) return;
    try {
      const data = await api("/api/media");
      const audio = (Array.isArray(data?.media) ? data.media : []).filter((item) => item.kind === "audio");
      select.replaceChildren(
        new Option("— Desde la biblioteca —", ""),
        ...audio.map((item) => new Option(item.name, item.id)),
      );
    } catch {
      select.replaceChildren(new Option("Biblioteca no disponible", ""));
    }
  }

  async function loadSoundboard() {
    try {
      const data = await api("/api/soundboard");
      soundboardPads = Array.isArray(data?.pads) ? data.pads : [];
    } catch {
      soundboardPads = [];
    }
    renderSoundboard();
  }

  function renderSoundboard() {
    const grid = $("soundboard-grid");
    if (!grid) return;
    if (soundboardPads.length === 0) {
      grid.replaceChildren(el("p", "empty", "Sin pads todavía. Crea uno para disparar tus efectos."));
      return;
    }
    grid.replaceChildren(
      ...soundboardPads.map((pad) => {
        const tile = el("div", "soundboard-tile");
        tile.style.setProperty(
          "--pad-color",
          /^#[0-9a-fA-F]{6}$/.test(pad.color || "") ? pad.color : "#334155",
        );
        const play = el("button", "pad-play");
        play.type = "button";
        play.dataset.padPlay = pad.id;
        play.title = `Reproducir «${pad.label}»`;
        play.append(
          el("span", "pad-label", pad.label),
          el("span", "pad-meta", `${pad.volume}%${pad.shortcut ? ` · ${pad.shortcut}` : ""}`),
        );
        const controls = el("div", "pad-controls");
        const edit = el("button", "pad-edit", spriteIcon("mod-pencil", 12));
        edit.type = "button";
        edit.dataset.padEdit = pad.id;
        edit.title = "Editar pad";
        const remove = el("button", "pad-remove", spriteIcon("mod-trash", 12));
        remove.type = "button";
        remove.dataset.padRemove = pad.id;
        remove.title = "Eliminar pad";
        controls.append(edit, remove);
        tile.append(play, controls);
        return tile;
      }),
    );
  }

  function flashPad(id) {
    const tile = document.querySelector(`[data-pad-play="${CSS.escape(id)}"]`);
    if (!tile) return;
    tile.classList.remove("is-playing");
    void tile.offsetWidth;
    tile.classList.add("is-playing");
    setTimeout(() => tile.classList.remove("is-playing"), 1200);
  }

  async function playPad(id) {
    try {
      await api(`/api/soundboard/${encodeURIComponent(id)}/play`, { method: "POST" });
    } catch (error) {
      toast(`No se pudo reproducir el pad: ${error.message}`, "error");
    }
  }

  let soundboardPads = [];
  let padEditingId = null;
  let padShortcutValue = "";

  function setPadShortcut(value) {
    padShortcutValue = value || "";
    const box = $("pad-shortcut");
    if (box) box.textContent = padShortcutValue || "Sin asignar";
  }

  function openPadForm(pad) {
    padEditingId = pad ? pad.id : null;
    const form = $("soundboard-form");
    if (!form) return;
    form.hidden = false;
    $("pad-label").value = pad ? pad.label : "";
    $("pad-category").value = pad?.category || "";
    $("pad-color").value = /^#[0-9a-fA-F]{6}$/.test(pad?.color || "") ? pad.color : "#334155";
    $("pad-url").value = pad?.url || "";
    const volume = pad ? pad.volume : 80;
    $("pad-volume").value = String(volume);
    $("pad-volume-value").textContent = String(volume);
    setPadShortcut(pad?.shortcut || "");
    void loadSoundboardMedia().then(() => {
      const select = $("pad-media");
      if (select) select.value = pad?.mediaId || "";
    });
    $("pad-label").focus();
  }

  function closePadForm() {
    padEditingId = null;
    setPadShortcut("");
    const form = $("soundboard-form");
    if (form) form.hidden = true;
  }

  // F1-F12 limpios, o Ctrl/Alt/Shift (+otro modificador) con una tecla alfanumérica.
  function comboFromKey(event) {
    const isFunction = /^F(?:[1-9]|1[0-2])$/.test(event.key);
    if (event.metaKey) return null;
    const modifiers = [event.ctrlKey && "Ctrl", event.altKey && "Alt", event.shiftKey && "Shift"].filter(
      Boolean,
    );
    if (modifiers.length > 2) return null;
    if (isFunction && modifiers.length === 0) return event.key;
    if (modifiers.length === 0) return null;
    if (isFunction) return `${modifiers.join("+")}+${event.key}`;
    if (/^[a-zA-Z0-9]$/.test(event.key)) return `${modifiers.join("+")}+${event.key.toUpperCase()}`;
    return null;
  }

  function wireSoundboard() {
    const newButton = $("soundboard-new");
    if (newButton) newButton.addEventListener("click", () => openPadForm(null));
    const cancel = $("pad-cancel");
    if (cancel) cancel.addEventListener("click", closePadForm);
    const volume = $("pad-volume");
    if (volume)
      volume.addEventListener("input", () => {
        $("pad-volume-value").textContent = volume.value;
      });
    const shortcutBox = $("pad-shortcut");
    if (shortcutBox) {
      shortcutBox.addEventListener("keydown", (event) => {
        event.preventDefault();
        if (event.key === "Backspace" || event.key === "Delete" || event.key === "Escape") {
          setPadShortcut("");
          return;
        }
        const combo = comboFromKey(event);
        if (combo) setPadShortcut(combo);
      });
    }
    const form = $("soundboard-form");
    if (form) {
      form.addEventListener("submit", async (event) => {
        event.preventDefault();
        const statusNode = $("pad-status");
        const label = $("pad-label").value.trim();
        const mediaId = $("pad-media").value;
        const url = $("pad-url").value.trim();
        if (!label) {
          if (statusNode) statusNode.textContent = "Falta el nombre.";
          return;
        }
        if (!mediaId && !url) {
          if (statusNode) statusNode.textContent = "Elige un audio o escribe una URL.";
          return;
        }
        const body = {
          label,
          volume: Math.min(100, Math.max(0, Math.round(Number($("pad-volume").value) || 0))),
          color: $("pad-color").value,
        };
        if (mediaId) body.mediaId = mediaId;
        if (url) body.url = url;
        const category = $("pad-category").value.trim();
        if (category) body.category = category;
        if (padShortcutValue) body.shortcut = padShortcutValue;
        if (padEditingId) body.id = padEditingId;
        try {
          await api("/api/soundboard", { method: "POST", body });
          closePadForm();
          await loadSoundboard();
          toast("Pad guardado.", "ok");
        } catch (error) {
          if (statusNode) statusNode.textContent = "No se pudo guardar.";
          toast(`Soundboard: ${error.message}`, "error");
        }
      });
    }
    document.addEventListener("click", (event) => {
      const play = event.target.closest("[data-pad-play]");
      if (play) {
        void playPad(play.dataset.padPlay);
        return;
      }
      const edit = event.target.closest("[data-pad-edit]");
      if (edit) {
        const pad = soundboardPads.find((item) => item.id === edit.dataset.padEdit);
        if (pad) openPadForm(pad);
        return;
      }
      const remove = event.target.closest("[data-pad-remove]");
      if (remove) {
        const id = remove.dataset.padRemove;
        void (async () => {
          try {
            await api(`/api/soundboard/${encodeURIComponent(id)}`, { method: "DELETE" });
            await loadSoundboard();
          } catch (error) {
            toast(`No se pudo eliminar el pad: ${error.message}`, "error");
          }
        })();
      }
    });
    // El dashboard enfocado también dispara los atajos asignados.
    document.addEventListener("keydown", (event) => {
      const combo = comboFromKey(event);
      if (!combo) return;
      const pad = soundboardPads.find((item) => item.shortcut === combo);
      if (!pad) return;
      event.preventDefault();
      void playPad(pad.id);
    });
  }

  (function wireOverlayPanel() {
    const frame = $("obs-preview-frame");
    if (frame) {
      frame.addEventListener("load", () => {
        frame.dataset.loaded = "1";
        frame.dataset.readyUrl = frame.dataset.url || "";
        resolvePreviewReady();
      });
    }
    const tabs = $("obs-preview-tabs");
    if (tabs) {
      tabs.addEventListener("click", (event) => {
        const button = event.target.closest("[data-overlay]");
        if (button) setOverlayPreview(button.dataset.overlay);
      });
    }
    const continuousToggle = $("obs-continuous-toggle");
    if (continuousToggle) {
      continuousToggle.addEventListener("click", () => {
        if (continuousSimTimer) stopContinuousSimulation(false);
        else startContinuousSimulation();
      });
    }
    const continuousRate = $("obs-continuous-rate");
    if (continuousRate) continuousRate.addEventListener("change", setContinuousSimulationRate);
    const chatContinuous = $("chat-continuous-toggle");
    if (chatContinuous) {
      chatContinuous.addEventListener("click", () => {
        if (continuousSimTimer) stopContinuousSimulation(false);
        else startContinuousSimulation();
      });
    }
    const chatRate = $("chat-continuous-rate");
    if (chatRate) {
      chatRate.addEventListener("change", () => {
        if (continuousRate) continuousRate.value = chatRate.value;
        setContinuousSimulationRate();
      });
    }
    if (continuousRate && chatRate) {
      continuousRate.addEventListener("change", () => {
        chatRate.value = continuousRate.value;
      });
    }
    window.addEventListener("pagehide", () => stopContinuousSimulation(true));
    const toggle = $("obs-test-toggle");
    const menu = $("obs-test-menu");
    if (!toggle || !menu) return;
    const setMenuOpen = (open) => {
      menu.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) {
        const first = menu.querySelector(".menu-item");
        if (first) first.focus();
      }
    };
    toggle.addEventListener("click", () => setMenuOpen(menu.hidden));
    menu.addEventListener("click", (event) => {
      const item = event.target.closest("[data-test-event]");
      if (!item) return;
      setMenuOpen(false);
      void sendOverlayTestEvent(item.dataset.testEvent);
    });
    menu.addEventListener("keydown", (event) => {
      const items = [...menu.querySelectorAll(".menu-item")];
      const index = items.indexOf(document.activeElement);
      if (event.key === "ArrowDown") {
        event.preventDefault();
        items[(index + 1) % items.length]?.focus();
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        items[(index - 1 + items.length) % items.length]?.focus();
      } else if (event.key === "Escape") {
        setMenuOpen(false);
        toggle.focus();
      }
    });
    document.addEventListener("pointerdown", (event) => {
      if (menu.hidden) return;
      if (!event.target.closest(".menu-wrap")) setMenuOpen(false);
    });
    document.addEventListener("focusout", () => {
      if (menu.hidden) return;
      requestAnimationFrame(() => {
        if (!menu.contains(document.activeElement) && document.activeElement !== toggle) setMenuOpen(false);
      });
    });
  })();

  function renderOverlayLinks() {
    renderSelectedOverlayPanel();
    renderOverlayUrls();
    refreshOverlayPreview();
    const audio = $("audio-links");
    if (audio) {
      audio.replaceChildren();
      for (const [label, url] of [
        ["Reproductor de audio", `${location.origin}/app/audio-player.html${TOKEN ? `?token=${encodeURIComponent(TOKEN)}` : ""}`],
        ["Alertas visuales", overlayUrl("alerts")],
      ]) {
        const row = el("div", "url-row");
        row.appendChild(el("span", "label", label));
        const code = el("code", "", url);
        code.title = url;
        const copy = el("button", "btn btn-small", "Copiar");
        copy.type = "button";
        copy.setAttribute("aria-label", `Copiar URL: ${label}`);
        copy.addEventListener("click", () => {
          navigator.clipboard
            .writeText(url)
            .then(() => toast("URL copiada.", "ok"))
            .catch(() => toast("No se pudo copiar.", "error"));
        });
        row.append(code, copy);
        if (label === "Alertas visuales") {
          const open = el("a", "btn btn-small", "Abrir");
          open.href = url;
          open.target = "_blank";
          open.rel = "noopener";
          open.setAttribute("aria-label", "Abrir overlay de alertas");
          row.appendChild(open);
        }
        audio.appendChild(row);
      }
    }
  }

  $("download-settings").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(state.settings || {}, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "afklivedesk-multichat-settings.json";
    anchor.click();
    URL.revokeObjectURL(url);
  });

  // ---------- Backup (.zip) ----------
  function setBackupNote(status, text) {
    const node = $("backup-note");
    if (!node) return;
    node.hidden = !text;
    node.dataset.state = status || "";
    node.textContent = text || "";
  }

  const BACKUP_HISTORY_KEY = "afklivedesk.lastBackup";
  function updateBackupLocationHint(filename, timestamp = Date.now()) {
    const node = $("backup-location-hint");
    const safeName = String(filename ?? "")
      .split(/[\\/]/)
      .pop()
      .slice(0, 200);
    if (!node || !safeName) return;
    node.textContent = `Último archivo de respaldo: ${safeName} · ${new Date(timestamp).toLocaleString("es-MX")}. La ruta absoluta se oculta por privacidad.`;
    try {
      localStorage.setItem(BACKUP_HISTORY_KEY, JSON.stringify({ filename: safeName, timestamp }));
    } catch {
      // The current page still shows this backup even if browser storage is unavailable.
    }
  }

  try {
    const previousBackup = JSON.parse(localStorage.getItem(BACKUP_HISTORY_KEY) || "null");
    if (
      previousBackup &&
      typeof previousBackup.filename === "string" &&
      Number.isFinite(previousBackup.timestamp)
    ) {
      updateBackupLocationHint(previousBackup.filename, previousBackup.timestamp);
    }
  } catch {
    // Keep the privacy-safe empty hint when local storage is unavailable or malformed.
  }

  $("backup-export").addEventListener("click", async () => {
    const button = $("backup-export");
    button.disabled = true;
    setBackupNote("saving", "Empaquetando configuración, audios y datos…");
    try {
      const response = await fetch(withToken("/api/backup/export"), { cache: "no-store" });
      if (!response.ok) {
        let message = `Error ${response.status}`;
        try {
          message = (await response.json()).error || message;
        } catch {
          /* respuesta no JSON */
        }
        throw new Error(message);
      }
      const disposition = response.headers.get("content-disposition") || "";
      const match = disposition.match(/filename="?([^";]+)"?/);
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = match ? match[1] : "afklivedesk-backup.zip";
      anchor.click();
      URL.revokeObjectURL(url);
      setBackupNote("saved", `Respaldo descargado como ${anchor.download}.`);
      updateBackupLocationHint(anchor.download);
      toast("Respaldo exportado.", "ok");
    } catch (error) {
      setBackupNote("error", errorMessage(error));
      toast(`No se pudo exportar el respaldo: ${errorMessage(error)}`, "error");
    } finally {
      button.disabled = false;
    }
  });

  $("backup-import").addEventListener("click", () => $("backup-file").click());

  $("backup-file").addEventListener("change", async (event) => {
    const file = event.target.files && event.target.files[0];
    event.target.value = "";
    if (!file) return;
    const ok = await window.afkConfirm({
      title: "Restaurar respaldo",
      message:
        `Vas a restaurar el respaldo «${file.name}». Se reemplazarán ajustes, reglas, contadores, soundboard, ` +
        "puntos y audios. El estado actual queda guardado primero en una " +
        "copia de seguridad en el servidor.",
      confirmLabel: "Restaurar respaldo",
      danger: true,
    });
    if (!ok) return;
    const button = $("backup-import");
    button.disabled = true;
    setBackupNote("saving", "Validando y restaurando el respaldo…");
    try {
      const bytes = await file.arrayBuffer();
      const response = await fetch(withToken("/api/backup/import"), {
        method: "POST",
        headers: { "content-type": "application/zip" },
        body: bytes,
        cache: "no-store",
      });
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) {
        throw new Error((data && data.error) || `Error ${response.status}`);
      }
      const restored = Array.isArray(data.files) ? data.files.length : (data.restored ?? 0);
      await Promise.all([loadSettings(), loadStatus(), loadHistory()]);
      setBackupNote(
        "saved",
        data.reloadError
          ? `${restored} archivos restaurados. ${data.reloadError}`
          : `${restored} archivos restaurados y recargados en caliente.`,
      );
      updateBackupLocationHint(file.name);
      toast(`Respaldo restaurado (${restored} archivos).`, "ok");
    } catch (error) {
      setBackupNote("error", errorMessage(error));
      toast(`No se pudo importar el respaldo: ${errorMessage(error)}`, "error");
    } finally {
      button.disabled = false;
    }
  });

  const updateMb = (bytes) => `${(Math.max(0, Number(bytes) || 0) / 1048576).toFixed(1)} MB`;
  const updateDate = (iso) => {
    if (!iso) return "";
    const date = new Date(iso);
    return Number.isNaN(date.getTime())
      ? ""
      : date.toLocaleDateString("es-MX", { day: "numeric", month: "long", year: "numeric" });
  };
  const updateDateTime = (timestamp) => {
    if (!timestamp) return "Sin consultas en esta sesión";
    return new Date(timestamp).toLocaleString("es-MX", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  };

  function stopUpdatesPoll() {
    if (state.updatesPollTimer) {
      clearInterval(state.updatesPollTimer);
      state.updatesPollTimer = null;
    }
  }

  async function renderUpdates() {
    const panel = $("updates-panel");
    stopUpdatesPoll();
    panel.replaceChildren();

    const PUBLISHER = "vxnez";
    const CHANNEL_LABEL = { stable: "Estable", canary: "Canary" };
    let lastDownload = null;
    let installedVersion = state.serverVersion || "";
    const lastChecks = { stable: null, canary: null };

    const facts = el("dl", "update-facts");
    const versionValue = el("dd", "", installedVersion ? labelInstalled(installedVersion) : "Consultando…");
    const channelValue = el("dd", "", installedChannelText(installedVersion));
    const publisherValue = el("dd");
    const publisherLink = el("a", "", PUBLISHER);
    publisherLink.href = `https://github.com/${PUBLISHER}`;
    publisherLink.target = "_blank";
    publisherLink.rel = "noreferrer";
    publisherValue.append(publisherLink);
    const followedValue = el("dd", "", followedChannel() === "canary" ? "Canary" : "Estable");
    facts.append(
      fact("Versión instalada", versionValue),
      fact("Canal de la instalación", channelValue),
      fact("Cuenta que publica", publisherValue),
      fact("Canal que sigues", followedValue),
    );

    const controls = el("div", "update-controls");
    const checkMeta = el("p", "update-meta", `Última consulta: ${updateDateTime(state.lastUpdateCheckAt)}`);
    const checkButton = el("button", "btn btn-small", "Buscar en ambos canales");
    checkButton.type = "button";
    controls.append(checkMeta, checkButton);

    const switchHost = el("div", "update-switch");
    const progress = el("div", "update-progress");
    progress.hidden = true;
    const progressFill = el("span", "update-progress-fill");
    const progressText = el("span", "update-progress-text", "");
    progress.append(progressFill, progressText);
    const result = el("div", "update-result");
    const compare = el("div", "rd-channels");
    panel.append(el("div", "rd-update-head", facts, controls), progress, result, compare, switchHost);
    paintChannels();

    function fact(label, value) {
      const item = el("div");
      item.append(el("dt", "", label), value);
      return item;
    }

    function followedChannel() {
      return state.settings && state.settings.updateChannel === "canary" ? "canary" : "stable";
    }

    function channelOfVersion(version) {
      const text = String(version || "")
        .trim()
        .replace(/^v/i, "");
      if (/^canary-/i.test(text)) return "canary";
      if (/^stable-/i.test(text)) return "stable";
      return "";
    }

    function labelInstalled(version) {
      const text = String(version || "").trim();
      if (!text) return "";
      if (/^v\d/i.test(text) || /^canary-/i.test(text) || /^stable-/i.test(text)) return text;
      return `v${text}`;
    }

    function installedChannelText(version) {
      const text = String(version || "").trim();
      if (!text) return "Consultando…";
      const found = channelOfVersion(text);
      if (found) return CHANNEL_LABEL[found];
      return `La versión ${labelInstalled(text)} no indica un canal`;
    }

    function paintInstalled(version) {
      if (!version) return;
      installedVersion = version;
      versionValue.textContent = labelInstalled(version);
      channelValue.textContent = installedChannelText(version);
    }

    function channelHasRelease(check) {
      return Boolean(check && check.latestTag && !(check.error && !check.latestTag));
    }

    function paintSwitch() {
      switchHost.replaceChildren();
      const installed = channelOfVersion(installedVersion);
      const notes = [];
      if (!lastChecks.stable && !lastChecks.canary) return;

      if (installed === "canary") {
        notes.unshift(
          channelHasRelease(lastChecks.stable)
            ? "Esta instalación es Canary. Puedes cambiar a Estable " +
                "porque ese canal tiene una versión publicada."
            : "Esta instalación es Canary. El cambio a Estable queda bloqueado " +
                "mientras ese canal no tenga una versión publicada.",
        );
      } else if (installed === "stable") {
        notes.unshift(
          channelHasRelease(lastChecks.canary)
            ? "Esta instalación es Estable. Puedes cambiar a Canary " +
                "porque ese canal tiene una versión publicada."
            : "Esta instalación es Estable. El cambio a Canary queda bloqueado " +
                "mientras ese canal no tenga una versión publicada.",
        );
      } else if (installedVersion) {
        notes.unshift(
          "La versión instalada no dice si pertenece a Estable o Canary. " +
            "Puedes seguir un canal solo si ese canal tiene una versión publicada.",
        );
      }

      for (const note of notes) switchHost.append(el("p", "card-note", note));
    }

    async function saveFollowedChannel(next, announce) {
      const data = await api("/api/updates/channel", { method: "PUT", body: { channel: next } });
      const saved = data.updateChannel === "canary" ? "canary" : "stable";
      if (state.settings) state.settings.updateChannel = saved;
      followedValue.textContent = CHANNEL_LABEL[saved];
      paintSwitch();
      paintChannels();
      if (announce) toast(`Canal de actualizaciones: ${CHANNEL_LABEL[saved]}.`, "ok");
      return saved;
    }

    async function followChannel(target, button) {
      button.disabled = true;
      try {
        await saveFollowedChannel(target, true);
      } catch (error) {
        button.disabled = false;
        toast(`No se pudo guardar el canal: ${errorMessage(error)}`, "error");
      }
    }

    // Las etiquetas llevan la fecha: canary-AAAAMMDD-slug-HHMM.
    function releaseDate(check) {
      if (check.publishedAt) return updateDate(check.publishedAt);
      const match = /^(?:canary|stable)-(\d{4})(\d{2})(\d{2})/.exec(check.latestTag || "");
      return match ? updateDate(`${match[1]}-${match[2]}-${match[3]}T12:00:00`) : "";
    }

    function paintChannels(loading = false) {
      const purpose = {
        stable: "Versiones revisadas. Recomendado para transmitir a diario.",
        canary: "Novedades antes que nadie. Puede incluir cambios en prueba.",
      };
      compare.replaceChildren();
      syncUpdateDot(lastChecks[followedChannel()]);
      for (const name of ["stable", "canary"]) {
        const check = lastChecks[name];
        const label = CHANNEL_LABEL[name];
        const followed = followedChannel() === name;
        const card = el("article", "rd-channel");
        card.dataset.channel = name;
        card.dataset.followed = String(followed);
        const head = el("header", "rd-channel-head", el("h3", "", label));
        if (followed) head.append(el("span", "rd-badge", "Sigues este canal"));
        if (channelOfVersion(installedVersion) === name) head.append(el("span", "rd-badge is-quiet", "Instalado"));
        card.append(head, el("p", "rd-channel-purpose", purpose[name]));
        const body = el("div", "rd-channel-body");
        if (!check) {
          body.append(
            el("p", "card-note", loading ? "Consultando GitHub…" : "Pulsa «Buscar en ambos canales» para comparar."),
          );
        } else {
          const date = releaseDate(check);
          body.append(
            el("strong", "rd-channel-version", check.latestTag ? labelVersion(check.latestTag) : "Sin versión"),
          );
          if (date) body.append(el("p", "update-meta", `Publicada el ${date}`));
          body.append(channelCard(check));
        }
        card.append(body);
        const foot = el("footer", "rd-channel-foot");
        if (followed) {
          foot.append(el("span", "rd-channel-current", spriteIcon("mod-check", 14), "Canal activo"));
        } else {
          const button = el("button", "btn btn-small", `Cambiar a ${label}`);
          button.type = "button";
          button.disabled = loading || (Boolean(check) && !channelHasRelease(check));
          button.addEventListener("click", () => void followChannel(name, button));
          foot.append(button);
          if (check && !channelHasRelease(check))
            foot.append(el("span", "card-note", `El canal ${label} no tiene una versión publicada.`));
        }
        card.append(foot);
        compare.append(card);
      }
    }

    function showCard(node) {
      result.replaceChildren(node);
    }

    /**
     * The first click can fail because the network hiccups, GitHub rate-limits the
     * request or the sidecar is still warming up. Every action retries a couple of times
     * before it gives up, so the panel works on the first try.
     */
    async function withRetry(action, attempts = 2, delayMs = 600) {
      let lastError;
      for (let attempt = 0; attempt <= attempts; attempt++) {
        try {
          return await action();
        } catch (error) {
          lastError = error;
          if (attempt < attempts) {
            await new Promise((resolve) => setTimeout(resolve, delayMs * (attempt + 1)));
          }
        }
      }
      throw lastError;
    }

    function setProgress(active, percent = 0, text = "") {
      progress.hidden = !active;
      progressFill.style.width = `${Math.max(0, Math.min(100, Math.round(percent)))}%`;
      progressText.textContent = text;
    }

    function checksumSummary(download) {
      return download.checksumVerified
        ? `SHA-256 verificado: ${download.sha256}`
        : `SHA-256 calculado: ${download.sha256}. GitHub no publicó un checksum para comparar.`;
    }

    /** Abre la carpeta temporal con el instalador ya descargado, resaltando el archivo. */
    async function openInstallerFolder(button, filePath) {
      const bridge = window.afklivedeskDesktop;
      const original = button.textContent;
      button.disabled = true;
      button.textContent = "Abriendo…";
      try {
        if (bridge && typeof bridge.openInstallerFolder === "function") {
          await bridge.openInstallerFolder(filePath);
          toast("Carpeta del instalador abierta en el explorador.", "ok");
        } else if (bridge && typeof bridge.openExternal === "function") {
          bridge.openExternal(`file:///${String(filePath).replace(/\\/g, "/")}`);
        } else {
          throw new Error("esta vista no tiene acceso al sistema de archivos");
        }
      } catch (error) {
        toast(`No se pudo abrir la carpeta: ${errorMessage(error)}`, "error");
      } finally {
        button.disabled = false;
        button.textContent = original;
      }
    }

    function offerInstall(buttonHost) {
      const bridge = window.afklivedeskDesktop;
      if (bridge && typeof bridge.installUpdatePackage === "function" && lastDownload) {
        const wrapper = el("div", "update-install-actions");
        const install = el("button", "btn btn-primary", "Instalar ahora");
        install.type = "button";
        install.addEventListener("click", async () => {
          install.disabled = true;
          openFolderBtn.disabled = true;
          install.textContent = "Iniciando instalador…";
          try {
            await withRetry(() => bridge.installUpdatePackage(lastDownload.filePath), 1, 800);
            toast("Instalador iniciado. La aplicación se cerrará en unos segundos.", "ok");
          } catch (error) {
            install.disabled = false;
            openFolderBtn.disabled = false;
            install.textContent = "Instalar ahora";
            toast(`No se pudo iniciar el instalador: ${errorMessage(error)}`, "error");
          }
        });
        const openFolderBtn = el("button", "btn btn-small", "Abrir carpeta");
        openFolderBtn.type = "button";
        openFolderBtn.addEventListener(
          "click",
          () => void openInstallerFolder(openFolderBtn, lastDownload.filePath),
        );
        wrapper.append(install, openFolderBtn);
        wrapper.append(el("span", "card-note", "Se cerrará la aplicación al instalar."));
        buttonHost.append(wrapper);
      } else if (lastDownload) {
        const wrapper = el("div", "update-install-actions");
        const openFolderBtn = el("button", "btn btn-small btn-primary", "Abrir carpeta del instalador");
        openFolderBtn.type = "button";
        openFolderBtn.addEventListener(
          "click",
          () => void openInstallerFolder(openFolderBtn, lastDownload.filePath),
        );
        wrapper.append(openFolderBtn);
        wrapper.append(
          el(
            "span",
            "card-note",
            `Instalador descargado: ${lastDownload.filePath}. Ejecútalo manualmente para actualizar. ` +
              "Instalar ahora solo está disponible en la app de escritorio.",
          ),
        );
        buttonHost.append(wrapper);
      }
    }

    function pollInstallStatus(startButton) {
      setProgress(true, 0, "Preparando descarga…");
      startButton.disabled = true;
      stopUpdatesPoll();
      // El servidor pasa por "checking"/"idle" mientras valida la versión antes de
      // descargar: son estados pendientes, no errores. Solo se rinde tras el plazo.
      const deadline = Date.now() + 120_000;
      let failures = 0;
      let lastStatus = "";
      const finishError = (text) => {
        stopUpdatesPoll();
        setProgress(false);
        showCard(el("div", "update-card update-error", text));
        startButton.disabled = false;
      };
      const tick = async () => {
        let s;
        try {
          s = await api("/api/updates/status");
          failures = 0;
        } catch {
          failures += 1;
          if (failures >= 3) finishError("Sin respuesta del servidor local al consultar la descarga.");
          return;
        }
        if (s.status === "downloading") {
          lastStatus = "downloading";
          setProgress(
            true,
            s.percent ?? 0,
            `Descargando ${s.assetName}… ${Math.round(s.percent ?? 0)}% · ${updateMb(s.receivedBytes)} de ${updateMb(s.totalBytes)}`,
          );
          return;
        }
        if (s.status === "downloaded") {
          lastDownload = s;
          stopUpdatesPoll();
          setProgress(
            true,
            100,
            `Instalador listo: ${s.assetName} (${updateMb(s.size)}) · ${s.checksumVerified ? "checksum verificado" : "checksum no publicado"}`,
          );
          const card = el("div", "update-card update-available");
          const host = el("div", "card-actions wrap");
          const checksum = el("p", "update-checksum", checksumSummary(s));
          checksum.title = s.sha256;
          card.append(el("strong", "", `Descarga completa (${s.tag})`), checksum, host);
          showCard(card);
          offerInstall(host);
          return;
        }
        if (s.status === "error") {
          finishError(
            `Error al ${s.phase === "download" ? "descargar" : "comprobar"}: ${s.message ?? "desconocido"}`,
          );
          return;
        }
        if (s.status === "checking" || s.status === "idle" || lastStatus === "downloading") {
          if (Date.now() > deadline) {
            finishError(
              "La descarga no arrancó a tiempo. Vuelve a buscar actualizaciones e inténtalo otra vez.",
            );
            return;
          }
          setProgress(
            true,
            0,
            s.status === "checking" ? "Comprobando la última versión en GitHub…" : "Preparando descarga…",
          );
          return;
        }
        finishError(`Estado de descarga desconocido: ${s.status ?? "desconocido"}`);
      };
      state.updatesPollTimer = setInterval(tick, 1000);
      tick();
    }

    /** Muestra una versión sin anteponer `v` cuando ya lleva prefijo (`v0.6.0`, `canary-...` o `stable-...`). */
    function labelVersion(value) {
      return labelInstalled(value);
    }

    function channelCard(r) {
      const label = CHANNEL_LABEL[r.channel] || r.channel;
      if (r.error && (!r.latestTag || !r.available)) {
        const card = el("div", "update-card update-error");
        card.append(el("strong", "", "No se pudo comprobar"), el("p", "", r.error));
        return card;
      }
      if (!r.available) {
        const card = el("div", "update-card update-latest");
        const head = el("div", "update-latest-head");
        head.append(
          el("span", "update-latest-icon", spriteIcon("mod-check", 12)),
          el("strong", "", r.latestTag ? "Al día con la versión publicada" : "Sin publicaciones"),
        );
        card.append(head);
        if (!r.latestTag) card.append(el("p", "card-note", `El canal ${label} aún no tiene versiones publicadas.`));
        return card;
      }
      const card = el("div", "update-card update-available");
      const title = el("div", "update-card-title");
      title.append(el("strong", "", "Nueva versión disponible"));
      if (r.latestTitle && r.latestTitle !== r.latestTag) title.append(el("span", "card-note", r.latestTitle));
      card.append(title);
      if (r.notes) {
        const notes = el("div", "update-notes");
        for (const line of String(r.notes).split(/\r?\n/).slice(0, 120)) notes.append(el("p", "", line));
        card.append(notes);
      }
      if (r.assetName) {
        card.append(
          el(
            "p",
            "card-note",
            `Instalador: ${r.assetName}${r.assetSize ? ` (${updateMb(r.assetSize)})` : ""} · desde tu versión ${r.currentVersion}`,
          ),
        );
        card.append(
          el(
            "p",
            "update-checksum",
            r.expectedSha256
              ? "SHA-256 publicado por GitHub; se verificará antes de habilitar la instalación."
              : "GitHub no publicó un SHA-256; se calculará la huella, pero no se podrá comparar.",
          ),
        );
      }
      if (r.source)
        card.append(
          el(
            "p",
            "update-meta",
            `Origen de la publicación: ${r.source === "gh" ? "GitHub CLI" : "GitHub API"}.`,
          ),
        );
      const actions = el("div", "card-actions wrap");
      const start = el("button", "btn btn-small btn-primary", `Descargar actualización de ${label}`);
      start.type = "button";
      start.addEventListener("click", async () => {
        start.disabled = true;
        try {
          await withRetry(
            () => api(`/api/updates/install?channel=${encodeURIComponent(r.channel)}`, { method: "POST" }),
            1,
            800,
          );
          pollInstallStatus(start);
        } catch (error) {
          if (error.status === 409) {
            pollInstallStatus(start);
            return;
          }
          start.disabled = false;
          toast(`No se pudo iniciar la descarga: ${errorMessage(error)}`, "error");
        }
      });
      actions.append(start);
      if (!window.afklivedeskDesktop) {
        actions.append(
          el(
            "span",
            "card-note",
            "La descarga funciona en el navegador. Instalar ahora pide la app de escritorio.",
          ),
        );
      }
      card.append(actions);
      return card;
    }

    function renderBothChecks() {
      lastDownload = null;
      setProgress(false);
      result.replaceChildren();
      paintChannels();
      paintSwitch();
    }

    async function checkBothChannels() {
      checkButton.disabled = true;
      result.replaceChildren();
      paintChannels(true);
      try {
        // El servidor rechaza una segunda comprobación mientras la primera sigue abierta.
        lastChecks.stable = await withRetry(() => api("/api/updates/check?channel=stable"));
        lastChecks.canary = await withRetry(() => api("/api/updates/check?channel=canary"));
        paintInstalled(
          lastChecks.stable.currentVersion || lastChecks.canary.currentVersion || installedVersion,
        );
        state.lastUpdateCheckAt = Date.now();
        renderBothChecks();
      } catch (error) {
        state.lastUpdateCheckAt = Date.now();
        paintChannels();
        showCard(
          el("div", "update-card update-error", `No se pudo contactar el servidor: ${errorMessage(error)}`),
        );
      } finally {
        checkMeta.textContent = `Última consulta: ${updateDateTime(state.lastUpdateCheckAt)}`;
        checkButton.disabled = false;
      }
    }

    checkButton.addEventListener("click", () => void checkBothChannels());

    // Al abrir el panel se retoma una descarga en curso: el servidor conserva el estado,
    // así que no hay que obligar al usuario a volver a pulsar nada.
    try {
      const current = await api("/api/updates/status");
      if (current.status === "downloaded") {
        lastDownload = current;
        setProgress(
          true,
          100,
          `Instalador listo: ${current.assetName} (${updateMb(current.size)}) · ${current.checksumVerified ? "checksum verificado" : "checksum no publicado"}`,
        );
        const card = el("div", "update-card update-available");
        const host = el("div", "card-actions wrap");
        const checksum = el("p", "update-checksum", checksumSummary(current));
        checksum.title = current.sha256;
        card.append(el("strong", "", `Descarga completa (${current.tag})`), checksum, host);
        showCard(card);
        offerInstall(host);
        return;
      }
      if (current.status === "downloading" || current.status === "checking") {
        pollInstallStatus(checkButton);
        return;
      }
      if (current.status === "error") {
        showCard(
          el(
            "div",
            "update-card update-error",
            `Descarga anterior fallida: ${current.message ?? "error desconocido"}. Vuelve a buscar actualizaciones.`,
          ),
        );
        return;
      }
    } catch {
      // Sin respuesta del estado: la consulta de canales dará el error real.
    }
    await checkBothChannels();
  }

  // ---------- HUD flotante (overlay transparente) ----------
  // La configuración vive en el shell de escritorio (`hud-config.json`) y se gestiona con
  // los comandos `hud_get_config`, `hud_save_config`, `hud_refresh`, `hud_restart` y
  // `hud_reset_defaults`.
  const HUD_FILTER_KEYS = [
    "platforms",
    "viewers",
    "likes",
    "chat",
    "gifts",
    "follows",
    "subscriptions",
    "shares",
    "special",
  ];
  const HUD_PRESET_KEYS = ["topleft", "topright", "bottomleft", "bottomright"];
  const HUD_CODE_TABS = ["html", "css", "js"];
  let hudConfig = null;
  let hudHelpersPromise = null;
  // Valores de geometría con los que se rellenó el formulario por última vez. Sirve para
  // distinguir un campo editado a mano de uno que solo quedó desactualizado porque el
  // usuario redimensionó la ventana del HUD desde el propio overlay o desde Windows.
  let hudGeometryBaseline = {};

  function hudInvoke(command, args) {
    if (!IS_DESKTOP_APP)
      throw new Error("El HUD flotante solo se puede configurar desde la app de escritorio.");
    return window.__afklivedeskTauri.invoke(command, args);
  }

  // Los helpers compartidos viven en el bundle del cliente (`/afklivedesk.js`). Si el bundle
  // no está disponible se usan las alternativas locales de abajo.
  function loadHudHelpers() {
    if (!hudHelpersPromise) {
      hudHelpersPromise = import("/afklivedesk.js")
        .then((mod) => ({
          positionForPreset: typeof mod.hudPositionForPreset === "function" ? mod.hudPositionForPreset : null,
          baseTemplate:
            mod.HUD_BASE_TEMPLATE && typeof mod.HUD_BASE_TEMPLATE === "object" ? mod.HUD_BASE_TEMPLATE : null,
        }))
        .catch(() => ({ positionForPreset: null, baseTemplate: null }));
    }
    return hudHelpersPromise;
  }

  function hudPresetPosition(preset, screen) {
    const margin = screen.margin ?? 16;
    const right = Math.max(margin, screen.width - screen.hudWidth - margin);
    const bottom = Math.max(margin, screen.height - screen.hudHeight - margin);
    if (preset === "topright") return { x: right, y: margin };
    if (preset === "bottomleft") return { x: margin, y: bottom };
    if (preset === "bottomright") return { x: right, y: bottom };
    return { x: margin, y: margin };
  }

  function updateHudOpacityLabel(value) {
    const label = $("hud-opacity-value");
    if (label) label.textContent = `${Math.round(boundedNumber(value, 0.05, 1, 0.85) * 100)} %`;
  }

  function fillHudForm(config) {
    hudConfig = config;
    delete $("hud-position-preset").dataset.free;
    $("hud-visible").checked = config.visible === true;
    $("hud-auto-show").checked = config.autoShowOnMinimize !== false;
    $("hud-always-on-top").checked = config.alwaysOnTop !== false;
    $("hud-click-through").checked = config.clickThrough === true;
    $("hud-x").value = String(Math.round(config.x));
    $("hud-y").value = String(Math.round(config.y));
    $("hud-width").value = String(Math.round(config.width));
    $("hud-height").value = String(Math.round(config.height));
    hudGeometryBaseline = {
      x: $("hud-x").value,
      y: $("hud-y").value,
      width: $("hud-width").value,
      height: $("hud-height").value,
    };
    $("hud-opacity").value = String(config.opacity);
    updateHudOpacityLabel(config.opacity);
    for (const key of HUD_FILTER_KEYS) {
      const input = $(`hud-filter-${key}`);
      if (input) input.checked = config.filters?.[key] !== false;
    }
    document.querySelectorAll("#hud-position-preset [data-hud-preset]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.hudPreset === (config.positionPreset || ""));
    });
    $("hud-custom-html").value = config.customHtml || "";
    $("hud-custom-css").value = config.customCss || "";
    $("hud-custom-js").value = config.customJs || "";
    const badge = $("hud-state-badge");
    if (badge) badge.textContent = config.visible ? "Activo" : "Inactivo";
    emitUi("hud");
  }

  function readHudForm() {
    const base = hudConfig || {};
    const filters = {};
    for (const key of HUD_FILTER_KEYS) {
      const input = $(`hud-filter-${key}`);
      filters[key] = input ? input.checked : base.filters?.[key] !== false;
    }
    const active = document.querySelector("#hud-position-preset button.is-active");
    const free = $("hud-position-preset")?.dataset.free === "true";
    const preset = active ? active.dataset.hudPreset : free ? null : base.positionPreset || null;
    return {
      autoShowOnMinimize: $("hud-auto-show").checked,
      visible: $("hud-visible").checked,
      x: boundedNumber($("hud-x").value, 0, 10000, base.x ?? 100),
      y: boundedNumber($("hud-y").value, 0, 10000, base.y ?? 100),
      width: boundedNumber($("hud-width").value, 200, 4000, base.width ?? 420),
      height: boundedNumber($("hud-height").value, 120, 4000, base.height ?? 600),
      clickThrough: $("hud-click-through").checked,
      opacity: boundedNumber($("hud-opacity").value, 0.05, 1, base.opacity ?? 0.85),
      alwaysOnTop: $("hud-always-on-top").checked,
      filters,
      customHtml: $("hud-custom-html").value,
      customCss: $("hud-custom-css").value,
      customJs: $("hud-custom-js").value,
      positionPreset: preset && HUD_PRESET_KEYS.includes(preset) ? preset : null,
    };
  }

  async function loadHudConfig() {
    if (!IS_DESKTOP_APP) {
      $("hud-status").textContent =
        "El HUD flotante se controla desde la app de escritorio (Windows). Abre el panel desde la bandeja del sistema.";
      ["hud-save", "hud-refresh", "hud-restart", "hud-reset", "hud-restore-template"].forEach((id) => {
        const node = $(id);
        if (node) node.disabled = true;
      });
      return;
    }
    try {
      const config = await hudInvoke("hud_get_config");
      fillHudForm(config);
      $("hud-status").textContent =
        "Configuración guardada en hud-config.json. «Aplicar cambios» la envía en caliente al HUD.";
    } catch (error) {
      $("hud-status").textContent = `No se pudo leer la configuración del HUD: ${errorMessage(error)}`;
    }
  }

  // Muestra retroalimentación real en el botón mientras se ejecuta la acción: textura de
  // carga, bloqueo frente a doble clic y restauración garantizada incluso si falla.
  async function hudBusy(button, busyLabel, action) {
    if (!button) {
      await action();
      return;
    }
    const original = button.textContent;
    button.disabled = true;
    button.textContent = busyLabel;
    try {
      await action();
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  // Antes de guardar, las casillas de geometría que el usuario no tocó desde el último
  // llenado reciben el valor real del shell: si la ventana del HUD se movió o redimensionó
  // a mano, «Actualizar configuración» conserva ese ancho y alto personalizados en lugar de
  // sobrescribirlos con los números viejos del formulario.
  async function syncUntouchedGeometry() {
    let live = null;
    try {
      live = await hudInvoke("hud_get_config");
    } catch (error) {
      console.warn("No se pudo leer la configuración viva del HUD", error);
      return;
    }
    if (!live) return;
    hudConfig = live;
    const fields = [
      ["hud-x", "x"],
      ["hud-y", "y"],
      ["hud-width", "width"],
      ["hud-height", "height"],
    ];
    for (const [id, key] of fields) {
      const input = $(id);
      if (!input) continue;
      const baseline = hudGeometryBaseline[key];
      if (baseline === undefined || input.value !== baseline) continue;
      const value = Math.round(Number(live[key]));
      if (!Number.isFinite(value)) continue;
      input.value = String(value);
      hudGeometryBaseline[key] = input.value;
    }
  }

  async function saveHudConfig(button) {
    try {
      await syncUntouchedGeometry();
      await hudInvoke("hud_save_config", { settings: readHudForm() });
      $("hud-status").textContent = "Configuración del HUD guardada y aplicada al overlay.";
      toast("Configuración del HUD actualizada.", "ok");
      await loadHudConfig();
    } catch (error) {
      $("hud-status").textContent = `No se pudo guardar: ${errorMessage(error)}`;
      toast(`No se pudo guardar la configuración del HUD: ${errorMessage(error)}`, "error");
    }
  }

  async function refreshHud(button) {
    try {
      await hudInvoke("hud_refresh");
      $("hud-status").textContent = "HUD refrescado: el overlay recargó con la configuración actual.";
      toast("HUD refrescado.", "ok");
    } catch (error) {
      $("hud-status").textContent = `No se pudo refrescar el HUD: ${errorMessage(error)}`;
      toast(`No se pudo refrescar el HUD: ${errorMessage(error)}`, "error");
    }
  }

  async function restartHud(button) {
    try {
      await hudInvoke("hud_restart");
      $("hud-status").textContent = "HUD reiniciado: ventana recreada desde cero.";
      toast("HUD reiniciado: ventana recreada desde cero.", "ok");
      await loadHudConfig();
    } catch (error) {
      $("hud-status").textContent = `No se pudo reiniciar el HUD: ${errorMessage(error)}`;
      toast(`No se pudo reiniciar el HUD: ${errorMessage(error)}`, "error");
    }
  }

  async function resetHud(button) {
    try {
      await hudInvoke("hud_reset_defaults");
      $("hud-status").textContent = "Valores predeterminados restaurados y aplicados.";
      toast("Valores predeterminados restaurados.", "ok");
      await loadHudConfig();
    } catch (error) {
      $("hud-status").textContent =
        `No se pudieron restaurar los valores por defecto: ${errorMessage(error)}`;
      toast(`No se pudieron restaurar los valores por defecto: ${errorMessage(error)}`, "error");
    }
  }

  async function restoreHudTemplate(button) {
    const helpers = await loadHudHelpers();
    const template = helpers.baseTemplate;
    $("hud-custom-html").value = template?.html || "";
    $("hud-custom-css").value = template?.css || "";
    $("hud-custom-js").value = template?.js || "";
    toast(
      template
        ? "Plantilla base restaurada. Pulsa «Guardar configuración» para aplicarla."
        : "Plantilla base restaurada (editores vacíos). Pulsa «Guardar configuración» para aplicarla.",
    );
  }

  // El overlay puede moverse, cerrarse o mostrarse solo (minimizar la app): la vista
  // refresca el estado real mientras está abierta para que el badge no mienta.
  // Con Tauri se escucha el push del shell (`hud:config-updated` y `hud:opacity`);
  // el polling de 3 s queda solo como respaldo si no hay API de eventos.
  let hudSyncTimer = null;
  let hudSyncActive = false;
  let hudSyncToken = 0;
  const hudUnlisteners = [];

  function applyHudState(config) {
    if (!config || typeof config !== "object") return;
    const visible = config.visible === true;
    const badge = $("hud-state-badge");
    if (badge) badge.textContent = visible ? "Activo" : "Inactivo";
    const visibleBox = $("hud-visible");
    if (visibleBox && visibleBox.checked !== visible) visibleBox.checked = visible;
    hudConfig = { ...(hudConfig || {}), ...config };
    emitUi("hud");
  }

  function applyHudOpacity(value) {
    const opacity = boundedNumber(value, 0.05, 1, 0.85);
    const input = $("hud-opacity");
    if (input && Number(input.value) !== opacity) input.value = String(opacity);
    updateHudOpacityLabel(opacity);
    emitUi("hud");
  }

  function stopHudSync() {
    hudSyncActive = false;
    hudSyncToken += 1;
    if (hudSyncTimer) {
      clearInterval(hudSyncTimer);
      hudSyncTimer = null;
    }
    for (const pending of hudUnlisteners.splice(0)) {
      Promise.resolve(pending)
        .then((unlisten) => {
          if (typeof unlisten === "function") unlisten();
        })
        .catch(() => {});
    }
  }

  function startHudFallbackPolling() {
    if (hudSyncTimer || !hudSyncActive) return;
    hudSyncTimer = setInterval(async () => {
      try {
        const config = await hudInvoke("hud_get_config");
        applyHudState(config);
        applyHudOpacity(config.opacity);
      } catch {
        stopHudSync();
      }
    }, 3000);
  }

  function startHudSync() {
    if (!IS_DESKTOP_APP || hudSyncActive) return;
    hudSyncActive = true;
    const token = hudSyncToken;
    const listen = window.__TAURI__?.event?.listen;
    if (typeof listen !== "function") {
      startHudFallbackPolling();
      return;
    }
    const subscribe = (name, handler) =>
      Promise.resolve()
        .then(() =>
          listen(name, (event) => {
            if (!hudSyncActive || hudSyncToken !== token) return;
            handler(event?.payload);
          }),
        )
        .then((unlisten) => {
          if (typeof unlisten !== "function") return false;
          if (!hudSyncActive || hudSyncToken !== token) {
            try {
              unlisten();
            } catch {
              /* la ventana ya se descargó */
            }
            return true;
          }
          hudUnlisteners.push(unlisten);
          return true;
        })
        .catch(() => false);
    Promise.all([
      subscribe("hud:config-updated", applyHudState),
      subscribe("hud:opacity", applyHudOpacity),
    ]).then((results) => {
      if (!results.some(Boolean) && hudSyncActive && hudSyncToken === token) startHudFallbackPolling();
    });
  }

  async function applyHudPreset(preset) {
    const screen = {
      width: window.screen?.availWidth || window.screen?.width || 1920,
      height: window.screen?.availHeight || window.screen?.height || 1080,
      hudWidth: boundedNumber($("hud-width").value, 200, 4000, 420),
      hudHeight: boundedNumber($("hud-height").value, 120, 4000, 600),
      margin: 16,
    };
    const helpers = await loadHudHelpers();
    const position = helpers.positionForPreset
      ? helpers.positionForPreset(preset, screen)
      : hudPresetPosition(preset, screen);
    $("hud-x").value = String(Math.round(position.x));
    $("hud-y").value = String(Math.round(position.y));
    document.querySelectorAll("#hud-position-preset [data-hud-preset]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.hudPreset === preset);
    });
    delete $("hud-position-preset").dataset.free;
    emitUi("hud");
  }

  function selectHudCodeTab(tab) {
    if (!HUD_CODE_TABS.includes(tab)) return;
    document.querySelectorAll("#hud-code-tabs [data-hud-code]").forEach((button) => {
      button.classList.toggle("is-active", button.dataset.hudCode === tab);
    });
    HUD_CODE_TABS.forEach((key) => {
      const area = $(`hud-custom-${key}`);
      if (area) area.hidden = key !== tab;
    });
  }

  function wireHudPanel() {
    $("hud-save").addEventListener(
      "click",
      (event) => void hudBusy(event.currentTarget, "Guardando…", saveHudConfig),
    );
    $("hud-refresh").addEventListener(
      "click",
      (event) => void hudBusy(event.currentTarget, "Refrescando…", refreshHud),
    );
    $("hud-restart").addEventListener(
      "click",
      (event) => void hudBusy(event.currentTarget, "Reiniciando…", restartHud),
    );
    $("hud-reset").addEventListener(
      "click",
      (event) => void hudBusy(event.currentTarget, "Restaurando…", resetHud),
    );
    $("hud-restore-template").addEventListener(
      "click",
      (event) => void hudBusy(event.currentTarget, "Cargando plantilla…", restoreHudTemplate),
    );
    // El interruptor de visibilidad actúa al instante (hud_show/hud_hide) en lugar de
    // esperar a guardar, y revierte si el shell rechaza la orden.
    const visibleBox = $("hud-visible");
    if (visibleBox) {
      visibleBox.addEventListener("change", async (event) => {
        const wanted = event.target.checked;
        if (!IS_DESKTOP_APP) return;
        visibleBox.disabled = true;
        try {
          await hudInvoke(wanted ? "hud_show" : "hud_hide");
          const badge = $("hud-state-badge");
          if (badge) badge.textContent = wanted ? "Activo" : "Inactivo";
          $("hud-status").textContent = wanted ? "HUD mostrado." : "HUD oculto.";
        } catch (error) {
          visibleBox.checked = !wanted;
          toast(`No se pudo ${wanted ? "mostrar" : "ocultar"} el HUD: ${errorMessage(error)}`, "error");
        } finally {
          visibleBox.disabled = false;
        }
      });
    }
    $("hud-opacity").addEventListener("input", (event) => updateHudOpacityLabel(event.target.value));
    document.querySelectorAll("#hud-position-preset [data-hud-preset]").forEach((button) => {
      button.addEventListener("click", () => void applyHudPreset(button.dataset.hudPreset));
    });
    document.querySelectorAll("#hud-code-tabs [data-hud-code]").forEach((button) => {
      button.addEventListener("click", () => selectHudCodeTab(button.dataset.hudCode));
    });
  }

  // ---------- Go Live (modulo RTMP de TikTok, solo escritorio) ----------
  const GOLIVE_LS_PATH = "afklivedesk.golive.cookiesPath";
  const goliveState = {
    busy: false,
    streaming: false,
    relayDegraded: false,
    relayDetail: "",
    closePending: false,
    heartbeatLost: false,
    capabilities: null,
    session: null,
    dual: false,
    diagnostics: null,
    sdk: null,
    sdkBusy: false,
    sdkNote: "",
    safety: null,
    safetyError: "",
    safetyBusy: false,
    safetyAt: 0,
    topicsLoaded: false,
    topicsSource: "",
    topicsLoadSeq: 0,
    categoryItems: [],
    categoryResults: [],
    selectedCategory: null,
    categoryActiveIndex: -1,
    gameResults: [],
    gameActiveIndex: -1,
    gameSearchTimer: null,
    gameSearchSeq: 0,
    gameId: null,
    gameName: "",
  };

  const GOLIVE_LOCAL_CATEGORIES = [
    { categoryId: 100, name: "Anime y cómics" },
    { categoryId: 101, name: "Programas" },
    { categoryId: 102, name: "Belleza y cuidado" },
    { categoryId: 103, name: "Juegos" },
    { categoryId: 104, name: "Comedia" },
    { categoryId: 105, name: "Vida diaria" },
    { categoryId: 106, name: "Familia" },
    { categoryId: 107, name: "Relaciones" },
    { categoryId: 108, name: "Drama" },
    { categoryId: 109, name: "Moda" },
    { categoryId: 110, name: "Lipsync" },
    { categoryId: 111, name: "Comida" },
    { categoryId: 112, name: "Deportes" },
    { categoryId: 113, name: "Animales" },
    { categoryId: 114, name: "Sociedad" },
    { categoryId: 115, name: "Automóviles" },
    { categoryId: 116, name: "Educación" },
    { categoryId: 117, name: "Fitness y salud" },
    { categoryId: 118, name: "Tecnología" },
    { categoryId: 119, name: "Canto y baile" },
  ];
  const GOLIVE_LOCAL_TOPICS = [
    { hashtagId: "5", name: "Juegos" },
    { hashtagId: "6", name: "Música" },
    { hashtagId: "42", name: "Charla y entrevistas" },
    { hashtagId: "9", name: "Belleza y moda" },
    { hashtagId: "3", name: "Baile" },
    { hashtagId: "13", name: "Fitness y deportes" },
    { hashtagId: "4", name: "Comida" },
    { hashtagId: "43", name: "Noticias y eventos" },
    { hashtagId: "45", name: "Educación" },
  ];
  const GOLIVE_TOPIC_CATEGORY_IDS = { 3: 119, 4: 111, 5: 103, 6: 119, 45: 116 };

  // Shared sanitizer: strips control characters, collapses whitespace, truncates.
  function clipText(value, max) {
    const limit = max || 140;
    let text = String(value === null || value === undefined ? "" : value)
      .split("")
      .map((ch) => {
        const code = ch.charCodeAt(0);
        return code < 32 || code === 127 ? " " : ch;
      })
      .join("")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length > limit) text = text.slice(0, limit - 3) + "...";
    return text;
  }

  const GOLIVE_FFMPEG_ENV_EXAMPLE = 'setx AFKLIVEDESK_FFMPEG_PATH "C:\\ruta\\a\\ffmpeg.exe"';

  const GOLIVE_SOURCE_MESSAGES = {
    file_read: () => "No se pudo leer el archivo de cookies.",
    bad_json: (s) =>
      s.line
        ? `El archivo de cookies no es JSON válido (línea ${s.line}${s.column ? `, columna ${s.column}` : ""}).`
        : `El archivo de cookies no es JSON válido${s.stage ? ` (${clipText(s.stage, 40)})` : ""}.`,
    no_tiktok_cookies: () => "El archivo no contiene cookies de TikTok.",
    missing_session_cookie: () =>
      "Falta una cookie de sesión válida (sessionid o sid_tt). Vuelve a exportar las cookies desde TikTok.",
    expired: (s) => `La cookie ${clipText(s.name || "de sesión", 40)} ha caducado. Vuelve a exportarlas.`,
    client_config: () => "No se pudo obtener la configuración del cliente de TikTok.",
    sign: () => "El firmado de la petición falló. Revisa el SDK de TikTok e inténtalo de nuevo.",
    network: (s) => `Fallo de red${s.stage ? ` (${clipText(s.stage, 40)})` : ""}. Revisa tu conexión.`,
    api: (s) =>
      `La API de TikTok devolvió el código ${s.code || "?"}${s.stage ? ` (${clipText(s.stage, 40)})` : ""}${
        s.hint ? `: ${clipText(s.hint, 120)}` : ""
      }.`,
    http: (s) =>
      `TikTok respondió HTTP ${s.status || "?"} (${clipText(s.stage || "solicitud", 40)})${
        s.hint ? `: ${clipText(s.hint, 120)}` : ""
      }.`,
    challenge: (s) =>
      `TikTok pide una verificación previa (captcha o centro de verificación) en ${clipText(
        s.stage || "el inicio de sesión",
        40,
      )}${s.hint ? `: ${clipText(s.hint, 120)}` : ""}. Usa el método del navegador e inténtalo de nuevo.`,
    session_invalid: (s) =>
      `La sesión guardada ya no es válida para TikTok (${clipText(s.stage || "webcast", 40)}, código ${
        s.code || "?"
      }). Vuelve a iniciar sesión con el navegador.`,
    not_eligible: () => "Esta cuenta no puede iniciar directos ahora mismo.",
    multi_stream_not_allowed: () => "Esta cuenta no permite la transmisión doble.",
    missing_field: (s) => `Falta el campo obligatorio: ${clipText(s.field || "?", 40)}.`,
    bad_push_url: () => "La URL de emisión no tiene un formato RTMP con clave.",
    sdk_not_found: () =>
      "Falta el SDK de firmado (webmssdk.js). Colócalo en la carpeta vendor de la aplicación o define AFKLIVEDESK_WEBMSSDK_PATH.",
    sdk_read: () => "No se pudo leer el SDK de firmado.",
    sdk_ready: (s) => `El SDK de firmado está cargado (${Number(s.bytes || 0)} bytes).`,
    sdk_unreadable: () => "El SDK de firmado existe, pero no se puede leer.",
    js: () => "El SDK de TikTok falló. Actualízalo e inténtalo de nuevo.",
    bad_result: () => "El SDK devolvió un resultado ilegible.",
    no_tokens: () => "TikTok no devolvió tokens de emisión.",
    ffmpeg_not_found: () =>
      "No hay una compilación válida de ffmpeg.exe 64-bit para el relé RTMP. Vuelve a extraer o instala ffmpeg.exe x64 en %LOCALAPPDATA%\\AFK Live Desk; si está en otra carpeta, define AFKLIVEDESK_FFMPEG_PATH con la ruta completa y reinicia la app.",
    ffmpeg_invalid: () =>
      "ffmpeg.exe está corrupto, truncado o no es PE/x64. Se apartó el binario local inválido en cuarentena; vuelve a extraer o reemplaza ffmpeg.exe por una compilación x64 válida en %LOCALAPPDATA%\\AFK Live Desk, o define AFKLIVEDESK_FFMPEG_PATH con la ruta completa y reinicia la app.",
    spawn_failed: () => "No se pudo iniciar el relé RTMP local.",
    port_in_use: () =>
      "El puerto local del relé RTMP ya está ocupado. Cierra la otra aplicación o relé que lo use y vuelve a intentarlo.",
    exited_early: () =>
      "ffmpeg se cerró antes de abrir el relé local. Revisa la configuración de OBS y que los puertos locales estén libres.",
    listen_timeout: () =>
      "ffmpeg no abrió el relé local a tiempo. Inténtalo de nuevo o revisa si otro proceso ocupa el puerto.",
    already_running: () => "Ya hay una sesión de RTMP TikTok en curso.",
    invalid_target: () => "El destino del relé no está permitido.",
    // Sesion de login.rs (QR, LIVE Studio, ventana nativa)
    malformed: () => "La respuesta del servicio de QR no tiene un formato esperado.",
    qr_expired: () => "El código QR caducó. Genera uno nuevo.",
    qr_denied: () => "La autorización del código QR fue cancelada en el teléfono.",
    cancelled: () => "Se canceló el inicio de sesión por QR.",
    no_qr_session: () => "No hay un código QR activo. Genera uno primero.",
    no_session_cookies: () => "TikTok no devolvió la cookie de sesión. Prueba el método del navegador.",
    studio_not_found: () => "No se encontró ninguna sesión de TikTok LIVE Studio en las carpetas habituales.",
    studio_locked: () =>
      "El archivo de sesión de LIVE Studio está en uso. Cierra TikTok LIVE Studio e inténtalo de nuevo.",
    studio_encrypted: () =>
      "El almacén de cookies de LIVE Studio está protegido por Windows. Cierra TikTok LIVE Studio y usa el navegador o el QR.",
    studio_bad_json: () => "El archivo de sesión de LIVE Studio no es un export de cookies legible.",
    browser_window: () => "No se pudo abrir la ventana de inicio de sesión de TikTok.",
    browser_closed: () => "La ventana de inicio de sesión se cerró sin completar la sesión.",
    browser_timeout: () => "La ventana de inicio de sesión expiró sin una sesión activa.",
    file_write: () => "No se pudo guardar la sesión en el almacenamiento local.",
    no_app_data_dir: () => "No se pudo resolver la carpeta de datos de la aplicación.",
  };

  const GOLIVE_TOP_MESSAGES = {
    already_active: "Ya hay una transmisión de TikTok activa en este servidor.",
    transition_in_progress:
      "Ya hay una operación de TikTok en curso. Espera a que termine y vuelve a intentarlo.",
    no_active_room: "No hay una transmisión activa para actualizar en vivo.",
    auth: "Las cookies de TikTok no son válidas o han caducado.",
    room: "No se pudo abrir la sala en TikTok.",
    sign: "El firmado de TikTok falló. Actualiza las cookies e inténtalo de nuevo.",
    relay: "El relé RTMP local falló.",
    login: "No se pudo obtener la sesión de TikTok.",
  };

  // Códigos estables de AccountCapabilities.blockedReason (nunca texto de la API).
  const GOLIVE_BLOCKED_LABELS = {
    banned: "la cuenta tiene un bloqueo de DIRECTO activo",
    geo_blocked: "el país de la cuenta bloquea la opción de DIRECTO",
    locale_restricted: "la región de la cuenta restringe la opción de DIRECTO",
    empty_payload: "TikTok devolvió la elegibilidad vacía (sesión no reconocida)",
    api_flag_off: "TikTok tiene el DIRECTO deshabilitado para esta cuenta",
    no_live_access: "la cuenta no tiene acceso a LIVE (TikTok no concede permisos)",
  };

  function goliveBlockedLabel(reason) {
    return GOLIVE_BLOCKED_LABELS[reason] || "la cuenta no tiene permisos de DIRECTO en TikTok";
  }

  function describeGoLiveError(err) {
    let data = err;
    if (data && typeof data === "object" && data.data && typeof data.data === "object") data = data.data;
    const kind = data && data.kind ? String(data.kind) : "";
    // TikTokLiveError always sets the phase kind ("room", "auth", "login", "relay") and
    // keeps the real cause nested in `source`. The cause must win: showing only the phase
    // is what turned a missing SDK into "no se pudo abrir la sala".
    const source = data && data.source && typeof data.source === "object" ? data.source : null;
    const sourceKind = source && source.kind ? String(source.kind) : "";
    if (sourceKind && GOLIVE_SOURCE_MESSAGES[sourceKind]) return GOLIVE_SOURCE_MESSAGES[sourceKind](source);
    if (kind && GOLIVE_TOP_MESSAGES[kind]) return GOLIVE_TOP_MESSAGES[kind];
    if (kind) return `La operación falló (${clipText(kind, 40)}).`;
    return "Ocurrió un error inesperado en la operación de TikTok.";
  }

  function goliveInvoke(command, args) {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri) {
      return Promise.reject(new Error("RTMP TikTok solo está disponible en la aplicación de escritorio."));
    }
    return window.__afklivedeskTauri.invoke(command, args);
  }

  function goliveFieldNote(nodeId, text, isError) {
    const node = $(nodeId);
    if (!node) return;
    node.textContent = text;
    node.classList.toggle("is-error", Boolean(isError));
    node.classList.toggle("is-live", Boolean(text));
  }

  function goliveCurrentCookiesPath() {
    const input = $("golive-cookies");
    const typed = ((input && input.value) || "").trim();
    return typed || goliveReadPath();
  }

  function goliveCurrentRegion() {
    const regionSel = $("golive-region");
    return ((regionSel && regionSel.value) || "").trim();
  }

  function goliveSelectedGameId() {
    const hidden = $("golive-game");
    const direct = ((hidden && hidden.value) || "").trim();
    if (/^[1-9]\d{0,15}$/.test(direct)) return Number(direct);
    const search = $("golive-game-search");
    const typed = ((search && search.value) || "").trim();
    const manual = /^[1-9]\d{0,15}$/.test(typed) ? typed : "";
    if (manual) {
      const id = Number(manual);
      goliveState.gameId = id;
      goliveState.gameName = "";
      return id;
    }
    return null;
  }

  function goliveCloseGameMenu() {
    const menu = $("golive-game-menu");
    const search = $("golive-game-search");
    if (menu) {
      menu.hidden = true;
      menu.replaceChildren();
    }
    if (search) {
      search.setAttribute("aria-expanded", "false");
      search.removeAttribute("aria-activedescendant");
    }
    goliveState.gameActiveIndex = -1;
  }

  function goliveUpdateActiveGameOption() {
    const menu = $("golive-game-menu");
    const search = $("golive-game-search");
    if (!menu) return;
    const buttons = [...menu.querySelectorAll(".golive-combobox-option")];
    buttons.forEach((button, index) => {
      const active = index === goliveState.gameActiveIndex;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-selected", active ? "true" : "false");
      if (active) {
        if (button.id) search?.setAttribute("aria-activedescendant", button.id);
        button.scrollIntoView?.({ block: "nearest" });
      }
    });
    if (goliveState.gameActiveIndex < 0) search?.removeAttribute("aria-activedescendant");
  }

  function goliveRenderGameMenu(games) {
    const menu = $("golive-game-menu");
    const search = $("golive-game-search");
    if (!menu) return;
    menu.replaceChildren();
    goliveState.gameActiveIndex = -1;
    if (!games.length) {
      menu.hidden = true;
      search?.setAttribute("aria-expanded", "false");
      search?.removeAttribute("aria-activedescendant");
      return;
    }
    games.forEach((game, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "golive-combobox-option";
      button.id = `golive-game-opt-${index}`;
      button.dataset.index = String(index);
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      const name = document.createElement("span");
      name.textContent = game.name;
      const id = document.createElement("span");
      id.className = "golive-combobox-option-id";
      id.textContent = String(game.id);
      button.append(name, id);
      menu.append(button);
    });
    menu.hidden = false;
    search?.setAttribute("aria-expanded", "true");
  }

  function goliveRenderGameRecs(games) {
    const host = $("golive-game-recs");
    if (!host) return;
    host.replaceChildren();
    if (!games.length) {
      host.hidden = true;
      return;
    }
    games.forEach((game) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "golive-game-chip";
      button.textContent = game.name;
      button.title = `game_tag_id ${game.id}`;
      button.addEventListener("click", () => goliveChooseGame(game));
      host.appendChild(button);
    });
    host.hidden = false;
  }

  function goliveChooseGame(game) {
    if (!game) return;
    const id = Number(game.id);
    if (!Number.isInteger(id) || id < 1) return;
    goliveState.gameId = id;
    goliveState.gameName = String(game.name || "");
    const hidden = $("golive-game");
    if (hidden) hidden.value = String(id);
    const search = $("golive-game-search");
    if (search) {
      search.value = goliveState.gameName || String(id);
      search.removeAttribute("aria-activedescendant");
    }
    goliveCloseGameMenu();
    goliveFieldNote(
      "golive-game-status",
      `Juego seleccionado: ${goliveState.gameName || "ID " + id} (game_tag_id ${id}).`,
      false,
    );
  }

  function goliveSetManualGameInput() {
    const search = $("golive-game-search");
    const hidden = $("golive-game");
    const raw = ((search && search.value) || "").trim();
    const numeric = /^[1-9]\d{0,15}$/.test(raw);
    if (hidden) hidden.value = numeric ? raw : "";
    if (numeric) {
      goliveState.gameId = Number(raw);
      goliveState.gameName = "";
    } else {
      goliveState.gameId = null;
      goliveState.gameName = "";
    }
    return raw;
  }

  async function goliveSearchGames(query) {
    const seq = ++goliveState.gameSearchSeq;
    goliveState.gameResults = [];
    goliveCloseGameMenu();
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri) {
      goliveFieldNote(
        "golive-game-status",
        "La búsqueda en vivo solo está disponible en la app de escritorio; escribe el ID numérico manualmente.",
        false,
      );
      return;
    }
    const path = goliveCurrentCookiesPath();
    if (!path) {
      goliveFieldNote(
        "golive-game-status",
        "Indica la ruta de cookies.json para buscar juegos; puedes escribir el ID numérico manualmente.",
        false,
      );
      return;
    }
    goliveFieldNote(
      "golive-game-status",
      query ? "Buscando juegos en TikTok..." : "Cargando recomendaciones de TikTok...",
      false,
    );
    try {
      const region = goliveCurrentRegion();
      const response = await goliveInvoke("tiktok_search_games", {
        cookiesPath: path,
        query: query,
        ...(region ? { region: region } : {}),
      });
      if (seq !== goliveState.gameSearchSeq) return;
      const games = Array.isArray(response && response.games) ? response.games : [];
      goliveState.gameResults = games;
      const note = response && response.message ? ` ${clipText(String(response.message), 160)}` : "";
      if (!games.length) {
        goliveCloseGameMenu();
        goliveFieldNote(
          "golive-game-status",
          query
            ? `Sin coincidencias para «${clipText(query, 60)}».${note} Puedes escribir el game_tag_id manualmente.`
            : `TikTok no devolvió recomendaciones.${note}`,
          false,
        );
        return;
      }
      goliveFieldNote(
        "golive-game-status",
        `${games.length} juego(s) encontrado(s). Usa las flechas y Enter o haz clic en una sugerencia.${note}`,
        false,
      );
      const visible = games.slice(0, 30);
      goliveRenderGameMenu(visible);
      goliveRenderGameRecs(visible.slice(0, 8));
    } catch (err) {
      if (seq !== goliveState.gameSearchSeq) return;
      goliveCloseGameMenu();
      goliveFieldNote(
        "golive-game-status",
        `No se pudo buscar en TikTok: ${describeGoLiveError(err)} Puedes escribir el game_tag_id manualmente.`,
        true,
      );
    }
  }

  function goliveHandleGameInput() {
    const raw = goliveSetManualGameInput();
    if (goliveState.gameSearchTimer) clearTimeout(goliveState.gameSearchTimer);
    goliveState.gameSearchTimer = null;
    if (raw.length < 2) {
      if (/^[1-9]\d*$/.test(raw)) {
        goliveState.gameSearchSeq++;
        goliveCloseGameMenu();
        goliveFieldNote("golive-game-status", `ID manual: ${raw} (sin nombre verificado).`, false);
        return;
      }
      goliveState.gameSearchTimer = setTimeout(() => {
        goliveState.gameSearchTimer = null;
        void goliveSearchGames("");
      }, 120);
      return;
    }
    if (/^[1-9]\d*$/.test(raw)) {
      goliveFieldNote(
        "golive-game-status",
        `ID manual: ${raw}. También puedes elegir una sugerencia de la lista.`,
        false,
      );
    }
    goliveState.gameSearchTimer = setTimeout(() => {
      goliveState.gameSearchTimer = null;
      void goliveSearchGames(raw);
    }, 280);
  }

  function goliveHandleGameKeydown(event) {
    const menu = $("golive-game-menu");
    const open = menu && !menu.hidden;
    const count = goliveState.gameResults.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open || !count) return;
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const current = goliveState.gameActiveIndex;
      const next = current < 0 ? (delta > 0 ? 0 : count - 1) : (current + delta + count) % count;
      goliveState.gameActiveIndex = next;
      goliveUpdateActiveGameOption();
      return;
    }
    if (event.key === "Enter") {
      if (open && goliveState.gameActiveIndex >= 0 && goliveState.gameResults[goliveState.gameActiveIndex]) {
        event.preventDefault();
        goliveChooseGame(goliveState.gameResults[goliveState.gameActiveIndex]);
      }
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      goliveCloseGameMenu();
    }
  }

  function goliveBuildCategoryItems(topics, fromTikTok) {
    if (fromTikTok) {
      const live = [];
      for (const topic of topics) {
        if (!topic || typeof topic !== "object") continue;
        const hashtagId = String(topic.hashtagId || topic.hashtag_id || "").trim();
        const name = clipText(String(topic.name || ""), 120);
        if (!/^[1-9]\d{0,11}$/.test(hashtagId) || !name) continue;
        if (live.some((item) => item.hashtagId === hashtagId)) continue;
        live.push({
          name,
          hashtagId,
          categoryId: GOLIVE_TOPIC_CATEGORY_IDS[hashtagId] || null,
          source: "tiktok",
        });
      }
      return live.sort((a, b) => a.name.localeCompare(b.name, "es"));
    }
    const items = GOLIVE_LOCAL_CATEGORIES.map((category) => ({
      ...category,
      hashtagId: "",
      source: "local",
    }));
    for (const topic of GOLIVE_LOCAL_TOPICS) {
      const categoryId = GOLIVE_TOPIC_CATEGORY_IDS[topic.hashtagId] || null;
      const existing = categoryId ? items.find((item) => item.categoryId === categoryId) : null;
      if (existing && !existing.hashtagId) {
        existing.hashtagId = topic.hashtagId;
      } else {
        items.push({ ...topic, categoryId, source: "local" });
      }
    }
    for (const topic of topics) {
      if (!topic || typeof topic !== "object") continue;
      const hashtagId = String(topic.hashtagId || topic.hashtag_id || "").trim();
      const name = clipText(String(topic.name || ""), 120);
      if (!/^[1-9]\d{0,11}$/.test(hashtagId) || !name) continue;
      const existing = items.find((item) => item.hashtagId === hashtagId);
      if (existing) {
        existing.name = name;
        existing.source = "tiktok";
      } else {
        items.push({
          name,
          hashtagId,
          categoryId: GOLIVE_TOPIC_CATEGORY_IDS[hashtagId] || null,
          source: "tiktok",
        });
      }
    }
    return items.sort((a, b) => a.name.localeCompare(b.name, "es"));
  }

  function goliveSetCategoryCatalog(topics, fromTikTok) {
    const previous = goliveState.selectedCategory;
    goliveState.categoryItems = goliveBuildCategoryItems(topics, fromTikTok === true);
    goliveState.selectedCategory =
      previous &&
      goliveState.categoryItems.find(
        (item) => item.categoryId === previous.categoryId && item.hashtagId === previous.hashtagId,
      );
    const search = $("golive-category-search");
    const categoryId = $("golive-category");
    const topicId = $("golive-topic");
    if (search) {
      if (goliveState.selectedCategory) search.value = goliveState.selectedCategory.name;
      else if (previous) search.value = "";
    }
    if (categoryId)
      categoryId.value = goliveState.selectedCategory?.categoryId
        ? String(goliveState.selectedCategory.categoryId)
        : "";
    if (topicId) topicId.value = goliveState.selectedCategory?.hashtagId || "";
  }

  function goliveSetCategorySource(source) {
    const badge = $("golive-topic-source");
    if (!badge) return;
    const fromTikTok = source === "live" || source === "cache" || source === "stale";
    const isFallback = source === "stale" || source === "fallback";
    badge.hidden = !isFallback;
    badge.textContent = source === "stale" ? "Catálogo en caché" : "Respaldo local";
    badge.dataset.source = fromTikTok ? "tiktok" : "local";
    if (isFallback) badge.dataset.state = "warning";
    badge.title =
      source === "stale"
        ? "Se muestra la última copia de TikTok disponible."
        : fromTikTok
          ? ""
          : "Respaldo local mientras TikTok no entrega su catálogo.";
  }

  function goliveCloseCategoryMenu() {
    const menu = $("golive-category-menu");
    const search = $("golive-category-search");
    if (menu) {
      menu.hidden = true;
      menu.replaceChildren();
    }
    if (search) {
      search.setAttribute("aria-expanded", "false");
      search.removeAttribute("aria-activedescendant");
    }
    goliveState.categoryActiveIndex = -1;
    goliveState.categoryResults = [];
  }

  function goliveRenderCategoryMenu(query) {
    const menu = $("golive-category-menu");
    const search = $("golive-category-search");
    if (!menu || !search) return;
    const terms = String(query || "")
      .trim()
      .toLocaleLowerCase("es")
      .split(/\s+/)
      .filter(Boolean);
    const matches = goliveState.categoryItems
      .filter((item) => {
        const searchable = `${item.name} ${item.categoryId || ""} ${item.hashtagId || ""}`.toLocaleLowerCase(
          "es",
        );
        return terms.every((term) => searchable.includes(term));
      })
      .slice(0, 40);
    goliveState.categoryResults = matches;
    goliveState.categoryActiveIndex = -1;
    menu.replaceChildren();
    if (!matches.length) {
      const empty = document.createElement("div");
      empty.className = "form-note";
      empty.textContent = "No hay categorías que coincidan.";
      menu.appendChild(empty);
    } else {
      matches.forEach((item, index) => {
        const option = document.createElement("button");
        option.id = `golive-category-option-${index}`;
        option.className = "golive-combobox-option";
        option.type = "button";
        option.setAttribute("role", "option");
        option.setAttribute(
          "aria-selected",
          String(
            Boolean(
              goliveState.selectedCategory &&
              goliveState.selectedCategory.categoryId === item.categoryId &&
              goliveState.selectedCategory.hashtagId === item.hashtagId,
            ),
          ),
        );
        option.dataset.index = String(index);
        const label = document.createElement("span");
        label.textContent = item.name;
        const ids = document.createElement("span");
        ids.className = "golive-combobox-option-id";
        ids.textContent = [
          item.categoryId ? `cat. ${item.categoryId}` : "",
          item.hashtagId ? `tema ${item.hashtagId}` : "",
        ]
          .filter(Boolean)
          .join(" · ");
        option.append(label, ids);
        menu.appendChild(option);
      });
    }
    menu.hidden = false;
    search.setAttribute("aria-expanded", "true");
    search.removeAttribute("aria-activedescendant");
  }

  function goliveChooseCategory(item) {
    if (!item) return;
    goliveState.selectedCategory = item;
    const search = $("golive-category-search");
    const categoryId = $("golive-category");
    const topicId = $("golive-topic");
    if (search) search.value = item.name;
    if (categoryId) categoryId.value = item.categoryId ? String(item.categoryId) : "";
    if (topicId) topicId.value = item.hashtagId || "";
    goliveCloseCategoryMenu();
  }

  function goliveHandleCategoryInput(event) {
    goliveState.selectedCategory = null;
    const categoryId = $("golive-category");
    const topicId = $("golive-topic");
    if (categoryId) categoryId.value = "";
    if (topicId) topicId.value = "";
    goliveRenderCategoryMenu(event.currentTarget.value);
  }

  function goliveSetActiveCategory(index) {
    const menu = $("golive-category-menu");
    const search = $("golive-category-search");
    if (!menu || !search) return;
    goliveState.categoryActiveIndex = index;
    search.setAttribute("aria-activedescendant", `golive-category-option-${index}`);
    menu.querySelectorAll("[data-index]").forEach((option, optionIndex) => {
      option.classList.toggle("is-active", optionIndex === index);
    });
    const activeOption = menu.querySelector(`[data-index="${index}"]`);
    if (activeOption) activeOption.scrollIntoView({ block: "nearest" });
  }

  function goliveHandleCategoryKeydown(event) {
    const menu = $("golive-category-menu");
    const open = menu && !menu.hidden;
    const count = goliveState.categoryResults.length;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (!open || !count) {
        event.preventDefault();
        goliveRenderCategoryMenu($("golive-category-search").value);
        if (goliveState.categoryResults.length) {
          goliveSetActiveCategory(event.key === "ArrowDown" ? 0 : goliveState.categoryResults.length - 1);
        }
        return;
      }
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      const current = goliveState.categoryActiveIndex;
      const next = current < 0 ? (delta > 0 ? 0 : count - 1) : (current + delta + count) % count;
      goliveSetActiveCategory(next);
      return;
    }
    if (event.key === "Enter" && open && goliveState.categoryActiveIndex >= 0) {
      event.preventDefault();
      goliveChooseCategory(goliveState.categoryResults[goliveState.categoryActiveIndex]);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      goliveCloseCategoryMenu();
    }
  }

  async function goliveLoadTopics(forceRefresh) {
    if (!$("golive-category-search")) return;
    const sequence = ++goliveState.topicsLoadSeq;
    const refreshButton = $("golive-topic-refresh");
    if (!goliveState.categoryItems.length) {
      goliveSetCategoryCatalog(GOLIVE_LOCAL_TOPICS, false);
      goliveSetCategorySource("fallback");
    }
    const path = goliveCurrentCookiesPath();
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri || !path) {
      if (sequence !== goliveState.topicsLoadSeq) return;
      if (refreshButton) {
        refreshButton.disabled = false;
        refreshButton.textContent = "Actualizar catálogo";
      }
      goliveSetCategoryCatalog(GOLIVE_LOCAL_TOPICS, false);
      goliveState.topicsSource = "fallback";
      goliveSetCategorySource("fallback");
      goliveFieldNote(
        "golive-topic-status",
        path
          ? "El catálogo de TikTok solo se consulta en la app de escritorio."
          : "Inicia sesión para consultar el catálogo de TikTok.",
        false,
      );
      return;
    }
    if (refreshButton) {
      refreshButton.disabled = true;
      refreshButton.textContent = "Consultando…";
    }
    goliveFieldNote(
      "golive-topic-status",
      forceRefresh ? "Actualizando el catálogo de TikTok…" : "Consultando el catálogo de TikTok…",
      false,
    );
    try {
      const region = goliveCurrentRegion();
      const response = await goliveInvoke("tiktok_room_topics", {
        cookiesPath: path,
        ...(region ? { region: region } : {}),
        ...(forceRefresh ? { refresh: true } : {}),
      });
      if (sequence !== goliveState.topicsLoadSeq) return;
      const topics = Array.isArray(response && response.topics) ? response.topics : [];
      const source = String((response && response.source) || "fallback");
      const fromTikTok = source === "live" || source === "cache" || source === "stale";
      goliveSetCategoryCatalog(
        fromTikTok && topics.length ? topics : GOLIVE_LOCAL_TOPICS,
        fromTikTok && topics.length > 0,
      );
      goliveState.topicsLoaded = fromTikTok && topics.length > 0;
      goliveState.topicsSource = fromTikTok && topics.length ? source : "fallback";
      goliveSetCategorySource(goliveState.topicsSource);
      const message = response && response.message ? clipText(String(response.message), 180) : "";
      if (message) {
        goliveFieldNote("golive-topic-status", message, false);
      } else if (fromTikTok && topics.length) {
        goliveFieldNote("golive-topic-status", `${topics.length} temas del catálogo de TikTok.`, false);
      } else {
        goliveFieldNote(
          "golive-topic-status",
          "TikTok no entregó temas; se muestran las categorías y temas locales.",
          false,
        );
      }
    } catch {
      if (sequence !== goliveState.topicsLoadSeq) return;
      goliveSetCategoryCatalog(GOLIVE_LOCAL_TOPICS, false);
      goliveState.topicsLoaded = false;
      goliveState.topicsSource = "fallback";
      goliveSetCategorySource("fallback");
      goliveFieldNote(
        "golive-topic-status",
        "No se pudo consultar TikTok. Se mantienen las categorías y temas locales; puedes volver a intentar.",
        true,
      );
    } finally {
      if (sequence === goliveState.topicsLoadSeq && refreshButton) {
        refreshButton.disabled = false;
        refreshButton.textContent = "Actualizar catálogo";
      }
    }
  }

  function goliveSetStatus(stateKey, text) {
    const dot = $("golive-status-dot");
    if (dot) dot.dataset.state = stateKey;
    const label = $("golive-status-text");
    if (label) label.textContent = text;
  }

  function goliveSetError(message) {
    const box = $("golive-error");
    if (!box) return;
    box.textContent = message || "";
    box.hidden = !message;
  }

  function goliveRenderChips() {
    const chips = $("golive-chips");
    if (!chips) return;
    const caps = goliveState.capabilities;
    chips.hidden = !caps;
    if (!caps) return;
    const chipGo = $("golive-chip-golive");
    const capDot = $("golive-cap-dot");
    if (chipGo) chipGo.classList.toggle("is-off", !caps.canGoLive);
    if (capDot) capDot.dataset.state = caps.canGoLive ? "live" : "error";
    const chipMulti = $("golive-chip-multi");
    if (chipMulti) {
      // The scene=1 probe (parity con TikTokStreamKeyGenerator) can unlock the badge even
      // when the plain create_info flag stayed false; an explicit false never hides it.
      chipMulti.hidden = !caps.allowMultiStream && caps.allowMultiStreamScene !== true;
    }
    const chipRaw = $("golive-chip-raw");
    if (chipRaw) {
      const raw = caps.rawStatus === null || caps.rawStatus === undefined ? "" : String(caps.rawStatus);
      chipRaw.hidden = !raw;
      chipRaw.textContent = raw ? `estado: ${clipText(raw, 40)}` : "";
    }
  }

  function goliveRenderSession() {
    const box = $("golive-session");
    if (!box) return;
    box.textContent = "";
    const session = goliveState.session;
    if (!goliveState.streaming || !session) {
      box.appendChild(el("p", "empty", "Sin transmisión activa."));
      return;
    }
    const rows = [
      ["Sala", clipText(session.roomId || "desconocida", 60)],
      ["Formato", session.isDual ? "Doble (horizontal + vertical)" : "Individual"],
      ["Credenciales", clipText(session.redactedCredentials || "redactadas", 220)],
    ];
    rows.forEach((row) => {
      const line = el("div", "golive-session-row");
      line.appendChild(el("span", "golive-session-key", row[0]));
      line.appendChild(el("span", "golive-session-value", row[1]));
      box.appendChild(line);
    });
  }

  // Diagnóstico del puente: por qué una acción está bloqueada. El comando solo
  // devuelve nombres y estados, nunca valores de cookies, tokens ni claves RTMP.
  function goliveFfmpegStatus(d) {
    if (!d) return "";
    if (typeof d.ffmpegStatus === "string") return d.ffmpegStatus;
    return d.ffmpeg ? "found" : "missing";
  }

  function goliveRenderDiagnostics() {
    const box = $("golive-diagnostics");
    if (!box) return;
    const d = goliveState.diagnostics;
    box.textContent = "";
    if (!d) {
      box.hidden = true;
      return;
    }
    const cookies = d.cookies && typeof d.cookies === "object" ? d.cookies : {};
    const signer = d.signer && typeof d.signer === "object" ? d.signer : {};
    const signerLabels = { ready: "presente", missing: "ausente", unreadable: "ilegible" };
    const facts = [];
    facts.push(`Archivo de cookies: cookies.json${cookies.exists ? "" : " (no existe)"}.`);
    if (cookies.failure) {
      facts.push(`Sesión: ${clipText(String(cookies.failure), 60)}.`);
    } else {
      facts.push(`Sesión: ${clipText(cookies.sessionMarker || "sin cookie de sesión", 40)}.`);
    }
    facts.push(
      signer.state === "ready"
        ? `SDK de firmado: presente (${GOLIVE_SDK_ORIGINS[String(signer.origin || "")] || "local"}, ${Math.max(
            1,
            Math.round(Number(signer.bytes || 0) / 1024),
          )} KB).`
        : `SDK de firmado: ${signerLabels[String(signer.state)] || clipText(signer.state || "desconocido", 30)}.`,
    );
    const ffmpegStatus = goliveFfmpegStatus(d);
    if (ffmpegStatus === "found") {
      facts.push(
        `ffmpeg para el relé: encontrado${d.ffmpeg ? ` (origen: ${clipText(String(d.ffmpeg), 70)})` : ""}.`,
      );
      if (d.ffmpegPath) {
        facts.push(`Ruta de ffmpeg: ${clipText(String(d.ffmpegPath), 160)}.`);
      }
    } else {
      facts.push(
        `ffmpeg para el relé: ${ffmpegStatus === "invalid" ? "binario inválido" : "no encontrado"}.`,
      );
      if (d.ffmpegError) facts.push(`Detalle: ${clipText(String(d.ffmpegError), 180)}.`);
      if (d.ffmpegPath) facts.push(`Ruta descartada: ${clipText(String(d.ffmpegPath), 160)}.`);
      facts.push(
        "Recuperación: vuelve a extraer o coloca un ffmpeg.exe PE/x64 válido junto a la aplicación o en %LOCALAPPDATA%\\AFK Live Desk; si está en otra carpeta, define AFKLIVEDESK_FFMPEG_PATH con la ruta completa y reinicia la app.",
      );
    }
    facts.push(`WebView2: ${d.webview2 ? "instalado" : "faltante"}.`);
    facts.push(`Visual C++ Redistributable x64: ${d.vcRedistX64 ? "instalado" : "faltante"}.`);
    if (Array.isArray(d.dualPorts) && d.dualPorts.length)
      facts.push(`Puertos del relé: ${d.dualPorts.join(" / ")}.`);
    const relays = d.relays && typeof d.relays === "object" ? d.relays : null;
    if (relays) {
      const expectsPortrait = Boolean(
        (goliveState.session && goliveState.session.isDual) || relays.portraitFailure,
      );
      if (relays.landscapeFailure) {
        facts.push(`Relé horizontal: ${goliveRelayFailureDetail(relays.landscapeFailure)}`);
      } else if (relays.landscapeActive) {
        facts.push("Relé horizontal: escuchando.");
      } else if (d.activeRoomId && !d.closePending) {
        facts.push("Relé horizontal: inactivo.");
      }
      if (relays.portraitFailure) {
        facts.push(`Relé vertical: ${goliveRelayFailureDetail(relays.portraitFailure)}`);
      } else if (relays.portraitActive) {
        facts.push("Relé vertical: escuchando.");
      } else if (d.activeRoomId && !d.closePending && expectsPortrait) {
        facts.push("Relé vertical: inactivo.");
      }
    }
    if (d.activeRoomId) {
      facts.push(`Sala registrada por la aplicación: ${clipText(d.activeRoomId, 24)}.`);
      if (d.closePending) {
        facts.push("Cierre de la sala: pendiente; pulsa Detener para reintentar.");
        facts.push("Latido de la sala: detenido mientras el cierre está pendiente.");
      } else if (d.heartbeatAlive === true) {
        facts.push("Latido de la sala: activo.");
      } else if (d.heartbeatAlive === false) {
        facts.push("Latido de la sala: agotado o fallido; TikTok pudo haber cerrado el directo.");
      }
    }
    facts.forEach((fact) => box.appendChild(el("p", "golive-diagnostic-line", fact)));
    if (ffmpegStatus !== "found") {
      const copy = el("button", "btn btn-small golive-diagnostic-action", "Copiar variable de ffmpeg");
      copy.type = "button";
      copy.addEventListener("click", () => goliveCopy(GOLIVE_FFMPEG_ENV_EXAMPLE, "AFKLIVEDESK_FFMPEG_PATH"));
      box.appendChild(copy);
    }
    box.hidden = false;
  }

  async function goliveDiagnose(path) {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri) return;
    try {
      goliveState.diagnostics = await goliveInvoke("tiktok_golive_diagnostics", {
        cookiesPath: path || "",
      });
    } catch {
      // El lado del servidor en ejecución aún no expone el comando: nada que mostrar.
      goliveState.diagnostics = null;
    }
    goliveRenderDiagnostics();
    goliveRenderGuide();
  }

  // "streaming" era solo un espejo local: si TikTok cerraba la sala vacía (OBS nunca empujó)
  // o el heartbeat desistía, la UI seguía mostrando "En directo" con relés muertos. Este
  // sondeo reconcilia el flag contra la verdad viva que reporta el puente: sala activa + relés.
  const GOLIVE_POLL_MS = 5000;
  function goliveRelayFailureDetail(failure) {
    const f = failure && typeof failure === "object" ? failure : null;
    const code =
      f && f.exitCode !== undefined && f.exitCode !== null && Number.isFinite(Number(f.exitCode))
        ? `, código ${Number(f.exitCode)}`
        : "";
    const detail = f && f.detail ? `: ${clipText(String(f.detail), 140)}` : "";
    return `detenido${code}${detail}.`;
  }

  function goliveRelayStoppedLabel(kind, failure) {
    return `Relé ${kind} ${goliveRelayFailureDetail(failure)}`;
  }

  function goliveRelayHealth() {
    const relays = goliveState.diagnostics && goliveState.diagnostics.relays;
    if (!relays) return { known: false, degraded: false, detail: "" };
    const expectsPortrait = Boolean(
      (goliveState.session && goliveState.session.isDual) || relays.portraitFailure,
    );
    const problems = [];
    if (!relays.landscapeActive) {
      problems.push(goliveRelayStoppedLabel("horizontal", relays.landscapeFailure));
    }
    if (expectsPortrait && !relays.portraitActive) {
      problems.push(goliveRelayStoppedLabel("vertical", relays.portraitFailure));
    }
    return { known: true, degraded: problems.length > 0, detail: problems.join(" ") };
  }

  async function golivePollLiveState() {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri || goliveState.busy) return;
    const input = $("golive-cookies");
    let diag = null;
    try {
      diag = await goliveInvoke("tiktok_golive_diagnostics", {
        cookiesPath: input ? input.value.trim() : "",
      });
    } catch {
      return; // El sidecar todavía no expone el comando: nada que reconciliar.
    }
    if (goliveState.busy) return;
    goliveState.diagnostics = diag;
    const roomAlive = Boolean(diag && diag.activeRoomId);
    const closePending = Boolean(roomAlive && diag && diag.closePending);
    const heartbeatLost = Boolean(roomAlive && !closePending && diag && diag.heartbeatAlive === false);
    const relayHealth = goliveRelayHealth();
    // Cierre pendiente: los relés ya se detuvieron a propósito y el registro de sala se
    // conserva para reintentar Detener, así que no es un relé degradado ni un latido roto.
    const relayDegraded = roomAlive && !closePending && relayHealth.known && relayHealth.degraded;
    const relayDetail = relayDegraded ? relayHealth.detail : "";
    const wasStreaming = goliveState.streaming;
    const changed =
      roomAlive !== wasStreaming ||
      closePending !== Boolean(goliveState.closePending) ||
      heartbeatLost !== Boolean(goliveState.heartbeatLost) ||
      relayDegraded !== Boolean(goliveState.relayDegraded) ||
      relayDetail !== String(goliveState.relayDetail || "");
    goliveState.closePending = closePending;
    goliveState.heartbeatLost = heartbeatLost;
    goliveState.relayDegraded = relayDegraded;
    goliveState.relayDetail = relayDetail;
    if (!changed) {
      if (roomAlive) {
        goliveRenderDiagnostics();
        goliveRenderPorts();
        goliveRenderGuide();
        goliveRenderSession();
      }
      return;
    }
    goliveState.streaming = roomAlive;
    if (roomAlive) {
      if (closePending) {
        goliveSetError(
          "El cierre de la sala en TikTok quedó pendiente: los relés locales ya están detenidos. Pulsa Detener para reintentar el cierre o finaliza el DIRECTO desde TikTok o TikTok LIVE Studio.",
        );
      } else if (relayDegraded) {
        goliveSetError(
          `La sala sigue abierta en TikTok, pero los relés RTMP locales dejaron de funcionar.${relayDetail ? ` ${relayDetail}` : ""} Detén la transmisión y vuelve a iniciarla con OBS conectado.`,
        );
      } else if (heartbeatLost) {
        goliveSetError(
          "El latido de la sala se agotó o falló; TikTok pudo haber cerrado el directo. Pulsa Detener para reintentar el cierre y vuelve a iniciarla revisando OBS.",
        );
      } else if (!wasStreaming) {
        goliveSetError("");
      }
      goliveRefresh();
      return;
    }
    goliveState.session = null;
    goliveSetError(
      "La aplicación ya no tiene una sala activa: TikTok terminó el directo (el relé no recibió señal de " +
        "OBS) o se detuvo desde otra parte. Revisa la guía de conexión con OBS y vuelve a iniciar.",
    );
    goliveRefresh();
  }

  // --- SDK local de firmado (webmssdk.js): origen real + refresco manual. ---
  // El puente solo reporta metadatos (origen, tamaño, edad, huella): nunca el
  // contenido del archivo, cookies ni tokens.
  const GOLIVE_SDK_ORIGINS = {
    env: "variable de entorno",
    appCache: "local (caché)",
    exe: "junto al ejecutable",
    vendor: "vendor (dev)",
    other: "otra ubicación",
  };

  function goliveSdkLabel(report) {
    if (!report) return "SDK de firmado: estado desconocido.";
    const signer = report.signer && typeof report.signer === "object" ? report.signer : {};
    if (signer.state === "ready") {
      const kb = Math.max(1, Math.round(Number(signer.bytes || 0) / 1024));
      const origin = GOLIVE_SDK_ORIGINS[String(signer.origin || "")] || "local";
      return `SDK de firmado: ${origin}, ${kb} KB${report.stale ? " (caducado)" : ""}.`;
    }
    if (signer.state === "unreadable") return "SDK de firmado: ilegible. Prueba a actualizarlo.";
    return "SDK de firmado: ausente. Inicia sesión o pulsa Actualizar SDK.";
  }

  async function goliveRefreshSdk() {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri) return;
    try {
      goliveState.sdk = await goliveInvoke("tiktok_sdk_status", {});
    } catch {
      // Backend sin el comando todavía (servidor antiguo): nada que mostrar.
      goliveState.sdk = null;
    }
    const line = $("golive-sdk-status");
    if (line) line.textContent = goliveState.sdkNote || goliveSdkLabel(goliveState.sdk);
    goliveRenderGuide();
  }

  // Keys must match the backend's serialized `kind` tag (SdkSyncError in sdk.rs is
  // snake_case). The old camelCase keys missed every variant and fell through to the
  // generic "No se pudo actualizar el SDK (no_url)" line the user reported.
  const GOLIVE_SDK_SYNC_ERRORS = {
    no_url: "No se detectó la URL del SDK: abre la ventana de inicio de sesión de TikTok y reintenta.",
    network: "Fallo de red al descargar el SDK. Revisa la conexión e inténtalo de nuevo.",
    too_small: "El archivo descargado es demasiado pequeño para ser el SDK.",
    bad_content: "El archivo descargado no parece el SDK de firmado.",
    io: "No se pudo escribir la caché local del SDK.",
    no_app_data_dir: "No se pudo localizar la carpeta de datos de la aplicación.",
    timeout: "La actualización del SDK superó el tiempo máximo.",
  };

  async function goliveSdkSync() {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri || goliveState.sdkBusy) return;
    goliveState.sdkBusy = true;
    goliveState.sdkNote = "Actualizando SDK...";
    const btn = $("golive-sdk-sync");
    if (btn) btn.disabled = true;
    await goliveRefreshSdk();
    try {
      const r = await goliveInvoke("tiktok_sdk_sync", { force: true });
      if (r && r.updated) {
        const kb = Math.max(1, Math.round(Number(r.bytes || 0) / 1024));
        const fp = clipText(String(r.fingerprint || "").slice(0, 10), 12);
        goliveState.sdkNote = `SDK actualizado desde ${clipText(r.urlHost || "TikTok", 40)} (${kb} KB, huella ${fp}).`;
        const loginBtn = $("golive-sdk-login");
        if (loginBtn) loginBtn.hidden = true;
      } else if (r && r.warning) {
        goliveState.sdkNote = `Aviso: ${r.warning} Puedes abrir el inicio de sesión o reintentar.`;
        const loginBtn = $("golive-sdk-login");
        if (loginBtn) loginBtn.hidden = false;
      } else {
        goliveState.sdkNote = "SDK ya al día: la caché local es reciente.";
      }
    } catch (err) {
      const kind = err && typeof err === "object" ? String(err.kind || "network") : "network";
      // no_url now carries a concrete `detail` from Rust (window state, probe counts,
      // page scan), so the panel says why instead of repeating a generic sentence.
      const base = GOLIVE_SDK_SYNC_ERRORS[kind] || `No se pudo actualizar el SDK (${clipText(kind, 40)}).`;
      const detail = err && typeof err === "object" && err.detail ? clipText(String(err.detail), 180) : "";
      goliveState.sdkNote = detail ? `${base} Detalle: ${detail}` : base;
      const loginBtn = $("golive-sdk-login");
      if (loginBtn && (kind === "no_url" || kind === "timeout")) loginBtn.hidden = false;
    } finally {
      goliveState.sdkBusy = false;
      if (btn) btn.disabled = false;
    }
    await goliveRefreshSdk();
    void goliveDiagnose(goliveReadPath());
  }

  // ---------- Go Live: panel de seguridad (lista eco de violaciones) ----------
  // Adaptador de solo lectura de /webcast/eco/violation_list/: si la cuenta no expone la
  // lista desde el cliente web, la tarjeta queda en estado de error explícito y no toca el
  // resto del flujo. Solo se muestran textos sanitizados y fechas, nunca ids crudos ni URLs.
  async function goliveSafetyRefresh() {
    if (!IS_DESKTOP_APP || !window.__afklivedeskTauri || goliveState.safetyBusy) return;
    const path = goliveReadPath();
    if (!path) {
      goliveState.safetyError = "Necesitas una sesión de TikTok (cookies.json) para consultar la seguridad.";
      goliveRenderSafety();
      return;
    }
    goliveState.safetyBusy = true;
    goliveRenderSafety();
    try {
      goliveState.safety = await goliveInvoke("tiktok_safety_status", { cookiesPath: path });
      goliveState.safetyError = "";
      goliveState.safetyAt = Date.now();
    } catch (err) {
      goliveState.safety = null;
      goliveState.safetyError = describeGoLiveError(err);
    } finally {
      goliveState.safetyBusy = false;
      goliveRenderSafety();
    }
  }

  function goliveFormatEpoch(seconds) {
    const n = Number(seconds);
    if (!Number.isFinite(n) || n <= 0) return "—";
    return new Date(n * 1000).toLocaleString("es-MX", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function goliveRenderSafety() {
    const statusLine = $("golive-safety-status");
    const table = $("golive-safety-table");
    const button = $("golive-safety-refresh");
    if (button) {
      button.disabled = goliveState.safetyBusy || !goliveReadPath();
      button.textContent = goliveState.safetyBusy ? "Consultando..." : "Consultar";
    }
    if (!statusLine || !table) return;
    if (goliveState.safetyBusy) {
      statusLine.textContent = "Consultando violaciones activas e históricas...";
      table.hidden = true;
      return;
    }
    if (goliveState.safetyError) {
      statusLine.textContent = `No se pudo leer la lista de seguridad: ${clipText(goliveState.safetyError, 180)}`;
      table.hidden = true;
      return;
    }
    const s = goliveState.safety;
    if (!s) {
      statusLine.textContent = "Sin consultar todavía.";
      table.hidden = true;
      return;
    }
    const active = Number(s.activeCount || 0);
    const history = Number(s.historyCount || 0);
    const age = goliveState.safetyAt ? ` · hace ${timeAgo(goliveState.safetyAt)}` : "";
    statusLine.textContent =
      `${active} activa${active === 1 ? "" : "s"} · ${history} histórica${history === 1 ? "" : "s"}` +
      `${s.isEea ? " · cuenta EEA" : ""}${age}.`;
    const tbody = table.querySelector("tbody");
    if (tbody) tbody.textContent = "";
    const rows = Array.isArray(s.records) ? s.records.slice(0, 24) : [];
    if (!rows.length) {
      table.hidden = true;
      return;
    }
    rows.forEach((r) => {
      const tr = document.createElement("tr");
      if (r && r.active) tr.dataset.active = "true";
      const cells = [
        r ? clipText(String(r.room || "—"), 40) : "—",
        r ? clipText(String(r.violation || "—"), 60) : "—",
        r ? clipText(String(r.reason || "—"), 60) : "—",
        goliveFormatEpoch(r && r.startTime),
        goliveFormatEpoch(r && r.endTime),
      ];
      cells.forEach((text) => {
        const td = document.createElement("td");
        td.textContent = text;
        tr.appendChild(td);
      });
      if (tbody) tbody.appendChild(tr);
    });
    table.hidden = false;
  }

  // ---------- Go Live: guía guiada de configuración ----------
  // Se pinta desde el estado ya existente (sesión → SDK → ffmpeg → elegibilidad → OBS →
  // iniciar): cada paso pendiente enlaza con una acción que ya existe en la interfaz.
  function goliveGuideSteps() {
    const path = goliveReadPath();
    const caps = goliveState.capabilities;
    const diag = goliveState.diagnostics;
    const sdkReport = goliveState.sdk;
    const signer = sdkReport && sdkReport.signer ? sdkReport.signer : null;
    const sdkReady = Boolean(signer && signer.state === "ready");
    const steps = [];
    steps.push({
      state: path ? "ok" : "pend",
      label: "Sesión de TikTok",
      detail: path ? "Sesión lista." : "QR, LIVE Studio o la ventana de inicio de sesión.",
      action: path ? "" : "session",
      actionLabel: "Abrir acceso",
    });
    steps.push({
      state: sdkReady ? "ok" : "pend",
      label: "SDK de firmado",
      detail: sdkReady
        ? `Presente, origen: ${GOLIVE_SDK_ORIGINS[String((signer && signer.origin) || "")] || "local"}.`
        : "Pulsa Actualizar SDK.",
      action: sdkReady ? "" : "sdk",
      actionLabel: "Actualizar SDK",
    });
    const ffmpegStatus = goliveFfmpegStatus(diag);
    const ffmpegOk = ffmpegStatus === "found";
    steps.push({
      state: diag ? (ffmpegOk ? "ok" : "error") : "pend",
      label: "ffmpeg",
      detail: !diag
        ? "Se comprueba solo."
        : ffmpegOk
          ? `Listo (${clipText(diag.ffmpeg || "local", 40)}).`
          : ffmpegStatus === "invalid"
            ? "El ffmpeg encontrado no es válido. Coloca un ffmpeg.exe x64 o define AFKLIVEDESK_FFMPEG_PATH."
            : "Falta ffmpeg.exe x64. Colócalo junto a la app o define AFKLIVEDESK_FFMPEG_PATH.",
      action: diag && !ffmpegOk ? "ffmpeg" : "",
      actionLabel: diag && !ffmpegOk ? "Copiar variable" : "",
    });
    steps.push({
      state: caps ? (caps.canGoLive ? "ok" : "error") : "pend",
      label: "Elegibilidad",
      detail: caps
        ? caps.canGoLive
          ? caps.allowMultiStreamScene === false
            ? "Puede iniciar, sin doble formato."
            : "La cuenta puede iniciar DIRECTO."
          : `Bloqueada: ${goliveBlockedLabel(caps.blockedReason)}.`
        : "Verifica la cuenta después de la sesión.",
      action: caps && !caps.canGoLive ? "" : "check",
      actionLabel: "Verificar",
    });
    const closePending = Boolean(goliveState.closePending);
    const heartbeatLost = Boolean(goliveState.heartbeatLost);
    steps.push({
      state: goliveState.streaming && !closePending ? "ok" : "pend",
      label: "Salidas de OBS",
      detail: "19350 landscape y 19351 portrait. H.264 + AAC.",
      action: "",
      actionLabel: "",
    });
    const relayHealth = goliveRelayHealth();
    steps.push({
      state: closePending
        ? "pend"
        : goliveState.streaming
          ? heartbeatLost || relayHealth.degraded
            ? "error"
            : "ok"
          : "pend",
      label: "Iniciar",
      detail: closePending
        ? "El cierre de la sala quedó pendiente. Pulsa Detener o ciérrala en TikTok."
        : goliveState.streaming
          ? (() => {
              if (relayHealth.degraded) {
                return "La sala está abierta, pero un relé local se detuvo. Detén y vuelve a iniciar.";
              }
              if (heartbeatLost) {
                return "El latido de la sala falló. Pulsa Detener y vuelve a iniciar.";
              }
              return "Sala abierta y relés escuchando.";
            })()
          : "Con OBS listo, pulsa Iniciar transmisión.",
      action: goliveState.streaming ? "" : "start",
      actionLabel: "Iniciar",
    });
    return steps;
  }

  function goliveRenderGuide() {
    const list = $("golive-guide");
    if (!list) return;
    list.textContent = "";
    const steps = goliveGuideSteps();
    const currentIndex = steps.findIndex((step) => step.state !== "ok");
    const current = currentIndex >= 0 ? steps[currentIndex] : null;
    steps.forEach((step, index) => {
      const li = document.createElement("li");
      li.className = "golive-guide-step";
      li.dataset.state = step.state;
      li.title = step.detail;
      if (index === currentIndex) li.dataset.current = "true";
      li.appendChild(el("span", "golive-guide-dot"));
      li.lastChild.dataset.state = step.state;
      const wrap = el("div", "golive-guide-body");
      wrap.appendChild(el("strong", "", step.label));
      wrap.appendChild(el("span", "rd-guide-detail", step.detail));
      li.appendChild(wrap);
      if (["ffmpeg", "check"].includes(step.action) && step.state !== "ok" && IS_DESKTOP_APP) {
        const button = el("button", "btn btn-small", step.actionLabel);
        button.type = "button";
        button.dataset.goliveGuide = step.action;
        button.disabled = goliveState.busy;
        li.appendChild(button);
      }
      list.appendChild(li);
    });
    const now = $("golive-guide-now");
    if (now) now.textContent = current ? current.detail : "Listo para transmitir.";
    const action = $("golive-guide-action");
    if (action) {
      if (current && current.action) {
        action.hidden = false;
        action.textContent = current.actionLabel;
        action.dataset.goliveGuide = current.action;
      } else {
        action.hidden = true;
        action.removeAttribute("data-golive-guide");
      }
    }
    emitUi("golive", {
      desktop: IS_DESKTOP_APP,
      steps: steps.map((step) => step.state),
      streaming: goliveState.streaming || Boolean(goliveState.closePending),
      busy: goliveState.busy,
      dual: goliveState.dual,
      category: goliveState.selectedCategory?.name || "",
    });
  }

  function goliveRenderPorts() {
    const live = goliveState.streaming;
    const dual = Boolean(live && goliveState.session && goliveState.session.isDual);
    // Los relés ffmpeg son la verdad: si el diagnóstico está disponible, el estado sale de él
    // (hijos ya reaperados) y no del flag de streaming, que solo refleja la intención de la UI.
    const relays = goliveState.diagnostics && goliveState.diagnostics.relays;
    const rows = [
      ["landscape", relays ? Boolean(relays.landscapeActive) : live, "Horizontal"],
      ["portrait", relays ? Boolean(relays.portraitActive) : dual, "Vertical"],
    ];
    rows.forEach((row) => {
      const stateText = document.querySelector(`[data-port-state="${row[0]}"]`);
      const dot = document.querySelector(`.status-dot[data-port="${row[0]}"]`);
      const failure = relays && typeof relays === "object" ? relays[`${row[0]}Failure`] : null;
      if (stateText) {
        stateText.textContent = row[1] ? "Escuchando" : failure ? "Detenido" : "Inactivo";
        if (failure && !row[1] && failure.detail) {
          stateText.title = clipText(String(failure.detail), 140);
        } else {
          stateText.removeAttribute("title");
        }
      }
      if (dot) dot.dataset.state = row[1] ? "live" : "idle";
    });
  }

  function goliveRefresh() {
    const busy = goliveState.busy;
    const streaming = goliveState.streaming;
    const caps = goliveState.capabilities;
    const check = $("golive-check");
    if (check) check.disabled = busy;
    const qrNew = $("golive-qr-new");
    if (qrNew) qrNew.disabled = busy || goliveLogin.qrActive;
    const qrBrowser = $("golive-qr-browser");
    if (qrBrowser) qrBrowser.disabled = busy || goliveLogin.browserActive;
    const qrCancel = $("golive-qr-cancel");
    // The QR window can be cancelled too, not only the native ticket.
    if (qrCancel) {
      qrCancel.disabled =
        busy ||
        (!goliveLogin.qrActive && !(goliveLogin.browserActive && goliveLogin.noteId === "golive-qr-state"));
    }
    const studioBtn = $("golive-studio-import");
    if (studioBtn) studioBtn.disabled = busy;
    const browserBtn = $("golive-browser-open");
    if (browserBtn) browserBtn.disabled = busy || goliveLogin.browserActive;
    const start = $("golive-start");
    if (start) start.disabled = busy || streaming || !IS_DESKTOP_APP;
    const stop = $("golive-stop");
    if (stop) stop.disabled = busy || !streaming;
    const dual = $("golive-dual");
    if (dual) {
      // El doble formato siempre estaba disponible pre-creación (TikTok decide al crear la
      // sala), salvo que la sonda game/basic/create_info?scene=1 —parity con
      // TikTokStreamKeyGenerator— reporte allow_multi_stream explícitamente en false: entonces
      // pedirlo solo crearía una sala horizontal huérfana de segunda señal, así que se apaga.
      const scene = caps ? caps.allowMultiStreamScene : undefined;
      if (scene === false && !streaming) goliveState.dual = false;
      dual.disabled = busy || streaming || scene === false;
      dual.setAttribute("aria-checked", goliveState.dual ? "true" : "false");
      dual.classList.toggle("is-on", goliveState.dual);
      const hint = $("golive-dual-hint");
      if (hint) {
        hint.textContent =
          scene === false
            ? "TikTok no habilitó el doble formato en esta cuenta. La sala se creará solo en horizontal."
            : scene === true
              ? "TikTok habilitó el doble formato: al crear la sala se pedirá también la señal vertical."
              : "Pide la señal vertical al crear la sala. Si TikTok no la concede, sigue en horizontal.";
      }
    }
    const closePending = Boolean(goliveState.closePending);
    const heartbeatLost = Boolean(goliveState.heartbeatLost);
    const canUpdate = streaming && !closePending;
    const updateBtn = $("golive-update");
    if (updateBtn) {
      updateBtn.hidden = !canUpdate;
      updateBtn.disabled = busy || !canUpdate;
    }
    const updateHint = $("golive-update-hint");
    if (updateHint) updateHint.hidden = !canUpdate;
    goliveRenderChips();
    goliveRenderPorts();
    goliveRenderSession();
    goliveRenderDiagnostics();
    goliveRenderGuide();
    goliveRenderSafety();
    if (!busy) {
      if (streaming && closePending) goliveSetStatus("waiting", "Cierre pendiente");
      else if (streaming && goliveState.relayDegraded) goliveSetStatus("error", "Relé detenido");
      else if (streaming && heartbeatLost) goliveSetStatus("error", "Latido agotado");
      else if (streaming) goliveSetStatus("live", "En directo");
      else if (caps && caps.canGoLive) goliveSetStatus("waiting", "Listo para iniciar");
      else if (caps) goliveSetStatus("error", "Cuenta no habilitada");
      else goliveSetStatus("idle", "Sin verificar");
    }
  }

  async function goliveRunCommand(fn) {
    goliveState.busy = true;
    goliveSetError("");
    goliveRefresh();
    try {
      await fn();
    } catch (err) {
      goliveSetError(describeGoLiveError(err));
      // Un fallo sin contexto visible era el problema original: al error real le
      // acompañamos ahora el estado del puente (SDK, ffmpeg, archivo de sesión).
      void goliveDiagnose(goliveReadPath());
    } finally {
      goliveState.busy = false;
      goliveRefresh();
    }
  }

  function goliveReadPath() {
    try {
      return localStorage.getItem(GOLIVE_LS_PATH) || "";
    } catch {
      return "";
    }
  }

  function goliveSavePath(value) {
    try {
      localStorage.setItem(GOLIVE_LS_PATH, value);
    } catch {
      /* almacenamiento no disponible */
    }
  }

  async function goliveCheck() {
    const input = $("golive-cookies");
    const path = ((input && input.value) || "").trim();
    if (!path) {
      goliveSetError("Indica la ruta del archivo cookies.json.");
      return;
    }
    goliveSavePath(path);
    void goliveLoadTopics();
    goliveSetStatus("connecting", "Comprobando elegibilidad...");
    const regionSel = $("golive-region");
    const region = ((regionSel && regionSel.value) || "").trim();
    const caps = await goliveInvoke("tiktok_check_eligibility", {
      cookiesPath: path,
      ...(region ? { region: region } : {}),
    });
    goliveState.capabilities = {
      canGoLive: Boolean(caps && caps.canGoLive),
      allowMultiStream: Boolean(caps && caps.allowMultiStream),
      // Tri-state: true/false solo cuando la sonda scene=1 respondió; null = sin datos.
      allowMultiStreamScene:
        caps && typeof caps.allowMultiStreamScene === "boolean" ? caps.allowMultiStreamScene : null,
      rawStatus: caps && caps.rawStatus !== undefined ? caps.rawStatus : null,
      blockedReason: caps && caps.blockedReason ? String(caps.blockedReason) : null,
    };
    if (!goliveState.capabilities.canGoLive) {
      goliveSetError(
        `No se puede iniciar el DIRECTO: ${goliveBlockedLabel(goliveState.capabilities.blockedReason)}.`,
      );
      void goliveDiagnose(path);
    } else {
      // Cuenta apta: refresca también el panel de seguridad (violaciones activas/históricas).
      void goliveSafetyRefresh();
    }
  }

  async function goliveStart() {
    const pathInput = $("golive-cookies");
    const path = ((pathInput && pathInput.value) || "").trim();
    if (!path) {
      goliveSetError("Indica la ruta del archivo cookies.json.");
      return;
    }
    const titleInput = $("golive-title");
    const title = ((titleInput && titleInput.value) || "").trim();
    if (!title) {
      goliveSetError("El título de la transmisión es obligatorio.");
      return;
    }
    const category = goliveState.selectedCategory;
    if (!category || (!category.categoryId && !category.hashtagId)) {
      goliveSetError("Selecciona una categoría para iniciar la transmisión.");
      return;
    }
    goliveSavePath(path);
    const config = { title: title, dualLayout: goliveState.dual };
    if (category.categoryId) config.categoryId = category.categoryId;
    if (category.hashtagId) config.topicId = category.hashtagId;
    // TikTok receives only the existing room fields; category and topic ids come from this one selection.
    const gameTagId = goliveSelectedGameId();
    const gameSearchText = (($("golive-game-search") && $("golive-game-search").value) || "").trim();
    if (gameTagId === null && gameSearchText) {
      goliveSetError("Elige un juego de las sugerencias o escribe un game_tag_id numérico válido.");
      return;
    }
    if (gameTagId !== null) config.gameTagId = gameTagId;
    config.ageRestricted = $("golive-age")?.checked === true;
    config.genReplay = $("golive-replay")?.checked === true;
    const regionSel = $("golive-region");
    const region = ((regionSel && regionSel.value) || "").trim();
    if (region) config.region = region;
    goliveSetStatus("connecting", "Abriendo la sala en TikTok...");
    try {
      const session = await goliveInvoke("tiktok_start_stream", { cookiesPath: path, config: config });
      goliveState.streaming = true;
      goliveState.closePending = false;
      goliveState.heartbeatLost = false;
      goliveState.relayDegraded = false;
      goliveState.relayDetail = "";
      goliveState.session = session || null;
      if (goliveState.dual && session && session.isDual === false) {
        goliveSetError(
          "TikTok no concedió la señal vertical al crear la sala. El directo continúa en formato horizontal; puedes detenerlo y reintentar con doble formato.",
        );
        toast("TikTok no concedió el doble formato. El directo sigue en horizontal.", "warn");
      } else {
        toast("La sala de transmisión está abierta. Configura OBS hacia el relé activo.", "ok");
      }
    } catch (err) {
      const data = err && err.data && typeof err.data === "object" ? err.data : err;
      if (data && String(data.kind) === "already_active") {
        // The server already streams; mirror that state instead of blocking the UI.
        goliveState.streaming = true;
        goliveState.session = null;
      }
      throw err;
    }
  }

  async function goliveUpdateLive() {
    if (goliveState.closePending) {
      goliveSetError(
        "El cierre de la sala está pendiente. Pulsa Detener para reintentar el cierre o finaliza el DIRECTO desde TikTok.",
      );
      return;
    }
    if (!goliveState.streaming) {
      goliveSetError("Inicia una transmisión para actualizar el título y la categoría en vivo.");
      return;
    }
    const titleInput = $("golive-title");
    const title = ((titleInput && titleInput.value) || "").trim();
    if (!title) {
      goliveSetError("El título de la transmisión es obligatorio.");
      return;
    }
    const category = goliveState.selectedCategory;
    if (!category || (!category.categoryId && !category.hashtagId)) {
      goliveSetError("Selecciona una categoría para actualizar la transmisión.");
      return;
    }
    goliveState.busy = true;
    goliveSetError("");
    goliveRefresh();
    const payload = { title: title };
    if (category.categoryId) payload.categoryId = category.categoryId;
    // El ID de juego también se puede mover en vivo (room/update acepta game_tag_id).
    const gameTagId = goliveSelectedGameId();
    const gameSearchText = (($("golive-game-search") && $("golive-game-search").value) || "").trim();
    if (gameTagId === null && gameSearchText) {
      goliveState.busy = false;
      goliveRefresh();
      goliveSetError("Elige un juego de las sugerencias o escribe un game_tag_id numérico válido.");
      return;
    }
    if (gameTagId !== null) payload.gameTagId = gameTagId;
    try {
      await goliveInvoke("tiktok_update_stream", payload);
      const updated = ["el título"];
      if (category.categoryId) updated.push("la categoría");
      if (gameTagId !== null) updated.push("el juego");
      toast(`${updated.join(", ")} ${updated.length === 1 ? "actualizado" : "actualizados"} en vivo.`, "ok");
    } catch (err) {
      goliveSetError(
        `No se pudieron actualizar los datos en vivo: ${describeGoLiveError(err)} La transmisión y los relés siguen activos.`,
      );
      toast("No se pudo actualizar en vivo; el directo sigue activo.", "warn");
    } finally {
      goliveState.busy = false;
      goliveRefresh();
    }
  }

  async function goliveStop() {
    const result = await goliveInvoke("tiktok_stop_stream", {});
    const stopped = result && typeof result.relaysStopped === "number" ? result.relaysStopped : 0;
    const stillOpen = Boolean(result && result.roomId && result.roomFinished === false);
    if (stillOpen) {
      // El backend conserva el registro de sala para reintentar el cierre: la UI sigue
      // en modo transmisión (Detener habilitado, Iniciar bloqueado) hasta confirmarlo.
      goliveState.streaming = true;
      goliveState.closePending = true;
      goliveState.heartbeatLost = false;
      goliveState.relayDegraded = false;
      goliveState.relayDetail = "";
      const reason = result.finishReason ? ` (${clipText(String(result.finishReason), 200)})` : "";
      goliveSetError(
        `El relé local se detuvo${stopped ? ` (procesos cerrados: ${stopped})` : ""}, pero TikTok no cerró la sala${reason}. Pulsa Detener de nuevo para reintentar el cierre o finaliza el DIRECTO desde TikTok o TikTok LIVE Studio.`,
      );
      toast("Relé detenido. El cierre de la sala en TikTok quedó pendiente.", "warn");
      return;
    }
    goliveState.streaming = false;
    goliveState.closePending = false;
    goliveState.heartbeatLost = false;
    goliveState.relayDegraded = false;
    goliveState.relayDetail = "";
    goliveState.session = null;
    goliveState.capabilities = null;
    if (result && result.roomFinished) {
      toast("Transmisión detenida y sala cerrada en TikTok.", "ok");
    } else {
      toast(
        stopped > 0 ? `Transmisión detenida. Relés cerrados: ${stopped}.` : "Transmisión detenida.",
        "ok",
      );
    }
  }

  function goliveCopyDone(label) {
    toast(`Copiado al portapapeles: ${label || "URL RTMP"}.`, "ok");
  }

  function goliveCopyFallback(text, label) {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    try {
      document.execCommand("copy");
      goliveCopyDone(label);
    } catch {
      toast("No se pudo copiar el texto.", "error");
    }
    document.body.removeChild(area);
  }

  function goliveCopy(text, label) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(
        () => goliveCopyDone(label),
        () => goliveCopyFallback(text, label),
      );
      return;
    }
    goliveCopyFallback(text, label);
  }

  // ---------- Go Live: modos de obtención de sesión (QR / LIVE Studio / navegador) ----------
  const GOLIVE_LS_MODE = "afklivedesk.golive.method";
  const goliveLogin = {
    qrTimer: 0,
    browserTimer: 0,
    qrActive: false,
    browserActive: false,
    // Panel that owns the WebView2 login slot: the QR window and the plain login
    // window share the same command and status, only the note they write changes.
    noteId: "golive-browser-note",
  };

  function goliveNoteId() {
    return goliveLogin.noteId === "golive-qr-state" ? "golive-qr-state" : "golive-browser-note";
  }

  function goliveNote(id, text) {
    const note = $(id);
    if (!note) return;
    note.textContent = text ? clipText(text, 180) : "";
    note.hidden = !text;
  }

  function goliveStopQrPoll() {
    if (goliveLogin.qrTimer) clearInterval(goliveLogin.qrTimer);
    goliveLogin.qrTimer = 0;
  }

  function goliveStopBrowserPoll() {
    if (goliveLogin.browserTimer) clearInterval(goliveLogin.browserTimer);
    goliveLogin.browserTimer = 0;
  }

  function goliveSetMode(mode) {
    document.querySelectorAll("[data-golive-mode]").forEach((tab) => {
      tab.setAttribute("aria-selected", tab.dataset.goliveMode === mode ? "true" : "false");
    });
    document.querySelectorAll("[data-golive-panel]").forEach((panel) => {
      panel.hidden = panel.dataset.golivePanel !== mode;
    });
    if (mode !== "qr") {
      goliveStopQrPoll();
      goliveLogin.qrActive = false;
    }
    // The QR window owns the same backend slot as the login window; keep polling it
    // while the panel that started it stays visible.
    const keepsBrowserFlow =
      mode === "browser" || (mode === "qr" && goliveLogin.noteId === "golive-qr-state");
    if (!keepsBrowserFlow) {
      goliveStopBrowserPoll();
      goliveLogin.browserActive = false;
    }
    try {
      localStorage.setItem(GOLIVE_LS_MODE, mode);
    } catch {
      /* almacenamiento no disponible */
    }
    goliveRefresh();
  }

  // Adopta la ruta devuelta por un método de sesión: rellena el campo, persiste
  // solo la ruta (nunca valores de cookies) y verifica la elegibilidad.
  function goliveAdoptPath(path) {
    if (!path) return;
    const input = $("golive-cookies");
    if (input) input.value = path;
    goliveSavePath(path);
    void goliveRunCommand(goliveCheck);
  }

  async function goliveQrTick() {
    try {
      const res = await goliveInvoke("tiktok_qr_poll", {});
      const status = res && res.status ? String(res.status) : "";
      if (status === "confirmed") {
        goliveStopQrPoll();
        goliveLogin.qrActive = false;
        const img = $("golive-qr-img");
        if (img) img.hidden = true;
        goliveNote("golive-qr-state", "Sesión guardada. Comprobando la cuenta...");
        goliveAdoptPath(res.cookiesPath);
      } else if (status === "scanned") {
        goliveNote("golive-qr-state", "Escaneado. Confirma el acceso en el teléfono.");
      }
    } catch (err) {
      goliveStopQrPoll();
      goliveLogin.qrActive = false;
      const img = $("golive-qr-img");
      if (img) img.hidden = true;
      goliveNote("golive-qr-state", describeGoLiveError(err));
    }
    goliveRefresh();
  }

  async function goliveQrNew() {
    const res = await goliveInvoke("tiktok_qr_start", {});
    const payload = res && res.imageBase64 ? String(res.imageBase64) : "";
    const img = $("golive-qr-img");
    if (img && payload) {
      img.src = payload.startsWith("data:") ? payload : `data:image/png;base64,${payload}`;
      img.hidden = false;
    }
    goliveNote("golive-qr-state", "Escanea el código con la aplicación de TikTok.");
    goliveLogin.qrActive = true;
    goliveStopQrPoll();
    goliveLogin.qrTimer = setInterval(() => void goliveQrTick(), 2000);
    goliveRefresh();
  }

  async function goliveQrCancel() {
    const ownedBrowserFlow = goliveLogin.browserActive && goliveLogin.noteId === "golive-qr-state";
    goliveStopQrPoll();
    goliveLogin.qrActive = false;
    if (ownedBrowserFlow) {
      goliveStopBrowserPoll();
      goliveLogin.browserActive = false;
    }
    try {
      await goliveInvoke("tiktok_qr_cancel", {});
    } catch {
      /* el backend ya canceló el boleto; nada que reportar */
    }
    const img = $("golive-qr-img");
    if (img) img.hidden = true;
    goliveNote(
      "golive-qr-state",
      ownedBrowserFlow
        ? "QR cancelado. Cierra la ventana de TikTok si sigue abierta."
        : "Inicio de sesión por QR cancelado.",
    );
    goliveRefresh();
  }

  async function goliveStudioImport() {
    const res = await goliveInvoke("tiktok_import_live_studio", {});
    if (res && res.cookiesPath) {
      goliveNote(
        "golive-studio-note",
        `Sesión importada de LIVE Studio (${res.cookieCount} cookies). Comprobando la cuenta...`,
      );
      goliveAdoptPath(res.cookiesPath);
    }
  }

  async function goliveBrowserTick() {
    try {
      const st = await goliveInvoke("tiktok_browser_login_status", {});
      const state = st && st.state ? String(st.state) : "";
      const noteId = goliveNoteId();
      if (state === "saved") {
        goliveStopBrowserPoll();
        goliveLogin.browserActive = false;
        const img = $("golive-qr-img");
        if (img) img.hidden = true;
        goliveNote(noteId, "Sesión guardada. Comprobando la cuenta...");
        goliveRefresh();
        goliveAdoptPath(st.cookiesPath);
        void goliveRefreshSdk();
      } else if (state === "failed") {
        goliveStopBrowserPoll();
        goliveLogin.browserActive = false;
        goliveNote(noteId, describeGoLiveError(st.error || { kind: "login" }));
        goliveRefresh();
      }
    } catch {
      /* fallo transitorio del puente: la próxima ronda reintenta */
    }
  }

  // Both login windows share the same backend slot; only the note and the mode differ.
  async function goliveOpenLoginWindow(mode, noteId, waitingText) {
    await goliveInvoke("tiktok_browser_login_start", mode ? { mode: mode } : {});
    goliveLogin.noteId = noteId;
    goliveNote(noteId, waitingText);
    goliveLogin.browserActive = true;
    goliveStopBrowserPoll();
    goliveLogin.browserTimer = setInterval(() => void goliveBrowserTick(), 2000);
    goliveRefresh();
  }

  async function goliveBrowserOpen() {
    await goliveOpenLoginWindow(
      null,
      "golive-browser-note",
      "Esperando el inicio de sesión en la ventana de TikTok...",
    );
  }

  async function goliveQrBrowserOpen() {
    await goliveOpenLoginWindow(
      "qr",
      "golive-qr-state",
      "Abre el código QR en la ventana de TikTok, escanea con la app y confirma...",
    );
  }

  function mountGoLive() {
    const note = $("golive-bridge-note");
    const desktop = $("golive-desktop");
    if (!IS_DESKTOP_APP) {
      if (note) note.hidden = false;
      if (desktop) desktop.hidden = true;
    }
    const pathInput = $("golive-cookies");
    if (IS_DESKTOP_APP) {
      if (pathInput) pathInput.value = goliveReadPath();
      void goliveDiagnose(pathInput ? pathInput.value : "");
      void goliveRefreshSdk();
      void golivePollLiveState();
      setInterval(() => void golivePollLiveState(), GOLIVE_POLL_MS);
    }
    void goliveLoadTopics();
    if (pathInput) {
      pathInput.addEventListener("change", () => void goliveLoadTopics());
    }
    const categorySearch = $("golive-category-search");
    if (categorySearch) {
      categorySearch.addEventListener("focus", () => {
        const selected = goliveState.selectedCategory;
        const query = selected && categorySearch.value === selected.name ? "" : categorySearch.value;
        goliveRenderCategoryMenu(query);
      });
      categorySearch.addEventListener("input", goliveHandleCategoryInput);
      categorySearch.addEventListener("keydown", goliveHandleCategoryKeydown);
    }
    const categoryMenu = $("golive-category-menu");
    if (categoryMenu) {
      categoryMenu.addEventListener("click", (event) => {
        const option = event.target && event.target.closest ? event.target.closest("[data-index]") : null;
        if (!option) return;
        const index = Number(option.dataset.index);
        if (Number.isInteger(index)) goliveChooseCategory(goliveState.categoryResults[index]);
      });
    }
    const categoryRefresh = $("golive-topic-refresh");
    if (categoryRefresh) categoryRefresh.addEventListener("click", () => void goliveLoadTopics(true));
    const regionSelect = $("golive-region");
    if (regionSelect) regionSelect.addEventListener("change", () => void goliveLoadTopics(false));
    const gameSearch = $("golive-game-search");
    if (gameSearch) {
      gameSearch.addEventListener("input", goliveHandleGameInput);
      gameSearch.addEventListener("keydown", goliveHandleGameKeydown);
      gameSearch.addEventListener("focus", () => {
        if (!gameSearch.value.trim()) void goliveSearchGames("");
      });
    }
    const gameMenu = $("golive-game-menu");
    if (gameMenu) {
      gameMenu.addEventListener("click", (event) => {
        const option = event.target && event.target.closest ? event.target.closest("[data-index]") : null;
        if (!option) return;
        const index = Number(option.dataset.index);
        if (Number.isInteger(index)) goliveChooseGame(goliveState.gameResults[index]);
      });
    }
    document.addEventListener("click", (event) => {
      const box = $("golive-game-box");
      if (box && event.target && !box.contains(event.target)) goliveCloseGameMenu();
      const categoryBox = $("golive-category-box");
      if (categoryBox && event.target && !categoryBox.contains(event.target)) goliveCloseCategoryMenu();
    });
    document.querySelectorAll("[data-golive-mode]").forEach((tab) => {
      tab.addEventListener("click", () => goliveSetMode(tab.dataset.goliveMode || "cookies"));
    });
    let savedMode = "cookies";
    try {
      savedMode = localStorage.getItem(GOLIVE_LS_MODE) || "cookies";
    } catch {
      /* almacenamiento no disponible */
    }
    if (!["cookies", "qr", "studio", "browser"].includes(savedMode)) savedMode = "cookies";
    goliveSetMode(savedMode);
    const qrBrowserBtn = $("golive-qr-browser");
    if (qrBrowserBtn) {
      qrBrowserBtn.addEventListener("click", () => void goliveRunCommand(goliveQrBrowserOpen));
    }
    const qrNewBtn = $("golive-qr-new");
    if (qrNewBtn) qrNewBtn.addEventListener("click", () => void goliveRunCommand(goliveQrNew));
    const qrCancelBtn = $("golive-qr-cancel");
    if (qrCancelBtn) qrCancelBtn.addEventListener("click", () => void goliveRunCommand(goliveQrCancel));
    const studioBtn = $("golive-studio-import");
    if (studioBtn) studioBtn.addEventListener("click", () => void goliveRunCommand(goliveStudioImport));
    const browserBtn = $("golive-browser-open");
    if (browserBtn) browserBtn.addEventListener("click", () => void goliveRunCommand(goliveBrowserOpen));
    const check = $("golive-check");
    if (check) check.addEventListener("click", () => void goliveRunCommand(goliveCheck));
    const start = $("golive-start");
    if (start) start.addEventListener("click", () => void goliveRunCommand(goliveStart));
    const stop = $("golive-stop");
    if (stop) stop.addEventListener("click", () => void goliveRunCommand(goliveStop));
    const updateLive = $("golive-update");
    if (updateLive) updateLive.addEventListener("click", () => void goliveUpdateLive());
    const sdkSyncBtn = $("golive-sdk-sync");
    if (sdkSyncBtn) sdkSyncBtn.addEventListener("click", () => void goliveSdkSync());
    const sdkLoginBtn = $("golive-sdk-login");
    if (sdkLoginBtn) {
      sdkLoginBtn.addEventListener("click", () => {
        void goliveRunCommand(goliveBrowserOpen);
        void goliveSdkSync();
      });
    }
    const safetyBtn = $("golive-safety-refresh");
    if (safetyBtn) safetyBtn.addEventListener("click", () => void goliveSafetyRefresh());
    // Delegación de la guía: cada paso enlaza con la acción que ya existe arriba.
    const guide = document.querySelector(".golive-guide-card");
    if (guide) {
      guide.addEventListener("click", (event) => {
        const btn = event.target && event.target.closest ? event.target.closest("[data-golive-guide]") : null;
        if (!btn) return;
        const action = btn.dataset.goliveGuide;
        if (action === "sdk") void goliveSdkSync();
        else if (action === "session") goliveSetMode("qr");
        else if (action === "check") void goliveRunCommand(goliveCheck);
        else if (action === "start") void goliveRunCommand(goliveStart);
        else if (action === "ffmpeg") goliveCopy(GOLIVE_FFMPEG_ENV_EXAMPLE, "AFKLIVEDESK_FFMPEG_PATH");
      });
    }
    if (goliveReadPath()) void goliveSafetyRefresh();
    const dual = $("golive-dual");
    if (dual) {
      dual.addEventListener("click", () => {
        if (dual.disabled) return;
        goliveState.dual = !goliveState.dual;
        goliveRefresh();
      });
    }
    document.querySelectorAll("[data-copy-rtmp]").forEach((button) => {
      button.addEventListener("click", () =>
        goliveCopy(button.dataset.copyRtmp || "", button.dataset.copyLabel),
      );
    });
    goliveRefresh();
  }

  function refreshGoLive() {
    goliveRefresh();
  }

  // ---------- Boot ----------
  async function boot() {
    applyTheme(getTheme());
    syncThemeChoice();
    await loadStatus();
    await loadSettings();
    renderAccountIdentity();
    renderChatHistoryStatus();
    void refreshStorageSummary();
    void checkStartupUpdate();
    await loadHistory();
    await loadEventCatalog();
    await loadMediaLibrary();
    await loadRules();
    resetRuleForm();
    ttsBindUnlock();
    connectWs();
    fillTtsSettings();
    wireTtsForm();
    wireSoundboard();
    void loadSoundboard();
    wireHudPanel();
    void loadHudConfig();
    renderOverlayControls();
    renderOverlayLinks();
    mountGoLive();
    emitUi("ready");
    // Reflect the deep-linked view (or Inicio) in the header, sidebar and document title.
    showView(state.view, { history: location.hash ? "replace" : "none" });
    setInterval(() => {
      if (document.visibilityState === "visible" && !state.serverOnline) loadStatus();
    }, 15000);
    // Keep the health lines (uptime, last event, retries) fresh without a server push.
    setInterval(() => {
      if (
        document.visibilityState === "visible" &&
        state.status &&
        (state.view === "inicio" || document.querySelector(".rd-global .rd-drawer:not([hidden])"))
      )
        renderStatus();
    }, 10000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") loadStatus();
    });
  }

  boot();
})();
