import { describe, expect, it } from "@effect/vitest";
import { isMostlySpanish } from "./languageFilter.ts";

describe("isMostlySpanish", () => {
  it("reads plain Spanish", () => {
    expect(isMostlySpanish("hola amigos, gracias por venir")).toBe(true);
    expect(isMostlySpanish("qué pasó con el juego")).toBe(true);
  });

  it("reads Spanish with scattered English words", () => {
    expect(isMostlySpanish("bro qué buen stream estuvo ese clutch")).toBe(true);
    expect(isMostlySpanish("ese gameplay estuvo increíble, gracias")).toBe(true);
  });

  it("skips comments written entirely in English", () => {
    expect(isMostlySpanish("nice gameplay bro, where are you from?")).toBe(false);
    expect(isMostlySpanish("the stream is great tonight")).toBe(false);
    expect(isMostlySpanish("hello")).toBe(false);
  });

  it("reads Spanish that uses words spelled like English ones", () => {
    expect(isMostlySpanish("he llegado tarde")).toBe(true);
    expect(isMostlySpanish("has ganado otra vez")).toBe(true);
    expect(isMostlySpanish("has visto eso")).toBe(true);
    expect(isMostlySpanish("has estado jugando")).toBe(true);
  });

  it("reads Spanish chat that borrows stream vocabulary", () => {
    expect(isMostlySpanish("chat ayuda")).toBe(true);
    expect(isMostlySpanish("denle like")).toBe(true);
    expect(isMostlySpanish("tremendo stream")).toBe(true);
    expect(isMostlySpanish("hey saludame")).toBe(true);
    expect(isMostlySpanish("yo quiero ver the office")).toBe(true);
    expect(isMostlySpanish("si llegas first")).toBe(true);
  });

  it("still skips English that mixes borrowed and clearly English words", () => {
    expect(isMostlySpanish("I love this stream")).toBe(false);
    expect(isMostlySpanish("he is so good")).toBe(false);
    expect(isMostlySpanish("nice chat, how are you")).toBe(false);
    expect(isMostlySpanish("thanks for the stream")).toBe(false);
  });

  it("keeps neutral messages: mentions, numbers and short names", () => {
    expect(isMostlySpanish("@usuario_123")).toBe(true);
    expect(isMostlySpanish("12345")).toBe(true);
    expect(isMostlySpanish("GG")).toBe(true);
    expect(isMostlySpanish("")).toBe(true);
  });

  it("ignores mentions and URLs when scoring", () => {
    expect(isMostlySpanish("@someone mira https://example.com/rose")).toBe(true);
    expect(isMostlySpanish("@someone https://example.com/the-best-stream")).toBe(true);
  });
});
