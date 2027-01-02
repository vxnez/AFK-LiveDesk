import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  return fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8");
};

describe("Multichat multi-gift rule picker", () => {
  it("renders a compact searchable chip grid with selected-only and bulk visible actions", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const marker of [
      "gift-picker-tools",
      "Solo seleccionados",
      "gift-picker-selected-only",
      "Seleccionar visibles",
      "Quitar visibles",
      "gift-picker-chip",
      "gift-picker-only-btn",
      "normalizeGiftSearch",
    ]) {
      expect(js).toContain(marker);
    }
    const css = await readRepoFile("examples/overlays/app/multichat.css");
    expect(css).toContain(".gift-picker-grid");
    expect(css).toContain("repeat(auto-fill, minmax(150px, 1fr))");
    expect(css).toContain(".gift-picker-chip");
    expect(css).toContain(".gift-picker-toggle");
  });

  it("keeps filtering client-side over the cached /api/gifts catalog", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('api("/api/gifts")');
    const picker = js.slice(
      js.indexOf("function setupGiftPicker"),
      js.indexOf("async function loadEventCatalog"),
    );
    expect(picker).toContain("const searchMatches = () =>");
    expect(picker).toContain("normalizeGiftSearch(search.value)");
    expect(picker).toContain("selectedOnly.checked ? items.filter((item) => selected.has(item.id)) : items");
    expect(picker).not.toContain("fetch(");
  });

  it("reads live selected ids even when search or selected-only hides checkboxes", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("const giftPickerControllers = new WeakMap();");
    expect(js).toContain("giftPickerControllers.set(wrapper, {");
    expect(js).toContain("selectedIds: () => [...selected],");
    expect(js).toContain("selectedTier: () => selectedTier(),");
    const read = js.slice(
      js.indexOf("function readRuleConditions"),
      js.indexOf("function renderRuleActions"),
    );
    expect(read).toContain("giftPickerControllers.get(giftPicker)");
    expect(read).toContain("controller.selectedIds()");
    expect(read).toContain("if (ids.length) values.giftIds = ids;");
    expect(read).toContain("if (Number.isInteger(tier) && tier >= 0) values.diamondTier = tier;");
    expect(read).toContain('container.querySelectorAll("[data-param]")');
  });

  it("filters gifts by diamond tier and exposes one-click tier bulk actions", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const marker of [
      "function giftDiamondCost(gift)",
      "gift?.diamondCount ?? gift?.diamonds ?? gift?.diamondCost",
      "gift-picker-tiers",
      "gift-picker-tier-btn",
      "Seleccionar tier",
      "Quitar tier",
      "const tierMatches = (item) =>",
      'if (tierFilter.mode === "exact") return item.diamonds === tierFilter.exact;',
      'tierFilter.mode === "range"',
    ]) {
      expect(js).toContain(marker);
    }
    const css = await readRepoFile("examples/overlays/app/multichat.css");
    for (const marker of [
      ".gift-picker-tiers",
      ".gift-picker-tier-pills",
      ".gift-picker-tier-btn.is-active",
      ".gift-picker-tier-input",
      ".gift-picker-tier-error",
    ]) {
      expect(css).toContain(marker);
    }
  });

  it("normalizes legacy trigger gift ids and preserves giftName", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("Array.isArray(trigger?.giftIds)");
    expect(js).toContain('const legacy = String(trigger?.giftId ?? "").trim();');
    expect(js).toContain("const selected = new Set(ruleGiftIdList(trigger));");
    expect(js).toContain('parameter.type === "gift"');
  });
});
