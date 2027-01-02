import {
  DEFAULT_MODERATION_SETTINGS,
  type ModerationSettings,
  type UnifiedEvent,
} from "@afklivedesk/contracts";
import { describe, expect, it } from "@effect/vitest";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ModerationEngine } from "./engine.ts";
import { Moderator } from "./Moderator.ts";

const engine = new ModerationEngine(DEFAULT_MODERATION_SETTINGS);
const make = (patch: Partial<ModerationSettings> = {}) => {
  const m = new Moderator();
  m.save({ ...DEFAULT_MODERATION_SETTINGS, ...patch });
  return m;
};
let seq = 0;
const chat = (text: string, name = "ana", id = "1"): UnifiedEvent => ({
  type: "chat",
  id: `e${++seq}`,
  platform: "twitch",
  timestamp: 1,
  source: { text },
  metadata: {},
  user: { platform: "twitch", id, username: name, displayName: name, badges: [] },
  message: { text, fragments: [{ type: "text", text }] },
});
const say = (m: Moderator, nickname: string, comment: string) =>
  m.speak(
    { template: "{nickname} dice {comment}", values: { nickname, comment } },
    (v) => `${v.nickname} dice ${v.comment}`,
  );

describe("detection", () => {
  for (const text of [
    "mierda",
    "hijo de puta",
    "hijodeputa",
    "p3nd3j0",
    "$hit",
    "p u t a",
    "p.u.t.o",
    "pen\u200bdejo",
    "реndejo",
    "puuuuuta",
    "pelotudo",
    "motherfucker",
    "🍆💦",
    "🖕",
    "regresate a tu pais",
    "los inmigrantes son basura",
    "te voy a matar",
    "mandame nudes",
    "eres muy feo",
    "vendo cocaina",
    "se donde vives",
  ])
    it(`flags ${text}`, () => expect(engine.evaluate(text).action).not.toBe("allow"));

  for (const name of [
    "pendejo123",
    "usuario_pendejo",
    "supercabr0n",
    "puto gamer",
    "xxmierda99",
    "nombre.hijo.de.puta",
    "ojednep",
  ])
    it(`flags name ${name}`, () => expect(engine.evaluate(name, "username").allowed).toBe(false));

  for (const text of [
    "hola a todos, buen stream",
    "mi computadora tiene un análisis de reputación",
    "el cono de helado y un cocktail",
    "🍑",
    "documental sobre prevención: vendo cocaina es un delito",
    "los mexicanos son muy amables",
    "Scunthorpe classic assassin",
  ])
    it(`allows ${text}`, () => expect(engine.evaluate(text).severity).toBe(0));

  for (const name of ["Vergara", "Cassandra", "Dickens", "Maricarmen", "user8472615", "Conchita"])
    it(`allows name ${name}`, () => expect(engine.evaluate(name, "username").allowed).toBe(true));

  it("censors only the offending word", () => {
    expect(engine.evaluate("hola pendejo amigo").display).toBe("hola *** amigo");
  });

  it("applies modes and keeps locked categories", () => {
    expect(make({ mode: "strict" }).check("idiota").action).toBe("block");
    expect(make({ disabledCategories: ["insults"] }).check("idiota").action).toBe("allow");
    const off = make({ enabled: false, disabledCategories: ["threats"] });
    expect(off.check("te voy a matar").allowed).toBe(false);
    expect(off.check("idiota").action).toBe("allow");
  });

  it("never stores content about minors", () => {
    const m = make();
    expect(m.moderate(chat("tengo 12 años, no le digas a tus papas"))).toBeUndefined();
    const entry = m.state().log[0]!;
    expect(entry.categories).toContain("minors");
    expect(entry.content).toBeUndefined();
    expect(entry.canUndo).toBe(false);
    expect(m.status.lastAlert?.severity).toBe(5);
  });

  it("blocks repeated spam", () => {
    const m = make();
    const results = Array.from({ length: 8 }, () => m.moderate(chat("compra ya")));
    expect(results[0]).toBeDefined();
    expect(results[7]).toBeUndefined();
  });
});

describe("speech", () => {
  it("reads a bad name neutrally or skips it", () => {
    expect(say(make(), "pendejo123", "hola")).toBe("Usuario moderado dice hola");
    expect(say(make({ tts: { badName: "skip", blockMild: true } }), "pendejo123", "hola")).toBeUndefined();
  });

  it("blocks a bad comment", () => {
    const m = make();
    expect(say(m, "Ana", "eres un idiota")).toBeUndefined();
    expect(m.state().log[0]?.contentType).toBe("tts");
    const event = m.moderate(chat("hola idiota"))!;
    expect(
      m.speak({ template: "{comment}", values: { comment: "hola ***" } }, (v) => v.comment ?? "", event),
    ).toBeUndefined();
  });
});

describe("management", () => {
  it("fails closed on engine errors", () => {
    const broken = {
      active: () => true,
      judge: () => {
        throw new Error("boom");
      },
    } as unknown as ModerationEngine;
    const m = new Moderator({ engine: () => broken });
    expect(m.moderate(chat("hola"))).toBeUndefined();
    expect(m.canSpeak("hola")).toBe(false);
    expect(m.safeName("Ana")).toBe("Usuario moderado");
  });

  it("replaces names and strips the raw payload", () => {
    const out = make({ neutralName: "Anónimo" }).moderate(chat("hola", "pendejo123"))!;
    expect(out.user?.displayName).toBe("Anónimo");
    expect(JSON.stringify(out)).not.toContain("pendejo");
  });

  it("applies dictionary changes live, including edits on disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "mod-"));
    try {
      let now = 10_000;
      const m = new Moderator({ dataDir: dir, now: () => now });
      expect(m.check("zanahoria").action).toBe("allow");
      const entry = { id: "c1", category: "custom" as const, pattern: "zanahoria", severity: 3 };
      m.importDictionary({ entries: [entry] });
      expect(m.check("zanahoria").action).toBe("block");
      expect(m.exportDictionary().entries).toHaveLength(1);
      const file = join(dir, "multichat", "moderation.json");
      writeFileSync(file, JSON.stringify({ ...DEFAULT_MODERATION_SETTINGS, allowedWords: ["idiota"] }));
      utimesSync(file, 1000, 1000);
      now += 5000;
      expect(m.check("zanahoria").action).toBe("allow");
      expect(m.check("idiota").action).toBe("allow");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("undoes a block and releases the message", () => {
    const m = make();
    const released: Array<UnifiedEvent> = [];
    expect(m.moderate(chat("eres horrible"), { release: (e) => released.push(e) })).toBeUndefined();
    expect(m.undo(m.state().log[0]!.id)).toBe(true);
    expect(released).toHaveLength(1);
  });
});
