import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  return (await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
};

const CONFIG_TABS = ["cuentas", "interfaz", "audio", "moderacion", "datos"];

describe("Dashboard navigation, accessible settings tabs and shared states", () => {
  it("deep-links views through the hash and keeps the header/title in sync", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('state.view = viewFromLocation() || "inicio";');
    expect(js).toContain('history.pushState({ view }, "", targetHash);');
    expect(js).toContain('window.addEventListener("popstate", syncViewFromLocation);');
    expect(js).toContain("document.title = `${meta[0]} · AFK Live Desk`;");
    expect(js).toContain('button.setAttribute("aria-current", "page");');
    expect(js).toContain('showView(state.view, { history: location.hash ? "replace" : "none" });');
    // OBS connection state still follows the effective (enabled + connected) status.
    expect(js).toContain('effectiveState("obs", obs) !== "disabled"');
    // A successful HTTP status load marks the local server online before the WS opens.
    expect(js).toContain("state.serverOnline = true;");
  });

  it("shares one connection strip and one sidebar toggle across every view", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const header = html.slice(html.indexOf('<header class="topbar">'), html.indexOf("</header>"));
    for (const platform of ["obs", "tiktok", "twitch", "kick", "youtube"]) {
      expect(header).toContain(`id="pill-${platform}"`);
    }
    expect(header).not.toContain("data-goto");
    expect(header).not.toContain('id="view-subtitle"');
    expect(html).toContain('id="sidebar-toggle"');
    expect(html).not.toContain('id="sidebar-dock"');
    expect(html).toContain('id="nav-update-dot"');
    expect(html).not.toContain('id="server-version"');
    const css = await readRepoFile("examples/overlays/app/multichat.css");
    expect(css).not.toContain(".topbar-pills #pill-obs");
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).not.toContain(`[data-panel="inicio"]`);
    const redesign = await readRepoFile("examples/overlays/app/redesign.js");
    expect(redesign).toContain('".view.is-active, .rd-global"');
  });

  it("exposes the settings tabs and panels as a keyboard-accessible tablist", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).toContain('id="config-tabs"');
    expect(html).toContain('aria-label="Configuración"');
    expect(html).toContain('role="tablist"');
    for (const tab of CONFIG_TABS) {
      expect(html).toContain(`id="config-tab-${tab}"`);
      expect(html).toContain(`aria-controls="config-panel-${tab}"`);
      expect(html).toContain(`data-config-tab="${tab}"`);
      expect(html).toContain(`id="config-panel-${tab}"`);
      expect(html).toContain(`aria-labelledby="config-tab-${tab}"`);
      expect(html).toContain(`data-config-panel="${tab}"`);
    }
    const configTabs = html.slice(
      html.indexOf('id="config-tabs"'),
      html.indexOf("</nav>", html.indexOf('id="config-tabs"')),
    );
    expect((configTabs.match(/role="tab"/g) ?? []).length).toBe(CONFIG_TABS.length);
    expect((configTabs.match(/aria-selected="true"/g) ?? []).length).toBe(1);
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("function selectConfigTab(tab, options = {})");
    expect(js).toContain('event.key === "ArrowRight"');
    expect(js).toContain('event.key === "ArrowLeft"');
    expect(js).toContain('button.setAttribute("aria-selected", active ? "true" : "false");');
  });

  it("keeps merged settings as groups and leaves connecting to the top bar", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const config = html.slice(html.indexOf('data-panel="config"'), html.indexOf('data-panel="updates"'));
    const panel = (name: string) => {
      const start = config.indexOf(`data-config-panel="${name}"`);
      return config.slice(start, config.indexOf("</article>", start));
    };
    expect(panel("interfaz")).toContain('id="theme-segmented"');
    expect(panel("interfaz")).toContain('id="chat-settings-form"');
    expect(panel("datos")).toContain('id="storage-open-media"');
    expect(panel("datos")).toContain('id="backup-export"');
    expect(config).not.toContain('id="account-identity-text"');
    expect(config).not.toMatch(/data-action="[a-z]+-(?:dis)?connect"/);
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).not.toContain("CONFIG_ALIASES");
  });

  it("lets Inicio set the account of each network without opening settings", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const inicio = html.slice(html.indexOf('data-panel="inicio"'), html.indexOf('data-panel="hud"'));
    for (const id of [
      "tiktok-username-input",
      "twitch-channel-input",
      "kick-channel-input",
      "youtube-source-input",
      "obs-url-input",
    ]) {
      expect(inicio).toContain(`id="${id}"`);
    }
    expect(inicio).toContain('id="home-obs-state"');
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('connectFromHome("tiktok-card-form", "tiktok-connect")');
    expect(js).toContain('$("tiktok-username-input")');
    expect(js).toContain("/api/multichat/settings/twitch");
  });

  it("exposes multichat pause, filters, continuous test and TTS controls", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const chat = html.slice(html.indexOf('data-panel="chat"'), html.indexOf('data-panel="alertas"'));
    for (const id of [
      "chat-pause",
      "chat-next",
      "chat-continuous-toggle",
      "chat-continuous-rate",
      "chat-clear-tests",
      "chat-tts-mute",
      "chat-tts-pending",
    ]) {
      expect(chat).toContain(`id="${id}"`);
    }
    expect(chat).toContain('data-count-for="gifts"');
    expect(chat).toContain('data-tts-control="skip"');
    expect(chat).toContain('data-tts-control="clear"');
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("function eventMatchesType(event, filter)");
    expect(js).toContain("function jumpChatEvent()");
    expect(js).toContain('$("chat-continuous-toggle")');
    expect(js).toContain("async function playRuleDemo(actions)");
    expect(html).not.toContain('data-panel="interactividad"');
  });

  it("keeps the OBS preview beside per-overlay options and drops the scenes card", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).not.toContain('data-panel="stats"');
    expect(html).not.toContain('id="stats-total"');
    expect(html).not.toContain('id="stats-viewers"');
    expect(html).not.toContain('id="stats-table"');
    expect(html).not.toContain('id="stats-bars"');
    expect(html).not.toContain('id="stats-empty"');
    const statsJs = await readRepoFile("examples/overlays/app/multichat.js");
    expect(statsJs).not.toContain("function liveSessionStats()");
    expect(statsJs).not.toContain("function renderStats(");
    expect(statsJs).not.toContain("STATS_PLATFORM_LABEL");
    const obs = html.slice(html.indexOf('data-panel="obs"'), html.indexOf('data-panel="config"'));
    expect(obs).toContain('class="obs-studio"');
    expect(obs).toContain('id="obs-preview-frame"');
    expect(obs).toContain('id="overlay-params"');
    expect(obs).toContain('id="obs-overlay-url"');
    expect(obs).toContain('id="obs-open-url"');
    expect(obs).toContain('id="obs-overlay-open"');
    expect(obs).toContain('id="ov-appearance-title"');
    expect(obs).not.toContain('id="obs-scenes"');
    expect(obs).not.toContain(">Escenas<");
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain("function renderSelectedOverlayPanel()");
    expect(js).toContain("function openSelectedOverlayUrl()");
    expect(js).not.toContain("function loadScenes()");
  });

  it("centralizes loading/error placeholders with shared styling in both dashboards", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    expect(js).toContain('function emptyState(message, kind = "")');
    expect(js).toContain('emptyState(`No se pudieron leer las reglas: ${errorMessage(err)}`, "error")');
    expect(js).not.toContain("loadPoints");
    expect(js).not.toContain('view === "points"');
    const html = await readRepoFile("examples/overlays/multichat.html");
    expect(html).not.toContain('data-view="points"');
    expect(html).not.toContain('data-panel="points"');
    expect(html).not.toContain('id="reward-cost"');
    expect(html).not.toContain('id="reward-form"');
    expect(html).toContain('class="nav-item is-active');
    expect(html).toContain('class="empty is-loading" role="status">Cargando reglas...');
    expect(html).toContain('data-template="join"');
    expect(html).toContain('data-tts-control="skip"');
    expect(html).toContain('id="tts-mute"');
    expect(html).toContain('id="tts-enabled"');
    expect(html).not.toContain("<h2>Audio y TTS</h2>");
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
