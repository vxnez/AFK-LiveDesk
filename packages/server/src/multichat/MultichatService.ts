/**
 * Multichat orchestration service.
 *
 * TikTok is observed through the existing SessionManager (never replaced). Twitch, OBS,
 * Kick and YouTube Live are optional adapters. Statuses are independent, so losing one
 * platform cannot interrupt the other.
 */
import {
  CreatePollRequest,
  DEFAULT_DISCORD_MESSAGE_TEMPLATE,
  EVENT_CATALOG,
  MultichatSettings,
  normalizeUsername,
  SaveAlertSettingsRequest,
  SaveChatSettingsRequest,
  SaveDiscordSettingsRequest,
  SaveKickSettingsRequest,
  SaveObsSettingsRequest,
  SaveSoundboardPadRequest,
  SaveTtsSettingsRequest,
  SaveTwitchSettingsRequest,
  SaveWheelRequest,
  SaveYouTubeSettingsRequest,
  sanitizeTtsMessage,
  sanitizeTtsNickname,
  SendTwitchMessageRequest,
  SimulateEventRequest,
  SimulateEventResult,
  UnifiedEvent,
  UnifiedRule,
  Username,
  type DeviceAuthStart,
  type DiscordTestResult,
  type ObsStep,
  type Platform,
  type PollState,
  type RuleGiftOverlap,
  type RuleStep,
  type SoundboardPad,
  type SpeakStep,
  type TtsControlAction,
  type TtsQueueState,
  type UpdateChannel,
  type WheelSegment,
  type WheelSpin,
} from "@afklivedesk/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { DiscordNotifier, type DiscordFetch, type DiscordStreamInfo } from "../discord/DiscordNotifier.ts";
import { ObsClient, type ObsSocketFactory, type ObsStreamStateEvent } from "../obs/ObsClient.ts";
import { SessionManager } from "../SessionManager.ts";
import { TtsQueue } from "../tts/TtsQueue.ts";
import { isMostlySpanish } from "../tts/languageFilter.ts";
import { CounterStore, scratchDriver } from "../rules/counters.ts";
import { PointsStore } from "../points/PointsStore.ts";
import type { CounterDriver } from "../rules/evaluate.ts";
import { MultichatHub, type MultichatAction } from "./MultichatHub.ts";
import { normalizeTikTokEvent } from "./normalizeTikTok.ts";
import { PollManager } from "./poll.ts";
import { SoundboardStore } from "./soundboard.ts";
import { WheelManager, WheelStore } from "./wheel.ts";
import {
  DISCORD_WEBHOOK_KEY,
  MemorySecretStorage,
  OBS_PASSWORD_KEY,
  makeTwitchSecretStore,
  type SecretStorage,
} from "./secrets.ts";
import { MultichatSettingsStore, UnifiedRulesStore } from "./store.ts";
import { KickConnector } from "./connectors/KickConnector.ts";
import { YouTubeConnector } from "./connectors/YouTubeConnector.ts";
import { localizeGiftName } from "./giftLocalization.ts";
import { TwitchChatIrc } from "../twitch/TwitchChatIrc.ts";
import { TwitchClient } from "../twitch/TwitchClient.ts";

export interface MultichatOptions {
  readonly dataDir?: string;
  /** Credential store supplied by the host app. Defaults to an in-memory store. */
  readonly secrets?: SecretStorage;
  /** Optional default Twitch client id, e.g. from the environment. */
  readonly twitchClientId?: string;
  readonly now?: () => number;
  /**
   * Persistent named counters. Defaults to a store loaded from
   * `<dataDir>/multichat/counters.json` (in memory when there is no data directory).
   */
  readonly counters?: CounterStore;
  /** Test seam: creates the OBS WebSocket. Defaults to the platform `WebSocket`. */
  readonly obsSocketFactory?: ObsSocketFactory;
  /** Optional local/env Discord webhook URL fallback when none is saved in secret storage. */
  readonly discordWebhookUrl?: string;
  /** Test seams for the Discord notifier. */
  readonly discordFetch?: DiscordFetch;
  readonly discordSleep?: (ms: number) => Promise<void>;
  readonly discordNow?: () => number;
  /** How long a non-live session status must persist before clearing the live lock. Default 15 s. */
  readonly streamEndGraceMs?: number;
}

export interface MultichatServiceShape {
  readonly hub: MultichatHub;
  readonly getSettings: Effect.Effect<MultichatSettings>;
  readonly saveTwitchSettings: (
    request: SaveTwitchSettingsRequest,
  ) => Effect.Effect<MultichatSettings, Error>;
  readonly saveChatSettings: (request: SaveChatSettingsRequest) => Effect.Effect<MultichatSettings, Error>;
  readonly saveObsSettings: (request: SaveObsSettingsRequest) => Effect.Effect<MultichatSettings, Error>;
  readonly saveTtsSettings: (request: SaveTtsSettingsRequest) => Effect.Effect<MultichatSettings, Error>;
  readonly saveAlertSettings: (request: SaveAlertSettingsRequest) => Effect.Effect<MultichatSettings, Error>;
  readonly saveDiscordSettings: (
    request: SaveDiscordSettingsRequest,
  ) => Effect.Effect<MultichatSettings, Error>;
  /** Sends an internal test notification without using the live lock or cooldown. */
  readonly testDiscordNotification: Effect.Effect<DiscordTestResult, Error>;
  /** Persists the updater release channel (Configuración → Actualizaciones). */
  readonly saveUpdateChannel: (channel: UpdateChannel) => Effect.Effect<MultichatSettings, Error>;
  /** Applies a real-time queue control and returns the new state. */
  readonly ttsControl: (action: TtsControlAction) => Effect.Effect<TtsQueueState>;
  readonly ttsState: TtsQueueState;
  readonly getSoundboard: Effect.Effect<ReadonlyArray<SoundboardPad>>;
  readonly saveSoundboardPad: (request: SaveSoundboardPadRequest) => Effect.Effect<SoundboardPad, Error>;
  readonly removeSoundboardPad: (id: string) => Effect.Effect<boolean, Error>;
  /** Updates unified rules and soundboard pads after a library file URL changed. */
  readonly rewriteMediaUrl: (from: string, to: string) => Effect.Effect<void, Error>;
  /** Current poll state (open or last closed), or null when cleared. */
  readonly getPoll: Effect.Effect<PollState | null>;
  /** Creates and opens a poll, replacing any running one. Auto-closes after durationSec when set. */
  readonly createPoll: (request: CreatePollRequest) => Effect.Effect<PollState, Error>;
  /** Closes the open poll, picks the winner and announces it. Idempotent. */
  readonly closePoll: Effect.Effect<PollState | null>;
  /** Removes the poll and clears every overlay. */
  readonly clearPoll: Effect.Effect<void>;
  readonly getWheel: Effect.Effect<ReadonlyArray<WheelSegment>>;
  readonly saveWheel: (request: SaveWheelRequest) => Effect.Effect<ReadonlyArray<WheelSegment>, Error>;
  /** Draws a weighted winner, broadcasts the spin and runs the winning action afterwards. */
  readonly spinWheel: (platform?: Platform) => Effect.Effect<WheelSpin, Error>;
  readonly connectTikTok: (
    input: string,
  ) => Effect.Effect<import("@afklivedesk/contracts").MultichatStatus, Error>;
  readonly disconnectTikTok: Effect.Effect<void>;
  /** Clears live ranking buffers and broadcasts a room reset to overlays. */
  readonly resetRanking: Effect.Effect<void>;
  readonly connectTwitch: Effect.Effect<unknown, Error>;
  readonly disconnectTwitch: Effect.Effect<void>;
  readonly saveKickSettings: (request: SaveKickSettingsRequest) => Effect.Effect<MultichatSettings, Error>;
  readonly saveYouTubeSettings: (
    request: SaveYouTubeSettingsRequest,
  ) => Effect.Effect<MultichatSettings, Error>;
  readonly connectKick: (
    channel?: string,
  ) => Effect.Effect<import("@afklivedesk/contracts").MultichatStatus, Error>;
  readonly disconnectKick: Effect.Effect<void>;
  readonly connectYouTube: (
    source?: string,
  ) => Effect.Effect<import("@afklivedesk/contracts").MultichatStatus, Error>;
  readonly disconnectYouTube: Effect.Effect<void>;
  readonly startTwitchAuth: Effect.Effect<DeviceAuthStart, Error>;
  readonly twitchAuthState: Effect.Effect<unknown>;
  readonly logoutTwitch: Effect.Effect<void, Error>;
  readonly sendTwitchMessage: (request: SendTwitchMessageRequest) => Effect.Effect<unknown, Error>;
  readonly connectObs: Effect.Effect<void, Error>;
  readonly disconnectObs: Effect.Effect<void>;
  readonly refreshObsScenes: Effect.Effect<ReadonlyArray<string>, Error>;
  readonly setObsScene: (scene: string) => Effect.Effect<void, Error>;
  readonly getRules: Effect.Effect<import("@afklivedesk/contracts").UnifiedRuleSet>;
  /** Current values of the persistent named counters (`{count:clave}`). */
  readonly getCounters: Effect.Effect<import("../rules/counters.ts").CounterValues>;
  readonly saveRules: (
    revision: number,
    rules: ReadonlyArray<UnifiedRule>,
  ) => Effect.Effect<import("@afklivedesk/contracts").UnifiedRuleSet, Error>;
  /** Evaluates a local test event. It never enters history, points or real stats. */
  readonly simulateEvent: (request: SimulateEventRequest) => Effect.Effect<SimulateEventResult, Error>;
  /**
   * Re-reads every multichat store from disk after a backup import. Settings changes only
   * take effect on the next explicit connect; live connections keep running untouched.
   */
  readonly reloadFromDisk: Effect.Effect<void, Error>;
  readonly status: import("@afklivedesk/contracts").MultichatStatus;
}

export class MultichatService extends Context.Service<MultichatService, MultichatServiceShape>()(
  "@afklivedesk/server/MultichatService",
) {}

/** Runs an async adapter call and normalizes thrown values into Error. */
const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, Error> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  });

/** Runs a synchronous call that may throw, normalizing the failure into Error. */
const attemptSync = <A>(run: () => A): Effect.Effect<A, Error> =>
  Effect.try({ try: run, catch: (cause) => (cause instanceof Error ? cause : new Error(String(cause))) });

const EVENT_COMPATIBILITY = new Map(EVENT_CATALOG.events.map((event) => [event.id, event.compatibility]));
const EVENT_SUPPORT = new Map(EVENT_CATALOG.events.map((event) => [event.id, event.supportedPlatforms]));

/** Accepts a bare slug, @handle or kick.com URL and keeps only the lowercase channel name. */
const normalizeKickChannel = (value: string): string =>
  value
    .trim()
    .replace(/^https?:\/\/(?:www\.)?kick\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/+.*$/, "")
    .toLowerCase();

const amountOf = (event: UnifiedEvent): number => {
  switch (event.type) {
    case "gift":
      return event.gift.totalCoins;
    case "giftSubscribe":
      return event.count;
    case "bits":
      return event.bits;
    case "raid":
      return event.viewers;
    case "subscribe":
      return event.months ?? 1;
    case "resubscribe":
      return event.months;
    case "like":
      return event.count;
    case "viewers":
      return event.viewers;
    default:
      return 0;
  }
};

const keywordOf = (event: UnifiedEvent): string => {
  if (event.type === "chat") return event.message.text;
  if (event.type === "bits") return event.message ?? "";
  if (event.type === "resubscribe") return event.message ?? "";
  if (event.type === "question") return event.question;
  return "";
};

const templates = (event: UnifiedEvent): Record<string, string> => {
  const user = event.user;
  const giftName = event.type === "gift" ? event.gift.name : "";
  const count =
    event.type === "gift"
      ? String(event.gift.count)
      : event.type === "giftSubscribe"
        ? String(event.count)
        : event.type === "bits"
          ? String(event.bits)
          : event.type === "raid"
            ? String(event.viewers)
            : "1";
  const coins =
    event.type === "gift" ? String(event.gift.totalCoins) : event.type === "bits" ? String(event.bits) : "0";
  const months =
    event.type === "subscribe"
      ? String(event.months ?? 1)
      : event.type === "resubscribe"
        ? String(event.months)
        : "0";
  const text = keywordOf(event);
  // Command arguments: when the message starts with `!word`, `{args}` is the rest of the text.
  const tokens = text.trim() ? text.trim().split(/\s+/) : [];
  const isCommand = tokens[0]?.startsWith("!") === true;
  return {
    nickname: user?.displayName ?? "",
    username: user?.username ?? "",
    giftName,
    count,
    coins,
    comment: text,
    message: text,
    bits: event.type === "bits" ? String(event.bits) : "0",
    viewers: event.type === "raid" || event.type === "viewers" ? String(event.viewers) : "0",
    tier: "tier" in event && typeof event.tier === "string" ? event.tier : "",
    likes: event.type === "like" ? String(event.count) : "0",
    months,
    followers: "",
    points: "",
    args: isCommand ? tokens.slice(1).join(" ") : "",
    arg1: isCommand ? (tokens[1] ?? "") : "",
    arg2: isCommand ? (tokens[2] ?? "") : "",
  };
};

const fill = (template: string, values: Record<string, string>): string =>
  template.replace(/\{(\w+(?::[^{}]+)?)\}/gi, (whole, name: string) => {
    // Own keys only: a template `{constructor}` must not read Object.prototype.
    if (Object.hasOwn(values, name)) return values[name]!;
    const lower = name.toLowerCase();
    return Object.hasOwn(values, lower) ? values[lower]! : whole;
  });

/** The rule's own counter: the key of its first `counter` step. `{count}` reads it when it has one. */
const ownCounterKey = (rule: UnifiedRule): string | undefined => {
  for (const step of rule.steps) if (step.kind === "counter") return step.key;
  return undefined;
};

/** Every `{count:clave}` key the rule's steps read. */
const referencedCounterKeys = (steps: ReadonlyArray<RuleStep>): Array<string> => {
  const keys = new Set<string>();
  for (const step of steps) {
    for (const value of Object.values(step)) {
      if (typeof value !== "string") continue;
      for (const match of value.matchAll(/\{count:([^{}]+)\}/gi)) {
        if (match[1] !== undefined) keys.add(match[1]);
      }
    }
  }
  return [...keys];
};

/** Runs one `obs` step against the live connection. Throws (→ activity-log warning) on refusal. */
const executeObsStep = async (client: ObsClient, step: ObsStep): Promise<void> => {
  if (step.action === "set_scene") {
    if (step.sceneName !== undefined) await client.setScene(step.sceneName);
    return;
  }
  if (step.sourceName === undefined) return;
  const visible = step.action === "toggle_source" ? "toggle" : (step.visible ?? "toggle");
  await client.setSceneItemVisible(step.sceneName, step.sourceName, visible);
};

const renderRule = (rule: UnifiedRule, event: UnifiedEvent, counters?: CounterDriver): MultichatAction => {
  const values: Record<string, string> = templates(event);
  const command = rule.trigger.command?.trim();
  if (command !== undefined && command !== "") {
    // The trigger already matched the first token: everything after it is the command's
    // arguments, with or without the leading "!".
    const tokens = keywordOf(event).trim().split(/\s+/);
    values.args = tokens.slice(1).join(" ");
    values.arg1 = tokens[1] ?? "";
    values.arg2 = tokens[2] ?? "";
  }
  const own = ownCounterKey(rule);
  if (counters) {
    for (const key of referencedCounterKeys(rule.steps)) values[`count:${key}`] = String(counters.get(key));
    // A rule with its own counter reads it through `{count}`; otherwise the event keeps it.
    if (own !== undefined) values.count = String(counters.get(own));
  }
  const steps: Array<RuleStep> = [];
  if (rule.introSound) {
    steps.push({ ...rule.introSound, kind: "sound", intro: true });
  }
  for (const step of rule.steps) {
    switch (step.kind) {
      case "sound":
        steps.push(step);
        break;
      case "counter": {
        // Applied in step order, so later steps already see the new value.
        if (counters) {
          const next = counters.apply(step.op, step.key, step.value ?? 1);
          values[`count:${step.key}`] = String(next);
          if (step.key === own) values.count = String(next);
        }
        steps.push(step);
        break;
      }
      case "obs":
        steps.push({
          ...step,
          ...(step.sceneName !== undefined ? { sceneName: fill(step.sceneName, values) } : {}),
          ...(step.sourceName !== undefined ? { sourceName: fill(step.sourceName, values) } : {}),
        });
        break;
      case "media":
        steps.push({ ...step, ...(step.text ? { text: fill(step.text, values) } : {}) });
        break;
      case "speak": {
        // Only the spoken nickname is cleaned. Other steps keep the viewer's name as typed.
        const spoken = {
          ...values,
          nickname: sanitizeTtsNickname(values.nickname ?? "", values.username),
        };
        const text = sanitizeTtsMessage(fill(step.text, spoken));
        if (text !== "") steps.push({ ...step, text });
        break;
      }
      case "obsScene":
        steps.push({ ...step, scene: fill(step.scene, values) });
        break;
      case "webhook":
        steps.push({
          ...step,
          url: fill(step.url, values),
          ...(step.body ? { body: fill(step.body, values) } : {}),
        });
        break;
    }
  }
  return {
    source: event.platform,
    ruleId: rule.id,
    ruleName: rule.name,
    eventId: event.id,
    steps,
    timestamp: Date.now(),
  };
};

/** Canonical gift id list for a rule: `giftIds` plus the legacy single `giftId`, deduplicated. */
const ruleGiftIds = (rule: UnifiedRule): ReadonlyArray<string> => {
  const giftIds = rule.trigger.giftIds ?? [];
  if (!rule.trigger.giftId && giftIds.length === 0) return [];
  const ids = new Set<string>(giftIds);
  if (rule.trigger.giftId) ids.add(rule.trigger.giftId);
  return [...ids];
};

/** Rules with no platform list apply everywhere, so they overlap any other rule. */
const platformsOverlap = (a: UnifiedRule, b: UnifiedRule): boolean =>
  a.platforms.length === 0 ||
  b.platforms.length === 0 ||
  a.platforms.some((platform) => b.platforms.includes(platform));

/** Enabled rules that target the same gift id on an overlapping platform, deterministic by gift id and rule order. */
const giftRuleOverlaps = (rules: ReadonlyArray<UnifiedRule>): ReadonlyArray<RuleGiftOverlap> => {
  const byGift = new Map<string, Array<UnifiedRule>>();
  for (const rule of rules) {
    if (!rule.enabled) continue;
    for (const giftId of ruleGiftIds(rule)) {
      const owners = byGift.get(giftId);
      if (owners) owners.push(rule);
      else byGift.set(giftId, [rule]);
    }
  }
  const overlaps: Array<RuleGiftOverlap> = [];
  for (const giftId of [...byGift.keys()].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b))) {
    const owners = (byGift.get(giftId) ?? []).filter((rule, _, all) =>
      all.some((other) => other !== rule && platformsOverlap(rule, other)),
    );
    if (owners.length < 2) continue;
    const named = owners.find((rule) => rule.trigger.giftName)?.trigger.giftName;
    // Surface the diamond tier only when every overlapping rule agrees on it, so the
    // indicator never claims a tier that one of the rules does not target.
    const tiers = new Set(owners.map((rule) => rule.trigger.diamondTier));
    const tier =
      tiers.size === 1 && owners[0]?.trigger.diamondTier !== undefined
        ? owners[0].trigger.diamondTier
        : undefined;
    overlaps.push({
      giftId,
      ...(named ? { giftName: named } : {}),
      ...(tier !== undefined ? { diamondTier: tier } : {}),
      ruleIds: owners.map((rule) => rule.id),
      ruleNames: owners.map((rule) => rule.name),
    });
  }
  return overlaps;
};

export const make = (options: MultichatOptions = {}) =>
  Effect.gen(function* () {
    const layerScope = yield* Effect.scope;
    const manager = yield* SessionManager;
    const settingsStore = yield* attempt(() => MultichatSettingsStore.load(options.dataDir));
    let settings = settingsStore.value;
    const envClientId = options.twitchClientId ?? process.env.TWITCH_CLIENT_ID ?? "";
    if (!settings.twitch.clientId && envClientId) {
      settings = { ...settings, twitch: { ...settings.twitch, clientId: envClientId } };
    }
    const secrets = options.secrets ?? new MemorySecretStorage();
    const fallbackDiscordWebhookUrl = (
      options.discordWebhookUrl ??
      process.env.AFKLIVEDESK_DISCORD_WEBHOOK_URL ??
      process.env.DISCORD_WEBHOOK_URL ??
      ""
    ).trim();
    let storedDiscordWebhookUrl = (
      (yield* attempt(() => secrets.get(DISCORD_WEBHOOK_KEY))) ?? ""
    ).trim();
    const discordWebhookUrlNow = (): string => storedDiscordWebhookUrl || fallbackDiscordWebhookUrl;
    const withDiscordPresence = (next: MultichatSettings): MultichatSettings => ({
      ...next,
      discord: { ...next.discord, hasWebhookUrl: discordWebhookUrlNow().length > 0 },
    });
    settings = withDiscordPresence(settings);
    const rulesStore = yield* attempt(() => UnifiedRulesStore.load(options.dataDir));
    const maxHistory = settings.chat.historyLimit;
    const hub = new MultichatHub({ maxHistory, ...(options.now ? { now: options.now } : {}) });
    hub.patchObs({
      appearance: settings.obs.appearance,
      overlayProfiles: settings.obs.overlayProfiles,
    });
    const soundboardStore = yield* attempt(() => SoundboardStore.load(options.dataDir));
    // Speak steps run through this queue instead of emitting straight to the overlays.
    const ttsQueue = new TtsQueue({
      settings: () => settings.tts,
      dispatch: (item) =>
        hub.emitAction({
          source: item.context.source,
          ruleId: item.context.ruleId,
          ruleName: item.context.ruleName,
          eventId: item.context.eventId,
          steps: [item.step],
          timestamp: options.now?.() ?? Date.now(),
        }),
      control: (action) => hub.emitOverlayControl({ type: "overlay.control", target: "tts", action }),
      onState: (state) => hub.setTtsState(state),
      ...(options.now ? { now: options.now } : {}),
    });
    hub.setTtsState(ttsQueue.state);
    let obsPassword = (yield* attempt(() => secrets.get(OBS_PASSWORD_KEY))) ?? "";
    let obs: ObsClient | undefined;
    let twitch: TwitchClient | undefined;
    let twitchIrc: TwitchChatIrc | undefined;
    let kick: KickConnector | undefined;
    let youtube: YouTubeConnector | undefined;
    let tiktokFiber: Fiber.Fiber<void, never> | undefined;
    let tiktokUsername: string | undefined;
    const ruleGlobal = new Map<string, number>();
    const ruleUsers = new Map<string, number>();
    const counters = options.counters ?? (yield* attempt(() => CounterStore.load(options.dataDir)));
    // TikTok broadcaster account id, for the `broadcaster` role on that platform.
    let tiktokBroadcasterId: string | undefined;
    let evalTick = 0;
    let warnSeq = 0;

    const notifierNow = options.discordNow ?? options.now;
    const discordNotifier = new DiscordNotifier({
      getConfig: () => ({
        enabled: settings.discord.enabled,
        webhookUrl: discordWebhookUrlNow(),
        messageTemplate: settings.discord.messageTemplate,
        cooldownMs: settings.discord.cooldownMs,
      }),
      ...(notifierNow ? { now: notifierNow } : {}),
      ...(options.discordFetch ? { fetch: options.discordFetch } : {}),
      ...(options.discordSleep ? { sleep: options.discordSleep } : {}),
    });

    const streamEndGraceMs = Math.max(0, options.streamEndGraceMs ?? 15_000);
    let sessionEndTimer: ReturnType<typeof setTimeout> | undefined;
    let obsEndTimer: ReturnType<typeof setTimeout> | undefined;
    let sessionLive = false;
    let obsLive = false;
    let obsConnected = false;
    let obsGeneration = 0;

    const cleanHandle = (value: string | undefined): string =>
      (value ?? "").trim().replace(/^@+/, "");
    const tiktokLiveUrl = (handle: string): string =>
      handle ? `https://www.tiktok.com/@${handle}/live` : "";

    const sessionStreamInfo = (
      status?: import("@afklivedesk/contracts").SessionStatus,
    ): DiscordStreamInfo => {
      const handle = cleanHandle(status?.username || tiktokUsername || settings.tiktok.username);
      const display = status?.owner?.nickname?.trim() || handle || "TikTok";
      const title = status?.title?.trim() || (handle ? `En vivo en TikTok (@${handle})` : "En vivo en TikTok");
      return { streamer: display, title, url: tiktokLiveUrl(handle) };
    };

    const obsStreamInfo = (): DiscordStreamInfo => {
      const handle = cleanHandle(tiktokUsername || settings.tiktok.username);
      return {
        streamer: handle || "AFK Live Desk",
        title: handle ? `Transmisión en vivo de @${handle}` : "Transmisión en vivo",
        url: tiktokLiveUrl(handle),
      };
    };

    const clearSessionEndTimer = (): void => {
      if (sessionEndTimer !== undefined) clearTimeout(sessionEndTimer);
      sessionEndTimer = undefined;
    };

    const clearObsEndTimer = (): void => {
      if (obsEndTimer !== undefined) clearTimeout(obsEndTimer);
      obsEndTimer = undefined;
    };

    const endSessionStream = (): void => {
      clearSessionEndTimer();
      if (!sessionLive) return;
      sessionLive = false;
      discordNotifier.onStreamEnded("session");
    };

    const endObsStream = (): void => {
      clearObsEndTimer();
      if (!obsLive) return;
      obsLive = false;
      discordNotifier.onStreamEnded("obs");
    };

    const observeSessionStatus = (
      status: import("@afklivedesk/contracts").SessionStatus,
    ): void => {
      const handle = cleanHandle(status.username || tiktokUsername);
      if (handle === "demo") return;
      if (status.state === "live") {
        clearSessionEndTimer();
        if (!sessionLive) {
          sessionLive = true;
          void discordNotifier.onStreamStarted("session", sessionStreamInfo(status));
        }
        return;
      }
      if (!sessionLive || sessionEndTimer !== undefined) return;
      // Transient reconnects keep the live lock; only a sustained disconnect clears it.
      sessionEndTimer = setTimeout(() => {
        sessionEndTimer = undefined;
        if (!sessionLive) return;
        sessionLive = false;
        discordNotifier.onStreamEnded("session");
      }, streamEndGraceMs);
    };

    const observeObsStreamState = (event: ObsStreamStateEvent): void => {
      const started =
        event.outputState === "OBS_WEBSOCKET_OUTPUT_STARTED" ||
        (event.outputActive && event.outputState !== "OBS_WEBSOCKET_OUTPUT_STOPPING");
      if (started) {
        clearObsEndTimer();
        if (!obsLive) {
          obsLive = true;
          void discordNotifier.onStreamStarted("obs", obsStreamInfo());
        }
        return;
      }
      const stopped =
        event.outputState === "OBS_WEBSOCKET_OUTPUT_STOPPED" ||
        (event.outputActive === false && event.outputState !== "OBS_WEBSOCKET_OUTPUT_STOPPING");
      if (stopped) endObsStream();
    };

    /** Non-blocking activity-log warning for a rule whose server-side action failed. */
    const ruleWarning = (rule: UnifiedRule, event: UnifiedEvent, message: string): void => {
      warnSeq += 1;
      hub.add({
        type: "system",
        id: `rule-warning:${rule.id}:${event.id}:${warnSeq}`,
        platform: event.platform,
        timestamp: options.now?.() ?? Date.now(),
        source: { ruleId: rule.id, ruleName: rule.name },
        metadata: { generatedBy: "rule-engine", warning: true },
        originalType: "rule-warning",
        text: message,
      });
    };

    /**
     * Emits an evaluated rule. Non-speak steps play immediately; speak steps go
     * through the anti-spam queue (when enabled), which emits them one by one as
     * it drains, so the overlays never have to hold the whole chat backlog.
     */
    const emitVisible = (
      action: MultichatAction,
      visible: ReadonlyArray<RuleStep>,
      event: UnifiedEvent,
    ): void => {
      // A speak step only reads chat-like text. If Spanish-only is on and the
      // comment is clearly English, keep the visual/other steps but skip TTS.
      const comment = keywordOf(event);
      const skipSpeech = settings.ttsOnlySpanish && comment.trim().length > 0 && !isMostlySpanish(comment);
      const speakSteps = skipSpeech ? [] : visible.filter((step): step is SpeakStep => step.kind === "speak");
      const immediate = visible.filter((step) => step.kind !== "speak");
      if (immediate.length > 0) hub.emitAction({ ...action, steps: immediate });
      if (speakSteps.length === 0) return;
      if (!settings.tts.enabled) {
        hub.emitAction({ ...action, steps: speakSteps });
        return;
      }
      const userKey = event.user?.id ?? event.user?.username ?? "unknown";
      const context = {
        source: action.source,
        ruleId: action.ruleId,
        ruleName: action.ruleName,
        eventId: action.eventId,
      };
      for (const step of speakSteps) ttsQueue.submit({ platform: event.platform, userKey, step, context });
    };

    // ---- live interactivity: chat polls and prize wheel ----
    const wheelStore = yield* attempt(() => WheelStore.load(options.dataDir));
    const pointsOption = yield* Effect.serviceOption(PointsStore);

    /** Adds a system event to the activity log and returns it, so announcements can reuse it. */
    const addSystemEvent = (
      id: string,
      platform: Platform,
      originalType: string,
      text: string,
      ruleId: string,
      ruleName: string,
    ): UnifiedEvent => {
      const event: UnifiedEvent = {
        type: "system",
        id,
        platform,
        timestamp: options.now?.() ?? Date.now(),
        source: { ruleId, ruleName },
        metadata: { generatedBy: ruleId },
        originalType,
        text,
      };
      hub.add(event);
      return event;
    };

    /** Speaks a line through the normal TTS pipeline (queue when enabled). */
    const speakNow = (step: SpeakStep, event: UnifiedEvent): void => {
      // Poll and wheel lines don't go through the rule renderer, so they get the same
      // mention/symbol cleanup here before reaching the queue.
      const text = sanitizeTtsMessage(step.text);
      if (text === "") return;
      const spoken: SpeakStep = { ...step, text };
      emitVisible(
        {
          source: event.platform,
          ruleId: "interactivity",
          ruleName: "Interacción en vivo",
          eventId: event.id,
          steps: [spoken],
          timestamp: event.timestamp,
        },
        [spoken],
        event,
      );
    };

    const pollManager = new PollManager({
      ...(options.now ? { now: options.now } : {}),
      broadcast: (poll) => hub.emitPoll(poll),
      announce: (text, platform) => {
        const stamp = options.now?.() ?? Date.now();
        const event = addSystemEvent(`poll:${stamp}`, platform, "poll-result", text, "poll", "Encuestas");
        speakNow({ kind: "speak", text: text.slice(0, 300) }, event);
      },
    });

    const wheelManager = new WheelManager({
      store: wheelStore,
      ...(options.now ? { now: options.now } : {}),
      broadcast: (spin) => hub.emitWheel(spin),
      onAction: (segment, spin) => {
        const platform: Platform = spin.platform ?? "tiktok";
        const event = addSystemEvent(
          `wheel:${spin.spinId}`,
          platform,
          "wheel-result",
          `Ruleta: ${segment.label}`,
          "wheel",
          "Ruleta",
        );
        if (segment.tts !== undefined) speakNow({ kind: "speak", text: segment.tts.slice(0, 300) }, event);
        if (segment.ruleId !== undefined) evaluateRules(event, { ruleId: segment.ruleId });
      },
    });

    /** Chat hooks: poll votes on any platform. */
    const handleInteractivity = (event: UnifiedEvent): void => {
      if (event.type !== "chat") return;
      const user = event.user;
      const userId = user.id ?? user.username.toLowerCase();
      if (userId === "") return;
      pollManager.handleEvent(event);
    };

    const evaluateRules = (
      event: UnifiedEvent,
      evaluation: { readonly simulate?: boolean; readonly ruleId?: string } = {},
    ): ReadonlyArray<MultichatAction> => {
      // Unified rules are additive to the original TikTok RuleEngine. The old
      // rules live in a separate store and are never evaluated twice here.
      //
      // A streakable TikTok gift arrives as several frames: every intermediate chunk of the
      // combo is its own event with `streaking: true`, and only the last one closes it. The
      // classic engine filters them in `evaluate.ts` (`!event.streaking`); without the same
      // skip here a rule fired once per chunk, replaying its intro sound N times while the TTS
      // queue collapsed the identical speech into one read ("suena doble, se lee una vez").
      if (event.type === "gift" && event.gift.streaking) return [];
      const simulate = evaluation.simulate === true;
      const matched: Array<MultichatAction> = [];
      const now = simulate ? Date.now() : (options.now?.() ?? Date.now());
      const rules = rulesStore.value.rules;
      // Periodic housekeeping: cooldown maps only need entries for current, enabled rules.
      if (++evalTick % 512 === 0) {
        const active = new Set(rules.filter((rule) => rule.enabled).map((rule) => rule.id));
        for (const [id, at] of ruleGlobal) {
          if (!active.has(id) || now - at >= 86_400_000) ruleGlobal.delete(id);
        }
        for (const [key, at] of ruleUsers) {
          if (!active.has(key.slice(0, key.indexOf(":"))) || now - at >= 86_400_000) ruleUsers.delete(key);
        }
      }
      // Event-derived values are identical for every rule; compute them once per evaluation.
      const text = keywordOf(event);
      const lowerText = text.toLowerCase();
      const trimmedText = text.trim();
      const textWords = trimmedText ? trimmedText.split(/\s+/) : [];
      const wordCount = textWords.length;
      const firstWord = (textWords[0] ?? "").toLowerCase().replace(/^!/, "");
      const amount = amountOf(event);
      const count =
        event.type === "gift"
          ? event.gift.count
          : event.type === "giftSubscribe"
            ? event.count
            : undefined;
      const candidates: Array<{ rule: UnifiedRule; order: number; specificity: number }> = [];
      for (const [order, rule] of rules.entries()) {
        if (evaluation.ruleId && rule.id !== evaluation.ruleId) continue;
        if (!rule.enabled) continue;
        if (rule.platforms.length > 0 && !rule.platforms.includes(event.platform)) continue;
        const trigger = rule.trigger;
        if (trigger.types.length > 0 && !trigger.types.includes(event.type)) continue;
        const supported = EVENT_SUPPORT.get(event.type);
        if (supported !== undefined && !supported.includes(event.platform)) continue;
        // `subscribe` is emitted by several platforms with different semantics. Never let an
        // empty platform list make that rule run everywhere.
        if (
          EVENT_COMPATIBILITY.get(event.type) === "both-specific" &&
          !rule.platforms.includes(event.platform)
        )
          continue;
        if (trigger.moderatorsOnly === true && event.user?.isModerator !== true) continue;
        if (
          rule.allowedRoles !== undefined &&
          rule.allowedRoles.length > 0 &&
          !rule.allowedRoles.includes("everyone")
        ) {
          // Role filter: the viewer must match ANY of the listed roles. "follower" only when the
          // platform reports it (Twitch anonymous chat doesn't).
          const user = event.user;
          const passesRole =
            (rule.allowedRoles.includes("follower") && user?.isFollower === true) ||
            (rule.allowedRoles.includes("subscriber") && user?.isSubscriber === true) ||
            (rule.allowedRoles.includes("moderator") && user?.isModerator === true) ||
            (rule.allowedRoles.includes("broadcaster") &&
              (user?.isBroadcaster === true ||
                (event.platform === "tiktok" &&
                  tiktokBroadcasterId !== undefined &&
                  user?.id === tiktokBroadcasterId)));
          if (!passesRole) continue;
        }
        if (trigger.keyword && trigger.keyword.length > 0) {
          const keyword = trigger.keyword.toLowerCase();
          if (!lowerText.includes(keyword)) continue;
        }
        if (trigger.command !== undefined && trigger.command.trim().length > 0) {
          // Command trigger: first word of the message, case-insensitive, `!` optional in the field.
          const wanted = trigger.command.trim().toLowerCase().replace(/^!/, "");
          if (firstWord !== wanted) continue;
        }
        if (trigger.minLength !== undefined && text.length < trigger.minLength) continue;
        if (trigger.maxLength !== undefined && trigger.maxLength > 0 && text.length > trigger.maxLength)
          continue;
        if (trigger.minWords !== undefined && wordCount < trigger.minWords) continue;
        if (trigger.maxWords !== undefined && trigger.maxWords > 0 && wordCount > trigger.maxWords) continue;
        if (trigger.minAmount !== undefined && amount < trigger.minAmount) continue;
        if (trigger.maxAmount !== undefined && trigger.maxAmount > 0 && amount > trigger.maxAmount) continue;
        if (trigger.minCount !== undefined) {
          if (count === undefined || count < trigger.minCount) continue;
        }
        if (trigger.maxCount !== undefined && trigger.maxCount > 0) {
          if (count === undefined || count > trigger.maxCount) continue;
        }
        let hasGiftIdFilter = false;
        if (trigger.giftId || (trigger.giftIds?.length ?? 0) > 0) {
          if (event.type !== "gift") continue;
          const wantedGiftIds = ruleGiftIds(rule);
          if (!wantedGiftIds.includes(event.gift.id)) continue;
          hasGiftIdFilter = true;
        }
        if (trigger.giftName && trigger.giftName.length > 0) {
          if (
            event.type !== "gift" ||
            !event.gift.name.toLowerCase().includes(trigger.giftName.toLowerCase())
          )
            continue;
        }
        if (trigger.username && trigger.username.length > 0) {
          const wanted = trigger.username.replace(/^@/, "").toLowerCase();
          const actual = event.user?.username.replace(/^@/, "").toLowerCase();
          if (actual !== wanted) continue;
        }
        if (trigger.tier) {
          const tier = "tier" in event && typeof event.tier === "string" ? event.tier : undefined;
          if (tier !== trigger.tier) continue;
        }
        const specificity =
          event.type === "gift" && hasGiftIdFilter
            ? 2
            : trigger.giftName && trigger.giftName.length > 0
              ? 1
              : 0;
        candidates.push({ rule, order, specificity });
      }
      // Deterministic precedence: an exact gift-id rule runs before a name-only or catch-all
      // rule; higher explicit priority wins next, and declaration order breaks ties.
      candidates.sort(
        (a, b) =>
          b.specificity - a.specificity ||
          (b.rule.priority ?? 0) - (a.rule.priority ?? 0) ||
          a.order - b.order,
      );
      const playedSoundUrls = new Set<string>();
      for (const { rule } of candidates) {
        const userKey = event.user?.id ?? event.user?.username ?? "unknown";
        if (!simulate) {
          const globalLast = ruleGlobal.get(rule.id) ?? 0;
          if (rule.cooldown && now - globalLast < rule.cooldown * 1000) continue;
          const userLast = ruleUsers.get(`${rule.id}:${userKey}`) ?? 0;
          if (rule.userCooldown && now - userLast < rule.userCooldown * 1000) continue;
        }
        // Simulate and the Test button preview counters on a scratch copy: nothing is persisted.
        const rendered = renderRule(
          rule,
          event,
          simulate ? scratchDriver(counters.all()).driver : counters.driver,
        );
        // Never replay the same audio URL twice for one event when several rules overlap.
        const steps = rendered.steps.filter((step) => {
          if (step.kind !== "sound") return true;
          if (playedSoundUrls.has(step.url)) return false;
          playedSoundUrls.add(step.url);
          return true;
        });
        if (steps.length === 0) continue;
        const action = { ...rendered, steps };
        if (!simulate) {
          ruleGlobal.set(rule.id, now);
          ruleUsers.set(`${rule.id}:${userKey}`, now);
          for (const step of action.steps) {
            if (step.kind === "obsScene" && obs?.isConnected) {
              void obs.setScene(step.scene).catch(() => undefined);
            }
            if (step.kind === "obs") {
              if (!obs?.isConnected) {
                ruleWarning(rule, event, `OBS desconectado: la acción «${rule.name}» no se ejecutó.`);
              } else {
                void executeObsStep(obs, step).catch((cause: unknown) =>
                  ruleWarning(
                    rule,
                    event,
                    `OBS rechazó la acción de «${rule.name}»: ${cause instanceof Error ? cause.message : String(cause)}`,
                  ),
                );
              }
            }
            if (step.kind === "webhook") {
              const controller = new AbortController();
              const timer = setTimeout(() => controller.abort(), 5000);
              void fetch(step.url, {
                method: step.method ?? "POST",
                ...(step.body
                  ? { body: step.body }
                  : { body: JSON.stringify({ action: action.ruleName, event: action.eventId }) }),
                signal: controller.signal,
              })
                .catch(() => undefined)
                .finally(() => clearTimeout(timer));
            }
          }
        }
        const visible = action.steps.filter(
          (step) =>
            step.kind !== "obsScene" &&
            step.kind !== "webhook" &&
            step.kind !== "counter" &&
            step.kind !== "obs",
        );
        if (visible.length > 0 && !simulate) emitVisible(action, visible, event);
        matched.push(action);
      }
      return matched;
    };

    /** Localizes TikTok gift names before history, rules and TTS see them. */
    const localizeEvent = (event: UnifiedEvent): UnifiedEvent => {
      if (event.type !== "gift") return event;
      const name = localizeGiftName(event.gift.name, settings.alertLanguage);
      return name === event.gift.name ? event : { ...event, gift: { ...event.gift, name } };
    };

    const twitchEventHandler = (event: UnifiedEvent) => {
      const localized = localizeEvent(event);
      if (hub.add(localized)) {
        hub.patchPlatform("twitch", { lastEventAt: localized.timestamp });
        evaluateRules(localized);
        handleInteractivity(localized);
      }
    };

    /** Routes events from the lightweight Kick/YouTube connectors through the same pipeline. */
    const connectorEventHandler =
      (platform: Platform) =>
      (event: UnifiedEvent): void => {
        const localized = localizeEvent(event);
        if (hub.add(localized)) {
          hub.patchPlatform(platform, { lastEventAt: localized.timestamp });
          evaluateRules(localized);
          handleInteractivity(localized);
        }
      };

    const rebuildObs = async (): Promise<void> => {
      endObsStream();
      obsConnected = false;
      const previous = obs;
      obs = undefined;
      previous?.dispose();
      const generation = ++obsGeneration;
      if (!settings.obs.enabled) {
        hub.patchObs({ state: "disconnected", scenes: [], currentScene: undefined });
        return;
      }
      obs = new ObsClient({
        url: settings.obs.url,
        password: obsPassword,
        onStatus: (status) => {
          if (generation !== obsGeneration) return;
          hub.patchObs(status);
          if (status.state === "connected") {
            obsConnected = true;
            return;
          }
          obsConnected = false;
          // A lost or still-opening transport cannot confirm the previous live state.
          endObsStream();
        },
        onStreamState: (event) => {
          if (generation !== obsGeneration || !obsConnected) return;
          observeObsStreamState(event);
        },
        ...(options.obsSocketFactory ? { socketFactory: options.obsSocketFactory } : {}),
      });
      if (settings.obs.autoConnect) obs.connect();
    };

    const stopTwitchIrc = () => {
      twitchIrc?.dispose();
      twitchIrc = undefined;
    };

    const startTwitchIrc = () => {
      if (twitchIrc || twitch?.isConnected === true || !settings.twitch.enabled || !settings.twitch.channel) {
        return;
      }
      const irc = new TwitchChatIrc({
        channel: settings.twitch.channel,
        onEvent: twitchEventHandler,
        onStatus: (status) => hub.patchPlatform("twitch", { ...status, error: status.error }),
      });
      twitchIrc = irc;
      irc.connect();
    };

    const rebuildTwitch = async (): Promise<void> => {
      twitch?.dispose();
      twitch = undefined;
      stopTwitchIrc();
      if (!settings.twitch.enabled) {
        hub.patchPlatform("twitch", {
          state: "disconnected",
          scopes: [],
          subscriptions: [],
          warnings: [],
          error: undefined,
        });
        return;
      }
      twitch = new TwitchClient({
        clientId: settings.twitch.clientId,
        channel: settings.twitch.channel,
        autoConnect: settings.twitch.autoConnect,
        secretStore: makeTwitchSecretStore(secrets),
        onEvent: twitchEventHandler,
        onStatus: (status) => {
          if (status.state === "connected") {
            // EventSub provides richer chat events, so retire the anonymous
            // fallback as soon as the authenticated transport is up.
            stopTwitchIrc();
            hub.patchPlatform("twitch", status);
            return;
          }
          hub.patchPlatform("twitch", status);
          if (status.state === "error") startTwitchIrc();
        },
      });
      await twitch.initialize();
      if (!twitch.isConnected) startTwitchIrc();
    };

    const rebuildKick = async (): Promise<void> => {
      kick?.dispose();
      kick = undefined;
      if (!settings.kick.enabled || !settings.kick.channel) {
        hub.patchPlatform("kick", {
          state: "disconnected",
          channel: settings.kick.channel || undefined,
          scopes: [],
          subscriptions: [],
          warnings: [],
          error: undefined,
        });
        return;
      }
      kick = new KickConnector({
        channel: settings.kick.channel,
        onEvent: connectorEventHandler("kick"),
        onStatus: (status) => hub.patchPlatform("kick", status),
      });
      if (settings.kick.autoConnect) kick.connect();
    };

    const rebuildYouTube = async (): Promise<void> => {
      youtube?.dispose();
      youtube = undefined;
      if (!settings.youtube.enabled || !settings.youtube.source) {
        hub.patchPlatform("youtube", {
          state: "disconnected",
          channel: settings.youtube.source || undefined,
          scopes: [],
          subscriptions: [],
          warnings: [],
          error: undefined,
        });
        return;
      }
      youtube = new YouTubeConnector({
        source: settings.youtube.source,
        onEvent: connectorEventHandler("youtube"),
        onStatus: (status) => hub.patchPlatform("youtube", status),
      });
      if (settings.youtube.autoConnect) youtube.connect();
    };

    // Seed statuses from saved settings without opening connections.
    hub.patchPlatform("tiktok", {
      state: settings.tiktok.autoConnect && settings.tiktok.username ? "waiting" : "disconnected",
      channel: settings.tiktok.username || undefined,
    });
    hub.patchPlatform("twitch", {
      state: settings.twitch.enabled ? "disconnected" : "disabled",
      channel: settings.twitch.channel || undefined,
    });
    hub.patchPlatform("kick", {
      state: settings.kick.autoConnect && settings.kick.channel ? "waiting" : "disconnected",
      channel: settings.kick.channel || undefined,
    });
    hub.patchPlatform("youtube", {
      state: settings.youtube.autoConnect && settings.youtube.source ? "waiting" : "disconnected",
      channel: settings.youtube.source || undefined,
    });

    yield* attempt(rebuildObs);
    yield* attempt(rebuildTwitch);
    yield* attempt(rebuildKick);
    yield* attempt(rebuildYouTube);

    const updateSettings = (next: MultichatSettings) =>
      attempt(async () => {
        const prevSettings = settings;
        const saved = await settingsStore.save(next);
        settings = saved;
        hub.setMaxHistory(saved.chat.historyLimit);

        // Emit settings change for multi-device sync
        const appearanceChanged = JSON.stringify(prevSettings.obs?.appearance) !== JSON.stringify(saved.obs?.appearance);
        const presetsChanged = JSON.stringify(prevSettings.obs?.appearancePresets) !== JSON.stringify(saved.obs?.appearancePresets);
        const profilesChanged = JSON.stringify(prevSettings.obs?.overlayProfiles) !== JSON.stringify(saved.obs?.overlayProfiles);
        if (appearanceChanged || profilesChanged) {
          hub.patchObs({
            ...(appearanceChanged ? { appearance: saved.obs.appearance } : {}),
            ...(profilesChanged ? { overlayProfiles: saved.obs.overlayProfiles } : {}),
          });
        }

        if (appearanceChanged || presetsChanged || profilesChanged) {
          hub.emitSettingsChange(
            saved,
            appearanceChanged ? saved.obs.appearance : undefined,
            presetsChanged ? saved.obs.appearancePresets : undefined,
            profilesChanged ? saved.obs.overlayProfiles : undefined,
          );
        }

        return saved;
      });

    const stopTikTok = Effect.gen(function* () {
      endSessionStream();
      const fiber = tiktokFiber;
      tiktokFiber = undefined;
      tiktokRoomId = undefined;
      tiktokBroadcasterId = undefined;
      if (fiber) yield* Fiber.interrupt(fiber);
      if (tiktokUsername) {
        yield* manager.unwatch(tiktokUsername);
        tiktokUsername = undefined;
      }
      hub.patchPlatform("tiktok", {
        state: "disconnected",
        channel: undefined,
        account: undefined,
        roomId: undefined,
        connectedSince: undefined,
        error: undefined,
        warnings: [],
        subscriptions: [],
      });
    });

    const stateFromSession = (status: import("@afklivedesk/contracts").SessionStatus): PlatformStatusPatch => ({
      state:
        status.state === "live"
          ? "connected"
          : status.state === "waiting"
            ? "waiting"
            : status.state === "connecting"
              ? "connecting"
              : status.state === "error"
                ? "error"
                : "disconnected",
      channel: status.username,
      ...(status.owner
        ? {
            account: {
              id: status.owner.userId,
              username: status.owner.uniqueId,
              displayName: status.owner.nickname,
              avatarUrl: status.owner.profilePictureUrl,
            },
          }
        : {}),
      roomId: status.roomId,
      ...(status.liveSince ? { connectedSince: status.liveSince } : {}),
      ...(status.error ? { error: status.error } : {}),
      subscriptions: status.state === "live" ? ["tiktok-live"] : [],
      live: status.state === "live",
    });

    let tiktokRoomId: string | undefined;
    const observeTikTokRoom = (status: import("@afklivedesk/contracts").SessionStatus): void => {
      if (!status.roomId) return;
      if (tiktokRoomId === status.roomId) return;
      const reason = tiktokRoomId === undefined ? "room-opened" : "room-reconnected";
      tiktokRoomId = status.roomId;
      hub.resetRanking("tiktok", status.roomId, reason);
    };

    const connectTikTok: MultichatServiceShape["connectTikTok"] = (input) =>
      Effect.gen(function* () {
        const username = normalizeUsername(input);
        if (!Schema.is(Username)(username)) throw new Error("Usuario de TikTok no válido");
        yield* stopTikTok;
        hub.patchPlatform("tiktok", {
          state: "connecting",
          channel: username,
          roomId: undefined,
          error: undefined,
        });
        settings = yield* updateSettings({
          ...settings,
          tiktok: { ...settings.tiktok, enabled: true, username },
        });
        const fiber = yield* Effect.gen(function* () {
          const session = yield* manager.watch(username);
          tiktokUsername = username;
          const status = yield* session.status;
          observeTikTokRoom(status);
          if (status.owner) tiktokBroadcasterId = status.owner.userId;
          observeSessionStatus(status);
          hub.patchPlatform("tiktok", stateFromSession(status));
          const messages = yield* session.subscribe;
          while (true) {
            const message = yield* PubSub.take(messages);
            if (message._tag === "Status") {
              observeTikTokRoom(message.status);
              if (message.status.owner) tiktokBroadcasterId = message.status.owner.userId;
              observeSessionStatus(message.status);
              hub.patchPlatform("tiktok", stateFromSession(message.status));
            } else if (message._tag === "Event") {
              const normalized = localizeEvent(normalizeTikTokEvent(message.event));
              if (hub.add(normalized)) {
                evaluateRules(normalized);
                handleInteractivity(normalized);
                hub.patchPlatform("tiktok", { lastEventAt: normalized.timestamp });
              }
            }
          }
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.sync(() => {
              const detail = String(cause);
              hub.patchPlatform("tiktok", { state: "error", error: detail.slice(0, 500) });
            }),
          ),
          Effect.provideService(Scope.Scope, layerScope),
          Effect.forkIn(layerScope),
        );
        tiktokFiber = fiber;
        return hub.status;
      });

    let simulationSequence = 0;

    const simulateEvent = (request: SimulateEventRequest): SimulateEventResult => {
      const timestamp = options.now?.() ?? Date.now();
      simulationSequence += 1;
      const username = normalizeUsername(request.username?.trim() || "espectador_prueba");
      const displayName = request.displayName?.trim() || username;
      const simulatedUser = {
        platform: request.platform,
        id: `simulation:${username}`,
        username,
        displayName,
        badges: [],
        ...(request.isModerator ? { isModerator: true } : {}),
        ...(request.isSubscriber ? { isSubscriber: true } : {}),
        ...(request.isFollower ? { isFollower: true } : {}),
        ...(request.isBroadcaster ? { isBroadcaster: true } : {}),
      } satisfies import("@afklivedesk/contracts").UnifiedUser;
      const base = {
        id: `simulation:${request.platform}:${timestamp}:${simulationSequence}`,
        platform: request.platform,
        timestamp,
        user: simulatedUser,
        source: { simulation: true, type: request.type },
        metadata: { simulation: true, generatedBy: "multichat-ui" },
        simulated: true,
      };
      const text = request.message?.trim() || "Mensaje de prueba";
      const count = request.count ?? 1;
      const months = request.months ?? 1;
      let event: UnifiedEvent;
      switch (request.type) {
        case "chat":
          event = {
            ...base,
            type: "chat",
            user: simulatedUser,
            message: { text, fragments: [{ type: "text", text }] },
          };
          break;
        case "chatDelete":
          event = { ...base, type: "chatDelete", messageIds: [], userIds: [] };
          break;
        case "gift": {
          const coins = request.giftCoins ?? 1;
          const giftCount = request.giftCount ?? 1;
          event = {
            ...base,
            type: "gift",
            user: simulatedUser,
            gift: {
              id: request.giftId?.trim() || "simulation-gift",
              name: request.giftName?.trim() || "Regalo de prueba",
              coins,
              count: giftCount,
              totalCoins: coins * giftCount,
              streaking: request.giftStreaking === true,
            },
          };
          break;
        }
        case "like":
          event = { ...base, type: "like", user: simulatedUser, count, total: request.total ?? count };
          break;
        case "follow":
          event = { ...base, type: "follow", user: simulatedUser };
          break;
        case "share":
          event = { ...base, type: "share", user: simulatedUser };
          break;
        case "join":
          event = { ...base, type: "join", user: simulatedUser };
          break;
        case "subscribe":
          event = {
            ...base,
            type: "subscribe",
            user: simulatedUser,
            ...(request.tier ? { tier: request.tier } : {}),
            months,
          };
          break;
        case "resubscribe":
          event = {
            ...base,
            type: "resubscribe",
            user: simulatedUser,
            ...(request.tier ? { tier: request.tier } : {}),
            months,
            totalMonths: request.total ?? months,
            ...(text ? { message: text } : {}),
          };
          break;
        case "giftSubscribe":
          event = {
            ...base,
            type: "giftSubscribe",
            user: simulatedUser,
            gifter: simulatedUser,
            ...(request.tier ? { tier: request.tier } : {}),
            count,
            recipient: { displayName: "Espectador de prueba" },
          };
          break;
        case "bits":
          event = {
            ...base,
            type: "bits",
            user: simulatedUser,
            bits: request.bits ?? 100,
            ...(text ? { message: text } : {}),
          };
          break;
        case "raid":
          event = { ...base, type: "raid", user: simulatedUser, viewers: request.viewers ?? 10 };
          break;
        case "moderation":
          event = {
            ...base,
            type: "moderation",
            action: "timeout",
            targetDisplayName: displayName,
            messageIds: [],
            ...(request.message ? { reason: request.message } : {}),
          };
          break;
        case "viewers":
          event = { ...base, type: "viewers", viewers: request.viewers ?? 100 };
          break;
        case "streamEnd":
          event = { ...base, type: "streamEnd", reason: text };
          break;
        case "system":
          event = { ...base, type: "system", originalType: "simulation", text };
          break;
        case "question":
          event = { ...base, type: "question", user: simulatedUser, question: text };
          break;
        default:
          throw new Error(`Tipo de evento de prueba no compatible: ${String(request.type)}`);
      }
      const localized = localizeEvent(event);
      // `live` (the default) pushes the event through the same pipeline as a connector event:
      // hub history + `/ws/multichat` broadcast, rules with their real side effects (sounds,
      // Piper TTS, OBS, webhooks), persisted counters and cooldowns, poll votes and points.
      // The per-rule Test button and `live: false` stay isolated previews.
      const preview = request.live === false || request.ruleId !== undefined;
      const conflicts = giftRuleOverlaps(rulesStore.value.rules);
      const conflictField = conflicts.length > 0 ? { conflicts: [...conflicts] } : {};
      if (preview) {
        const previewActions = evaluateRules(localized, {
          simulate: true,
          ...(request.ruleId ? { ruleId: request.ruleId } : {}),
        });
        return {
          event: localized,
          actions: [...previewActions],
          matched: previewActions.length,
          ...conflictField,
        };
      }
      if (hub.add(localized)) {
        handleInteractivity(localized);
        if (Option.isSome(pointsOption) && settings.tiktok.username !== "") {
          Effect.runFork(pointsOption.value.recordUnified(settings.tiktok.username, localized));
        }
      }
      const actions = evaluateRules(localized);
      return { event: localized, actions: [...actions], matched: actions.length, ...conflictField };
    };

    const service: MultichatServiceShape = {
      hub,
      getSettings: Effect.sync(() => settings),
      saveTwitchSettings: (request) =>
        Effect.gen(function* () {
          const previous = settings.twitch;
          settings = yield* updateSettings({
            ...settings,
            twitch: {
              enabled: request.enabled,
              clientId: request.clientId.trim(),
              channel: request.channel.trim(),
              autoConnect: request.autoConnect,
            },
          });
          const wasConnected = twitch?.isConnected === true;
          if (
            previous.clientId !== settings.twitch.clientId ||
            previous.channel !== settings.twitch.channel ||
            previous.enabled !== settings.twitch.enabled
          ) {
            yield* attempt(rebuildTwitch);
            if (settings.twitch.clientId && (wasConnected || settings.twitch.autoConnect)) {
              // Without saved credentials this fails; the anonymous IRC
              // fallback already covers chat, so never fail the settings save.
              yield* attempt(async () => {
                await twitch?.connect();
              }).pipe(Effect.catch(() => Effect.void));
            }
          }
          return settings;
        }),
      saveChatSettings: (request) =>
        Effect.gen(function* () {
          settings = yield* updateSettings({ ...settings, chat: request });
          return settings;
        }),
      saveObsSettings: (request) =>
        Effect.gen(function* () {
          if (request.clearPassword) {
            obsPassword = "";
            yield* attempt(() => secrets.delete(OBS_PASSWORD_KEY));
          } else if (request.password !== undefined) {
            obsPassword = request.password;
            yield* attempt(() => secrets.set(OBS_PASSWORD_KEY, request.password ?? ""));
          }
          const appearance = request.appearance ?? {};
          const overlayProfiles = request.overlayProfiles ?? {};
          const appearancePresets = request.appearancePresets ?? {};
          const prevObs = settings.obs;
          const passwordChanged = request.clearPassword === true || request.password !== undefined;
          settings = yield* updateSettings({
            ...settings,
            obs: {
              enabled: request.enabled ?? settings.obs.enabled,
              url: request.url ?? settings.obs.url,
              autoConnect: request.autoConnect ?? settings.obs.autoConnect,
              hasPassword: obsPassword.length > 0,
              appearance: {
                ...settings.obs.appearance,
                ...appearance,
              },
              overlayProfiles: {
                ...settings.obs.overlayProfiles,
                ...Object.fromEntries(
                  Object.entries(overlayProfiles).map(([key, profile]) => [
                    key,
                    {
                      ...(settings.obs.overlayProfiles as Record<string, typeof profile> | undefined)?.[key],
                      ...profile,
                    },
                  ]),
                ),
              },
              appearancePresets: {
                ...settings.obs.appearancePresets,
                ...appearancePresets,
              },
            },
          });
          const connectionChanged =
            passwordChanged ||
            prevObs.enabled !== settings.obs.enabled ||
            prevObs.url !== settings.obs.url ||
            prevObs.autoConnect !== settings.obs.autoConnect;
          if (connectionChanged) {
            const wasConnected = obs?.isConnected === true;
            yield* attempt(rebuildObs);
            if (wasConnected || settings.obs.autoConnect) {
              yield* Effect.sync(() => obs?.connect());
            }
          }
          return settings;
        }),
      saveTtsSettings: (request) =>
        Effect.gen(function* () {
          const wasTtsEnabled = settings.tts.enabled;
          settings = yield* updateSettings({ ...settings, tts: request });
          // Re-pump: enabling the queue can leave a pending item ready to speak.
          if (request.enabled && !wasTtsEnabled) ttsQueue.unmute();
          return settings;
        }),
      saveAlertSettings: (request) =>
        Effect.gen(function* () {
          settings = yield* updateSettings({ ...settings, ...request });
          return settings;
        }),
      saveDiscordSettings: (request) =>
        Effect.gen(function* () {
          if (request.webhookUrl !== undefined) {
            const nextUrl = request.webhookUrl.trim();
            storedDiscordWebhookUrl = nextUrl;
            yield* attempt(() => secrets.set(DISCORD_WEBHOOK_KEY, nextUrl));
          } else if (request.clearWebhookUrl === true) {
            storedDiscordWebhookUrl = "";
            yield* attempt(() => secrets.delete(DISCORD_WEBHOOK_KEY));
          }
          const nextTemplate =
            request.messageTemplate === undefined
              ? settings.discord.messageTemplate
              : request.messageTemplate.trim() || DEFAULT_DISCORD_MESSAGE_TEMPLATE;
          settings = yield* updateSettings({
            ...settings,
            discord: {
              enabled: request.enabled ?? settings.discord.enabled,
              hasWebhookUrl: discordWebhookUrlNow().length > 0,
              messageTemplate: nextTemplate,
              cooldownMs: request.cooldownMs ?? settings.discord.cooldownMs,
            },
          });
          settings = withDiscordPresence(settings);
          return settings;
        }),
      testDiscordNotification: Effect.gen(function* () {
        if (!discordWebhookUrlNow()) {
          return yield* Effect.fail(new Error("Configura un webhook de Discord primero."));
        }
        const handle = cleanHandle(tiktokUsername || settings.tiktok.username);
        const info: DiscordStreamInfo = {
          streamer: handle || "AFK Live Desk",
          title: "Notificación de prueba",
          url: tiktokLiveUrl(handle),
        };
        const result = yield* attempt(() => discordNotifier.testNotification(info));
        return {
          ok: result.delivered,
          delivered: result.delivered,
          attempts: result.attempts,
          ...(result.error ? { error: result.error } : {}),
        } satisfies DiscordTestResult;
      }),
      saveUpdateChannel: (channel) =>
        Effect.gen(function* () {
          settings = yield* updateSettings({ ...settings, updateChannel: channel });
          return settings;
        }),
      ttsControl: (action) =>
        Effect.sync(() => {
          switch (action) {
            case "skip":
              ttsQueue.skip();
              break;
            case "clear":
              ttsQueue.clear();
              break;
            case "mute":
              ttsQueue.mute();
              break;
            case "unmute":
              ttsQueue.unmute();
              break;
          }
          return ttsQueue.state;
        }),
      get ttsState() {
        return ttsQueue.state;
      },
      getSoundboard: Effect.sync(() => soundboardStore.pads),
      saveSoundboardPad: (request) => attempt(() => soundboardStore.upsert(request)),
      removeSoundboardPad: (id) => attempt(() => soundboardStore.remove(id)),
      rewriteMediaUrl: (from, to) =>
        attempt(async () => {
          await rulesStore.rewriteMediaUrl(from, to);
          await soundboardStore.rewriteUrl(from, to);
        }),
      getPoll: Effect.sync(() => pollManager.state),
      createPoll: (request) => attemptSync(() => pollManager.create(request)),
      closePoll: Effect.sync(() => pollManager.close()),
      clearPoll: Effect.sync(() => pollManager.clear()),
      getWheel: Effect.sync(() => wheelManager.segments),
      saveWheel: (request) => attempt(() => wheelManager.save(request)),
      spinWheel: (platform) => attemptSync(() => wheelManager.spin(platform)),
      connectTikTok,
      disconnectTikTok: stopTikTok,
      resetRanking: Effect.sync(() => {
        hub.resetRanking("tiktok", tiktokRoomId ?? "manual", "manual");
      }),
      connectTwitch: attempt(async () => {
        if (!twitch) throw new Error("Twitch está deshabilitado en Configuración");
        return twitch.connect();
      }),
      disconnectTwitch: Effect.sync(() => {
        stopTwitchIrc();
        twitch?.disconnect();
      }),
      startTwitchAuth: attempt(async () => {
        if (!twitch) throw new Error("Configura y habilita Twitch primero");
        return twitch.startAuth();
      }),
      twitchAuthState: Effect.sync(() => twitch?.authState ?? { status: "disconnected", scopes: [] }),
      logoutTwitch: attempt(async () => {
        stopTwitchIrc();
        await twitch?.logout();
        startTwitchIrc();
      }),
      sendTwitchMessage: (request) =>
        attempt(async () => {
          if (!twitch) throw new Error("Twitch está deshabilitado");
          return twitch.sendMessage(request.message);
        }),
      saveKickSettings: (request) =>
        Effect.gen(function* () {
          settings = yield* updateSettings({
            ...settings,
            kick: {
              enabled: request.enabled,
              channel: normalizeKickChannel(request.channel),
              autoConnect: request.autoConnect,
            },
          });
          yield* attempt(rebuildKick);
          return settings;
        }),
      saveYouTubeSettings: (request) =>
        Effect.gen(function* () {
          settings = yield* updateSettings({
            ...settings,
            youtube: {
              enabled: request.enabled,
              source: request.source.trim(),
              autoConnect: request.autoConnect,
            },
          });
          yield* attempt(rebuildYouTube);
          return settings;
        }),
      connectKick: (channel) =>
        Effect.gen(function* () {
          const slug = normalizeKickChannel(channel ?? settings.kick.channel);
          if (!slug) return yield* Effect.fail(new Error("Indica el canal de Kick (slug)"));
          settings = yield* updateSettings({
            ...settings,
            kick: { ...settings.kick, enabled: true, channel: slug },
          });
          yield* attempt(rebuildKick);
          return yield* Effect.sync(() => {
            kick?.connect();
            return hub.status;
          });
        }),
      disconnectKick: Effect.sync(() => {
        kick?.disconnect();
      }),
      connectYouTube: (source) =>
        Effect.gen(function* () {
          const target = (source ?? settings.youtube.source).trim();
          if (!target)
            return yield* Effect.fail(new Error("Indica la URL, videoId o @handle del directo de YouTube"));
          settings = yield* updateSettings({
            ...settings,
            youtube: { ...settings.youtube, enabled: true, source: target },
          });
          yield* attempt(rebuildYouTube);
          return yield* Effect.sync(() => {
            youtube?.connect();
            return hub.status;
          });
        }),
      disconnectYouTube: Effect.sync(() => {
        youtube?.disconnect();
      }),
      connectObs: attemptSync(() => {
        if (!obs) throw new Error("OBS está deshabilitado en Configuración");
        obs.connect();
      }),
      disconnectObs: Effect.sync(() => {
        endObsStream();
        obs?.disconnect();
      }),
      refreshObsScenes: attempt(async () => {
        if (!obs) throw new Error("OBS está desconectado");
        return obs.getScenes();
      }),
      setObsScene: (scene) =>
        attempt(async () => {
          if (!obs) throw new Error("OBS está desconectado");
          await obs.setScene(scene);
        }),
      getRules: Effect.sync(() => rulesStore.value),
      getCounters: Effect.sync(() => counters.all()),
      saveRules: (revision, rules) =>
        attempt(async () => {
          const saved = await rulesStore.replace(revision, rules);
          return saved;
        }),
      simulateEvent: (request) => Effect.sync(() => simulateEvent(request)),
      reloadFromDisk: attempt(async () => {
        settings = withDiscordPresence(await settingsStore.reload());
        hub.setMaxHistory(settings.chat.historyLimit);
        hub.patchObs({
          appearance: settings.obs.appearance,
          overlayProfiles: settings.obs.overlayProfiles,
        });
        await rulesStore.reload();
        await counters.reload();
        await soundboardStore.reload();
        await wheelStore.reload();
      }),
      get status() {
        return hub.status;
      },
    };

    // Auto-connect after the service is built. Failures are reflected in status.
    if (settings.tiktok.autoConnect && settings.tiktok.username) {
      yield* connectTikTok(settings.tiktok.username).pipe(Effect.ignore);
    }

    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        clearSessionEndTimer();
        clearObsEndTimer();
        discordNotifier.dispose();
        twitchIrc?.dispose();
        twitch?.dispose();
        kick?.dispose();
        youtube?.dispose();
        obs?.dispose();
        pollManager.dispose();
        wheelManager.dispose();
        ttsQueue.dispose();
        hub.dispose();
        void counters.flush();
        if (tiktokUsername) Effect.runFork(manager.unwatch(tiktokUsername));
      }),
    );

    return service;
  });

type PlatformStatusPatch = Parameters<MultichatHub["patchPlatform"]>[1];

export const layer = (options: MultichatOptions = {}) => Layer.effect(MultichatService, make(options));
