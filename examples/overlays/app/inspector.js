/** Inspector de OBS Studio: pestañas Contenido y Estilo y barra de presets. */
(() => {
  "use strict";

  const ICONS = {
    check: "M20 6 9 17l-5-5",
    down: "m6 9 6 6 6-6",
    right: "m9 18 6-6-6-6",
    plus: "M5 12h14M12 5v14",
    minus: "M5 12h14",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    undo: "M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5",
    mark: "m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z",
    save: "M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7M7 3v4a1 1 0 0 0 1 1h7",
    edit: "M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5z",
    copy: "M10 8h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2zM4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2",
    layers: "m12 2 10 5-10 5L2 7zM2 12l10 5 10-5M2 17l10 5 10-5",
    export: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12",
    import: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3",
    trash: "M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2",
    back: "m15 18-6-6 6-6",
  };

  const PLATFORMS = [
    ["tiktok", "TikTok"],
    ["twitch", "Twitch"],
    ["kick", "Kick"],
    ["youtube", "YouTube"],
  ];
  const ALL_PLATFORMS = PLATFORMS.map(([key]) => key).join(",");

  // `url: true` marks options that identify one source and stay in its URL.
  const sw = (key, label, def) => ({ key, label, kind: "switch", def });
  const num = (key, label, def, min, max, unit = "", step = 1) => ({
    key, label, kind: "number", def, min, max, unit, step,
  });
  const txt = (key, label, placeholder, def = "", max = 60) => ({ key, label, kind: "text", def, max, placeholder });
  const pick = (key, label, def, options) => ({ key, label, kind: "select", def, options });
  const SOURCE = { ...sw("multichat", "Usar el chat unificado", true), url: true, always: true };

  const CONTENT = {
    chat: [
      { title: "Mensajes", fields: [
        num("max", "Máximo en pantalla", 12, 1, 50),
        { ...num("fade", "Ocultar después de", 30, 0, 3600, "s", 5), quick: [[0, "Nunca"], [15, "15 s"], [30, "30 s"], [60, "60 s"]] },
      ] },
      { title: "Eventos en el chat", chips: true, fields: [
        sw("gifts", "Regalos", false), sw("follows", "Seguidores", false), sw("subs", "Suscripciones", false),
        sw("shares", "Compartidos", false), sw("joins", "Entradas", false),
      ] },
      { title: "Plataformas", fields: [{ key: "platforms", label: "Plataformas", kind: "platforms", def: ALL_PLATFORMS }] },
      { title: "Qué se ve en cada mensaje", grid: true, fields: [
        sw("avatar", "Avatar", true), sw("badges", "Insignias", true),
        sw("platformIcon", "Icono de plataforma", true), sw("time", "Hora", false),
      ] },
      { title: "Filtros", fold: true, fields: [sw("hideCommands", "Ocultar comandos con !", false), SOURCE] },
    ],
    alerts: [
      { title: "Alertas activas", chips: true, fields: [
        sw("gifts", "Regalos", true), sw("follows", "Seguidores", true), sw("subs", "Suscripciones", true),
        sw("shares", "Compartidos", true), sw("specials", "Bits y raids", true),
      ] },
      { title: "Regalos y duración", fields: [
        num("min", "Regalos desde", 1, 0, 1000000, "monedas"),
        { ...num("duration", "Duración", 5, 1, 60, "s"), quick: [[3, "3 s"], [5, "5 s"], [8, "8 s"], [12, "12 s"]] },
      ] },
      { title: "Qué se ve en cada alerta", grid: true, fields: [
        sw("giftImage", "Imagen del regalo", true), sw("kicker", "Tipo de alerta", true),
        sw("detail", "Detalle", true), sw("thanks", "Agradecimiento", true),
      ] },
      { title: "Texto de cada alerta", note: "Usa {usuario} para el nombre y {regalo} para el regalo.", fields: [
        txt("textGift", "Regalo", "{usuario} envió {regalo}", "", 80),
        txt("textFollow", "Seguidor", "{usuario} te siguió", "", 80),
        txt("textSub", "Suscripción", "{usuario} se suscribió", "", 80),
        txt("textShare", "Compartido", "{usuario} compartió la transmisión", "", 80),
      ] },
      { title: "Avanzado", fold: true, fields: [SOURCE] },
    ],
    goal: [
      { title: "Meta", fields: [
        { ...pick("metric", "Qué se cuenta", "likes", [["likes", "Likes"], ["diamonds", "Monedas"], ["follows", "Seguidores"], ["shares", "Compartidos"], ["viewers", "Espectadores"]]), always: true },
        { ...num("target", "Objetivo", 10000, 1, 1000000000, "", 100), always: true },
        { ...txt("label", "Etiqueta", "Según lo que se cuenta"), always: true },
      ] },
      { title: "Progreso", fields: [
        pick("readout", "Mostrar", "both", [["both", "Ambos"], ["count", "Cifras"], ["percent", "Porcentaje"]]),
        pick("countMode", "Cifras", "both", [["both", "40 / 100"], ["current", "40"], ["left", "Faltan 60"]]),
        pick("barSize", "Grosor de la barra", 16, [[8, "Fina"], [16, "Normal"], [26, "Gruesa"]]),
        sw("icon", "Icono", true),
      ] },
      { title: "Al completarse", fields: [
        txt("doneText", "Texto al completarse", "¡Meta cumplida!"),
        sw("hideDone", "Ocultar la barra", false),
      ] },
      { title: "Avanzado", fold: true, fields: [SOURCE] },
    ],
    leaderboard: [
      { title: "Ranking", fields: [
        pick("metric", "Qué se ordena", "gifts", [["gifts", "Regalos"], ["likes", "Likes"], ["both", "Ambos"], ["points", "Puntos"]]),
        num("limit", "Posiciones", 5, 1, 10),
        txt("title", "Título", "Según lo que se ordena"),
        sw("header", "Mostrar encabezado", true),
      ] },
      { title: "Qué se ve en cada fila", grid: true, fields: [
        sw("avatar", "Avatar", true), sw("medals", "Medallas", false), sw("score", "Puntuación", true),
        sw("unit", "Unidad", true), sw("share", "Porcentaje", true), sw("meter", "Barra", true),
      ] },
      { title: "Quién aparece", fold: true, fields: [
        num("minScore", "Puntuación mínima", 0, 0, 1000000000, "", 10),
        txt("emptyText", "Texto sin participantes", "Según lo que se ordena"),
        sw("hideEmpty", "Ocultar si está vacío", false),
      ] },
      { title: "Avanzado", fold: true, fields: [{ ...txt("id", "ID del panel", "default", "default", 40), url: true }, SOURCE] },
    ],
    timer: [
      { title: "Cuenta atrás", note: "Cambiar el tiempo inicial reinicia el temporizador.", action: "restart", fields: [
        { ...num("start", "Tiempo inicial", 60, 1, 100000, "min", 5), quick: [[30, "30 min"], [60, "1 h"], [120, "2 h"]] },
        { ...num("max", "Tope de tiempo", 0, 0, 100000, "min", 30), quick: [[0, "Sin tope"], [240, "4 h"], [480, "8 h"]] },
      ] },
      { title: "Tiempo que suma cada evento", fields: [
        num("perCoin", "Por moneda", 10, 0, 86400, "s", 5),
        num("perFollow", "Por seguidor", 30, 0, 86400, "s", 10),
        num("perSub", "Por suscripción", 300, 0, 86400, "s", 30),
        num("perShare", "Por compartido", 0, 0, 86400, "s", 10),
      ] },
      { title: "Reloj", fields: [
        txt("label", "Etiqueta", "Subathon"),
        pick("format", "Formato", "full", [["full", "01:05:09"], ["auto", "Sin horas en 0"], ["minutes", "65:09"]]),
        sw("showLabel", "Mostrar etiqueta", true),
        sw("toasts", "Avisos de tiempo sumado", true),
        sw("toastName", "Nombre en los avisos", true),
      ] },
      { title: "Final", fold: true, fields: [
        { ...num("warn", "Avisar cuando queden", 0, 0, 1440, "min"), quick: [[0, "Nunca"], [1, "1 min"], [5, "5 min"], [10, "10 min"]] },
        txt("doneText", "Texto al terminar", "¡Se acabó el tiempo!"),
      ] },
      { title: "Avanzado", fold: true, fields: [{ ...txt("id", "ID del temporizador", "default", "default", 40), url: true }, SOURCE] },
    ],
    hud: [
      { title: "Secciones", chips: true, note: "Los filtros de eventos, la posición y el tamaño se ajustan en la sección HUD.", fields: [
        sw("viewers", "Espectadores", true), sw("session", "Resumen de sesión", true), sw("strip", "Eventos recientes", true),
      ] },
      { title: "Qué se ve en cada mensaje", grid: true, fields: [
        sw("avatar", "Avatar", true), sw("platform", "Plataforma", true), sw("badge", "Tipo de evento", true), sw("time", "Hora", true),
      ] },
      { title: "Encabezado", fields: [txt("title", "Título", "AFK Live Desk HUD", "", 40)] },
    ],
    scene: [
      { title: "Overlays en la escena", chips: true, note: "Una sola fuente de OBS reúne estos overlays. Cada uno conserva su propio contenido y estilo.", fields: [
        sw("showChat", "Chat", true), sw("showAlerts", "Alertas", true), sw("showGoal", "Objetivo", true), sw("showBoard", "Ranking", true),
      ] },
      { title: "Editar cada overlay", links: true, fields: [] },
    ],
  };
  const fieldsOf = (id) => (CONTENT[id] || []).flatMap((group) => group.fields);

  const DESIGNS = [
    ["solid", "Sólido", { translucentSurface: 0.92, borderOpacity: 0.14, borderRadius: 12 }],
    ["outline", "Contorno", { translucentSurface: 0.35, borderOpacity: 0.7, borderRadius: 10 }],
    ["bubble", "Burbuja", { translucentSurface: 0.94, borderOpacity: 0.14, borderRadius: 16 }],
    ["stripe", "Franja", { translucentSurface: 0.8, borderOpacity: 0.14, borderRadius: 4 }],
  ];
  const look = (translucentSurface = 0.9, borderOpacity = 0.14, borderRadius = 14) => ({ translucentSurface, borderOpacity, borderRadius });
  const DESIGNS_OF = {
    chat: DESIGNS,
    alerts: [["poster", "Cartel", look(0.94, 0.14, 20)], ["banner", "Cinta", look(0.9, 0.14, 4)], ["compact", "Píldora", look(0.9, 0.14, 16)], DESIGNS[3]],
    goal: [["segments", "Bloques", look(0.92, 0.14, 8)], ["ring", "Anillo", look(0.92, 0.14, 20)], ["banner", "Línea", look(0.9, 0.14, 12)], ["minimal", "Limpio", look(0.8, 0.14, 8)]],
    leaderboard: [["podium", "Podio", look(0.92, 0.14, 16)], ["cards", "Tarjetas", look(0.92, 0.14, 12)], ["compact", "Tabla", look(0.92, 0.14, 8)], ["minimal", "Limpio", look(0.8, 0.14, 8)]],
    timer: [["digital", "Digital", look(0.92, 0.14, 12)], ["banner", "Cinta", look(0.92, 0.14, 10)], ["compact", "Píldora", look(0.9, 0.14, 16)], ["minimal", "Limpio", look(0.8, 0.14, 8)]],
    hud: [["compact", "Lista", look(0.9, 0.14, 10)], DESIGNS[3], DESIGNS[2], ["cards", "Tarjetas", look(0.92, 0.14, 12)]],
    scene: [["spread", "Esquinas", {}], ["mirror", "Espejo", {}], ["column", "Columna", {}], ["poster", "Inferior", {}]],
  };
  const designsOf = (id) => DESIGNS_OF[id] || DESIGNS;

  // Miniaturas: [x, y, ancho, alto, tono, radio] sobre un lienzo de 80×48.
  const R = (x, y, w, h, t = "bg", r = 3) => [x, y, w, h, t, r];
  const rows = (t) => [0, 1, 2].flatMap((i) => [R(18, 7 + i * 12, 44, 10, t), R(21, 10 + i * 12, 4, 4, "mark", 2), R(29, 11 + i * 12, 22 - i * 4, 2.5, "fg", 1)]);
  const THUMBS = {
    "alerts:poster": [R(24, 5, 32, 38, "bg", 5), R(33, 10, 14, 14, "mark", 7), R(30, 29, 20, 3, "fg", 1), R(34, 35, 12, 2.5, "fg", 1)],
    "alerts:banner": [R(4, 16, 72, 16), R(4, 16, 72, 1.5, "mark", 0), R(4, 30.5, 72, 1.5, "mark", 0), R(9, 21, 14, 6, "mark", 1), R(27, 22.5, 40, 3, "fg", 1)],
    "alerts:compact": [R(16, 17, 48, 14, "bg", 7), R(18, 19, 10, 10, "mark", 5), R(32, 22.5, 26, 3, "fg", 1)],
    "alerts:stripe": [R(10, 14, 60, 20, "bg", 2), R(10, 14, 3, 20, "mark", 0), R(17, 19, 10, 10, "fg", 5), R(31, 20, 30, 3, "fg", 1), R(31, 26, 18, 2.5, "mark", 1)],
    "goal:segments": [R(6, 14, 68, 20), R(11, 18, 24, 3, "fg", 1), ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => R(11 + i * 7.4, 25, 6, 5, i < 5 ? "mark" : "dim", 0.5))],
    "goal:ring": [R(12, 10, 56, 28, "bg", 5), R(17, 14, 20, 20, "ring", 10), R(43, 19, 18, 3, "fg", 1), R(43, 26, 12, 3, "mark", 1)],
    "goal:banner": [R(4, 18, 72, 12), R(8, 22.5, 12, 3, "fg", 1), R(24, 22, 38, 4, "dim", 2), R(24, 22, 24, 4, "mark", 2), R(65, 22.5, 7, 3, "fg", 1)],
    "goal:minimal": [R(8, 17, 26, 3.5, "fg", 1), R(8, 25, 64, 6, "bg"), R(8, 25, 40, 6, "mark")],
    "leaderboard:podium": [R(8, 6, 64, 36, "bg", 4), R(14, 22, 16, 16, "dim", 2), R(32, 13, 16, 25, "mark", 2), R(50, 27, 16, 11, "dim", 2)],
    "leaderboard:cards": rows("bg"),
    "leaderboard:compact": [R(16, 8, 48, 32), ...[0, 1, 2, 3].flatMap((i) => [R(21, 13 + i * 7, 24 - i * 3, 2, "fg", 1), R(52, 13 + i * 7, 7, 2, "mark", 1)])],
    "leaderboard:minimal": rows("none"),
    "timer:digital": [R(28, 8, 24, 6, "mark", 2), R(8, 18, 19, 22), R(30.5, 18, 19, 22), R(53, 18, 19, 22), ...[0, 1, 2].map((i) => R(13 + i * 22.5, 27, 9, 4, "fg", 1))],
    "timer:banner": [R(6, 16, 68, 16), R(6, 16, 24, 16, "mark"), R(36, 22, 32, 4, "fg", 1)],
    "timer:compact": [R(14, 17, 52, 14, "bg", 7), R(21, 22.5, 12, 3, "mark", 1), R(37, 22, 22, 4, "fg", 1)],
    "timer:minimal": [R(28, 13, 24, 3.5, "mark", 1), R(12, 22, 56, 11, "fg", 2)],
    "hud:compact": [R(22, 4, 36, 40), ...[0, 1, 2, 3, 4].map((i) => R(26, 10 + i * 6.5, 28 - (i % 2) * 8, 2, i ? "fg" : "mark", 1))],
    "hud:stripe": [R(22, 4, 36, 40, "bg", 1), R(22, 4, 3, 40, "mark", 0), ...[0, 1, 2].map((i) => R(29, 12 + i * 10, 24, 3, "fg", 1))],
    "hud:bubble": [R(22, 4, 36, 40, "bg", 8), R(27, 10, 22, 8, "mark", 4), R(27, 21, 26, 8, "dim", 4), R(27, 32, 16, 7, "dim", 3.5)],
    "hud:cards": rows("bg"),
    "scene:spread": [R(6, 6, 16, 16), R(28, 6, 24, 5, "mark", 2), R(30, 20, 20, 8, "fg"), R(56, 24, 18, 18)],
    "scene:mirror": [R(58, 6, 16, 16), R(28, 6, 24, 5, "mark", 2), R(30, 20, 20, 8, "fg"), R(6, 24, 18, 18)],
    "scene:column": [R(6, 6, 16, 13), R(6, 23, 18, 19), R(30, 37, 24, 5, "mark", 2), R(30, 8, 20, 8, "fg")],
    "scene:poster": [R(6, 26, 16, 16), R(28, 37, 24, 5, "mark", 2), R(30, 8, 20, 8, "fg"), R(56, 24, 18, 18)],
  };

  // Opciones de estilo propias de cada overlay; viajan con los presets.
  const range = (key, label, min, max, extra = {}) => ({ key, label, kind: "range", min, max, divisor: 1, unit: " px", step: 10, unset: true, def: null, ...extra });
  const caps = (def = false) => sw("caps", "Título en mayúsculas", def);
  const OPTIONS = {
    alerts: { title: "Alerta", fields: [
      range("width", "Ancho", 280, 1200),
      { ...pick("art", "Imagen", "left", [["left", "Izquierda"], ["right", "Derecha"]]), skip: ["poster"] },
      sw("countdown", "Indicador de tiempo", false), sw("effects", "Destellos", true), caps(),
    ] },
    goal: { title: "Barra", fields: [
      range("width", "Ancho", 300, 1800, { step: 20 }),
      { ...pick("bar", "Forma", "round", [["round", "Redonda"], ["soft", "Suave"], ["square", "Recta"]]), skip: ["ring", "segments"] },
      { ...pick("place", "Barra respecto al texto", "below", [["below", "Debajo"], ["above", "Encima"]]), skip: ["ring", "banner"] },
      sw("effects", "Partículas", true), caps(),
    ] },
    leaderboard: { title: "Panel", fields: [
      range("width", "Ancho", 260, 1000),
      pick("avatar", "Avatares", "round", [["round", "Redondos"], ["soft", "Suaves"], ["square", "Rectos"]]),
      sw("leader", "Destacar al líder", true), caps(true),
    ] },
    timer: { title: "Reloj", fields: [caps(true), sw("pulse", "Parpadear al avisar", false)] },
    hud: { title: "Mensajes", fields: [sw("inline", "Nombre y texto en una línea", false), sw("fade", "Difuminar el borde superior", true)] },
    scene: { title: "Tamaño", fields: [
      range("scale", "Escala de los overlays", 50, 150, { divisor: 100, unit: " %", step: 5, unset: false, def: 1 }),
      range("margin", "Margen exterior", 0, 120, { step: 4, unset: false, def: 0 }),
    ] },
  };
  const FONTS = [
    ["rubik", "Rubik"], ["inter", "Inter"], ["instrument-sans", "Instrument Sans"],
    ["alata", "Alata"], ["spline-mono", "Spline Sans Mono"],
  ];
  const WEIGHTS = [["regular", "Aa", "Normal"], ["medium", "Aa", "Medio"], ["bold", "Aa", "Negrita"]];
  const ANCHORS = [["top", "Arriba"], ["middle", "Centro"], ["bottom", "Abajo"]].flatMap(([r, rl]) =>
    [["left", "a la izquierda"], ["center", "al centro"], ["right", "a la derecha"]].map(([c, cl]) => [`${r}-${c}`, `${rl} ${cl}`]),
  );
  const HOME = { chat: "bottom-right", alerts: "top-center", goal: "top-center", leaderboard: "middle-right", timer: "top-left" };
  const BUILTINS = {
    "Clásico": {},
    "Sin fondo": { design: "solid", translucentSurface: 0, borderOpacity: 0, shadowIntensity: 0, textEffect: "outline", fontWeight: "bold", highlightColor: "#ffc857" },
    "Papel": { design: "bubble", translucentSurface: 0.96, surfaceColor: "#f7f5f0", textColor: "#1d1c1a", mutedTextColor: "#5d5a54", borderColor: "#1d1c1a", highlightColor: "#b4451f", textEffect: "none", fontFamily: "instrument-sans" },
    "Noche": { design: "stripe", translucentSurface: 0.85, borderRadius: 4, surfaceColor: "#141a2b", highlightColor: "#7fb2ff", fontFamily: "inter" },
  };
  // Cada paleta se combina con un diseño propio del overlay.
  const THEMES = {
    "Clásico": {},
    "Sin fondo": { translucentSurface: 0.7, borderOpacity: 0, shadowIntensity: 0, textEffect: "outline", fontWeight: "bold", highlightColor: "#ffc857" },
    "Papel": { translucentSurface: 0.96, surfaceColor: "#f7f5f0", textColor: "#1d1c1a", mutedTextColor: "#5d5a54", borderColor: "#1d1c1a", highlightColor: "#b4451f", textEffect: "none", fontFamily: "instrument-sans" },
    "Noche": { translucentSurface: 0.9, borderRadius: 6, surfaceColor: "#141a2b", highlightColor: "#7fb2ff", fontFamily: "inter" },
    "Arcade": { translucentSurface: 0.94, borderRadius: 2, borderOpacity: 0.6, borderColor: "#6fd3a0", surfaceColor: "#15121c", highlightColor: "#6fd3a0", fontFamily: "spline-mono", fontWeight: "bold" },
  };
  const themed = (map) => ({ "Clásico": {}, ...Object.fromEntries(Object.entries(map).map(([name, [design, extra]]) => [name, { design, ...THEMES[name], ...extra }])) });
  const BUILTINS_OF = {
    chat: BUILTINS,
    alerts: themed({
      "Sin fondo": ["poster", { translucentSurface: 0, anchor: "middle-center" }],
      "Papel": ["poster", { borderRadius: 24, anchor: "middle-center" }],
      "Noche": ["banner", { options: { countdown: true } }],
      "Arcade": ["compact", { anchor: "top-right", animation: "slide", options: { caps: true, effects: false } }],
    }),
    goal: themed({
      "Sin fondo": ["minimal", {}],
      "Papel": ["ring", { borderRadius: 24, anchor: "top-left" }],
      "Noche": ["banner", { options: { width: 900 } }],
      "Arcade": ["segments", { options: { caps: true, width: 900 } }],
    }),
    leaderboard: themed({
      "Sin fondo": ["minimal", {}],
      "Papel": ["podium", { anchor: "top-right" }],
      "Noche": ["cards", { options: { caps: false } }],
      "Arcade": ["compact", { options: { avatar: "square" } }],
    }),
    timer: themed({
      "Sin fondo": ["minimal", { translucentSurface: 0.85 }],
      "Papel": ["digital", {}],
      "Noche": ["banner", {}],
      "Arcade": ["digital", { options: { pulse: true } }],
    }),
    hud: themed({
      "Sin fondo": ["compact", { translucentSurface: 0.35 }],
      "Papel": ["bubble", {}],
      "Noche": ["stripe", {}],
      "Arcade": ["cards", { options: { inline: true } }],
    }),
    scene: {
      "Clásico": {},
      "Esquinas": { design: "spread", options: { margin: 16 } },
      "Espejo": { design: "mirror", options: { margin: 16 } },
      "Columna compacta": { design: "column", options: { scale: 0.85 } },
      "Inferior": { design: "poster", options: { margin: 12 } },
    },
  };
  const builtinsOf = (id) => BUILTINS_OF[id] || BUILTINS;
  const LEGACY_KEYS = ["chat", "alerts", "goal", "leaderboard"];
  const SCENE_PARTS = [["chat", "Chat"], ["alerts", "Alertas"], ["goal", "Objetivo"], ["leaderboard", "Ranking"]];

  function el(tag, className, ...children) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    for (const child of children) if (child !== null && child !== undefined && child !== false) node.append(child);
    return node;
  }
  function icon(name, size = 15) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", width: size, height: size, fill: "none", stroke: "currentColor", "stroke-width": name === "more" ? 3 : 2, "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) svg.setAttribute(k, v);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", ICONS[name]);
    svg.append(path);
    return svg;
  }
  function button(className, label, onClick, ...children) {
    const node = el("button", className, ...children);
    node.type = "button";
    if (label) node.setAttribute("aria-label", label);
    node.addEventListener("click", onClick);
    return node;
  }
  function iconButton(name, label, onClick) {
    const node = button("ins-icon", label, onClick, icon(name, 14));
    node.title = label;
    return node;
  }
  const same = (a, b) =>
    a && b && typeof a === "object" && typeof b === "object"
      ? Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((key) => a[key] === b[key])
      :     typeof a === "number" && typeof b === "number"
      ? Math.abs(a - b) < 0.001
      : typeof a === "string" && typeof b === "string" && a.startsWith("#")
        ? a.toLowerCase() === b.toLowerCase()
        : a === b;

  function thumb(shapes) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 80 48");
    svg.setAttribute("aria-hidden", "true");
    for (const [x, y, w, h, tone, r] of shapes) {
      if (tone === "none") continue;
      const rect = document.createElementNS(ns, "rect");
      for (const [k, v] of Object.entries({ x, y, width: w, height: h, rx: r, class: `t-${tone}` })) rect.setAttribute(k, v);
      svg.append(rect);
    }
    return el("span", "ins-scene is-thumb", svg);
  }

  function create(api) {
    const D = api.defaults;
    const styleKeys = Object.keys(D);
    const styleOf = (profile) => Object.fromEntries(styleKeys.map((key) => [key, profile?.[key] === undefined ? D[key] : profile[key]]));
    const open = new Set();
    let pending = {};
    let pendingFor = "";
    let timer = 0;
    let queue = Promise.resolve();
    let busy = 0;

    // ---------- Guardado ----------
    const current = () => api.selected();
    const view = () => ({ ...styleOf(api.profile(current())), ...(pendingFor === current() ? pending : {}) });

    function enqueue(task) {
      busy++;
      queue = queue.then(task).catch((error) => api.toast(String(error?.message || error), "error")).finally(() => {
        busy--;
        if (!busy && !timer) syncAll();
      });
      return queue;
    }
    function flush() {
      clearTimeout(timer);
      timer = 0;
      const patch = { ...pending };
      const id = pendingFor;
      if (!Object.keys(patch).length) return queue;
      return enqueue(async () => {
        await api.saveStyle(id, patch);
        if (pendingFor === id && !timer) for (const key of Object.keys(patch)) if (pending[key] === patch[key]) delete pending[key];
      });
    }
    function setStyle(patch, wait = 0) {
      if (pendingFor !== current()) {
        flush();
        pending = {};
        pendingFor = current();
      }
      pending = { ...pending, ...patch };
      syncStyle();
      clearTimeout(timer);
      timer = setTimeout(flush, wait);
    }

    let contentDraft = {};
    const contentOf = (id) => ({ ...(api.profile(id)?.content || {}), ...(contentDraft[id] || {}) });
    function valueOf(id, field) {
      const saved = field.url ? undefined : contentOf(id)[field.key];
      if (saved !== undefined) return api.coerce(field, saved);
      return api.urlValue(id, field.key) ?? field.def;
    }
    function setContent(id, key, value) {
      const field = fieldsOf(id).find((f) => f.key === key);
      const next = field ? api.coerce(field, value) : value;
      if (field?.url) {
        api.setUrlValue(id, key, next);
        syncContent();
        return;
      }
      contentDraft[id] = { ...contentDraft[id], [key]: next };
      syncContent();
      enqueue(async () => {
        await api.saveContent(id, { ...(api.profile(id)?.content || {}), [key]: next });
        if (contentDraft[id]?.[key] === next) delete contentDraft[id][key];
      });
    }

    // ---------- Controles ----------
    let contentSync = [];
    let styleSync = [];
    const syncContent = () => contentSync.forEach((fn) => fn());
    const syncStyle = () => {
      styleSync.forEach((fn) => fn());
      syncBar();
    };
    function syncAll() {
      if (contentFor !== current()) renderContent();
      if (styleFor !== current()) renderStyle();
      syncContent();
      syncStyle();
    }

    function section(scope, title, children, { fold = false, note = "", aside = null } = {}) {
      const body = el("div", "ins-body", note ? el("p", "ins-note", note) : null, ...children);
      if (!fold) return el("section", "ins-section", el("header", "", el("h3", "", title), aside), body);
      const key = `${scope}:${title}`;
      const node = el("details", "ins-section ins-fold", el("summary", "", el("h3", "", title), aside, icon("right", 14)), body);
      node.open = open.has(key);
      node.addEventListener("toggle", () => (node.open ? open.add(key) : open.delete(key)));
      return node;
    }
    function row(list, label, control, { changed, reset, stack = false, forId = "", name: aria = label } = {}) {
      const name = el(forId ? "label" : "span", "ins-label", label);
      if (forId) name.htmlFor = forId;
      const head = el("div", "ins-head", name);
      if (reset) {
        const undo = iconButton("undo", `Restablecer: ${aria}`, reset);
        undo.classList.add("ins-reset");
        head.append(undo);
        list.push(() => (undo.hidden = !changed()));
      }
      return el("div", `ins-row${stack ? " is-stack" : ""}`, head, control);
    }
    function toggle(list, label, get, set, id) {
      const node = button("switch ins-switch", label, () => set(!get()));
      node.setAttribute("role", "switch");
      if (id) node.id = id;
      list.push(() => node.setAttribute("aria-checked", String(Boolean(get()))));
      return node;
    }
    function segmented(list, label, options, get, set, className = "") {
      const group = el("div", `ins-seg ${className}`.trim());
      group.setAttribute("role", "group");
      group.setAttribute("aria-label", label);
      for (const [value, text, title] of options) {
        const node = button("", title || "", () => set(value), text);
        node.dataset.value = String(value);
        if (title) node.title = title;
        group.append(node);
        list.push(() => node.setAttribute("aria-pressed", String(get() === value)));
      }
      return group;
    }
    function select(list, label, options, get, set, id) {
      const node = el("select", "ins-select", ...options.map(([value, text]) => new Option(text, value)));
      node.id = id;
      node.setAttribute("aria-label", label);
      node.addEventListener("change", () => set(node.value));
      list.push(() => (node.value = get()));
      return node;
    }
    function stepper(list, field, get, set, id) {
      const input = el("input", "ins-num");
      Object.assign(input, { type: "number", id, min: field.min, max: field.max, step: 1 });
      input.setAttribute("aria-label", field.label);
      const commit = (value) => {
        const clean = Math.round(Math.min(field.max, Math.max(field.min, Number(value))));
        if (value === "" || !Number.isFinite(clean)) input.value = get();
        else {
          input.value = clean;
          set(clean);
        }
      };
      input.addEventListener("change", () => commit(input.value));
      list.push(() => {
        if (document.activeElement !== input) input.value = get();
      });
      return el("div", "ins-stepper",
        iconButton("minus", `Reducir: ${field.label}`, () => commit(get() - field.step)),
        input,
        field.unit ? el("span", "ins-unit", field.unit) : null,
        iconButton("plus", `Aumentar: ${field.label}`, () => commit(get() + field.step)),
      );
    }
    function slider(list, label, { min, max, step = 1, divisor = 100, unit = " %", unset }, get, set, id) {
      const input = el("input", "range ins-range");
      Object.assign(input, { type: "range", id, min, max, step });
      input.setAttribute("aria-label", label);
      const out = el("output", "ins-out");
      out.htmlFor = id;
      const show = (value) => {
        out.textContent = value === null ? "Libre" : `${Math.round(value)}${unit}`;
        input.style.setProperty("--range-progress", `${((input.value - min) / (max - min)) * 100}%`);
      };
      input.addEventListener("input", () => {
        const value = Number(input.value);
        const next = unset && value >= max ? null : value / divisor;
        show(next === null ? null : value);
        set(next);
      });
      list.push(() => {
        const value = get();
        input.value = value === null ? max : Math.round(value * divisor);
        show(value === null ? null : value * divisor);
      });
      return el("div", "ins-slider", input, out);
    }

    // ---------- Contenido ----------
    let contentFor = "";
    function chip(list, label, get, set, id, lead) {
      const node = button("ins-chip", "", () => set(!get()), lead || icon("check", 13), label);
      node.id = id;
      list.push(() => node.setAttribute("aria-pressed", String(Boolean(get()))));
      return node;
    }
    function contentField(id, field) {
      const list = contentSync;
      const domId = `ovp-${id}-${field.key}`;
      const get = () => valueOf(id, field);
      const set = (value) => setContent(id, field.key, value);
      const opts = { changed: () => get() !== field.def, reset: () => set(field.def), forId: domId };
      if (field.kind === "switch") {
        const node = row(list, field.label, toggle(list, field.label, get, set, domId), opts);
        if (field.key === "multichat") return el("div", "", node, el("p", "ins-note", "Reúne todas las plataformas. Cambiarlo genera otra URL."));
        return node;
      }
      if (field.kind === "select") {
        return row(list, field.label, segmented(list, field.label, field.options, get, set, "is-wrap"), { ...opts, stack: true, forId: "" });
      }
      if (field.kind === "text") {
        const input = el("input", "ins-text");
        Object.assign(input, { type: "text", id: domId, maxLength: field.max, placeholder: field.placeholder });
        let wait = 0;
        const commit = () => {
          clearTimeout(wait);
          if (input.value.trim() !== get()) set(input.value.trim());
        };
        input.addEventListener("input", () => {
          clearTimeout(wait);
          if (!field.url) wait = setTimeout(commit, 450);
        });
        input.addEventListener("change", commit);
        list.push(() => {
          if (document.activeElement !== input) input.value = get();
        });
        return row(list, field.label, input, { ...opts, stack: true });
      }
      if (field.kind === "platforms") {
        const chosen = () => String(get()).split(",");
        const chips = PLATFORMS.map(([key, label]) => {
          const node = chip(list, label, () => chosen().includes(key), (on) => {
            const next = PLATFORMS.map(([k]) => k).filter((k) => (k === key ? on : chosen().includes(k)));
            if (!next.length) return api.toast("Deja al menos una plataforma visible.", "");
            set(next.join(","));
          }, `${domId}-${key}`, api.platformIcon(key, 13));
          node.dataset.platform = key;
          return node;
        });
        const note = el("p", "ins-note", "Activa el chat unificado en Filtros para elegir plataformas.");
        list.push(() => {
          const off = !valueOf(id, SOURCE);
          note.hidden = !off;
          chips.forEach((node) => (node.disabled = off));
        });
        return el("div", "ins-body", el("div", "ins-chips", ...chips), note);
      }
      const control = stepper(list, field, get, set, domId);
      if (!field.quick) return row(list, field.label, control, opts);
      let custom = false;
      const isQuick = () => field.quick.some(([v]) => v === get());
      const seg = segmented(list, field.label, [...field.quick, ["other", "Otro"]],
        () => (custom || !isQuick() ? "other" : get()),
        (value) => {
          custom = value === "other";
          if (custom) {
            syncContent();
            control.querySelector("input").focus();
          } else set(value);
        });
      list.push(() => (control.hidden = !custom && isQuick()));
      return row(list, field.label, el("div", "ins-body", seg, control), { ...opts, stack: true, forId: "" });
    }
    function renderContent() {
      const id = current();
      contentFor = id;
      contentSync = [];
      const nodes = [];
      for (const group of CONTENT[id] || []) {
        const scope = `c-${id}`;
        if (group.links) {
          const links = SCENE_PARTS.map(([key, label]) => {
            const node = button("ins-chip", "", () => api.open(key), label, icon("right", 13));
            node.dataset.open = key;
            return node;
          });
          nodes.push(section(scope, group.title, [el("div", "ins-chips", ...links)]));
          continue;
        }
        if (group.chips) {
          const count = el("span", "ins-aside");
          contentSync.push(() => (count.textContent = `${group.fields.filter((f) => valueOf(id, f)).length} de ${group.fields.length}`));
          const chips = group.fields.map((f) => chip(contentSync, f.label, () => valueOf(id, f), (v) => setContent(id, f.key, v), `ovp-${id}-${f.key}`));
          nodes.push(section(scope, group.title, [el("div", "ins-chips", ...chips)], { aside: count, note: group.note }));
          continue;
        }
        const rows = group.fields.map((f) => contentField(id, f));
        if (group.action === "restart") {
          const restart = button("btn btn-small ins-action", "", async () => {
            const yes = await window.afkConfirm({ title: "Reiniciar temporizador", message: "La cuenta vuelve al tiempo inicial en todas las fuentes abiertas.", confirmLabel: "Reiniciar" });
            if (yes) setContent(id, "restartAt", Date.now());
          }, icon("undo", 14), "Reiniciar temporizador");
          restart.id = "ovp-timer-restart";
          rows.push(restart);
        }
        let aside = null;
        if (group.fold) {
          aside = el("span", "ins-aside");
          contentSync.push(() => {
            const n = group.fields.filter((f) => valueOf(id, f) !== f.def).length;
            aside.textContent = n ? `${n} ${n === 1 ? "cambio" : "cambios"}` : "";
          });
        }
        nodes.push(section(scope, group.title, group.grid ? [el("div", "ins-grid", ...rows)] : rows, { ...group, aside }));
      }
      const reset = button("btn btn-small ins-reset-all", "", () => {
        for (const f of fieldsOf(id)) if (api.urlValue(id, f.key) !== undefined) api.setUrlValue(id, f.key, f.def);
        // Conservar la marca evita que restablecer reinicie un temporizador en curso.
        const keep = contentOf(id).restartAt ?? api.profile(id)?.content?.restartAt;
        contentDraft[id] = {};
        enqueue(() => api.saveContent(id, keep ? { restartAt: keep } : {}));
      }, icon("undo", 14), "Restablecer contenido");
      contentSync.push(() => (reset.hidden = fieldsOf(id).every((f) => valueOf(id, f) === f.def)));
      api.contentHost.dataset.overlay = id;
      api.contentHost.replaceChildren(...nodes, reset);
      syncContent();
    }

    // ---------- Estilo ----------
    let styleFor = "";
    function srow(key, label, control, extra = {}) {
      return row(styleSync, label, control, { changed: () => !same(view()[key], D[key]), reset: () => setStyle({ [key]: D[key] }), ...extra });
    }
    const sget = (key) => () => view()[key];
    const sset = (key, wait = 0) => (value) => setStyle({ [key]: value }, wait);
    function srange(key, label, id, opts) {
      return srow(key, label, slider(styleSync, label, opts, sget(key), sset(key, 160), id), { forId: id });
    }
    function scolor(key, label, id, fallback) {
      const input = el("input", "ins-color");
      Object.assign(input, { type: "color", id });
      input.setAttribute("aria-label", label);
      const patchFor = (value) => {
        const patch = { [key]: value };
        // A border nobody can see would look broken.
        if (key === "borderColor" && view().borderOpacity < 0.4) patch.borderOpacity = 0.6;
        return patch;
      };
      input.addEventListener("input", () => setStyle(patchFor(input.value), 160));
      const undo = iconButton("undo", `Restablecer: ${label}`, () => setStyle({ [key]: D[key] }));
      undo.classList.add("ins-reset");
      const cell = el("div", "ins-swatch", el("label", "", input, el("span", "", label)), undo);
      styleSync.push(() => {
        const value = view()[key];
        input.value = value || fallback;
        cell.classList.toggle("is-auto", value === null);
        cell.title = value || "Automático";
        undo.hidden = same(value, D[key]);
      });
      return cell;
    }
    function optionField(field) {
      const node = optionControl(field);
      if (field.skip) styleSync.push(() => (node.hidden = field.skip.includes(view().design)));
      return node;
    }
    function optionControl(field) {
      const domId = `ovo-${field.key}`;
      const get = () => view().options?.[field.key] ?? field.def;
      const set = (value, wait = 0) => {
        const next = { ...view().options };
        if (value === field.def || value === null) delete next[field.key];
        else next[field.key] = value;
        setStyle({ options: next }, wait);
      };
      const opts = { changed: () => get() !== field.def, reset: () => set(field.def), forId: domId };
      if (field.kind === "switch") return row(styleSync, field.label, toggle(styleSync, field.label, get, (v) => set(v), domId), opts);
      if (field.kind === "select") return row(styleSync, field.label, segmented(styleSync, field.label, field.options, get, (v) => set(v), "is-wrap"), { ...opts, stack: true, forId: "" });
      return row(styleSync, field.label, slider(styleSync, field.label, field, get, (v) => set(v, 160), domId), opts);
    }
    function renderStyle() {
      const id = current();
      styleFor = id;
      styleSync = [];
      const tiles = designsOf(id).map(([key, label, look]) => {
        const shapes = THUMBS[`${id}:${key}`];
        const scene = shapes ? thumb(shapes) : el("span", "ins-scene", el("i", "", el("b"), el("u")), el("i", "", el("b"), el("u")));
        const node = button("ins-tile", "", () => setStyle({ design: key, ...look }), scene, el("span", "", label));
        node.dataset.design = key;
        styleSync.push(() => node.setAttribute("aria-pressed", String(view().design === key)));
        return node;
      });
      const design = el("div", "ins-tiles", ...tiles);
      const designReset = button("ins-link", "", () => setStyle({ design: "classic", translucentSurface: D.translucentSurface, borderOpacity: D.borderOpacity, borderRadius: D.borderRadius }), "Volver al clásico");
      styleSync.push(() => {
        const v = view();
        designReset.hidden = v.design === "classic";
        design.style.setProperty("--t-bg", v.surfaceColor);
        design.style.setProperty("--t-fg", v.textColor);
        design.style.setProperty("--t-mark", v.highlightColor || v.textColor);
        design.style.setProperty("--t-line", v.borderColor);
      });

      const font = el("div", "ins-font",
        select(styleSync, "Tipografía", FONTS, sget("fontFamily"), sset("fontFamily"), "ov-font"),
        segmented(styleSync, "Grosor", WEIGHTS, sget("fontWeight"), sset("fontWeight"), "ins-weights"));

      const corners = [[0, "Rectas"], [12, "Suaves"], [28, "Redondas"]];
      const corner = () => {
        const r = view().borderRadius;
        return r <= 4 ? 0 : r <= 20 ? 12 : 28;
      };

      const grid = el("div", "ins-anchor");
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", "Posición en pantalla");
      for (const [key, label] of ANCHORS) {
        const node = button("", label, () => setStyle({ anchor: key }));
        node.title = label;
        node.dataset.value = key;
        grid.append(node);
        styleSync.push(() => {
          const value = view().anchor;
          node.setAttribute("aria-pressed", String(value === key));
          node.classList.toggle("is-home", value === "auto" && HOME[id] === key);
        });
      }
      const where = el("span", "ins-aside");
      styleSync.push(() => (where.textContent = ANCHORS.find(([k]) => k === view().anchor)?.[1] || "Automática"));
      const side = el("div", "ins-body");
      if (id === "chat") side.append(srow("direction", "Dirección", segmented(styleSync, "Dirección", [["up", "Hacia arriba"], ["down", "Hacia abajo"]], sget("direction"), sset("direction")), { stack: true }));
      side.append(srow("animation", "Animación", select(styleSync, "Animación", [["auto", "Predeterminada"], ["fade", "Aparecer"], ["slide", "Deslizar"], ["pop", "Rebote"], ["none", "Ninguna"]], sget("animation"), sset("animation"), "ov-animation"), { stack: true, forId: "ov-animation" }));

      const pct = { min: 0, max: 100 };
      const px = (min, max, unset) => ({ min, max, divisor: 1, unit: " px", unset, step: unset ? 10 : 1 });
      const later = !LEGACY_KEYS.includes(id);
      const advanced = later
        ? ["opacity", "density", "borderOpacity", "shadowIntensity", ...(id === "hud" ? ["mutedTextColor"] : ["transparentBackground"])]
        : ["opacity", "density", "borderOpacity", "shadowIntensity", "glassBlur", "maxWidth", "maxHeight", "mutedTextColor", "transparentBackground"];
      const advCount = el("span", "ins-aside");
      styleSync.push(() => {
        const n = advanced.filter((k) => !same(view()[k], D[k])).length;
        advCount.textContent = n ? `${n} ${n === 1 ? "cambio" : "cambios"}` : later ? "Opacidad general, espaciado" : "Opacidad general, tamaño máximo";
      });
      const canvas = el("div", "ins-body",
        el("div", "ins-swatches", scolor("backgroundColor", "Color del lienzo", "ov-background-color")),
        srange("backgroundTransparency", "Transparencia del lienzo", "ov-background-transparency", pct));
      styleSync.push(() => (canvas.hidden = view().transparentBackground));

      const resetAll = button("btn btn-small ins-reset-all", "", () => {
        setActive(id, null);
        setStyle({ ...D });
      }, icon("undo", 14), "Restablecer estilo");
      resetAll.id = "ov-reset-all";

      const own = OPTIONS[id] ? section("s", OPTIONS[id].title, OPTIONS[id].fields.map(optionField)) : null;
      const canvasRow = () => srow("transparentBackground", "Lienzo transparente", toggle(styleSync, "Lienzo transparente", sget("transparentBackground"), sset("transparentBackground"), "ov-transparent"), { forId: "ov-transparent" });
      if (id === "scene") {
        api.styleHost.replaceChildren(
          section("s", "Distribución", [design], { aside: designReset, note: "Un overlay con posición fija en su propio estilo se queda donde está." }),
          own,
          section("s", "Lienzo", [srange("opacity", "Opacidad general", "ov-opacity", pct), canvasRow(), canvas]),
          resetAll,
        );
        return;
      }
      api.styleHost.replaceChildren(...[
        section("s", "Diseño", [design], { aside: designReset }),
        own,
        section("s", "Texto", [
          row(styleSync, "Tipografía y grosor", font, { stack: true, forId: "ov-font", changed: () => view().fontFamily !== D.fontFamily || view().fontWeight !== D.fontWeight, reset: () => setStyle({ fontFamily: D.fontFamily, fontWeight: D.fontWeight }) }),
          srange("fontScale", "Tamaño", "ov-font-scale", { min: 75, max: 150 }),
          srow("textEffect", "Legibilidad", segmented(styleSync, "Legibilidad", [["none", "Ninguna"], ["shadow", "Sombra"], ["outline", "Contorno"]], sget("textEffect"), sset("textEffect"))),
        ]),
        section("s", "Color y forma", [
          el("div", "ins-swatches",
            scolor("surfaceColor", "Fondo", "ov-surface-color"), scolor("textColor", "Texto", "ov-text-color"),
            scolor("highlightColor", "Acento", "ov-highlight-color", "#f0a04b"), scolor("borderColor", "Borde", "ov-border-color")),
          srange("translucentSurface", "Opacidad del fondo", "ov-translucent", pct),
          srow("borderRadius", "Esquinas", segmented(styleSync, "Esquinas", corners, corner, sset("borderRadius"))),
        ]),
        id === "hud"
          ? section("s", "Movimiento", [side])
          : section("s", "Posición", [el("div", "ins-pos", grid, side)], { aside: row(styleSync, "", where, { name: "Posición", changed: () => view().anchor !== "auto", reset: () => setStyle({ anchor: "auto" }) }) }),
        section("s", "Avanzado", [
          srange("opacity", "Opacidad general", "ov-opacity", pct),
          srange("density", "Espaciado", "ov-density", { min: 50, max: 200 }),
          srange("borderRadius", "Radio exacto", "ov-radius", px(0, 50)),
          srange("borderOpacity", "Opacidad del borde", "ov-border-opacity", pct),
          srange("shadowIntensity", "Sombra", "ov-shadow", pct),
          ...(later ? [] : [
            srange("glassBlur", "Desenfoque", "ov-blur", px(0, 100)),
            srange("maxWidth", "Ancho máximo", "ov-max-width", px(200, 2000, true)),
            srange("maxHeight", "Alto máximo", "ov-max-height", px(160, 2000, true)),
          ]),
          ...(!later || id === "hud" ? [el("div", "ins-swatches", scolor("mutedTextColor", "Texto secundario", "ov-muted-text-color"))] : []),
          ...(id === "hud" ? [] : [canvasRow(), canvas]),
        ], { fold: true, aside: advCount }),
        resetAll,
      ].filter(Boolean));
    }

    // ---------- Presets ----------
    const ACTIVE_KEY = "afklivedesk.activePresets";
    let active = {};
    try {
      active = JSON.parse(localStorage.getItem(ACTIVE_KEY) || "{}") || {};
    } catch {
      active = {};
    }
    function setActive(id, ref) {
      if (ref) active[id] = ref;
      else delete active[id];
      try {
        localStorage.setItem(ACTIVE_KEY, JSON.stringify(active));
      } catch {
        /* solo recuerda la selección */
      }
    }
    const mine = () => api.presets();
    const has = (name) => Object.hasOwn(mine(), name);
    // Adapta un estilo de otro overlay: conserva colores y tipografía.
    function adapt(source, id) {
      const out = styleOf(source);
      if (id === "scene") return styleOf({});
      if (!designsOf(id).some(([key]) => key === out.design)) out.design = out.design === "classic" ? "classic" : designsOf(id)[0][0];
      return { ...out, options: {}, anchor: "auto", direction: "up", maxWidth: null, maxHeight: null };
    }
    function fromPreset(preset, id) {
      const map = preset.overlays || {};
      if (map[id]) return styleOf(map[id]);
      const other = api.keys.find((key) => key !== "scene" && map[key]);
      return other ? adapt(map[other], id) : styleOf({});
    }
    function resolve(ref, id) {
      if (!ref) return null;
      if (ref.builtin) {
        const own = builtinsOf(id);
        return Object.hasOwn(own, ref.name) ? styleOf(own[ref.name]) : null;
      }
      return has(ref.name) ? fromPreset(mine()[ref.name], id) : null;
    }
    const differs = (a, b) => styleKeys.some((key) => !same(a[key], b[key]));
    const spread = (fn) => ({ overlays: Object.fromEntries(api.keys.filter((key) => key !== "scene").map((key) => [key, fn(key)])) });
    // El servidor completa los overlays que falten, así que se guardan ya adaptados.
    const only = (id, look) => (id === "scene" ? { overlays: { scene: look } } : spread((key) => (key === id ? look : adapt(look, key))));
    const packBuiltin = (name, id) => (id === "scene" ? only(id, resolve({ name, builtin: true }, id)) : spread((key) => resolve({ name, builtin: true }, key) || styleOf({})));
    const isShared = (preset) => LEGACY_KEYS.every((key) => preset.overlays?.[key] && !differs(styleOf(preset.overlays[key]), styleOf(preset.overlays[LEGACY_KEYS[0]])));
    function freeName(base) {
      if (!has(base)) return base;
      let n = 2;
      while (has(`${base} ${n}`)) n++;
      return `${base} ${n}`;
    }
    async function askName(title, value, confirmLabel) {
      const name = await window.afkPrompt({ title, inputLabel: "Nombre del preset", input: value, confirmLabel, requiredMessage: "Escribe un nombre para el preset." });
      return name ? name.trim().slice(0, 60) : "";
    }
    async function store(next, message) {
      if (!(await api.savePresets(next))) return false;
      if (message) api.toast(message, "ok");
      return true;
    }
    function applyRef(ref, all = false) {
      const id = current();
      const base = resolve(ref, id);
      if (!base) return;
      const targets = all ? api.keys.filter((key) => key !== "scene") : [id];
      flush();
      enqueue(async () => {
        const stored = ref.builtin ? null : mine()[ref.name];
        const map = Object.fromEntries(targets.map((key) => [key, key === id ? base : (stored ? (stored.overlays?.[key] ? styleOf(stored.overlays[key]) : adapt(base, key)) : resolve(ref, key) || adapt(base, key))]));
        if (await api.saveStyles(map)) {
          for (const key of targets) setActive(key, resolve(ref, key) ? ref : null);
          if (all) api.toast(`«${ref.name}» aplicado a todos los overlays.`, "ok");
        }
      });
    }
    async function saveAsNew() {
      const ref = active[current()];
      const name = await askName("Guardar como preset", freeName(ref && resolve(ref, current()) ? `${ref.name} 2` : "Mi preset"), "Guardar");
      if (!name) return;
      if (has(name) && !(await window.afkConfirm({ title: "Sobrescribir preset", message: `«${name}» ya existe. ¿Quieres reemplazarlo?`, confirmLabel: "Reemplazar", danger: true }))) return;
      const look = styleOf(view());
      if (await store({ ...mine(), [name]: only(current(), look) }, `Preset «${name}» guardado.`)) {
        setActive(current(), { name });
        syncBar();
      }
    }
    async function saveChanges() {
      const id = current();
      const ref = active[id];
      if (!ref || ref.builtin || !has(ref.name)) return saveAsNew();
      const old = mine()[ref.name];
      const look = styleOf(view());
      const next = isShared(old) && LEGACY_KEYS.includes(id)
        ? { overlays: { ...old.overlays, ...Object.fromEntries(LEGACY_KEYS.map((key) => [key, key === id ? look : adapt(look, key)])) } }
        : { overlays: { ...old.overlays, [id]: look } };
      await store({ ...mine(), [ref.name]: next }, `Cambios guardados en «${ref.name}».`);
    }
    async function rename(name) {
      const next = await askName("Renombrar preset", name, "Renombrar");
      if (!next || next === name) return;
      if (has(next)) return api.toast(`Ya existe un preset llamado «${next}».`, "error");
      const copy = Object.fromEntries(Object.entries(mine()).map(([k, v]) => [k === name ? next : k, v]));
      if (await store(copy, "Preset renombrado.")) {
        for (const key of api.keys) if (active[key]?.name === name && !active[key].builtin) setActive(key, { name: next });
        syncBar();
      }
    }
    function duplicate(ref) {
      const name = freeName(`${ref.name} copia`);
      const copy = ref.builtin ? packBuiltin(ref.name, current()) : mine()[ref.name];
      return store({ ...mine(), [name]: copy }, `Copia «${name}» creada.`);
    }
    async function remove(name) {
      const removed = mine()[name];
      const users = api.keys.filter((key) => active[key]?.name === name && !active[key].builtin);
      const copy = { ...mine() };
      delete copy[name];
      if (!(await store(copy))) return;
      users.forEach((key) => setActive(key, null));
      syncBar();
      api.toastAction(`Preset «${name}» eliminado.`, "Deshacer", async () => {
        const back = freeName(name);
        if (await store({ ...mine(), [back]: removed }, "Preset recuperado.")) {
          users.forEach((key) => !active[key] && setActive(key, { name: back }));
          syncBar();
        }
      });
    }
    function exportPresets(presets, file) {
      const data = { version: 1, exportedAt: new Date().toISOString(), presets };
      const link = el("a");
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      link.download = `afklivedesk-${file.replace(/[^\w-]+/g, "-").toLowerCase()}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
    const fileInput = el("input");
    Object.assign(fileInput, { type: "file", accept: ".json,application/json", hidden: true, id: "ov-preset-import-file" });
    fileInput.addEventListener("change", async () => {
      const file = fileInput.files?.[0];
      fileInput.value = "";
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        let entries;
        if (data?.presets && typeof data.presets === "object") entries = Object.entries(data.presets);
        else if (data?.type === "appearance" && data.appearance) {
          const base = file.name.replace(/\.json$/i, "").slice(0, 50) || "Importado";
          entries = [[base, data.overlayProfiles ? { overlays: data.overlayProfiles } : data.appearance]];
        } else throw new Error("el archivo no contiene presets");
        const next = { ...mine() };
        let count = 0;
        for (const [name, raw] of entries) {
          const clean = api.readPreset(raw);
          if (!clean || !name.trim()) continue;
          let target = name.trim().slice(0, 60);
          for (let n = 2; Object.hasOwn(next, target); n++) target = `${name.trim().slice(0, 55)} ${n}`;
          next[target] = clean;
          count++;
        }
        if (!count) throw new Error("el archivo no contiene presets válidos");
        await store(next, count === 1 ? "1 preset importado." : `${count} presets importados.`);
      } catch (error) {
        api.toast(`No se pudo importar: ${error instanceof SyntaxError ? "el archivo no es válido" : error.message}.`, "error");
      }
    });

    const barName = el("span", "ins-preset-name");
    const barState = el("span", "ins-preset-state");
    const trigger = button("ins-preset-trigger", "", () => (menu.hidden ? openMenu() : closeMenu()), icon("mark", 14), barName, icon("down", 14));
    trigger.id = "ov-preset-trigger";
    trigger.setAttribute("aria-haspopup", "menu");
    trigger.setAttribute("aria-expanded", "false");
    const discard = button("btn btn-small", "", () => applyRef(active[current()]), "Descartar");
    discard.id = "ov-preset-discard";
    const save = button("btn btn-small btn-primary", "", saveChanges, icon("save", 13), "Guardar");
    save.id = "ov-preset-save";
    const menu = el("div", "ins-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", "Presets");
    menu.hidden = true;
    api.barHost.replaceChildren(el("div", "ins-bar", trigger, barState, discard, save), menu, fileInput);

    function syncBar() {
      const id = current();
      const ref = active[id];
      const base = resolve(ref, id);
      const look = view();
      const dirty = base ? differs(look, base) : false;
      barName.textContent = base ? ref.name : differs(look, D) ? "Personalizado" : "Sin preset";
      barState.hidden = !dirty;
      barState.textContent = "Modificado";
      discard.hidden = !dirty;
      save.hidden = Boolean(base) && !dirty;
      save.title = base && !ref.builtin ? `Guardar cambios en «${ref.name}»` : "Guardar como preset nuevo";
      trigger.title = barName.textContent;
    }
    function item(label, symbol, action, className = "") {
      const node = button(`ins-item ${className}`.trim(), "", () => {
        closeMenu();
        action();
      }, icon(symbol, 14), el("span", "", label));
      node.setAttribute("role", "menuitem");
      return node;
    }
    function openMenu() {
      const id = current();
      const ref = active[id];
      const entry = (target) => {
        const on = ref?.name === target.name && Boolean(ref.builtin) === Boolean(target.builtin);
        const look = resolve(target, id);
        const dot = el("i", "ins-dot");
        dot.style.background = look.surfaceColor;
        dot.style.borderColor = look.highlightColor || look.textColor;
        const main = button("ins-item", "", () => {
          closeMenu();
          applyRef(target);
        }, dot, el("span", "", target.name), on ? icon("check", 14) : null);
        main.setAttribute("role", "menuitemradio");
        main.setAttribute("aria-checked", String(on));
        const more = iconButton("more", `Opciones de ${target.name}`, () => openActions(target));
        more.setAttribute("role", "menuitem");
        return el("div", "ins-entry", main, more);
      };
      // Los presets de la escena y los de los overlays no se mezclan.
      const fits = (name) => {
        const keys = Object.keys(mine()[name].overlays || {});
        if (id === "scene") return keys.includes("scene");
        return !keys.includes("scene") || keys.some((key) => key !== "scene" && differs(styleOf(mine()[name].overlays[key]), D));
      };
      const names = Object.keys(mine()).filter(fits).sort((a, b) => a.localeCompare(b, "es"));
      menu.replaceChildren(
        el("div", "ins-menu-title", "Mis presets"),
        ...(names.length ? names.map((name) => entry({ name })) : [el("p", "ins-note ins-empty", "Todavía no has guardado ninguno.")]),
        el("div", "ins-menu-title", "Incluidos"),
        ...Object.keys(builtinsOf(id)).map((name) => entry({ name, builtin: true })),
        el("hr"),
        item("Guardar como nuevo…", "plus", saveAsNew),
        item("Importar…", "import", () => fileInput.click()),
        ...(Object.keys(mine()).length ? [item("Exportar todos", "export", () => exportPresets(mine(), "presets"))] : []),
      );
      showMenu();
    }
    function openActions(ref) {
      const back = button("ins-item", "", openMenu, icon("back", 14), el("strong", "", ref.name));
      back.setAttribute("role", "menuitem");
      const presets = ref.builtin ? { [ref.name]: packBuiltin(ref.name, current()) } : { [ref.name]: mine()[ref.name] };
      menu.replaceChildren(
        back,
        el("hr"),
        ...(ref.builtin ? [] : [item("Renombrar", "edit", () => rename(ref.name))]),
        item("Duplicar", "copy", () => duplicate(ref)),
        ...(current() === "scene" ? [] : [item("Aplicar a todos los overlays", "layers", () => applyRef(ref, true))]),
        item("Exportar", "export", () => exportPresets(presets, ref.name)),
        ...(ref.builtin ? [] : [item("Eliminar", "trash", () => remove(ref.name), "is-danger")]),
      );
      showMenu();
    }
    function showMenu() {
      menu.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      menu.querySelector("button")?.focus({ preventScroll: true });
    }
    function closeMenu(focus = true) {
      if (menu.hidden) return;
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
      if (focus) trigger.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", (event) => {
      if (!api.barHost.contains(event.target)) closeMenu(false);
    });
    api.barHost.addEventListener("keydown", (event) => {
      if (menu.hidden) return;
      if (event.key === "Escape") {
        event.stopPropagation();
        closeMenu();
      } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        const items = [...menu.querySelectorAll("button")];
        const at = items.indexOf(document.activeElement);
        items[(at + (event.key === "ArrowDown" ? 1 : -1) + items.length) % items.length].focus();
      }
    });

    return {
      refresh() {
        if (contentFor !== current()) {
          closeMenu(false);
          syncAll();
        } else if (!busy && !timer) syncAll();
        else syncBar();
      },
    };
  }

  window.afkInspector = { create, fieldsOf };
})();
