import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  const text = await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8");
  return text.replace(/\r\n/g, "\n");
};

const APP_PAGES = [
  "examples/overlays/index.html",
  "examples/overlays/actions.html",
  "examples/overlays/settings.html",
  "examples/overlays/overlays.html",
  "examples/overlays/viewers.html",
  "examples/overlays/media.html",
  "examples/overlays/multichat.html",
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
  'String(t || "dark").toLowerCase() === "light" ? "light" : "dark"',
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

type NormalizeTheme = (value: unknown) => "light" | "dark";

const loadNormalizeTheme = async (): Promise<NormalizeTheme> => {
  const shell = await readRepoFile("examples/overlays/app/shell.js");
  const start = shell.indexOf("export function normalizeTheme");
  const end = shell.indexOf("export function getTheme");
  if (start < 0 || end <= start) throw new Error("normalizeTheme not found in shell.js");
  const code = shell.slice(start, end).replace("export function normalizeTheme", "function normalizeTheme");
  return new Function(`${code}; return normalizeTheme;`)() as NormalizeTheme;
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
  it("resolves only light/dark with legacy migration and Nocturno as fallback", async () => {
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
  });

  it("keeps the two-theme API, deterministic events and no OS preference branch", async () => {
    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).toContain('const THEMES = ["light", "dark"];');
    expect(shell).toContain('if (theme !== "light" && theme !== "dark" && theme !== "system")');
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

  it("offers Light/Dark only in the app and keeps poll overlays on a fixed neutral surface", async () => {
    const settings = await readRepoFile("examples/overlays/settings.html");
    expect(settings).toContain("Nocturno is the default. Your choice is saved on this device.");
    expect(settings).toContain('name="theme" value="light"');
    expect(settings).toContain('name="theme" value="dark"');
    expect(settings).not.toContain('value="system"');

    const multichatHtml = await readRepoFile("examples/overlays/multichat.html");
    expect(multichatHtml).toContain('<html lang="es" data-accent="slate">');
    expect(multichatHtml).toContain("Acento (pizarra)");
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
    expect(multichatJs).toContain('accent: "slate"');
    expect(multichatJs).toContain('document.documentElement.dataset.accent = "slate"');
    expect(multichatJs).toContain(
      'const WHEEL_PALETTE = ["#334155", "#475569", "#64748b", "#1e293b", "#475569", "#64748b"];',
    );
    expect(multichatJs).not.toContain("#7c5cff");
    expect(multichatJs).not.toContain('placeholder: "#6d8bf2"');

    const overlaysHtml = await readRepoFile("examples/overlays/overlays.html");
    expect(overlaysHtml).not.toContain("key: \"theme\"");
    expect(overlaysHtml).not.toContain('param: "theme"');
    expect(overlaysHtml).not.toContain('desc: "Light by default; Dark optional."');
    expect(overlaysHtml).not.toContain('["dark", "Dark"]');
    expect(overlaysHtml).toContain("like #334155");
  });
});

describe("App token system", () => {
  it("keeps Nocturno default, optional Light overrides, legacy aliases and accessible accents", async () => {
    const css = await readRepoFile("examples/overlays/app/app.css");
    expect(css).toContain(':root,\n:root[data-theme="light"]');
    expect(css).toContain(':root[data-theme="dark"]');
    for (const declaration of [
      "--color-action: #334155;",
      "--color-action-hover: #1e293b;",
      "--color-action-active: #0f172a;",
      "--color-on-action: #f8fafc;",
      "--color-bg: #f8fafc;",
      "--color-surface: #f1f5f9;",
      "--color-surface-raised: #ffffff;",
      "--color-border: #d5dce6;",
      "--color-text: #0f172a;",
      "--color-text-muted: #334155;",
      "--color-text-faint: #475569;",
      "--color-icon: #334155;",
      "--color-icon-muted: #475569;",
      "--color-focus-ring: #334155;",
      "--color-accent: #334155;",
      "--color-status-warning: #92400e;",
      "--color-status-success: #166534;",
      "--color-status-danger: #991b1b;",
      "--color-status-live: #991b1b;",
      "--color-action: #c8f169;",
      "--color-on-action: #1a2510;",
      "--color-bg: #0e1a1c;",
      "--color-surface: #1c3033;",
      "--color-surface-raised: #264145;",
      "--color-border: #36565a;",
      "--color-text: #f1f8f6;",
      "--color-text-muted: #c4d8d6;",
      "--color-text-faint: #9ab6b7;",
      "--color-icon: #b8d5d5;",
      "--color-icon-muted: #91b1b2;",
      "--color-focus-ring: #85ced1;",
      "--color-accent: #85ced1;",
      "--color-status-warning: #f2c879;",
      "--color-status-success: #c8f169;",
      "--color-status-danger: #ffaaa8;",
      "--color-status-live: #ffaaa8;",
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
    expect(multichatCss).toContain(':root,\n:root[data-theme="light"]');
    expect(multichatCss).toContain(':root[data-theme="dark"]');
    for (const declaration of [
      "--color-action: #334155;",
      "--color-bg: #f8fafc;",
      "--color-text: #0f172a;",
      "--color-icon: #334155;",
      "--color-accent: #334155;",
      "--color-status-warning: #92400e;",
      "--color-status-success: #166534;",
      "--color-status-danger: #991b1b;",
      "--color-action: #c8f169;",
      "--color-bg: #0e1a1c;",
      "--color-text: #f1f8f6;",
      "--color-icon: #b8d5d5;",
      "--color-accent: #85ced1;",
      "--color-status-warning: #f2c879;",
      "--color-status-success: #c8f169;",
      "--color-status-danger: #ffaaa8;",
      "--color-platform-tiktok: #334155;",
      "--color-platform-tiktok: #cbd5e1;",
      "--color-swatch-slate: #334155;",
      "--color-swatch-slate: #cbd5e1;",
      "--icon: var(--color-icon);",
    ]) {
      expect(multichatCss).toContain(declaration);
    }
    expect(multichatCss).toContain(".swatch.is-active");
    expect(multichatCss).toContain("border-color: var(--color-accent);");
    expect(multichatCss).toContain("box-shadow: 0 0 0 2px var(--bg);");
    expect(multichatCss).toContain("fill: var(--icon);");
    expect(multichatCss).toContain("stroke: var(--icon);");
    expect(multichatCss).not.toContain("[data-accent");
    expect(multichatCss).not.toContain("prefers-color-scheme");
    expect(multichatCss).toContain("Legacy accent selectors");

  });

  it("meets WCAG AA contrast on app and overlay text/control pairs", () => {
    const pairs: [string, string, string][] = [
      ["light text", "#0f172a", "#f8fafc"],
      ["light muted", "#334155", "#f8fafc"],
      ["light faint", "#475569", "#f8fafc"],
      ["light icon", "#334155", "#f8fafc"],
      ["light action", "#334155", "#f8fafc"],
      ["light warning", "#92400e", "#fffbeb"],
      ["light success", "#166534", "#f0fdf4"],
      ["light danger", "#991b1b", "#fef2f2"],
      ["dark text", "#f1f8f6", "#0e1a1c"],
      ["dark muted", "#c4d8d6", "#0e1a1c"],
      ["dark faint", "#9ab6b7", "#1c3033"],
      ["dark icon", "#b8d5d5", "#0e1a1c"],
      ["dark info", "#85ced1", "#0e1a1c"],
      ["dark action label", "#1a2510", "#c8f169"],
      ["dark warning", "#f2c879", "#352d1d"],
      ["dark success", "#c8f169", "#24351b"],
      ["dark danger", "#ffaaa8", "#352123"],
      ["dark live", "#ffaaa8", "#1c3033"],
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
    expect(appCss).toContain("radial-gradient(ellipse at 14% 6%");
    expect(appCss).toContain("backdrop-filter: blur(var(--blur-sm))");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).toContain("radial-gradient(ellipse at 16% 8%");
    expect(multichatCss).toContain("linear-gradient(90deg, var(--color-surface-raised)");
    expect(multichatCss).toContain("repeating-conic-gradient(var(--color-checker-1) 0% 25%");

    const overlaysHtml = await readRepoFile("examples/overlays/overlays.html");
    const htmlGradients = overlaysHtml.match(/(?:linear|radial|conic|repeating-conic)-gradient\(/g) ?? [];
    expect(htmlGradients).toEqual(["repeating-conic-gradient("]);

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
      "examples/overlays/app/app.css",
      "examples/overlays/app/multichat.css",
      "examples/overlays/app/multichat.js",
      "examples/overlays/app/library.js",
      "examples/overlays/app/shell.js",
      "examples/overlays/overlays/overlays-theme.css",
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
    expect(appCss).toContain("--color-icon: #b8d5d5;");
    expect(appCss).toContain("%23475569");
    expect(appCss).toContain("%23b8d5d5");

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

    const media = await readRepoFile("examples/overlays/media.html");
    expect(media).toContain('accent: read("--accent", "#334155")');
    expect(media).toContain('faint: read("--faint", "#64748b")');
    expect(media).toContain('text: read("--text", "#0f172a")');

    const library = await readRepoFile("examples/overlays/app/library.js");
    expect(library).toContain('accent: read("--accent", "#334155")');
    expect(library).toContain('faint: read("--border", "#d5dce6")');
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
    expect(goal).toContain("color-mix(in srgb, ${color} 40%, transparent)");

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
    expect(poll).toContain("import { parseOverlayAppearanceFromUrl, applyOverlayAppearance, syncOverlayAppearanceFromServer, listenForAppearancePostMessage } from");
    expect(poll).toContain("const appearance = parseOverlayAppearanceFromUrl(params);");
    expect(poll).toContain("applyOverlayAppearance(document.documentElement, appearance);");
    expect(poll).toContain("syncOverlayAppearanceFromServer((newAppearance)");
    expect(poll).toContain("listenForAppearancePostMessage((newAppearance)");
    expect(poll).toContain("--accent: #cbd5e1;");
    expect(poll).toContain("--success: #86c9a4;");
    expect(poll).toContain("--danger: #e69a9a;");
    expect(poll).toContain("--card: rgba(15, 17, 21, 0.82);");
    expect(poll).toContain("--text: #e5e9f0;");
    expect(poll).toContain("--muted: #c3cad6;");
    expect(poll).toContain("--track: rgba(226, 232, 240, 0.16);");
    expect(poll).not.toContain("--accent: #334155;");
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
    expect(wheel).toContain("--accent: #cbd5e1;");
    expect(wheel).toContain("--text: #e5e9f0;");
    expect(wheel).toContain("--segment-stroke: rgba(226, 232, 240, 0.22);");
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
  it("reorganizes the dashboard sidebar around live-streaming workflows", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    for (const category of ["envivo", "escena", "comunidad", "sistema", "updates"]) {
      expect(html).toContain(`data-cat="${category}"`);
      expect(html).toContain(`aria-controls="nav-cat-${category}"`);
    }
    for (const label of ["En vivo", "Escena y contenido", "Comunidad", "Sistema", "Actualizaciones"]) {
      expect(html).toContain(`<span class="nav-cat-label">${label}</span>`);
    }
    expect(html).not.toContain('<span class="nav-cat-label">General</span>');
    expect(html).not.toContain('<span class="nav-cat-label">Herramientas</span>');
    expect(html.indexOf('data-view="updates"')).toBeGreaterThan(html.indexOf('data-view="config"'));
    const categories = [...html.matchAll(/data-cat="([^"]+)"/g)].map((match) => match[1]);
    expect(categories).toEqual(["envivo", "escena", "comunidad", "sistema", "updates"]);
  });

  it("removes redirect-only configuration stubs from the dashboard", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const stub of ["alertas", "obs", "estadisticas"]) {
      expect(html).not.toContain(`data-config-tab="${stub}"`);
      expect(html).not.toContain(`data-config-panel="${stub}"`);
    }
    const tabs = [...html.matchAll(/data-config-tab="([^"]+)"/g)].map((match) => match[1]);
    expect(tabs).toEqual(["cuentas", "conexiones", "apariencia", "chat", "audio", "almacenamiento"]);
    const panels = [...html.matchAll(/data-config-panel="([^"]+)"/g)].map((match) => match[1]);
    expect(panels).toEqual(tabs);
    expect(html).not.toContain("data-open-classic-rules");
    expect(js).not.toContain("data-open-classic-rules");
  });

  it("defines glass, blur, spacing and rounded geometry tokens in both themes", async () => {
    for (const file of ["examples/overlays/app/app.css", "examples/overlays/app/multichat.css"]) {
      const css = await readRepoFile(file);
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
        "--radius-lg: 20px;",
        "--radius: 16px;",
        "--radius-md: 12px;",
        "--radius-sm: 10px;",
        "--radius-xs: 8px;",
        "backdrop-filter: blur(var(--blur-md)) saturate(",
        "@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px)))",
        "@media (prefers-reduced-transparency: reduce)",
      ]) {
        expect(css, `${file} should declare ${token}`).toContain(token);
      }
      expect(css).not.toContain("prefers-color-scheme");
    }
  });

  it("offers a Light/Dark picker inside the dashboard appearance settings", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('id="theme-segmented"');
    expect(html).toContain('data-theme-choice="light" aria-pressed="true">Claro</button>');
    expect(html).toContain('data-theme-choice="dark" aria-pressed="false">Oscuro</button>');
    expect(html).toContain('<span class="label">Tema</span>');

    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const marker of [
      'const THEME_KEY = "afklivedesk.theme";',
      'const THEMES = ["light", "dark"];',
      "function normalizeTheme(value)",
      "function getTheme()",
      "function applyTheme(theme)",
      "function syncThemeChoice()",
      "function setTheme(theme)",
      'window.dispatchEvent(new CustomEvent("afklivedesk:theme", { detail: resolved }));',
      'window.dispatchEvent(new CustomEvent("afklivedesk:theme-resolved", { detail: themeColors() }));',
      'document.querySelectorAll("#theme-segmented [data-theme-choice]")',
      'window.addEventListener("storage", (event) => {',
      "syncThemeChoice();",
    ]) {
      expect(js).toContain(marker);
    }
  });

  it("keeps the app shell brand theme picker in sync with theme changes", async () => {
    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).toContain('window.addEventListener("afklivedesk:theme", syncThemeItems);');
    expect(shell).toContain("syncThemeItems();");
  });

  it("gives the Tauri splash a deterministic theme-aware glass surface", async () => {
    const splash = await readRepoFile("apps/tauri-desktop/web/index.html");
    for (const marker of [
      'localStorage.getItem("afklivedesk.theme")',
      "document.documentElement.dataset.theme",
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
