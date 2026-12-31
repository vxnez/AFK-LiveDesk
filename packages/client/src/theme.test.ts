import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  const text = await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8");
  return text.replace(/\r\n/g, "\n");
};

const APP_PAGES = ["examples/overlays/multichat.html"];

const LEGACY_SHIMS: [string, string][] = [
  ["examples/overlays/index.html", "inicio"],
  ["examples/overlays/actions.html", "alertas"],
  ["examples/overlays/media.html", "media"],
  ["examples/overlays/viewers.html", "inicio"],
  ["examples/overlays/overlays.html", "obs"],
  ["examples/overlays/settings.html", "config"],
];

const OVERLAY_PAGES = [
  "examples/overlays/overlays/actions.html",
  "examples/overlays/overlays/alerts.html",
  "examples/overlays/overlays/chat.html",
  "examples/overlays/overlays/goal.html",
  "examples/overlays/overlays/hud.html",
  "examples/overlays/overlays/leaderboard.html",
  "examples/overlays/overlays/poll.html",
  "examples/overlays/overlays/timer.html",
  "examples/overlays/overlays/wheel.html",
];

const SNIPPET_MARKERS = [
  'localStorage.getItem("afklivedesk.theme")',
  "t.charCodeAt(0) === 123 || t.charCodeAt(0) === 34",
  "t.theme || t.mode || t.name",
  'document.documentElement.dataset.scheme = t === "light" || t === "paper" ? "light" : "dark"',
];

const LEGACY_BRIGHT_COLORS = [
  "#7c5cff",
  "#ff4f8b",
  "#ffd166",
  "#ff6b6b",
  "#9dff9d",
  "#22c55e",
  "#eab308",
  "#ef4444",
  "#fca5a5",
  "#6d8bf2",
  "#1b1e24",
  "#ff2d55",
  "#9146ff",
  "#53fc18",
  "#ff0033",
  "#d4b87c",
  "#d38aa4",
  "#89b7c7",
  // #72b892, #c75b68 and #c9a15a are intentionally restored as fixed glass status accents.
  "#a79ccb",
  "#f0abfc",
  "#5ee7ff",
  "#86efac",
  "#ff6b9d",
  "#67e8f9",
  "#ff7ad9",
  "#7fdcff",
];

type NormalizeTheme = (value: unknown) => string;

const loadNormalizeTheme = async (): Promise<NormalizeTheme> => {
  const shell = await readRepoFile("examples/overlays/app/shell.js");
  const start = shell.indexOf("export function normalizeTheme");
  const end = shell.indexOf("export function getTheme");
  if (start < 0 || end <= start) throw new Error("normalizeTheme not found in shell.js");
  const code = shell.slice(start, end).replace("export function normalizeTheme", "function normalizeTheme");
  return new Function(
    `const THEMES = ["light", "dark", "paper", "midnight", "forest", "ember", "contrast"];\n${code}; return normalizeTheme;`,
  )() as NormalizeTheme;
};

const luminance = (hex: string): number => {
  const raw = hex.replace("#", "");
  const full =
    raw.length === 3
      ? raw
          .split("")
          .map((c) => c + c)
          .join("")
      : raw;
  const channels = [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255);
  const linear = channels.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (linear[0] ?? 0) + 0.7152 * (linear[1] ?? 0) + 0.0722 * (linear[2] ?? 0);
};

const contrast = (foreground: string, background: string): number => {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
};

describe("Theme resolution", () => {
  it("resolves named themes with legacy migration and Nocturno as fallback", async () => {
    const normalize = await loadNormalizeTheme();
    expect(normalize(undefined)).toBe("dark");
    expect(normalize(null)).toBe("dark");
    expect(normalize("")).toBe("dark");
    expect(normalize("light")).toBe("light");
    expect(normalize("dark")).toBe("dark");
    expect(normalize("  DARK  ")).toBe("dark");
    expect(normalize("system")).toBe("dark");
    expect(normalize("unknown")).toBe("dark");
    expect(normalize("oscuro")).toBe("dark");
    expect(normalize("night")).toBe("dark");
    expect(normalize('"dark"')).toBe("dark");
    expect(normalize('{"theme":"dark"}')).toBe("dark");
    expect(normalize('{"mode":"oscuro"}')).toBe("dark");
    expect(normalize('{"name":"system"}')).toBe("dark");
    expect(normalize('{"theme":')).toBe("dark");
    expect(normalize({ theme: "dark" })).toBe("dark");
    expect(normalize({ mode: "night" })).toBe("dark");
    expect(normalize({ name: "light" })).toBe("light");
    expect(normalize({ theme: "system" })).toBe("dark");
    expect(normalize(42)).toBe("dark");
    expect(normalize("forest")).toBe("forest");
    expect(normalize("paper")).toBe("paper");
    expect(normalize("midnight")).toBe("midnight");
    expect(normalize("ember")).toBe("ember");
    expect(normalize("contrast")).toBe("contrast");
    expect(normalize({ theme: "forest" })).toBe("forest");
  });

  it("keeps the named-theme API, deterministic events and no OS preference branch", async () => {
    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).toContain(
      'const THEMES = ["light", "dark", "paper", "midnight", "forest", "ember", "contrast"];',
    );
    expect(shell).toContain("if (!THEMES.includes(theme))");
    expect(shell).toContain("throw new Error(`Unknown theme: ${theme}`);");
    expect(shell).toContain("normalizeTheme(theme)");
    expect(shell).toContain("if (raw != null && raw !== theme)");
    expect(shell).toContain("writeStore(THEME_KEY, theme)");
    expect(shell).toContain('new CustomEvent("afklivedesk:theme"');
    expect(shell).toContain('new CustomEvent("afklivedesk:theme-resolved"');
    expect(shell).toContain('for (const name of ["bg", "surface", "text", "muted", "faint", "icon", "accent", "focus", "live", "danger"])');
    expect(shell).not.toContain("prefers-color-scheme");
  });
});

describe("Deterministic page bootstraps and poll options", () => {
  it("sets data-theme before CSS on every app page and keeps overlays theme-independent", async () => {
    for (const page of APP_PAGES) {
      const html = await readRepoFile(page);
      for (const marker of SNIPPET_MARKERS) expect(html, page).toContain(marker);
      expect(html, page).not.toContain('data-theme="system"');
      expect(html, page).not.toContain("prefers-color-scheme");
    }
    for (const page of OVERLAY_PAGES) {
      const html = await readRepoFile(page);
      expect(html, page).not.toContain("afklivedesk.theme");
      expect(html, page).not.toContain("dataset.theme");
      expect(html, page).not.toContain("data-theme");
      expect(html, page).not.toContain("afklivedesk:theme");
      expect(html, page).not.toContain("prefers-color-scheme");
    }
  });

  it("keeps legacy page URLs as noindex redirect shims that preserve the query string", async () => {
    for (const [page, view] of LEGACY_SHIMS) {
      const html = await readRepoFile(page);
      expect(html, page).toContain('<html lang="es-MX">');
      expect(html, page).toContain('<meta name="robots" content="noindex" />');
      expect(html, page).toContain(
        `window.location.replace("multichat.html" + window.location.search + "#${view}");`,
      );
      expect(html, page).toContain(`<a href="multichat.html#${view}">AFK Live Desk</a>`);
      expect(html, page).not.toContain("<style");
      expect(html, page).not.toContain("stylesheet");
      expect(html, page).not.toContain("<script src");
      expect(html, page).not.toContain("afklivedesk.theme");
    }
  });

  it("offers Light/Dark only in the app and keeps poll overlays on a fixed neutral surface", async () => {
    const multichatHtml = await readRepoFile("examples/overlays/multichat.html");
    expect(multichatHtml).toContain('<html lang="es" data-accent="slate">');
    expect(multichatHtml).toContain('id="theme-segmented"');
    expect(multichatHtml).toContain('<span class="label">Tema</span>');
    expect(multichatHtml).toContain('data-theme-choice="light" aria-pressed="false">Claro</button>');
    expect(multichatHtml).toContain('data-theme-choice="dark" aria-pressed="true">Oscuro</button>');
    expect(multichatHtml).not.toContain('data-theme-choice="system"');
    expect(multichatHtml).toContain('<span class="label">Acento</span>');
    expect(multichatHtml).toContain('data-theme-choice="forest"');
    expect(multichatHtml).toContain('data-accent="copper"');
    expect(multichatHtml).toMatch(/class="swatch slate is-active"[^>]*data-accent="slate"/);
    expect(multichatHtml).toContain('id="pad-color" type="color" value="#334155"');
    expect(multichatHtml).not.toContain("#6d8bf2");

    const multichatJs = await readRepoFile("examples/overlays/app/multichat.js");
    const pollSchema = multichatJs.slice(
      multichatJs.indexOf('label: "Encuesta"'),
      multichatJs.indexOf('id: "wheel"'),
    );
    expect(pollSchema).not.toContain('key: "theme"');
    expect(pollSchema).not.toContain("Claro");
    expect(pollSchema).not.toContain("Oscuro");
    expect(pollSchema).not.toContain('"system"');
    expect(multichatJs).toContain('placeholder: "#334155"');
    expect(multichatJs).toContain("accent,");
    expect(multichatJs).toContain("document.documentElement.dataset.accent = accent");
    expect(multichatJs).toContain(
      'const WHEEL_PALETTE = ["#334155", "#475569", "#64748b", "#1e293b", "#475569", "#64748b"];',
    );
    expect(multichatJs).not.toContain("#7c5cff");
    expect(multichatJs).not.toContain('placeholder: "#6d8bf2"');

    const overlaysHtml = await readRepoFile("examples/overlays/overlays.html");
    expect(overlaysHtml).not.toContain('key: "theme"');
    expect(overlaysHtml).not.toContain('param: "theme"');
    expect(overlaysHtml).not.toContain('desc: "Light by default; Dark optional."');
    expect(overlaysHtml).not.toContain('["dark", "Dark"]');
    expect(overlaysHtml).not.toContain("like #334155");
    expect(multichatHtml).toContain("neutra fija que no cambia con el tema Claro/Oscuro de la app");
    expect(multichatHtml).toContain('id="ov-accent" type="color" value="#334155"');
    expect(multichatHtml).toContain('id="ov-background-color" type="color" value="#121216"');
  });
});

describe("App token system", () => {
  it("keeps Nocturno default, optional Light overrides, legacy aliases and accessible accents", async () => {
    const css = await readRepoFile("examples/overlays/app/app.css");
    expect(css).toContain(':root,\n:root[data-theme="light"]');
    expect(css).toContain(':root[data-theme="dark"]');
    for (const declaration of [
      "--color-action: #165c63;",
      "--color-action-hover: #12484e;",
      "--color-action-active: #0e3c42;",
      "--color-on-action: #ffffff;",
      "--color-bg: #f5f7fa;",
      "--color-bg-elevated: #eef2f6;",
      "--color-workspace: #eef2f6;",
      "--color-surface: #ffffff;",
      "--color-surface-raised: #f8fafc;",
      "--color-surface-field: #ffffff;",
      "--color-border: #d3dbe5;",
      "--color-border-strong: #7c8a9c;",
      "--color-text: #0f172a;",
      "--color-text-muted: #445165;",
      "--color-text-faint: #5c6878;",
      "--color-icon: #334155;",
      "--color-icon-muted: #475569;",
      "--color-focus-ring: #165c63;",
      "--color-accent: #165c63;",
      "--color-accent-strong: #12484e;",
      "--color-accent-soft: #e3f1f2;",
      "--color-status-warning: #8a4b0f;",
      "--color-status-warning-container: #fffbeb;",
      "--color-status-success: #166534;",
      "--color-status-success-container: #f0fdf4;",
      "--color-status-danger: #b42318;",
      "--color-status-danger-container: #fef2f2;",
      "--color-status-live: #b42318;",
      "--color-swatch-slate: #165c63;",
      "--color-action: #85ced1;",
      "--color-action-hover: #a5dde0;",
      "--color-action-active: #6abcc2;",
      "--color-on-action: #082629;",
      "--color-bg: #0f1216;",
      "--color-bg-elevated: #14191f;",
      "--color-workspace: #14191f;",
      "--color-surface: #1a2028;",
      "--color-surface-raised: #222a34;",
      "--color-surface-field: #11161c;",
      "--color-border: #2b3542;",
      "--color-border-strong: #6b7a8d;",
      "--color-text: #eef2f7;",
      "--color-text-muted: #a9b5c4;",
      "--color-text-faint: #8f9caf;",
      "--color-icon: #aeb9c8;",
      "--color-icon-muted: #8f9caf;",
      "--color-focus-ring: #85ced1;",
      "--color-accent: #85ced1;",
      "--color-accent-strong: #a5dde0;",
      "--color-accent-soft: rgba(133, 206, 209, 0.14);",
      "--color-status-warning: #e6c06a;",
      "--color-status-warning-container: #332a17;",
      "--color-status-success: #7bd3a0;",
      "--color-status-success-container: #172b20;",
      "--color-status-danger: #ff9a9a;",
      "--color-status-danger-container: #331d1f;",
      "--color-status-live: #ff9a9a;",
      "--color-platform-tiktok: #cbd5e1;",
      "--color-swatch-slate: #85ced1;",
    ]) {
      expect(css).toContain(declaration);
    }
    for (const alias of [
      "--bg: var(--color-bg);",
      "--surface: var(--color-surface);",
      "--line: var(--color-border);",
      "--text: var(--color-text);",
      "--muted: var(--color-text-muted);",
      "--icon: var(--color-icon);",
      "--accent: var(--color-accent);",
      "--accent-btn: var(--color-action);",
      "--accent-btn-hover: var(--color-action-hover);",
      "--accent-text: var(--color-on-action);",
      "--accent-soft: var(--color-accent-soft);",
      "--focus: var(--color-focus-ring);",
    ]) {
      expect(css).toContain(alias);
    }
    expect(css).toContain("--button-primary-border: color-mix(in srgb, var(--color-accent) 30%, transparent);");
    expect(css).toContain("--button-secondary-focus: var(--color-focus-ring);");
    expect(css).toContain("--input-primary-focus: var(--color-focus-ring);");
    expect(css).not.toContain("prefers-color-scheme");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).toContain(
      "This file contains no palette declarations, no @font-face and no theme overrides.",
    );
    expect(multichatCss).not.toMatch(/@font-face\s*\{/);
    expect(multichatCss).not.toContain(':root,\n:root[data-theme');
    expect(multichatCss).not.toMatch(/--color-(?:bg|surface|text|border|accent|action|icon):/);
    expect(multichatCss).not.toContain("prefers-color-scheme");
    expect(multichatCss).toContain(".swatch.is-active");
    expect(multichatCss).toContain("border-color: var(--color-accent);");
    expect(multichatCss).toContain("box-shadow: 0 0 0 2px var(--bg);");
    expect(multichatCss).toContain("fill: var(--icon);");
    expect(multichatCss).toContain("stroke: var(--icon);");
  });

  it("meets WCAG AA contrast on app and overlay text/control pairs", () => {
    const pairs: [string, string, string][] = [
      ["light text", "#0f172a", "#f5f7fa"],
      ["light muted", "#445165", "#f5f7fa"],
      ["light muted surface", "#445165", "#ffffff"],
      ["light faint bg", "#5c6878", "#f5f7fa"],
      ["light faint surface", "#5c6878", "#ffffff"],
      ["light faint raised", "#5c6878", "#f8fafc"],
      ["light icon", "#334155", "#f5f7fa"],
      ["light action link", "#165c63", "#f5f7fa"],
      ["light action label", "#ffffff", "#165c63"],
      ["light accent surface", "#165c63", "#ffffff"],
      ["light warning", "#8a4b0f", "#fffbeb"],
      ["light warning ink", "#78350f", "#fffbeb"],
      ["light success", "#166534", "#f0fdf4"],
      ["light danger", "#b42318", "#fef2f2"],
      ["light live", "#b42318", "#f5f7fa"],
      ["dark text", "#eef2f7", "#0f1216"],
      ["dark muted bg", "#a9b5c4", "#0f1216"],
      ["dark muted surface", "#a9b5c4", "#1a2028"],
      ["dark faint bg", "#8f9caf", "#0f1216"],
      ["dark faint surface", "#8f9caf", "#1a2028"],
      ["dark faint raised", "#8f9caf", "#222a34"],
      ["dark icon", "#aeb9c8", "#0f1216"],
      ["dark info bg", "#85ced1", "#0f1216"],
      ["dark info surface", "#85ced1", "#1a2028"],
      ["dark action label", "#082629", "#85ced1"],
      ["dark warning", "#e6c06a", "#332a17"],
      ["dark warning ink", "#f0d08a", "#332a17"],
      ["dark success", "#7bd3a0", "#172b20"],
      ["dark danger", "#ff9a9a", "#331d1f"],
      ["dark live", "#ff9a9a", "#1a2028"],
      ["overlay light success", "#166534", "#ffffff"],
      ["overlay dark success", "#86c9a4", "#0f1115"],
      ["overlay dark danger", "#e69a9a", "#0f1115"],
      ["overlay dark warning", "#e0b252", "#0f1115"],
    ];
    for (const [label, foreground, background] of pairs) {
      expect(contrast(foreground, background), label).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Soft-focus desktop styling and neutral overlays", () => {
  it("keeps ambient glows in the app and only functional gradients in overlays", async () => {
    const plainFiles = [
      "examples/overlays/overlays/overlays-theme.css",
      "examples/overlays/overlays/alerts.html",
      "examples/overlays/overlays/chat.html",
      "examples/overlays/overlays/goal.html",
      "examples/overlays/overlays/leaderboard.html",
      "examples/overlays/overlays/poll.html",
      "examples/overlays/overlays/timer.html",
      "examples/overlays/overlays/wheel.html",
      "examples/overlays/overlays/actions.html",
    ];
    for (const file of plainFiles) {
      const text = await readRepoFile(file);
      expect(text, file).not.toMatch(/(?:linear|radial|conic|repeating-conic)-gradient\(/);
    }

    const appCss = await readRepoFile("examples/overlays/app/app.css");
    expect(appCss).toContain("radial-gradient(ellipse at 16% 8%");
    expect(appCss).toContain("radial-gradient(ellipse at 82% 86%");
    expect(appCss).toContain("backdrop-filter: blur(var(--blur-sm)) saturate(140%);");
    expect(appCss).toContain("backdrop-filter: blur(var(--blur-md)) saturate(150%);");
    expect(appCss).not.toContain("radial-gradient(ellipse at 14% 6%");
    const cardRule = appCss.slice(appCss.indexOf(".card {"), appCss.indexOf("}", appCss.indexOf(".card {")));
    expect(cardRule).not.toContain("backdrop-filter");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).toContain("linear-gradient(90deg, var(--color-surface-raised)");
    expect(multichatCss).toContain("repeating-conic-gradient(var(--color-checker-1) 0% 25%");
    expect(multichatCss).toContain("backdrop-filter: blur(var(--blur-md)) saturate(140%);");
    expect(multichatCss).not.toContain("radial-gradient");

    const overlaysShim = await readRepoFile("examples/overlays/overlays.html");
    expect(overlaysShim).not.toMatch(/(?:linear|radial|conic|repeating-conic)-gradient\(/);

    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    const hudGradients = hud.match(/(?:linear|radial|conic|repeating-conic)-gradient\(/g) ?? [];
    expect(hudGradients).toEqual(["linear-gradient(", "linear-gradient("]);
    expect(hud).toContain("mask-image: linear-gradient(to bottom, transparent 0%, #000 12%, #000 100%);");
    expect(hud).not.toContain("radial-gradient");
  });

  it("removes old bright palette values from the theme surface", async () => {
    const files = [
      ...APP_PAGES,
      ...OVERLAY_PAGES,
      ...LEGACY_SHIMS.map(([page]) => page),
      "examples/overlays/app/app.css",
      "examples/overlays/app/multichat.css",
      "examples/overlays/app/multichat.js",
      "examples/overlays/app/library.js",
      "examples/overlays/app/media.js",
      "examples/overlays/app/record.js",
      "examples/overlays/app/update-notice.js",
      "examples/overlays/app/shell.js",
      "examples/overlays/overlays/overlays-theme.css",
      "apps/tauri-desktop/web/index.html",
    ];
    for (const file of files) {
      const text = (await readRepoFile(file)).toLowerCase();
      for (const color of LEGACY_BRIGHT_COLORS) {
        expect(text, `${file} contains ${color}`).not.toContain(color);
      }
    }
  });
});

describe("Theme-aware icon polarity and media fallbacks", () => {
  it("maps SVG icons through --icon/currentColor and neutral media fallbacks", async () => {
    const appCss = await readRepoFile("examples/overlays/app/app.css");
    expect(appCss).toContain("--icon: var(--color-icon);");
    expect(appCss).toContain("--color-icon: #334155;");
    expect(appCss).toContain("--color-icon: #aeb9c8;");
    expect(appCss).toContain("%23334155");
    expect(appCss).toContain("%23aeb9c8");

    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).toContain('stroke: "currentColor"');

    const themeCss = await readRepoFile("examples/overlays/overlays/overlays-theme.css");
    expect(themeCss).toContain("--studio-icon: #cbd5e1;");
    expect(themeCss).not.toContain("--studio-icon: #334155;");
    expect(themeCss).toContain("--glass-icon: var(--studio-icon);");

    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(hud).toContain("--icon: #cbd5e1;");
    expect(hud).not.toContain("--icon: #334155;");
    expect(hud).toContain("stroke: var(--icon);");
    expect(hud).toContain("fill: currentColor;");
    expect(hud).toContain('tiktok: "var(--tiktok)"');
    expect(hud).toContain('twitch: "var(--twitch)"');

    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    expect(fx).toContain("fill=\"currentColor\"");
    expect(fx).not.toContain("rgba(0,0,0");
    expect(fx).not.toContain("rgba(0, 0, 0");

    const library = await readRepoFile("examples/overlays/app/library.js");
    expect(library).toContain('accent: read("--accent", "#165c63")');
    expect(library).toContain('faint: read("--border", "#d3dbe5")');
    expect(library).toContain('text: read("--text", "#0f172a")');
  });
});

describe("Shared overlay theme and standalone overlays", () => {
  it("uses parametric overlay appearance tokens with a fixed neutral glass surface", async () => {
    const css = await readRepoFile("examples/overlays/overlays/overlays-theme.css");

    // Parametric --ov-* tokens with defaults
    for (const declaration of [
      "--ov-opacity: 1;",
      "--ov-translucent-surface: 0.86;",
      "--ov-transparent-bg: 1;",
      "--ov-glass-blur: 20px;",
      "--ov-border-radius: 16px;",
      "--ov-border-opacity: 0.14;",
      "--ov-shadow-intensity: 0.12;",
      "--ov-density: 1;",
      "--ov-font-scale: 1;",
      "--ov-accent-tone: #334155;",
      "--ov-background-color: #121216;",
      "--ov-surface-color: #121216;",
      "--ov-text-color: #f2f4f7;",
      "--ov-muted-text-color: #abb2bd;",
      "--ov-border-color: #ffffff;",
      "--ov-background-transparency: 0;",
    ]) {
      expect(css).toContain(declaration);
    }

    // Studio tokens derived from parametric --ov-* tokens (fixed neutral glass, no Light/Dark flip)
    for (const declaration of [
      "--studio-surface: color-mix(in srgb, var(--ov-surface-color) calc(var(--ov-translucent-surface) * 100%), transparent);",
      "--studio-surface-strong: color-mix(in srgb, var(--ov-surface-color) calc((var(--ov-translucent-surface) + 0.08) * 100%), transparent);",
      "--studio-border: color-mix(in srgb, var(--ov-border-color) calc(var(--ov-border-opacity) * 100%), transparent);",
      "--studio-text: var(--ov-text-color);",
      "--studio-muted: color-mix(in srgb, var(--ov-muted-text-color) 68%, transparent);",
      "--studio-faint: color-mix(in srgb, var(--ov-muted-text-color) 44%, transparent);",
      "--studio-icon: #cbd5e1;",
      "--studio-on-accent: #0e0f13;",
      "--glass-bg: var(--studio-surface);",
      "--glass-bg-solid: #0e0f13;",
      "--glass-gold: var(--ov-accent-tone);",
      "--glass-pink: var(--ov-accent-tone);",
      "--glass-cyan: var(--ov-accent-tone);",
      "--glass-green: #72b892;",
      "--glass-red: #c75b68;",
      "--glass-amber: #c9a15a;",
      "--glass-violet: var(--ov-accent-tone);",
      "--glass-saturate: 150%;",
    ]) {
      expect(css).toContain(declaration);
    }

    // No dynamic Light/Dark switching in overlays
    expect(css).not.toContain("data-theme");
    expect(css).not.toContain("prefers-color-scheme");

    // Transparent background support
    expect(css).toContain(':root[data-ov-transparent="true"]');
    expect(css).toContain("--glass-bg-solid: transparent;");

    // Parametric radius, shadows, spacing
    expect(css).toContain("--radius-sm: calc(10px * var(--ov-density));");
    expect(css).toContain("--glass-shadow:");
    expect(css).toContain("calc(2.17 * var(--ov-shadow-intensity))");
    expect(css).toContain("calc(1.5 * var(--ov-shadow-intensity))");
    expect(css).toContain("--safe-top: calc(16px * var(--ov-density));");

    // Layout slots use parametric density
    expect(css).toContain("--layout-goal-width: calc(100vw - var(--safe-left) - var(--safe-right));");
    expect(css).toContain("calc(560px * var(--ov-density))");

    // No radial gradients or prefers-color-scheme in parametric system
    expect(css).not.toContain("radial-gradient");
    expect(css).not.toContain("prefers-color-scheme");
  });

  it("uses tokens in alerts, goal, chat and leaderboard overlays", async () => {
    const alerts = await readRepoFile("examples/overlays/overlays/alerts.html");
    expect(alerts).not.toContain("tl-spec-flash");
    expect(alerts).not.toContain("#1b1e24");
    expect(alerts).toContain("--studio-alert-accent: var(--glass-gold);");
    expect(alerts).toContain("color: var(--studio-on-accent);");
    expect(alerts).toContain("background: var(--studio-alert-accent);");
    expect(alerts).not.toMatch(/(?:linear|radial|conic)-gradient\(/);

    const goal = await readRepoFile("examples/overlays/overlays/goal.html");
    expect(goal).not.toContain("goalColorAt(");
    expect(goal).not.toContain("hexToRgba(");
    expect(goal).toContain("--goal-color: var(--glass-red);");
    expect(goal).toContain('const color = done ? "var(--glass-green)" : "var(--glass-red)";');
    expect(goal).toContain("color-mix(in srgb, ${barColor} 40%, transparent)");
    expect(goal).toContain("platformEffectColors");
    expect(goal).toContain("spawnBubbles");

    const chat = await readRepoFile("examples/overlays/overlays/chat.html");
    expect(chat).toContain(
      "color: color-mix(in srgb, var(--user-color, var(--glass-cyan)) 35%, var(--studio-text));",
    );
    expect(chat).toContain("color: var(--glass-gold);");

    const leaderboard = await readRepoFile("examples/overlays/overlays/leaderboard.html");
    expect(leaderboard).toContain(
      "color: color-mix(in srgb, var(--user-color, var(--glass-cyan)) 35%, var(--studio-text));",
    );
    expect(leaderboard).toContain('const rgb = rank < prevRank ? "100, 116, 139" : "146, 64, 14";');
    expect(leaderboard).not.toContain("125, 211, 252");
    expect(leaderboard).not.toContain("251, 146, 60");
  });

  it("keeps HUD, poll, timer, wheel and the OBS actions player on fixed neutral surfaces", async () => {
    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(hud).toContain("color-scheme: dark;");
    expect(hud).toContain("--text: #e5e9f0;");
    expect(hud).toContain("--icon: #cbd5e1;");
    expect(hud).toContain("--bg: rgba(15, 17, 21, var(--hud-opacity, 0.86));");
    expect(hud).toContain("--surface: rgba(30, 37, 48, 0.94);");
    expect(hud).toContain("background: var(--surface);\n        color: var(--text);\n        border: 1px solid var(--line-strong);");
    expect(hud).toContain("background: var(--faint);");
    expect(hud).toContain("background: var(--bg);");
    expect(hud).not.toContain("data-theme");
    expect(hud).not.toContain("afklivedesk:theme");
    expect(hud).not.toContain("rgba(10, 12, 20");

    const poll = await readRepoFile("examples/overlays/overlays/poll.html");
    expect(poll).toContain("fixed neutral glass surface");
    expect(poll).toContain("&accent=#334155 bar color");
    expect(poll).toContain("&scale=100");
    expect(poll).toContain("&place=bottom");
    expect(poll).toContain("import { parseOverlayAppearanceFromUrl, applyOverlayAppearance, syncOverlayAppearanceFromServer, listenForAppearancePostMessage } from");
    expect(poll).toContain("const appearance = parseOverlayAppearanceFromUrl(params);");
    expect(poll).toContain("applyOverlayAppearance(document.documentElement, appearance);");
    expect(poll).toContain("syncOverlayAppearanceFromServer((newAppearance)");
    expect(poll).toContain("listenForAppearancePostMessage((newAppearance)");
    expect(poll).toContain("--accent: var(--ov-accent-tone);");
    expect(poll).toContain("--success: #86c9a4;");
    expect(poll).toContain("--danger: #e69a9a;");
    expect(poll).toContain("--card: var(--studio-surface);");
    expect(poll).toContain("--text: var(--studio-text);");
    expect(poll).toContain("--muted: var(--studio-muted);");
    expect(poll).toContain("--track: rgba(226, 232, 240, 0.16);");
    expect(poll).toContain("background: transparent !important;");
    expect(poll).toContain('data-place="center"');
    expect(poll).not.toContain("color-scheme: dark;");
    expect(poll).not.toContain("--success: #166534;");
    expect(poll).not.toContain("--danger: #991b1b;");
    expect(poll).not.toContain("&theme=dark");
    expect(poll).not.toContain("data-theme");
    expect(poll).not.toContain("lighten(");
    expect(poll).not.toContain("--accent-2");
    expect(poll).not.toContain("bar gradient start");

    const timer = await readRepoFile("examples/overlays/overlays/timer.html");
    for (const declaration of [
      "--card: rgba(15, 17, 21, 0.82);",
      "--text: #e5e9f0;",
      "--label: #e0b252;",
      "--danger: #e69a9a;",
      "--toast: #86c9a4;",
      "--shadow: 0 8px 30px rgba(0, 0, 0, 0.35);",
    ]) {
      expect(timer).toContain(declaration);
    }
    expect(timer).not.toContain("--card: rgba(255, 255, 255, 0.92);");
    expect(timer).not.toContain("--text: #0f172a;");
    expect(timer).not.toContain("data-theme");
    expect(timer).toContain("color: var(--text);");
    expect(timer).toContain("background: var(--card);");
    expect(timer).toContain("box-shadow: var(--shadow);");
    expect(timer).toContain("text-shadow: none;");

    const wheel = await readRepoFile("examples/overlays/overlays/wheel.html");
    expect(wheel).toContain("--accent: var(--ov-accent-tone);");
    expect(wheel).toContain("--text: var(--studio-text);");
    expect(wheel).toContain("--segment-stroke: var(--studio-border-strong);");
    expect(wheel).toContain("background: transparent !important;");
    expect(wheel).toContain("transform: translate(-50%, -50%);");
    expect(wheel).not.toContain("color-scheme: dark;");
    expect(wheel).not.toContain("inset: 16px auto auto 16px;");
    expect(wheel).not.toContain("data-theme");
    expect(wheel).not.toContain("--text: #0f172a;");
    expect(wheel).not.toContain("--segment-stroke: rgba(15, 23, 42, 0.22);");
    expect(wheel).toContain("function labelInk(hex)");
    expect(wheel).toContain('getPropertyValue("--segment-stroke")');
    expect(wheel).toContain("import { parseOverlayAppearanceFromUrl, applyOverlayAppearance, syncOverlayAppearanceFromServer, listenForAppearancePostMessage } from");
    expect(wheel).toContain("const appearance = parseOverlayAppearanceFromUrl(params);");
    expect(wheel).toContain("applyOverlayAppearance(document.documentElement, appearance);");
    expect(wheel).toContain("syncOverlayAppearanceFromServer((newAppearance)");
    expect(wheel).toContain("listenForAppearancePostMessage((newAppearance)");
    expect(wheel).not.toContain('window.addEventListener("afklivedesk:theme"');
    expect(wheel).toContain(
      'const PALETTE = ["#334155", "#475569", "#64748b", "#1e293b", "#64748b", "#334155"];',
    );

    const actions = await readRepoFile("examples/overlays/overlays/actions.html");
    expect(actions).toContain("Fixed neutral contrast over arbitrary OBS media");
    expect(actions).toContain("background: rgba(15, 17, 21, 0.88);");
    expect(actions).toContain("background: rgba(15, 17, 21, 0.78);");
    expect(actions).not.toContain("color: #fff;");
  });

  it("keeps neutral palettes and explicit status colors in overlays-fx.js", async () => {
    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    const paletteStart = fx.indexOf("export const USER_PALETTE");
    const paletteEnd = fx.indexOf("/** FNV-1a");
    expect(paletteStart).toBeGreaterThanOrEqual(0);
    expect(paletteEnd).toBeGreaterThan(paletteStart);
    const palette = fx.slice(paletteStart, paletteEnd).match(/#[0-9a-f]{6}/gi) ?? [];
    expect(palette.length).toBe(24);
    for (const color of palette) {
      expect(["#334155", "#475569", "#64748b", "#94a3b8", "#1e293b"], color).toContain(
        color.toLowerCase(),
      );
    }
    expect(fx).toContain('start: "#991b1b"');
    expect(fx).toContain('middle: "#92400e"');
    expect(fx).toContain('end: "#166534"');
    expect(fx).toContain("Restrained slate palette");
    expect(fx).not.toContain("Tailwind-300-ish");
  });
});

describe("2026 glass UI upgrade", () => {
  it("organizes the dashboard sidebar around live-streaming workflows", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    for (const category of ["escena", "audiencia", "estudio", "ajustes"]) {
      expect(html).toContain(`data-cat="${category}"`);
      expect(html).toContain(`aria-controls="nav-cat-${category}"`);
    }
    for (const label of ["Escena", "Audiencia", "Estudio", "Ajustes"]) {
      expect(html).toContain(`<span class="nav-cat-label">${label}</span>`);
    }
    expect(html).not.toContain("Escena y contenido");
    expect(html).not.toContain('<span class="nav-cat-label">Actualizaciones</span>');
    expect(html).not.toContain('data-cat="updates"');
    expect(html).not.toContain("data-cat-view");
    expect(html).toContain('class="nav-item nav-item-standalone is-active"');
    expect(html.indexOf('data-view="inicio"')).toBeLessThan(html.indexOf('data-cat="escena"'));
    expect(html.indexOf('data-view="inicio"')).toBeLessThan(html.indexOf('data-cat="'));
    expect(html.indexOf('data-view="config"')).toBeLessThan(html.indexOf('data-view="updates"'));
    const categories = [...html.matchAll(/data-cat="([^"]+)"/g)].map((match) => match[1]);
    expect(categories).toEqual(["escena", "audiencia", "estudio", "ajustes"]);
  });

  it("keeps card stacks stretched and checkbox switches isolated from button switches", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const css = await readRepoFile("examples/overlays/app/multichat.css");
    expect(html).not.toContain('<span class="switch">');
    expect(css).toContain(".switch-field");
    expect(css).not.toMatch(/(^|\n)\.switch\s*\{/);
    expect(css).toMatch(/\.stack\s*\{[^}]*align-items:\s*stretch;/s);
    expect(css).toContain("input:not([type])");
  });

  it("removes redirect-only configuration stubs from the dashboard", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const stub of ["alertas", "obs", "estadisticas"]) {
      expect(html).not.toContain(`data-config-tab="${stub}"`);
      expect(html).not.toContain(`data-config-panel="${stub}"`);
    }
    const tabs = [...html.matchAll(/data-config-tab="([^"]+)"/g)].map((match) => match[1]);
    expect(tabs).toEqual([
      "cuentas",
      "conexiones",
      "apariencia",
      "chat",
      "audio",
      "notificaciones",
      "almacenamiento",
    ]);
    const panels = [...html.matchAll(/data-config-panel="([^"]+)"/g)].map((match) => match[1]);
    expect(panels).toEqual(tabs);
    expect(html).not.toContain("data-open-classic-rules");
    expect(js).not.toContain("data-open-classic-rules");
  });

  it("defines glass, blur, spacing and rounded geometry tokens in both themes", async () => {
    const appCss = await readRepoFile("examples/overlays/app/app.css");
    for (const token of [
      "--surface-glass:",
      "--surface-glass-strong:",
      "--border-glass:",
      "--glass-shadow:",
      "--blur-sm: 6px;",
      "--blur-md: 12px;",
      "--space-1: 4px;",
      "--space-4: 16px;",
      "--space-6: 24px;",
      "--space-8: 32px;",
      "--radius-lg: 16px;",
      "--radius: 14px;",
      "--radius-md: 12px;",
      "--radius-sm: 10px;",
      "--radius-xs: 8px;",
      "backdrop-filter: blur(var(--blur-md)) saturate(",
      "@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))",
      "@media (prefers-reduced-transparency: reduce)",
    ]) {
      expect(appCss, `app.css should declare ${token}`).toContain(token);
    }
    expect(appCss).not.toContain("prefers-color-scheme");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).toContain("backdrop-filter: blur(var(--blur-md)) saturate(");
    expect(multichatCss).not.toContain("prefers-color-scheme");
    expect(multichatCss).not.toMatch(/--color-(?:bg|surface|text|border|accent|action|icon):/);
  });

  it("offers a Light/Dark picker inside the dashboard appearance settings", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('id="theme-segmented"');
    expect(html).toContain('data-theme-choice="light" aria-pressed="false">Claro</button>');
    expect(html).toContain('data-theme-choice="dark" aria-pressed="true">Oscuro</button>');
    expect(html).toContain('<span class="label">Tema</span>');

    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const marker of [
      'const THEME_KEY = "afklivedesk.theme";',
      'const THEMES = ["light", "dark", "paper", "midnight", "forest", "ember", "contrast"];',
      "function normalizeTheme(value)",
      "function getTheme()",
      "function applyTheme(theme)",
      "function syncThemeChoice()",
      "function setTheme(theme)",
      "if (!THEMES.includes(theme))",
      'window.dispatchEvent(new CustomEvent("afklivedesk:theme", { detail: resolved }));',
      'window.dispatchEvent(new CustomEvent("afklivedesk:theme-resolved", { detail: themeColors() }));',
      'document.querySelectorAll("#theme-segmented [data-theme-choice]")',
      'window.addEventListener("storage", (event) => {',
      "syncThemeChoice();",
    ]) {
      expect(js).toContain(marker);
    }
  });

  it("keeps navigation and the theme picker out of the shared shell module", async () => {
    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).not.toContain("syncThemeItems");
    expect(shell).not.toContain("mountShell");
    expect(shell).not.toContain('window.addEventListener("afklivedesk:theme", sync');
    expect(shell).toContain(
      'const THEMES = ["light", "dark", "paper", "midnight", "forest", "ember", "contrast"];',
    );
    expect(shell).not.toContain("prefers-color-scheme");
  });

  it("gives the Tauri splash a deterministic theme-aware glass surface", async () => {
    const splash = await readRepoFile("apps/tauri-desktop/web/index.html");
    expect(splash).toContain('<html lang="es-MX">');
    for (const marker of [
      'localStorage.getItem("afklivedesk.theme")',
      "document.documentElement.dataset.theme",
      "@font-face",
      'font-family: "Instrument Sans";',
      'font-family: "Spline Sans Mono";',
      'url("./fonts/instrumentsans-latin.woff2") format("woff2")',
      'url("./fonts/splinesansmono-latin.woff2") format("woff2")',
      "font-display: swap;",
      "--surface-glass:",
      "--border-glass:",
      "--radius:",
      "backdrop-filter: blur(var(--blur-md)) saturate(",
      "@supports not",
      "prefers-reduced-motion: reduce",
    ]) {
      expect(splash).toContain(marker);
    }
    expect(splash).not.toContain("prefers-color-scheme");
    expect(splash).not.toContain("#121319");
    expect(splash).not.toContain("#b6c4ff");
  });
});
