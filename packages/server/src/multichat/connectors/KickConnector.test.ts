/**
 * Kick connector: public API parsing, Centrifugo frame mapping and socket lifecycle.
 * These tests never touch the network.
 */
import type { PlatformStatus, UnifiedEvent } from "@afklivedesk/contracts";
import { describe, expect, it } from "@effect/vitest";
import {
  buildKickEvent,
  KickConnector,
  parseKickChannelIds,
  parseKickChatroom,
  parseKickLive,
  parseKickContent,
  parseKickUser,
} from "./KickConnector.ts";
import type { WebSocketLike } from "../../twitch/TwitchClient.ts";

class FakeSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((event: unknown) => void) | null = null;
  onmessage: ((event: { readonly data: unknown }) => void) | null = null;
  onerror: ((event: unknown) => void) | null = null;
  onclose: ((event: { readonly code?: number; readonly reason?: string }) => void) | null = null;
  readonly sent: string[] = [];
  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.onclose?.({ ...(code === undefined ? {} : { code }), ...(reason === undefined ? {} : { reason }) });
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({});
  }

  message(data: string): void {
    this.onmessage?.({ data });
  }

  serverClose(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  lastCommand(): Record<string, unknown> {
    return JSON.parse(this.sent.at(-1) ?? "{}") as Record<string, unknown>;
  }
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Lets the connector's async lookups settle. */
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const CENTRIFUGO_URL = "wss://realtime.test/connection/websocket";

/** fetchFn routing the three Kick guest endpoints used by the connector. */
const kickFetch = (
  opts: {
    channel?: Response;
    connection?: Response;
    auth?: Response;
  } = {},
): { fetchFn: (url: string, init?: RequestInit) => Promise<Response>; calls: string[] } => {
  const calls: string[] = [];
  const fetchFn = async (url: string): Promise<Response> => {
    calls.push(url);
    if (url.startsWith("https://kick.com/api/v2/channels/"))
      return opts.channel ?? jsonResponse({ chatroom: { id: 1234, chatable_id: 5 } });
    if (url.includes("/realtime/connection"))
      return (
        opts.connection ??
        jsonResponse({ data: { connections: [{ provider: "centrifugo", credentials: { url: CENTRIFUGO_URL } }] } })
      );
    if (url.includes("/realtime/auth/connection"))
      return opts.auth ?? jsonResponse({ data: { token: "jwt-guest" } });
    return new Response("not routed", { status: 599 });
  };
  return { fetchFn, calls };
};

describe("parseKickChatroom", () => {
  it("tolerates the known wrapper shapes", () => {
    expect(parseKickChatroom({ data: { chatroom: { id: 42 } } })).toBe(42);
    expect(parseKickChatroom({ chatroom: { id: "77" } })).toBe(77);
    expect(parseKickChatroom({ chatroom_id: 5 })).toBe(5);
    expect(parseKickChatroom({ id: 9 })).toBe(9);
    expect(parseKickChatroom({})).toBeUndefined();
    expect(parseKickChatroom(null)).toBeUndefined();
    expect(parseKickChatroom("<html>blocked</html>")).toBeUndefined();
  });
});

describe("parseKickLive", () => {
  it("reads a live channel and ignores a response without livestream", () => {
    expect(parseKickLive({ livestream: { is_live: true, viewer_count: 42 } })).toEqual({
      live: true,
      viewerCount: 42,
    });
    expect(parseKickLive({ livestream: null })).toEqual({ live: false });
    expect(parseKickLive({ chatroom: { id: 1 } })).toBeUndefined();
  });
});

describe("parseKickChannelIds", () => {
  it("keeps the channel id for the gifts feed when present", () => {
    expect(parseKickChannelIds({ chatroom: { id: 212081, chatable_id: 212083 } })).toEqual({
      chatroomId: 212081,
      channelId: 212083,
    });
    expect(parseKickChannelIds({ data: { chatroom: { id: 7 }, channel: { id: 8 } } })).toEqual({
      chatroomId: 7,
      channelId: 8,
    });
    expect(parseKickChannelIds({ chatroom: { id: 7 } })).toEqual({ chatroomId: 7 });
    expect(parseKickChannelIds({ message: "Channel not found" })).toBeUndefined();
  });
});

describe("parseKickContent", () => {
  it("splits [emote:ID:Name] tokens out of plain text", () => {
    const parsed = parseKickContent("hola [emote:21:Kappa] chau");
    expect(parsed.text).toBe("hola Kappa chau");
    expect(parsed.fragments).toEqual([
      { type: "text", text: "hola " },
      { type: "emote", text: "Kappa", id: "21" },
      { type: "text", text: " chau" },
    ]);
  });

  it("normalizes part arrays with emote objects", () => {
    const parsed = parseKickContent([
      { type: "text", content: "gg " },
      {
        type: "emote",
        emote: { id: "5", name: "KEKW", src: "https://cdn.kick/5.png" },
        content: "[emote:5:KEKW]",
      },
    ]);
    expect(parsed.text).toBe("gg KEKW");
    expect(parsed.fragments[1]).toEqual({
      type: "emote",
      text: "KEKW",
      id: "5",
      imageUrl: "https://cdn.kick/5.png",
    });
  });

  it("returns empty text for unusable content", () => {
    expect(parseKickContent(undefined).text).toBe("");
    expect(parseKickContent(42).text).toBe("");
  });
});

describe("parseKickUser", () => {
  it("maps roles to badges and flags", () => {
    const user = parseKickUser(
      { user: { id: 7, slug: "mod_one", display_name: "Mod One", roles: ["moderator", "subscriber"] } },
      "streamer",
    );
    expect(user?.platform).toBe("kick");
    expect(user?.id).toBe("7");
    expect(user?.username).toBe("mod_one");
    expect(user?.displayName).toBe("Mod One");
    expect(user?.isModerator).toBe(true);
    expect(user?.isSubscriber).toBe(true);
    expect(user?.isBroadcaster).toBeUndefined();
    expect(user?.badges.map((badge) => badge.setId)).toEqual(["moderator", "subscriber"]);
  });

  it("reads the Centrifugo sender shape with identity badges", () => {
    const user = parseKickUser(
      {
        sender: {
          id: 9,
          username: "viewer9",
          slug: "viewer9",
          identity: { badges: [{ type: "moderator" }], badges_v2: [{ name: "sub" }] },
        },
      },
      "streamer",
    );
    expect(user?.username).toBe("viewer9");
    expect(user?.isModerator).toBe(true);
    expect(user?.isSubscriber).toBe(true);
  });

  it("falls back to a plain username field (sub events)", () => {
    const user = parseKickUser({ username: "fan_22", months: 3 }, "streamer");
    expect(user?.username).toBe("fan_22");
    expect(user?.displayName).toBe("fan_22");
  });

  it("marks the channel owner by slug match", () => {
    const user = parseKickUser({ user: { slug: "streamer", name: "Streamer" } }, "streamer");
    expect(user?.isBroadcaster).toBe(true);
  });

  it("returns undefined without any identity", () => {
    expect(parseKickUser({}, "streamer")).toBeUndefined();
  });
});

describe("buildKickEvent", () => {
  const now = () => 1_700_000_000_000;

  it("maps ChatMessageEvent frames (with JSON-string data and pusher wrapper)", () => {
    const event = buildKickEvent(
      {
        event: "App\\Events\\ChatMessageEvent",
        data: JSON.stringify({
          pusher: {
            data: {
              id: 900,
              sender_type: "user",
              user: { slug: "viewer", display_name: "Viewer", roles: ["vip"] },
              message: { cleaned_content: "hola [emote:21:Kappa]" },
            },
          },
        }),
      },
      now,
      "streamer",
    );
    expect(event?.type).toBe("chat");
    expect(event?.id).toBe("kick:900");
    expect(event?.platform).toBe("kick");
    if (event?.type !== "chat") return;
    expect(event.sourceId).toBe("900");
    expect(event.message.text).toBe("hola Kappa");
    expect(event.user.isVip).toBe(true);
    expect(event.metadata.messageType).toBe("chat");
  });

  it("maps the Centrifugo ChatMessageEvent sender shape", () => {
    const event = buildKickEvent(
      {
        event: "App\\Events\\ChatMessageEvent",
        data: JSON.stringify({
          id: "uuid-1",
          content: "primera [emote:21:Kappa]",
          sender: { id: 4, username: "fan", slug: "fan", identity: {} },
        }),
      },
      now,
      "streamer",
    );
    expect(event?.type).toBe("chat");
    if (event?.type !== "chat") return;
    expect(event.id).toBe("kick:uuid-1");
    expect(event.user.username).toBe("fan");
    expect(event.message.text).toBe("primera Kappa");
  });

  it("routes non-user senders to a system event", () => {
    const event = buildKickEvent(
      {
        event: "App\\Events\\ChatMessageEvent",
        data: { sender_type: "kick", message: { content: "¡Algo pasó!" } },
      },
      now,
      "streamer",
    );
    expect(event?.type).toBe("system");
    if (event?.type !== "system") return;
    expect(event.originalType).toBe("kick:kick");
    expect(event.text).toBe("¡Algo pasó!");
  });

  it("maps subscription and gift events", () => {
    const sub = buildKickEvent(
      { event: "App\\Events\\SubEvent", data: { id: 3, user: { slug: "fan" }, total_months: 4 } },
      now,
      "streamer",
    );
    expect(sub?.type).toBe("subscribe");
    if (sub?.type !== "subscribe") return;
    expect(sub.id).toBe("kick:sub:3");
    expect(sub.months).toBe(4);
    expect(sub.tier).toBe("kick");

    const gift = buildKickEvent(
      {
        event: "App\\Events\\GiftEvent",
        data: {
          id: 4,
          user: { slug: "backer" },
          gift_name: "Kicks",
          quantity: 2,
          total_amount: 20,
          price: 10,
        },
      },
      now,
      "streamer",
    );
    expect(gift?.type).toBe("gift");
    if (gift?.type !== "gift") return;
    expect(gift.gift.name).toBe("Kicks");
    expect(gift.gift.count).toBe(2);
    expect(gift.gift.coins).toBe(10);
    expect(gift.gift.totalCoins).toBe(20);
  });

  it("maps KicksGifted with sender and gift_transaction_id (replay-safe id)", () => {
    const gift = buildKickEvent(
      {
        event: "KicksGifted",
        data: JSON.stringify({
          gift_transaction_id: "txn-77",
          sender: { id: 12, username: "richguy", slug: "richguy" },
          gift: { gift_id: "g1", name: "Blaze", amount: 500 },
          created_at: "2026-12-18T00:00:00+00:00",
        }),
      },
      now,
      "streamer",
    );
    expect(gift?.type).toBe("gift");
    if (gift?.type !== "gift") return;
    expect(gift.id).toBe("kick:gift:txn-77");
    expect(gift.user.username).toBe("richguy");
    expect(gift.gift.name).toBe("Blaze");
    expect(gift.gift.id).toBe("g1");
    expect(gift.gift.count).toBe(500);
    expect(gift.gift.totalCoins).toBe(500);
  });

  it("maps GiftedSubscriptionsEvent from the gifter username", () => {
    const event = buildKickEvent(
      {
        event: "App\\Events\\GiftedSubscriptionsEvent",
        data: { gifter_username: "benefactor", gifted_usernames: ["a", "b"], number_of_months: 1 },
      },
      now,
      "streamer",
    );
    expect(event?.type).toBe("subscribe");
    if (event?.type !== "subscribe") return;
    expect(event.id).toBe("kick:giftsub:1700000000000");
    expect(event.user.username).toBe("benefactor");
    expect(event.months).toBe(1);
  });

  it("ignores unknown or malformed frames", () => {
    expect(buildKickEvent({ event: "member.joined", data: {} }, now, "streamer")).toBeUndefined();
    expect(
      buildKickEvent({ event: "App\\Events\\ChatMessageEvent", data: "not-json" }, now, "streamer"),
    ).toBeUndefined();
    expect(buildKickEvent(null, now, "streamer")).toBeUndefined();
  });
});

describe("KickConnector", () => {
  it("resolves ids, authenticates to Centrifugo, subscribes feeds and forwards chat", async () => {
    const sockets: FakeSocket[] = [];
    const statuses: PlatformStatus[] = [];
    const events: UnifiedEvent[] = [];
    const { fetchFn, calls } = kickFetch();
    const connector = new KickConnector({
      channel: "https://kick.com/Streamer",
      onEvent: (event) => events.push(event),
      onStatus: (status) => statuses.push(status),
      webSocketFactory: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      fetchFn,
      now: () => 1_700_000_000_000,
    });

    expect(connector.status.channel).toBe("streamer");
    expect(connector.status.state).toBe("disconnected");

    connector.connect();
    await flush();
    expect(calls[0]).toBe("https://kick.com/api/v2/channels/streamer");
    expect(calls.some((url) => url.includes("/realtime/connection"))).toBe(true);
    expect(calls.some((url) => url.includes("/realtime/auth/connection"))).toBe(true);
    const socket = sockets[0];
    if (!socket) throw new Error("no socket opened");
    expect(socket.url).toBe(CENTRIFUGO_URL);

    // Centrifugo handshake: connect command carries the guest token.
    socket.open();
    const connectCmd = socket.lastCommand() as { connect?: { token?: string } };
    expect(connectCmd.connect?.token).toBe("jwt-guest");

    // Connect reply (ttl/expires) triggers subscribing every chat feed.
    socket.message(JSON.stringify({ id: 1, connect: { expires: true, ttl: 2700, ping: 25 } }));
    const subs = socket.sent.slice(1).map((raw) => {
      const parsed = JSON.parse(raw) as { subscribe?: { channel?: string } };
      return parsed.subscribe?.channel;
    });
    expect(subs).toEqual([
      "chatrooms.1234.v2",
      "chatroom_1234",
      "channel_5",
    ]);

    // Empty frames are pings and must be answered with empty pongs.
    socket.message("{}");
    expect(socket.lastCommand()).toEqual({});

    socket.message(JSON.stringify({ id: 2, subscribe: {} }));
    expect(connector.isConnected).toBe(true);
    expect(statuses.at(-1)?.subscriptions).toContain("chatrooms.1234.v2");
    expect(statuses.at(-1)?.connectedSince).toBe(1_700_000_000_000);
    socket.message(JSON.stringify({ id: 3, subscribe: {} }));
    socket.message(JSON.stringify({ id: 4, error: { code: 103, message: "permission denied" } }));
    expect(statuses.at(-1)?.state).toBe("connected");
    expect(statuses.at(-1)?.warnings.join()).toContain("channel_5 rechazado");

    // A publication (double-encoded payload) becomes a unified chat event.
    socket.message(
      JSON.stringify({
        push: {
          channel: "chatrooms.1234.v2",
          pub: {
            data: {
              event: "App\\Events\\ChatMessageEvent",
              data: JSON.stringify({
                id: 11,
                sender_type: "user",
                sender: { id: 1, username: "viewer", slug: "viewer" },
                content: "primera",
              }),
            },
          },
        },
      }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.id).toBe("kick:11");

    // Transient drop → error state with capped backoff attempt.
    socket.serverClose(1006, "caído");
    expect(statuses.at(-1)?.state).toBe("error");
    expect(statuses.at(-1)?.error).toBe("caído");
    expect(statuses.at(-1)?.reconnectAttempts).toBe(1);

    connector.disconnect();
    expect(statuses.at(-1)?.state).toBe("disconnected");
    expect(statuses.at(-1)?.subscriptions).toEqual([]);
    expect(statuses.at(-1)?.reconnectAttempts).toBe(0);
    connector.dispose();

    connector.connect();
    await flush();
    expect(sockets).toHaveLength(1);
  }, 15_000);

  it("treats a terminal Centrifugo close code as a minute-scale wait", async () => {
    const sockets: FakeSocket[] = [];
    const statuses: PlatformStatus[] = [];
    const connector = new KickConnector({
      channel: "streamer",
      onEvent: () => undefined,
      onStatus: (status) => statuses.push(status),
      webSocketFactory: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      fetchFn: kickFetch().fetchFn,
    });

    connector.connect();
    await flush();
    sockets[0]?.open();
    sockets[0]?.message(JSON.stringify({ id: 1, connect: {} }));
    sockets[0]?.message(JSON.stringify({ id: 2, subscribe: {} }));
    expect(connector.isConnected).toBe(true);
    sockets[0]?.serverClose(4500, "");
    expect(statuses.at(-1)?.state).toBe("error");
    expect(statuses.at(-1)?.error).toContain("código 4500");
    expect(statuses.at(-1)?.error).toContain("reintento en 5 min");
    connector.dispose();
  }, 15_000);

  it("reports a blocked lookup without opening a socket", async () => {
    const sockets: FakeSocket[] = [];
    const statuses: PlatformStatus[] = [];
    const connector = new KickConnector({
      channel: "streamer",
      onEvent: () => undefined,
      onStatus: (status) => statuses.push(status),
      webSocketFactory: (url) => {
        const socket = new FakeSocket(url);
        sockets.push(socket);
        return socket;
      },
      fetchFn: async () => new Response("forbidden", { status: 403 }),
    });

    connector.connect();
    await flush();
    expect(sockets).toHaveLength(0);
    expect(statuses.at(-1)?.state).toBe("error");
    expect(statuses.at(-1)?.error).toContain("Kick bloqueó la búsqueda del canal (403)");
    expect(statuses.at(-1)?.reconnectAttempts).toBe(1);
    connector.dispose();
  }, 15_000);

  it("reports an unknown chatroom cleanly and stops retrying", async () => {
    const statuses: PlatformStatus[] = [];
    const calls: string[] = [];
    const connector = new KickConnector({
      channel: "@fantasma",
      onEvent: () => undefined,
      onStatus: (status) => statuses.push(status),
      webSocketFactory: () => {
        throw new Error("should not open");
      },
      fetchFn: async (url) => {
        calls.push(url);
        return jsonResponse({ message: "Channel not found" }, 200);
      },
    });

    connector.connect();
    await flush();
    expect(statuses.at(-1)?.state).toBe("error");
    expect(statuses.at(-1)?.error).toContain("No se encontró el canal de chat de @fantasma");
    // Terminal: no reconnect attempt is scheduled and no further lookup runs.
    expect(statuses.at(-1)?.reconnectAttempts).toBeUndefined();
    await flush();
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
    expect(calls).toHaveLength(1);
    connector.dispose();
  }, 15_000);

  it("stops retrying a 404 channel with a clear message", async () => {
    const statuses: PlatformStatus[] = [];
    const connector = new KickConnector({
      channel: "no-existe-123",
      onEvent: () => undefined,
      onStatus: (status) => statuses.push(status),
      webSocketFactory: () => {
        throw new Error("should not open");
      },
      fetchFn: kickFetch({ channel: new Response("not found", { status: 404 }) }).fetchFn,
    });

    connector.connect();
    await flush();
    expect(statuses.at(-1)?.state).toBe("error");
    expect(statuses.at(-1)?.error).toContain("No se encontró el canal de Kick @no-existe-123");
    expect(statuses.at(-1)?.reconnectAttempts).toBeUndefined();
    connector.dispose();
  }, 15_000);
});
