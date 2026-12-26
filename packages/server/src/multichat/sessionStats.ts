/**
 * Session counters for the Estadísticas panel.
 * Simulated events are ignored. A platform is listed only after it was live.
 */
import type { MultichatSessionStats, Platform, PlatformSessionStats, UnifiedEvent } from "@afklivedesk/contracts";

const PLATFORMS: ReadonlyArray<Platform> = ["tiktok", "twitch", "kick", "youtube"];

const emptyPlatform = (platform: Platform): PlatformSessionStats => ({
  platform,
  live: false,
  events: 0,
  chat: 0,
  gifts: 0,
  coins: 0,
  likes: 0,
  follows: 0,
  shares: 0,
  joins: 0,
  subs: 0,
  giftSubs: 0,
  bits: 0,
  raids: 0,
  raidViewers: 0,
  questions: 0,
  peakViewers: null,
});

export class SessionStats {
  readonly #platforms = new Map<Platform, PlatformSessionStats>(
    PLATFORMS.map((platform) => [platform, emptyPlatform(platform)]),
  );

  markLive(platform: Platform): void {
    const current = this.#platforms.get(platform) ?? emptyPlatform(platform);
    if (current.live) return;
    this.#platforms.set(platform, { ...current, live: true });
  }

  noteViewers(platform: Platform, viewers: number): void {
    if (!Number.isFinite(viewers) || viewers < 0) return;
    const current = this.#platforms.get(platform) ?? emptyPlatform(platform);
    if (!current.live) return;
    const peak = current.peakViewers === null ? viewers : Math.max(current.peakViewers, viewers);
    this.#platforms.set(platform, { ...current, peakViewers: peak });
  }

  record(event: UnifiedEvent): void {
    if (event.simulated === true) return;
    const current = this.#platforms.get(event.platform) ?? emptyPlatform(event.platform);
    if (!current.live) return;
    const next = { ...current, events: current.events + 1 };
    switch (event.type) {
      case "chat":
        next.chat += 1;
        break;
      case "gift":
        next.gifts += 1;
        next.coins += event.gift.totalCoins;
        break;
      case "like":
        // TikTok reports the room total on each like. Batches can be missed, so keep
        // the higher of the running sum and that total (same rule as Session stats).
        next.likes = Math.max(next.likes + event.count, event.total);
        break;
      case "follow":
        next.follows += 1;
        break;
      case "share":
        next.shares += 1;
        break;
      case "join":
        next.joins += 1;
        break;
      case "subscribe":
      case "resubscribe":
        next.subs += 1;
        break;
      case "giftSubscribe":
        next.giftSubs += event.count;
        break;
      case "bits":
        next.bits += event.bits;
        break;
      case "raid":
        next.raids += 1;
        next.raidViewers += event.viewers;
        break;
      case "question":
        next.questions += 1;
        break;
      case "viewers":
        this.#platforms.set(event.platform, next);
        this.noteViewers(event.platform, event.viewers);
        return;
      default:
        break;
    }
    this.#platforms.set(event.platform, next);
  }

  snapshot(): MultichatSessionStats {
    return {
      platforms: PLATFORMS.map((platform) => this.#platforms.get(platform) ?? emptyPlatform(platform)),
    };
  }
}
