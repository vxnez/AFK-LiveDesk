import {
  DEFAULT_EMOJI_SETTINGS,
  DEFAULT_MODERATION_SETTINGS,
  type EmojiSettings,
  type UnifiedEvent,
} from "@afklivedesk/contracts";
import { describe, expect, it } from "@effect/vitest";
import { classifyEmoji, findEmoji } from "./emoji.ts";
import { Moderator } from "./Moderator.ts";

const make = (patch: Partial<EmojiSettings> = {}) => {
  const m = new Moderator({ now: () => 100_000 });
  m.save({ ...DEFAULT_MODERATION_SETTINGS, emoji: { ...DEFAULT_EMOJI_SETTINGS, ...patch } });
  return m;
};
let seq = 0;
const say = (m: Moderator, text: string, id = "1") => {
  const event: UnifiedEvent = {
    type: "chat",
    id: `e${++seq}`,
    platform: "twitch",
    timestamp: 1,
    source: {},
    metadata: {},
    user: { platform: "twitch", id, username: "ana", displayName: "Ana", badges: [] },
    message: { text, fragments: [{ type: "text", text }] },
  };
  const safe = m.moderate(event);
  if (safe?.type !== "chat") return undefined;
  return m.speak(
    { template: "{comment}", values: { comment: safe.message.text } },
    (v) => v.comment ?? "",
    safe,
  );
};

describe("emoji", () => {
  const m = make();

  it("recognizes whole sequences", () => {
    const all = ["👍🏽", "👩‍💻", "👨‍👩‍👧", "🇲🇽", "🏴󠁧󠁢󠁥󠁮󠁧󠁿", "❤️", "1️⃣"];
    expect(findEmoji(all.join(" ")).map((e) => e.raw)).toEqual(all);
    expect(classifyEmoji("🔥")).toBe("reaction");
  });

  it("reads emoji naturally", () => {
    expect(m.voice("😂")).toBe("Cara llorando de risa");
    expect(m.voice("👍🏽")).toBe("Pulgar arriba");
    expect(m.voice("😂😂😂😂😂")).toBe("Cara llorando de risa");
    expect(m.voice("😂🔥😂🔥😂🔥")).toBe("Cara llorando de risa y fuego");
    expect(m.voice("Hola a todos 😂❤️🔥")).toBe("Hola a todos. Cara llorando de risa, corazón rojo y fuego.");
    expect(m.voice("😂 Hola 😂 Cómo estás 😂")).toBe("Cara llorando de risa. Hola Cómo estás");
  });

  it("reduces long random runs and skips unknown emoji", () => {
    const run = "🐶🐱🐭🐹🐰🦊🐻🐼🐨🐯🦁🐮";
    expect(m.voice(run)!.split(" y ")).toHaveLength(2);
    expect(make({ longSequence: "skip" }).voice(`hola ${run}`)).toBe("hola");
    expect(make({ longSequence: "block" }).voice(`hola ${run}`)).toBe("");
    expect(m.voice("hola \u{1faff}")).toBe("hola");
    const long = `${"buenas tardes a todos ".repeat(20)}🔥`;
    expect(m.voice(long)).toContain("Fuego");
  });

  it("judges emoji in context", () => {
    expect(m.check("🍆💦").allowed).toBe(false);
    expect(m.check("ven a mi cama 🍆").allowed).toBe(false);
    expect(m.check("compré 🍆 para la cena").severity).toBe(0);
    expect(m.check("hola 🖕").display).toBe("hola");
    expect(m.check("eres 🖕").allowed).toBe(false);
    expect(m.check("🔪🩸").severity).toBe(4);
    expect(m.voice("🍆💦")).toBeUndefined();
    expect(m.voice("hola 🍆")).toBe("hola");
  });

  it("applies settings", () => {
    expect(make({ read: false }).voice("hola 🔥")).toBe("hola");
    expect(make({ onlyAllowed: true, allowed: ["🔥"] }).voice("😂🔥")).toBe("Fuego");
    expect(make({ muted: ["🔥"] }).voice("hola 🔥")).toBe("hola");
    expect(make({ blocked: ["🐸"] }).check("🐸").allowed).toBe(false);
    expect(make({ names: { "🔥": "candela" } }).voice("🔥")).toBe("Candela");
    expect(make({ readAmbiguous: true }).voice("🍆")).toBe("Berenjena");
    expect(make({ sexual: false }).check("🍆💦").allowed).toBe(true);
    expect(make({ limits: { ...DEFAULT_EMOJI_SETTINGS.limits, maxReadings: 1 } }).voice("😂🔥")).toBe(
      "Cara llorando de risa",
    );
  });

  it("limits one sender across messages without affecting others", () => {
    const r = make();
    const lines = ["uno", "dos", "tres", "cuatro", "cinco", "seis"].map((w) => say(r, `${w} 😂🔥`));
    expect(lines[0]).toContain("fuego");
    expect(lines[5]).toBe("seis");
    expect(say(r, "siete 😂🔥", "2")).toContain("fuego");
  });
});
