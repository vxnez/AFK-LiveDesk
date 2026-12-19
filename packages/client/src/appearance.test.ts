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

  it("dashboard exposes all 11 controls, presets, export/import, preview tabs and copy URL", async () => {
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
      "ov-preview-tabs",
      "ov-unified-preview",
      "ov-copy-url",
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
    expect(js).toContain("setOvUnifiedPreviewOverlay");
  });

  it("user docs document all 11 appearance params and presets", async () => {
    const docs = await readRepoFile("docs/user/overlays.md");
    for (const param of PARAMS) expect(docs).toContain(`\`${param}\``);
    expect(docs).toContain("Overlay appearance");
    expect(docs).toContain("settings.update");
    expect(docs).toContain("appearancePresets");
  });
});
