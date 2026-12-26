/**
 * Utilidades compartidas de AFK LiveDesk (sin navegación ni sidebar propios).
 * Módulo ES sin build; los estilos viven en ./app.css y la app principal es multichat.html.
 *
 * Exporta helpers DOM y de red, resolución de tema claro/oscuro (con migración de valores
 * guardados legacy), y el puente de audio/reproductor de la app de escritorio:
 *
 *   THEME_SNIPPET                   Script de <head> que fija data-theme antes del CSS.
 *   token, isDesktop                Token de la página y detección del shell de escritorio.
 *   el, img, safeUrl, avatar, profileUrl, profileLink, pill, icon, debounce, toast
 *   withToken, errorMessage, api   Fetch con token y errores legibles.
 *   getUsername, saveUsername, normalizeUsername, onUsernameChange
 *   normalizeTheme, getTheme, themeColors, setTheme   Solo "light" y "dark" (por defecto "dark").
 *   getAppAudio, setAppAudio, onAppAudio, onPlayer, playerCommand
 *
 * No monta shell ni navegación: multichat.html concentra las vistas de la aplicación.
 */

export const USERNAME = /^[a-z0-9._]{1,32}$/;
export const INVALID_USERNAME =
  "Ese nombre de usuario de TikTok no es válido. Usa letras, números, puntos y guiones bajos.";

export const THEME_SNIPPET =
  '<script>try{var themes={light:1,dark:1,paper:1,midnight:1,forest:1,ember:1,contrast:1};var t=localStorage.getItem("afklivedesk.theme");if(t&&(t.charCodeAt(0)===123||t.charCodeAt(0)===34))t=JSON.parse(t);if(t&&typeof t==="object")t=t.theme||t.mode||t.name;t=String(t||"dark").toLowerCase();if(t==="claro")t="light";if(t==="oscuro"||t==="night"||t==="system"||!themes[t])t="dark";document.documentElement.dataset.theme=t;document.documentElement.dataset.scheme=t==="light"||t==="paper"?"light":"dark"}catch{document.documentElement.dataset.theme="dark";document.documentElement.dataset.scheme="dark"}</script>';

const USERNAME_KEY = "afklivedesk.username";
const THEME_KEY = "afklivedesk.theme";
const APP_AUDIO_KEY = "afklivedesk.appAudio";
const THEMES = ["light", "dark", "paper", "midnight", "forest", "ember", "contrast"];
const PLAYER_OFFLINE_MS = 5000;
const SVG_NS = "http://www.w3.org/2000/svg";

export const token = new URLSearchParams(location.search).get("token") ?? "";

// ---------- Desktop bridge (Tauri v2) ----------
// The Tauri shell injects window.__afklivedeskTauri through initialization_script. Pages still
// speak through window.afklivedeskDesktop (the desktop bridge contract), so
// build that facade here and back its `updates` object with the server's /api/updates
// endpoints. Browser sessions get no bridge: isDesktop stays false and the updates panel
// keeps working without install (it can still check and download).

function makeUpdatesShim() {
  let state = { status: "idle", channel: "stable" };
  let downloadedPath = "";
  const listeners = new Set();
  const emit = () => listeners.forEach((cb) => cb({ ...state }));
  const setState = (next) => {
    state = { ...state, ...next };
    emit();
    return { ...state };
  };
  const api = async (path, init) => {
    const url = new URL(path, location.origin);
    if (token) url.searchParams.set("token", token);
    const res = await fetch(url, init);
    const data = await res.json().catch(() => null);
    if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
    return data;
  };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  return {
    getState: async () => ({ ...state }),
    onState(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    async setChannel(channel) {
      const data = await api("/api/updates/channel", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channel }),
      });
      return setState({ channel: data.updateChannel ?? channel });
    },
    async check() {
      setState({ status: "checking" });
      try {
        const r = await api("/api/updates/check");
        if (r.error && !r.latestTag) {
          return setState({ status: "error", errorContext: "check", message: r.error, channel: r.channel });
        }
        return setState({
          status: r.available ? "available" : "up-to-date",
          errorContext: undefined,
          channel: r.channel,
          currentVersion: r.currentVersion,
          availableVersion: r.latestTag ? String(r.latestTag).replace(/^v/i, "") : undefined,
          message: r.notes ?? (r.available ? `Hay una actualización (${r.latestTag}).` : "Ya estás al día."),
        });
      } catch (error) {
        return setState({ status: "error", errorContext: "check", message: String(error?.message ?? error) });
      }
    },
    async download() {
      try {
        await api("/api/updates/install", { method: "POST" });
      } catch (error) {
        return setState({
          status: "error",
          errorContext: "download",
          message: String(error?.message ?? error),
        });
      }
      // The server may still be preparing (checking the release, resolving the asset):
      // "idle"/"checking" are pending states, not errors. Only a real "error" state, the
      // deadline or three consecutive lost polls stop the wait.
      const deadline = Date.now() + 90_000;
      let failures = 0;
      for (;;) {
        let s;
        try {
          s = await api("/api/updates/status");
          failures = 0;
        } catch (error) {
          failures += 1;
          if (failures >= 3) {
            return setState({
              status: "error",
              errorContext: "download",
              message: `Sin respuesta del servidor: ${String(error?.message ?? error)}`,
            });
          }
          await sleep(1000);
          continue;
        }
        if (s.status === "downloading") {
          const mb = (n) => (n / 1024 / 1024).toFixed(1);
          setState({
            status: "downloading",
            errorContext: undefined,
            downloadPercent: s.percent,
            message: `${mb(s.receivedBytes)} MB de ${mb(s.totalBytes || s.receivedBytes || 1)} MB`,
          });
          await sleep(1000);
          continue;
        }
        if (s.status === "downloaded") {
          downloadedPath = s.filePath ?? "";
          return setState({
            status: "downloaded",
            errorContext: undefined,
            downloadPercent: 100,
            availableVersion: s.tag ? String(s.tag).replace(/^v/i, "") : state.availableVersion,
            message: `Instalador listo: ${s.assetName}`,
          });
        }
        if (s.status === "error") {
          return setState({
            status: "error",
            errorContext: s.phase ?? "download",
            message: s.message ?? "Error al descargar.",
          });
        }
        if (Date.now() > deadline) {
          return setState({
            status: "error",
            errorContext: "download",
            message: "La descarga no empezó a tiempo. Vuelve a intentarlo.",
          });
        }
        setState({ status: "downloading", downloadPercent: 0, message: "Preparando descarga…" });
        await sleep(1000);
      }
    },
    async install() {
      if (!window.__afklivedeskTauri?.invoke) {
        return setState({
          status: "error",
          errorContext: "install",
          message: downloadedPath
            ? `Abre el instalador manualmente: ${downloadedPath}`
            : "Inicia la descarga antes de instalar.",
        });
      }
      if (!downloadedPath) throw new Error("Primero descarga el instalador.");
      await window.__afklivedeskTauri.invoke("install_update_package", { path: downloadedPath });
      return setState({ status: "downloaded", message: "Instalando… la aplicación se cerrará." });
    },
  };
}

/**
 * The desktop shell injects `window.__afklivedeskTauri` in every window it builds. The
 * loading screen is created by Tauri itself and only exposes the global API, so the
 * bridge is rebuilt on top of `window.__TAURI__.core` when it is missing.
 */
function ensureTauriBridge() {
  if (window.__afklivedeskTauri) return;
  const core = window.__TAURI__ && window.__TAURI__.core;
  if (!core || typeof core.invoke !== "function") return;
  const platformName = window.__TAURI__?.platform?.name;
  const platform =
    platformName === "windows" ? "win32" : platformName === "macos" ? "darwin" : "linux";
  window.__afklivedeskTauri = {
    invoke: (command, args) => core.invoke(command, args),
    platform,
  };
}

function installDesktopBridge() {
  ensureTauriBridge();
  if (window.afklivedeskDesktop || !window.__afklivedeskTauri) return;
  const tauri = window.__afklivedeskTauri;
  window.afklivedeskDesktop = {
    platform: tauri.platform ?? "win32",
    openExternal: (url) => tauri.invoke("open_external", { url }),
    installUpdatePackage: (path) => tauri.invoke("install_update_package", { path }),
    openInstallerFolder: (path) => tauri.invoke("open_installer_folder", { path }),
    updates: makeUpdatesShim(),
  };
}

installDesktopBridge();

export const isDesktop = Boolean(window.afklivedeskDesktop);

// ---------- Storage (falls back to memory when localStorage is unavailable) ----------

const memory = new Map();
function readStore(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}
function writeStore(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    memory.set(key, value);
  }
}

// ---------- Small helpers ----------

// Mirrors normalizeUsername() in packages/contracts/src/protocol.ts.
export function normalizeUsername(input) {
  const trimmed = String(input ?? "").trim();
  const fromUrl = trimmed.match(/tiktok\.com\/@([^/?#]+)/i);
  return (fromUrl?.[1] ?? trimmed).replace(/^@/, "").toLowerCase();
}

// Only http(s) URLs may reach an <img>. Anything else gives "".
export function safeUrl(u) {
  try {
    const url = new URL(String(u ?? ""), location.href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

// Small DOM builder: strings become text nodes, so nothing is parsed as HTML.
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === "class") node.className = String(value);
    else node.setAttribute(key, value === true ? "" : String(value));
  }
  node.append(...children.filter((c) => c !== undefined && c !== null && c !== false));
  return node;
}

export function img(src, props = {}) {
  const url = safeUrl(src);
  if (!url) return null;
  const node = el("img", { ...props, src: url, referrerpolicy: "no-referrer" });
  node.addEventListener("error", () => {
    node.style.visibility = "hidden";
  });
  return node;
}

export function profileUrl(uniqueId) {
  const handle = String(uniqueId ?? "").trim();
  return handle ? `https://www.tiktok.com/@${encodeURIComponent(handle)}` : "";
}

export function profileLink(uniqueId, props = {}, ...children) {
  const href = profileUrl(uniqueId);
  if (!href) return el("span", props, ...children);
  const cls = ["profile-link", props.class].filter(Boolean).join(" ");
  return el(
    "a",
    {
      title: `Abrir @${uniqueId} en TikTok`,
      ...props,
      class: cls,
      href,
      target: "_blank",
      rel: "noopener noreferrer",
    },
    ...children,
  );
}

// A profile picture when there is one, otherwise a circle with the first letter of the name.
export function avatar(url, name, size = "") {
  const letter = (name || "?").charAt(0).toUpperCase();
  return el("span", { class: `avatar ${size}`.trim(), "aria-hidden": "true" }, letter, img(url, { alt: "" }));
}

const PILL_LABELS = {
  live: "En vivo",
  waiting: "Sin conexión",
  connecting: "Conectando",
  error: "Error",
  idle: "Inactivo",
};
export function pill(state) {
  const key = PILL_LABELS[state] ? state : "idle";
  return el("span", { class: `pill ${key}` }, PILL_LABELS[key]);
}

const SVG_ICONS = {
  dashboard: [
    ["rect", { x: 3, y: 3, width: 7, height: 7, rx: 1.5 }],
    ["rect", { x: 14, y: 3, width: 7, height: 7, rx: 1.5 }],
    ["rect", { x: 3, y: 14, width: 7, height: 7, rx: 1.5 }],
    ["rect", { x: 14, y: 14, width: 7, height: 7, rx: 1.5 }],
  ],
  actions: [["path", { d: "M13 2 4 14h7l-1 8 9-12h-7l1-8z" }]],
  overlays: [
    ["rect", { x: 2, y: 3, width: 20, height: 14, rx: 2 }],
    ["path", { d: "M8 21h8M12 17v4" }],
  ],
  settings: [
    ["path", { d: "M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1" }],
    ["circle", { cx: 15, cy: 6, r: 2 }],
    ["circle", { cx: 9, cy: 12, r: 2 }],
    ["circle", { cx: 17, cy: 18, r: 2 }],
  ],
  speaker: [
    ["path", { d: "M11 5 6 9H3v6h3l5 4z" }],
    ["path", { d: "M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" }],
  ],
  speakerOff: [
    ["path", { d: "M11 5 6 9H3v6h3l5 4z" }],
    ["path", { d: "m16 9 6 6m0-6-6 6" }],
  ],
  menu: [["path", { d: "M4 6h16M4 12h16M4 18h16" }]],
  external: [["path", { d: "M14 4h6v6M20 4 10 14M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" }]],
  // From Lucide (ISC license), https://lucide.dev
  video: [
    ["path", { d: "m16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5" }],
    ["rect", { x: 2, y: 6, width: 14, height: 12, rx: 2 }],
  ],
  filters: [
    ["path", { d: "M10 5H3" }],
    ["path", { d: "M12 19H3" }],
    ["path", { d: "M14 3v4" }],
    ["path", { d: "M16 17v4" }],
    ["path", { d: "M21 12h-9" }],
    ["path", { d: "M21 19h-5" }],
    ["path", { d: "M21 5h-7" }],
    ["path", { d: "M8 10v4" }],
    ["path", { d: "M8 12H3" }],
  ],
  silence: [
    [
      "path",
      { d: "M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" },
    ],
    ["path", { d: "M14.084 14.158a3 3 0 0 1-4.242-4.242" }],
    [
      "path",
      { d: "M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" },
    ],
    ["path", { d: "m2 2 20 20" }],
  ],
  volume: [
    [
      "path",
      {
        d: "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
      },
    ],
    ["path", { d: "M16 9a5 5 0 0 1 0 6" }],
    ["path", { d: "M19.364 18.364a9 9 0 0 0 0-12.728" }],
  ],
  muted: [
    [
      "path",
      {
        d: "M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z",
      },
    ],
    ["line", { x1: 22, x2: 16, y1: 9, y2: 15 }],
    ["line", { x1: 16, x2: 22, y1: 9, y2: 15 }],
  ],
  mod: [
    [
      "path",
      {
        d: "M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z",
      },
    ],
  ],
  friend: [
    [
      "path",
      {
        d: "M19.414 14.414C21 12.828 22 11.5 22 9.5a5.5 5.5 0 0 0-9.591-3.676.6.6 0 0 1-.818.001A5.5 5.5 0 0 0 2 9.5c0 2.3 1.5 4 3 5.5l5.535 5.362a2 2 0 0 0 2.879.052 2.12 2.12 0 0 0-.004-3 2.124 2.124 0 1 0 3-3 2.124 2.124 0 0 0 3.004 0 2 2 0 0 0 0-2.828l-1.881-1.882a2.41 2.41 0 0 0-3.409 0l-1.71 1.71a2 2 0 0 1-2.828 0 2 2 0 0 1 0-2.828l2.823-2.762",
      },
    ],
  ],
  gift: [
    ["rect", { x: 3, y: 8, width: 18, height: 4, rx: 1 }],
    ["path", { d: "M12 8v13" }],
    ["path", { d: "M19 12v7a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-7" }],
    ["path", { d: "M7.5 8a2.5 2.5 0 0 1 0-5A4.8 8 0 0 1 12 8a4.8 8 0 0 1 4.5-5 2.5 2.5 0 0 1 0 5" }],
  ],
  arrowDown: [
    ["path", { d: "M12 5v14" }],
    ["path", { d: "m19 12-7 7-7-7" }],
  ],
  close: [
    ["path", { d: "M18 6 6 18" }],
    ["path", { d: "m6 6 12 12" }],
  ],
  retry: [
    ["path", { d: "M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" }],
    ["path", { d: "M21 3v5h-5" }],
    ["path", { d: "M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16" }],
    ["path", { d: "M8 16H3v5" }],
  ],
  // From Lucide (ISC license), https://lucide.dev
  media: [
    ["rect", { width: 8, height: 18, x: 3, y: 3, rx: 1 }],
    ["path", { d: "M7 3v18" }],
    [
      "path",
      {
        d: "M20.4 18.9c.2.5-.1 1.1-.6 1.3l-1.9.7c-.5.2-1.1-.1-1.3-.6L11.1 5.1c-.2-.5.1-1.1.6-1.3l1.9-.7c.5-.2 1.1.1 1.3.6Z",
      },
    ],
  ],
  mic: [
    ["path", { d: "M12 19v3" }],
    ["path", { d: "M19 10v2a7 7 0 0 1-14 0v-2" }],
    ["rect", { x: 9, y: 2, width: 6, height: 13, rx: 3 }],
  ],
  stop: [["rect", { x: 3, y: 3, width: 18, height: 18, rx: 2 }]],
  play: [
    [
      "path",
      {
        d: "M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z",
      },
    ],
  ],
  pause: [
    ["rect", { x: 14, y: 3, width: 5, height: 18, rx: 1 }],
    ["rect", { x: 5, y: 3, width: 5, height: 18, rx: 1 }],
  ],
  upload: [
    ["path", { d: "M12 3v12" }],
    ["path", { d: "m17 8-5-5-5 5" }],
    ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
  ],
  pencil: [
    [
      "path",
      {
        d: "M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z",
      },
    ],
    ["path", { d: "m15 5 4 4" }],
  ],
  // From Lucide (ISC license), https://lucide.dev
  viewers: [
    ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
    ["path", { d: "M16 3.128a4 4 0 0 1 0 7.744" }],
    ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }],
    ["circle", { cx: 9, cy: 7, r: 4 }],
  ],
  plus: [
    ["path", { d: "M5 12h14" }],
    ["path", { d: "M12 5v14" }],
  ],
  minus: [["path", { d: "M5 12h14" }]],
  trash: [
    ["path", { d: "M10 11v6" }],
    ["path", { d: "M14 11v6" }],
    ["path", { d: "M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" }],
    ["path", { d: "M3 6h18" }],
    ["path", { d: "M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" }],
  ],
  search: [
    ["circle", { cx: 11, cy: 11, r: 7 }],
    ["path", { d: "M20 20l-3.2-3.2" }],
  ],
  panelCollapse: [
    ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ["path", { d: "M9 4v16" }],
    ["path", { d: "M16 10l-2 2 2 2" }],
  ],
  panelExpand: [
    ["rect", { x: 3, y: 4, width: 18, height: 16, rx: 2 }],
    ["path", { d: "M9 4v16" }],
    ["path", { d: "M14 10l2 2-2 2" }],
  ],
  support: [
    ["circle", { cx: 12, cy: 12, r: 9 }],
    ["circle", { cx: 12, cy: 12, r: 3.5 }],
    ["path", { d: "M5.6 5.6l3.9 3.9" }],
    ["path", { d: "M14.5 14.5l3.9 3.9" }],
    ["path", { d: "M18.4 5.6l-3.9 3.9" }],
    ["path", { d: "M9.5 14.5l-3.9 3.9" }],
  ],
  logo: [
    ["circle", { cx: 12, cy: 12, r: 2 }],
    ["path", { d: "M8.5 8.5a5 5 0 0 0 0 7" }],
    ["path", { d: "M15.5 15.5a5 5 0 0 0 0-7" }],
    ["path", { d: "M5.6 5.6a9 9 0 0 0 0 12.8" }],
    ["path", { d: "M18.4 18.4a9 9 0 0 0 0-12.8" }],
  ],
};

// Inline SVG icon, drawn in this file (stroke 2, 24×24 grid).
export function icon(name, size = 18) {
  const svg = document.createElementNS(SVG_NS, "svg");
  const attrs = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    "stroke-width": 1.85,
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    focusable: "false",
  };
  for (const [key, value] of Object.entries(attrs)) svg.setAttribute(key, String(value));
  for (const [tag, shape] of SVG_ICONS[name] ?? []) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [key, value] of Object.entries(shape)) node.setAttribute(key, String(value));
    svg.append(node);
  }
  return svg;
}

export function debounce(fn, ms) {
  let timer;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

let toastNode;
let toastTimer;
export function toast(message, { error = false } = {}) {
  if (!toastNode) {
    toastNode = el("div", { role: "status", "aria-live": "polite", hidden: true });
    document.body.append(toastNode);
  }
  toastNode.textContent = message;
  toastNode.className = error ? "toast error" : "toast";
  toastNode.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastNode.hidden = true;
  }, 3000);
}

// ---------- Network ----------

export function withToken(path) {
  if (!token) return path;
  return `${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;
}

// The message from a failed Response: the server's JSON error, or the body text, or the status.
export async function errorMessage(res) {
  const text = await res.text().catch(() => "");
  try {
    const body = JSON.parse(text);
    return body?.error ?? body?.message ?? (text || `HTTP ${res.status}`);
  } catch {
    return text || `HTTP ${res.status}`;
  }
}

export async function api(path, { method = "GET", json, body, headers = {} } = {}) {
  const init = { method, headers: { ...headers } };
  if (token) init.headers.Authorization = `Bearer ${token}`;
  if (json !== undefined) {
    init.headers["Content-Type"] = "application/json";
    init.body = JSON.stringify(json);
  } else if (body !== undefined) {
    init.body = body;
  }
  const res = await fetch(path, init);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const message = data?.error ?? data?.message ?? (text || `HTTP ${res.status}`);
    throw Object.assign(new Error(String(message)), { status: res.status, data });
  }
  return data;
}

// ---------- Username ----------

// ?username= for this page only, then the saved name. Invalid values count as "no name".
export function getUsername() {
  const fromUrl = normalizeUsername(new URLSearchParams(location.search).get("username") ?? "");
  if (USERNAME.test(fromUrl)) return fromUrl;
  const saved = readStore(USERNAME_KEY) ?? "";
  return USERNAME.test(saved) ? saved : "";
}

export function saveUsername(input) {
  const name = normalizeUsername(input);
  if (!USERNAME.test(name)) throw new Error(INVALID_USERNAME);
  writeStore(USERNAME_KEY, name);
  // A ?username= in the address bar would override the saved name, so drop it.
  const url = new URL(location.href);
  if (url.searchParams.has("username")) {
    url.searchParams.delete("username");
    history.replaceState(history.state, "", url);
  }
  window.dispatchEvent(new CustomEvent("afklivedesk:username", { detail: name }));
  return name;
}

export function onUsernameChange(cb) {
  const onSame = () => cb(getUsername());
  const onStorage = (event) => {
    if (event.key === null || event.key === USERNAME_KEY) cb(getUsername());
  };
  window.addEventListener("afklivedesk:username", onSame);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("afklivedesk:username", onSame);
    window.removeEventListener("storage", onStorage);
  };
}

const bus = new EventTarget();
function emit(type, detail) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

// ---------- Theme ----------

// Single deterministic loader for the two base themes. Saved presets/exports from
// older builds (System, JSON strings, { theme } objects, Spanish aliases) are
// accepted and resolved to light/dark; unset or unknown values default to dark.
export function normalizeTheme(value) {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "dark";
    if (trimmed.startsWith("{") || trimmed.startsWith('"')) {
      try {
        return normalizeTheme(JSON.parse(trimmed));
      } catch {
        /* fall through to literal parsing */
      }
    }
    const lower = trimmed.toLowerCase();
    if (lower === "claro") return "light";
    if (lower === "oscuro" || lower === "night") return "dark";
    return THEMES.includes(lower) ? lower : "dark";
  }
  if (value && typeof value === "object") {
    return normalizeTheme(value.theme ?? value.mode ?? value.name);
  }
  return "dark";
}

function themeScheme(theme) {
  return theme === "light" || theme === "paper" ? "light" : "dark";
}

export function getTheme() {
  const raw = readStore(THEME_KEY);
  const theme = normalizeTheme(raw);
  if (raw != null && raw !== theme) {
    try {
      writeStore(THEME_KEY, theme);
    } catch {
      /* private mode: still render the resolved base theme */
    }
  }
  return theme;
}

function applyTheme(theme) {
  const resolved = normalizeTheme(theme);
  document.documentElement.dataset.theme = resolved;
  document.documentElement.dataset.scheme = themeScheme(resolved);
  emit("theme", resolved);
  window.dispatchEvent(new CustomEvent("afklivedesk:theme", { detail: resolved }));
  const colors = themeColors();
  emit("theme-resolved", colors);
  window.dispatchEvent(new CustomEvent("afklivedesk:theme-resolved", { detail: colors }));
}

// Resolved base colors for JS consumers (canvas drawing, third-party widgets)
// that cannot read CSS variables from a stylesheet.
export function themeColors() {
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const name of ["bg", "surface", "text", "muted", "faint", "icon", "accent", "focus", "live", "danger"]) {
    out[name] = cs.getPropertyValue(`--${name}`).trim();
  }
  return out;
}

// Transient crossfade of color/background-color/border-color only (the
// .theme-anim rule in app.css / multichat.css). The view is never reloaded,
// so session state, forms and scroll positions survive the switch. Skipped
// under prefers-reduced-motion.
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

export function setTheme(theme) {
  if (!THEMES.includes(theme)) {
    throw new Error(`Unknown theme: ${theme}`);
  }
  const next = normalizeTheme(theme);
  writeStore(THEME_KEY, next);
  withThemeCrossfade(() => applyTheme(next));
}

// ---------- Desktop: app sound and the player ----------

const clampVolume = (v) => Math.min(1, Math.max(0, Number(v) || 0));

export function getAppAudio() {
  try {
    const saved = JSON.parse(readStore(APP_AUDIO_KEY) ?? "null");
    return {
      enabled: typeof saved?.enabled === "boolean" ? saved.enabled : true,
      volume: Number.isFinite(saved?.volume) ? clampVolume(saved.volume) : 1,
    };
  } catch {
    return { enabled: true, volume: 1 };
  }
}

export function setAppAudio(patch) {
  const current = getAppAudio();
  const next = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : current.enabled,
    volume: patch.volume === undefined ? current.volume : clampVolume(patch.volume),
  };
  writeStore(APP_AUDIO_KEY, JSON.stringify(next));
  emit("audio", next);
  return next;
}

export function onAppAudio(cb) {
  return subscribe("audio", cb, getAppAudio);
}

// Player state as the sidebar and settings show it. Updated when the player posts a change.
let player = null;
let heardAt = Date.now();
let disconnectedAt = null;
let statusRequestedAt = 0;
let lastPlayerKey = "";
let channel = null;
let playerWatchTimer = null;

function playerView() {
  const now = Date.now();
  const missedReply = statusRequestedAt > 0 && heardAt < statusRequestedAt && now - statusRequestedAt > PLAYER_OFFLINE_MS;
  const offline =
    currentName !== "" &&
    (missedReply || (disconnectedAt !== null && now - disconnectedAt > PLAYER_OFFLINE_MS));
  return {
    offline,
    connected: !offline && player?.connected === true,
    playing: typeof player?.playing === "string" ? player.playing : null,
    queued: Number(player?.queued) || 0,
    // Exact native-audio error reported by the player (empty when the native path works).
    error: typeof player?.error === "string" && player.error ? player.error : null,
  };
}

function refreshPlayer() {
  const view = playerView();
  const key = JSON.stringify(view);
  if (key !== lastPlayerKey) {
    lastPlayerKey = key;
    emit("player", view);
  }
}

export function onPlayer(cb) {
  return subscribe("player", cb, playerView);
}

export function playerCommand(type) {
  if (type !== "skip" && type !== "clear") throw new Error(`Unknown player command: ${type}`);
  channel?.postMessage({ type });
}

// ---------- Desktop: update button (the sidebar's, at the bottom) ----------

// Driven by the shell.js desktop bridge (see installDesktopBridge), which maps the
// server's /api/updates endpoints onto this legacy state contract. In a plain browser
// there is no bridge and the button never renders.
function updateAction(s) {
  if (s.status === "downloaded") return "install";
  if (s.status === "available" || (s.status === "error" && s.errorContext === "download")) return "download";
  return "none";
}

function updateLabel(s) {
  if (s.status === "downloading") return `Descargando… ${Math.round(s.downloadPercent ?? 0)}%`;
  if (s.status === "downloaded") return "Reiniciar para actualizar";
  if (s.status === "available") return `Actualizar a v${s.availableVersion}`;
  return "Reintentar actualización";
}

function updatePanel() {
  const bridge = window.afklivedeskDesktop;
  const updates = bridge.updates;
  const button = el("button", { type: "button", class: "btn btn-primary update", hidden: true });
  const openFolder = el(
    "button",
    { type: "button", class: "btn btn-ghost btn-small update-folder", hidden: true },
    "Abrir carpeta",
  );
  let state;

  const render = (s) => {
    state = s;
    const busy = s.status === "downloading";
    button.hidden = updateAction(s) === "none" && !busy;
    button.disabled = busy;
    button.textContent = updateLabel(s);
    button.title = s.status === "error" || s.errorContext === "install" ? (s.message ?? "") : "";
    // Once the installer is on disk, reveal it without waiting for the restart.
    openFolder.hidden = !(s.status === "downloaded" && s.downloadedPath && bridge.openInstallerFolder);
  };

  button.addEventListener("click", async () => {
    const action = state ? updateAction(state) : "none";
    if (action === "download") {
      await updates.download();
    } else if (action === "install") {
      const version = state.availableVersion ?? "";
      const confirmed = await window.afkConfirm?.({
        title: "Instalar actualización",
        message: `¿Reiniciar AFK LiveDesk para instalar la versión ${version}? Las conexiones en vivo se cortarán brevemente.`,
        confirmLabel: "Reiniciar e instalar",
        danger: true,
      });
      if (confirmed) {
        await updates.install();
      }
    }
  });

  openFolder.addEventListener("click", async () => {
    const filePath = state?.downloadedPath;
    if (!filePath) return;
    openFolder.disabled = true;
    openFolder.textContent = "Abriendo…";
    try {
      await bridge.openInstallerFolder(filePath);
      toast("Carpeta del instalador abierta.");
    } catch (error) {
      toast(`No se pudo abrir la carpeta: ${error?.message ?? error}`, { error: true });
    } finally {
      openFolder.disabled = false;
      openFolder.textContent = "Abrir carpeta";
    }
  });

  // Subscribe before reading the current state, so no change is missed. A pushed state wins over
  // the getState() snapshot, which may have been taken before it.
  let pushed = false;
  updates.onState((s) => {
    pushed = true;
    render(s);
  });
  updates
    .getState()
    .then((s) => {
      if (!pushed) render(s);
    })
    .catch(() => {});
  return el("div", { class: "update-panel" }, button, openFolder);
}

// The sidebar's player: sound on/off, volume, what's playing, skip and clear.
function playerPanel() {
  const speaker = el("span", { class: "muted", "aria-hidden": "true" });
  const toggle = el("button", {
    type: "button",
    class: "switch",
    role: "switch",
    "aria-label": "Sonido de la app",
    title: "Sonidos y voz de la aplicación",
  });
  const volume = el("input", {
    type: "range",
    min: "0",
    max: "100",
    step: "1",
    class: "range",
    "aria-label": "App volume",
  });
  const nowText = el("span", { class: "player-now-text" });
  const skip = el(
    "button",
    { type: "button", class: "btn btn-ghost btn-small", title: "Saltar la acción que se está reproduciendo" },
    "Saltar",
  );
  const clear = el(
    "button",
    { type: "button", class: "btn btn-ghost btn-small", title: "Vaciar la cola y detener la reproducción" },
    "Vaciar",
  );
  const now = el(
    "div",
    { class: "player-now", hidden: true },
    nowText,
    el("div", { class: "player-now-actions" }, skip, clear),
  );
  const offline = el("div", { class: "hint", hidden: true }, "Reproductor de sonido sin conexión");
  const audioError = el("div", { class: "hint", hidden: true });

  const renderAudio = (a) => {
    toggle.setAttribute("aria-checked", String(a.enabled));
    speaker.replaceChildren(icon(a.enabled ? "speaker" : "speakerOff", 16));
    volume.value = String(Math.round(a.volume * 100));
    volume.title = `Volumen ${Math.round(a.volume * 100)}%`;
  };
  const renderPlayer = (v) => {
    offline.hidden = !v.offline;
    audioError.hidden = !v.error;
    if (v.error) audioError.textContent = v.error;
    const busy = !v.offline && Boolean(v.playing || v.queued > 0);
    now.hidden = !busy;
    if (busy) {
      const parts = [v.playing ? `Reproduciendo: ${v.playing}` : `${v.queued} en cola`];
      if (v.playing && v.queued > 0) parts.push(`${v.queued} en cola`);
      nowText.textContent = parts.join(" · ");
      skip.disabled = !v.playing;
    }
  };

  toggle.addEventListener("click", () =>
    setAppAudio({ enabled: toggle.getAttribute("aria-checked") !== "true" }),
  );
  volume.addEventListener("input", () => setAppAudio({ volume: Number(volume.value) / 100 }));
  skip.addEventListener("click", () => playerCommand("skip"));
  clear.addEventListener("click", () => playerCommand("clear"));
  onAppAudio(renderAudio);
  onPlayer(renderPlayer);

  return el(
    "section",
    { class: "player", "aria-label": "Reproductor de sonido" },
    el("div", { class: "player-row" }, speaker, volume, toggle),
    now,
    offline,
    audioError,
  );
}

// ---------- Module setup (runs once per page) ----------

applyTheme(getTheme());
window.addEventListener("storage", (event) => {
  if (event.key === null || event.key === THEME_KEY) withThemeCrossfade(() => applyTheme(getTheme()));
  if (event.key === null || event.key === APP_AUDIO_KEY) emit("audio", getAppAudio());
});

if (isDesktop) {
  channel = new BroadcastChannel("afklivedesk-player");
  channel.addEventListener("message", (event) => {
    const message = event.data;
    if (message?.type !== "status") return;
    player = message;
    heardAt = Date.now();
    if (message.connected) disconnectedAt = null;
    else disconnectedAt ??= heardAt;
    refreshPlayer();
  });
  const askPlayer = () => {
    statusRequestedAt = Date.now();
    channel.postMessage({ type: "status?" });
    if (playerWatchTimer) clearTimeout(playerWatchTimer);
    playerWatchTimer = setTimeout(() => refreshPlayer(), PLAYER_OFFLINE_MS);
  };
  // Ask once at startup and again when the dashboard becomes visible. The player
  // posts status when playback, the queue, the connection or a native error changes.
  askPlayer();
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") askPlayer();
  });
}
