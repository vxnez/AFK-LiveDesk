// Startup update notice for AFK Live Desk.
// Reuses the desktop bridge shim (window.afklivedeskDesktop.updates), so the check, download and
// installer launch stay in the existing update flow. Any failure stays silent: the notice is
// only shown when the server reports an available release for the configured channel.
(() => {
  "use strict";

  const STORAGE_KEY = "afklivedesk.updateNoticeDismissed";
  let dismissed = false;
  let started = false;

  function isDismissed() {
    if (dismissed) return true;
    try {
      if (sessionStorage.getItem(STORAGE_KEY) === "1") {
        dismissed = true;
        return true;
      }
    } catch {
      /* Storage can be unavailable; the in-memory flag still prevents repeats. */
    }
    return false;
  }

  function markDismissed() {
    dismissed = true;
    try {
      sessionStorage.setItem(STORAGE_KEY, "1");
    } catch {
      /* ignore */
    }
  }

  function versionLabel(value) {
    const text = String(value ?? "").trim();
    if (!text) return "";
    if (/^v\d/i.test(text) || /^canary-/i.test(text) || /^stable-/i.test(text)) return text;
    return `v${text}`;
  }

  function channelLabel(channel) {
    return String(channel).toLowerCase() === "canary" ? "Canal Canary" : "Canal estable";
  }

  function svgUse(symbol, size = 14) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", String(size));
    svg.setAttribute("height", String(size));
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", `#${symbol}`);
    svg.appendChild(use);
    return svg;
  }

  function clampPercent(value) {
    const number = Number(value);
    if (!Number.isFinite(number)) return 0;
    return Math.max(0, Math.min(100, Math.round(number)));
  }

  function versionBlock(label, value) {
    const block = document.createElement("div");
    block.className = "update-notice-version";
    const heading = document.createElement("span");
    heading.className = "update-notice-label";
    heading.textContent = label;
    const version = document.createElement("strong");
    version.textContent = versionLabel(value) || "—";
    block.append(heading, version);
    return block;
  }

  function actionButton(label, className) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.textContent = label;
    return button;
  }

  function createNotice(state, updates, onDetails) {
    let busy = false;
    let card = null;

    const root = document.createElement("aside");
    root.className = "update-notice";
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-labelledby", "update-notice-title");
    root.setAttribute("aria-describedby", "update-notice-summary");
    root.tabIndex = -1;

    const head = document.createElement("div");
    head.className = "update-notice-head";
    const badge = document.createElement("span");
    badge.className = "update-notice-badge";
    badge.textContent = channelLabel(state.channel);
    const icon = document.createElement("span");
    icon.className = "toast-icon";
    if (window.afkToast) icon.append(window.afkToast.icon(["M12 15V3", "m7 10 5 5 5-5", "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"], 18));
    head.append(icon, badge);

    const title = document.createElement("h2");
    title.className = "update-notice-title";
    title.id = "update-notice-title";
    title.textContent = "Actualización disponible";

    const summary = document.createElement("div");
    summary.className = "update-notice-summary";
    summary.id = "update-notice-summary";
    const current = versionBlock("Actual", state.currentVersion);
    const arrow = document.createElement("span");
    arrow.className = "update-notice-arrow";
    arrow.setAttribute("aria-hidden", "true");
    arrow.appendChild(svgUse("mod-chevron-down", 14));
    const next = versionBlock("Nueva", state.availableVersion);
    next.classList.add("update-notice-version-new");
    summary.append(current, arrow, next);

    const progress = document.createElement("div");
    progress.className = "update-progress update-notice-progress";
    progress.hidden = true;
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", "100");
    progress.setAttribute("aria-valuenow", "0");
    progress.setAttribute("aria-label", "Progreso de la actualización");
    const progressFill = document.createElement("div");
    progressFill.className = "update-progress-fill";
    const progressText = document.createElement("span");
    progressText.className = "update-progress-text";
    progress.append(progressFill, progressText);

    const errorText = document.createElement("p");
    errorText.className = "update-notice-error";
    errorText.setAttribute("role", "alert");
    errorText.hidden = true;

    const actions = document.createElement("div");
    actions.className = "update-notice-actions";
    const primary = actionButton("Actualizar ahora", "btn btn-primary");
    const details = actionButton("Ver detalles", "btn");
    const later = actionButton("Más tarde", "btn update-notice-later");
    actions.append(primary, details, later);

    const close = document.createElement("button");
    close.type = "button";
    close.className = "icon-btn update-notice-close";
    close.setAttribute("aria-label", "Cerrar aviso de actualización");
    close.title = "Cerrar";
    close.appendChild(svgUse("mod-close", 14));

    root.append(head, title, summary, progress, errorText, actions, close);

    function setBusy(nextBusy) {
      busy = nextBusy;
      primary.disabled = nextBusy;
      details.disabled = nextBusy;
      later.disabled = nextBusy;
      close.disabled = nextBusy;
    }

    function dismiss() {
      markDismissed();
      if (window.afkToast) window.afkToast.leave(root);
      else root.remove();
      card = null;
    }

    function openDetails() {
      dismiss();
      try {
        if (typeof onDetails === "function") onDetails();
      } catch {
        /* Opening the panel is best effort; never break the host page. */
      }
    }

    function showProgress(percent, text) {
      const value = clampPercent(percent);
      progress.hidden = false;
      progress.setAttribute("aria-valuenow", String(value));
      progressFill.style.width = `${value}%`;
      progressText.textContent = text;
    }

    function showError(message) {
      progress.hidden = true;
      errorText.hidden = false;
      errorText.textContent = message;
      setBusy(false);
      primary.textContent = "Reintentar";
      if (document.contains(primary)) primary.focus({ preventScroll: true });
    }

    async function startUpdate() {
      if (busy) return;
      errorText.hidden = true;
      errorText.textContent = "";
      primary.textContent = "Actualizando…";
      setBusy(true);
      showProgress(0, "Preparando descarga…");
      const unsubscribe =
        typeof updates.onState === "function"
          ? updates.onState((nextState) => {
              if (!card || !nextState) return;
              if (nextState.status === "downloading") {
                const percent = clampPercent(nextState.downloadPercent);
                const detail = nextState.message ? ` · ${nextState.message}` : "";
                showProgress(percent, `Descargando actualización… ${percent}%${detail}`);
              } else if (nextState.status === "downloaded") {
                showProgress(100, "Instalador listo");
              }
            })
          : () => {};
      try {
        const downloaded = await updates.download();
        if (!card) return;
        if (downloaded?.status !== "downloaded") {
          const message = String(downloaded?.message ?? "No se pudo descargar la actualización.");
          if (/already an update download in progress/i.test(message)) {
            openDetails();
            return;
          }
          showError(message);
          return;
        }
        showProgress(100, "Iniciando instalador…");
        const installed = await updates.install();
        if (!card) return;
        if (installed?.status === "error") {
          showError(String(installed.message ?? "No se pudo iniciar el instalador."));
          return;
        }
        showProgress(100, "Instalador iniciado. La aplicación se cerrará en unos segundos.");
      } catch (failure) {
        if (card) showError(String(failure?.message ?? failure));
      } finally {
        unsubscribe();
      }
    }

    primary.addEventListener("click", () => void startUpdate());
    details.addEventListener("click", openDetails);
    later.addEventListener("click", dismiss);
    close.addEventListener("click", dismiss);
    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        dismiss();
      }
    });

    card = root;
    return root;
  }

  async function init(options = {}) {
    if (started) return;
    const updates = window.afklivedeskDesktop?.updates;
    if (!updates || typeof updates.check !== "function") return;
    started = true;
    try {
      // La consulta se hace aunque el aviso se haya descartado: alimenta el punto de la barra lateral.
      const state = await updates.check();
      if (isDismissed() || !state || state.status !== "available" || !state.availableVersion) return;
      const notice = createNotice(state, updates, options.onDetails);
      const stack = document.getElementById("toasts");
      if (stack) stack.prepend(notice);
      else document.body.append(notice);
      window.afkToast?.place();
      notice.focus({ preventScroll: true });
    } catch {
      /* Updates are optional at startup: stay quiet on any check failure. */
    }
  }

  window.AFKUpdateNotice = { init };
})();
