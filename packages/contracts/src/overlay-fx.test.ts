import { describe, expect, it } from "@effect/vitest";
// @ts-expect-error - Browser overlay helper is a plain dependency-free JavaScript module.
import { platformEffectColors } from "../../../examples/overlays/overlays/overlays-fx.js";

describe("overlay platform effects", () => {
  it("uses platform brand colors for like and heart bursts", () => {
    expect(platformEffectColors("tiktok")).toEqual(["#fe2c55", "#25f4ee"]);
    expect(platformEffectColors("youtube")).toEqual(["#ff0033"]);
    expect(platformEffectColors("twitch")).toEqual(["#9146ff"]);
    expect(platformEffectColors("kick")).toEqual(["#53fc18"]);
  });

  it("falls back gracefully when platform metadata is absent", () => {
    expect(platformEffectColors(undefined)).toBeNull();
    expect(platformEffectColors("")).toBeNull();
  });
});
