/**
 * Capa de presentación del panel. Reorganiza los controles existentes sin cambiar sus id ni
 * sus manejadores; multichat.js avisa de los cambios de estado con eventos "multichat:*".
 */
(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const find = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => [...root.querySelectorAll(selector)];
  const on = (name, handler) => document.addEventListener(`multichat:${name}`, (e) => handler(e.detail || {}));
  const send = (name, detail) => document.dispatchEvent(new CustomEvent(`afklivedesk:${name}`, { detail }));

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) if (child !== null && child !== undefined) node.append(child);
    return node;
  }
  function icon(name, size = 16) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("width", size);
    svg.setAttribute("height", size);
    svg.setAttribute("aria-hidden", "true");
    const use = document.createElementNS(ns, "use");
    use.setAttribute("href", `#mod-${name}`);
    if (name === "menu") svg.dataset.on = "x";
    svg.append(use);
    return svg;
  }
  function btn(label, onClick, className = "btn btn-small", symbol) {
    const node = el("button", className, symbol ? icon(symbol, 15) : null, label);
    node.type = "button";
    node.addEventListener("click", onClick);
    return node;
  }
  const isDesktop = () => Boolean(window.__afklivedeskTauri || window.__TAURI__?.core?.invoke);
  const go = (view) => find(`#nav [data-view="${view}"]`)?.click();
  const watch = (node, fn, options = { childList: true, subtree: true, characterData: true }) => {
    if (node) new MutationObserver(fn).observe(node, options);
  };
  const setText = (node, text) => {
    if (node.textContent !== text) node.textContent = text;
  };

  function menu(label, symbol, items, { keepOpen = false } = {}) {
    const body = el("div", "rd-menu-body", ...items);
    const summary = el("summary", "btn btn-small", icon(symbol, 15), el("span", "", label));
    const root = el("details", "rd-menu", summary, body);
    if (!keepOpen)
      body.addEventListener("click", (event) => {
        if (event.target.closest("button")) setTimeout(() => (root.open = false));
      });
    return root;
  }
  document.addEventListener("click", (event) => {
    for (const open of all("details.rd-menu[open]")) if (!open.contains(event.target)) open.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const open = find("details.rd-menu[open]");
    if (open) {
      open.open = false;
      open.firstElementChild.focus();
    }
  });

  function tabs(label, entries, onSelect) {
    const list = el("div", "rd-tabs");
    list.setAttribute("role", "tablist");
    list.setAttribute("aria-label", label);
    const buttons = entries.map(([key, text, symbol]) => {
      const tab = btn(text, () => select(key), "rd-tab", symbol);
      tab.dataset.tab = key;
      tab.setAttribute("role", "tab");
      list.append(tab);
      return tab;
    });
    function mark(key) {
      for (const tab of buttons) {
        const active = tab.dataset.tab === key;
        tab.classList.toggle("is-active", active);
        tab.setAttribute("aria-selected", String(active));
        tab.tabIndex = active ? 0 : -1;
      }
    }
    function select(key) {
      mark(key);
      onSelect(key);
    }
    list.addEventListener("keydown", (event) => {
      const index = buttons.indexOf(document.activeElement);
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (index < 0 || !step) return;
      event.preventDefault();
      const next = buttons[(index + step + buttons.length) % buttons.length];
      next.focus();
      select(next.dataset.tab);
    });
    return { list, select, mark };
  }

  const drawers = [];
  function drawer(panel, host, label, onClose) {
    const scrim = el("div", "rd-scrim");
    scrim.hidden = true;
    panel.classList.add("rd-drawer");
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", label);
    panel.setAttribute("aria-modal", "true");
    panel.hidden = true;
    host.append(scrim, panel);
    let opener = null;
    const api = {
      panel,
      get isOpen() {
        return !panel.hidden;
      },
      open() {
        if (panel.hidden) opener = document.activeElement;
        panel.hidden = false;
        scrim.hidden = false;
        window.afkIcons?.reveal(panel);
      },
      close() {
        if (panel.hidden) return;
        panel.hidden = true;
        scrim.hidden = true;
        if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true });
      },
      dismiss: () => (onClose ? onClose() : api.close()),
    };
    scrim.addEventListener("click", api.dismiss);
    drawers.push(api);
    return api;
  }
  document.addEventListener("keydown", (event) => {
    if (find("dialog[open]")) return;
    const open = drawers.find((item) => item.isOpen && item.panel.closest(".view.is-active, .rd-global"));
    if (!open) return;
    if (event.key === "Escape") open.dismiss();
    if (event.key !== "Tab") return;
    const focusable = all("button, input, select, textarea, a[href], summary", open.panel).filter(
      (node) => !node.disabled && node.getClientRects().length,
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!open.panel.contains(document.activeElement)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  function closeButton(onClick) {
    const node = btn("", onClick, "rd-close", "close");
    node.setAttribute("aria-label", "Cerrar panel");
    return node;
  }
  function drawerShell(title, ...content) {
    const head = el("header", "rd-drawer-head", el("h2", "", title));
    const panel = el("aside", "rd-drawer-shell", head, el("div", "rd-drawer-body", ...content));
    return { panel, head };
  }

  const NAMES = { tiktok: "TikTok", twitch: "Twitch", kick: "Kick", youtube: "YouTube", obs: "OBS" };
  const stateOf = (platform) => $(`home-${platform}-state`)?.dataset.state || "disconnected";
  const statusListeners = [];
  const onStatus = (fn) => {
    statusListeners.push(fn);
    fn();
  };

  const openSettings = {};
  let openConnections = () => {};

  // ---------- 1A Inicio ----------
  function home() {
    const view = find('[data-panel="inicio"]');
    const platforms = find(".home-platforms", view);
    const obs = find(".home-obs", view);
    const counters = find(".home-counters", view);
    const live = find(".home-live", view);
    const feedCard = $("home-feed").closest(".card");
    const activityCard = $("home-activity").closest(".card");
    const issuesCard = $("home-issues").closest(".card");

    const cards = all(".platform-card", view);
    const retry = find(".home-retry", view);
    const { panel, head } = drawerShell("Conexiones", platforms, retry);
    platforms.append(obs);
    // El panel vive fuera de las vistas para abrirse desde cualquier sección.
    const host = el("div", "rd-global");
    find(".app").append(host);
    const side = drawer(panel, host, "Conexiones");
    head.append(closeButton(side.close));
    const openFor = (platform) => {
      side.open();
      const card = cards.find((item) => item.dataset.platform === platform);
      for (const item of cards) item.classList.toggle("is-target", item === card);
      const target = card || cards[0];
      target.scrollIntoView({ block: "nearest" });
      find("input", target)?.focus({ preventScroll: true });
    };
    openConnections = openFor;
    on("connections", ({ platform }) => openFor(platform));

    const strip = find(".topbar-pills");
    for (const chip of all(".status-pill", strip)) chip.addEventListener("click", () => openFor(chip.dataset.platform));
    for (const card of cards) {
      const platform = card.dataset.platform;
      const more = btn(platform === "obs" ? "Ajustes de OBS" : "Ajustes de la cuenta", () => {
        side.close();
        openSettings[platform]?.();
      }, "link rd-card-more");
      more.setAttribute("aria-label", `Ajustes de ${NAMES[platform]}`);
      card.append(more);
    }

    const issueLabel = el("span");
    const issues = menu("", "alert-triangle", [$("home-issues")], { keepOpen: true });
    issues.classList.add("rd-issues");
    const issueSummary = find("summary", issues);
    find("span", issueSummary).replaceWith(issueLabel);
    const manageLabel = el("span", "", "Gestionar");
    const manage = btn(manageLabel, () => openFor(null), "btn btn-small rd-manage", "plug");
    manage.setAttribute("aria-label", "Gestionar conexiones");
    manage.setAttribute("aria-haspopup", "dialog");
    manage.title = "Gestionar conexiones";
    strip.before(issues);
    strip.after(manage);
    let onHome = true;

    const start = el("div", "rd-start");
    start.hidden = true;
    const steps = [
      ["Conecta una plataforma", "TikTok, Twitch, Kick o YouTube.", () => openFor("tiktok"), () =>
        ["tiktok", "twitch", "kick", "youtube"].some((p) => stateOf(p) === "connected")],
      ["Prepara tus overlays", "Elige un overlay y copia su URL en OBS.", () => go("obs")],
      ["Crea tu primera alerta", "Usa una plantilla para empezar.", () => go("alertas"), () =>
        Boolean(find("#rule-list .rule"))],
      ["Prueba el chat", "Genera eventos de prueba en Multichat.", () => go("chat")],
    ].map(([title, text, action, done], index) => {
      const mark = el("span", "rd-step-mark", String(index + 1));
      const item = btn(null, action, "rd-start-item");
      item.append(mark, el("span", "", el("strong", "", title), el("small", "", text)));
      return { item, mark, done, index };
    });
    start.append(el("h3", "", "Prepara tu transmisión"), el("div", "rd-start-list", ...steps.map((s) => s.item)));
    feedCard.append(start);

    const stack = find(".stack", live);
    live.replaceChildren(feedCard, activityCard);
    stack?.remove();
    issuesCard.hidden = true;
    view.replaceChildren(counters, live, issuesCard);

    const sync = () => {
      const count = all(".issue", $("home-issues")).length;
      const text = count === 1 ? "1 aviso" : `${count} avisos`;
      issues.hidden = count === 0 || !onHome;
      manage.hidden = !onHome;
      setText(issueLabel, text);
      issueSummary.setAttribute("aria-label", text);
      issueSummary.title = text;
      const idle = !find(".mini-line", $("home-feed"));
      start.hidden = !idle;
      $("home-feed").hidden = idle;
      for (const step of steps) {
        const done = Boolean(step.done && step.done());
        step.item.classList.toggle("is-done", done);
        setText(step.mark, done ? "✓" : String(step.index + 1));
      }
    };
    onStatus(sync);
    watch($("home-issues"), sync, { childList: true });
    watch($("home-feed"), sync, { childList: true });
    let current = "inicio";
    on("view", ({ view: name }) => {
      if (name !== current) side.close();
      current = name;
      onHome = name === "inicio";
      if (!onHome) issues.open = false;
      sync();
    });
  }

  // ---------- 2B OBS ----------
  function obs() {
    const view = find('[data-panel="obs"]');
    const studio = find(".obs-studio", view);
    const stage = find(".obs-studio-stage", view);
    const panel = find(".obs-studio-panel", view);
    const card = find(".card", stage);
    const preview = $("obs-preview");
    const note = find(".obs-preview-note", card);
    const STYLE = ["colores"];
    const sections = all("[data-obs-panel]", panel);

    const urls = drawerShell("URLs para OBS", $("obs-panel-urls"));
    const urlsDrawer = drawer(urls.panel, view, "URLs para OBS");
    urls.head.append(closeButton(urlsDrawer.close));
    const link = drawerShell("Conexión con OBS", $("obs-panel-obs"));
    const linkDrawer = drawer(link.panel, view, "Conexión con OBS");
    link.head.append(closeButton(linkDrawer.close));
    openSettings.obs = () => {
      go("obs");
      linkDrawer.open();
    };
    $("obs-panel-obs").open = true;

    const copy = $("obs-copy-url");
    copy.classList.add("btn-primary");
    const header = el(
      "div",
      "rd-obs-head",
      $("obs-preview-tabs"),
      el(
        "div",
        "rd-actions",
        btn("Todas las URLs", urlsDrawer.open, "btn btn-small", "link"),
        btn("Conexión OBS", linkDrawer.open, "btn btn-small", "obs"),
        $("obs-open-url"),
        copy,
      ),
    );

    const formats = [
      ["landscape", "16:9", "Vista previa en 1920×1080."],
      ["portrait", "9:16", "Vista previa en 1080×1920. Ajusta el tamaño de la fuente en OBS."],
      ["zoom", "Acercar", "Acercamiento al contenido visible del overlay."],
    ];
    const formatBar = el("div", "segmented");
    formatBar.setAttribute("role", "group");
    formatBar.setAttribute("aria-label", "Formato del lienzo");
    const setFormat = (key) => {
      for (const node of formatBar.children) {
        node.classList.toggle("is-active", node.dataset.format === key);
        node.setAttribute("aria-pressed", String(node.dataset.format === key));
      }
      note.textContent = formats.find(([id]) => id === key)[2];
      preview.dataset.format = key;
      send("preview-format", { format: key });
    };
    for (const [key, label] of formats) {
      const node = btn(label, () => setFormat(key), "");
      node.dataset.format = key;
      formatBar.append(node);
    }
    const backgrounds = el("div", "rd-swatches");
    backgrounds.setAttribute("role", "group");
    backgrounds.setAttribute("aria-label", "Fondo de muestra");
    const setBackground = (key) => {
      preview.dataset.bg = key;
      for (const node of backgrounds.children) node.setAttribute("aria-pressed", String(node.dataset.bg === key));
      try {
        localStorage.setItem("afklivedesk.previewBg", key);
      } catch {
        /* sin almacenamiento */
      }
    };
    for (const [key, label] of [
      ["grid", "Cuadrícula"],
      ["game", "Escena de juego"],
      ["room", "Habitación"],
      ["light", "Fondo claro"],
      ["dark", "Fondo oscuro"],
    ]) {
      const node = btn("", () => setBackground(key), "rd-swatch");
      node.dataset.bg = key;
      node.title = label;
      node.setAttribute("aria-label", label);
      backgrounds.append(node);
    }
    let savedBg = "grid";
    try {
      savedBg = localStorage.getItem("afklivedesk.previewBg") || "grid";
    } catch {
      /* sin almacenamiento */
    }
    setBackground(savedBg);
    setFormat("landscape");

    const oldBar = find(".obs-preview-bar", card);
    const tests = find(".obs-test-actions", card);
    tests.append(...oldBar.childNodes);
    oldBar.remove();
    find(".obs-card-head", card).hidden = true;
    card.prepend(el("div", "rd-canvas-bar", formatBar, backgrounds), el("div", "rd-canvas", preview));
    card.append(note, tests);

    const body = el("div", "rd-inspector-body");
    for (const section of sections) if (panel.contains(section)) body.append(section);
    const nav = tabs(
      "Inspector del overlay",
      [
        ["opciones", "Contenido", "list-checks"],
        ["colores", "Estilo", "palette"],
      ],
      (key) => $(`obs-panel-tab-${key}`).click(),
    );
    $("obs-panel-tabs").hidden = true;
    panel.append(nav.list, body);
    const apply = (tab) => {
      const group = STYLE.includes(tab) ? "colores" : "opciones";
      nav.mark(group);
      for (const section of sections) {
        const key = section.dataset.obsPanel;
        const visible = key === "urls" || key === "obs" || (group === "colores" ? STYLE.includes(key) : key === "opciones");
        section.hidden = !visible;
        section.classList.toggle("is-active", visible);
        section.removeAttribute("role");
        section.removeAttribute("aria-labelledby");
      }
      if (tab === "urls") urlsDrawer.open();
      else if (tab === "obs") linkDrawer.open();
      else urlsDrawer.close();
      body.scrollTop = 0;
    };
    on("obs-tab", ({ tab }) => apply(tab));
    apply(find("#obs-panel-tabs .is-active")?.dataset.obsPanelTab || "opciones");
    studio.before(header);
  }

  // ---------- 3A HUD ----------
  function hud() {
    const view = find('[data-panel="hud"]');
    const studio = find(".hud-studio", view);
    const controls = find(".hud-controls-card", studio);
    const place = find(".hud-place-card", studio);
    const filters = find(".hud-filters-card", studio);
    const advanced = find(".hud-advanced", studio);
    const presets = $("hud-position-preset");
    const visible = $("hud-visible");
    const save = $("hud-save");

    const toggle = btn(null, () => {
      visible.checked = !visible.checked;
      visible.dispatchEvent(new Event("change", { bubbles: true }));
    }, "btn btn-primary");
    const toggleLabel = el("span");
    toggle.append(toggleLabel);
    toggle.id = "hud-toggle";
    visible.closest("label").hidden = true;
    save.classList.remove("btn-primary");
    save.textContent = "Aplicar cambios";
    const more = menu("Más", "menu", [$("hud-refresh"), $("hud-restart"), $("hud-reset")]);
    const head = find(".card-head", controls);
    const style = btn("Diseño del HUD", () => {
      go("obs");
      find('#obs-preview-tabs [data-overlay="hud"]')?.click();
      $("obs-panel-tab-colores")?.click();
    }, "btn btn-small", "palette");
    style.id = "hud-open-design";
    head.append(el("div", "rd-actions", more, style, save, toggle));
    for (const [key, label] of [
      ["topleft", "Arriba izquierda"],
      ["topright", "Arriba derecha"],
      ["bottomleft", "Abajo izquierda"],
      ["bottomright", "Abajo derecha"],
    ])
      find(`[data-hud-preset="${key}"]`, presets).textContent = label;
    const header = el("div", "rd-hud-head", head, $("hud-status"));

    const screenBox = el("div", "rd-screen");
    const content = el("div", "rd-hud-content");
    const handle = el("span", "rd-hud-handle");
    handle.setAttribute("aria-hidden", "true");
    const win = el("div", "rd-hud-win", content, handle);
    win.tabIndex = 0;
    win.setAttribute("role", "group");
    win.setAttribute("aria-label", "Ventana del HUD. Usa las flechas para moverla y Mayús con flechas para cambiar su tamaño.");
    screenBox.append(win);
    const readout = el("span", "muted");
    const stage = el(
      "article",
      "card rd-hud-stage",
      el("div", "card-head", el("h2", "", "Vista previa en tu pantalla"), readout),
      screenBox,
      el("div", "rd-hud-tools", el("span", "muted", "Ajustar a esquina"), presets),
      el("p", "card-note", "Arrastra la ventana para moverla o tira de su esquina para cambiar el tamaño. Contenido de ejemplo."),
    );

    find(".hud-advanced-body", advanced).prepend(
      el("h3", "rd-subhead", "Coordenadas exactas (px)"),
      find(".hud-metrics", place),
    );
    find("h2", advanced).textContent = "Opciones avanzadas";
    find(".hud-advanced-hint", advanced).textContent = "Coordenadas y código";
    const behavior = el(
      "article",
      "card rd-hud-behavior",
      el("div", "card-head", el("h2", "", "Comportamiento")),
      find(".hud-switch-grid", controls),
      find(".hud-opacity-field", place),
    );
    studio.replaceChildren(header, el("div", "rd-hud-grid", stage, el("div", "rd-hud-side", filters, behavior)), advanced);

    const screenSize = () => ({
      w: window.screen?.availWidth || window.screen?.width || 1920,
      h: window.screen?.availHeight || window.screen?.height || 1080,
    });
    const num = (id, fallback) => {
      const raw = $(id).value;
      return raw !== "" && Number.isFinite(Number(raw)) ? Number(raw) : fallback;
    };
    const geometry = () => ({
      x: num("hud-x", 16),
      y: num("hud-y", 16),
      w: Math.max(200, num("hud-width", 420)),
      h: Math.max(120, num("hud-height", 600)),
    });
    const write = (g) => {
      $("hud-x").value = String(Math.round(g.x));
      $("hud-y").value = String(Math.round(g.y));
      $("hud-width").value = String(Math.round(g.w));
      $("hud-height").value = String(Math.round(g.h));
    };
    const free = () => {
      for (const node of presets.children) node.classList.remove("is-active");
      presets.dataset.free = "true";
    };
    const clamp = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));

    const SAMPLE = {
      platforms: ["rd-hud-tag", "TikTok · Twitch"],
      viewers: ["rd-hud-tag", "1.240 viendo"],
      likes: ["rd-hud-tag", "8.3k likes"],
      chat: ["", "Luna: ¡hola a todos!"],
      gifts: ["is-gift", "Marco envió 5× Rosa"],
      follows: ["", "Sofi empezó a seguirte"],
      subscriptions: ["", "Diego se suscribió"],
      shares: ["", "Ana compartió el directo"],
      special: ["", "Raid de 40 personas"],
    };
    const syncToggle = () => {
      setText(toggleLabel, visible.checked ? "Ocultar HUD" : "Activar HUD");
      toggle.disabled = visible.disabled || !isDesktop();
      toggle.setAttribute("aria-pressed", String(visible.checked));
      win.classList.toggle("is-off", !visible.checked);
    };
    const paint = () => {
      const s = screenSize();
      const g = geometry();
      screenBox.style.aspectRatio = `${s.w} / ${s.h}`;
      const w = Math.min(g.w, s.w);
      const h = Math.min(g.h, s.h);
      win.style.left = `${(clamp(g.x, 0, s.w - w) / s.w) * 100}%`;
      win.style.top = `${(clamp(g.y, 0, s.h - h) / s.h) * 100}%`;
      win.style.width = `${(w / s.w) * 100}%`;
      win.style.height = `${(h / s.h) * 100}%`;
      win.style.setProperty("--hud-alpha", `${Math.round(num("hud-opacity", 0.85) * 100)}%`);
      setText(readout, `${Math.round(g.w)}×${Math.round(g.h)} · x ${Math.round(g.x)}, y ${Math.round(g.y)}`);
      const lines = Object.entries(SAMPLE)
        .filter(([key]) => $(`hud-filter-${key}`)?.checked)
        .map(([, [cls, text]]) => el("span", cls, text));
      content.replaceChildren(...(lines.length ? lines : [el("span", "", "Sin contenido seleccionado")]));
      syncToggle();
    };

    win.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      win.focus({ preventScroll: true });
      const resize = event.target === handle;
      const rect = screenBox.getBoundingClientRect();
      const s = screenSize();
      const start = geometry();
      start.w = Math.min(start.w, s.w);
      start.h = Math.min(start.h, s.h);
      start.x = clamp(start.x, 0, s.w - start.w);
      start.y = clamp(start.y, 0, s.h - start.h);
      let moved = false;
      win.setPointerCapture(event.pointerId);
      const move = (e) => {
        const dx = ((e.clientX - event.clientX) / rect.width) * s.w;
        const dy = ((e.clientY - event.clientY) / rect.height) * s.h;
        if (!moved && Math.abs(dx) + Math.abs(dy) < 4) return;
        moved = true;
        free();
        write(
          resize
            ? { ...start, w: clamp(start.w + dx, 200, s.w - start.x), h: clamp(start.h + dy, 120, s.h - start.y) }
            : { ...start, x: clamp(start.x + dx, 0, s.w - start.w), y: clamp(start.y + dy, 0, s.h - start.h) },
        );
        paint();
      };
      const end = () => {
        win.removeEventListener("pointermove", move);
        win.removeEventListener("pointerup", end);
        win.removeEventListener("pointercancel", end);
        if (!moved || resize) return;
        const g = geometry();
        const near = 90;
        const v = g.y < near ? "top" : s.h - g.h - g.y < near ? "bottom" : "";
        const hz = g.x < near ? "left" : s.w - g.w - g.x < near ? "right" : "";
        if (v && hz) find(`[data-hud-preset="${v}${hz}"]`, presets)?.click();
      };
      win.addEventListener("pointermove", move);
      win.addEventListener("pointerup", end);
      win.addEventListener("pointercancel", end);
    });
    win.addEventListener("keydown", (event) => {
      const d = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[event.key];
      if (!d) return;
      event.preventDefault();
      const s = screenSize();
      const g = geometry();
      free();
      write(
        event.shiftKey
          ? { ...g, w: clamp(g.w + d[0], 200, s.w - g.x), h: clamp(g.h + d[1], 120, s.h - g.y) }
          : { ...g, x: clamp(g.x + d[0], 0, s.w - g.w), y: clamp(g.y + d[1], 0, s.h - g.h) },
      );
      paint();
    });
    if (!isDesktop()) {
      for (const input of all('[id^="hud-filter-"]')) input.checked = true;
    }
    studio.addEventListener("input", paint);
    studio.addEventListener("change", () => setTimeout(paint));
    watch(visible, syncToggle, { attributes: true, attributeFilter: ["disabled"] });
    on("hud", paint);
    paint();
  }

  // ---------- 4B RTMP ----------
  function golive() {
    const view = find('[data-panel="golive"]');
    const studio = find(".golive-studio", view);
    const cardOf = (id) => $(id).closest(".card");
    const guide = find(".golive-guide-card", studio);
    const account = cardOf("golive-desktop");
    const setup = cardOf("golive-title");
    const session = cardOf("golive-session");
    const relays = cardOf("golive-ports");
    const safety = cardOf("golive-safety-status");
    const notice = el("div", "rd-golive-notice", $("golive-bridge-note"), $("golive-error"));

    find("h2", guide).textContent = "Requisitos para transmitir";
    guide.append(find(".golive-sdk-row", session), $("golive-diagnostics"));
    const summary = el("dl", "rd-facts rd-summary");
    const warning = el("div", "rd-callout");
    const summaryCard = el(
      "article",
      "card",
      el("div", "card-head", el("h2", "", "Resumen del directo"), btn("Editar", () => choose(2), "link")),
      warning,
      summary,
    );
    const STEPS = [
      ["Cuenta", "Inicia sesión en TikTok", [account]],
      ["Requisitos", "Comprueba que todo está listo", [guide, safety]],
      ["Directo", "Configura tu transmisión", [setup]],
      ["Emitir", "Revisa y empieza", [el("div", "rd-golive-final", el("div", "stack", summaryCard, session), relays)]],
    ];
    let current = 0;
    let chosen = false;
    let info = { steps: [] };
    const stepper = el("ol", "rd-stepper");
    const panes = STEPS.map(([, , nodes], index) => {
      const pane = el("div", "rd-pane", ...nodes);
      pane.dataset.step = String(index);
      return pane;
    });
    const marks = STEPS.map(([label, hint], index) => {
      const mark = el("span", "rd-step-mark", String(index + 1));
      const node = btn(null, () => choose(index), "rd-step");
      node.append(mark, el("span", "", el("strong", "", label), el("small", "", hint)));
      stepper.append(el("li", "", node));
      return { node, mark };
    });
    const back = btn("Atrás", () => choose(current - 1), "btn");
    const next = btn("Continuar", () => choose(current + 1), "btn btn-primary");
    const foot = el("div", "rd-wizard-foot", back, next);
    studio.replaceChildren(notice, stepper, ...panes, foot);

    function choose(index) {
      chosen = true;
      show(index);
    }
    function show(index) {
      current = Math.max(0, Math.min(STEPS.length - 1, index));
      panes.forEach((pane, i) => (pane.hidden = i !== current));
      marks.forEach(({ node }, i) => {
        if (i === current) node.setAttribute("aria-current", "step");
        else node.removeAttribute("aria-current");
      });
      back.disabled = current === 0;
      next.hidden = current === STEPS.length - 1;
      next.textContent = `Continuar a ${STEPS[Math.min(current + 1, 3)][0]}`;
      paint();
    }
    function paint() {
      const ok = (i) => info.steps[i] === "ok";
      const title = $("golive-title").value.trim();
      const ready = [1, 2, 3].every(ok);
      const done = [ok(0), ready, Boolean(title), Boolean(info.streaming)];
      marks.forEach(({ node, mark }, i) => {
        node.classList.toggle("is-done", done[i]);
        setText(mark, done[i] ? "✓" : String(i + 1));
      });
      const region = $("golive-region");
      const rows = [
        ["Título", title || "Sin título"],
        ["Categoría", info.category || $("golive-category-search").value.trim() || "Sin categoría"],
        ["Juego", $("golive-game-search").value.trim() || "Ninguno"],
        ["Región", region.selectedOptions[0]?.textContent.trim() || "—"],
        ["Formato", info.dual ? "Horizontal + vertical" : "Horizontal"],
        ["Requisitos", ready ? "Todo listo" : `${[0, 1, 2, 3].filter(ok).length} de 4 listos`],
      ];
      summary.replaceChildren(...rows.flatMap(([k, v]) => [el("dt", "", k), el("dd", "", v)]));
      warning.hidden = (ok(0) && ready) || Boolean(info.streaming) || !info.desktop;
      const onlyCheck = ok(0) && ok(1) && ok(2) && info.steps[3] === "pend";
      const fix = onlyCheck
        ? btn("Verificar cuenta", () => {
            chosen = true;
            $("golive-check").click();
          })
        : btn(ok(0) ? "Ver requisitos" : "Ir a Cuenta", () => choose(ok(0) ? 1 : 0));
      fix.disabled = onlyCheck && Boolean(info.busy);
      warning.replaceChildren(
        el(
          "span",
          "",
          onlyCheck
            ? "La cuenta aún no se ha verificado en esta sesión."
            : ok(0)
              ? "Faltan requisitos por completar."
              : "Primero inicia sesión en TikTok.",
        ),
        fix,
      );
    }
    let wasLive = false;
    // La elegibilidad solo se consulta a petición; se recuerda la última sesión validada.
    const VALIDATED = "afklivedesk.golive.validated";
    const remembered = () => {
      try {
        const path = localStorage.getItem("afklivedesk.golive.cookiesPath") || "";
        if (info.steps[3] === "ok" && path) localStorage.setItem(VALIDATED, path);
        if (info.steps[3] === "error") localStorage.removeItem(VALIDATED);
        return Boolean(path) && localStorage.getItem(VALIDATED) === path;
      } catch {
        return false;
      }
    };
    on("golive", (detail) => {
      info = detail;
      const ok = (i) => info.steps[i] === "ok";
      const eligible = remembered() || ok(3);
      if (info.streaming && !wasLive) {
        chosen = true;
        current = 3;
      } else if (!chosen) current = !ok(0) ? 0 : ok(1) && ok(2) && eligible ? 3 : 1;
      wasLive = Boolean(info.streaming);
      show(current);
    });
    setup.addEventListener("input", paint);
    // Una acción del usuario dentro de un paso lo mantiene ahí.
    for (const pane of panes) pane.addEventListener("click", () => (chosen = true), true);
    show(0);
  }

  // ---------- 5A Multichat ----------
  function chat() {
    const view = find('[data-panel="chat"]');
    const tools = find(".chat-tools", view);
    const row = find(".chat-filter-row", view);
    const filter = menu("Filtros", "filter", [
      el("span", "rd-menu-label", "Plataforma"),
      $("platform-filter"),
      el("span", "rd-menu-label", "Tipo de evento"),
      $("type-filter"),
    ]);
    filter.classList.add("is-left", "rd-filter-menu");
    const voice = menu("Voz", "mic", [
      $("chat-tts-status"),
      $("chat-tts-mute"),
      find('[data-tts-control="skip"]', tools),
      find('[data-tts-control="clear"]', tools),
    ]);
    find("summary", voice).append($("chat-tts-pending"));
    const more = menu("Más", "menu", [
      el("span", "rd-menu-label", "Pruebas"),
      $("sim-open"),
      $("chat-continuous-toggle"),
      $("chat-continuous-rate").closest("label"),
      el("span", "rd-menu-label", "Vista"),
      $("chat-next"),
      $("chat-clear-tests"),
      $("chat-clear"),
    ]);
    find(".chat-tts-label", tools)?.remove();
    tools.prepend(filter);
    tools.append(voice, more);
    row.remove();
    const label = find("summary span", filter);
    const sync = () => {
      const active = ["platform-filter", "type-filter"].filter(
        (id) => all("button", $(id)).findIndex((b) => b.classList.contains("is-active")) > 0,
      ).length;
      setText(label, active ? `Filtros (${active})` : "Filtros");
    };
    watch($("platform-filter"), sync, { subtree: true, attributes: true, attributeFilter: ["class"] });
    watch($("type-filter"), sync, { subtree: true, attributes: true, attributeFilter: ["class"] });
  }

  // ---------- 6C Alertas ----------
  function alerts() {
    const view = find('[data-panel="alertas"]');
    const root = $("ruleset-panel-unificadas");
    const tts = find(".audio-tts-card", root);
    const rules = $("rule-list").closest(".card");
    const editor = $("rule-form").closest(".card");
    const feed = $("alert-feed").closest(".card");
    const history = $("rule-history").closest(".card");
    const voiceFold = $("tts-filters");
    const boardFold = $("soundboard-fold");
    voiceFold.open = true;
    boardFold.open = true;

    const queue = find(".card-actions", feed);
    const templates = $("rule-templates");
    $("rule-list").before($("rule-test-result"));
    const panes = {
      rules: el("div", "rd-pane", el("div", "rd-queue-bar", el("span", "muted", "Cola de alertas"), queue), rules),
      voice: el("div", "rd-pane", el("article", "card", el("div", "card-head", el("h2", "", "Voz y filtros anti-spam")), voiceFold)),
      board: el("div", "rd-pane", el("article", "card", el("div", "card-head", el("h2", "", "Soundboard")), boardFold, $("soundboard-form"))),
      history: el("div", "rd-pane rd-two", feed, history),
    };
    const nav = tabs(
      "Alertas y eventos",
      [
        ["rules", "Reglas", "workflow"],
        ["voice", "Voz", "mic"],
        ["board", "Soundboard", "audio-lines"],
        ["history", "Historial", "history"],
      ],
      (key) => {
        for (const [name, pane] of Object.entries(panes)) pane.hidden = name !== key;
      },
    );
    for (const pane of Object.values(panes)) pane.setAttribute("role", "tabpanel");
    nav.select("rules");

    const player = tts;
    player.classList.add("rd-player");
    find(".card-head", player).prepend(el("span", "rd-player-icon", icon("volume", 18)));
    find(".card-actions", player).before($("tts-speaking"));

    find(".label", templates)?.remove();
    const templateBox = el(
      "section",
      "rd-templates",
      el("h3", "rd-subhead", "Empieza con una plantilla"),
      el("p", "card-note", "La plantilla se guarda al instante. También puedes crear la regla desde cero abajo."),
      templates,
    );
    const form = $("rule-form");
    const actions = find(".rule-form-actions", form);
    const close = () => $("rule-cancel").click();
    actions.prepend(btn("Cancelar", close, "btn"));
    const body = el("div", "rd-drawer-body", templateBox);
    body.append(...form.childNodes);
    form.append(body, actions);
    const head = find(".card-head", editor);
    head.classList.add("rd-drawer-head");
    head.append(closeButton(close));

    root.replaceChildren(nav.list, el("div", "rd-alert-body", ...Object.values(panes)), player);
    const side = drawer(editor, view, "Editor de regla", close);
    on("rule-editor", ({ open, mode }) => {
      if (!open) return side.close();
      nav.select("rules");
      templateBox.hidden = mode !== "new";
      body.scrollTop = 0;
      side.open();
    });
  }

  // ---------- 8B Configuración ----------
  function themePalette() {
    const palette = {};
    for (const sheet of document.styleSheets) {
      let rules = [];
      try {
        rules = sheet.cssRules;
      } catch {
        continue;
      }
      for (const rule of rules) {
        const name = /^:root\[data-theme="([^"]+)"\]$/.exec(rule.selectorText || "")?.[1];
        if (name) palette[name] = (token) => rule.style.getPropertyValue(`--color-${token}`).trim();
      }
    }
    return palette;
  }

  function config() {
    const view = find('[data-panel="config"]');
    const layout = find(".config-layout", view);
    const nav = $("config-tabs");
    nav.setAttribute("aria-orientation", "vertical");
    nav.addEventListener("click", (event) => {
      if (event.target.closest("[data-config-tab]")) view.closest(".main")?.scrollTo(0, 0);
    });
    const decorate = (node, symbol) => node?.prepend(icon(symbol, 15));

    const search = el("input", "input rd-config-search");
    search.type = "search";
    search.placeholder = "Buscar un ajuste";
    search.setAttribute("aria-label", "Buscar un ajuste");
    const results = el("div", "rd-config-results");
    results.hidden = true;
    results.setAttribute("aria-live", "polite");
    layout.prepend(el("aside", "rd-config-nav", el("div", "cfg-search", icon("search", 15), search), results, nav));

    // Cuentas: cada fila resume lo guardado; el estado en vivo queda en la barra superior.
    const accounts = all(".config-account", view);
    const openers = new Map();
    const { panel, head } = drawerShell("Cuenta");
    const body = find(".rd-drawer-body", panel);
    const side = drawer(panel, view, "Ajustes de la cuenta");
    head.append(closeButton(side.close));
    const list = el("div", "rd-accounts");
    const rows = accounts.map((account) => {
      const form = find("form", account);
      const platform = form.id.replace("-form", "");
      const detail = el("small", "", "Sin configurar");
      const facts = el("span", "cfg-facts");
      const open = () => {
        for (const other of accounts) other.hidden = other !== account;
        find("h2", head).textContent = NAMES[platform];
        side.open();
        body.scrollTop = 0;
        find("input", account)?.focus({ preventScroll: true });
      };
      openers.set(account, open);
      openSettings[platform] = () => {
        go("config");
        $("config-tab-cuentas").click();
        open();
      };
      const logo = find(`.platform-card[data-platform="${platform}"] .platform-logo`)?.cloneNode(true);
      const row = btn(null, open, "rd-account");
      row.setAttribute("aria-haspopup", "dialog");
      row.append(logo, el("span", "rd-account-text", el("strong", "", NAMES[platform]), detail), facts, icon("chevron-right"));
      list.append(row);
      find(".cfg-form > .cfg-actions", account).append(
        btn("Ir a conexiones", () => {
          side.close();
          openConnections(platform);
        }, "btn", "plug"),
      );
      body.append(account);
      return { platform, detail, facts };
    });
    find(".config-accounts", view).replaceWith(list);
    on("accounts", (saved) => {
      for (const { platform, detail, facts } of rows) {
        const info = saved[platform];
        if (!info) continue;
        setText(detail, info.value || "Sin configurar");
        const tags = [];
        if (!info.enabled) tags.push("Integración apagada");
        else {
          if (info.authorized) tags.push("Autorizada");
          if (info.autoConnect) tags.push("Conecta al iniciar");
        }
        facts.replaceChildren(...tags.map((tag) => el("span", "rd-badge is-quiet", tag)));
      }
    });

    // Tema: una muestra por opción con los colores reales de cada tema.
    const palette = themePalette();
    for (const choice of all("[data-theme-choice]", view)) {
      const [family, variant] = choice.textContent.trim().split(" · ");
      const color = palette[choice.dataset.themeChoice];
      const sample = el("span", "cfg-sample", el("i"), el("i"), el("i"));
      sample.setAttribute("aria-hidden", "true");
      if (color)
        for (const token of ["bg", "bg-elevated", "surface", "text", "accent", "border"])
          sample.style.setProperty(`--s-${token}`, color(token));
      choice.replaceChildren(sample, el("span", "cfg-theme-name", el("strong", "", family), el("small", "", variant || "")));
    }

    // Autoguardado solo en preferencias del chat.
    const chatForm = $("chat-settings-form");
    find('[type="submit"]', chatForm).hidden = true;
    chatForm.addEventListener("change", () => chatForm.requestSubmit());
    // El aviso de guardado acompaña a la nota del grupo Chat.
    const chatNote = find(".cfg-note", chatForm);
    watch(chatForm, () => {
      const note = find(":scope > .save-state", chatForm);
      if (note) chatNote.after(note);
    }, { childList: true });

    for (const [id, symbol] of Object.entries({
      "account-identity-copy": "copy",
      "appearance-reset": "refresh-cw",
      "chat-settings-clear": "eraser",
      "download-settings": "cloud-download",
      "audio-device-refresh": "refresh-cw",
      "audio-device-test": "play",
      "audio-tab-test": "play",
      "storage-open-media": "folder-open",
      "backup-export": "archive-restore",
      "backup-import": "upload",
    }))
      decorate($(id), symbol);
    decorate(find('#config-panel-audio [data-goto="media"]'), "library-big");

    const fold = (text) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const labelOf = (node) =>
      (find(".cfg-title", node) || node).textContent.replace(/\s+/g, " ").trim();
    const index = () => {
      const entries = [];
      for (const tab of nav.children) {
        const key = tab.dataset.configTab;
        const scope = [$(`config-panel-${key}`), ...(key === "cuentas" ? accounts : [])];
        for (const root of scope) {
          const account = root.matches(".config-account") ? root : null;
          for (const node of all(".cfg-group > h3, .cfg-row, .cfg-field, .cfg-actions > .btn, .cfg-head .btn, #audio-links .url-row", root)) {
            if (node.hidden || node.matches(".cfg-actions") || node.closest("[hidden]:not(.config-account, .rd-drawer)")) continue;
            if (node.matches(".cfg-row") && find(".cfg-actions", node)) continue;
            const group = node.closest(".cfg-group");
            const groupName = group && !node.matches("h3") && !find(".cfg-sr", group) ? find("h3", group).textContent.trim() : "";
            const name = [tab.textContent.trim(), account ? find("h3", account).textContent.trim() : groupName]
              .filter(Boolean)
              .join(" · ");
            const text = node.matches(".cfg-sr") ? "Plataformas" : node.matches(".url-row") ? find(".label", node).textContent : labelOf(node);
            const extra = [find("small", node)?.textContent || "", find(".btn", node)?.textContent || ""];
            if (node.matches("h3")) extra.push(group.dataset.keywords || "");
            entries.push({ tab, name, node, text, account, haystack: fold(`${name} ${text} ${extra.join(" ")}`) });
          }
        }
      }
      return entries;
    };
    const reveal = (entry) => {
      search.value = "";
      render();
      entry.tab.click();
      if (entry.account) openers.get(entry.account)();
      const target = entry.node.matches(".cfg-sr") ? list : entry.node;
      target.scrollIntoView({ block: "center" });
      target.classList.add("rd-found");
      setTimeout(() => target.classList.remove("rd-found"), 1800);
      (entry.node.matches("button") ? entry.node : find("input:not([type=file]), select, button, a", target))?.focus({
        preventScroll: true,
      });
    };
    let found = [];
    function render() {
      const query = fold(search.value.trim());
      results.hidden = !query;
      if (!query) return;
      const words = query.split(/\s+/);
      found = index()
        .filter((entry) => words.every((word) => entry.haystack.includes(word)))
        .sort((a, b) => Number(fold(b.text).includes(query)) - Number(fold(a.text).includes(query)))
        .slice(0, 12);
      results.replaceChildren(
        ...(found.length
          ? found.map((entry) => {
              const node = btn(null, () => reveal(entry), "rd-result");
              node.append(el("span", "", entry.text), el("small", "", entry.name));
              return node;
            })
          : [el("p", "muted", "Sin resultados.")]),
      );
    }
    search.addEventListener("input", render);
    search.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && search.value.trim() && found[0]) {
        // Evita que la misma pulsación active el botón que recibe el foco.
        event.preventDefault();
        reveal(found[0]);
      }
      if (event.key === "Escape") {
        search.value = "";
        render();
      }
    });
  }

  document.documentElement.classList.add("rd");
  for (const build of [home, obs, hud, golive, chat, alerts, config]) {
    try {
      build();
    } catch (error) {
      console.error(`No se pudo montar la vista ${build.name}`, error);
    }
  }
  let queued = false;
  const refresh = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => {
      queued = false;
      for (const fn of statusListeners) fn();
    });
  };
  for (const platform of Object.keys(NAMES)) {
    watch($(`home-${platform}-state`), refresh, { attributes: true, childList: true, characterData: true, subtree: true });
    watch($(platform === "obs" ? "home-obs-scene" : `home-${platform}-channel`), refresh);
  }
  on("ready", refresh);
})();
