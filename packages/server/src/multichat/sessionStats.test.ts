import { describe, expect, it } from "@effect/vitest";
import type { UnifiedEvent } from "@afklivedesk/contracts";
import { SessionStats } from "./sessionStats.ts";

const user = {
  platform: "tiktok" as const,
  id: "1",
  username: "viewer",
  displayName: "Viewer",
  badges: [],
};

describe("SessionStats", () => {
  it("counts real like totals and ignores simulated events", () => {
    const stats = new SessionStats();
    stats.markLive("tiktok");
    const like: UnifiedEvent = {
      id: "tiktok:like:1",
      platform: "tiktok",
      type: "like",
      timestamp: 1,
      user,
      count: 12,
      total: 40,
      source: {},
      metadata: {},
    };
    stats.record(like);
    stats.record({ ...like, id: "tiktok:like:sim", simulated: true, count: 99, total: 200 });
    const tiktok = stats.snapshot().platforms.find((row) => row.platform === "tiktok");
    // count is 12, but TikTok's room total is 40: the panel must show the real total.
    expect(tiktok?.likes).toBe(40);
    expect(tiktok?.events).toBe(1);
    expect(tiktok?.live).toBe(true);

    stats.record({ ...like, id: "tiktok:like:2", count: 5, total: 48 });
    expect(stats.snapshot().platforms.find((row) => row.platform === "tiktok")?.likes).toBe(48);

    // A stale total never lowers a higher running sum.
    stats.record({ ...like, id: "tiktok:like:3", count: 2, total: 10 });
    expect(stats.snapshot().platforms.find((row) => row.platform === "tiktok")?.likes).toBe(50);
  });

  it("keeps a platform marked live and records a real viewer peak", () => {
    const stats = new SessionStats();
    stats.markLive("kick");
    stats.noteViewers("kick", 18);
    stats.noteViewers("kick", 11);
    const kick = stats.snapshot().platforms.find((row) => row.platform === "kick");
    expect(kick?.live).toBe(true);
    expect(kick?.peakViewers).toBe(18);
    const twitch = stats.snapshot().platforms.find((row) => row.platform === "twitch");
    expect(twitch?.live).toBe(false);
    expect(twitch?.peakViewers).toBeNull();
  });
});
