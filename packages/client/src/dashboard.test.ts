import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  return (await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
};

const CONFIG_TABS = ["cuentas", "conexiones", "apariencia", "chat", "audio", "almacenamiento"];

describe("Dashboard navigation, accessible settings tabs and shared states", () => {
  it("deep-links views through the hash and keeps the header/title in sync", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('state.view = viewFromLocation() || "inicio";');
    expect(js).toContain("history.pushState({ view }, \"\", targetHash);");
    expect(js).toContain('window.addEventListener("popstate", syncViewFromLocation);');
    expect(js).toContain("document.title = `${meta[0]} · AFK LiveDesk`;");
    expect(js).toContain('button.setAttribute("aria-current", "page");');
    expect(js).toContain('showView(state.view, { history: location.hash ? "replace" : "none" });');
    // OBS scene loading follows the effective (enabled + connected) state, not raw status.
    expect(js).toContain('effectiveState("obs", state.status.obs) === "connected"');
    // A successful HTTP status load marks the local server online before the WS opens.
    expect(js).toContain("state.serverOnline = true;");
  });

  it("exposes the settings tabs and panels as a keyboard-accessible tablist", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('id="config-tabs" aria-label="Configuración" role="tablist"');
    for (const tab of CONFIG_TABS) {
      expect(html).toContain(`id="config-tab-${tab}"`);
      expect(html).toContain(`aria-controls="config-panel-${tab}"`);
      expect(html).toContain(`data-config-tab="${tab}"`);
      expect(html).toContain(`id="config-panel-${tab}"`);
      expect(html).toContain(`aria-labelledby="config-tab-${tab}"`);
      expect(html).toContain(`data-config-panel="${tab}"`);
    }
    const configTabs = html.slice(html.indexOf('id="config-tabs"'), html.indexOf("</nav>", html.indexOf('id="config-tabs"')));
    expect((configTabs.match(/role="tab"/g) ?? []).length).toBe(CONFIG_TABS.length);
    expect((configTabs.match(/aria-selected="true"/g) ?? []).length).toBe(1);
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("function selectConfigTab(tab, options = {})");
    expect(js).toContain('event.key === "ArrowRight"');
    expect(js).toContain('event.key === "ArrowLeft"');
    expect(js).toContain("button.setAttribute(\"aria-selected\", active ? \"true\" : \"false\");");
  });

  it("centralizes loading/error placeholders with shared styling in both dashboards", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('function emptyState(message, kind = "")');
    expect(js).toContain('emptyState("Cargando ranking…", "loading")');
    expect(js).toContain('emptyState("No se pudo cargar el ranking.", "error")');
    expect(js).toContain('emptyState(`No se pudieron cargar las escenas: ${errorMessage(error)}`, "error")');
    expect(js).toContain('emptyState(`No se pudieron leer las reglas: ${errorMessage(err)}`, "error")');
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('class="empty is-loading" role="status">Cargando reglas...');
    expect(html).toContain('class="empty is-loading" role="status">Cargando biblioteca...');
    for (const file of ["examples/overlays/app/multichat.css", "examples/overlays/app/app.css"]) {
      const css = await readRepoFile(file);
      expect(css).toContain(".empty.is-loading");
      expect(css).toContain(".empty.is-error");
      expect(css).toContain("skeleton-shimmer");
      expect(css).toContain("@media (prefers-reduced-motion: reduce)");
      expect(css).toContain(file.endsWith("multichat.css") ? ".skeleton-line" : ".empty.is-loading::before");
      expect(css).not.toContain("empty-spin");
    }
  });
});
