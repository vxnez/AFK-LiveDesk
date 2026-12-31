/**
 * Unit tests for Discord stream-start notifications.
 *
 * The notifier is driven with injected fetch, clock and sleep so dedup, cooldown,
 * retry and sanitization behavior can be asserted without network access.
 */
import { describe, expect, it } from "@effect/vitest";
import {
  DiscordNotifier,
  renderDiscordMessage,
  type DiscordFetch,
  type DiscordNotifierConfig,
  type DiscordStreamInfo,
} from "./DiscordNotifier.ts";

const WEBHOOK_URL = "https://discord.com/api/webhooks/1234567890/super-secret-token";

const INFO: DiscordStreamInfo = {
  streamer: "Ana",
  title: "Torneo de fin de semana",
  url: "https://www.tiktok.com/@ana/live",
};

const config = (overrides: Partial<DiscordNotifierConfig> = {}): DiscordNotifierConfig => ({
  enabled: true,
  webhookUrl: WEBHOOK_URL,
  messageTemplate: "🔴 {streamer} está en vivo: {title}\n{url}",
  cooldownMs: 20 * 60_000,
  ...overrides,
});

interface FetchCall {
  readonly url: string;
  readonly init?: RequestInit;
}

/** Scripted fetch that returns queued responses (or throws queued errors). */
const scriptedFetch = (responses: Array<Response | Error>) => {
  const calls: Array<FetchCall> = [];
  const fetch: DiscordFetch = async (url, init) => {
    calls.push({ url, ...(init ? { init } : {}) });
    const next = responses[Math.min(calls.length - 1, responses.length - 1)];
    if (next instanceof Error) throw next;
    if (!next) throw new Error("No scripted response");
    return next;
  };
  return { fetch, calls };
};

const okResponse = (): Response => new Response(null, { status: 204 });

describe("renderDiscordMessage", () => {
  it("replaces streamer, title and url and trims the result", () => {
    expect(renderDiscordMessage("  {streamer} | {title} | {url}  ", INFO)).toBe(
      "Ana | Torneo de fin de semana | https://www.tiktok.com/@ana/live",
    );
  });

  it("falls back to defaults for blank fields and empty templates", () => {
    expect(renderDiscordMessage("{streamer}: {title}", { streamer: " ", title: " ", url: "" })).toBe(
      "Canal: Transmisión en vivo",
    );
    expect(renderDiscordMessage("   ", INFO)).toBe(
      "Ana está en vivo: Torneo de fin de semana\nhttps://www.tiktok.com/@ana/live",
    );
  });

  it("caps content at Discord's 2000 character limit", () => {
    const rendered = renderDiscordMessage("{title}", { ...INFO, title: "x".repeat(2_500) });
    expect(rendered).toHaveLength(2_000);
  });
});

describe("DiscordNotifier", () => {
  it("posts once with the rendered template and safe allowed_mentions", async () => {
    const { fetch, calls } = scriptedFetch([okResponse()]);
    const notifier = new DiscordNotifier({ getConfig: () => config(), fetch, log: () => undefined });
    const result = await notifier.onStreamStarted("session", INFO);
    expect(result).toEqual({ delivered: true, attempts: 1, status: 204 });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(WEBHOOK_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.init?.headers).toEqual({ "content-type": "application/json" });
    const body = JSON.parse(String(calls[0]?.init?.body)) as {
      content: string;
      allowed_mentions: { parse: Array<string> };
    };
    expect(body.content).toBe(
      "🔴 Ana está en vivo: Torneo de fin de semana\nhttps://www.tiktok.com/@ana/live",
    );
    expect(body.allowed_mentions).toEqual({ parse: [] });
    expect(notifier.isStreamLive).toBe(true);
  });

  it("lock deduplicates a second start, including concurrent session and OBS signals", async () => {
    const { fetch, calls } = scriptedFetch([okResponse()]);
    const notifier = new DiscordNotifier({ getConfig: () => config(), fetch, log: () => undefined });
    const [session, obs] = await Promise.all([
      notifier.onStreamStarted("session", INFO),
      notifier.onStreamStarted("obs", { ...INFO, streamer: "OBS" }),
    ]);
    expect(session.delivered).toBe(true);
    expect(obs).toEqual({ delivered: false, attempts: 0, skipped: "already-live" });
    expect(calls).toHaveLength(1);

    const again = await notifier.onStreamStarted("session", INFO);
    expect(again).toEqual({ delivered: false, attempts: 0, skipped: "already-live" });
    expect(calls).toHaveLength(1);
  });

  it("keeps the live lock until every active source has ended", async () => {
    const { fetch, calls } = scriptedFetch([okResponse(), okResponse()]);
    const notifier = new DiscordNotifier({
      getConfig: () => config({ cooldownMs: 0 }),
      fetch,
      log: () => undefined,
    });
    await notifier.onStreamStarted("session", INFO);
    await notifier.onStreamStarted("obs", INFO);
    notifier.onStreamEnded("session");
    expect(notifier.isStreamLive).toBe(true);
    notifier.onStreamEnded("obs");
    expect(notifier.isStreamLive).toBe(false);
    expect((await notifier.onStreamStarted("session", INFO)).delivered).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("allows a new notification after an explicit stream end and cooldown expiry", async () => {
    let now = 1_000_000;
    const { fetch, calls } = scriptedFetch([okResponse(), okResponse()]);
    const notifier = new DiscordNotifier({
      getConfig: () => config({ cooldownMs: 60_000 }),
      fetch,
      now: () => now,
      log: () => undefined,
    });
    expect((await notifier.onStreamStarted("session", INFO)).delivered).toBe(true);
    expect(notifier.lastDiscordNotifyAt).toBe(1_000_000);

    notifier.resetStream();
    // Inside the cooldown window the new stream is skipped and does not send.
    now = 1_030_000;
    expect(await notifier.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 0,
      skipped: "cooldown",
    });
    expect(calls).toHaveLength(1);

    // After the window, a new stream is delivered again.
    notifier.resetStream();
    now = 1_060_000;
    expect((await notifier.onStreamStarted("session", INFO)).delivered).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it("skips when disabled or without a webhook and never calls fetch", async () => {
    const { fetch, calls } = scriptedFetch([okResponse()]);
    const disabled = new DiscordNotifier({
      getConfig: () => config({ enabled: false }),
      fetch,
      log: () => undefined,
    });
    expect(await disabled.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 0,
      skipped: "disabled",
    });
    const missing = new DiscordNotifier({
      getConfig: () => config({ webhookUrl: "   " }),
      fetch,
      log: () => undefined,
    });
    expect(await missing.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 0,
      skipped: "missing-webhook",
    });
    expect(calls).toHaveLength(0);
  });

  it("retries 429 responses using Retry-After seconds and then succeeds", async () => {
    const delays: Array<number> = [];
    const responses = [
      new Response("rate limited", { status: 429, headers: { "retry-after": "2" } }),
      okResponse(),
    ];
    const { fetch, calls } = scriptedFetch(responses);
    const notifier = new DiscordNotifier({
      getConfig: () => config(),
      fetch,
      sleep: async (ms) => {
        delays.push(ms);
      },
      log: () => undefined,
    });
    const result = await notifier.onStreamStarted("session", INFO);
    expect(result).toEqual({ delivered: true, attempts: 2, status: 204 });
    expect(delays).toEqual([2_000]);
    expect(calls).toHaveLength(2);
  });

  it("reads retry_after from the 429 JSON body and falls back to exponential backoff", async () => {
    const delays: Array<number> = [];
    const responses = [
      new Response(JSON.stringify({ retry_after: 0.75 }), { status: 429 }),
      new Response("still limited", { status: 429 }),
      okResponse(),
    ];
    const { fetch } = scriptedFetch(responses);
    const notifier = new DiscordNotifier({
      getConfig: () => config(),
      fetch,
      sleep: async (ms) => {
        delays.push(ms);
      },
      log: () => undefined,
      maxRetryDelayMs: 10_000,
    });
    const result = await notifier.onStreamStarted("session", INFO);
    expect(result).toEqual({ delivered: true, attempts: 3, status: 204 });
    // 0.75s from JSON, then 2 ** 1 * 1s (attempt index 1) for the headerless response.
    expect(delays).toEqual([750, 2_000]);
  });

  it("stops after maxAttempts on persistent 429 and logs without the webhook URL", async () => {
    const logs: Array<string> = [];
    const delays: Array<number> = [];
    const { fetch, calls } = scriptedFetch([
      new Response("limited", { status: 429, headers: { "retry-after": "120" } }),
    ]);
    const notifier = new DiscordNotifier({
      getConfig: () => config(),
      fetch,
      sleep: async (ms) => {
        delays.push(ms);
      },
      log: (message) => logs.push(message),
      maxAttempts: 3,
      maxRetryDelayMs: 30_000,
    });
    const result = await notifier.onStreamStarted("session", INFO);
    expect(result).toEqual({
      delivered: false,
      attempts: 3,
      status: 429,
      error: "Discord limitó la solicitud (429).",
    });
    expect(calls).toHaveLength(3);
    // Retry delays are capped at maxRetryDelayMs.
    expect(delays).toEqual([30_000, 30_000]);
    expect(notifier.lastDiscordNotifyAt).toBeUndefined();
    expect(logs).toHaveLength(1);
    expect(logs.join(" ")).not.toContain("super-secret-token");
    expect(JSON.stringify(result)).not.toContain("super-secret-token");
  });

  it("handles HTTP errors and network failures non-fatally without leaking the URL", async () => {
    const logs: Array<string> = [];
    const http = new DiscordNotifier({
      getConfig: () => config(),
      fetch: scriptedFetch([new Response("nope", { status: 401 })]).fetch,
      log: (message) => logs.push(message),
    });
    expect(await http.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 1,
      status: 401,
      error: "Discord respondió con estado 401.",
    });
    expect(http.lastDiscordNotifyAt).toBeUndefined();

    http.resetStream();
    const network = new DiscordNotifier({
      getConfig: () => config(),
      fetch: async () => {
        throw new Error(`connection refused ${WEBHOOK_URL}`);
      },
      log: (message) => logs.push(message),
    });
    expect(await network.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 1,
      error: "No se pudo contactar con Discord.",
    });
    expect(logs.join(" ")).not.toContain("super-secret-token");
    expect(logs).toHaveLength(2);
  });

  it("sends a test notification without changing the live lock or cooldown timestamp", async () => {
    const { fetch, calls } = scriptedFetch([okResponse(), okResponse()]);
    const notifier = new DiscordNotifier({
      getConfig: () => config({ enabled: false }),
      fetch,
      now: () => 42,
      log: () => undefined,
    });
    expect(await notifier.onStreamStarted("session", INFO)).toEqual({
      delivered: false,
      attempts: 0,
      skipped: "disabled",
    });
    expect(calls).toHaveLength(0);
    notifier.resetStream();

    const tested = await notifier.testNotification(INFO);
    expect(tested).toEqual({ delivered: true, attempts: 1, status: 204 });
    expect(calls).toHaveLength(1);
    expect(notifier.isStreamLive).toBe(false);
    expect(notifier.lastDiscordNotifyAt).toBeUndefined();
  });

  it("returns missing-webhook for a test when no URL is configured", async () => {
    const { fetch, calls } = scriptedFetch([okResponse()]);
    const notifier = new DiscordNotifier({
      getConfig: () => config({ webhookUrl: "" }),
      fetch,
      log: () => undefined,
    });
    expect(await notifier.testNotification(INFO)).toEqual({
      delivered: false,
      attempts: 0,
      skipped: "missing-webhook",
    });
    expect(calls).toHaveLength(0);
  });
});
