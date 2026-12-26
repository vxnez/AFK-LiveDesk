import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  return (await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
};

const PARAMS = [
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
  "examples/overlays/overlays/social.html",
];

describe("OverlayAppearance end-to-end wiring", () => {
  it("parses all 10 appearance query params and emits all CSS tokens without dynamic themes", async () => {
    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    for (const param of PARAMS) expect(fx).toContain(`"${param}"`);
    for (const token of CSS_TOKENS) expect(fx).toContain(`"${token}"`);
    expect(fx).toContain('"afklivedesk:appearance"');
    expect(fx).toContain("export function listenForAppearancePostMessage");
    expect(fx).toContain("export function applyOverlayAppearance");
    expect(fx).toContain("export function buildOverlayAppearanceQuery");
    expect(fx).toContain("export function parseOverlayAppearanceFromUrl");
    // Dynamic Light/Dark adaptation was removed from overlays; legacy baseTheme is ignored.
    expect(fx).not.toContain("ov_theme");
    expect(fx).not.toContain("baseTheme");
    expect(fx).not.toContain("dataset.theme");
    expect(fx).not.toContain("--ov-glass-bg-light");
  });

  it("every appearance-aware overlay subscribes to URL params, server hydration and live updates", async () => {
    for (const page of OVERLAY_APPEARANCE_PAGES) {
      const html = await readRepoFile(page);
      expect(html, page).toContain("parseOverlayAppearanceFromUrl");
      expect(html, page).toContain("applyOverlayAppearance");
      expect(html, page).toContain("syncOverlayAppearanceFromServer");
      expect(html, page).toContain("listenForAppearancePostMessage");
    }
  });

  it("hydrates appearance from persisted status, WebSocket, BroadcastChannel and postMessage", async () => {
    const fx = await readRepoFile("examples/overlays/overlays/overlays-fx.js");
    expect(fx).toContain('fetch(statusUrl.toString(), { cache: "no-store" })');
    expect(fx).toContain("/api/multichat/status");
    expect(fx).toContain('msg.type === "snapshot" || msg.type === "status"');
    expect(fx).toContain('"settings.update"');
    expect(fx).toContain('new BroadcastChannel("afklivedesk:appearance")');
    expect(fx).toContain('statusUrl.searchParams.set("token", token)');
    expect(fx).toContain("&token=${encodeURIComponent(token)}");
    // Explicit ov_* URL params stay pinned as per-field overrides across live updates.
    expect(fx).toContain("overrides: urlFields.raw");
    expect(fx).toContain(
      "mergeOverlayAppearance(mergeOverlayAppearance(state.current, incoming), state.overrides)",
    );
  });

  it("uses the page token for OBS settings hydration, saves and live status", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("function withToken(path) {");
    expect(js).toContain('url.searchParams.set("token", TOKEN);');
    expect(js).toContain("const response = await fetch(withToken(path), {");
    expect(js).toContain('state.settings = await api("/api/multichat/settings");');
    expect(js).toContain('fetch(withToken("/api/multichat/settings/obs"), {');
    expect(js).toContain('state.status = await api("/api/multichat/status");');
  });

  it("keeps OBS overlay URLs fixed and canonical without appearance query params", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    const queryStart = js.indexOf("function overlayQuery(id)");
    const urlStart = js.indexOf("function overlayUrl(id)");
    expect(queryStart).toBeGreaterThan(-1);
    expect(urlStart).toBeGreaterThan(queryStart);
    const overlayQuery = js.slice(queryStart, urlStart);
    expect(overlayQuery).not.toContain("ov_");
    expect(overlayQuery).not.toContain("state.overlayAppearance");
    expect(overlayQuery).toContain('if (TOKEN) params.set("token", TOKEN);');
    expect(overlayQuery).toContain("params.set(field.key");

    const openStart = js.indexOf("function openOverlayPreviewWithAppearance");
    const copyStart = js.indexOf("function copySelectedOverlayUrl");
    expect(openStart).toBeGreaterThan(-1);
    expect(copyStart).toBeGreaterThan(openStart);
    const openPreview = js.slice(openStart, copyStart);
    expect(openPreview).not.toContain("ov_");
    expect(openPreview).not.toContain("state.overlayAppearance");
    expect(openPreview).toContain('if (TOKEN) params.set("token", TOKEN);');

    // URLs shown, opened and copied in the OBS panel all go through overlayUrl().
    expect(js).toContain("const url = overlayUrl(def.id);");
    expect(js).toContain("const url = overlayUrl(id);");
  });

  it("dashboard exposes all 10 controls as cards with numeric steppers and resets", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    for (const id of [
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
    // No dynamic overlay base theme controls remain in the dashboard.
    expect(html).not.toContain('id="ov-theme"');
    expect(html).not.toContain('id="ov-reset-theme"');
    expect(html).not.toContain('data-ov-prop="baseTheme"');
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

  it("user docs document all 10 appearance params, presets and the fixed neutral surface", async () => {
    const docs = await readRepoFile("docs/user/overlays.md");
    for (const param of PARAMS) expect(docs).toContain(`\`${param}\``);
    expect(docs).toContain("Overlay appearance");
    expect(docs).toContain("settings.update");
    expect(docs).toContain("appearancePresets");
    expect(docs).toContain("/api/multichat/status");
    expect(docs).toContain("BroadcastChannel");
    expect(docs).toContain("fixed neutral");
  });

  it("deduplicates server-save error toasts and sanitizes legacy appearance payloads", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("activeToasts");
    expect(js).toContain("MAX_VISIBLE_TOASTS");
    expect(js).toContain("function dismissToast");
    expect(js).toContain("function sanitizeOverlayAppearancePatch");
    expect(js).toContain("function responseErrorMessage");
    expect(js).toContain("function reportAppearanceSaveError");
    expect(js).toContain('"overlay-appearance-save"');
    expect(js).toContain("presetApplyInFlight");
    const toastStart = js.indexOf("function toast(message, kind");
    const toastBody = js.slice(toastStart, js.indexOf("function overlayQuery"));
    expect(toastBody).toContain("activeToasts.get(key)");
    expect(toastBody).toContain("clearTimeout(existing.timer)");

    // Multichat no longer exposes overlay theme radios or sends ov_theme in previews.
    const html = await readRepoFile("examples/overlays/multichat.html");
    for (const surface of [html, js]) {
      expect(surface).not.toContain("ov-theme");
      expect(surface).not.toContain("ov_theme");
      expect(surface).not.toContain("baseTheme");
    }
  });

  it("never broadcasts unsaved appearance values when persistence fails", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("const ok = await saveOverlayAppearance(appearancePatch);");
    expect(js).toContain("const ok = await saveOverlayAppearance({ accentTone: value });");
    expect(js).toContain("const ok = await saveOverlayAppearance({ transparentBackground: next });");
    expect(js).not.toContain('toast("Error al guardar en servidor.", "error");');
    const saveStart = js.indexOf("async function saveOverlayAppearance");
    const saveEnd = js.indexOf("async function saveOverlayProfiles", saveStart);
    const saveFunction = js.slice(saveStart, saveEnd);
    expect(saveFunction.indexOf("if (!res.ok)")).toBeLessThan(
      saveFunction.indexOf("state.overlayProfiles = hydrateOverlayProfiles"),
    );
    const sliderStart = js.indexOf("const saveAndApply = debounce");
    const sliderEnd = js.indexOf("for (const config of APPEARANCE_RANGE_CONFIG) initRange", sliderStart);
    const sliderSave = js.slice(sliderStart, sliderEnd);
    expect(sliderSave.indexOf("const ok = await saveOverlayAppearance(appearancePatch);")).toBeLessThan(
      sliderSave.indexOf("applyAppearancePatch(appearancePatch);"),
    );
    expect(js).toContain('toast(`Error al guardar en servidor: ${message}`, "error", "overlay-appearance-save");');
    expect(js).toContain('el("code", "", url)');

    // Accent, colors and the transparent switch only apply/broadcast after a successful save.
    const accentStart = js.indexOf("const saveAccent = debounce");
    const accentEnd = js.indexOf("if (!appearanceListenersBound)", accentStart);
    const accentSave = js.slice(accentStart, accentEnd);
    expect(accentSave.indexOf("const ok = await saveOverlayAppearance({ accentTone: value });")).toBeLessThan(
      accentSave.indexOf("applyAppearancePatch({ accentTone: value });"),
    );
    expect(accentSave).toContain('broadcastAppearanceUpdate({ accentTone: value });');
    const transparentStart = js.indexOf("// Transparent background switch");
    const transparentEnd = js.indexOf('ovAccent.addEventListener("input"', transparentStart);
    const transparentSave = js.slice(transparentStart, transparentEnd);
    expect(
      transparentSave.indexOf("const ok = await saveOverlayAppearance({ transparentBackground: next });"),
    ).toBeLessThan(transparentSave.indexOf("applyAppearancePatch({ transparentBackground: next });"));
    expect(transparentSave).toContain('broadcastAppearanceUpdate({ transparentBackground: next });');
    // Failed switches roll back instead of leaving an unsaved control flipped.
    expect(transparentSave).toContain('ovTransparent.setAttribute("aria-checked", String(!next));');
    expect(transparentSave).toContain("renderOverlayAppearanceControls();");
    // The OBS form waits for the PUT before replacing settings and surfaces failures as form + toast errors.
    const obsSubmitStart = js.indexOf('$("obs-form").addEventListener("submit"');
    expect(obsSubmitStart).toBeGreaterThan(-1);
    const obsSubmit = js.slice(obsSubmitStart, js.indexOf('$("twitch-authorize").addEventListener', obsSubmitStart));
    expect(obsSubmit).toContain('state.settings = await api("/api/multichat/settings/obs", { method: "PUT", body });');
    expect(obsSubmit.indexOf('state.settings = await api("/api/multichat/settings/obs"')).toBeGreaterThan(
      obsSubmit.indexOf('const body = {'),
    );
    expect(obsSubmit).toContain('setFormState(form, "error", error.message);');
    expect(obsSubmit).toContain('toast(error.message, "error");');
  });

  it("shows clearable chat and gift filters and locale-formatted counts", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(js).toContain("function renderChatFilterChips()");
    expect(js).toContain("Búsqueda: ${state.search}");
    expect(js).toContain("Tier: ${tierLabel()}");
    expect(js).toContain('new Intl.NumberFormat("es-MX")');
    expect(html).toContain('id="chat-active-filters"');
  });
});
