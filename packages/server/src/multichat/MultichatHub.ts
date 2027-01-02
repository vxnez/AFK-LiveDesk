/**
 * In-memory unified feed: bounded history, deduplication, batching and
 * independent status for each platform. It lives in the server process.
 */
import type {
  MultichatOverlayControl,
  MultichatSettings,
  MultichatSoundboardPlay,
  MultichatStatus,
  ObsStatus,
  OverlayAppearance,
  Platform,
  PlatformStatus,
  RuleStep,
  TtsQueueState,
  UnifiedEvent,
} from "@afklivedesk/contracts";

export interface MultichatAction {
  readonly source: Platform;
  readonly ruleId: string;
  readonly ruleName: string;
  readonly eventId: string;
  readonly steps: ReadonlyArray<RuleStep>;
  readonly timestamp: number;
}

type EventListener = (events: ReadonlyArray<UnifiedEvent>) => void;
type StatusListener = (status: MultichatStatus) => void;
type ActionListener = (action: MultichatAction) => void;
type OverlayControlListener = (control: MultichatOverlayControl) => void;
type SoundboardListener = (play: MultichatSoundboardPlay) => void;
type SettingsListener = (
  settings: MultichatSettings,
  appearance?: OverlayAppearance,
  appearancePresets?: Record<string, import("@afklivedesk/contracts").OverlayAppearancePreset>,
  overlayProfiles?: import("@afklivedesk/contracts").OverlayAppearanceProfiles,
) => void;
type RoomResetListener = (reset: import("@afklivedesk/contracts").MultichatRoomReset) => void;

const PLATFORM_ORDER: ReadonlyArray<Platform> = ["tiktok", "twitch", "kick", "youtube"];

const initialPlatform = (platform: Platform): PlatformStatus => ({
  platform,
  state: "disconnected",
  scopes: [],
  subscriptions: [],
  warnings: [],
});

export class MultichatHub {
  static readonly #MAX_PENDING_EVENTS = 500;
  #events: Array<UnifiedEvent> = [];
  #eventIds = new Set<string>();
  #idQueue: Array<string> = [];
  #maxHistory: number;
  #maxIds = 10_000;
  /** Motivo → cantidad de eventos rechazados por `add()`. Solo diagnóstico, nunca credenciales. */
  #rejections = new Map<string, number>();
  #platforms = new Map<Platform, PlatformStatus>(PLATFORM_ORDER.map((p) => [p, initialPlatform(p)]));
  #obs: ObsStatus = { state: "disconnected", scenes: [] };
  #eventListeners = new Set<EventListener>();
  #statusListeners = new Set<StatusListener>();
  #actionListeners = new Set<ActionListener>();
  #overlayControlListeners = new Set<OverlayControlListener>();
  #soundboardListeners = new Set<SoundboardListener>();
  #settingsListeners = new Set<SettingsListener>();
  #roomResetListeners = new Set<RoomResetListener>();
  #tts: TtsQueueState | undefined;
  #moderation: import("@afklivedesk/contracts").ModerationStatus | undefined;
  #pending: Array<UnifiedEvent> = [];
  #flushTimer: ReturnType<typeof setTimeout> | undefined;
  #now: () => number;

  constructor(options: { maxHistory?: number; now?: () => number } = {}) {
    this.#maxHistory = Math.max(50, Math.min(5_000, options.maxHistory ?? 1_000));
    this.#now = options.now ?? Date.now;
  }

  get status(): MultichatStatus {
    return {
      tiktok: this.#platform("tiktok"),
      twitch: this.#platform("twitch"),
      kick: this.#platform("kick"),
      youtube: this.#platform("youtube"),
      obs: this.#obs,
      ...(this.#tts !== undefined ? { tts: this.#tts } : {}),
      ...(this.#moderation !== undefined ? { moderation: this.#moderation } : {}),
      serverTime: this.#now(),
    };
  }

  #platform(platform: Platform): PlatformStatus {
    return this.#platforms.get(platform) ?? initialPlatform(platform);
  }

  get history(): ReadonlyArray<UnifiedEvent> {
    return this.#events;
  }

  setMaxHistory(limit: number): void {
    this.#maxHistory = Math.max(50, Math.min(5_000, limit));
    if (this.#events.length > this.#maxHistory) this.#events = this.#events.slice(-this.#maxHistory);
  }

  /** Adds an event unless its composite id was already seen. */
  add(event: UnifiedEvent): boolean {
    // A TikTok combo sends intermediate frames (`streaking: true`) that carry the running total and
    // share the canonical combo id with the closing frame. Rules and points already count only the
    // final frame, so the feed drops the chunks here too: each gift shows exactly once in multichat
    // and the HUD, and a redelivered closing frame dedupes by id.
    if (event.type === "gift" && event.gift.streaking === true) {
      this.#noteRejection("giftStreaking");
      return false;
    }
    if (this.#eventIds.has(event.id)) {
      this.#noteRejection("duplicate");
      return false;
    }
    // Events are never rejected for being older than five minutes. A reconnection may replay
    // TikTok events whose timestamp predates the reconnect; they are legitimate and must be kept.
    this.#eventIds.add(event.id);
    this.#idQueue.push(event.id);
    while (this.#idQueue.length > this.#maxIds) {
      const oldest = this.#idQueue.shift();
      if (oldest) this.#eventIds.delete(oldest);
    }
    const last = this.#events.at(-1);
    if (!last || event.timestamp >= last.timestamp) {
      this.#events.push(event);
    } else {
      const index = this.#events.findIndex((candidate) => candidate.timestamp > event.timestamp);
      if (index < 0) this.#events.push(event);
      else this.#events.splice(index, 0, event);
    }
    if (this.#events.length > this.#maxHistory)
      this.#events.splice(0, this.#events.length - this.#maxHistory);
    this.#enqueue(event);
    return true;
  }

  /** Counts a rejected event by reason, for diagnostics only. */
  #noteRejection(reason: string): void {
    const current = this.#rejections.get(reason) ?? 0;
    this.#rejections.set(reason, current + 1);
  }

  /** Returns rejection counts by reason. Keys are internal reason strings, never user data. */
  getRejectionStats(): ReadonlyMap<string, number> {
    return new Map(this.#rejections);
  }

  /** Pushes an event directly to event listeners, bypassing dedup and history.
   * Used when `add()` rejected the event but consumers (WS/HUD/TTS/rules) still need it.
   * Gift `streaking` frames are intentionally not routed here. */
  notifyConsumers(event: UnifiedEvent): void {
    this.#enqueue(event);
  }

  /** A full batch goes out early, so a burst never drops events that history already accepted. */
  #enqueue(event: UnifiedEvent): void {
    this.#pending.push(event);
    if (this.#pending.length < MultichatHub.#MAX_PENDING_EVENTS) {
      this.#scheduleFlush();
      return;
    }
    if (this.#flushTimer) clearTimeout(this.#flushTimer);
    this.#flush();
  }

  /** Applies a partial status to one platform. Undefined values remove the field. */
  patchPlatform(
    platform: Platform,
    patch: { readonly [K in keyof PlatformStatus]?: PlatformStatus[K] | undefined },
  ): void {
    const current = this.#platform(platform);
    const next: Record<string, unknown> = { ...current };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    const status = next as unknown as PlatformStatus;
    this.#platforms.set(platform, status);
    this.#statusChanged();
  }

  patchObs(patch: { readonly [K in keyof ObsStatus]?: ObsStatus[K] | undefined }): void {
    const next: Record<string, unknown> = { ...this.#obs };
    for (const [key, value] of Object.entries(patch)) {
      if (value === undefined) delete next[key];
      else next[key] = value;
    }
    this.#obs = next as unknown as ObsStatus;
    this.#statusChanged();
  }

  onEvents(listener: EventListener): () => void {
    this.#eventListeners.add(listener);
    return () => this.#eventListeners.delete(listener);
  }

  onStatus(listener: StatusListener): () => void {
    this.#statusListeners.add(listener);
    return () => this.#statusListeners.delete(listener);
  }

  onAction(listener: ActionListener): () => void {
    this.#actionListeners.add(listener);
    return () => this.#actionListeners.delete(listener);
  }

  onOverlayControl(listener: OverlayControlListener): () => void {
    this.#overlayControlListeners.add(listener);
    return () => this.#overlayControlListeners.delete(listener);
  }

  emitOverlayControl(control: MultichatOverlayControl): void {
    for (const listener of this.#overlayControlListeners) {
      try {
        listener(control);
      } catch {
        // A broken overlay must not stop the control pipeline.
      }
    }
  }

  onRoomReset(listener: RoomResetListener): () => void {
    this.#roomResetListeners.add(listener);
    return () => this.#roomResetListeners.delete(listener);
  }

  resetRanking(
    platform: import("@afklivedesk/contracts").Platform,
    roomId: string,
    reason: import("@afklivedesk/contracts").MultichatRoomReset["reason"],
  ): void {
    // The ranking overlay owns live accumulators. Remove only synthetic gift/like entries
    // from replay history so test totals never become ranking snapshot data.
    this.#events = this.#events.filter(
      (event) => event.simulated !== true || (event.type !== "gift" && event.type !== "like"),
    );
    this.#pending = this.#pending.filter(
      (event) => event.simulated !== true || (event.type !== "gift" && event.type !== "like"),
    );
    this.#eventIds = new Set(this.#events.map((event) => event.id));
    this.#idQueue = [...this.#eventIds];
    const reset: import("@afklivedesk/contracts").MultichatRoomReset = {
      type: "room.reset",
      platform,
      roomId,
      reason,
    };
    for (const listener of this.#roomResetListeners) {
      try {
        listener(reset);
      } catch {
        // A broken overlay must not stop the room-reset pipeline.
      }
    }
  }

  onSoundboard(listener: SoundboardListener): () => void {
    this.#soundboardListeners.add(listener);
    return () => this.#soundboardListeners.delete(listener);
  }

  emitSoundboard(play: MultichatSoundboardPlay): void {
    for (const listener of this.#soundboardListeners) {
      try {
        listener(play);
      } catch {
        // A broken overlay must not stop the soundboard pipeline.
      }
    }
  }

  /** Publishes the TTS queue state into `status` so dashboards and overlays see it live. */
  setTtsState(state: TtsQueueState | undefined): void {
    this.#tts = state;
    this.#statusChanged();
  }

  setModeration(status: import("@afklivedesk/contracts").ModerationStatus): void {
    this.#moderation = status;
    this.#statusChanged();
  }

  /** Rechecks retained events after moderation rules change. */
  refilter(check: (event: UnifiedEvent) => UnifiedEvent | undefined): void {
    const apply = (events: Array<UnifiedEvent>) => events.flatMap((event) => check(event) ?? []);
    this.#events = apply(this.#events);
    this.#pending = apply(this.#pending);
  }

  emitAction(action: MultichatAction): void {
    for (const listener of this.#actionListeners) {
      try {
        listener(action);
      } catch {
        // A broken overlay must not stop the event pipeline.
      }
    }
  }

  dispose(): void {
    if (this.#flushTimer) clearTimeout(this.#flushTimer);
    this.#flushTimer = undefined;
    this.#pending.length = 0;
    this.#events.length = 0;
    this.#eventIds.clear();
    this.#idQueue.length = 0;
    this.#tts = undefined;
    this.#eventListeners.clear();
    this.#statusListeners.clear();
    this.#actionListeners.clear();
    this.#overlayControlListeners.clear();
    this.#soundboardListeners.clear();
    this.#settingsListeners.clear();
    this.#roomResetListeners.clear();
  }

  #scheduleFlush(): void {
    if (this.#flushTimer) return;
    this.#flushTimer = setTimeout(() => this.#flush(), 50);
  }

  #flush(): void {
    this.#flushTimer = undefined;
    if (this.#pending.length === 0) return;
    const batch = this.#pending;
    this.#pending = [];
    for (const listener of this.#eventListeners) {
      try {
        listener(batch);
      } catch {
        // One slow/broken socket must not stop the rest.
      }
    }
    this.#statusChanged();
  }

  #statusChanged(): void {
    const status = this.status;
    for (const listener of this.#statusListeners) {
      try {
        listener(status);
      } catch {
        // Ignore listener failure.
      }
    }
  }

  onSettingsChange(listener: SettingsListener): () => void {
    this.#settingsListeners.add(listener);
    return () => this.#settingsListeners.delete(listener);
  }

  emitSettingsChange(
    settings: MultichatSettings,
    appearance?: OverlayAppearance,
    appearancePresets?: Record<string, import("@afklivedesk/contracts").OverlayAppearancePreset>,
    overlayProfiles?: import("@afklivedesk/contracts").OverlayAppearanceProfiles,
  ): void {
    for (const listener of this.#settingsListeners) {
      try {
        listener(settings, appearance, appearancePresets, overlayProfiles);
      } catch {
        // A broken overlay must not stop the settings pipeline.
      }
    }
  }
}
