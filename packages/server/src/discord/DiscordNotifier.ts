/**
 * Discord webhook notifier for stream-start announcements.
 *
 * The notifier is deliberately independent from Effect and the HTTP layer so it can be
 * unit tested with an injected fetch, clock and sleep. It locks `isStreamLive` before
 * awaiting the network so concurrent lifecycle signals (TikTok status + OBS event) can
 * never send two notifications for the same stream. Failures are logged without the
 * webhook URL and never throw into the stream lifecycle.
 */

export interface DiscordStreamInfo {
  readonly streamer: string;
  readonly title: string;
  readonly url: string;
}

export interface DiscordNotifierConfig {
  readonly enabled: boolean;
  readonly webhookUrl: string;
  readonly messageTemplate: string;
  readonly cooldownMs: number;
}

/** Minimal fetch contract so hosts/tests can pass a plain function. */
export type DiscordFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface DiscordNotifierOptions {
  readonly getConfig: () => DiscordNotifierConfig;
  readonly now?: () => number;
  readonly sleep?: (ms: number) => Promise<void>;
  /** Test seam. Defaults to the global fetch. */
  readonly fetch?: DiscordFetch;
  /** Test seam. Defaults to console.warn with a message that never contains the URL. */
  readonly log?: (message: string) => void;
  readonly maxAttempts?: number;
  readonly maxRetryDelayMs?: number;
}

export type DiscordSkipReason = "already-live" | "disabled" | "missing-webhook" | "cooldown";

export interface DiscordNotifyResult {
  readonly delivered: boolean;
  readonly attempts: number;
  readonly skipped?: DiscordSkipReason;
  readonly status?: number;
  readonly error?: string;
}

const DEFAULT_MAX_ATTEMPTS = 4;
const DEFAULT_MAX_RETRY_DELAY_MS = 60_000;
const DISCORD_CONTENT_LIMIT = 2_000;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** Replaces the supported placeholders and keeps the Discord content limit. */
export function renderDiscordMessage(template: string, info: DiscordStreamInfo): string {
  const streamer = info.streamer.trim() || "Canal";
  const title = info.title.trim() || "Transmisión en vivo";
  const url = info.url.trim();
  const rendered = template
    .replaceAll("{streamer}", streamer)
    .replaceAll("{title}", title)
    .replaceAll("{url}", url)
    .trim();
  return (rendered || `${streamer} está en vivo: ${title}${url ? `\n${url}` : ""}`).slice(
    0,
    DISCORD_CONTENT_LIMIT,
  );
}

const retryDelayMs = async (
  response: Response,
  attempt: number,
  maxRetryDelayMs: number,
): Promise<number> => {
  let delay: number | undefined;
  const header = response.headers?.get?.("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) delay = seconds * 1_000;
  }
  if (delay === undefined && typeof response.json === "function") {
    try {
      const body = (await response.json()) as { readonly retry_after?: unknown } | null;
      const seconds = Number(body?.retry_after);
      if (Number.isFinite(seconds) && seconds > 0) delay = seconds * 1_000;
    } catch {
      // Discord may return an empty or non-JSON body on 429.
    }
  }
  if (delay === undefined) delay = 1_000 * 2 ** attempt;
  return Math.min(maxRetryDelayMs, Math.max(250, Math.round(delay)));
};

export class DiscordNotifier {
  readonly #options: DiscordNotifierOptions;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  readonly #fetch: DiscordFetch;
  readonly #log: (message: string) => void;
  readonly #maxAttempts: number;
  readonly #maxRetryDelayMs: number;
  #isStreamLive = false;
  #lastDiscordNotifyAt: number | undefined;
  readonly #liveSources = new Set<string>();

  constructor(options: DiscordNotifierOptions) {
    this.#options = options;
    this.#now = options.now ?? Date.now;
    this.#sleep = options.sleep ?? defaultSleep;
    this.#fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
    this.#log = options.log ?? ((message) => console.warn(message));
    this.#maxAttempts = Math.max(1, options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
    this.#maxRetryDelayMs = Math.max(250, options.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS);
  }

  get isStreamLive(): boolean {
    return this.#isStreamLive;
  }

  get lastDiscordNotifyAt(): number | undefined {
    return this.#lastDiscordNotifyAt;
  }

  get cooldownMs(): number {
    return this.#options.getConfig().cooldownMs;
  }

  /**
   * Registers a confirmed stream start for `source` (for example `session` or `obs`).
   * Only the first source that flips `isStreamLive` to true can send a notification.
   */
  async onStreamStarted(
    source: string,
    info: DiscordStreamInfo,
  ): Promise<DiscordNotifyResult> {
    const alreadyLive = this.#isStreamLive;
    this.#liveSources.add(source);
    this.#isStreamLive = true;
    if (alreadyLive) return { delivered: false, attempts: 0, skipped: "already-live" };
    return this.#sendStreamStart(info);
  }

  /** Convenience wrapper for callers that do not track a source. */
  notifyStreamStart(info: DiscordStreamInfo, source = "session"): Promise<DiscordNotifyResult> {
    return this.onStreamStarted(source, info);
  }

  /**
   * Clears the live lock. With a `source`, the stream stays live while another source
   * is still active (for example OBS while TikTok reconnects). With no source, every
   * source is cleared (explicit end).
   */
  onStreamEnded(source?: string): void {
    if (source === undefined) {
      this.#liveSources.clear();
      this.#isStreamLive = false;
      return;
    }
    this.#liveSources.delete(source);
    if (this.#liveSources.size === 0) this.#isStreamLive = false;
  }

  /** Explicit reset alias. */
  resetStream(source?: string): void {
    this.onStreamEnded(source);
  }

  /** Sends a test notification without touching the live lock or cooldown timestamp. */
  async testNotification(info: DiscordStreamInfo): Promise<DiscordNotifyResult> {
    const config = this.#options.getConfig();
    const webhookUrl = config.webhookUrl.trim();
    if (!webhookUrl) {
      return { delivered: false, attempts: 0, skipped: "missing-webhook" };
    }
    return this.#deliver(webhookUrl, config.messageTemplate, info, false);
  }

  dispose(): void {
    // The notifier owns no timers; retained for lifecycle symmetry.
    this.onStreamEnded();
  }

  async #sendStreamStart(info: DiscordStreamInfo): Promise<DiscordNotifyResult> {
    const config = this.#options.getConfig();
    const webhookUrl = config.webhookUrl.trim();
    if (!config.enabled) return { delivered: false, attempts: 0, skipped: "disabled" };
    if (!webhookUrl) return { delivered: false, attempts: 0, skipped: "missing-webhook" };
    const now = this.#now();
    if (
      this.#lastDiscordNotifyAt !== undefined &&
      config.cooldownMs > 0 &&
      now - this.#lastDiscordNotifyAt < config.cooldownMs
    ) {
      return { delivered: false, attempts: 0, skipped: "cooldown" };
    }
    return this.#deliver(webhookUrl, config.messageTemplate, info, true);
  }

  async #deliver(
    webhookUrl: string,
    template: string,
    info: DiscordStreamInfo,
    recordNotification: boolean,
  ): Promise<DiscordNotifyResult> {
    const content = renderDiscordMessage(template, info);
    const body = JSON.stringify({ content, allowed_mentions: { parse: [] } });
    for (let attempt = 1; attempt <= this.#maxAttempts; attempt++) {
      let response: Response;
      try {
        response = await this.#fetch(webhookUrl, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        });
      } catch {
        this.#log("AfkLiveDesk Discord: no se pudo enviar la notificación (error de red).");
        return { delivered: false, attempts: attempt, error: "No se pudo contactar con Discord." };
      }
      if (response.ok) {
        if (recordNotification) this.#lastDiscordNotifyAt = this.#now();
        return { delivered: true, attempts: attempt, status: response.status };
      }
      if (response.status === 429 && attempt < this.#maxAttempts) {
        const delay = await retryDelayMs(response, attempt - 1, this.#maxRetryDelayMs);
        await this.#sleep(delay);
        continue;
      }
      if (response.status === 429) {
        this.#log("AfkLiveDesk Discord: Discord limitó la solicitud (429) tras varios intentos.");
      } else {
        this.#log(`AfkLiveDesk Discord: el webhook respondió con estado ${response.status}.`);
      }
      return {
        delivered: false,
        attempts: attempt,
        status: response.status,
        error:
          response.status === 429
            ? "Discord limitó la solicitud (429)."
            : `Discord respondió con estado ${response.status}.`,
      };
    }
    return { delivered: false, attempts: this.#maxAttempts };
  }
}

export const createDiscordNotifier = (options: DiscordNotifierOptions): DiscordNotifier =>
  new DiscordNotifier(options);
