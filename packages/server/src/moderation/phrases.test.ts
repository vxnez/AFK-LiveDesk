import { DEFAULT_MODERATION_SETTINGS } from "@afklivedesk/contracts";
import { describe, expect, it } from "@effect/vitest";
import { ModerationEngine } from "./engine.ts";
import { Moderator } from "./Moderator.ts";

const engine = new ModerationEngine(DEFAULT_MODERATION_SETTINGS);

describe("sexual phrases and glued phrases", () => {
  for (const text of [
    "mefolloamiabuelo",
    "mefolloatumadre",
    "xxmefolloatumadre99",
    "quierocogerte",
    "tevoyamatar",
    "te voyamatar",
    "hola tevoyamataramigo",
    "follando",
    "me cojo a tu abuela",
    "mecogiatuabuela",
    "sex with your uncle",
    "sexwithyouruncle",
  ])
    it(`blocks ${text} everywhere`, () => {
      for (const type of ["comment", "username", "tts"] as const) {
        const verdict = engine.evaluate(text, type);
        expect(verdict.allowed).toBe(false);
        expect(verdict.tts).toBe("");
      }
    });

  it("keeps it out of speech", () => {
    const m = new Moderator();
    const say = (nickname: string, comment: string) =>
      m.speak(
        { template: "{nickname} dice {comment}", values: { nickname, comment } },
        (v) => `${v.nickname} dice ${v.comment}`,
      );
    expect(say("Ana", "mefolloamiabuelo")).toBeUndefined();
    expect(say("mefolloamiabuelo", "hola")).toBe("Usuario moderado dice hola");
    expect(m.check("mefolloamiabuelo", "tts").allowed).toBe(false);
  });

  for (const text of [
    "el follaje del árbol",
    "dame el folio y el folleto",
    "voy a coger el autobús",
    "quiero coger el tren con mi madre",
    "te puedo coger el teléfono",
    "mi abuela tiene un perro",
    "electroencefalografista otorrinolaringología",
    "anticonstitucionalmente followtheleader",
    "the therapist in sussex",
    "tengo el amor de mi familia",
  ])
    it(`allows ${text}`, () => expect(engine.evaluate(text).severity).toBe(0));

  for (const name of [
    "FollajeVerde",
    "folleto2024",
    "follow_me_now",
    "AmoAMiAbuela",
    "amolosperros",
    "culiacansinaloa",
    "GoodDiego",
    "GrapeYogurt",
    "MariaFernanda",
  ])
    it(`allows name ${name}`, () => expect(engine.evaluate(name, "username").allowed).toBe(true));

  it("respects a disabled category", () => {
    const off = new ModerationEngine({ ...DEFAULT_MODERATION_SETTINGS, disabledCategories: ["sexual"] });
    expect(off.evaluate("mefolloamiabuelo").allowed).toBe(true);
    expect(off.evaluate("tevoyamatar").allowed).toBe(false);
  });
});
