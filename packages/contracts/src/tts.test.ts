import { describe, expect, it } from "@effect/vitest";
import { sanitizeTtsMessage, sanitizeTtsMentions, sanitizeTtsNickname } from "./index.ts";

describe("sanitizeTtsNickname", () => {
  it("keeps letters, digits, accents and ñ", () => {
    expect(sanitizeTtsNickname("María José 2026")).toBe("María José 2026");
    expect(sanitizeTtsNickname("Año_2026")).toBe("Año2026");
    expect(sanitizeTtsNickname("ÁÉÍÓÚÜÑ áéíóúüñ")).toBe("ÁÉÍÓÚÜÑ áéíóúüñ");
  });

  it("drops decorative symbols and separators", () => {
    expect(sanitizeTtsNickname("★User_123🔥★")).toBe("User123");
    expect(sanitizeTtsNickname("@user.name/2026")).toBe("username2026");
    expect(sanitizeTtsNickname("꧁_K1ng_★꧂")).toBe("K1ng");
  });

  it("omits emoji instead of letting them reach the synthesizer", () => {
    expect(sanitizeTtsNickname("Ana ❤️ 👍🏽")).toBe("Ana");
    expect(sanitizeTtsNickname("👨‍👩‍👧‍👦 Family")).toBe("Family");
    expect(sanitizeTtsNickname("🇲🇽 Fan")).toBe("Fan");
    expect(sanitizeTtsNickname("1️⃣ Ana")).toBe("Ana");
  });

  it("normalizes stylised Unicode fonts with NFKD and small-capital maps", () => {
    expect(sanitizeTtsNickname("𝕵𝖚𝖆𝖓")).toBe("Juan");
    expect(sanitizeTtsNickname("ᴠᴀᴀɴ")).toBe("vaan");
    expect(sanitizeTtsNickname("ｖａａｎ")).toBe("vaan");
    expect(sanitizeTtsNickname("Ⓢⓐⓜ")).toBe("Sam");
    expect(sanitizeTtsNickname("𝕴𝖛𝖆𝖓")).toBe("Ivan");
  });

  it("drops non-Latin scripts", () => {
    expect(sanitizeTtsNickname("ツ彡")).toBe("Alguien");
    expect(sanitizeTtsNickname("Иван أحمد 亗")).toBe("Alguien");
  });

  it("collapses whitespace and trims", () => {
    expect(sanitizeTtsNickname("  Ana   María  ")).toBe("Ana María");
  });

  it("falls back to Alguien when only symbols or emoji remain", () => {
    expect(sanitizeTtsNickname("★★★")).toBe("Alguien");
    expect(sanitizeTtsNickname("👻🔥")).toBe("Alguien");
  });

  it("falls back to the sanitized username, then to Alguien", () => {
    expect(sanitizeTtsNickname("ツ彡", "@vaan_2026")).toBe("vaan2026");
    expect(sanitizeTtsNickname("", "user.name")).toBe("username");
    expect(sanitizeTtsNickname("ツ彡", "★★")).toBe("Alguien");
  });

  it("caps long digit runs to the first three digits", () => {
    expect(sanitizeTtsNickname("Benjamin Kennedy1257378")).toBe("Benjamin Kennedy125");
    expect(sanitizeTtsNickname("Ana123456789 Luis987")).toBe("Ana123 Luis987");
    // Short runs (years, model numbers) stay readable as they are.
    expect(sanitizeTtsNickname("User 2026")).toBe("User 2026");
    expect(sanitizeTtsNickname("User 12345")).toBe("User 123");
  });

  it("collapses repeated letters so the name is not spelled out", () => {
    expect(sanitizeTtsNickname("holaaaaaaa")).toBe("holaa");
    expect(sanitizeTtsNickname("NOOOO")).toBe("NOO");
    expect(sanitizeTtsNickname("Juannnnn")).toBe("Juann");
    // Natural double letters survive.
    expect(sanitizeTtsNickname("Emma Ana")).toBe("Emma Ana");
  });
});

describe("sanitizeTtsMentions", () => {
  it("cleans a decorated mention with the nickname sanitizer", () => {
    expect(sanitizeTtsMentions("hola @꧁_K1ng_★꧂!")).toBe("hola K1ng!");
    expect(sanitizeTtsMentions("gracias @ᴠᴀᴀɴ")).toBe("gracias vaan");
    expect(sanitizeTtsMentions("@𝕵𝖚𝖆𝖓 mira esto")).toBe("Juan mira esto");
  });

  it("replaces mentions made only of symbols or emoji with alguien", () => {
    expect(sanitizeTtsMentions("hola @👻🔥")).toBe("hola alguien");
    expect(sanitizeTtsMentions("@★★★, ven")).toBe("alguien, ven");
  });

  it("does not treat an email address as a mention", () => {
    expect(sanitizeTtsMentions("escribe a foo@bar.com")).toBe("escribe a foo@bar.com");
  });
});

describe("sanitizeTtsMessage", () => {
  it("normalizes mentions and decorative symbols in the body", () => {
    expect(sanitizeTtsMessage("🔥 ¡Hola!!! ★★ @ᴠᴀᴀɴ, ¿qué tal? ★★")).toBe("fuego ¡Hola! vaan, ¿qué tal?");
    expect(sanitizeTtsMessage("@꧁_K1ng_★꧂ dice: hola!!!")).toBe("K1ng dice: hola!");
  });

  it("reads a normal emoji and keeps readable Spanish punctuation", () => {
    expect(sanitizeTtsMessage("Ana ❤️ dice: ¡qué bonito!")).toBe("Ana corazón dice: ¡qué bonito!");
    expect(sanitizeTtsMessage("hola_mundo ★★")).toBe("hola mundo");
    expect(sanitizeTtsMessage("★★★")).toBe("");
  });

  it("skips emoji spam and repeated patterns", () => {
    expect(sanitizeTtsMessage("😂😂😂😂")).toBe("");
    expect(sanitizeTtsMessage("🔥🔥🔥🔥🔥")).toBe("");
    expect(sanitizeTtsMessage("ja ja ja ja")).toBe("");
    expect(sanitizeTtsMessage("hola 😂 qué tal")).toBe("hola risa qué tal");
  });

  it("omits restricted words from speech", () => {
    expect(sanitizeTtsMessage("hola puta qué tal")).toBe("hola qué tal");
    expect(sanitizeTtsMessage("puuuta")).toBe("");
    expect(sanitizeTtsNickname("Puta")).toBe("Alguien");
    expect(sanitizeTtsNickname("Ana")).toBe("Ana");
  });

  it("keeps words apart across line breaks and tabs", () => {
    expect(sanitizeTtsMessage("hola\namigos\tbuenas\r\nnoches")).toBe("hola amigos buenas noches");
  });

  it("folds other Latin accents and keeps the Spanish ones", () => {
    expect(sanitizeTtsMessage("cafè, François y João")).toBe("cafe, Francois y Joao");
    expect(sanitizeTtsMessage("ÁÉÍÓÚÜÑ áéíóúüñ")).toBe("ÁÉÍÓÚÜÑ áéíóúüñ");
  });

  it("collapses repeated letters in the body", () => {
    expect(sanitizeTtsMessage("holaaaaaaa @ᴠᴀᴀɴ!!")).toBe("holaa vaan!");
    expect(sanitizeTtsMessage("NOOOO, gracias por el regalo!")).toBe("NOO, gracias por el regalo!");
  });
});
