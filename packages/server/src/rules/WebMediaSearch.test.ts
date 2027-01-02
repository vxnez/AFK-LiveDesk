/**
 * WebMediaSearch: parsing Openverse and Wikimedia Commons payloads, the SSRF-ish URL guard, and
 * the search/download calls against a fake fetch (nothing touches the network).
 */
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { isSafeMediaUrl, layer, parseCommons, parseOpenverse, WebMediaSearch } from "./WebMediaSearch.ts";

const OPENVERSE_FIXTURE = {
  result_count: 4,
  results: [
    {
      title: "Sunlit cat",
      url: "https://cdn.example.org/cat.png",
      thumbnail: "https://cdn.example.org/cat.thumb.jpg",
      foreign_landing_url: "https://flickr.com/photos/1",
    },
    { title: "No url", foreign_landing_url: "https://example.org/x" },
    { title: "Plain http", url: "http://cdn.example.org/dog.png" },
    { url: "https://cdn.example.org/untitled.jpg" },
  ],
};

describe("parseOpenverse", () => {
  it("keeps only rows with a direct https url and fills the preview fields", () => {
    expect(parseOpenverse(OPENVERSE_FIXTURE)).toEqual([
      {
        title: "Sunlit cat",
        url: "https://cdn.example.org/cat.png",
        thumb: "https://cdn.example.org/cat.thumb.jpg",
        pageUrl: "https://flickr.com/photos/1",
      },
      {
        title: "Imagen",
        url: "https://cdn.example.org/untitled.jpg",
        thumb: "https://cdn.example.org/untitled.jpg",
        pageUrl: "https://cdn.example.org/untitled.jpg",
      },
    ]);
  });

  it("returns nothing for malformed payloads", () => {
    expect(parseOpenverse(null)).toEqual([]);
    expect(parseOpenverse({})).toEqual([]);
    expect(parseOpenverse({ results: "nope" })).toEqual([]);
  });
});

const COMMONS_FIXTURE = {
  query: {
    pages: {
      "77": {
        index: 2,
        title: "Cat nap.ogv",
        imageinfo: [
          {
            url: "https://upload.wikimedia.org/a/Cat_nap.ogv",
            thumburl: "https://upload.wikimedia.org/thumb/a.jpg",
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Cat_nap.ogv",
            mime: "video/ogg",
          },
        ],
      },
      "12": {
        index: 1,
        title: "File:Busy city.webm",
        imageinfo: [{ url: "https://upload.wikimedia.org/b/city.webm" }],
      },
      "90": { index: 3, title: "File:Missing image.png" },
      "91": { index: 4, title: "File:Deleted.png", missing: "" },
    },
  },
};

describe("parseCommons", () => {
  it("sorts by the API index, strips the File: prefix and falls back for thumb/pageUrl", () => {
    expect(parseCommons(COMMONS_FIXTURE)).toEqual([
      {
        title: "Busy city.webm",
        url: "https://upload.wikimedia.org/b/city.webm",
        thumb: "https://upload.wikimedia.org/b/city.webm",
        pageUrl: "https://upload.wikimedia.org/b/city.webm",
      },
    ]);
  });

  it("drops Commons clips the library cannot play or import", () => {
    expect(parseCommons(COMMONS_FIXTURE).map((row) => row.title)).toEqual(["Busy city.webm"]);
  });

  it("returns nothing for malformed payloads", () => {
    expect(parseCommons({})).toEqual([]);
    expect(parseCommons({ query: {} })).toEqual([]);
  });
});

describe("isSafeMediaUrl", () => {
  it("accepts public https files, including query strings", () => {
    for (const url of [
      "https://cdn.example.org/a.png",
      "https://example.com/a.jpg?width=640&token=x",
      "https://8.8.8.8/a.png",
    ]) {
      expect(isSafeMediaUrl(url), url).toBe(true);
    }
  });

  it("refuses non-https, credentials, ports, local names and private literals", () => {
    for (const url of [
      "http://cdn.example.org/a.png",
      "https://user:pass@cdn.example.org/a.png",
      "https://cdn.example.org:8443/a.png",
      "https://localhost/a.png",
      "https://api.localhost/a.png",
      "https://printer.local/a.png",
      "https://127.0.0.1/a.png",
      "https://10.1.2.3/a.png",
      "https://192.168.1.10/a.png",
      "https://172.16.5.4/a.png",
      "https://169.254.1.1/a.png",
      "https://0.0.0.0/a.png",
      "https://[::1]/a.png",
      "https://[fd12::34]/a.png",
      "https://[fe80::1]/a.png",
      "not a url",
    ]) {
      expect(isSafeMediaUrl(url), url).toBe(false);
    }
  });
});

const jsonResponse = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });

/** Cast helper: the tests only ever pass the URL string through, never a Request object. */
const fakeFetch = (handler: (url: string, init?: RequestInit) => Promise<Response>) =>
  handler as unknown as typeof globalThis.fetch;

const rows = (n: number) =>
  Array.from({ length: n }, (_, i) => ({
    title: `cat ${i}`,
    url: `https://cdn.example.org/${i}.png`,
    thumbnail: `https://cdn.example.org/${i}.thumb.png`,
    foreign_landing_url: `https://source.example.org/${i}`,
  }));

describe("layer with a fake fetch", () => {
  it.effect("queries Openverse for images, normalizes the query and caches repeats", () =>
    Effect.gen(function* () {
      const urls: Array<string> = [];
      const program = Effect.gen(function* () {
        const web = yield* WebMediaSearch;
        const first = yield* web.search("image", " cat ", 1);
        const second = yield* web.search("image", "CAT", 1);
        return { first, second };
      });
      const { first, second } = yield* Effect.provide(
        program,
        layer({
          fetch: fakeFetch((url) => {
            urls.push(String(url));
            return Promise.resolve(jsonResponse({ results: rows(3) }));
          }),
        }),
      );
      expect(first.results).toHaveLength(3);
      expect(first.results[0]?.thumb).toBe("https://cdn.example.org/0.thumb.png");
      expect(first.hasMore).toBe(false);
      expect(second).toEqual(first);
      expect(urls).toHaveLength(1);
      expect(urls[0]).toContain("api.openverse.org");
      expect(urls[0]).toContain("q=cat");
    }),
  );

  it.effect("routes video searches to Wikimedia Commons", () =>
    Effect.gen(function* () {
      const urls: Array<string> = [];
      const result = yield* Effect.gen(function* () {
        const web = yield* WebMediaSearch;
        return yield* web.search("video", "city", 2);
      }).pipe(
        Effect.provide(
          layer({
            fetch: fakeFetch((url) => {
              urls.push(String(url));
              return Promise.resolve(jsonResponse({ query: { pages: {} } }));
            }),
          }),
        ),
      );
      expect(result.results).toEqual([]);
      expect(urls).toHaveLength(1);
      expect(urls[0]).toContain("commons.wikimedia.org");
      expect(urls[0]).toContain("filetype%3Avideo+city");
      expect(urls[0]).toContain("gsroffset=20");
    }),
  );

  it.effect("surfaces a Commons search error instead of an empty cached page", () =>
    Effect.gen(function* () {
      const result = yield* Effect.gen(function* () {
        const web = yield* WebMediaSearch;
        return yield* web.search("video", "gato", 1);
      }).pipe(
        Effect.provide(
          layer({
            fetch: fakeFetch(() =>
              Promise.resolve(
                jsonResponse({
                  error: { code: "cirrussearch-too-busy-error", info: "Search is currently too busy." },
                }),
              ),
            ),
          }),
        ),
        Effect.result,
      );
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure.message).toBe("Search is currently too busy.");
    }),
  );

  it.effect("refuses a private download target without fetching", () =>
    Effect.gen(function* () {
      let fetched = false;
      const result = yield* Effect.gen(function* () {
        const web = yield* WebMediaSearch;
        return yield* web.download("https://127.0.0.1/a.png", "image");
      }).pipe(
        Effect.provide(
          layer({
            fetch: fakeFetch(() => {
              fetched = true;
              return Promise.resolve(new Response("nope"));
            }),
          }),
        ),
        Effect.result,
      );
      expect(result._tag).toBe("Failure");
      expect(fetched).toBe(false);
    }),
  );

  it.effect("rejects wrong media type and unsupported formats, accepts png", () =>
    Effect.gen(function* () {
      const downloadWith = (contentType: string) =>
        Effect.gen(function* () {
          const web = yield* WebMediaSearch;
          return yield* web.download("https://cdn.example.org/a", "image");
        }).pipe(
          Effect.provide(
            layer({
              fetch: fakeFetch(() =>
                Promise.resolve(
                  new Response(new Uint8Array([1, 2, 3]), { headers: { "content-type": contentType } }),
                ),
              ),
            }),
          ),
          Effect.result,
        );
      expect((yield* downloadWith("video/mp4"))._tag).toBe("Failure");
      expect((yield* downloadWith("image/tiff"))._tag).toBe("Failure");
      expect((yield* downloadWith("image/png"))._tag).toBe("Success");
    }),
  );

  it.effect("caps the download at 25 MB", () =>
    Effect.gen(function* () {
      const chunk = new Uint8Array(1024 * 1024);
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (let i = 0; i < 26; i++) controller.enqueue(chunk);
          controller.close();
        },
      });
      const result = yield* Effect.gen(function* () {
        const web = yield* WebMediaSearch;
        return yield* web.download("https://cdn.example.org/huge.png", "image");
      }).pipe(
        Effect.provide(
          layer({
            fetch: fakeFetch(() =>
              Promise.resolve(new Response(body, { headers: { "content-type": "image/png" } })),
            ),
          }),
        ),
        Effect.result,
      );
      expect(result._tag).toBe("Failure");
    }),
  );
});
