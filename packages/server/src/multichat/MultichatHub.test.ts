/**
 * Bounded unified feed: dedupe, ordering, late-event rejection and batching.
 */
import { describe, expect, it, vi } from "@effect/vitest";
import type { UnifiedEvent } from "@afklivedesk/contracts";
import { MultichatHub } from "./MultichatHub.ts";

const user = {
  platform: "twitch" as const,
  id: "1",
  username: "viewer",
  displayName: "Viewer",
  badges: [],
};

const chat = (id: string, timestamp: number): UnifiedEvent => ({
  id,
  platform: "twitch",
  type: "chat",
  timestamp,
  user,
  message: { text: id, fragments: [{ type: "text", text: id }] },
  source: {},
  metadata: {},
});

const gift = (id: string, timestamp: number, streaking: boolean): UnifiedEvent => ({
  id,
  platform: "tiktok",
  type: "gift",
  timestamp,
  user: { ...user, platform: "tiktok" },
  gift: {
    id: "5655",
    name: "Rosa",
    coins: 1,
    count: streaking ? 1 : 5,
    totalCoins: streaking ? 1 : 5,
    streaking,
  },
  source: {},
  metadata: {},
});

describe("MultichatHub", () => {
  it("broadcasts room resets and removes synthetic gift and like replay data", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    const resets: Array<{ platform: string; roomId: string; reason: string }> = [];
    hub.onRoomReset((reset) => resets.push(reset));
    hub.add({
      ...chat("twitch:live", 900),
      simulated: false,
    });
    hub.add({
      id: "tiktok:simulation-like",
      platform: "tiktok",
      type: "like",
      timestamp: 910,
      user: { platform: "tiktok", id: "test", username: "test", displayName: "Test", badges: [] },
      count: 25,
      total: 25,
      source: {},
      metadata: { simulation: true },
      simulated: true,
    });
    hub.resetRanking("tiktok", "7001", "room-opened");
    expect(resets).toEqual([
      { type: "room.reset", platform: "tiktok", roomId: "7001", reason: "room-opened" },
    ]);
    expect(hub.history.map((event) => event.id)).toEqual(["twitch:live"]);
  });

  it("deduplicates by composite id", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    expect(hub.add(chat("twitch:1", 900))).toBe(true);
    expect(hub.add(chat("twitch:1", 900))).toBe(false);
    expect(hub.history).toHaveLength(1);
  });

  it("drops combo chunks and records a streaking gift only once, by its closing frame", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    // Every intermediate frame of the combo shares the canonical id and must not reach the feed.
    expect(hub.add(gift("tiktok:gift:combo-1", 890, true))).toBe(false);
    expect(hub.add(gift("tiktok:gift:combo-1", 900, true))).toBe(false);
    expect(hub.add(gift("tiktok:gift:combo-1", 910, false))).toBe(true);
    // A redelivered closing frame (same combo id) dedupes to a single visible gift.
    expect(hub.add(gift("tiktok:gift:combo-1", 920, false))).toBe(false);
    expect(hub.history).toHaveLength(1);
    const recorded = hub.history[0];
    expect(recorded?.type).toBe("gift");
    expect(recorded && "gift" in recorded && recorded.gift.count).toBe(5);
  });

  it("accepts a plain gift that is not streaking", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    expect(hub.add(gift("tiktok:gift:combo-2", 900, false))).toBe(true);
    expect(hub.history).toHaveLength(1);
  });

  it("keeps events in timestamp order", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    hub.add(chat("twitch:2", 950));
    hub.add(chat("twitch:1", 900));
    hub.add(chat("twitch:3", 980));
    expect(hub.history.map((event) => event.id)).toEqual(["twitch:1", "twitch:2", "twitch:3"]);
  });

  it("accepts events older than five minutes (reconnection replay)", () => {
    const hub = new MultichatHub({ now: () => 10 * 60_000 });
    expect(hub.add(chat("twitch:late", 60_000))).toBe(true);
    expect(hub.history).toHaveLength(1);
  });

  it("records rejection stats for duplicates", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    hub.add(chat("twitch:dup", 900));
    const addedAgain = hub.add(chat("twitch:dup", 900));
    expect(addedAgain).toBe(false);
    const stats = hub.getRejectionStats();
    expect(stats.get("duplicate")).toBe(1);
  });

  it("caps history", () => {
    const hub = new MultichatHub({ maxHistory: 50, now: () => 10_000 });
    for (let index = 0; index < 80; index++) hub.add(chat(`twitch:${index}`, 1000 + index));
    expect(hub.history).toHaveLength(50);
    expect(hub.history[0]?.id).toBe("twitch:30");
  });

  it("batches events and status updates", () => {
    vi.useFakeTimers();
    try {
      const hub = new MultichatHub({ now: () => 1_000 });
      const batches: Array<ReadonlyArray<UnifiedEvent>> = [];
      hub.onEvents((events) => batches.push(events));
      hub.add(chat("twitch:1", 900));
      hub.add(chat("twitch:2", 910));
      expect(batches).toHaveLength(0);
      vi.advanceTimersByTime(60);
      expect(batches).toHaveLength(1);
      expect(batches[0]).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("delivers every event of a burst larger than one batch", () => {
    vi.useFakeTimers();
    try {
      const hub = new MultichatHub({ now: () => 1_000 });
      const received: Array<string> = [];
      hub.onEvents((events) => received.push(...events.map((event) => event.id)));
      const ids = Array.from({ length: 1_200 }, (_, index) => `twitch:${index}`);
      for (const id of ids) hub.add(chat(id, 900));
      vi.advanceTimersByTime(60);
      expect(received).toEqual(ids);
      hub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("removes optional status fields when patched with undefined", () => {
    const hub = new MultichatHub();
    hub.patchPlatform("twitch", { state: "connected", channel: "streamer", error: "boom" });
    hub.patchPlatform("twitch", { state: "disconnected", error: undefined });
    expect(hub.status.twitch.state).toBe("disconnected");
    expect(hub.status.twitch.channel).toBe("streamer");
    expect("error" in hub.status.twitch).toBe(false);
  });

  it("isolates a failing listener", () => {
    vi.useFakeTimers();
    try {
      const hub = new MultichatHub({ now: () => 1_000 });
      const received: Array<string> = [];
      hub.onEvents(() => {
        throw new Error("broken");
      });
      hub.onEvents((events) => received.push(...events.map((event) => event.id)));
      hub.add(chat("twitch:1", 900));
      vi.advanceTimersByTime(60);
      expect(received).toEqual(["twitch:1"]);
      hub.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("dispose releases buffered events and deduplication state", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    hub.add(chat("twitch:1", 900));
    hub.dispose();
    expect(hub.history).toHaveLength(0);
  });

  it("delivers overlay control to listeners until they unsubscribe", () => {
    const hub = new MultichatHub({ now: () => 1_000 });
    const received: Array<string> = [];
    const broken = hub.onOverlayControl(() => {
      throw new Error("broken");
    });
    const listen = hub.onOverlayControl((control) => received.push(`${control.target}:${control.action}`));
    hub.emitOverlayControl({ type: "overlay.control", target: "alerts", action: "skip" });
    expect(received).toEqual(["alerts:skip"]);
    listen();
    hub.emitOverlayControl({ type: "overlay.control", target: "alerts", action: "clear" });
    expect(received).toEqual(["alerts:skip"]);
    broken();
    hub.dispose();
  });
});
