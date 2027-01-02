/* Configuración → Moderación. Talks to /api/moderation; multichat.js lends its helpers. */
(() => {
  const root = document.getElementById("moderation-root");
  const host = window.afkModerationHost;
  if (!root || !host) return;
  const { api, toast } = host;

  const CATEGORIES = {
    profanity: "Groserías",
    insults: "Insultos",
    sexual: "Contenido sexual",
    hate: "Discurso de odio",
    discrimination: "Discriminación",
    threats: "Amenazas y violencia",
    harassment: "Acoso",
    bullying: "Humillación",
    doxxing: "Datos personales",
    dangerous: "Drogas, delitos y estafas",
    minors: "Protección de menores",
    spam: "Spam y provocación",
    emoji: "Emojis ofensivos",
    usernames: "Nombres de usuario",
    regional: "Expresiones regionales",
    custom: "Lista personalizada",
  };
  const LEVELS = { 1: "1 · Leve", 2: "2 · Insulto", 3: "3 · Acoso", 4: "4 · Grave", 5: "5 · Crítico" };
  const ACTIONS = { allow: "Permitir", censor: "Censurar", block: "Bloquear" };
  const TYPES = { comment: "Comentario", username: "Nombre", gift: "Regalo", event: "Evento", tts: "Voz" };
  const VOICE = { allowed: "Voz permitida", blocked: "Sin voz", neutral: "Voz con nombre neutro", removed: "Retirado de la cola" };
  const REGIONS = { mx: "México", ar: "Argentina", co: "Colombia", es: "España", cl: "Chile", pe: "Perú" };

  let state;
  let filter = { q: "", category: "" };
  let editing;
  let saving = Promise.resolve();

  const h = (tag, props = {}, ...kids) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props)) {
      if (v === undefined || v === false) continue;
      if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
      else if (k === "class") node.className = v;
      else if (k in node && k !== "list") node[k] = v;
      else node.setAttribute(k, v === true ? "" : v);
    }
    node.append(...kids.filter((k) => k !== null && k !== undefined && k !== false));
    return node;
  };
  const btn = (label, onclick, cls = "") => h("button", { type: "button", class: `btn btn-small ${cls}`, onclick }, label);
  const text = (title, note) => h("span", { class: "cfg-text" }, h("span", { class: "cfg-title" }, title), note ? h("small", {}, note) : null);
  const row = (title, note, control, tag = "label") => h(tag, { class: "cfg-row" }, text(title, note), control);
  const group = (title, note, ...kids) =>
    h("section", { class: "cfg-group" }, h("h3", {}, title), note ? h("p", { class: "cfg-note" }, note) : null, ...kids);
  const list = (...kids) => h("div", { class: "cfg-list" }, ...kids);
  const toggle = (checked, onchange, label, disabled = false) =>
    h("span", { class: "switch-field" }, h("input", { type: "checkbox", checked, disabled, "aria-label": label, onchange: (e) => onchange(e.target.checked) }), h("span", { "aria-hidden": "true" }));
  const select = (options, value, onchange, label) =>
    h("select", { "aria-label": label, onchange: (e) => onchange(e.target.value) }, ...Object.entries(options).map(([v, l]) => h("option", { value: v, selected: String(value) === v }, l)));
  const num = (value, min, max, onchange, label) =>
    h("input", { type: "number", value, min, max, "aria-label": label, onchange: (e) => onchange(Math.min(max, Math.max(min, Math.round(Number(e.target.value) || min)))) });

  const save = (change, message) => {
    saving = saving.then(async () => {
      const next = structuredClone(state.settings);
      change(next);
      try {
        state = await api("/api/moderation", { method: "PUT", body: next });
        if (message) toast(message, "ok");
      } catch (error) {
        toast(error.message, "error");
      }
      render();
    });
    return saving;
  };
  const set = (path, value) =>
    save((s) => {
      const keys = path.split(".");
      const last = keys.pop();
      keys.reduce((o, k) => o[k], s)[last] = value;
    });
  const flip = (items, item, on) => (on ? [...new Set([...items, item])] : items.filter((i) => i !== item));
  const graphemes = (value) =>
    [...new Intl.Segmenter("es", { granularity: "grapheme" }).segment(value)].map((g) => g.segment).filter((g) => g.trim() && g !== ",");

  function general(s) {
    const custom = s.mode === "custom";
    return group("General", "Los cambios se aplican al momento, también a lo que espera en la cola de voz.", list(
      row("Moderación activa", "Amenazas, odio, datos personales y protección de menores siguen activos aunque la apagues.", toggle(s.enabled, (v) => set("enabled", v), "Moderación activa")),
      row("Sensibilidad", "Equilibrado censura insultos y bloquea lo grave. Estricto bloquea desde los insultos.", select({ strict: "Estricto", balanced: "Equilibrado", custom: "Personalizado" }, s.mode, (v) => set("mode", v), "Sensibilidad")),
      ...(custom
        ? [
            row("Nivel 1 · Leve", "", select(ACTIONS, s.customActions.mild, (v) => set("customActions.mild", v), "Nivel 1")),
            row("Nivel 2 · Insulto", "", select(ACTIONS, s.customActions.insult, (v) => set("customActions.insult", v), "Nivel 2")),
            row("Nivel 3 · Acoso", "", select({ censor: "Censurar", block: "Bloquear" }, s.customActions.harassment, (v) => set("customActions.harassment", v), "Nivel 3")),
          ]
        : []),
      row("Nombre de reemplazo", "Se muestra en lugar de un nombre ofensivo.", h("input", { type: "text", value: s.neutralName, maxLength: 40, "aria-label": "Nombre de reemplazo", onchange: (e) => set("neutralName", e.target.value) })),
      row("Voz con un nombre ofensivo", "", select({ neutral: "Usar el nombre de reemplazo", skip: "No leer el mensaje" }, s.tts.badName, (v) => set("tts.badName", v), "Voz con un nombre ofensivo")),
      row("No leer lenguaje leve", "Lo leve puede verse en el chat, pero no se dice en voz alta.", toggle(s.tts.blockMild, (v) => set("tts.blockMild", v), "No leer lenguaje leve")),
    ));
  }

  function tester() {
    const input = h("input", { type: "text", maxLength: 500, placeholder: "Escribe un comentario o un nombre", "aria-label": "Texto de prueba" });
    const type = select({ comment: "Comentario", username: "Nombre", tts: "Voz" }, "comment", () => {}, "Tipo de prueba");
    const out = h("p", { class: "cfg-note mod-result", role: "status" });
    const form = h("form", {
      class: "mod-bar",
      onsubmit: async (e) => {
        e.preventDefault();
        if (!input.value.trim()) return;
        try {
          const v = await api("/api/moderation/check", { method: "POST", body: { text: input.value, contentType: type.value } });
          const shown = v.display ? `Se ve: «${v.display}».` : "No se muestra.";
          const said = v.tts ? `Se lee: «${v.tts}».` : "No se lee.";
          out.textContent = `${v.reason || "Permitido."} ${shown} ${said}`;
        } catch (error) {
          out.textContent = error.message;
        }
      },
    }, input, type, h("button", { type: "submit", class: "btn btn-small" }, "Probar"));
    return group("Probar", "", form, out);
  }

  function categories(s) {
    return group("Categorías", "", h("div", { class: "cfg-list mod-grid" }, ...Object.entries(CATEGORIES).map(([id, label]) => {
      const locked = state.locked.includes(id);
      return row(label, locked ? "Siempre activa" : "", toggle(locked || !s.disabledCategories.includes(id), (v) => save((n) => (n.disabledCategories = flip(n.disabledCategories, id, !v))), label, locked));
    })), h("div", { class: "mod-chips", role: "group", "aria-label": "Regiones" }, h("span", { class: "cfg-note" }, "Regiones:"), ...Object.entries(REGIONS).map(([id, label]) =>
      h("label", { class: "mod-chip" }, h("input", { type: "checkbox", checked: s.regions.includes(id), onchange: (e) => save((n) => (n.regions = flip(n.regions, id, e.target.checked))) }), label))));
  }

  function dictionary(s) {
    const pattern = h("input", { type: "text", maxLength: 120, required: true, value: editing?.pattern ?? "", placeholder: "Palabra, frase o emoji", "aria-label": "Expresión" });
    const category = select(CATEGORIES, editing?.category ?? "custom", () => {}, "Categoría de la expresión");
    const level = select(LEVELS, editing?.severity ?? 3, () => {}, "Nivel");
    const embedded = h("input", { type: "checkbox", checked: editing?.embedded === true });
    const form = h("form", {
      class: "mod-bar",
      onsubmit: (e) => {
        e.preventDefault();
        const value = pattern.value.trim();
        if (!value) return;
        const entry = { id: editing && !editing.builtin ? editing.id : `custom:${Date.now().toString(36)}`, category: category.value, pattern: value, severity: Number(level.value), ...(embedded.checked ? { embedded: true } : {}) };
        const old = editing;
        editing = undefined;
        save((n) => {
          n.customEntries = [...n.customEntries.filter((x) => x.id !== entry.id), entry];
          if (old?.builtin) n.removedEntries = flip(n.removedEntries, old.id, true);
        }, "Diccionario actualizado.");
      },
    }, pattern, category, level, h("label", { class: "mod-chip" }, embedded, "Dentro de otras palabras"), h("button", { type: "submit", class: "btn btn-small btn-primary" }, editing ? "Guardar" : "Agregar"), editing ? btn("Cancelar", () => { editing = undefined; render(); }) : null);

    const results = h("div", { class: "cfg-list mod-scroll" });
    const draw = () => {
      const q = filter.q.toLowerCase();
      const found = state.entries.filter((e) => (!filter.category || e.category === filter.category) && e.pattern.toLowerCase().includes(q));
      found.sort((a, b) => b.matches - a.matches);
      results.replaceChildren(...found.slice(0, 80).map((e) => h("div", { class: `cfg-row${e.active ? "" : " mod-off"}` },
        text(e.pattern, `${CATEGORIES[e.category]} · Nivel ${e.severity} · ${e.matches} ${e.matches === 1 ? "coincidencia" : "coincidencias"}${e.builtin ? "" : " · Propia"}`),
        h("div", { class: "cfg-actions" },
          e.locked ? h("small", {}, "Protegida") : btn("Editar", () => { editing = e; render(); root.querySelector('[aria-label="Expresión"]').focus(); }),
          e.locked ? null : e.builtin
            ? btn(e.active ? "Desactivar" : "Activar", () => save((n) => (n.removedEntries = flip(n.removedEntries, e.id, e.active))))
            : btn("Quitar", () => save((n) => (n.customEntries = n.customEntries.filter((x) => x.id !== e.id))))))));
      if (found.length > 80) results.append(h("p", { class: "cfg-note mod-pad" }, `Se muestran 80 de ${found.length}. Busca para acotar.`));
      if (!found.length) results.append(h("p", { class: "cfg-note mod-pad" }, "Sin resultados."));
    };
    draw();

    const file = h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: async () => {
      try {
        state = await api("/api/moderation/import", { method: "POST", body: JSON.parse(await file.files[0].text()) });
        toast("Diccionario importado.", "ok");
        render();
      } catch (error) {
        toast(error instanceof SyntaxError ? "El archivo no es JSON válido." : error.message, "error");
      }
    } });
    const download = async () => {
      const data = await api("/api/moderation/export");
      const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })), download: "diccionario-moderacion.json" });
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    const word = h("input", { type: "text", maxLength: 120, placeholder: "Palabra o frase permitida", "aria-label": "Excepción" });
    return group("Diccionario", `Versión ${state.dictionaryVersion}. Termina una palabra con * para cubrir sus variantes.`,
      form,
      h("div", { class: "mod-bar" },
        h("input", { type: "search", value: filter.q, placeholder: "Buscar en el diccionario", "aria-label": "Buscar en el diccionario", oninput: (e) => { filter.q = e.target.value; draw(); } }),
        select({ "": "Todas las categorías", ...CATEGORIES }, filter.category, (v) => { filter.category = v; draw(); }, "Filtrar por categoría"),
        btn("Importar", () => file.click()), btn("Exportar", download), file),
      results,
      h("h4", { class: "mod-sub" }, "Excepciones"),
      h("form", { class: "mod-bar", onsubmit: (e) => { e.preventDefault(); const w = word.value.trim(); if (w) save((n) => (n.allowedWords = flip(n.allowedWords, w, true))); } }, word, h("button", { type: "submit", class: "btn btn-small" }, "Permitir")),
      h("div", { class: "mod-chips" }, ...s.allowedWords.map((w) => h("button", { type: "button", class: "mod-chip", "aria-label": `Quitar excepción ${w}`, onclick: () => save((n) => (n.allowedWords = flip(n.allowedWords, w, false))) }, `${w} ×`))));
  }

  function spam(s) {
    const field = (key, title, min, max) => row(title, "", num(s.limits[key], min, max, (v) => set(`limits.${key}`, v), title));
    return group("Spam", "", list(
      field("maxRepeat", "Caracteres iguales seguidos", 4, 200),
      field("maxDuplicates", "Mensajes idénticos por persona", 2, 50),
      field("maxMessages", "Mensajes por persona", 5, 500),
      field("windowSeconds", "Ventana de análisis (segundos)", 5, 600)));
  }

  function emoji(e) {
    const sw = (key, title, note) => row(title, note, toggle(e[key], (v) => set(`emoji.${key}`, v), title));
    const lim = (key, title, min, max) => row(title, "", num(e.limits[key], min, max, (v) => set(`emoji.limits.${key}`, v), title));
    const emojis = (key, title, note) => row(title, note, h("input", { type: "text", value: e[key].join(" "), "aria-label": title, onchange: (ev) => set(`emoji.${key}`, graphemes(ev.target.value)) }));
    const names = h("textarea", { rows: 3, "aria-label": "Lecturas personalizadas", placeholder: "🔥 = candela", value: Object.entries(e.names).map(([k, v]) => `${k} = ${v}`).join("\n"), onchange: (ev) => {
      const map = {};
      for (const line of ev.target.value.split("\n")) {
        const [k, v] = line.split("=").map((p) => p.trim());
        if (k && v) map[k] = v.slice(0, 60);
      }
      set("emoji.names", map);
    } });
    return group("Emojis", "Los emojis repetidos se leen una sola vez.", list(
      sw("read", "Leer emojis en voz alta"),
      sw("onlyAllowed", "Leer solo los emojis permitidos"),
      sw("readAmbiguous", "Leer emojis ambiguos", "Por ejemplo 🍆 o 🍑."),
      sw("sexual", "Detectar combinaciones sexuales"),
      sw("offensive", "Detectar gestos ofensivos y amenazas"),
      sw("contextual", "Tener en cuenta el texto que los rodea"),
      sw("antiSpam", "Frenar el spam de emojis"),
      row("Secuencias largas", "", select({ reduce: "Leer solo algunos", skip: "Leer solo el texto", block: "No leer el mensaje" }, e.longSequence, (v) => set("emoji.longSequence", v), "Secuencias largas")),
      emojis("allowed", "Emojis permitidos"),
      emojis("blocked", "Emojis bloqueados", "No se muestran ni se leen."),
      emojis("muted", "Emojis silenciados", "Se muestran, pero no se leen."),
      h("label", { class: "cfg-row is-stack" }, text("Lecturas personalizadas", "Una por línea: emoji = lectura."), names)),
      h("details", { class: "mod-more" }, h("summary", {}, "Límites de emojis"), list(
        lim("maxPerComment", "Máximo por comentario", 1, 500),
        lim("maxReadings", "Máximo leídos por mensaje", 0, 20),
        lim("maxConsecutive", "Repeticiones seguidas", 1, 100),
        lim("maxDistinct", "Emojis distintos", 1, 100),
        lim("maxSequence", "Largo de una secuencia", 1, 100),
        lim("concentration", "Concentración de emojis (%)", 10, 100),
        lim("windowSeconds", "Ventana de análisis (segundos)", 5, 600),
        lim("maxSpokenChars", "Caracteres leídos de emojis", 10, 500),
        lim("maxPerUser", "Emojis leídos por persona", 1, 1000))));
  }

  function log() {
    const undo = async (id) => {
      try {
        await api("/api/moderation/undo", { method: "POST", body: { id } });
        toast("Bloqueo deshecho.", "ok");
      } catch (error) {
        toast(error.message, "error");
      }
      load();
    };
    const rows = state.log.map((l) => h("div", { class: "cfg-row mod-log", "data-level": l.severity },
      text(`${l.result}${l.content ? `: «${l.content}»` : ""}`, `${new Date(l.timestamp).toLocaleTimeString("es-MX")} · ${TYPES[l.contentType]} · ${VOICE[l.tts]}. ${l.reason}`),
      l.canUndo ? btn("Deshacer", () => undo(l.id)) : l.undone ? h("small", {}, "Deshecho") : null));
    return group("Registro", "Solo se guarda mientras la app está abierta. El contenido grave nunca se guarda.",
      h("div", { class: "mod-bar" }, btn("Actualizar", load), btn("Vaciar registro", async () => { await api("/api/moderation/log", { method: "DELETE" }); load(); })),
      h("div", { class: "cfg-list mod-scroll" }, ...(rows.length ? rows : [h("p", { class: "cfg-note mod-pad" }, "Todavía no hay nada moderado.")])));
  }

  function render() {
    const open = root.querySelector("details")?.open;
    const s = state.settings;
    root.replaceChildren(general(s), tester(), categories(s), dictionary(s), emoji(s.emoji), spam(s), log());
    if (open) root.querySelector("details").open = true;
  }

  async function load() {
    try {
      state = await api("/api/moderation");
      render();
    } catch (error) {
      root.replaceChildren(h("p", { class: "cfg-note" }, `No se pudo cargar la moderación: ${error.message}`));
    }
  }

  let lastAlert;
  let seen = false;
  window.afkModeration = {
    load,
    status(moderation) {
      const alert = moderation?.lastAlert;
      const id = alert ? `${alert.id}:${alert.timestamp}` : undefined;
      if (alert && id !== lastAlert && (seen || Date.now() - alert.timestamp < 10000))
        host.alert(`Se bloqueó contenido grave: ${CATEGORIES[alert.category] || "contenido no permitido"}.`);
      lastAlert = id;
      seen = true;
    },
  };
  load();
})();
