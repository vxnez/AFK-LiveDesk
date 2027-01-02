/**
 * Utilidades compartidas de AFK Live Desk (sin navegación ni sidebar propios).
 * Módulo ES sin build; los estilos viven en ./app.css y la app principal es multichat.html.
 *
 * Monta el puente de la app de escritorio.
 */

const token = new URLSearchParams(location.search).get("token") ?? "";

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
  const platform = platformName === "windows" ? "win32" : platformName === "macos" ? "darwin" : "linux";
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
