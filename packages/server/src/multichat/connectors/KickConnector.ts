/**
 * Kick Live Chat connector.
 *
 * Read-only, dependency-free. Kick replaced its Pusher chat feed with a
 * Centrifugo PRO realtime feed on 2026-10-13, so the old hardcoded
 * `ws-us2.pusher.com` app key is dead on every cluster and a Pusher handshake
 * loops `starting → connecting → error → reconnecting → error` forever. The
 * connector now follows the current guest flow:
 *
 *  1. `GET  kick.com/api/v2/channels/{slug}` → chatroom id (+ channel id for gifts)
 *  2. `POST web.kick.com/api/v1/realtime/connection` → Centrifugo websocket url
 *  3. `POST web.kick.com/api/v1/realtime/auth/connection` → short-lived guest token
 *  4. WSS Centrifugo: `connect{token}` → `subscribe` per feed, empty-frame ping/pong,
 *     token `refresh` before the ttl expires.
 *
 * Error classes (so the UI stops looping):
 *  - Unknown/removed channel → terminal error, no retries (fixing the slug is the user's call).
 *  - Kick blocks the API (403/429) or a network failure → capped exponential backoff.
 *  - Centrifugo terminal close codes (3500-3999, 4500-4999) → escalating minute-scale
 *    waits and a fresh guest client id, mirroring Kick's own web client.
 *
 * No headless browser and no third-party signing service are used. Every failure is
 * reported through the connector status so the other platforms keep running.
 */
import type {
  PlatformStatus,
  UnifiedBadge,
  UnifiedEvent,
  UnifiedMessageFragment,
  UnifiedUser,
} from "@afklivedesk/contracts";
import type { WebSocketFactory, WebSocketLike } from "../../twitch/TwitchClient.ts";

/** Kick blocks the full Chrome UA on some endpoints; the minimal one passes. */
const USER_AGENT = "Mozilla/5.0";
const CHANNELS_API = "https://kick.com/api/v2/channels";
const REALTIME_CONNECTION_URL = "https://web.kick.com/api/v1/realtime/connection";
const REALTIME_AUTH_CONNECTION_URL = "https://web.kick.com/api/v1/realtime/auth/connection";
const MAX_BACKOFF_MS = 30_000;
/** Kick's web client waits 5/10/20/30 minutes after a terminal disconnect code. */
const TERMINAL_BACKOFF_MS = [5 * 60_000, 10 * 60_000, 20 * 60_000, 30 * 60_000] as const;
const READ_ONLY_WARNING = "Chat de Kick en modo lectura. No se envían mensajes a Kick.";
/** Longest error surfaced to the UI; keeps raw payloads/tokens out of the status. */
const MAX_ERROR_CHARS = 200;

const channelApiUrl = (slug: string): string => `${CHANNELS_API}/${encodeURIComponent(slug)}`;

const newClientId = (): string => {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  return `kick-${Date.now().toString(16)}-${Math.random().toString(16).slice(2, 10)}`;
};

const asRecord = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

const num = (value: unknown): number | undefined => {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
};

/** Extracts `chatroom.id` from a Kick channels API response, tolerating wrapper shapes. */
export const parseKickChatroom = (payload: unknown): number | undefined => {
  const ids = parseKickChannelIds(payload);
  return ids?.chatroomId;
};

/**
 * Extracts the chatroom id (chat feed) and the channel id (Kicks gifts feed)
 * from a Kick channels API response, tolerating wrapper shapes.
 */
export const parseKickChannelIds = (
  payload: unknown,
): { chatroomId: number; channelId?: number } | undefined => {
  const root = asRecord(payload);
  if (!root) return undefined;
  const direct = asRecord(root.data) ?? root;
  const chatroom = asRecord(direct.chatroom) ?? asRecord(direct.channel);
  const chatroomId = (chatroom ? num(chatroom.id) : undefined) ?? num(direct.chatroom_id) ?? num(direct.id);
  if (chatroomId === undefined) return undefined;
  const channel = asRecord(direct.channel);
  const channelId =
    num(chatroom?.chatable_id) ?? (channel ? num(channel.id) : undefined) ?? num(direct.channel_id);
  return { chatroomId, ...(channelId !== undefined ? { channelId } : {}) };
};

/**
 * Reads Kick's livestream object from the channel response.
 * `undefined` means the response did not say whether the channel is live.
 */
export const parseKickLive = (payload: unknown): { live: boolean; viewerCount?: number } | undefined => {
  const root = asRecord(payload);
  if (!root) return undefined;
  const direct = asRecord(root.data) ?? root;
  if (!("livestream" in direct)) return undefined;
  const stream = asRecord(direct.livestream);
  if (direct.livestream === null || stream === undefined) return { live: false };
  const live = stream.is_live !== false;
  const viewers = num(stream.viewer_count) ?? num(stream.viewers);
  return { live, ...(viewers !== undefined ? { viewerCount: viewers } : {}) };
};

/** Kick live/offline notices on the channel feed. Unknown frames stay ignored. */
export const parseKickLiveEvent = (frame: unknown): { live: boolean; viewerCount?: number } | undefined => {
  const root = asRecord(frame);
  const eventName = root ? str(root.event) : undefined;
  if (!root || !eventName) return undefined;
  const bare = kickEventName(eventName);
  if (bare !== "StreamerIsLive" && bare !== "StopStreamBroadcast" && bare !== "LivestreamUpdated") {
    return undefined;
  }
  let data: unknown = root.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data) as unknown;
    } catch {
      return undefined;
    }
  }
  const payload = asRecord(data);
  const stream = asRecord(payload?.livestream) ?? payload;
  const viewers = num(stream?.viewer_count) ?? num(stream?.viewers);
  if (bare === "StopStreamBroadcast") return { live: false };
  const live = stream?.is_live !== false;
  return { live, ...(viewers !== undefined ? { viewerCount: viewers } : {}) };
};

/** Splits `[emote:ID:Name]` tokens out of plain text into unified fragments. */
const emoteTokenFragments = (text: string): UnifiedMessageFragment[] => {
  const fragments: UnifiedMessageFragment[] = [];
  const pattern = /\[emote:(\d+):([^\]]+)\]/g;
  let last = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) fragments.push({ type: "text", text: text.slice(last, match.index) });
    fragments.push({ type: "emote", text: match[2] ?? "emote", id: match[1] ?? "" });
    last = match.index + match[0].length;
  }
  if (last < text.length) fragments.push({ type: "text", text: text.slice(last) });
  return fragments;
};

/** Normalizes Kick message content (string or part array) into unified fragments. */
export const parseKickContent = (
  content: unknown,
): { text: string; fragments: ReadonlyArray<UnifiedMessageFragment> } => {
  const parts: UnifiedMessageFragment[] = [];
  if (typeof content === "string") {
    for (const fragment of emoteTokenFragments(content)) parts.push(fragment);
  } else if (Array.isArray(content)) {
    for (const entry of content) {
      const part = asRecord(entry);
      if (!part) continue;
      if (part.type === "emote") {
        const emote = asRecord(part.emote) ?? part;
        const id = str(emote.id) ?? str(emote.unique_id) ?? "";
        const name = str(emote.name) ?? str(part.name) ?? (id ? `emote:${id}` : "emote");
        const token = str(part.content);
        const imageUrl = str(emote.src) ?? str(emote.svg);
        parts.push({
          type: "emote",
          text: token !== undefined && !token.startsWith("[emote:") ? token : name,
          id,
          ...(imageUrl ? { imageUrl } : {}),
        });
      } else {
        const value = str(part.content) ?? str(part.text);
        if (!value) continue;
        for (const fragment of emoteTokenFragments(value)) parts.push(fragment);
      }
    }
  }
  const text = parts.map((fragment) => fragment.text).join("");
  return { text, fragments: parts };
};

const collectRoles = (user: Record<string, unknown>, payload: Record<string, unknown>): Set<string> => {
  const roles = new Set<string>();
  const identity = asRecord(user["identity"]);
  const sources: Array<unknown> = [
    user["roles"],
    identity?.["badges"],
    identity?.["badges_v2"],
    payload["user_roles"],
    payload["user_role"],
  ];
  for (const source of sources) {
    if (typeof source === "string") roles.add(source.toLowerCase());
    else if (Array.isArray(source)) {
      for (const role of source) {
        if (typeof role === "string") roles.add(role.toLowerCase());
        else {
          // Centrifugo-era identity badges are objects: { type } or { name }.
          const badge = asRecord(role);
          const kind = badge ? (str(badge["type"]) ?? str(badge["name"])) : undefined;
          if (kind) roles.add(kind.toLowerCase());
        }
      }
    }
  }
  if (roles.has("sub")) roles.add("subscriber");
  if (roles.has("mod")) roles.add("moderator");
  return roles;
};

const parseUserBadges = (roles: Set<string>, slug: string): UnifiedBadge[] => {
  const badges: UnifiedBadge[] = [];
  if (roles.has("moderator") || roles.has("mod"))
    badges.push({ setId: "moderator", id: "1", label: "Moderador" });
  if (roles.has("subscriber")) badges.push({ setId: "subscriber", id: "1", label: "Suscriptor" });
  if (roles.has("vip")) badges.push({ setId: "vip", id: "1", label: "VIP" });
  if (roles.has("broadcaster") || roles.has("owner")) {
    badges.push({ setId: "broadcaster", id: "1", label: "Canal" });
  }
  if (slug.length === 0) return badges;
  return badges;
};

/** Builds the unified user for a Kick payload. Returns undefined when no identity exists. */
export const parseKickUser = (
  payload: Record<string, unknown>,
  channelSlug: string,
): UnifiedUser | undefined => {
  const message = asRecord(payload.message);
  const raw =
    asRecord(payload.user) ??
    asRecord(payload.sender) ??
    asRecord(payload.profile) ??
    asRecord(message?.user) ??
    asRecord(message?.sender);
  const fallbackName = str(payload.username) ?? str(payload.gifter_username);
  const slug = str(raw?.slug) ?? str(raw?.login) ?? str(raw?.username);
  const displayName =
    str(raw?.display_name) ?? str(raw?.name) ?? str(raw?.firstname) ?? slug ?? fallbackName ?? "kick_user";
  if (!raw && !slug && !fallbackName) return undefined;
  const source = raw ?? { username: fallbackName };
  const roles = collectRoles(source, payload);
  const isBroadcaster =
    roles.has("broadcaster") || roles.has("owner") || (slug !== undefined && slug === channelSlug);
  const idRaw = raw
    ? (str(raw.id) ?? (num(raw.id) !== undefined ? String(num(raw.id)) : undefined))
    : undefined;
  const avatar = str(source.profile_picture) ?? str(source.img) ?? str(source.src);
  return {
    platform: "kick",
    ...(idRaw !== undefined ? { id: idRaw } : {}),
    username: slug ?? fallbackName ?? displayName,
    displayName,
    ...(avatar ? { avatarUrl: avatar } : {}),
    badges: parseUserBadges(roles, channelSlug),
    ...(roles.has("moderator") || roles.has("mod") ? { isModerator: true } : {}),
    ...(roles.has("subscriber") ? { isSubscriber: true } : {}),
    ...(isBroadcaster ? { isBroadcaster: true } : {}),
    ...(roles.has("vip") ? { isVip: true } : {}),
  };
};

/** Centrifugo event names may carry the Laravel namespace; keep the bare class name. */
const kickEventName = (eventName: string): string => {
  const bare = eventName.replace(/\\/g, "/").split("/").pop() ?? eventName;
  return bare;
};

/**
 * Converts one decoded Pusher/Centrifugo frame into a unified event.
 * Returns undefined for frames this connector does not map.
 */
export const buildKickEvent = (
  frame: unknown,
  now: () => number,
  channelSlug: string,
): UnifiedEvent | undefined => {
  const root = asRecord(frame);
  const eventName = root ? str(root.event) : undefined;
  if (!root || !eventName) return undefined;
  let data: unknown = root.data;
  if (typeof data === "string") {
    try {
      data = JSON.parse(data) as unknown;
    } catch {
      return undefined;
    }
  }
  const outer = asRecord(data);
  if (!outer) return undefined;
  // Kick wraps the real payload under `pusher.data`; fall back to the object itself.
  const payload =
    asRecord(outer.pusher)?.data !== undefined ? (asRecord(asRecord(outer.pusher)!.data) ?? outer) : outer;
  const timestamp = now();
  const id =
    str(payload.id) ??
    (num(payload.id) !== undefined ? String(num(payload.id)) : undefined) ??
    str(payload.gift_transaction_id);
  const user = parseKickUser(payload, channelSlug);
  const name = kickEventName(eventName);

  if (name === "ChatMessageEvent") {
    const message = asRecord(payload.message);
    const content = message?.cleaned_content ?? message?.content ?? payload.content;
    const senderType = str(payload.sender_type) ?? str(message?.sender_type);
    const parsed = parseKickContent(content);
    if (senderType !== undefined && senderType !== "user") {
      // Kick/system announcements (gifts, sub banners) arrive through the same event.
      const text = parsed.text || str(message?.content_clean) || "Mensaje del sistema de Kick";
      return {
        type: "system",
        id: `kick:system:${id ?? timestamp}`,
        platform: "kick",
        timestamp,
        source: { transport: "centrifugo", event: eventName, raw: payload },
        metadata: { transport: "centrifugo", kickSenderType: senderType },
        originalType: `kick:${senderType}`,
        ...(text ? { text } : {}),
      };
    }
    if (!user || parsed.text.length === 0) return undefined;
    return {
      type: "chat",
      id: `kick:${id ?? `${timestamp}:${parsed.text.slice(0, 24)}`}`,
      platform: "kick",
      timestamp,
      ...(id !== undefined ? { sourceId: id } : {}),
      user,
      message: { text: parsed.text, fragments: parsed.fragments },
      source: { transport: "centrifugo", event: eventName, raw: payload },
      metadata: { transport: "centrifugo", messageType: "chat" },
    };
  }

  if (name === "SubEvent" || name === "subscription" || name === "SubscriptionEvent") {
    if (!user) return undefined;
    const months = num(payload.months) ?? num(payload.total_months) ?? num(payload.number_of_months) ?? 1;
    const tier = str(payload.tier) ?? str(payload.subscription_tier) ?? "kick";
    return {
      type: "subscribe",
      id: `kick:sub:${id ?? timestamp}`,
      platform: "kick",
      timestamp,
      user,
      tier,
      months,
      source: { transport: "centrifugo", event: eventName, raw: payload },
      metadata: { transport: "centrifugo" },
    };
  }

  // Gifted subs arrive without a user object: { gifter_username, gifted_usernames[] }.
  if (name === "GiftedSubscriptionsEvent") {
    if (!user) return undefined;
    const gifted = Array.isArray(payload.gifter_usernames)
      ? payload.gifter_usernames.length
      : Array.isArray(payload.gifted_usernames)
        ? payload.gifted_usernames.length
        : 1;
    const months = num(payload.number_of_months) ?? num(payload.months) ?? gifted;
    return {
      type: "subscribe",
      id: `kick:giftsub:${id ?? timestamp}`,
      platform: "kick",
      timestamp,
      user,
      tier: "kick",
      months,
      source: { transport: "centrifugo", event: eventName, raw: payload },
      metadata: { transport: "centrifugo", giftedCount: gifted },
    };
  }

  if (name === "GiftEvent" || name === "KicksEvent" || name === "KicksGifted" || name === "gift") {
    if (!user) return undefined;
    const gift = asRecord(payload.gift);
    const count = num(payload.count) ?? num(payload.quantity) ?? num(gift?.amount) ?? 1;
    const total = num(payload.total_amount) ?? num(payload.amount) ?? num(gift?.amount) ?? count;
    const gName = str(payload.gift_name) ?? str(gift?.name) ?? str(payload.name) ?? "Kicks";
    return {
      type: "gift",
      id: `kick:gift:${id ?? timestamp}`,
      platform: "kick",
      timestamp,
      user,
      gift: {
        id: str(payload.gift_id) ?? str(gift?.gift_id) ?? "kick-gift",
        name: gName,
        coins: num(payload.price) ?? num(payload.unit_amount) ?? num(gift?.amount) ?? total,
        count,
        totalCoins: total,
        streaking: false,
      },
      source: { transport: "centrifugo", event: eventName, raw: payload },
      metadata: { transport: "centrifugo" },
    };
  }

  return undefined;
};

/** Maps a Centrifugo publication push into the `{ event, data }` frame shape. */
const centrifugoPublication = (push: Record<string, unknown>): unknown => {
  const pub = asRecord(push.pub);
  if (!pub) return undefined;
  const inner = asRecord(pub.data);
  if (!inner) return { event: str(pub.data), data: undefined };
  const eventName = str(inner.event) ?? str(asRecord(pub.tags)?.event);
  if (!eventName) return undefined;
  return { event: eventName, data: inner.data ?? inner };
};

/** Centrifugo close codes Kick treats as "back off for minutes". */
const isTerminalCloseCode = (code: number | undefined): boolean =>
  code !== undefined && ((code >= 3500 && code < 4000) || (code >= 4500 && code < 5000));

/** Centrifugo unsub pushes in 2500-2999 may be retried once. */
const isResubscribableCode = (code: number | undefined): boolean =>
  code !== undefined && code >= 2500 && code < 3000;

export interface KickConnectorOptions {
  readonly channel: string;
  readonly onEvent: (event: UnifiedEvent) => void;
  readonly onStatus: (status: PlatformStatus) => void;
  readonly webSocketFactory?: WebSocketFactory;
  /** Test seam for every Kick HTTP call (channel lookup + realtime credentials). */
  readonly fetchFn?: (url: string, init?: RequestInit) => Promise<Response>;
  readonly now?: () => number;
}

interface KickStatusPatch {
  readonly state?: PlatformStatus["state"];
  readonly subscriptions?: ReadonlyArray<string>;
  readonly connectedSince?: number | undefined;
  readonly error?: string | undefined;
  readonly warnings?: ReadonlyArray<string>;
  readonly reconnectAttempts?: number | undefined;
  readonly live?: boolean;
  readonly viewerCount?: number | undefined;
}

const defaultWebSocketFactory: WebSocketFactory = (url) => new WebSocket(url) as unknown as WebSocketLike;

export class KickConnector {
  readonly #slug: string;
  readonly #onEvent: (event: UnifiedEvent) => void;
  readonly #onStatus: (status: PlatformStatus) => void;
  readonly #webSocket: WebSocketFactory;
  readonly #fetchFn: (url: string, init?: RequestInit) => Promise<Response>;
  readonly #now: () => number;
  #socket: WebSocketLike | undefined;
  #status: PlatformStatus;
  #reconnectAttempts = 0;
  #reconnectTimer: ReturnType<typeof setTimeout> | undefined;
  #refreshTimer: ReturnType<typeof setTimeout> | undefined;
  #generation = 0;
  #subscribed = false;
  #closingIntentional = false;
  #disposed = false;
  /** Fresh guest id; rotated after terminal disconnects so Kick treats us as new. */
  #clientId = newClientId();
  #cmdSeq = 0;
  /** Reply id → purpose ("connect" | `subscribe:${feed}` | "refresh"). */
  #pendingCmds = new Map<number, string>();
  #feeds: ReadonlyArray<string> = [];
  #okFeeds = new Set<string>();
  #resubTried = new Set<string>();

  constructor(options: KickConnectorOptions) {
    this.#slug = options.channel
      .trim()
      .replace(/^https?:\/\/kick\.com\//i, "")
      .replace(/^@/, "")
      .toLowerCase();
    this.#onEvent = options.onEvent;
    this.#onStatus = options.onStatus;
    this.#webSocket = options.webSocketFactory ?? defaultWebSocketFactory;
    this.#fetchFn = options.fetchFn ?? ((url, init) => fetch(url, init));
    this.#now = options.now ?? Date.now;
    this.#status = {
      platform: "kick",
      state: "disconnected",
      channel: this.#slug,
      scopes: [],
      subscriptions: [],
      warnings: [READ_ONLY_WARNING],
    };
  }

  get status(): PlatformStatus {
    return this.#status;
  }

  get isConnected(): boolean {
    return this.#status.state === "connected";
  }

  connect(): void {
    if (this.#disposed || this.#socket || this.#slug.length === 0) return;
    const generation = ++this.#generation;
    this.#subscribed = false;
    this.#patch({
      state: this.#reconnectAttempts > 0 ? "reconnecting" : "initializing",
      error: undefined,
      subscriptions: [],
      connectedSince: undefined,
      ...(this.#reconnectAttempts > 0 ? { reconnectAttempts: this.#reconnectAttempts } : {}),
    });
    void this.#start(generation);
  }

  disconnect(): void {
    this.#generation++;
    this.#subscribed = false;
    this.#closingIntentional = true;
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = undefined;
    }
    if (this.#refreshTimer) {
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = undefined;
    }
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, "client disconnect");
      } catch {
        // The socket may already be closed.
      }
    }
    this.#reconnectAttempts = 0;
    this.#pendingCmds.clear();
    this.#okFeeds.clear();
    this.#resubTried.clear();
    this.#patch({
      state: "disconnected",
      error: undefined,
      subscriptions: [],
      connectedSince: undefined,
      reconnectAttempts: 0,
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.disconnect();
    this.#disposed = true;
  }

  async #start(generation: number): Promise<void> {
    const ids = await this.#resolveChannel(generation);
    if (generation !== this.#generation || this.#disposed) return;
    if (!ids) return;
    this.#patch({ state: "authenticating" });
    const creds = await this.#acquireRealtime(generation);
    if (generation !== this.#generation || this.#disposed) return;
    if (!creds) return;
    this.#feeds = [
      `chatrooms.${ids.chatroomId}.v2`,
      `chatroom_${ids.chatroomId}`,
      ...(ids.channelId !== undefined ? [`channel_${ids.channelId}`] : []),
    ];
    this.#openSocket(generation, creds.url, creds.token);
  }

  /** Channel lookup. Returns undefined when the flow was aborted or terminally failed. */
  async #resolveChannel(generation: number): Promise<{ chatroomId: number; channelId?: number } | undefined> {
    try {
      const response = await this.#fetchFn(channelApiUrl(this.#slug), {
        headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
      });
      if (generation !== this.#generation || this.#disposed) return undefined;
      if (!response.ok) {
        if (response.status === 404) {
          // A missing channel will never appear by retrying: fail terminally (no loop).
          this.#failTerminal(`No se encontró el canal de Kick @${this.#slug}. Verifica el nombre.`);
          return undefined;
        }
        this.#scheduleReconnect(
          response.status === 403 || response.status === 429
            ? `Kick bloqueó la búsqueda del canal (${response.status}). Inténtalo de nuevo en unos minutos.`
            : `Kick respondió ${response.status} al resolver el canal.`,
        );
        return undefined;
      }
      const payload = await response.json().catch(() => undefined);
      const ids = parseKickChannelIds(payload);
      const live = parseKickLive(payload);
      if (live) {
        this.#patch({
          live: live.live,
          ...(live.viewerCount !== undefined
            ? { viewerCount: live.viewerCount }
            : { viewerCount: undefined }),
        });
      }
      if (generation !== this.#generation || this.#disposed) return undefined;
      if (!ids) {
        this.#failTerminal(`No se encontró el canal de chat de @${this.#slug}. Verifica el slug.`);
        return undefined;
      }
      return ids;
    } catch (cause) {
      if (generation !== this.#generation || this.#disposed) return undefined;
      this.#scheduleReconnect(
        `No se pudo consultar la API de Kick: ${cause instanceof Error ? cause.message : "error de red"}`,
      );
      return undefined;
    }
  }

  /** Guest realtime credentials: Centrifugo url + short-lived token. */
  async #acquireRealtime(generation: number): Promise<{ url: string; token: string } | undefined> {
    try {
      const discovery = await this.#fetchFn(REALTIME_CONNECTION_URL, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client: { id: this.#clientId, type: "web" },
          capabilities: { accepted_providers: [{ provider: "centrifugo" }] },
        }),
      });
      if (generation !== this.#generation || this.#disposed) return undefined;
      if (!discovery.ok) {
        this.#scheduleReconnect(
          discovery.status === 403 || discovery.status === 429
            ? `Kick bloqueó la sesión de chat (${discovery.status}). Reintenta en unos minutos.`
            : `Kick respondió ${discovery.status} al preparar el chat en vivo.`,
        );
        return undefined;
      }
      const discoveryBody = asRecord(await discovery.json().catch(() => undefined));
      const connections = Array.isArray(discoveryBody?.data)
        ? (discoveryBody?.data as unknown[])
        : asRecord(discoveryBody?.data)?.connections;
      const list = Array.isArray(connections) ? connections : [];
      let url: string | undefined;
      for (const entry of list) {
        const record = asRecord(entry);
        const candidate = asRecord(record?.credentials);
        const value = candidate ? (str(candidate.url) ?? str(candidate.websocket_url)) : undefined;
        if (value?.startsWith("wss://")) {
          url = value;
          break;
        }
      }
      if (!url) {
        this.#scheduleReconnect("Kick no devolvió la URL del chat en vivo (Centrifugo).");
        return undefined;
      }
      const auth = await this.#fetchFn(REALTIME_AUTH_CONNECTION_URL, {
        method: "POST",
        headers: { "User-Agent": USER_AGENT, "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ client_id: this.#clientId }),
      });
      if (generation !== this.#generation || this.#disposed) return undefined;
      if (!auth.ok) {
        this.#scheduleReconnect(`No se pudo obtener el token de chat de Kick (${auth.status}).`);
        return undefined;
      }
      const authBody = asRecord(await auth.json().catch(() => undefined));
      const token =
        str(asRecord(authBody?.data)?.token) ??
        str(authBody?.token) ??
        str(asRecord(authBody?.data)?.connection_token);
      if (!token) {
        this.#scheduleReconnect("Kick devolvió un token de chat vacío.");
        return undefined;
      }
      return { url, token };
    } catch (cause) {
      if (generation !== this.#generation || this.#disposed) return undefined;
      this.#scheduleReconnect(
        `No se pudo preparar el chat de Kick: ${cause instanceof Error ? cause.message : "error de red"}`,
      );
      return undefined;
    }
  }

  #openSocket(generation: number, url: string, token: string): void {
    this.#patch({ state: this.#reconnectAttempts > 0 ? "reconnecting" : "connecting" });
    let socket: WebSocketLike;
    try {
      socket = this.#webSocket(url);
    } catch (cause) {
      this.#scheduleReconnect(
        cause instanceof Error ? cause.message : "No se pudo abrir el WebSocket de Kick",
      );
      return;
    }
    this.#socket = socket;
    this.#pendingCmds.clear();
    this.#okFeeds.clear();
    this.#cmdSeq = 0;
    const send = (command: Record<string, unknown>): void => {
      try {
        socket.send(JSON.stringify(command));
      } catch {
        // Socket died mid-send; onclose owns recovery.
      }
    };
    const nextId = (): number => ++this.#cmdSeq;
    socket.onopen = () => {
      if (generation !== this.#generation || this.#socket !== socket) return;
      const id = nextId();
      this.#pendingCmds.set(id, "connect");
      send({ id, connect: { token, name: "afklivedesk" } });
    };
    socket.onmessage = (message) => {
      if (generation !== this.#generation || this.#socket !== socket) return;
      if (typeof message.data !== "string") return;
      // Centrifugo may batch several replies as newline-delimited JSON.
      for (const line of message.data.split("\n")) {
        if (line.trim() === "") continue;
        let frame: unknown;
        try {
          frame = JSON.parse(line) as unknown;
        } catch {
          continue;
        }
        this.#handleFrame(generation, socket, send, nextId, frame);
      }
    };
    socket.onerror = () => {
      // `onclose` follows and owns reconnection; nothing to do here.
    };
    socket.onclose = (event) => {
      if (generation !== this.#generation || this.#socket !== socket) return;
      this.#socket = undefined;
      this.#pendingCmds.clear();
      this.#clearRefreshTimer();
      if (this.#closingIntentional) {
        this.#closingIntentional = false;
        return;
      }
      const code = num(event.code);
      if (isTerminalCloseCode(code)) {
        this.#scheduleLongBackoff(code!);
        return;
      }
      const reason =
        event.reason && event.reason.length > 0
          ? event.reason
          : `Conexión de Kick cerrada${code !== undefined ? ` (${code})` : ""}`;
      this.#scheduleReconnect(reason);
    };
  }

  #handleFrame(
    generation: number,
    socket: WebSocketLike,
    send: (command: Record<string, unknown>) => void,
    nextId: () => number,
    frame: unknown,
  ): void {
    const root = asRecord(frame);
    if (!root) return;
    // Empty frame = Centrifugo ping; answer with an empty pong and stay alive.
    if (Object.keys(root).length === 0) {
      send({});
      return;
    }
    if (root["ping"] !== undefined) {
      send({ pong: root["ping"] });
      return;
    }
    const replyId = num(root.id);
    const purpose = replyId !== undefined ? this.#pendingCmds.get(replyId) : undefined;
    if (replyId !== undefined && purpose !== undefined) this.#pendingCmds.delete(replyId);
    const pushEarly = asRecord(root.push);
    if (pushEarly?.pub !== undefined) {
      const published = centrifugoPublication(pushEarly);
      const liveEvent = parseKickLiveEvent(published);
      if (liveEvent) {
        this.#patch({
          live: liveEvent.live,
          ...(liveEvent.viewerCount !== undefined
            ? { viewerCount: liveEvent.viewerCount }
            : liveEvent.live
              ? {}
              : { viewerCount: undefined }),
        });
      }
    }
    const error = asRecord(root.error);
    if (purpose === "connect") {
      const connect = asRecord(root.connect);
      if (connect) {
        const ttl = num(connect.ttl);
        if (connect.expires === true && ttl !== undefined && ttl > 0) {
          this.#scheduleRefresh(generation, Math.max(60, ttl - 120));
        }
        for (const feed of this.#feeds) {
          const id = nextId();
          this.#pendingCmds.set(id, `subscribe:${feed}`);
          send({ id, subscribe: { channel: feed } });
        }
        return;
      }
      this.#handleConnectError(generation, error);
      return;
    }
    if (purpose === "refresh") {
      if (error) this.#restart(generation, "No se pudo renovar el token de chat de Kick.");
      else {
        const refresh = asRecord(root.refresh);
        const ttl = refresh ? num(refresh.ttl) : undefined;
        if (refresh?.expires === true && ttl !== undefined && ttl > 0)
          this.#scheduleRefresh(generation, Math.max(60, ttl - 120));
      }
      return;
    }
    if (purpose !== undefined && purpose.startsWith("subscribe:")) {
      const feed = purpose.slice("subscribe:".length);
      if (error) {
        if (feed === this.#feeds[0]) {
          this.#scheduleReconnect(`Kick rechazó el canal de chat (código ${num(error.code) ?? "?"}).`);
          return;
        }
        // Secondary feeds (gifts, gifted subs) are best effort: surface and keep chat alive.
        this.#patch({
          warnings: [READ_ONLY_WARNING, `Feed ${feed} rechazado (código ${num(error.code) ?? "?"}).`],
        });
        return;
      }
      this.#okFeeds.add(feed);
      this.#reconnectAttempts = 0;
      if (feed === this.#feeds[0]) this.#markConnected();
      else this.#patch({ subscriptions: [...this.#okFeeds] });
      return;
    }
    const push = asRecord(root.push);
    if (!push) return;
    if (push.pub !== undefined) {
      const event = buildKickEvent(centrifugoPublication(push), this.#now, this.#slug);
      if (event) this.#onEvent(event);
      return;
    }
    const unsub = asRecord(push.unsub);
    if (unsub) {
      const feed = str(unsub.channel) ?? "";
      if (feed === this.#feeds[0]) {
        this.#scheduleReconnect("Kick cerró el canal de chat. Reintentando…");
        return;
      }
      if (isResubscribableCode(num(unsub.code)) && !this.#resubTried.has(feed)) {
        this.#resubTried.add(feed);
        const id = nextId();
        this.#pendingCmds.set(id, `subscribe:${feed}`);
        send({ id, subscribe: { channel: feed } });
      }
      return;
    }
    // push.disconnect: the server closes the socket right after; onclose classifies the code.
  }

  #handleConnectError(generation: number, error: Record<string, unknown> | undefined): void {
    const code = num(error?.code);
    const temporary = code === 111;
    if (code === 109) {
      // Token expired: refetch credentials without touching the resolved ids.
      this.#restart(generation);
      return;
    }
    if (temporary) {
      this.#scheduleReconnect("Kick saturó la conexión de chat (código 111). Reintenta en unos segundos.");
      return;
    }
    // Refused connects are retried only with a brand-new guest client id, like Kick's client.
    if (this.#reconnectAttempts >= 2) this.#clientId = newClientId();
    this.#scheduleReconnect(
      `Kick rechazó la conexión de chat${code !== undefined ? ` (código ${code})` : ""}.`,
    );
  }

  #scheduleRefresh(generation: number, seconds: number): void {
    this.#clearRefreshTimer();
    this.#refreshTimer = setTimeout(() => {
      this.#refreshTimer = undefined;
      if (this.#disposed || generation !== this.#generation) return;
      void (async () => {
        try {
          const auth = await this.#fetchFn(REALTIME_AUTH_CONNECTION_URL, {
            method: "POST",
            headers: {
              "User-Agent": USER_AGENT,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify({ client_id: this.#clientId }),
          });
          if (generation !== this.#generation || this.#disposed) return;
          const body = asRecord(auth.ok ? await auth.json().catch(() => undefined) : undefined);
          const token =
            str(asRecord(body?.data)?.token) ??
            str(body?.token) ??
            str(asRecord(body?.data)?.connection_token);
          const socket = this.#socket;
          if (!token || !socket) {
            this.#restart(generation, "No se pudo renovar el token de chat de Kick.");
            return;
          }
          const id = ++this.#cmdSeq;
          this.#pendingCmds.set(id, "refresh");
          socket.send(JSON.stringify({ id, refresh: { token } }));
        } catch {
          if (generation === this.#generation && !this.#disposed)
            this.#restart(generation, "No se pudo renovar el token de chat de Kick.");
        }
      })();
    }, seconds * 1_000);
  }

  #clearRefreshTimer(): void {
    if (this.#refreshTimer) {
      clearTimeout(this.#refreshTimer);
      this.#refreshTimer = undefined;
    }
  }

  /** Aborts the current socket and runs the full resolve→auth→connect cycle again. */
  #restart(generation: number, reason?: string): void {
    if (generation !== this.#generation || this.#disposed) return;
    this.#clearRefreshTimer();
    const socket = this.#socket;
    this.#socket = undefined;
    if (socket) {
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close(1000, "restart");
      } catch {
        // Already closed.
      }
    }
    if (reason) this.#scheduleReconnect(reason);
    else {
      const next = ++this.#generation;
      this.#subscribed = false;
      void this.#start(next);
    }
  }

  #markConnected(): void {
    this.#subscribed = true;
    this.#reconnectAttempts = 0;
    this.#patch({
      state: "connected",
      error: undefined,
      subscriptions: [...this.#okFeeds],
      connectedSince: this.#now(),
      reconnectAttempts: 0,
    });
  }

  /** Terminal failure: visible error, no timers, no loop. Only a settings change reconnects. */
  #failTerminal(message: string): void {
    if (this.#reconnectTimer) {
      clearTimeout(this.#reconnectTimer);
      this.#reconnectTimer = undefined;
    }
    this.#subscribed = false;
    this.#patch({
      state: "error",
      error: message.slice(0, MAX_ERROR_CHARS),
      subscriptions: [],
      connectedSince: undefined,
      reconnectAttempts: undefined,
    });
  }

  #scheduleReconnect(reason: string): void {
    if (this.#disposed) return;
    this.#subscribed = false;
    this.#reconnectAttempts++;
    const delay = Math.min(MAX_BACKOFF_MS, 1_000 * 2 ** Math.min(this.#reconnectAttempts - 1, 5));
    this.#patch({
      state: "error",
      error: reason.slice(0, MAX_ERROR_CHARS),
      subscriptions: [],
      connectedSince: undefined,
      reconnectAttempts: this.#reconnectAttempts,
    });
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      if (this.#disposed) return;
      const generation = ++this.#generation;
      this.#patch({ state: "reconnecting", error: undefined, reconnectAttempts: this.#reconnectAttempts });
      void this.#start(generation);
    }, delay);
  }

  /** Kick banned the session: wait minutes, rotate the guest client id, then retry. */
  #scheduleLongBackoff(code: number): void {
    if (this.#disposed) return;
    this.#subscribed = false;
    this.#reconnectAttempts++;
    const delay =
      TERMINAL_BACKOFF_MS[Math.min(this.#reconnectAttempts - 1, TERMINAL_BACKOFF_MS.length - 1)] ??
      30 * 60_000;
    const minutes = Math.round(delay / 60_000);
    this.#clientId = newClientId();
    this.#patch({
      state: "error",
      error: `Kick cerró la sesión de chat (código ${code}); reintento en ${minutes} min.`,
      subscriptions: [],
      connectedSince: undefined,
      reconnectAttempts: this.#reconnectAttempts,
    });
    if (this.#reconnectTimer) clearTimeout(this.#reconnectTimer);
    this.#reconnectTimer = setTimeout(() => {
      this.#reconnectTimer = undefined;
      if (this.#disposed) return;
      const generation = ++this.#generation;
      this.#patch({ state: "reconnecting", error: undefined, reconnectAttempts: this.#reconnectAttempts });
      void this.#start(generation);
    }, delay);
  }

  #patch(patch: KickStatusPatch): void {
    const next: Record<string, unknown> = { ...this.#status, platform: "kick", channel: this.#slug };
    if (patch.state !== undefined) next.state = patch.state;
    if (patch.subscriptions !== undefined) next.subscriptions = [...patch.subscriptions];
    if (patch.warnings !== undefined) next.warnings = [...patch.warnings];
    if ("connectedSince" in patch) {
      if (patch.connectedSince === undefined) delete next.connectedSince;
      else next.connectedSince = patch.connectedSince;
    }
    if ("error" in patch) {
      if (patch.error === undefined) delete next.error;
      else next.error = patch.error;
    }
    if ("reconnectAttempts" in patch) {
      if (patch.reconnectAttempts === undefined) delete next.reconnectAttempts;
      else next.reconnectAttempts = patch.reconnectAttempts;
    }
    if (patch.live !== undefined) next.live = patch.live;
    if ("viewerCount" in patch) {
      if (patch.viewerCount === undefined) delete next.viewerCount;
      else next.viewerCount = patch.viewerCount;
    }
    this.#status = next as unknown as PlatformStatus;
    this.#onStatus(this.#status);
  }
}
