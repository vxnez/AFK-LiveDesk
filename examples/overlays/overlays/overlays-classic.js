/**
 * Extra artwork for the classic alerts design. Everything here depends only on the kind of
 * event, never on the platform. overlays-classic.css hides these nodes in the other designs.
 */

const svg = (body, box = 48) =>
  `<svg viewBox="0 0 ${box} ${box}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="${box / 16}" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;
const solid = (d, cls = "") => `<path class="${cls}" d="${d}" fill="currentColor"/>`;
const line = (d, cls = "") => `<path class="${cls}" d="${d}"/>`;
const dot = (x, y, r, cls = "") => `<circle class="${cls}" cx="${x}" cy="${y}" r="${r}" fill="currentColor" stroke="none"/>`;
const STAR = "M24 7l5 10.6 11.6 1.4-8.6 8 2.3 11.5L24 32.8 13.7 38.5 16 27l-8.6-8L19 17.6z";
const smallStar = (x, y, s) =>
  `M${x} ${y - s}l${s * 0.3} ${s * 0.62} ${s * 0.68} ${s * 0.08}-${s * 0.5} ${s * 0.47} ${s * 0.13} ${s * 0.68}L${x} ${y + s * 0.52}l${-s * 0.61} ${s * 0.33} ${s * 0.13} ${-s * 0.68}-${s * 0.5} ${-s * 0.47} ${s * 0.68} ${-s * 0.08}z`;
const person = (x, y, s, cls) =>
  `<g class="${cls}">${dot(x, y, 6 * s)}${solid(`M${x - 10 * s} ${y + 22 * s}c0-${8 * s} ${4.5 * s}-${12 * s} ${10 * s}-${12 * s}s${10 * s} ${4 * s} ${10 * s} ${12 * s}z`)}</g>`;

const ART = {
  follow: svg(
    person(20, 15, 1.1, "cl-a") + `<g class="cl-b">${line("M37 15v12M31 21h12")}</g>`,
  ),
  gift: svg(
    `<g class="cl-a">${solid("M11 25h11v15H13a2 2 0 0 1-2-2zM26 25h11v13a2 2 0 0 1-2 2H26z")}</g>` +
      `<g class="cl-b">${solid("M9 17h13v5H9zM26 17h13v5H26z")}${line("M24 16c-3-7-11-8-11-3.5 0 3 5 3.5 11 3.5zM24 16c3-7 11-8 11-3.5 0 3-5 3.5-11 3.5z")}</g>`,
  ),
  share: svg(
    `<g class="cl-a">${line("M7 30h7M10 38h9M5 22h5")}</g>` +
      `<g class="cl-b">${solid("M42 7 13 19l11 5z")}${solid("M42 7 27 27l5 11z", "cl-dim")}</g>`,
  ),
  subscribe: svg(`<g class="cl-a">${solid(STAR)}</g><g class="cl-b">${line("M8 8l3 3M40 8l-3 3M24 41v2")}</g>`),
  resubscribe: svg(
    `<g class="cl-a">${line("M39 22A15 15 0 0 0 12 15M9 26a15 15 0 0 0 27 7")}${line("M11 7v9h9M37 41v-9h-9")}</g>` +
      `<g class="cl-b">${solid("M24 15c1 5 6 7 6 12a6 6 0 0 1-12 0c0-3 2-4 2.5-6.5 1.5 1 2 2 2 3 1.5-2.5 2-5 1.5-8.5z")}</g>`,
  ),
  giftSubscribe: svg(
    `<g class="cl-a">${solid(smallStar(24, 15, 10))}</g>` +
      `<g class="cl-b">${solid(smallStar(12, 34, 7))}</g><g class="cl-c">${solid(smallStar(36, 34, 7))}</g>`,
  ),
  bits: svg(
    `<g class="cl-a">${solid("M15 9h18l9 11-18 21L6 20z")}</g>` +
      `<g class="cl-b"><path d="M26 13l-8 12h6l-2 9 8-12h-6z" fill="var(--cl-tone)" stroke="var(--cl-tone)" stroke-width="1.5"/></g>`,
  ),
  raid: svg(person(10, 19, 0.7, "cl-b") + person(38, 19, 0.7, "cl-c") + person(24, 15, 1, "cl-a")),
};

const BITS = {
  heart: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 21s-9-5.6-9-12a5 5 0 0 1 9-3 5 5 0 0 1 9 3c0 6.4-9 12-9 12z"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>',
  confetti: '<svg viewBox="0 0 24 24"><rect x="7" y="3" width="10" height="18" rx="2" fill="currentColor"/></svg>',
  spark: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 1c1 6.5 4.5 10 11 11-6.5 1-10 4.5-11 11-1-6.5-4.5-10-11-11 6.5-1 10-4.5 11-11z"/></svg>',
  star: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2l3 6.6 7.2.8-5.4 4.9 1.5 7.1L12 17.8l-6.3 3.6 1.5-7.1L1.8 9.4 9 8.6z"/></svg>',
  plane: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M22 2 2 10l8 3zM22 2l-10 13 3 7z"/></svg>',
  streak: '<svg viewBox="0 0 48 8" preserveAspectRatio="none"><rect width="48" height="8" rx="4" fill="currentColor"/></svg>',
  ember: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2c2 7 8 9 8 14a8 8 0 0 1-16 0c0-4 3-6 4-9 1 2 2 3 2 5 2-3 2.5-6 2-10z"/></svg>',
  gem: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M7 3h10l6 7-11 12L1 10z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M14 1 4 14h6l-1 9 11-14h-7z"/></svg>',
  head: '<svg viewBox="0 0 24 24"><circle cx="12" cy="7" r="5" fill="currentColor"/><path fill="currentColor" d="M3 23c0-6 4-9 9-9s9 3 9 9z"/></svg>',
};

const KINDS = {
  follow: { bits: ["heart", "heart", "plus"], n: 12 },
  gift: { bits: ["confetti", "confetti", "spark", "confetti"], n: 22 },
  share: { bits: ["plane", "streak", "streak"], n: 9 },
  subscribe: { bits: ["spark", "star", "spark"], n: 12 },
  resubscribe: { bits: ["ember", "spark"], n: 12, kicker: "Renovación", thanks: "¡Gracias por seguir aquí!" },
  giftSubscribe: { bits: ["star"], n: 10, kicker: "Subs regaladas", thanks: "¡Gracias!" },
  bits: { bits: ["gem", "bolt", "gem"], n: 16 },
  raid: { bits: ["head", "streak", "head"], n: 18 },
};

const node = (tag, cls, html) => {
  const el = document.createElement(tag);
  el.className = cls;
  if (html) el.innerHTML = html;
  return el;
};
// Deterministic spread in [0, 1).
const spread = (i, k) => (((i + 1) * 0.618034 * k + k * 0.137) % 1 + 1) % 1;

function burst(kind) {
  const spec = KINDS[kind];
  const layer = node("div", "cl-fx");
  layer.setAttribute("aria-hidden", "true");
  layer.append(node("span", "cl-ring"), node("span", "cl-ring cl-ring-2"));
  for (let i = 0; i < spec.n; i++) {
    const shape = spec.bits[i % spec.bits.length];
    const bit = node("span", `cl-bit cl-${shape} cl-c${i % 3}`, BITS[shape]);
    const turn = (Math.PI * 2 * i) / spec.n + spread(i, 3) * 0.4;
    const reach = 70 + spread(i, 5) * 90;
    const vars = {
      "--dx": `${Math.round(Math.cos(turn) * reach)}px`,
      "--dy": `${Math.round(Math.sin(turn) * reach * 0.75)}px`,
      "--x": `${(spread(i, 7) * 100).toFixed(1)}%`,
      "--y": `${(spread(i, 11) * 100).toFixed(1)}%`,
      "--s": `${Math.round(12 + spread(i, 13) * 12)}px`,
      "--r": `${Math.round(spread(i, 17) * 540 - 270)}deg`,
      "--d": `${Math.round(spread(i, 19) * 700)}ms`,
    };
    for (const [k, v] of Object.entries(vars)) bit.style.setProperty(k, v);
    layer.append(bit);
  }
  return layer;
}

/** Adds the classic artwork to an alert card that is already built. */
export function decorateClassicAlert(el, { kind, kicker, thanks, genericArt }) {
  const key = KINDS[kind] ? kind : "gift";
  const spec = KINDS[key];
  el.dataset.cl = key;
  if (genericArt) el.dataset.clGeneric = "";

  const back = node("div", "cl-back");
  back.setAttribute("aria-hidden", "true");
  back.append(node("span", "cl-rays"), node("span", "cl-mark", ART[key]), node("span", "cl-sweep"));
  el.prepend(back, burst(key));

  const art = el.querySelector(".alert-art");
  const icon = node("span", "cl-icon", ART[key]);
  icon.setAttribute("aria-hidden", "true");
  art?.prepend(icon);

  const tag = el.querySelector(".alert-kicker");
  if (tag) tag.append(node("span", "cl-only cl-kicker"));
  if (tag) tag.lastChild.textContent = spec.kicker ?? kicker;
  const note = el.querySelector(".alert-thanks");
  if (note) {
    const copy = node("div", "cl-only cl-thanks");
    copy.textContent = spec.thanks ?? thanks;
    el.querySelector(".alert-content")?.append(copy);
  }
}

/** Keeps the thank-you line beside the event label. */
export function layoutClassicAlert(el) {
  const width = el.querySelector(".alert-kicker")?.offsetWidth || 0;
  el.style.setProperty("--cl-kw", width ? `${width + 10}px` : "0px");
}

/** Replaces the detail text in the classic design only. */
export function classicDetail(el, text) {
  const sub = el.querySelector(".sub");
  if (!sub) return;
  const base = node("span", "cl-base");
  base.textContent = sub.textContent;
  const copy = node("span", "cl-only");
  copy.textContent = text;
  sub.replaceChildren(base, copy);
}

/** Replays the burst when a gift combo grows. */
export function replayClassicBurst(el) {
  const old = el.querySelector(".cl-fx");
  if (old && el.dataset.cl) old.replaceWith(burst(el.dataset.cl));
}

const GOAL_ICONS = {
  likes: '<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7z"/>',
  diamonds: '<path d="M6 3h12l4 6-10 13L2 9zM11 3 8 9l4 13 4-13-3-6M2 9h20"/>',
  follows: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M19 8v6M22 11h-6"/><circle cx="9" cy="7" r="4"/>',
  shares: '<path d="M14.5 21.7a.5.5 0 0 0 .9 0l6.5-19a.5.5 0 0 0-.6-.6l-19 6.5a.5.5 0 0 0 0 .9l7.9 3.2a2 2 0 0 1 1.1 1.1zM21.9 2.1 10.9 13.1"/>',
  viewers: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  done: '<path d="M20 6 9 17l-5-5"/>',
};
const GOAL_DROPS = {
  likes: BITS.heart,
  diamonds: '<svg viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 4a6 6 0 1 1 0 12 6 6 0 0 1 0-12zm0 2.5a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z"/></svg>',
  follows: BITS.head,
  shares: BITS.plane,
  viewers: '<svg viewBox="0 0 24 24"><path fill="currentColor" fill-rule="evenodd" d="M12 5C5.5 5 1.5 12 1.5 12S5.5 19 12 19s10.5-7 10.5-7S18.5 5 12 5zm0 3a4 4 0 1 1 0 8 4 4 0 0 1 0-8zm0 2a2 2 0 1 0 0 4 2 2 0 0 0 0-4z"/></svg>',
};
const goalIcon = (key) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${GOAL_ICONS[key]}</svg>`;

const WAVE_GAP = 900;
const MAX_DROPS = 22;

/** Adds the classic goal icons and returns the progress effect shared by every design and metric. */
export function goalMotion(goal, metric) {
  const key = GOAL_DROPS[metric] ? metric : "likes";
  goal
    .querySelector(".goal-icon")
    .append(node("span", "cl-goal-icon cl-goal-metric", goalIcon(key)), node("span", "cl-goal-icon cl-goal-check", goalIcon("done")));
  const fill = goal.querySelector(".fill");
  // tl-fx-layer keeps the rain out of the dashboard's preview framing.
  const rain = node("div", "tl-fx-layer goal-rain");
  rain.setAttribute("aria-hidden", "true");
  document.body.prepend(rain);
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  still.addEventListener("change", () => still.matches && rain.replaceChildren());

  const replay = (name, ms) => {
    goal.classList.remove(name);
    void goal.offsetWidth;
    goal.classList.add(name);
    clearTimeout(timers[name]);
    timers[name] = setTimeout(() => goal.classList.remove(name), ms);
  };
  const timers = {};
  let lastHit = -Infinity;
  let lastWave = -Infinity;
  let pending = 0;
  let waveTimer = 0;

  const wave = (count) => {
    const root = document.documentElement.dataset;
    if (still.matches || root.optEffects === "false" || root.ovAnim === "none") return;
    const room = Math.min(count, MAX_DROPS - rain.children.length);
    // Each design lends its own bar color.
    const color = getComputedStyle(fill).backgroundColor;
    const scale = Math.min(1.3, Math.max(0.7, Math.min(innerWidth, innerHeight) / 900));
    const offset = Math.random();
    for (let i = 0; i < room; i++) {
      const drop = node("span", "goal-drop", GOAL_DROPS[key]);
      const time = 4.5 + Math.random() * 2;
      const delay = (i / room) * 1.4 + Math.random() * 0.3;
      drop.style.color = color;
      drop.style.setProperty("--x", `${(((offset + i * 0.618034) % 1) * 96 + 2).toFixed(1)}%`);
      drop.style.setProperty("--s", `${Math.round((14 + Math.random() * 14) * scale)}px`);
      drop.style.setProperty("--a", (0.35 + Math.random() * 0.3).toFixed(2));
      drop.style.setProperty("--dx", `${Math.round(Math.random() * 80 - 40)}px`);
      drop.style.setProperty("--t", `${time.toFixed(2)}s`);
      drop.style.setProperty("--d", `${delay.toFixed(2)}s`);
      rain.append(drop);
      setTimeout(() => drop.remove(), (time + delay) * 1000 + 100);
    }
  };
  const flush = () => {
    waveTimer = 0;
    lastWave = performance.now();
    wave(Math.min(8, 4 + Math.floor(Math.log10(Math.max(1, pending)) * 2)));
    pending = 0;
  };

  return (amount, completed) => {
    if (still.matches) return;
    const now = performance.now();
    if (completed || now - lastHit > 300) {
      lastHit = now;
      replay("goal-hit", 850);
    }
    if (completed) {
      replay("goal-won", 950);
      clearTimeout(waveTimer);
      waveTimer = 0;
      pending = 0;
      lastWave = now;
      wave(16);
      return;
    }
    // Bursts merge into at most one wave per gap.
    pending += amount;
    if (!waveTimer) waveTimer = setTimeout(flush, Math.max(80, WAVE_GAP - (now - lastWave)));
  };
}
