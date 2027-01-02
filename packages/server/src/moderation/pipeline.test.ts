import { chatFrame, fakeTikTokWebLayer, fakeWebSocketLayer } from "@afklivedesk/core/testing";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as Layer from "effect/Layer";
import { createServer } from "node:http";
import * as Server from "../server.ts";

const listen = (url: string, ready: string, until: string, first?: unknown) =>
  new Promise<{ done: Promise<string> }>((resolve, reject) => {
    const ws = new WebSocket(url);
    let all = "";
    let finish: (value: string) => void = () => {};
    const done = new Promise<string>((ok, fail) => {
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error(all));
        fail(new Error(`${url}: ${all}`));
      }, 3000);
      finish = (value) => {
        clearTimeout(timer);
        ws.close();
        ok(value);
      };
    });
    done.catch(() => undefined);
    ws.onmessage = (event) => {
      all += String(event.data);
      if (all.includes(ready)) resolve({ done });
      if (all.includes(until)) finish(all);
    };
    ws.onopen = () => {
      if (first) ws.send(JSON.stringify(first));
    };
  });

describe("moderation pipeline", () => {
  it.live("keeps blocked content out of every output", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const http = createServer();
        const fake = fakeWebSocketLayer();
        const ctx = yield* Layer.build(
          Server.layer({ tiktok: Layer.mergeAll(fakeTikTokWebLayer({ live: true }), fake.layer) }).pipe(
            Layer.provideMerge(NodeHttpServer.layer(() => http, { port: 0, host: "127.0.0.1" })),
          ),
        );
        yield* Effect.addFinalizer(() => Effect.sync(() => http.closeAllConnections()));
        const { address } = Context.get(ctx, HttpServer.HttpServer);
        const host = `127.0.0.1:${"port" in address ? address.port : 0}`;
        const call = (path: string, body?: unknown, method = "POST") =>
          fetch(
            `http://${host}${path}`,
            body === undefined
              ? {}
              : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
          );
        const read = async (path: string, body?: unknown, method?: string) =>
          (await (await call(path, body, method)).json()) as Record<string, any>;

        yield* Effect.promise(async () => {
          const rule = {
            id: "r",
            name: "Leer",
            enabled: true,
            platforms: [],
            trigger: { types: ["chat"] },
            steps: [{ kind: "speak", text: "{nickname} dice {comment}" }],
          };
          expect((await call("/api/multichat/rules", { revision: 0, rules: [rule] }, "PUT")).status).toBe(
            200,
          );
          await call("/api/multichat/tiktok", { username: "fake" });
          const multi = await listen(`ws://${host}/ws/multichat?subscribe=1`, "hello", "marcador final");
          const classic = await listen(`ws://${host}/ws`, "status", "marcador final", {
            action: "subscribe",
            username: "fake",
          });
          for (let i = 0; fake.sockets.length === 0; i++) {
            if (i > 300) throw new Error("no tiktok socket");
            await new Promise((r) => setTimeout(r, 10));
          }
          fake.sockets[0]!.receive(chatFrame("1", "te voy a matar", "9101", Date.now()));
          fake.sockets[0]!.receive(chatFrame("2", "marcador final", "9102", Date.now()));
          for (const out of await Promise.all([multi.done, classic.done])) expect(out).not.toContain("matar");

          const user = { userId: "7", uniqueId: "pendejo123", nickname: "𝓹𝓮𝓷𝓭𝓮𝓳𝓸", profilePictureUrl: "" };
          const sim = await read("/api/sessions/fake/simulate", { type: "follow", user });
          expect(sim.event.user.nickname).toBe("Usuario moderado");
          const held = await read("/api/sessions/fake/simulate", {
            type: "chat",
            user,
            comment: "eres horrible",
            emotes: [],
          });
          expect(held.moderated).toBe(true);

          const named = await read("/api/multichat/simulate", {
            platform: "twitch",
            type: "chat",
            displayName: "꧁ 𝓐 𝓛 𝓐 𝓝 ꧂",
            message: "hola amigos",
          });
          expect(named.event.user.displayName).toBe("ALAN");
          expect(named.actions[0].steps[0].text).toBe("alan dice hola amigos");
          const blocked = await read("/api/multichat/simulate", {
            platform: "kick",
            type: "chat",
            message: "eres horrible",
          });
          expect(blocked.matched).toBe(0);
          expect(JSON.stringify(blocked)).not.toContain("horrible");

          const history = JSON.stringify(await read("/api/multichat/history"));
          for (const bad of ["matar", "horrible", "pendejo"]) expect(history).not.toContain(bad);
          expect((await read("/api/multichat/status")).moderation.total).toBeGreaterThan(0);
          expect(
            (await call(`/api/tts/speak?voice=x&text=${encodeURIComponent("eres un idiota")}`)).status,
          ).toBe(422);

          const state = await read("/api/moderation");
          const entry = { id: "c1", category: "custom", pattern: "marcador", severity: 3 };
          expect(
            (await call("/api/moderation", { ...state.settings, customEntries: [entry] }, "PUT")).status,
          ).toBe(200);
          expect(JSON.stringify(await read("/api/multichat/history"))).not.toContain("marcador");
          expect((await read("/api/moderation/check", { text: "marcador" })).allowed).toBe(false);
          expect((await read("/api/moderation/export")).entries).toHaveLength(1);
        });
      }),
    ),
  );
});
