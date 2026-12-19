/**
 * overlays-fx.js — shared, dependency-free helpers for the afklivedesk overlays.
 *
 * Pure utilities (no DOM at import time):
 *   - userColor(): deterministic slate colour per username
 *   - goalColorAt(): restrained status-colour interpolation for goal bars
 *   - safeHttpUrl(), finiteNumber(): defensive input helpers
 *   - giftArt(): live/reported TikTok gift image URL or genuine official
 *     TikTok CDN gift artwork resolved from the gift name
 *   - ParticleField: small, capped, self-cleaning fullscreen effect layer
 */

/* -------------------------------------------------------------------------- */
/* Numbers & URLs                                                             */
/* -------------------------------------------------------------------------- */

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function finiteNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** Only plain http(s) URLs pass; everything else becomes "". */
export function safeHttpUrl(value) {
  if (typeof value !== "string") return "";
  const raw = value.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : "";
  } catch {
    return "";
  }
}

/* -------------------------------------------------------------------------- */
/* Deterministic user colours                                                 */
/* -------------------------------------------------------------------------- */

/** Restrained slate palette; text tinting blends it with the theme text token for AA contrast. */
export const USER_PALETTE = Object.freeze([
  "#334155", "#475569", "#64748b", "#94a3b8", "#64748b", "#334155",
  "#475569", "#1e293b", "#64748b", "#334155", "#475569", "#94a3b8",
  "#334155", "#64748b", "#475569", "#1e293b", "#64748b", "#334155",
  "#64748b", "#475569", "#334155", "#94a3b8", "#475569", "#64748b",
]);

/** FNV-1a 32-bit followed by an avalanche mix. */
export function hashString(input) {
  const text = String(input ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/**
 * Stable colour for a username / uniqueId. The same seed always maps to the
 * same palette entry; case and surrounding whitespace are ignored.
 */
export function userColor(seed) {
  const key = String(seed ?? "").trim().toLowerCase() || "anonymous";
  return USER_PALETTE[hashString(key) % USER_PALETTE.length];
}

/* -------------------------------------------------------------------------- */
/* Goal progress: restrained status tones, red (0%) -> amber -> green (100%)   */
/* -------------------------------------------------------------------------- */

export const GOAL_COLORS = Object.freeze({
  start: "#991b1b",
  middle: "#92400e",
  end: "#166534",
});

export function parseHexColor(hex) {
  const raw = String(hex ?? "").trim().replace(/^#/, "");
  const full = raw.length === 3 ? raw.split("").map((c) => c + c).join("") : raw;
  if (!/^[0-9a-f]{6}$/i.test(full)) return null;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function mixRgb(a, b, t) {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `#${[r, g, bl].map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * @param {number} ratio 0..1 (clamped; non-finite values fall back to 0).
 * @returns {string} "#rrggbb" low status at 0, warm at 0.5, success at 1.
 */
export function goalColorAt(ratio) {
  const t = clamp(finiteNumber(ratio, 0), 0, 1);
  const start = parseHexColor(GOAL_COLORS.start);
  const middle = parseHexColor(GOAL_COLORS.middle);
  const end = parseHexColor(GOAL_COLORS.end);
  if (t <= 0.5) return mixRgb(start, middle, t * 2);
  return mixRgb(middle, end, (t - 0.5) * 2);
}

/* -------------------------------------------------------------------------- */
/* Genuine TikTok gift images                                                 */
/* -------------------------------------------------------------------------- */

// Official TikTok gift artwork (TikTok's own CDN webp/png downloads, the same
// assets returned by /api/gifts and sent in live giftImageUrl fields), keyed
// by normalized gift name so fallbacks are real TikTok assets too.
const TIKTOK_GIFT_IMAGES = Object.freeze({
  rose: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp",
  heart: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/dd300fd35a757d751301fba862a258f1~tplv-obj.webp",
  fingerHeart: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/a4c4dc437fd3a6632aba149769491f49.png~tplv-obj.webp",
  donut: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/4e7ad6bdf0a1d860c538f38026d4e812~tplv-obj.webp",
  perfume: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/20b8f61246c7b6032777bb81bf4ee055~tplv-obj.webp",
  swan: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/97a26919dbf6afe262c97e22a83f4bf1~tplv-obj.webp",
  galaxy: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/resource/79a02148079526539f7599150da9fd28.png~tplv-obj.webp",
  lion: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/4fb89af2082a290b37d704e20f4fe729~tplv-obj.webp",
  universe: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/8f471afbcebfda3841a6cc515e381f58~tplv-obj.webp",
  gg: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/3f02fa9594bd1495ff4e8aa5ae265eef~tplv-obj.webp",
  iceCream: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/968820bc85e274713c795a6aef3f7c67~tplv-obj.webp",
  heartMe: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/d56945782445b0b8c8658ed44f894c7b~tplv-resize:258:258.webp",
  corgi: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/148eef0884fdb12058d1c6897d1e02b9~tplv-obj.webp",
  handHeart: "https://p16-webcast.tiktokcdn.com/img/alisg/webcast-sg/resource/374dfe46d5b09ce1db19be06202d34f5.png~tplv-obj.webp",
  sunglasses: "https://p16-webcast.tiktokcdn.com/img/alisg/webcast-sg/08af67ab13a8053269bf539fd27f3873.png~tplv-obj.webp",
  cap: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/6c2ab2da19249ea570a2ece5e3377f04~tplv-obj.webp",
  crown: "https://p16-webcast.tiktokcdn.com/img/alisg/webcast-sg/resource/3070d46dd3a4ab39c24f094e14996784.png~tplv-obj.webp",
  star: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/resource/3d136834fe9964927d6b30499a68b741.png~tplv-obj.webp",
  tiktok: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/802a21ae29f9fae5abe3693de9f874bd~tplv-obj.webp",
});

/** Official TikTok "TikTok" gift image used when a name has no dedicated asset. */
export const GENERIC_GIFT_ART = TIKTOK_GIFT_IMAGES.tiktok;

const GIFT_ALIASES = new Map();
const addGiftAliases = (id, names) => {
  for (const name of names) GIFT_ALIASES.set(normalizeGiftKey(name), id);
};
function normalizeGiftKey(name) {
  return String(name ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ");
}

addGiftAliases("rose", ["rose", "rosa", "roses", "rosas"]);
addGiftAliases("heart", ["heart", "corazon", "corazón", "hearts"]);
addGiftAliases("fingerHeart", ["finger heart", "corazon con dedos", "corazón con dedos", "finger hearts", "corazones con dedos", "finger heart gesture"]);
addGiftAliases("donut", ["doughnut", "donut", "dona", "dona glaseada"]);
addGiftAliases("perfume", ["perfume", "perfume bottle"]);
addGiftAliases("swan", ["swan", "cisne"]);
addGiftAliases("galaxy", ["galaxy", "galaxia", "galaxy swirl"]);
addGiftAliases("lion", ["lion", "leon", "león"]);
addGiftAliases("universe", ["universe", "universo", "planet", "planeta"]);
addGiftAliases("gg", ["gg", "gg wp"]);
addGiftAliases("iceCream", ["ice cream cone", "ice cream", "icecream", "helado", "cono de helado", "helado de cono"]);
addGiftAliases("heartMe", ["heart me", "quiereme", "quiéreme", "love me"]);
addGiftAliases("weights", ["weights", "pesas", "dumbbell", "mancuernas"]);
addGiftAliases("corgi", ["corgi", "perrito corgi"]);
addGiftAliases("handHeart", ["hand heart", "hand hearts", "corazon con manos", "corazón con manos", "corazones con manos"]);
addGiftAliases("sunglasses", ["sunglasses", "lentes de sol", "gafas de sol"]);
addGiftAliases("cap", ["cap", "gorra"]);
addGiftAliases("crown", ["crown", "corona", "little crown", "coronita"]);
addGiftAliases("star", ["star", "estrella", "estrellas"]);
addGiftAliases("tiktok", ["tiktok", "gift", "regalo", "present", "generic gift"]);

/** Official TikTok artwork URL for a gift name (the generic TikTok gift if unknown). */
export function giftImageUrl(name) {
  const id = GIFT_ALIASES.get(normalizeGiftKey(name)) ?? "tiktok";
  return TIKTOK_GIFT_IMAGES[id] ?? GENERIC_GIFT_ART;
}

/** Legacy alias retained for existing callers: returns the official gift image URL. */
export function giftSvgDataUri(name) {
  return giftImageUrl(name);
}

/**
 * Resolve the picture for a gift:
 *   src      -> official http(s) image when usable, otherwise the official TikTok art for that gift
 *   fallback -> official TikTok art for that gift, used by <img onerror> if the CDN URL fails
 */
export function giftArt(name, imageUrl) {
  const official = safeHttpUrl(imageUrl);
  const fallback = giftImageUrl(name);
  if (official) return { src: official, fallback, usingFallback: false };
  return { src: fallback, fallback, usingFallback: true };
}

/* -------------------------------------------------------------------------- */
/* Particle engine                                                            */
/* -------------------------------------------------------------------------- */

/** Inline 24×24 icons drawn with currentColor. Trusted static strings. */
export const FX_ICONS = Object.freeze({
  heart: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
  thumb: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59C7.22 7.95 7 8.45 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z"/></svg>`,
  coin: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10.5" fill="currentColor"/><circle cx="12" cy="12" r="7.2" fill="none" stroke="currentColor" opacity=".35" stroke-width="1.5"/><path d="M12 6.8l1.55 3.15 3.48.5-2.52 2.45.6 3.47L12 14.73l-3.11 1.64.6-3.47-2.52-2.45 3.48-.5z" fill="currentColor" opacity=".4"/></svg>`,
  star: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2l2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z"/></svg>`,
  userPlus: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="currentColor" opacity=".22"/><circle cx="10" cy="9" r="3.6" fill="currentColor"/><path d="M3.2 19.5c.7-3.4 3.5-5.6 6.8-5.6s6.1 2.2 6.8 5.6z" fill="currentColor"/><path d="M18.5 7.5v5M16 10h5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>`,
  share: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M14 5l7 6-7 6v-3.6C8.8 13.4 5.3 15 3 19c.7-5.5 4.3-9.2 11-9.6z"/></svg>`,
  chevron: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 13l6-6.5 6 6.5M6 19.5L12 13l6 6.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  spark: `<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 1.8c.8 5.7 3.5 8.4 9.2 9.2-5.7.8-8.4 3.5-9.2 9.2-.8-5.7-3.5-8.4-9.2-9.2 5.7-.8 8.4-3.5 9.2-9.2z"/></svg>`,
  dot: `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.5" fill="currentColor"/><circle cx="12" cy="12" r="10.5" fill="currentColor" opacity=".25"/></svg>`,
});

const FX_RULES = Object.freeze({
  likes: {
    min: 4, max: 16, rise: false, duration: [3.2, 5], size: [18, 32], drift: [70, 180], alpha: [0.78, 0.95],
    tints: ["#475569", "#64748b", "#94a3b8", "#334155", "#475569"],
    pick: () => (Math.random() < 0.58 ? "heart" : "thumb"),
  },
  coins: {
    min: 3, max: 14, rise: false, duration: [2.8, 4.4], size: [18, 30], drift: [50, 150], alpha: [0.82, 0.96],
    tints: ["#92400e", "#78350f", "#475569", "#92400e"],
    pick: () => (Math.random() < 0.62 ? "coin" : "star"),
  },
  follows: {
    min: 3, max: 9, rise: false, duration: [3.8, 5.6], size: [22, 34], drift: [20, 80], alpha: [0.5, 0.72],
    tints: ["#334155", "#475569", "#64748b"],
    pick: () => (Math.random() < 0.7 ? "userPlus" : "heart"),
  },
  shares: {
    min: 4, max: 12, rise: true, duration: [2.6, 4.2], size: [18, 30], drift: [40, 130], alpha: [0.62, 0.85],
    tints: ["#166534", "#14532d", "#475569", "#166534"],
    pick: () => (Math.random() < 0.6 ? "share" : "chevron"),
  },
  viewers: {
    min: 3, max: 8, rise: true, duration: [2.8, 4.2], size: [12, 24], drift: [15, 60], alpha: [0.5, 0.78],
    tints: ["#475569", "#64748b", "#334155"],
    pick: () => (Math.random() < 0.45 ? "spark" : "dot"),
  },
});

const randBetween = (min, max) => min + Math.random() * (max - min);

/**
 * Fullscreen, pointer-events:none particle layer. It never holds more than
 * `max` live nodes and removes every node on animationend (plus a timer
 * fallback), so OBS Browser Sources cannot accumulate DOM debris.
 */
export class ParticleField {
  constructor({ max = 90, reducedMotion = false, container = null } = {}) {
    this.max = Math.round(clamp(finiteNumber(max, 90), 8, 200));
    this.reducedMotion = Boolean(reducedMotion);
    this.container = container;
    this.layer = null;
    this.live = new Set();
  }

  get size() {
    return this.live.size;
  }

  mount() {
    if (typeof document === "undefined" || !document.body) return null;
    if (this.layer && this.layer.isConnected) return this.layer;
    const layer = document.createElement("div");
    layer.className = "tl-fx-layer";
    layer.dataset.tlFxLayer = "";
    layer.setAttribute("aria-hidden", "true");
    (this.container || document.body).append(layer);
    this.layer = layer;
    return layer;
  }

  /** @param {"likes"|"coins"|"follows"|"shares"|"viewers"} kind */
  burst(kind, { amount = 1 } = {}) {
    if (this.reducedMotion) return 0;
    const rule = FX_RULES[kind] ?? FX_RULES.likes;
    const layer = this.mount();
    if (!layer) return 0;

    const strength = clamp(finiteNumber(amount, 1), 0, 1_000_000);
    const wanted = Math.round(clamp(rule.min + Math.log10(1 + strength) * 2.4, rule.min, rule.max));
    const capacity = this.max - this.live.size;
    if (capacity <= 0) return 0;
    const count = Math.min(wanted, capacity);
    if (count <= 0) return 0;

    let spawned = 0;
    if (kind === "viewers" && count >= 2) {
      this._spawnHalo(layer);
      spawned += 1;
    }

    for (let i = 0; i < count - spawned; i++) {
      this._spawnParticle(layer, kind, rule, i, Math.max(1, count - spawned));
    }
    return count;
  }

  _track(node, cleanup) {
    this.live.add(node);
    const remove = () => this._remove(node, cleanup);
    node.addEventListener("animationend", remove, { once: true });
    const timer = setTimeout(remove, cleanup);
    node._tlCleanup = { timer, remove };
  }

  _spawnParticle(layer, kind, rule, index, total) {
    const node = document.createElement("span");
    node.className = `tl-particle tl-fx-${kind}`;
    const icon = rule.pick();
    node.innerHTML = FX_ICONS[icon] ?? FX_ICONS.spark;

    const spread = 8 + Math.random() * 84;
    // Even-ish horizontal distribution avoids clumps while staying organic.
    const x = clamp(spread + ((index / Math.max(1, total)) - 0.5) * 14, 3, 97);
    const size = randBetween(rule.size[0], rule.size[1]);
    const duration = randBetween(rule.duration[0], rule.duration[1]);
    const delay = Math.random() * 0.55;
    const drift = randBetween(rule.drift[0], rule.drift[1]) * (Math.random() < 0.5 ? -1 : 1);
    const rotation = randBetween(140, 420);
    const tint = rule.tints[Math.floor(Math.random() * rule.tints.length)];

    node.style.setProperty("--x", x.toFixed(2));
    node.style.setProperty("--size", `${size.toFixed(1)}px`);
    node.style.setProperty("--dur", `${duration.toFixed(2)}s`);
    node.style.setProperty("--delay", `${delay.toFixed(2)}s`);
    node.style.setProperty("--dx", `${drift.toFixed(1)}px`);
    node.style.setProperty("--rot", `${rotation.toFixed(0)}deg`);
    node.style.setProperty("--alpha", randBetween(rule.alpha[0], rule.alpha[1]).toFixed(2));
    node.style.color = tint;

    layer.append(node);
    this._track(node, Math.ceil((duration + delay + 0.35) * 1000));
  }

  _spawnHalo(layer) {
    const halo = document.createElement("span");
    halo.className = "tl-halo";
    layer.append(halo);
    this._track(halo, 1700);
  }

  _remove(node, cleanupMs) {
    if (!this.live.has(node)) return;
    this.live.delete(node);
    if (node._tlCleanup) clearTimeout(node._tlCleanup.timer);
    node.remove();
  }

  clear() {
    for (const node of [...this.live]) this._remove(node);
    this.live.clear();
    if (this.layer) this.layer.remove();
    this.layer = null;
  }
}
