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

const OVERLAY_PAGES = [
  "examples/overlays/overlays/alerts.html",
  "examples/overlays/overlays/chat.html",
  "examples/overlays/overlays/goal.html",
  "examples/overlays/overlays/hud.html",
  "examples/overlays/overlays/leaderboard.html",
  "examples/overlays/overlays/timer.html",
];

const SNIPPET_MARKERS = [
  'localStorage.getItem("afklivedesk.theme")',
  'html.dataset.scheme = t.endsWith("-light") ? "light" : "dark"',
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
  const js = await readRepoFile("examples/overlays/app/multichat.js");
  const start = js.indexOf("function normalizeTheme");
  const end = js.indexOf("function getTheme");
  if (start < 0 || end <= start) throw new Error("normalizeTheme not found in multichat.js");
  const code = js.slice(start, end);
  return new Function(
    `const THEMES = ["porcelain-light","porcelain-dark","graphite-light","graphite-dark","sandstone-light","sandstone-dark","slate-light","slate-dark","sage-light","sage-dark","espresso-light","espresso-dark"];\n${code}; return normalizeTheme;`,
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
  it("resolves named themes with Graphite Dark as fallback", async () => {
    const normalize = await loadNormalizeTheme();
    for (const value of [undefined, null, "", "unknown", "light", 42]) {
      expect(normalize(value)).toBe("graphite-dark");
    }
    expect(normalize("porcelain-light")).toBe("porcelain-light");
    expect(normalize("porcelain-dark")).toBe("porcelain-dark");
    expect(normalize("graphite-light")).toBe("graphite-light");
    expect(normalize("graphite-dark")).toBe("graphite-dark");
    expect(normalize("sandstone-light")).toBe("sandstone-light");
    expect(normalize("sandstone-dark")).toBe("sandstone-dark");
    expect(normalize("slate-light")).toBe("slate-light");
    expect(normalize("slate-dark")).toBe("slate-dark");
    expect(normalize("sage-light")).toBe("sage-light");
    expect(normalize("sage-dark")).toBe("sage-dark");
    expect(normalize("espresso-light")).toBe("espresso-light");
    expect(normalize("espresso-dark")).toBe("espresso-dark");
  });

  it("has no OS preference branch", async () => {
    expect(await readRepoFile("examples/overlays/app/multichat.js")).not.toContain("prefers-color-scheme");
  });
});

describe("Deterministic page bootstraps and theme choices", () => {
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

  it("has no legacy redirect pages", async () => {
    for (const page of ["index", "actions", "media", "viewers", "overlays", "settings"]) {
      await expect(readRepoFile(`examples/overlays/${page}.html`)).rejects.toThrow();
    }
  });

  it("offers 12 themes in the app with no independent accent controls", async () => {
    const multichatHtml = await readRepoFile("examples/overlays/multichat.html");
    expect(multichatHtml).toContain('data-accentScheme="off"');
    expect(multichatHtml).toContain('id="theme-segmented"');
    expect(multichatHtml).toContain('<span class="label">Tema</span>');
    expect(multichatHtml).toMatch(
      /data-theme-choice="graphite-dark" aria-pressed="true">\s*Graphite · Oscura\s*<\/button>/,
    );
    expect(multichatHtml).toContain('data-theme-choice="porcelain-light"');
    expect(multichatHtml).toContain('data-theme-choice="porcelain-dark"');
    expect(multichatHtml).toContain('data-theme-choice="graphite-light"');
    expect(multichatHtml).toContain('data-theme-choice="sandstone-light"');
    expect(multichatHtml).toContain('data-theme-choice="sandstone-dark"');
    expect(multichatHtml).toContain('data-theme-choice="slate-light"');
    expect(multichatHtml).toContain('data-theme-choice="slate-dark"');
    expect(multichatHtml).toContain('data-theme-choice="sage-light"');
    expect(multichatHtml).toContain('data-theme-choice="sage-dark"');
    expect(multichatHtml).toContain('data-theme-choice="espresso-light"');
    expect(multichatHtml).toContain('data-theme-choice="espresso-dark"');
    expect(multichatHtml).not.toContain('data-theme-choice="system"');
    expect(multichatHtml).not.toContain('data-accent="');
    expect(multichatHtml).not.toContain('id="accent-swatches"');
    expect(multichatHtml).not.toContain('<span class="label">Acento</span>');
    expect(multichatHtml).not.toContain('data-accent="slate"');
    expect(multichatHtml).not.toContain('data-accent="copper"');
    expect(multichatHtml).not.toContain('id="ov-accent"');
    expect(multichatHtml).not.toContain("#6d8bf2");

    const multichatJs = await readRepoFile("examples/overlays/app/multichat.js");
    expect(multichatJs).not.toContain("normalizeAccent");
    expect(multichatJs).not.toContain("syncAccentChoice");
    expect(multichatJs).not.toContain("dataset.accent");
    expect(multichatJs).not.toContain("accentTone");
    expect(multichatJs).not.toContain('data-accent="slate"');
    expect(multichatJs).not.toContain("#7c5cff");
    expect(multichatJs).not.toContain('placeholder: "#6d8bf2"');

    const inspectorJs = await readRepoFile("examples/overlays/app/inspector.js");
    expect(inspectorJs).toContain('"ov-background-color"');
    expect(inspectorJs).toContain('type: "color"');
    expect(multichatJs).toContain('backgroundColor: "#121216"');
  });
});

describe("App token system", () => {
  it("keeps Graphite Dark default, 12 themes, legacy aliases and accessible accents", async () => {
    const css = await readRepoFile("examples/overlays/app/app.css");
    // Verify all 12 themes are declared
    expect(css).toContain('[data-theme="porcelain-light"]');
    expect(css).toContain('[data-theme="porcelain-dark"]');
    expect(css).toContain('[data-theme="graphite-light"]');
    expect(css).toContain('[data-theme="graphite-dark"]');
    expect(css).toContain('[data-theme="sandstone-light"]');
    expect(css).toContain('[data-theme="sandstone-dark"]');
    expect(css).toContain('[data-theme="slate-light"]');
    expect(css).toContain('[data-theme="slate-dark"]');
    expect(css).toContain('[data-theme="sage-light"]');
    expect(css).toContain('[data-theme="sage-dark"]');
    expect(css).toContain('[data-theme="espresso-light"]');
    expect(css).toContain('[data-theme="espresso-dark"]');
    // No old theme names
    expect(css).not.toContain('[data-theme="light"]');
    expect(css).not.toContain('[data-theme="dark"]');
    expect(css).not.toContain('[data-theme="paper"]');
    expect(css).not.toContain('[data-theme="midnight"]');
    expect(css).not.toContain('[data-theme="forest"]');
    expect(css).not.toContain('[data-theme="ember"]');
    expect(css).not.toContain('[data-theme="contrast"]');
    // Check some key token values exist (sample from graphite-dark)
    expect(css).toContain("--color-bg: #0a0a0a;");
    expect(css).toContain("--color-text: #f5f5f5;");
    expect(css).toContain("--color-accent: #8a8a8a;");
    expect(css).toContain("--color-border: #262626;");
    // Check porcelain-light values
    expect(css).toContain('[data-theme="porcelain-light"]');
    expect(css).toContain("--color-bg: #faf8f5;");
    expect(css).toContain("--color-text: #1c1a16;");
    // No prefers-color-scheme
    expect(css).not.toContain("prefers-color-scheme");
    // Legacy aliases preserved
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

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).not.toMatch(/@font-face\s*\{/);
    expect(multichatCss).not.toContain(":root,\n:root[data-theme");
    expect(multichatCss).not.toMatch(/--color-(?:bg|surface|text|border|accent|action|icon):/);
    expect(multichatCss).not.toContain("prefers-color-scheme");
    expect(multichatCss).not.toContain(".swatch.is-active");
    expect(multichatCss).not.toContain('id="accent-swatches"');
    expect(multichatCss).not.toContain('data-accent="');
  });

  it("meets WCAG AA contrast on app and overlay text/control pairs", () => {
    const pairs: [string, string, string][] = [
      // Porcelain light
      ["porcelain-light text", "#1c1a16", "#faf8f5"],
      ["porcelain-light muted", "#5c5448", "#faf8f5"],
      ["porcelain-light icon", "#3a3329", "#faf8f5"],
      ["porcelain-light accent", "#8a6d3b", "#faf8f5"],
      ["porcelain-light action label", "#ffffff", "#8a6d3b"],
      // Graphite dark
      ["graphite-dark text", "#f5f5f5", "#0a0a0a"],
      ["graphite-dark muted", "#a3a3a3", "#0a0a0a"],
      ["graphite-dark icon", "#d4d4d4", "#0a0a0a"],
      ["graphite-dark accent", "#8a8a8a", "#0a0a0a"],
      ["graphite-dark action label", "#0a0a0a", "#8a8a8a"],
      // Slate dark
      ["slate-dark text", "#eef2f7", "#0f1216"],
      ["slate-dark muted", "#a9b5c4", "#0f1216"],
      ["slate-dark icon", "#aeb9c8", "#0f1216"],
      ["slate-dark accent", "#94a3b8", "#0f1216"],
      ["slate-dark action label", "#0f1216", "#94a3b8"],
      // Sage dark
      ["sage-dark text", "#e3eadf", "#161916"],
      ["sage-dark muted", "#a3b69c", "#161916"],
      ["sage-dark icon", "#c8d4c2", "#161916"],
      ["sage-dark accent", "#9bbd9b", "#161916"],
      ["sage-dark action label", "#161916", "#9bbd9b"],
      // Espresso dark
      ["espresso-dark text", "#e6dad2", "#1a1410"],
      ["espresso-dark muted", "#b8a89d", "#1a1410"],
      ["espresso-dark icon", "#c9bdb3", "#1a1410"],
      ["espresso-dark accent", "#c9a88e", "#1a1410"],
      ["espresso-dark action label", "#1a1410", "#c9a88e"],
    ];
    for (const [label, foreground, background] of pairs) {
      expect(contrast(foreground, background), label).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("Soft-focus desktop styling and neutral overlays", () => {
  it("keeps minimal gradients and functional backdrop-filter in overlays", async () => {
    const plainFiles = [
      "examples/overlays/overlays/overlays-theme.css",
      "examples/overlays/overlays/alerts.html",
      "examples/overlays/overlays/chat.html",
      "examples/overlays/overlays/goal.html",
      "examples/overlays/overlays/leaderboard.html",
      "examples/overlays/overlays/timer.html",
        ];
    for (const file of plainFiles) {
      const text = await readRepoFile(file);
      expect(text, file).not.toMatch(/(?:linear|radial|conic|repeating-conic)-gradient\(/);
    }

    const appCss = await readRepoFile("examples/overlays/app/app.css");
    expect(appCss).not.toContain("radial-gradient");
    expect(appCss).not.toContain("radial-gradient(ellipse at 14% 6%");
    const cardRule = appCss.slice(appCss.indexOf(".card {"), appCss.indexOf("}", appCss.indexOf(".card {")));
    expect(cardRule).not.toContain("backdrop-filter");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).not.toContain("repeating-conic-gradient(var(--color-checker-1)");
    expect(multichatCss).not.toContain("backdrop-filter: blur(var(--blur-md)) saturate(140%);");
    expect(multichatCss).not.toContain("radial-gradient");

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
    expect(appCss).toContain("--color-icon:");

    const themeCss = await readRepoFile("examples/overlays/overlays/overlays-theme.css");
    expect(themeCss).toContain("--studio-icon: #cbd5e1;");
    expect(themeCss).toContain("--glass-icon: var(--studio-icon);");

    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(hud).toContain("--icon: #cbd5e1;");
    expect(hud).toContain("color: var(--icon);");
    expect(hud).toContain("fill: currentColor;");
    expect(hud).toContain('tiktok: "var(--tiktok)"');
    expect(hud).toContain('twitch: "var(--twitch)"');

    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    expect(fx).toContain('fill="currentColor"');
    expect(fx).not.toContain("rgba(0,0,0");
    expect(fx).not.toContain("rgba(0, 0, 0");
  });
});

describe("Shared overlay theme and standalone overlays", () => {
  it("loads the bundled Rubik typeface in the dashboard, overlays and HUD", async () => {
    const appCss = await readRepoFile("examples/overlays/app/app.css");
    const fonts = await readRepoFile("examples/overlays/overlays/overlays-fonts.css");
    for (const css of [appCss, fonts]) {
      expect(css).toContain('font-family: "Rubik";');
      expect(css).toContain('url("/vendor/fonts/rubik-latin.woff2") format("woff2")');
    }
    expect(appCss).toContain('--font-sans: "Rubik",');
    expect(fonts).toContain('--font-ui: "Rubik",');
    expect(await readRepoFile("examples/overlays/overlays/overlays-theme.css")).toContain(
      '@import url("./overlays-fonts.css");',
    );
    for (const page of ["timer", "hud"]) {
      const html = await readRepoFile(`examples/overlays/overlays/${page}.html`);
      expect(html, page).toContain('href="/overlays/overlays-fonts.css"');
    }
  });

  it("uses parametric overlay appearance tokens with a fixed neutral glass surface", async () => {
    const css = await readRepoFile("examples/overlays/overlays/overlays-theme.css");

    // Some CSS declarations span multiple lines; normalize whitespace so toContain
    // matches regardless of line breaks within a declaration.
    const norm = (s: string) => s.replace(/\s+/g, "");
    const normCss = norm(css);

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
      expect(normCss).toContain(norm(declaration));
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
      expect(normCss).toContain(norm(declaration));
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
    expect(goal).toContain("goalMotion(goalEl, metric)");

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

  it("keeps HUD and timer on fixed neutral surfaces", async () => {
    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(hud).toContain("color-scheme: dark;");
    expect(hud).toContain("--text: #e5e9f0;");
    expect(hud).toContain("--icon: #cbd5e1;");
    expect(hud).toContain("--bg: rgba(15, 17, 21, var(--hud-opacity, 0.86));");
    expect(hud).toContain("--surface: rgba(30, 37, 48, 0.94);");
    expect(hud).toContain(
      "background: var(--surface);\n        color: var(--text);\n        border: 1px solid color-mix(in srgb, var(--tone) 60%, var(--line-strong));",
    );
    expect(hud).toContain("background: var(--faint);");
    expect(hud).toContain("background: var(--bg);");
    expect(hud).not.toContain("data-theme");
    expect(hud).not.toContain("afklivedesk:theme");
    expect(hud).not.toContain("rgba(10, 12, 20");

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
      expect(["#334155", "#475569", "#64748b", "#94a3b8", "#1e293b"], color).toContain(color.toLowerCase());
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
    expect(html).not.toContain('data-cat="estudio"');
    expect(html).not.toContain('data-view="stats"');
    expect(html).not.toContain('data-panel="stats"');
    expect(html).not.toContain("Escena y contenido");
    expect(html).not.toContain('<span class="nav-cat-label">Actualizaciones</span>');
    expect(html).not.toContain('data-cat="updates"');
    expect(html).not.toContain("data-cat-view");
    expect(html).toContain('class="nav-item is-active"');
    expect(html.indexOf('data-view="inicio"')).toBeLessThan(html.indexOf('data-group="'));
    expect(html).not.toContain("nav-cat-toggle");
    const groups = [...html.matchAll(/data-group="([^"]+)"[\s\S]*?<\/div>/g)].map((match) => [
      match[1],
      [...match[0].matchAll(/data-view="([^"]+)"/g)].map((view) => view[1]),
    ]);
    expect(groups).toEqual([
      ["directo", ["chat", "hud"]],
      ["transmision", ["golive", "obs"]],
      ["automatizacion", ["alertas", "media"]],
      ["sistema", ["config", "updates"]],
    ]);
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
    for (const stub of ["alertas", "obs", "estadisticas", "conexiones"]) {
      expect(html).not.toContain(`data-config-tab="${stub}"`);
      expect(html).not.toContain(`data-config-panel="${stub}"`);
    }
    const tabs = [...html.matchAll(/data-config-tab="([^"]+)"/g)].map((match) => match[1]);
    expect(tabs).toEqual(["cuentas", "interfaz", "audio", "moderacion", "datos"]);
    const panels = [...html.matchAll(/data-config-panel="([^"]+)"/g)].map((match) => match[1]);
    expect(panels).toEqual(tabs);
    expect(html).not.toContain("data-open-classic-rules");
    expect(js).not.toContain("data-open-classic-rules");
  });

  it("defines blur, spacing and rounded geometry tokens in both themes", async () => {
    const appCss = await readRepoFile("examples/overlays/app/app.css");
    for (const token of [
      "--surface-glass:",
      "--surface-glass-strong:",
      "--border-glass:",
      "--glass-shadow:",
      "--blur-sm: 4px;",
      "--blur-md: 12px;",
      "--space-1: 4px;",
      "--space-4: 16px;",
      "--space-6: 24px;",
      "--space-8: 32px;",
      "--radius-lg: 14px;",
      "--radius-md: 12px;",
      "--radius-sm: 8px;",
      "--radius-xs: 6px;",
      "@media (prefers-reduced-motion: reduce)",
    ]) {
      expect(appCss, `app.css should declare ${token}`).toContain(token);
    }
    expect(appCss).not.toContain("prefers-color-scheme");

    const multichatCss = await readRepoFile("examples/overlays/app/multichat.css");
    expect(multichatCss).not.toContain("prefers-color-scheme");
    expect(multichatCss).not.toMatch(/--color-(?:bg|surface|text|border|accent|action|icon):/);
  });

  it("offers a 12-theme picker inside the dashboard appearance settings", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('id="theme-segmented"');
    expect(html).toMatch(
      /data-theme-choice="graphite-dark" aria-pressed="true">\s*Graphite · Oscura\s*<\/button>/,
    );
    expect(html).toContain('data-theme-choice="porcelain-light"');
    expect(html).toContain('<span class="label">Tema</span>');
    expect(html).not.toContain('data-theme-choice="light"');
    expect(html).not.toContain('data-theme-choice="dark"');
    expect(html).not.toContain('<span class="label">Acento</span>');
    expect(html).not.toContain('id="accent-swatches"');

    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const marker of [
      'const THEME_KEY = "afklivedesk.theme";',
      "const THEMES = [",
      "function normalizeTheme(value)",
      "function getTheme()",
      "function applyTheme(theme)",
      "function syncThemeChoice()",
      "function setTheme(theme)",
      "if (!THEMES.includes(normalized))",
      'document.querySelectorAll("#theme-segmented [data-theme-choice]")',
      'window.addEventListener("storage", (event) => {',
      "syncThemeChoice();",
    ]) {
      expect(js).toContain(marker);
    }
  });

  it("keeps navigation and theme handling out of the shared shell module", async () => {
    const shell = await readRepoFile("examples/overlays/app/shell.js");
    expect(shell).not.toContain("mountShell");
    expect(shell).not.toContain("setTheme");
    expect(shell).not.toContain("afklivedesk.theme");
  });

  it("draws the in-app monogram without a tile and keeps the favicon", async () => {
    const dashboard = await readRepoFile("examples/overlays/multichat.html");
    const hud = await readRepoFile("examples/overlays/overlays/hud.html");
    const splash = await readRepoFile("apps/tauri-desktop/web/index.html");
    expect(dashboard).toContain('<link rel="icon" type="image/svg+xml" href="/app/brand/afk-icon-32.svg" />');
    expect(dashboard).toContain('<div class="brand" role="img" aria-label="AFK Live Desk">');
    expect(dashboard).toContain('class="brand-close"');
    for (const page of [dashboard, hud, splash]) {
      expect(page).toContain('class="brand-af"');
      expect(page).toContain('class="brand-k"');
      expect(page).not.toMatch(/<img[^>]*brand\/afk-icon/);
    }
    const favicon = await readRepoFile("examples/overlays/app/brand/afk-icon-32.svg");
    expect(await readRepoFile("apps/tauri-desktop/web/brand/afk-icon-32.svg")).toBe(favicon);
  });

  it("gives the Tauri splash a deterministic theme-aware glass surface", async () => {
    const splash = await readRepoFile("apps/tauri-desktop/web/index.html");
    expect(splash).toContain('<html lang="es-MX">');
    for (const marker of [
      'localStorage.getItem("afklivedesk.theme")',
      "document.documentElement.dataset.theme",
      "@font-face",
      'font-family: "Rubik";',
      '--font: "Rubik",',
      'url("./fonts/rubik-latin.woff2") format("woff2")',
      "font-display: swap;",
      "--surface-glass:",
      "--border-glass:",
      "--radius:",
      "backdrop-filter: blur(var(--blur-md)) saturate(",
      "@supports not",
      "prefers-reduced-motion: reduce",
      '<svg class="brand-icon"',
    ]) {
      expect(splash).toContain(marker);
    }
    expect(splash).not.toContain("prefers-color-scheme");
    expect(splash).not.toContain("#121319");
    expect(splash).not.toContain("#b6c4ff");
  });
});
