import { describe, expect, it } from "@effect/vitest";

const readRepoFile = async (relative: string): Promise<string> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  const text = await fs.readFile(new URL(`../../../${relative}`, import.meta.url), "utf8");
  return text.replace(/\r\n/g, "\n");
};

const DASHBOARD = "examples/overlays/app/multichat.js";
const HUD = "examples/overlays/overlays/hud.html";

type FeedEvent = {
  id?: string;
  type: string;
  originalType?: string;
  source?: unknown;
  message?: { text: string; fragments: Array<{ type: string; text: string; imageUrl?: string }> };
};

/** Runs one top-level function of a page script with the given free variables. */
const load = async <T>(file: string, name: string, scope: Record<string, unknown> = {}): Promise<T> => {
  const source = await readRepoFile(file);
  const match = new RegExp(`^( *)function ${name}\\(`, "m").exec(source);
  if (!match) throw new Error(`${name} not found in ${file}`);
  const end = source.indexOf(`\n${match[1]}}\n`, match.index);
  const code = source.slice(match.index, end + (match[1]?.length ?? 0) + 2);
  return new Function(...Object.keys(scope), `${code}\nreturn ${name};`)(...Object.values(scope)) as T;
};

const emoteEvent: FeedEvent = {
  id: "tiktok:1",
  type: "system",
  originalType: "emote",
  source: { emotes: [{ emoteId: "7123", imageUrl: "https://img/emote.webp" }] },
};

describe.each([DASHBOARD, HUD])("emote-only TikTok messages in %s", (file) => {
  it("become chat rows that show the emote image", async () => {
    const asChatEvent = await load<(event: FeedEvent) => FeedEvent>(file, "asChatEvent");
    const event = asChatEvent(emoteEvent);
    expect(event.type).toBe("chat");
    expect(event.message?.fragments).toMatchObject([
      { type: "emote", text: "[emote]", imageUrl: "https://img/emote.webp" },
    ]);
  });

  it("keep a readable placeholder without emote data and leave other events alone", async () => {
    const asChatEvent = await load<(event: FeedEvent) => FeedEvent>(file, "asChatEvent");
    expect(asChatEvent({ ...emoteEvent, source: {} }).message?.fragments).toEqual([
      { type: "text", text: "[emote]" },
    ]);
    const battle: FeedEvent = { type: "system", originalType: "battle" };
    expect(asChatEvent(battle)).toBe(battle);
  });
});

describe("HUD feed", () => {
  it("keeps retrying after a long outage", async () => {
    const delays: Array<number> = [];
    const state = { wsAttempts: 50, reconnectTimer: 0 };
    const schedule = await load<() => void>(HUD, "scheduleReconnect", {
      state,
      connectWS: () => {},
      trackTimeout: (_fn: () => void, delay: number) => delays.push(delay),
    });
    schedule();
    expect(delays).toEqual([15000]);
  });

  it("evicts hidden events before visible comments", async () => {
    const state = {
      maxFeedItems: 2,
      feed: [
        { id: "1", type: "chat" },
        { id: "2", type: "join" },
        { id: "3", type: "chat" },
      ],
    };
    const trimFeed = await load<() => void>(HUD, "trimFeed", {
      state,
      eventAllowed: (type: string) => type === "chat",
    });
    trimFeed();
    expect(state.feed.map((event) => event.id)).toEqual(["1", "3"]);
    state.feed.push({ id: "4", type: "chat" });
    trimFeed();
    expect(state.feed.map((event) => event.id)).toEqual(["3", "4"]);
  });

  it("hands the original event to custom handlers", async () => {
    const shown: Array<FeedEvent> = [];
    const custom: Array<FeedEvent> = [];
    const noop = () => {};
    const push = await load<(event: FeedEvent) => void>(HUD, "pushFeedEvent", {
      asChatEvent: await load(HUD, "asChatEvent"),
      state: { feed: [] },
      isViewerCountType: () => false,
      eventAllowed: () => true,
      addFeedItem: (event: FeedEvent) => shown.push(event),
      notifyCustomHandlers: (event: FeedEvent) => custom.push(event),
      mergeGiftRow: noop,
      trimFeed: noop,
      updateChatFilterState: noop,
      pushStripEvent: noop,
      noteSession: noop,
    });
    push(emoteEvent);
    expect(shown[0]?.type).toBe("chat");
    expect(custom[0]).toBe(emoteEvent);
  });
});
