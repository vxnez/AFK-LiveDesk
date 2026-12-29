/**
 * Biblioteca de medios nativa de Multichat (vista data-panel="media").
 * Modulo ES: reutiliza los helpers puros de media.js y record.js y pinta su UI dentro de
 * #media-shell. multichat.js emite "multichat:view" al abrir una vista; la biblioteca solo
 * se carga cuando se abre "media".
 * Endpointes: GET/PATCH/DELETE /api/media (GET incluye directory), POST /api/media (subida raw), POST /api/media/import,
 * GET /api/sounds/search (MyInstants), GET /api/rules (uso en acciones, para avisos de borrado).
 */
import { ACCEPT, cleanName, filterItems, formatDate, formatSize, usageByUrl } from "/app/media.js";
import {
  MAX_RECORD_SECONDS,
  decodeRecording,
  downmix,
  drawWaveform,
  encodeWav,
  formatClock,
  formatPrecise,
  openMicrophone,
  peaks,
  playRange,
  setSelectionEdge,
  startRecording,
  trimRange,
} from "/app/record.js";

const shell = document.getElementById("media-shell");
if (shell) {
  const params = new URLSearchParams(location.search);
  const TOKEN = params.get("token") || sessionStorage.getItem("afklivedesk.token") || "";
  const $ = (id) => document.getElementById(id);

  function withToken(path) {
    if (!TOKEN) return path;
    return path + (path.includes("?") ? "&" : "?") + "token=" + encodeURIComponent(TOKEN);
  }

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) {
      if (child === undefined || child === null) continue;
      if (child instanceof Node) node.appendChild(child);
      else node.appendChild(document.createTextNode(String(child)));
    }
    return node;
  }

  function loadingBlock(label = "Cargando") {
    const node = el("div", "empty is-loading");
    node.setAttribute("role", "status");
    node.setAttribute("aria-label", label);
    for (let i = 0; i < 3; i++) node.appendChild(el("span", "skeleton-line"));
    return node;
  }

  function toast(message, kind) {
    const stack = $("toasts");
    if (!stack) return;
    const node = el("div", kind ? `toast ${kind}` : "toast", message);
    stack.appendChild(node);
    setTimeout(() => node.remove(), 5200);
  }

  async function api(path, options) {
    const method = (options && options.method) || "GET";
    const init = { method, headers: { "Content-Type": "application/json" }, cache: "no-store" };
    if (options && options.body !== undefined) init.body = JSON.stringify(options.body);
    const response = await fetch(withToken(path), init);
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || response.statusText || "Error de red");
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  async function uploadFile(path, body, headers) {
    const response = await fetch(withToken(path), { method: "POST", body, headers });
    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }
    if (!response.ok) {
      const error = new Error((data && data.error) || response.statusText || "Error de red");
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  // ---------- Estado ----------
  const state = {
    items: [],
    usage: new Map(),
    filter: "all",
    query: "",
    loaded: false,
    loading: false,
    web: null,
    view: "inicio",
    directory: "",
    lastSavedId: "",
    pick: null,
  };

  const PICK_KEY = "afklivedesk.mediaPick";

  function readPick() {
    try {
      const raw = sessionStorage.getItem(PICK_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (!parsed || parsed.kind !== "audio") return null;
      if (parsed.target !== "rule-intro-url" && parsed.target !== "rule-step-value") return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function clearPick() {
    state.pick = null;
    sessionStorage.removeItem(PICK_KEY);
  }

  function chooseForRule(item) {
    if (!state.pick || item.kind !== "audio") return;
    const detail = { target: state.pick.target, url: item.url, name: item.name };
    clearPick();
    document.dispatchEvent(new CustomEvent("afklivedesk:media-picked", { detail }));
  }

  const WEB_SUGGESTIONS = ["airhorn", "applause", "bruh", "drumroll", "wow", "sad trombone"];

  // Mensajes en espanol para los mismos casos que cubre media.js (que es idiomagneto neutral).
  function fileProblem(file) {
    if (!file.type || !ACCEPT.split(",").includes(file.type)) {
      return `${file.name}: tipo no admitido. Usa PNG, JPEG, GIF, WebP, MP4, WebM, MP3, WAV, OGG o M4A.`;
    }
    if (file.size > 25 * 1024 * 1024) return `${file.name} supera los 25 MB.`;
    return "";
  }

  function uploadErrorMessage(error) {
    if (error && error.status === 413) return "El archivo supera los 25 MB.";
    if (error && error.status === 415) return "Ese tipo de archivo no es compatible.";
    return (error && error.message) || "La subida falló.";
  }

  function usageLabel(count) {
    if (!count) return "Sin uso";
    return count === 1 ? "Usado por 1 accion" : `Usado por ${count} acciones`;
  }

  function deleteWarning(count) {
    if (!count) return "";
    return `${usageLabel(count)}. Dejarán de reproducirlo.`;
  }

  function nextRecordingName(items) {
    const taken = new Set();
    for (const item of items) {
      const match = /^(?:Recording|Grabaci[oó]n)\s+(\d+)(\.wav)?$/i.exec(item.name || "");
      if (match) taken.add(Number(match[1]));
    }
    let n = 1;
    while (taken.has(n)) n += 1;
    return `Grabación ${n}`;
  }

  // ---------- Reproduccion ----------
  let currentAudio = null;
  let playingId = null;

  function stopPlayback() {
    if (currentAudio) {
      currentAudio.pause();
      currentAudio = null;
    }
    playingId = null;
  }

  function toggleSound(item) {
    if (playingId === item.id) {
      stopPlayback();
      render();
      return;
    }
    stopPlayback();
    const audio = new Audio(withToken(item.url));
    currentAudio = audio;
    playingId = item.id;
    audio.onended = () => {
      if (playingId === item.id) {
        stopPlayback();
        render();
      }
    };
    audio.play().catch(() => {
      toast("No se pudo reproducir el audio.", "error");
      stopPlayback();
      render();
    });
    render();
  }

  window.addEventListener("pagehide", stopPlayback);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") stopPlayback();
  });

  function renderLocation() {
    const node = $("media-location");
    if (!node) return;
    node.textContent = "";
    if (state.directory) {
      node.append("Carpeta de destino: ", el("code", null, state.directory), " ");
      const open = el("button", "btn btn-small", "Abrir carpeta");
      open.type = "button";
      open.addEventListener("click", () => void revealFolder());
      node.appendChild(open);
    } else {
      node.textContent = "Carpeta de destino: no disponible (el servidor no usa una carpeta de datos).";
    }
  }

  function openExternal(url) {
    if (!url) return;
    let target;
    try {
      const parsed = new URL(url, location.href);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        toast("Solo se pueden abrir enlaces http o https.", "error");
        return;
      }
      target = parsed.href;
    } catch {
      toast("Enlace no válido.", "error");
      return;
    }
    if (window.afklivedeskDesktop && typeof window.afklivedeskDesktop.openExternal === "function") {
      const pending = window.afklivedeskDesktop.openExternal(target);
      if (pending && typeof pending.catch === "function") {
        pending.catch(() => toast("No se pudo abrir el enlace.", "error"));
      }
      return;
    }
    window.open(target, "_blank", "noopener");
  }

  async function revealFolder() {
    try {
      await api("/api/media/reveal", { method: "POST", body: {} });
      toast("Carpeta abierta.", "ok");
    } catch (error) {
      toast(`No se pudo abrir la carpeta: ${error.message}`, "error");
    }
  }

  async function revealItem(item) {
    try {
      await api(`/api/media/${encodeURIComponent(item.id)}/reveal`, { method: "POST", body: {} });
      toast("Carpeta abierta.", "ok");
    } catch (error) {
      toast(`No se pudo abrir la carpeta: ${error.message}`, "error");
    }
  }

  function mediaSrc(url) {
    return String(url || "").startsWith("/media/") ? withToken(url) : url;
  }

  function openPreview(item) {
    stopPlayback();
    stopWebPreview();
    const dialog = document.createElement("dialog");
    dialog.className = "dialog media-preview-dialog";
    dialog.setAttribute("aria-label", item.name || "Vista previa");
    const head = el("div", "media-preview-head");
    head.appendChild(el("h2", null, item.name || "Vista previa"));
    const close = el("button", "btn btn-small", "Cerrar");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    head.appendChild(close);
    dialog.appendChild(head);
    if (item.kind === "video") {
      const video = el("video", "media-preview-media");
      video.src = mediaSrc(item.url);
      video.controls = true;
      video.autoplay = true;
      dialog.appendChild(video);
    } else if (item.kind === "audio") {
      const audio = el("audio", "media-preview-media");
      audio.src = mediaSrc(item.url);
      audio.controls = true;
      audio.autoplay = true;
      dialog.appendChild(audio);
    } else {
      const image = el("img", "media-preview-media");
      image.src = mediaSrc(item.url);
      image.alt = item.name || "";
      dialog.appendChild(image);
    }
    dialog.addEventListener("close", () => dialog.remove());
    document.body.appendChild(dialog);
    dialog.showModal();
  }

  // ---------- Carga ----------
  async function loadUsage() {
    try {
      const data = await api("/api/rules");
      state.usage = usageByUrl(data && data.rules);
    } catch {
      state.usage = new Map();
    }
  }

  async function loadLibrary(options) {
    if (state.loading) return;
    state.loading = true;
    const status = $("media-status");
    try {
      if (status && !state.loaded) status.textContent = "Cargando biblioteca...";
      const data = await api("/api/media");
      state.items = Array.isArray(data && data.media) ? data.media : [];
      state.directory = data && typeof data.directory === "string" ? data.directory : "";
      renderLocation();
      await loadUsage();
      state.loaded = true;
      render();
      if (options && options.highlight) highlight(options.highlight);
    } catch (error) {
      state.directory = "";
      renderLocation();
      if (status) status.textContent = `Error al cargar: ${error.message}`;
    } finally {
      state.loading = false;
    }
  }

  let highlightTimer = 0;
  function highlight(id) {
    const node = document.querySelector(`[data-media-id="${id}"]`);
    if (!node) return;
    node.classList.add("is-new");
    clearTimeout(highlightTimer);
    highlightTimer = setTimeout(() => node.classList.remove("is-new"), 2500);
  }

  // ---------- Subida ----------
  async function uploadFiles(files) {
    const list = Array.from(files || []);
    if (list.length === 0) return;
    const status = $("media-status");
    let added = 0;
    for (const file of list) {
      const problem = fileProblem(file);
      if (problem) {
        toast(problem, "error");
        continue;
      }
      if (status) status.textContent = `Subiendo ${file.name}...`;
      try {
        const item = await uploadFile("/api/media", file, {
          "Content-Type": file.type,
          "X-File-Name": encodeURIComponent(file.name),
        });
        if (item && item.id) {
          state.items.unshift(item);
          state.lastSavedId = item.id;
          added += 1;
        }
      } catch (error) {
        toast(`${file.name}: ${uploadErrorMessage(error)}`, "error");
      }
    }
    if (added > 0) {
      toast(added === 1 ? "Archivo subido a la biblioteca." : `${added} archivos subidos.`, "ok");
      await loadUsage();
      render();
      highlight(state.items[0] ? state.items[0].id : "");
    } else {
      render();
    }
  }

  // ---------- renombrar / borrar ----------
  async function renameItem(item, rawName) {
    const name = cleanName(rawName);
    if (!name || name === item.name) {
      render();
      return;
    }
    try {
      const renamed = await api(`/api/media/${encodeURIComponent(item.id)}`, { method: "PATCH", body: { name } });
      if (renamed && renamed.id) {
        const index = state.items.findIndex((candidate) => candidate.id === item.id);
        if (index >= 0) state.items[index] = renamed;
      } else {
        item.name = name;
      }
      render();
      toast("Nombre y archivo actualizados.", "ok");
    } catch (error) {
      toast(`No se pudo renombrar: ${error.message}`, "error");
      render();
    }
  }

  async function deleteItem(item) {
    stopPlayback();
    try {
      await api(`/api/media/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      state.items = state.items.filter((other) => other.id !== item.id);
      render();
      toast("Elemento eliminado.", "ok");
    } catch (error) {
      toast(`No se pudo eliminar: ${error.message}`, "error");
    }
  }

  // ---------- Búsqueda web (MyInstants · Openverse · Wikimedia Commons) ----------
  const WEB_TITLES = { audio: "MyInstants", image: "Openverse", video: "Wikimedia Commons" };
  const WEB_NOTES = {
    audio: "Escucha un sonido de MyInstants con ▶ e impórtalo. La biblioteca guarda tu propia copia.",
    image: "Mira una imagen de Openverse con Ver y pulsa Seleccionar para guardarla.",
    video: "Reproduce un video de Wikimedia Commons con Ver y pulsa Seleccionar para guardarlo. Los clips de más de 25 MB no caben.",
  };
  const KIND_SECTIONS = {
    audio: {
      title: "Sonidos",
      obtain: "Graba uno con el micrófono, súbelo o búscalo en MyInstants. Al importarlo queda guardado en tu carpeta.",
      empty: "Aún no hay sonidos guardados.",
      saved: "Sonidos guardados",
    },
    image: {
      title: "Imágenes",
      obtain: "Súbela o búscala en Openverse. Seleccionar la copia a tu carpeta.",
      empty: "Aún no hay imágenes guardadas.",
      saved: "Imágenes guardadas",
    },
    video: {
      title: "Videos",
      obtain: "Súbelo o búscalo en Wikimedia Commons. Seleccionar lo copia a tu carpeta.",
      empty: "Aún no hay videos guardados.",
      saved: "Videos guardados",
    },
  };
  const SEARCH_PLACEHOLDERS = {
    all: "Filtrar por nombre. Enter busca sonidos",
    sounds: "Filtrar sonidos. Enter busca en MyInstants",
    images: "Filtrar imágenes. Enter busca en Openverse",
    videos: "Filtrar videos. Enter busca en Commons",
  };
  const WEB_SUGGESTIONS_BY_KIND = {
    audio: WEB_SUGGESTIONS,
    image: ["gato", "corazon", "estrella", "fuego", "fiesta"],
    video: ["gato", "lluvia", "fuego", "oceano", "ciudad"],
  };

  function kindForFilter() {
    if (state.filter === "images") return "image";
    if (state.filter === "videos") return "video";
    return "audio";
  }

  function kindsForFilter() {
    if (state.filter === "sounds") return ["audio"];
    if (state.filter === "images") return ["image"];
    if (state.filter === "videos") return ["video"];
    return ["audio", "image", "video"];
  }

  function resetWebSearch(kind) {
    const previousAdded = state.web && state.web.added ? state.web.added : new Map();
    state.web = {
      query: "",
      kind: kind === "image" || kind === "video" ? kind : "audio",
      results: [],
      page: 0,
      hasMore: false,
      done: false,
      loading: false,
      seq: 0,
      added: previousAdded,
      importing: "",
    };
  }

  async function fetchWebPage(page) {
    const s = state.web;
    if (!s.query || s.loading) return;
    s.loading = true;
    s.seq += 1;
    const seq = s.seq;
    render();
    try {
      const path =
        s.kind === "audio"
          ? `/api/sounds/search?q=${encodeURIComponent(s.query)}&page=${page}`
          : `/api/media/search?type=${s.kind}&q=${encodeURIComponent(s.query)}&page=${page}`;
      const data = await api(path);
      if (seq !== s.seq || s !== state.web) return;
      const results = Array.isArray(data && data.results) ? data.results : [];
      s.results = page === 1 ? results : s.results.concat(results);
      s.page = Number(data && data.page) || page;
      s.hasMore = Boolean(data && data.hasMore);
      s.done = true;
    } catch (error) {
      if (seq !== s.seq || s !== state.web) return;
      s.results = page === 1 ? [] : s.results;
      s.done = true;
      s.loading = false;
      render();
      toast(`Búsqueda fallida: ${error.message}`, "error");
      return;
    }
    s.loading = false;
    render();
  }

  function searchWeb(query, kind) {
    const q = String(query || "").trim();
    if (!q) return;
    stopWebPreview();
    resetWebSearch(kind || kindForFilter());
    state.web.query = q;
    const input = $("media-search");
    if (input) input.value = q;
    void fetchWebPage(1);
  }

  // Vista previa de resultados web sin importar: un solo reproductor, compartió canal con la biblioteca.
  let webAudio = null;
  let webPlayingUrl = "";

  function stopWebPreview() {
    if (webAudio) {
      webAudio.pause();
      webAudio.src = "";
      webAudio = null;
    }
    webPlayingUrl = "";
  }

  function toggleWebPreview(result) {
    if (webPlayingUrl === result.url) {
      stopWebPreview();
      render();
      return;
    }
    stopWebPreview();
    stopPlayback();
    const audio = new Audio(result.url);
    webAudio = audio;
    webPlayingUrl = result.url;
    audio.onended = () => {
      if (webAudio === audio) stopWebPreview();
      render();
    };
    audio.onerror = () => {
      toast("Ese audio no se pudo reproducir aquí. Impórtalo e inténtalo de nuevo.", "error");
      if (webAudio === audio) stopWebPreview();
      render();
    };
    audio.play().catch(() => {
      toast("El navegador bloqueó la vista previa. Impórtalo para usarlo.", "error");
      if (webAudio === audio) stopWebPreview();
      render();
    });
    render();
  }

  async function importWebMedia(result) {
    const s = state.web;
    if (!s || s.importing) return;
    s.importing = result.url;
    render();
    try {
      const item = await api("/api/media/import", {
        method: "POST",
        body: {
          url: result.url,
          ...(result.title ? { name: result.title } : {}),
          ...(s.kind === "audio" ? {} : { kind: s.kind }),
        },
      });
      if (item && item.id) {
        state.items.unshift(item);
        await loadUsage();
      }
      if (s.added) s.added.set(result.url, true);
      if (item && item.id) state.lastSavedId = item.id;
      toast("Importado a tu biblioteca.", "ok");
      render();
    } catch (error) {
      toast(`No se pudo importar: ${error.message}`, "error");
      if (s.importing === result.url) s.importing = "";
      render();
    }
  }

  // ---------- Render ----------
  function renderStatus() {
    const status = $("media-status");
    if (!status) return;
    const bytes = state.items.reduce((sum, item) => sum + (Number(item.size) || 0), 0);
    const count = state.items.length;
    const usageCount = state.usage.size;
    const usageNote = usageCount
      ? ` · ${usageCount} ${usageCount === 1 ? "sonido en uso" : "sonidos en uso"}`
      : "";
    status.textContent = state.loaded
      ? `${count} ${count === 1 ? "elemento" : "elementos"} · ${formatSize(bytes)}${usageNote}`
      : "";
  }

  function soundRow(item) {
    const row = el("div", "media-row");
    row.dataset.mediaId = item.id;
    const play = el("button", "media-play");
    play.type = "button";
    play.setAttribute("aria-label", `Reproducir ${item.name}`);
    play.innerHTML =
      playingId === item.id
        ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
        : '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
    play.addEventListener("click", () => toggleSound(item));
    row.appendChild(play);

    const main = el("div", "media-main");
    const name = el("span", "media-name", item.name);
    main.appendChild(name);
    const count = state.usage.get(item.url) || 0;
    const metaBits = [formatSize(Number(item.size) || 0), usageLabel(count), formatDate(Number(item.createdAt) || Date.now())];
    main.appendChild(el("span", "media-meta", metaBits.join(" · ")));
    row.appendChild(main);

    const actions = el("div", "media-actions");
    const rename = el("button", "media-icon-btn", "Renombrar");
    rename.type = "button";
    rename.title = "Renombrar";
    rename.addEventListener("click", async () => {
      const next = await window.afkPrompt({
        title: "Renombrar archivo",
        message: "Escribe el nuevo nombre para este archivo de la biblioteca.",
        inputLabel: "Nuevo nombre",
        input: item.name,
        confirmLabel: "Renombrar",
        requiredMessage: "Escribe un nombre para el archivo.",
      });
      if (next !== null) void renameItem(item, next);
    });
    actions.appendChild(rename);
    if (state.pick) {
      const use = el("button", "btn btn-small btn-primary", "Usar en la regla");
      use.type = "button";
      use.addEventListener("click", () => chooseForRule(item));
      actions.appendChild(use);
    }
    const folder = el("button", "media-icon-btn", "Abrir carpeta");
    folder.type = "button";
    folder.title = "Abrir la carpeta donde está guardado";
    folder.addEventListener("click", () => void revealItem(item));
    actions.appendChild(folder);
    const remove = el("button", "media-icon-btn media-danger", "Eliminar");
    remove.type = "button";
    remove.title = "Eliminar";
    remove.addEventListener("click", async () => {
      const warning = deleteWarning(state.usage.get(item.url) || 0);
      const confirmed = await window.afkConfirm({
        title: "Eliminar sonido",
        message: warning || "¿Seguro que quieres eliminar este sonido de la biblioteca?",
        confirmLabel: "Eliminar sonido",
        danger: true,
      });
      if (confirmed) void deleteItem(item);
    });
    actions.appendChild(remove);
    row.appendChild(actions);
    return row;
  }

  function mediaCard(item) {
    const card = el("div", "media-card");
    card.dataset.mediaId = item.id;
    const thumb =
      item.kind === "video" ? el("video", "media-thumb") : el("img", "media-thumb");
    thumb.src = withToken(item.url);
    thumb.alt = item.name;
    if (item.kind === "video") {
      thumb.muted = true;
      thumb.playsInline = true;
    }
    thumb.loading = "lazy";
    thumb.style.cursor = "pointer";
    thumb.addEventListener("click", () => openPreview(item));
    card.appendChild(thumb);
    const info = el("div", "media-card-info");
    info.appendChild(el("span", "media-name", item.name));
    const bytes = formatSize(Number(item.size) || 0);
    const when = formatDate(Number(item.createdAt) || Date.now());
    info.appendChild(el("span", "media-meta", `${bytes} · ${when}`));
    card.appendChild(info);
    const actions = el("div", "media-actions");
    const rename = el("button", "media-icon-btn", "Renombrar");
    rename.type = "button";
    rename.addEventListener("click", async () => {
      const next = await window.afkPrompt({
        title: "Renombrar archivo",
        message: "Escribe el nuevo nombre para este archivo de la biblioteca.",
        inputLabel: "Nuevo nombre",
        input: item.name,
        confirmLabel: "Renombrar",
        requiredMessage: "Escribe un nombre para el archivo.",
      });
      if (next !== null) void renameItem(item, next);
    });
    actions.appendChild(rename);
    const view = el("button", "media-icon-btn", item.kind === "video" ? "Reproducir" : "Ver");
    view.type = "button";
    view.addEventListener("click", () => openPreview(item));
    actions.appendChild(view);
    const folder = el("button", "media-icon-btn", "Abrir carpeta");
    folder.type = "button";
    folder.addEventListener("click", () => void revealItem(item));
    actions.appendChild(folder);
    const remove = el("button", "media-icon-btn media-danger", "Eliminar");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      const confirmed = await window.afkConfirm({
        title: "Eliminar archivo",
        message: `¿Eliminar «${item.name}» de la biblioteca? Esta acción no se puede deshacer.`,
        confirmLabel: "Eliminar archivo",
        danger: true,
      });
      if (!confirmed) return;
      void deleteItem(item);
    });
    actions.appendChild(remove);
    card.appendChild(actions);
    return card;
  }

  function webSection(kind) {
    const block = el("div", "media-web");
    const s = state.web;
    const searching = Boolean(s && s.kind === kind && s.query);
    const head = el("div", "media-web-head");
    head.appendChild(el("h3", null, `Obtener de ${WEB_TITLES[kind] || WEB_TITLES.audio}`));
    if (searching) {
      const clear = el("button", "btn btn-small", "Cerrar búsqueda");
      clear.type = "button";
      clear.addEventListener("click", () => {
        stopWebPreview();
        resetWebSearch(kind);
        render();
      });
      head.appendChild(clear);
    }
    block.appendChild(head);
    block.appendChild(el("p", "media-note", WEB_NOTES[kind] || WEB_NOTES.audio));
    if (!searching) {
      const chips = el("div", "media-chips");
      (WEB_SUGGESTIONS_BY_KIND[kind] || WEB_SUGGESTIONS).forEach((suggestion) => {
        const chip = el("button", "btn btn-small", suggestion);
        chip.type = "button";
        chip.addEventListener("click", () => searchWeb(suggestion, kind));
        chips.appendChild(chip);
      });
      block.appendChild(chips);
      const canEnter = state.filter !== "all" || kind === "audio";
      block.appendChild(
        el(
          "p",
          "media-note",
          canEnter
            ? `También puedes escribir una búsqueda y pulsar Enter para buscar en ${WEB_TITLES[kind]}.`
            : `Para buscar otra cosa en ${WEB_TITLES[kind]}, abre ${KIND_SECTIONS[kind].title} y pulsa Enter.`,
        ),
      );
      return block;
    }
    if (s.loading) {
      block.appendChild(loadingBlock("Buscando..."));
      return block;
    }
    if (s.results.length === 0 && s.done) {
      block.appendChild(el("p", "media-note", "Sin resultados para esa búsqueda."));
      return block;
    }

    if (kind === "audio") {
      const list = el("div", "media-web-list");
      s.results.forEach((result) => {
        const row = el("div", "media-row");
        const play = el("button", "media-play");
        play.type = "button";
        play.setAttribute("aria-label", `Escuchar ${result.title || "resultado"} antes de importar`);
        play.innerHTML =
          webPlayingUrl === result.url
            ? '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>'
            : '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
        play.addEventListener("click", () => toggleWebPreview(result));
        row.appendChild(play);
        const main = el("div", "media-main");
        main.appendChild(el("span", "media-name", result.title || result.url));
        const page = result.pageUrl || "";
        if (page) main.appendChild(el("span", "media-meta", page.replace(/^https?:\/\//, "").slice(0, 60)));
        row.appendChild(main);
        const actions = el("div", "media-actions");
        if (page) {
          const view = el("button", "btn btn-small", "Ver");
          view.type = "button";
          view.title = "Abrir en el navegador";
          view.addEventListener("click", () => openExternal(page));
          actions.appendChild(view);
        }
        if (s.added && s.added.get(result.url)) {
          actions.appendChild(el("span", "media-added", "En tu biblioteca"));
        } else {
          const btn = el("button", "btn btn-small btn-primary", s.importing === result.url ? "Importando..." : "Importar");
          btn.type = "button";
          btn.disabled = Boolean(s.importing);
          btn.addEventListener("click", () => void importWebMedia(result));
          actions.appendChild(btn);
        }
        row.appendChild(actions);
        list.appendChild(row);
      });
      block.appendChild(list);
    } else {
      const grid = el("div", "media-web-grid");
      s.results.forEach((result) => {
        const card = el("div", "media-web-card");
        const isVideoFile = /\.(ogv|webm|mp4|mov)(\?|$)/i.test(result.thumb || "");
        let thumb;
        if (kind === "video" && isVideoFile) {
          thumb = el("video", "media-web-thumb");
          thumb.src = result.thumb || result.url;
          thumb.muted = true;
          thumb.playsInline = true;
          thumb.preload = "metadata";
        } else {
          thumb = el("img", "media-web-thumb");
          thumb.src = result.thumb || result.url;
          thumb.loading = "lazy";
          thumb.decoding = "async";
        }
        thumb.alt = result.title || "";
        thumb.style.cursor = "pointer";
        thumb.addEventListener("click", () =>
          openPreview({
            kind,
            name: result.title || "Vista previa",
            url: result.url,
          }),
        );
        card.appendChild(thumb);
        const info = el("div", "media-web-info");
        info.appendChild(el("span", "media-name", result.title || result.url));
        const host = (() => {
          try {
            return new URL(result.pageUrl || result.url).hostname;
          } catch {
            return "";
          }
        })();
        if (host) info.appendChild(el("span", "media-meta", host));
        card.appendChild(info);
        const actions = el("div", "media-actions");
        const view = el("button", "btn btn-small", "Ver");
        view.type = "button";
        view.title = kind === "video" ? "Reproducir aquí" : "Ver aquí";
        view.addEventListener("click", () =>
          openPreview({ kind, name: result.title || "Vista previa", url: result.url }),
        );
        actions.appendChild(view);
        if (result.pageUrl) {
          const source = el("button", "btn btn-small", "Fuente");
          source.type = "button";
          source.title = "Abrir la página de origen";
          source.addEventListener("click", () => openExternal(result.pageUrl));
          actions.appendChild(source);
        }
        if (s.added && s.added.get(result.url)) {
          actions.appendChild(el("span", "media-added", "En tu biblioteca"));
        } else {
          const btn = el(
            "button",
            "btn btn-small btn-primary",
            s.importing === result.url ? "Copiando..." : "Seleccionar",
          );
          btn.type = "button";
          btn.disabled = Boolean(s.importing);
          btn.addEventListener("click", () => void importWebMedia(result));
          actions.appendChild(btn);
        }
        card.appendChild(actions);
        grid.appendChild(card);
      });
      block.appendChild(grid);
    }
    if (s.hasMore) {
      const more = el("button", "btn btn-small", "Cargar más");
      more.type = "button";
      more.addEventListener("click", () => void fetchWebPage(s.page + 1));
      block.appendChild(more);
    }
    return block;
  }

  function render() {
    const content = $("media-content");
    if (!content) return;
    renderStatus();
    renderLocation();
    content.textContent = "";

    if (state.pick) {
      const banner = el("div", "media-saved");
      banner.appendChild(el("span", null, "Elige un sonido de la biblioteca para la regla."));
      const cancel = el("button", "btn btn-small", "Volver a la regla");
      cancel.type = "button";
      cancel.addEventListener("click", () => {
        clearPick();
        document.dispatchEvent(new CustomEvent("afklivedesk:media-pick-cancel"));
      });
      banner.appendChild(cancel);
      content.appendChild(banner);
    }

    if (state.lastSavedId) {
      const saved = state.items.find((item) => item.id === state.lastSavedId);
      if (saved) {
        const banner = el("div", "media-saved");
        banner.appendChild(el("span", null, `Guardado: ${saved.name}`));
        if (state.pick && saved.kind === "audio") {
          const use = el("button", "btn btn-small btn-primary", "Usar en la regla");
          use.type = "button";
          use.addEventListener("click", () => chooseForRule(saved));
          banner.appendChild(use);
        }
        const open = el("button", "btn btn-small", "Abrir carpeta");
        open.type = "button";
        open.addEventListener("click", () => void revealItem(saved));
        banner.appendChild(open);
        content.appendChild(banner);
      }
    }

    const visible = filterItems(state.items, { filter: state.filter, query: state.query });

    kindsForFilter().forEach((kind) => {
      const copy = KIND_SECTIONS[kind];
      const section = el("section", "media-kind");
      section.dataset.mediaKind = kind;
      const head = el("div", "media-kind-head");
      head.appendChild(el("h3", null, copy.title));
      head.appendChild(el("p", null, copy.obtain));
      section.appendChild(head);
      section.appendChild(webSection(kind));

      const saved = visible.filter((item) => item.kind === kind);
      const savedBlock = el("div", "media-kind-saved");
      savedBlock.appendChild(el("h4", null, copy.saved));
      if (!state.loaded) {
        savedBlock.appendChild(loadingBlock("Cargando biblioteca"));
      } else if (saved.length === 0) {
        savedBlock.appendChild(el("p", "media-note", state.query ? "Nada guardado coincide con ese nombre." : copy.empty));
      } else if (kind === "audio") {
        const list = el("div", "media-rows");
        list.setAttribute("role", "list");
        saved.forEach((item) => list.appendChild(soundRow(item)));
        savedBlock.appendChild(list);
      } else {
        const grid = el("div", "media-grid");
        saved.forEach((item) => grid.appendChild(mediaCard(item)));
        savedBlock.appendChild(grid);
      }
      section.appendChild(savedBlock);
      content.appendChild(section);
    });
  }

  // ---------- Recorder ----------
  const rec = {
    open: false,
    mode: "idle",
    stream: null,
    session: null,
    buffer: null,
    bins: null,
    selection: { start: 0, end: 0 },
    preview: null,
    playhead: null,
    lastFocus: null,
    dialog: null,
    nodes: {},
  };

  function waveColors() {
    const styles = getComputedStyle(document.documentElement);
    const read = (name, fallback) => (styles.getPropertyValue(name) || "").trim() || fallback;
    return {
      accent: read("--accent", "#165c63"),
      faint: read("--border", "#d3dbe5"),
      text: read("--text", "#0f172a"),
    };
  }

  function buildRecorder() {
    const dialog = document.createElement("dialog");
    dialog.className = "media-rec-dialog";
    dialog.setAttribute("aria-label", "Grabar sonido");

    const head = el("div", "media-rec-head");
    head.appendChild(el("h3", null, "Grabar sonido"));
    const close = el("button", "media-icon-btn", "Cerrar");
    close.type = "button";
    close.addEventListener("click", () => dialog.close());
    head.appendChild(close);
    dialog.appendChild(head);

    const body = el("div", "media-rec-body");
    dialog.appendChild(body);
    rec.nodes.body = body;

    dialog.addEventListener("close", () => {
      recCleanup();
      rec.open = false;
      rec.mode = "idle";
      if (rec.lastFocus && rec.lastFocus.focus) rec.lastFocus.focus();
      render();
    });
    document.body.appendChild(dialog);
    rec.dialog = dialog;
  }

  function recCleanup() {
    if (rec.preview) {
      rec.preview.stop();
      rec.preview = null;
    }
    if (rec.session) {
      rec.session.cancel();
      rec.session = null;
    }
    if (rec.stream) {
      for (const track of rec.stream.getTracks()) track.stop();
      rec.stream = null;
    }
  }

  function recIdleView() {
    rec.nodes.body.textContent = "";
    const box = el("div", "media-rec-idle");
    box.appendChild(
      el(
        "p",
        null,
        `Graba un sonido con el micrófono (máximo ${MAX_RECORD_SECONDS} segundos). Se guarda como WAV mono en tu biblioteca.`,
      ),
    );
    const start = el("button", "btn btn-primary", "Usar micrófono");
    start.type = "button";
    start.addEventListener("click", () => void recStart());
    box.appendChild(start);
    rec.nodes.body.appendChild(box);
  }

  async function recStart() {
    rec.mode = "starting";
    rec.nodes.body.textContent = "";
    rec.nodes.body.appendChild(el("p", "media-rec-note", "Abriendo el micrófono..."));
    try {
      if (window.afklivedeskDesktop && window.afklivedeskDesktop.requestMicrophone) {
        await window.afklivedeskDesktop.requestMicrophone();
      }
      rec.stream = await openMicrophone();
    } catch (error) {
      rec.mode = "idle";
      recIdleView();
      rec.nodes.body.insertBefore(
        el("p", "media-rec-error", `No se pudo abrir el micrófono: ${error.message}`),
        rec.nodes.body.firstChild,
      );
      return;
    }
    rec.mode = "recording";
    recRenderRecording();
    rec.session = startRecording(rec.stream, {
      maxSeconds: MAX_RECORD_SECONDS,
      onTick: (elapsed) => {
        if (rec.nodes.timer) rec.nodes.timer.textContent = formatClock(elapsed);
      },
      onLevel: (level) => {
        if (rec.nodes.meterFill) rec.nodes.meterFill.style.transform = `scaleX(${Math.max(0.02, level)})`;
      },
    });
    rec.session.done.then((blob) => {
      rec.session = null;
      rec.stream = null;
      if (!blob) {
        rec.mode = "idle";
        recIdleView();
        return;
      }
      void recDecode(blob);
    });
  }

  function recRenderRecording() {
    rec.nodes.body.textContent = "";
    const box = el("div", "media-rec-live");
    box.appendChild(el("span", "media-rec-dot"));
    rec.nodes.timer = el("span", "media-rec-timer", "0:00");
    box.appendChild(rec.nodes.timer);
    const meter = el("div", "media-rec-meter");
    rec.nodes.meterFill = el("span", "media-rec-meter-fill");
    meter.appendChild(rec.nodes.meterFill);
    box.appendChild(meter);
    const stop = el("button", "btn btn-primary", "Detener");
    stop.type = "button";
    stop.addEventListener("click", () => {
      if (rec.session) rec.session.stop();
    });
    box.appendChild(stop);
    rec.nodes.body.appendChild(box);
  }

  async function recDecode(blob) {
    rec.mode = "decoding";
    rec.nodes.body.textContent = "";
    rec.nodes.body.appendChild(el("p", "media-rec-note", "Procesando la grabación..."));
    try {
      const buffer = await decodeRecording(blob);
      const channels = [];
      for (let c = 0; c < buffer.numberOfChannels; c += 1) channels.push(buffer.getChannelData(c));
      rec.buffer = buffer;
      rec.bins = peaks(downmix(channels), 1200);
      rec.selection = { start: 0, end: buffer.duration };
      rec.playhead = null;
      rec.mode = "edit";
      recRenderEdit();
    } catch (error) {
      rec.buffer = null;
      rec.mode = "idle";
      recIdleView();
      rec.nodes.body.insertBefore(
        el("p", "media-rec-error", `No se pudo procesar la grabación: ${error.message}`),
        rec.nodes.body.firstChild,
      );
    }
  }

  function recRenderEdit() {
    const buffer = rec.buffer;
    rec.nodes.body.textContent = "";
    const box = el("div", "media-rec-edit");

    const canvas = el("canvas", "media-rec-wave");
    canvas.setAttribute("aria-label", "Forma de onda de la grabación");
    box.appendChild(canvas);
    rec.nodes.canvas = canvas;

    const labels = el("div", "media-rec-labels");
    rec.nodes.startLabel = el("span", null, formatPrecise(rec.selection.start));
    rec.nodes.endLabel = el("span", null, formatPrecise(rec.selection.end));
    labels.appendChild(rec.nodes.startLabel);
    labels.appendChild(el("span", "media-rec-duration", `${formatClock(buffer.duration)} total`));
    labels.appendChild(rec.nodes.endLabel);
    box.appendChild(labels);

    const startRange = el("input", "media-rec-range");
    startRange.type = "range";
    startRange.min = "0";
    startRange.max = String(buffer.duration);
    startRange.step = "0.01";
    startRange.value = String(rec.selection.start);
    startRange.setAttribute("aria-label", "Inicio del recorte");
    startRange.addEventListener("input", () => {
      rec.selection = setSelectionEdge(rec.selection, "start", Number(startRange.value), buffer.duration);
      startRange.value = String(rec.selection.start);
      rec.nodes.startLabel.textContent = formatPrecise(rec.selection.start);
      recDraw();
    });
    const endRange = el("input", "media-rec-range");
    endRange.type = "range";
    endRange.min = "0";
    endRange.max = String(buffer.duration);
    endRange.step = "0.01";
    endRange.value = String(rec.selection.end);
    endRange.setAttribute("aria-label", "Final del recorte");
    endRange.addEventListener("input", () => {
      rec.selection = setSelectionEdge(rec.selection, "end", Number(endRange.value), buffer.duration);
      endRange.value = String(rec.selection.end);
      rec.nodes.endLabel.textContent = formatPrecise(rec.selection.end);
      recDraw();
    });
    box.appendChild(startRange);
    box.appendChild(endRange);

    const preview = el("button", "btn", "Preescuchar selección");
    preview.type = "button";
    preview.addEventListener("click", () => {
      if (rec.preview) {
        rec.preview.stop();
        rec.preview = null;
        rec.playhead = null;
        recDraw();
        return;
      }
      rec.playhead = rec.selection.start;
      recDraw();
      rec.preview = playRange(buffer, rec.selection.start, rec.selection.end, {
        onTime: (time) => {
          rec.playhead = time;
          recDraw();
        },
        onEnd: () => {
          rec.preview = null;
          rec.playhead = null;
          recDraw();
        },
      });
    });

    const nameInput = el("input", "input");
    nameInput.type = "text";
    nameInput.maxLength = 100;
    nameInput.value = nextRecordingName(state.items);
    nameInput.setAttribute("aria-label", "Nombre de la grabación");
    box.appendChild(nameInput);

    const actions = el("div", "media-rec-actions");
    const save = el("button", "btn btn-primary", "Guardar");
    save.type = "button";
    save.addEventListener("click", () => void recSave(save, nameInput.value));
    const again = el("button", "btn", "Grabar de nuevo");
    again.type = "button";
    again.addEventListener("click", () => {
      rec.buffer = null;
      rec.mode = "idle";
      recIdleView();
    });
    const cancel = el("button", "btn", "Cancelar");
    cancel.type = "button";
    cancel.addEventListener("click", () => rec.dialog.close());
    actions.appendChild(save);
    actions.appendChild(again);
    actions.appendChild(cancel);
    box.appendChild(actions);
    rec.nodes.body.appendChild(box);
    requestAnimationFrame(() => recDraw());
  }

  function recDraw() {
    const canvas = rec.nodes.canvas;
    if (!canvas || !rec.bins || !rec.buffer) return;
    const colors = waveColors();
    drawWaveform(canvas, rec.bins, {
      start: rec.selection.start,
      end: rec.selection.end,
      duration: rec.buffer.duration,
      playhead: rec.playhead,
      accent: colors.accent,
      faint: colors.faint,
      text: colors.text,
    });
  }

  async function recSave(button, rawName) {
    if (!rec.buffer) return;
    const name = cleanName(rawName) || nextRecordingName(state.items);
    button.disabled = true;
    button.textContent = "Guardando...";
    try {
      const channels = [];
      for (let c = 0; c < rec.buffer.numberOfChannels; c += 1) channels.push(rec.buffer.getChannelData(c));
      const trimmed = trimRange(channels, rec.buffer.sampleRate, rec.selection.start, rec.selection.end);
      const wav = new Blob([encodeWav(trimmed, rec.buffer.sampleRate)], { type: "audio/wav" });
      const item = await uploadFile("/api/media", wav, {
        "Content-Type": "audio/wav",
        "X-File-Name": encodeURIComponent(`${name}.wav`),
      });
      if (item && item.id) {
        state.items.unshift(item);
        state.lastSavedId = item.id;
        await loadUsage();
      }
      state.filter = "all";
      state.query = "";
      const searchInput = $("media-search");
      if (searchInput) searchInput.value = "";
      syncFilterButtons();
      rec.dialog.close();
      toast("Grabación guardada en la biblioteca.", "ok");
      render();
      if (item && item.id) highlight(item.id);
    } catch (error) {
      toast(`No se pudo guardar: ${error.message}`, "error");
      button.disabled = false;
      button.textContent = "Guardar";
    }
  }

  function openRecorder() {
    if (!rec.dialog) buildRecorder();
    rec.lastFocus = document.activeElement;
    rec.open = true;
    rec.mode = "idle";
    rec.dialog.showModal();
    recIdleView();
  }

  // ---------- Filtrado y toolbar ----------
  function syncFilterButtons() {
    document.querySelectorAll("[data-media-filter]").forEach((button) => {
      const active = button.dataset.mediaFilter === state.filter;
      button.classList.toggle("is-active", active);
      button.setAttribute("aria-checked", active ? "true" : "false");
    });
    const search = $("media-search");
    if (search) search.placeholder = SEARCH_PLACEHOLDERS[state.filter] || SEARCH_PLACEHOLDERS.all;
  }

  function wireToolbar() {
    document.querySelectorAll("[data-media-filter]").forEach((button) => {
      button.addEventListener("click", () => {
        state.filter = button.dataset.mediaFilter;
        const visibleKinds = kindsForFilter();
        if (state.web && state.web.query && !visibleKinds.includes(state.web.kind)) {
          stopWebPreview();
          resetWebSearch(kindForFilter());
        }
        syncFilterButtons();
        render();
      });
    });
    const search = $("media-search");
    if (search) {
      search.addEventListener("input", () => {
        state.query = search.value;
        render();
      });
      search.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          searchWeb(search.value, kindForFilter());
        }
      });
    }
    const upload = $("media-upload");
    const fileInput = $("media-file-input");
    if (fileInput) fileInput.accept = ACCEPT;
    if (upload && fileInput) {
      upload.addEventListener("click", () => fileInput.click());
      fileInput.addEventListener("change", () => {
        void uploadFiles(fileInput.files);
        fileInput.value = "";
      });
    }
    const record = $("media-record");
    if (record) record.addEventListener("click", openRecorder);
  }

  // ---------- Arrastre de archivos ----------
  function setDropVisual(on) {
    if (!document.body) return;
    document.body.classList.toggle("media-dragging", on);
  }

  window.addEventListener("dragover", (event) => {
    if (state.view !== "media" || rec.open) return;
    event.preventDefault();
    setDropVisual(true);
  });
  window.addEventListener("dragleave", (event) => {
    if (event.relatedTarget === null) setDropVisual(false);
  });
  window.addEventListener("drop", (event) => {
    if (state.view !== "media" || rec.open) return;
    event.preventDefault();
    setDropVisual(false);
    if (event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files.length) {
      void uploadFiles(event.dataTransfer.files);
    }
  });

  // ---------- Vista ----------
  resetWebSearch();
  wireToolbar();
  syncFilterButtons();
  document.addEventListener("multichat:view", (event) => {
    state.view = event.detail && event.detail.view ? event.detail.view : "";
    if (state.view === "media") {
      state.pick = readPick();
      if (state.pick) {
        state.filter = "sounds";
        state.query = "";
        const searchInput = $("media-search");
        if (searchInput) searchInput.value = "";
        syncFilterButtons();
      }
      void loadLibrary();
    } else {
      if (state.pick) clearPick();
      stopPlayback();
      stopWebPreview();
      setDropVisual(false);
    }
  });
}
