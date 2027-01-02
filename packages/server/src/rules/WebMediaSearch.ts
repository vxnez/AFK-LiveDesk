/**
 * Web media search for the library: Openverse for images, Wikimedia Commons for videos. Both expose
 * JSON APIs and need no key, which keeps this on the project rule of plain public HTTPS calls.
 * Results are cached per kind+page+query for 10 minutes. Imports download the direct file URL the
 * provider reported; redirects are refused, private hosts are rejected and files are capped at
 * MAX_MEDIA_BYTES, same as the sound pipeline in SoundSearch.ts.
 */
import {
  MAX_MEDIA_BYTES,
  MEDIA_TYPES,
  type MediaSearchKind,
  type MediaSearchResponse,
  type MediaSearchResult,
} from "@afklivedesk/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { cleanQuery } from "./SoundSearch.ts";

const OPENVERSE_URL = "https://api.openverse.org/v1/images/";
const COMMONS_URL = "https://commons.wikimedia.org/w/api.php";
const SEARCH_TIMEOUT = "10 seconds";
const DOWNLOAD_TIMEOUT = "20 seconds";
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 200;
const PAGE_SIZE = 20;
const IMAGE_MAX_PAGE = 50;
const VIDEO_MAX_PAGE = 25;

/** Wikimedia Commons rejects browser spoofing with HTTP 429; a descriptive agent is accepted. */
const USER_AGENT = "AFKLiveDesk/1.2 (https://github.com/vxnez/AFK-LiveDesk; media library)";
const HEADERS = { "User-Agent": USER_AGENT, "Accept-Language": "es-MX,es;q=0.9,en;q=0.8" };

type Fetch = typeof globalThis.fetch;

/** A provider request failed, or the input was refused. `message` is safe to show the user. */
export class WebMediaSearchError extends Schema.TaggedError<WebMediaSearchError>()("WebMediaSearchError", {
  message: Schema.String,
}) {}

export class WebMediaSearch extends Context.Service<
  WebMediaSearch,
  {
    /** One page of provider results for a kind. `query` is trimmed; 1–100 chars. Cached 10 minutes. */
    readonly search: (
      kind: MediaSearchKind,
      query: string,
      page: number,
    ) => Effect.Effect<MediaSearchResponse, WebMediaSearchError>;
    /** Downloads an allowed web image/video. Fails for private hosts, wrong media types or huge files. */
    readonly download: (
      url: string,
      kind: MediaSearchKind,
    ) => Effect.Effect<{ readonly bytes: Uint8Array; readonly contentType: string }, WebMediaSearchError>;
  }
>()("@afklivedesk/server/WebMediaSearch") {}

const failure = (message: string) => new WebMediaSearchError({ message });

const nonEmptyString = (value: unknown): string | undefined =>
  typeof value === "string" && value.length > 0 ? value : undefined;

/**
 * One Openverse image row. Entries without a direct https file URL are dropped: they could never be
 * imported. `thumb` falls back to the full image when the API omits the thumbnail.
 */
export const parseOpenverse = (data: unknown): ReadonlyArray<MediaSearchResult> => {
  if (!data || typeof data !== "object") return [];
  const rows = (data as { readonly results?: unknown }).results;
  if (!Array.isArray(rows)) return [];
  const results: Array<MediaSearchResult> = [];
  for (const row of rows) {
    const item = row as Record<string, unknown>;
    const url = nonEmptyString(item.url);
    if (!url || !url.startsWith("https://")) continue;
    results.push({
      title: nonEmptyString(item.title) ?? "Imagen",
      url,
      thumb: nonEmptyString(item.thumbnail) ?? url,
      pageUrl: nonEmptyString(item.foreign_landing_url) ?? url,
    });
  }
  return results;
};

/**
 * One Wikimedia Commons result page. Files come back keyed by pageid and unordered, so rows are
 * sorted by the `index` the API assigns to preserve relevance. `File:` prefixes are stripped and
 * entries without an original url are dropped.
 */
export const parseCommons = (data: unknown): ReadonlyArray<MediaSearchResult> => {
  if (!data || typeof data !== "object") return [];
  const pages = (data as { query?: { pages?: Record<string, unknown> } }).query?.pages;
  if (!pages || typeof pages !== "object") return [];
  const rows = Object.values(pages) as Array<Record<string, unknown>>;
  const infos = rows
    .filter((row) => row.missing === undefined)
    .sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0));
  const results: Array<MediaSearchResult> = [];
  for (const row of infos) {
    const info = (row.imageinfo as Array<Record<string, unknown>> | undefined)?.[0];
    if (!info) continue;
    const url = nonEmptyString(info.url);
    if (!url || !url.startsWith("https://")) continue;
    const mime = nonEmptyString(info.mime)?.toLowerCase();
    const playable =
      mime === "video/webm" || mime === "video/mp4" || (!mime && /\.(webm|mp4)(\?|$)/i.test(url));
    if (!playable) continue;
    const rawTitle = nonEmptyString(row.title) ?? "";
    results.push({
      title: rawTitle.replace(/^File:\s*/i, "") || "Video",
      url,
      thumb: nonEmptyString(info.thumburl) ?? url,
      pageUrl: nonEmptyString(info.descriptionurl) ?? url,
    });
  }
  return results;
};

/**
 * True for public https media URLs. Credentials, explicit ports and localhost/`.local` names are
 * refused, as are IPv6 loopback/ULA literals and the reserved private IPv4 ranges. DNS rebinding is
 * out of scope: this is a local single-user server and the existing webcast fetches make the same
 * trust trade.
 */
export const isSafeMediaUrl = (raw: string): boolean => {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "")
    return false;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host === "" || host.endsWith(".localhost") || host.endsWith(".local"))
    return false;
  if (host.startsWith("[") || host.includes(":")) {
    const literal = host.replace(/^\[|\]$/g, "");
    return !(literal === "::1" || literal === "" || /^(f[cd]|fe[89ab])/i.test(literal));
  }
  return !/^(10\.|127\.|192\.168\.|169\.254\.|0\.)/.test(host) && !/^172\.(1[6-9]|2\d|3[01])\./.test(host);
};

const clampPage = (page: number, max: number): number =>
  Number.isFinite(page) ? Math.min(max, Math.max(1, Math.floor(page))) : 1;

const contentTypeOf = (header: string): string => header.split(";")[0]?.trim().toLowerCase() ?? "";

interface CacheEntry {
  readonly at: number;
  readonly response: MediaSearchResponse;
}

const make = (fetchFn: Fetch) => {
  const cache = new Map<string, CacheEntry>();

  const fetchJson = async (url: string, label: string, signal: AbortSignal): Promise<unknown> => {
    const res = await fetchFn(url, { headers: { ...HEADERS, Accept: "application/json" }, signal });
    if (!res.ok) throw failure(`${label} returned HTTP ${res.status}`);
    return await res.json();
  };

  const search = (kind: MediaSearchKind, raw: string, page: number) =>
    Effect.gen(function* () {
      const query = cleanQuery(raw);
      if (query === undefined) return yield* Effect.fail(failure("Type 1 to 100 characters"));
      const maxPage = kind === "image" ? IMAGE_MAX_PAGE : VIDEO_MAX_PAGE;
      const pageNumber = clampPage(page, maxPage);
      const key = `${kind}:${pageNumber}:${query.toLowerCase()}`;

      const now = yield* Clock.currentTimeMillis;
      for (const [cacheKey, entry] of cache) {
        if (now - entry.at >= CACHE_TTL_MS) cache.delete(cacheKey);
      }
      const hit = cache.get(key);
      if (hit && now - hit.at < CACHE_TTL_MS) return hit.response;
      cache.delete(key);

      const [label, url] =
        kind === "image"
          ? [
              "Openverse",
              `${OPENVERSE_URL}?${new URLSearchParams({ q: query, page: String(pageNumber), page_size: String(PAGE_SIZE) })}`,
            ]
          : ([
              "Wikimedia Commons",
              `${COMMONS_URL}?${new URLSearchParams({
                action: "query",
                format: "json",
                generator: "search",
                gsrnamespace: "6",
                gsrsearch: `filetype:video ${query}`,
                gsrlimit: String(PAGE_SIZE),
                gsroffset: String((pageNumber - 1) * PAGE_SIZE),
                prop: "imageinfo",
                iiprop: "url|mime",
                iiurlwidth: "320",
              })}`,
            ] as const);

      const data = yield* Effect.tryPromise({
        try: (signal) => fetchJson(url, label, signal),
        catch: (cause) => (cause instanceof WebMediaSearchError ? cause : failure(`Couldn't reach ${label}`)),
      }).pipe(
        Effect.timeoutOrElse({
          duration: SEARCH_TIMEOUT,
          orElse: () => Effect.fail(failure(`Couldn't reach ${label}`)),
        }),
      );

      if (
        kind === "video" &&
        data !== null &&
        typeof data === "object" &&
        "error" in data &&
        data.error !== null &&
        typeof data.error === "object"
      ) {
        const info =
          "info" in data.error && typeof data.error.info === "string"
            ? data.error.info
            : "Wikimedia Commons search failed";
        return yield* Effect.fail(failure(info));
      }
      const results = kind === "image" ? parseOpenverse(data) : parseCommons(data);
      const response: MediaSearchResponse = {
        results,
        page: pageNumber,
        hasMore: results.length >= PAGE_SIZE && pageNumber < maxPage,
      };
      if (cache.size >= CACHE_MAX_ENTRIES) {
        const oldest = cache.keys().next().value;
        if (oldest !== undefined) cache.delete(oldest);
      }
      cache.set(key, { at: yield* Clock.currentTimeMillis, response });
      return response;
    });

  /** Fetches the file with a running byte count. Throws WebMediaSearchError for every refusal. */
  const readMedia = async (
    url: string,
    kind: MediaSearchKind,
    signal: AbortSignal,
  ): Promise<{ readonly bytes: Uint8Array; readonly contentType: string }> => {
    // A redirect would send the server to a host it wasn't asked to visit, so it's an error.
    const res = await fetchFn(url, { headers: HEADERS, redirect: "error", signal });
    if (!res.ok) throw failure(`The media host returned HTTP ${res.status}`);
    const contentType = contentTypeOf(res.headers.get("content-type") ?? "");
    if (!contentType.startsWith(`${kind}/`)) {
      throw failure(`That link isn't a ${kind} file`);
    }
    if (!(contentType in MEDIA_TYPES)) {
      throw failure(
        "That file format isn't supported by the library (png, jpg, gif, webp, mp4, webm, or audio)",
      );
    }
    const declared = res.headers.get("content-length");
    if (declared !== null && Number(declared) > MAX_MEDIA_BYTES) throw failure("File is over 25 MB");

    const reader = res.body?.getReader();
    if (!reader) throw failure("That media file is empty");
    const chunks: Array<Uint8Array> = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_MEDIA_BYTES) {
        await reader.cancel();
        throw failure("File is over 25 MB");
      }
      chunks.push(value);
    }
    if (total === 0) throw failure("That media file is empty");

    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return { bytes, contentType };
  };

  const download = (url: string, kind: MediaSearchKind) =>
    Effect.gen(function* () {
      if (!isSafeMediaUrl(url)) {
        return yield* Effect.fail(failure("Only public https media links can be imported"));
      }
      return yield* Effect.tryPromise({
        try: (signal) => readMedia(url, kind, signal),
        catch: (cause) =>
          cause instanceof WebMediaSearchError ? cause : failure("Couldn't download that media file"),
      }).pipe(
        Effect.timeoutOrElse({
          duration: DOWNLOAD_TIMEOUT,
          orElse: () => Effect.fail(failure("The media host took too long to answer")),
        }),
      );
    });

  return WebMediaSearch.of({ search, download });
};

/** Uses the runtime's global `fetch` unless a `fetch` is given (tests). */
export const layer = (options: { readonly fetch?: Fetch } = {}): Layer.Layer<WebMediaSearch> =>
  Layer.effect(
    WebMediaSearch,
    Effect.sync(() => make(options.fetch ?? globalThis.fetch)),
  );
