import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  return (await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
};

const PARAMS = [
  "ov_theme",
  "ov_opacity",
  "ov_translucent",
  "ov_transparent",
  "ov_blur",
  "ov_radius",
  "ov_border_opacity",
  "ov_shadow",
  "ov_density",
  "ov_font_scale",
  "ov_accent",
];

const CSS_TOKENS = [
  "--ov-opacity",
  "--ov-translucent-surface",
  "--ov-transparent-bg",
  "--ov-glass-blur",
  "--ov-border-radius",
  "--ov-border-opacity",
  "--ov-shadow-intensity",
  "--ov-density",
  "--ov-font-scale",
  "--ov-accent-tone",
];

const OVERLAY_APPEARANCE_PAGES = [
  "examples/overlays/overlays/alerts.html",
  "examples/overlays/overlays/chat.html",
  "examples/overlays/overlays/goal.html",
  "examples/overlays/overlays/hud.html",
  "examples/overlays/overlays/leaderboard.html",
  "examples/overlays/overlays/poll.html",
  "examples/overlays/overlays/wheel.html",
];

describe("OverlayAppearance end-to-end wiring", () => {
  it("parses all 11 appearance query params and emits all CSS tokens", async () => {
    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    for (const param of PARAMS) expect(fx).toContain(`"${param}"`);
    for (const token of CSS_TOKENS) expect(fx).toContain(`"${token}"`);
    expect(fx).toContain('"afklivedesk:appearance"');
    expect(fx).toContain("export function listenForAppearancePostMessage");
    expect(fx).toContain("export function applyOverlayAppearance");
    expect(fx).toContain("export function buildOverlayAppearanceQuery");
    expect(fx).toContain("export function parseOverlayAppearanceFromUrl");
  });

  it("every appearance-aware overlay subscribes to URL params and postMessage updates", async () => {
    for (const page of OVERLAY_APPEARANCE_PAGES) {
      const html = await readRepoFile(page);
      expect(html, page).toContain("parseOverlayAppearanceFromUrl");
      expect(html, page).toContain("applyOverlayAppearance");
      expect(html, page).toContain("listenForAppearancePostMessage");
    }
  });

  it("dashboard exposes all 11 controls as cards with numeric steppers and resets", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    for (const id of [
      "ov-theme",
      "ov-opacity",
      "ov-translucent",
      "ov-transparent",
      "ov-blur",
      "ov-radius",
      "ov-border-opacity",
      "ov-shadow",
      "ov-density",
      "ov-font-scale",
      "ov-accent",
      "ov-accent-text",
      "ov-opacity-num",
      "ov-translucent-num",
      "ov-blur-num",
      "ov-radius-num",
      "ov-border-opacity-num",
      "ov-shadow-num",
      "ov-density-num",
      "ov-font-scale-num",
      "ov-reset-theme",
      "ov-reset-opacity",
      "ov-reset-translucent",
      "ov-reset-transparent",
      "ov-reset-blur",
      "ov-reset-radius",
      "ov-reset-border-opacity",
      "ov-reset-shadow",
      "ov-reset-density",
      "ov-reset-font-scale",
      "ov-reset-accent",
      "ov-reset-all",
      "ov-preset-select",
      "ov-preset-apply",
      "ov-preset-save",
      "ov-preset-delete",
      "ov-preset-export",
      "ov-preset-import",
      "ov-appearance-export",
      "ov-appearance-import",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    expect(html).toContain('class="ov-dashboard"');
    expect(html).toContain("data-ov-prop=");
  });

  it("keeps one live preview: the unified duplicate preview block is gone", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    // The main preview card (tabs + test events + continuous test) is the only preview.
    for (const id of [
      "obs-preview-frame",
      "obs-preview-tabs",
      "obs-copy-url",
      "obs-test-toggle",
      "obs-continuous-toggle",
    ]) {
      expect(html).toContain(`id="${id}"`);
    }
    for (const stale of [
      "ov-unified-preview",
      "ov-preview-tabs",
      "ov-preview-wrapper",
      "Vista previa unificada",
      'id="ov-copy-url"',
    ]) {
      expect(html, `multichat.html should no longer contain ${stale}`).not.toContain(stale);
    }
    for (const stale of [
      "setOvUnifiedPreviewOverlay",
      "buildOvUnifiedPreviewUrl",
      "ovUnifiedPreviewOverlay",
      '$("ov-unified-preview")',
    ]) {
      expect(js, `multichat.js should no longer contain ${stale}`).not.toContain(stale);
    }
    // Copy-URL routes through the single preview's active overlay tab.
    expect(js).toContain('const id = state.obsPreviewOverlay || "chat";');
  });

  it("dashboard script handles live sync, debounce, presets, drag order and full URL copy", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('payload.type === "settings.update"');
    expect(js).toContain("appearanceBroadcastDebounce");
    expect(js).toContain("function applyAppearancePatch");
    expect(js).toContain("function broadcastAppearanceUpdate");
    expect(js).toContain("function saveOverlayPreset");
    expect(js).toContain("function applyOverlayPreset");
    expect(js).toContain("function exportOverlayAppearance");
    expect(js).toContain("function importOverlayAppearance");
    expect(js).toContain("function copySelectedOverlayUrl");
    expect(js).toContain("multichat.overlayOrder");
  });

  it("appearance resets restore the canonical defaults, per card and globally", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("const DEFAULT_OVERLAY_APPEARANCE = {");
    expect(js).toContain("function resetOverlayAppearanceProperty");
    expect(js).toContain("function resetOverlayAppearanceAll");
    expect(js).toContain('$("ov-reset-all")?.addEventListener("click", resetOverlayAppearanceAll)');
    // Defaults match the contract defaults the server persists.
    for (const [key, value] of [
      ["baseTheme", '"auto"'],
      ["opacity", "1"],
      ["translucentSurface", "0.86"],
      ["transparentBackground", "true"],
      ["glassBlur", "20"],
      ["borderRadius", "16"],
      ["borderOpacity", "0.14"],
      ["shadowIntensity", "0.12"],
      ["density", "1"],
      ["fontScale", "1"],
      ["accentTone", '"#334155"'],
    ] as const) {
      const contracts = await readRepoFile("packages/contracts/src/multichat.ts");
      expect(contracts, `contracts default for ${key}`).toContain(key);
      expect(js).toContain(`${key}: ${value},`);
    }
  });

  it("appearance changes propagate live without reloading the preview iframe", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    // Live channel: postMessage to the single preview + BroadcastChannel + settings.update.
    expect(js).toContain('source: "afklivedesk:appearance"');
    expect(js).toContain('new BroadcastChannel("afklivedesk:appearance")');
    // Appearance-only URL diffs never navigate the live frame (keeps in-flight test events).
    expect(js).toContain("function overlayUrlsDifferOnlyInAppearance");
    expect(js).toContain("overlayUrlsDifferOnlyInAppearance(frame.dataset.url, url)");
    expect(js).toContain("frame.dataset.readyUrl = url;");
    // broadcastAppearanceUpdate no longer rewrites any iframe src.
    const broadcast = js.slice(js.indexOf("function broadcastAppearanceUpdate"));
    expect(broadcast.slice(0, broadcast.indexOf("function loadOverlayPresets"))).not.toContain(".src =");
  });

  it("user docs document all 11 appearance params and presets", async () => {
    const docs = await readRepoFile("docs/user/overlays.md");
    for (const param of PARAMS) expect(docs).toContain(`\`${param}\``);
    expect(docs).toContain("Overlay appearance");
    expect(docs).toContain("settings.update");
    expect(docs).toContain("appearancePresets");
  });
});
