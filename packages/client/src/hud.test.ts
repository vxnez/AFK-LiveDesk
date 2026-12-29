import { describe, expect, it } from "@effect/vitest";
import {
  HUD_BASE_TEMPLATE,
  HUD_CHAT_FILTERS,
  HUD_CHAT_FILTER_LABELS,
  HUD_DEFAULT_CONFIG,
  HUD_FILTER_KEYS,
  HUD_FILTER_LABELS,
  HUD_POSITION_PRESETS,
  hudChatFilterAllows,
  hudChatFollowerState,
  hudDisplayName,
  hudEventAllowed,
  hudEventBucket,
  hudFeedAllowed,
  hudPositionForPreset,
  isLikeEvent,
  isViewerCountEvent,
  normalizeHudChatFilter,
  normalizeHudConfig,
} from "./hud.ts";

describe("HUD defaults", () => {
  it("describes every filter", () => {
    expect(HUD_FILTER_KEYS.length).toBe(9);
    for (const key of HUD_FILTER_KEYS) {
      expect(HUD_FILTER_LABELS[key]).toBeTypeOf("string");
      expect(HUD_FILTER_LABELS[key].length).toBeGreaterThan(0);
    }
  });

  it("offers the four corner presets", () => {
    expect(HUD_POSITION_PRESETS.map((preset) => preset.id)).toEqual([
      "topleft",
      "topright",
      "bottomleft",
      "bottomright",
    ]);
  });

  it("starts hidden, floating and fully transparent", () => {
    expect(HUD_DEFAULT_CONFIG.visible).toBe(false);
    expect(HUD_DEFAULT_CONFIG.alwaysOnTop).toBe(true);
    expect(HUD_DEFAULT_CONFIG.autoShowOnMinimize).toBe(true);
    expect(HUD_DEFAULT_CONFIG.clickThrough).toBe(false);
    expect(HUD_DEFAULT_CONFIG.opacity).toBe(0.85);
    expect(HUD_DEFAULT_CONFIG.width).toBe(420);
    expect(HUD_DEFAULT_CONFIG.height).toBe(600);
    expect(HUD_DEFAULT_CONFIG.positionPreset).toBeNull();
    expect(HUD_DEFAULT_CONFIG.customHtml).toBe("");
    expect(HUD_DEFAULT_CONFIG.customCss).toBe("");
    expect(HUD_DEFAULT_CONFIG.customJs).toBe("");
  });

  it("enables every filter by default", () => {
    for (const key of HUD_FILTER_KEYS) {
      expect(HUD_DEFAULT_CONFIG.filters[key]).toBe(true);
    }
  });

  it("ships a base template for every custom block", () => {
    expect(HUD_BASE_TEMPLATE.html.length).toBeGreaterThan(0);
    expect(HUD_BASE_TEMPLATE.css.length).toBeGreaterThan(0);
    expect(HUD_BASE_TEMPLATE.js.length).toBeGreaterThan(0);
  });
});

describe("normalizeHudConfig", () => {
  it("fills a missing payload with the defaults", () => {
    const config = normalizeHudConfig(undefined);
    expect(config.visible).toBe(false);
    expect(config.opacity).toBe(0.85);
    expect(config.filters.chat).toBe(true);
    expect(config.positionPreset).toBeNull();
  });

  it("keeps a valid payload untouched", () => {
    const payload = {
      autoShowOnMinimize: false,
      visible: true,
      x: 12,
      y: 34,
      width: 500,
      height: 700,
      clickThrough: true,
      opacity: 0.4,
      alwaysOnTop: false,
      filters: {
        platforms: false,
        viewers: false,
        likes: false,
        chat: false,
        gifts: true,
        follows: true,
        subscriptions: false,
        shares: true,
        special: false,
      },
      customHtml: "<b>hola</b>",
      customCss: ".x { color: red; }",
      customJs: "console.log(1)",
      positionPreset: "bottomright",
    };
    const config = normalizeHudConfig(payload);
    expect(config).toEqual(payload);
  });

  it("repairs broken numbers and unknown presets", () => {
    const config = normalizeHudConfig({
      x: Number.NaN,
      y: "nope",
      width: 10,
      height: 99999,
      opacity: 5,
      positionPreset: "center",
      filters: { chat: "yes" },
    });
    expect(config.x).toBe(HUD_DEFAULT_CONFIG.x);
    expect(config.y).toBe(HUD_DEFAULT_CONFIG.y);
    expect(config.width).toBe(200);
    expect(config.height).toBe(4000);
    expect(config.opacity).toBe(1);
    expect(config.positionPreset).toBeNull();
    expect(config.filters.chat).toBe(true);
    expect(config.filters.platforms).toBe(true);
    expect(config.filters.likes).toBe(true);
  });
});

describe("hudEventBucket", () => {
  it("maps the known event types to their filter", () => {
    expect(hudEventBucket("chat")).toBe("chat");
    expect(hudEventBucket("gift")).toBe("gifts");
    expect(hudEventBucket("giftSubscribe")).toBe("gifts");
    expect(hudEventBucket("bits")).toBe("gifts");
    expect(hudEventBucket("follow")).toBe("follows");
    expect(hudEventBucket("subscribe")).toBe("subscriptions");
    expect(hudEventBucket("resubscribe")).toBe("subscriptions");
    expect(hudEventBucket("share")).toBe("shares");
    expect(hudEventBucket("viewers")).toBe("viewers");
    expect(hudEventBucket("viewerCount")).toBe("viewers");
    expect(hudEventBucket("like")).toBe("likes");
  });

  it("treats unknown types as special events", () => {
    expect(hudEventBucket("raid")).toBe("special");
    expect(hudEventBucket("whatever")).toBe("special");
  });
});

describe("hudEventAllowed", () => {
  it("lets an event through when its filter is on", () => {
    expect(hudEventAllowed(HUD_DEFAULT_CONFIG.filters, "chat")).toBe(true);
  });

  it("blocks an event when its filter is off", () => {
    const filters = { ...HUD_DEFAULT_CONFIG.filters, chat: false };
    expect(hudEventAllowed(filters, "chat")).toBe(false);
    expect(hudEventAllowed(filters, "gift")).toBe(true);
  });
});

describe("isViewerCountEvent", () => {
  it("recognizes every viewer-count event type", () => {
    expect(isViewerCountEvent("viewers")).toBe(true);
    expect(isViewerCountEvent("viewerCount")).toBe(true);
    expect(isViewerCountEvent("viewersUpdate")).toBe(true);
  });

  it("does not match user events", () => {
    for (const type of ["chat", "gift", "follow", "subscribe", "share", "raid", "join"]) {
      expect(isViewerCountEvent(type)).toBe(false);
    }
  });
});

describe("hudFeedAllowed", () => {
  it("never lets viewer-count events into the feed, even with the viewers filter on", () => {
    const filters = { ...HUD_DEFAULT_CONFIG.filters, viewers: true };
    expect(hudFeedAllowed(filters, "viewers")).toBe(false);
    expect(hudFeedAllowed(filters, "viewerCount")).toBe(false);
    expect(hudFeedAllowed(filters, "viewersUpdate")).toBe(false);
  });

  it("never lets like events into the feed, even with the likes filter on", () => {
    expect(isLikeEvent("like")).toBe(true);
    expect(hudFeedAllowed({ ...HUD_DEFAULT_CONFIG.filters, likes: true }, "like")).toBe(false);
    expect(hudFeedAllowed({ ...HUD_DEFAULT_CONFIG.filters, likes: false }, "like")).toBe(false);
  });

  it("keeps applying the configured filters to user events", () => {
    expect(hudFeedAllowed(HUD_DEFAULT_CONFIG.filters, "chat")).toBe(true);
    expect(hudFeedAllowed({ ...HUD_DEFAULT_CONFIG.filters, chat: false }, "chat")).toBe(false);
    expect(hudFeedAllowed({ ...HUD_DEFAULT_CONFIG.filters, gifts: false }, "gift")).toBe(false);
    expect(hudFeedAllowed(HUD_DEFAULT_CONFIG.filters, "gift")).toBe(true);
  });
});

describe("HUD chat audience filters", () => {
  const chat = (user: Record<string, unknown>) => ({
    type: "chat",
    platform: "tiktok",
    id: `tiktok:${String(user.id ?? "x")}`,
    timestamp: 1,
    user,
    message: { text: "hola", fragments: [{ type: "text", text: "hola" }] },
    source: {},
    metadata: {},
  });

  it("offers all, audience roles and hide chat with labels", () => {
    expect(HUD_CHAT_FILTERS).toEqual([
      "all",
      "followers",
      "subscribers",
      "moderators",
      "gifters",
      "off",
    ]);
    for (const filter of HUD_CHAT_FILTERS) {
      expect(HUD_CHAT_FILTER_LABELS[filter].length).toBeGreaterThan(0);
    }
    expect(normalizeHudChatFilter("followers")).toBe("followers");
    expect(normalizeHudChatFilter("nope")).toBe("all");
  });

  it("detects followers and treats missing TikTok metadata as unknown", () => {
    expect(hudChatFollowerState({ isFollower: true })).toBe("follower");
    expect(hudChatFollowerState({ isFollower: false })).toBe("not-follower");
    expect(hudChatFollowerState({ followStatus: "friend" })).toBe("follower");
    expect(hudChatFollowerState({ badges: [{ setId: "follower", id: "1", label: "Seguidor" }] })).toBe(
      "follower",
    );
    expect(hudChatFollowerState({ username: "fan" })).toBe("unknown");
  });

  it("filters chat by audience while keeping non-chat events untouched", () => {
    const follower = chat({ id: "1", isFollower: true });
    const notFollower = chat({ id: "2", isFollower: false });
    const unknown = chat({ id: "3" });
    const subscriber = chat({ id: "4", isSubscriber: true });
    const moderator = chat({ id: "5", isModerator: true });
    const gifter = chat({ id: "6", badges: [{ setId: "gifter", id: "1", label: "Gifter" }] });
    const gift = { type: "gift", platform: "tiktok", id: "tiktok:g", timestamp: 1 };

    expect(hudChatFilterAllows("all", follower)).toBe(true);
    expect(hudChatFilterAllows("followers", follower)).toBe(true);
    expect(hudChatFilterAllows("followers", unknown)).toBe(true);
    expect(hudChatFilterAllows("followers", notFollower)).toBe(false);
    expect(hudChatFilterAllows("subscribers", subscriber)).toBe(true);
    expect(hudChatFilterAllows("subscribers", follower)).toBe(false);
    expect(hudChatFilterAllows("moderators", moderator)).toBe(true);
    expect(hudChatFilterAllows("moderators", subscriber)).toBe(false);
    expect(hudChatFilterAllows("gifters", gifter)).toBe(true);
    expect(hudChatFilterAllows("gifters", follower)).toBe(false);
    expect(hudChatFilterAllows("off", follower)).toBe(false);
    expect(hudChatFilterAllows("off", gift)).toBe(true);
  });
});

describe("hudDisplayName", () => {
  it("prefers the display name over the username", () => {
    expect(hudDisplayName({ platform: "tiktok", username: "ana_tt", displayName: "Ana" })).toBe("Ana");
    expect(hudDisplayName({ platform: "tiktok", username: "ana_tt" })).toBe("ana_tt");
  });

  it("falls back to alternative name fields before the placeholder", () => {
    expect(hudDisplayName({ nickname: "Nico" })).toBe("Nico");
    expect(hudDisplayName({ uniqueId: "unique_ana" })).toBe("unique_ana");
    expect(hudDisplayName({ name: "Name" })).toBe("Name");
    expect(hudDisplayName({ userName: "user_name" })).toBe("user_name");
  });

  it("skips empty and whitespace-only fields", () => {
    expect(hudDisplayName({ displayName: "   ", username: "  real_user  " })).toBe("real_user");
    expect(hudDisplayName({ displayName: "", username: "" })).toBe("Alguien");
  });

  it("uses the placeholder only when the user has no readable name", () => {
    expect(hudDisplayName(undefined)).toBe("Alguien");
    expect(hudDisplayName(null)).toBe("Alguien");
    expect(hudDisplayName({})).toBe("Alguien");
    expect(hudDisplayName({}, "Someone")).toBe("Someone");
  });
});

describe("hudPositionForPreset", () => {
  const screen = { width: 1920, height: 1080, hudWidth: 420, hudHeight: 600, margin: 16 };

  it("snaps to each corner", () => {
    expect(hudPositionForPreset("topleft", screen)).toEqual({ x: 16, y: 16 });
    expect(hudPositionForPreset("topright", screen)).toEqual({ x: 1484, y: 16 });
    expect(hudPositionForPreset("bottomleft", screen)).toEqual({ x: 16, y: 464 });
    expect(hudPositionForPreset("bottomright", screen)).toEqual({ x: 1484, y: 464 });
  });

  it("never places the HUD off screen", () => {
    const small = { width: 320, height: 200, hudWidth: 420, hudHeight: 600, margin: 16 };
    const position = hudPositionForPreset("bottomright", small);
    expect(position.x).toBeGreaterThanOrEqual(16);
    expect(position.y).toBeGreaterThanOrEqual(16);
  });
});

describe("HUD contract with the overlay pages", () => {
  const readRepoFile = async (relative: string): Promise<string> => {
    // The specifier is dynamic on purpose: the client package has no Node typings.
    const specifier = "node:fs/promises";
    const fs = (await import(specifier)) as {
      readFile: (path: URL, encoding: string) => Promise<string>;
    };
    return fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8");
  };

  it("makes the overlay read the saved configuration", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(html).toContain("hud_get_config");
    expect(html).toContain("hud:config-updated");
    expect(html).toContain("hudCustom");
  });

  it("keeps the dashboard and the overlay on the same commands", async () => {
    const js = await readRepoFile("examples/overlays/app/multichat.js");
    for (const command of [
      "hud_get_config",
      "hud_save_config",
      "hud_refresh",
      "hud_restart",
      "hud_reset_defaults",
    ]) {
      expect(js).toContain(command);
    }
  });

  it("groups the sidebar in accordion categories with Actualizaciones under Ajustes", async () => {
    const html = await readRepoFile("examples/overlays/multichat.html");
    const inicio = html.indexOf('data-view="inicio"');
    const chat = html.indexOf('data-view="chat"');
    const hud = html.indexOf('data-view="hud"');
    const config = html.indexOf('data-view="config"');
    const updatesNav = html.indexOf('data-view="updates"');
    expect(inicio).toBeGreaterThan(-1);
    expect(chat).toBeGreaterThan(inicio);
    expect(hud).toBeGreaterThan(chat);
    expect(config).toBeGreaterThan(hud);
    expect(updatesNav).toBeGreaterThan(config);
    // Inicio is a standalone top-level entry; Actualizaciones lives inside Ajustes, after Configuración.
    expect(html).toContain('class="nav-item nav-item-standalone is-active"');
    expect(html).toContain('data-cat="estudio"');
    expect(html).toContain('data-panel="updates"');
    expect(html).toContain("HUD Flotante");
    expect(html).toContain('data-panel="hud"');
    expect(html).toContain('class="hud-studio"');
    expect(html).toContain('id="hud-position-preset"');
    expect(html).toContain('class="card hud-advanced"');
    expect(html).not.toContain('data-cat="updates"');
    expect(html).not.toContain("data-cat-view");
  });

  it("keeps viewer-count events out of the feed while the counters still read them", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    // The feed filter uses the shared helper that always excludes viewer-count events.
    expect(html).toContain("hudHelpers.feedAllowed");
    expect(html).toContain("hudHelpers.isViewerCount");
    // Viewer events are skipped before entering the in-memory feed.
    const skipAt = html.indexOf('if (isViewerCountType(event.type) || event.type === "like") {');
    const pushAt = html.indexOf("state.feed.push(event);");
    expect(skipAt).toBeGreaterThan(-1);
    expect(pushAt).toBeGreaterThan(skipAt);
    expect(html).toContain('if (isViewerCountType(type) || type === "like") return false;');
    // The header counter reducer still receives every viewer event.
    expect(html).toContain("handleViewerUpdate(event);");
    expect(html).toContain('if (event.type === "viewers") count = event.viewers ?? 0;');
    expect(html).toContain("handleLikeUpdate(event);");
    const dashboard = await readRepoFile("examples/overlays/multichat.html");
    expect(dashboard).toContain('id="hud-filter-platforms"');
    expect(dashboard).toContain('id="hud-filter-likes"');
  });

  it("resolves HUD display names through the shared fallback chain", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(html).toContain("hudHelpers.displayName");
    expect(html).toContain("for (const candidate of candidates)");
  });

  it("adds a persisted chat audience selector and keeps old snapshot comments", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(html).toContain('id="chatFilter"');
    expect(html).toContain("hudHelpers.chatFilterAllows");
    expect(html).toContain("hudHelpers.followerState");
    expect(html).toContain("localStorage.setItem(CHAT_FILTER_STORAGE_KEY");
    expect(html).toContain("chat,chatDelete");
    expect(html).toContain("system,viewerCount");
    expect(html).not.toContain("REPLAY_WINDOW_MS");
  });

  it("lets the HUD panel fill the resized window and keeps viewer chips from overlapping", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    // The panel follows the webview width instead of capping it at 430px, so widening
    // the HUD window horizontally actually widens the content.
    expect(html).toContain("width: calc(100% - 28px);");
    expect(html).not.toContain("width: clamp(340px, 26vw, 430px);");
    // Viewer chips wrap onto a new row and never shrink below their icon + label.
    expect(html).toContain("flex-wrap: wrap;");
    expect(html).toContain("flex: 0 0 auto;");
    expect(html).toContain("max-width: 100%;");
  });

  it("keeps one combined likes total and updates the header without rebuilding it", async () => {
    const html = await readRepoFile("examples/overlays/overlays/hud.html");
    expect(html).toContain('metricChip("likeTotal", "Likes"');
    expect(html).not.toContain("like-count");
    expect(html).toContain("function setChipCount");
    expect(html).toContain("scheduleViewerBar");
    expect(html).toContain('id="sessionBar"');
    expect(html).toContain('id="feedJump"');
  });
});
