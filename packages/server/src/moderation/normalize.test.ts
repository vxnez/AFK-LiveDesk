import { describe, expect, it } from "@effect/vitest";
import { Moderator } from "./Moderator.ts";
import { confusable, confusableSkeleton, normalizeText } from "./normalize.ts";

const SANTI = "⸜🍏 ꒰ 𝐒𝗮ητı089🧊˳ ˗";
const ALAN = "꧁ 𝓐 𝓛 𝓐 𝓝 ꧂";

const style = (text: string, upper: number, lower: number) =>
  [...text]
    .map((c) => {
      const code = c.charCodeAt(0);
      return String.fromCodePoint(code >= 97 ? lower + code - 97 : upper + code - 65);
    })
    .join("");

const FONTS: Record<string, string> = {
  bold: style("Brayan", 0x1d400, 0x1d41a),
  italic: style("Brayan", 0x1d434, 0x1d44e),
  boldItalic: style("Brayan", 0x1d468, 0x1d482),
  script: "ℬ𝓇𝒶𝓎𝒶𝓃",
  boldScript: style("Brayan", 0x1d4d0, 0x1d4ea),
  fraktur: style("Brayan", 0x1d504, 0x1d51e),
  doubleStruck: style("Brayan", 0x1d538, 0x1d552),
  boldFraktur: style("Brayan", 0x1d56c, 0x1d586),
  sans: style("Brayan", 0x1d5a0, 0x1d5ba),
  sansBold: style("Brayan", 0x1d5d4, 0x1d5ee),
  sansItalic: style("Brayan", 0x1d608, 0x1d622),
  monospace: style("Brayan", 0x1d670, 0x1d68a),
  circled: style("Brayan", 0x24b6, 0x24d0),
  fullwidth: style("Brayan", 0xff21, 0xff41),
};

describe("example names", () => {
  const moderator = new Moderator();
  for (const [raw, reading, shown] of [
    [SANTI, "santi089", "Santi089"],
    [ALAN, "alan", "ALAN"],
  ] as const) {
    it(`reads as ${reading}`, () => {
      const result = moderator.analyze(raw, "username");
      expect(result.rawText).toBe(raw);
      expect(result.moderationText).toBe(reading);
      expect(result.speechText).toBe(reading);
      expect(result.displayText).toBe(shown);
      expect(result.moderationResult.allowed).toBe(true);
      expect(
        moderator.speak({ template: "{nickname}", values: { nickname: raw } }, (v) => v.nickname ?? ""),
      ).toBe(reading);
    });
  }
});

describe("normalization", () => {
  for (const [font, text] of Object.entries(FONTS))
    it(`shows ${font} letters as plain text`, () => {
      expect(normalizeText(text, "name").displayText).toBe("Brayan");
    });

  it("handles enclosed, small caps, super and subscript", () => {
    expect(normalizeText("🄰🄽🄰", "name").displayText).toBe("ANA");
    expect(normalizeText("🅰🅽🅰", "name").displayText).toBe("ANA");
    expect(normalizeText("ᴀɴᴀ", "name").displayText).toBe("ana");
    expect(normalizeText("ᵃⁿᵃ", "name").displayText).toBe("ana");
    expect(normalizeText("ₐₙₐ₁₂", "name").displayText).toBe("ana12");
    expect(normalizeText("ﬁona", "name").displayText).toBe("fiona");
  });

  it("keeps separate representations", () => {
    const n = normalizeText("Jose\u0301 𝐀");
    expect(n.canonicalText).toBe("José 𝐀");
    expect(n.compatibilityText).toBe("José A");
    expect(n.moderationText).toBe("jose a");
  });

  it("detects and cleans anomalies", () => {
    expect(normalizeText("a\u200bb").anomalies).toContain("zeroWidth");
    expect(normalizeText("a\u200db").anomalies).toContain("joiner");
    expect(normalizeText("a\u202eb").anomalies).toContain("bidi");
    expect(normalizeText("a\u0007b").anomalies).toContain("control");
    expect(normalizeText("a\u0301\u0301").anomalies).toContain("repeatedMarks");
    expect(normalizeText("a\u0301\u0302\u0303\u0304").anomalies).toContain("excessMarks");
    expect(normalizeText("pаypal").anomalies).toContain("mixedScript");
    expect(normalizeText("x".repeat(3000)).anomalies).toContain("tooLong");
    expect(normalizeText("ho\u200b\u202ela").displayText).toBe("hola");
    expect(normalizeText("👨‍👩‍👧 hola").displayText).toBe("👨‍👩‍👧 hola");
  });

  it("keeps legitimate scripts", () => {
    for (const name of [
      "José Muñoz",
      "Александр",
      "Ελένη",
      "محمد",
      "राहुल",
      "さくら",
      "王小明",
      "민준",
      "Zoë",
    ]) {
      expect(normalizeText(name, "name").displayText).toBe(name);
    }
    const persian = "می\u200cخواهم";
    expect(normalizeText(persian).displayText).toBe(persian);
    expect(normalizeText("क्षत्रिय").displayText).toBe("क्षत्रिय");
  });

  it("compares lookalike names", () => {
    expect(confusable("paypal", "раураl")).toBe(true);
    expect(confusableSkeleton("modern")).toBe(confusableSkeleton("rnodern"));
    expect(confusable("ana", "luis")).toBe(false);
  });

  it("never leaves broken glyphs or endless names", () => {
    expect(normalizeText("꧁༒☬", "name").displayText).toBe("Usuario");
    expect(normalizeText("🔥🔥", "name").displayText).toBe("🔥🔥");
    expect(normalizeText("\ue000Luna\ud800", "name").displayText).toBe("Luna");
    expect([...normalizeText("𝐀".repeat(200), "name").displayText].length).toBeLessThanOrEqual(60);
  });

  it("sends only readable text to speech", () => {
    const m = new Moderator();
    expect(m.voice("꧁ hоla 𝓪𝓶𝓲𝓰𝓸 ༒")).toBe("hola amigo");
  });
});

describe("moderation after normalization", () => {
  const m = new Moderator();
  for (const name of [
    "𝓹𝓮𝓷𝓭𝓮𝓳𝓸",
    "꧁ 𝓟 𝓤 𝓣 𝓞 ꧂",
    "рutа",
    "p\u200bu\u200bta",
    "p\u0336u\u0336t\u0336a\u0336",
    "ｐｕｔｏ",
    "🅿🆄🆃🅾",
  ])
    it(`replaces disguised name ${JSON.stringify(name)}`, () => {
      const r = m.analyze(name, "username");
      expect(r.displayText).toBe("Usuario moderado");
      expect(r.speechText).toBe("");
    });

  for (const text of [
    "𝐭𝐞 𝐯𝐨𝐲 𝐚 𝐦𝐚𝐭𝐚𝐫",
    "te\u200bvoy\u200ba\u200bmatar",
    "tе vоy a mаtаr",
    "\u202eratam a yov et",
  ])
    it(`blocks disguised comment ${JSON.stringify(text)}`, () => {
      expect(m.check(text).allowed).toBe(false);
    });

  it("allows legitimate foreign names", () => {
    for (const name of ["Александр", "Ольга", "Ελένη", "محمد", "राहुल", "さくら", "Vergara", "Cassandra"])
      expect(m.check(name, "username").allowed).toBe(true);
  });

  it("fails closed when normalization fails", () => {
    const broken = new Moderator({
      normalize: () => {
        throw new Error("boom");
      },
    });
    expect(broken.safeName("Ana")).toBe("Usuario moderado");
    expect(broken.voice("hola")).toBeUndefined();
    expect(broken.analyze("hola").moderationResult.allowed).toBe(false);
    expect(broken.speak({ template: "hola", values: {} }, () => "hola")).toBeUndefined();
  });
});
