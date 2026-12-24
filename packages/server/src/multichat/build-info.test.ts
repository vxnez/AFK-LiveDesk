/**
 * Regresión del script que embebe el tag del release en el binario: el primer argumento
 * posicional es `buildVersion` (tag de GitHub) y el segundo es `buildCommit`, nunca al
 * revés. Un mapeo invertido hacía que el servidor Canary reportara el hash del commit
 * como versión y el aviso de actualización apareciera aun estando al día.
 */
import { describe, expect, it } from "@effect/vitest";
import { parseBuildInfoArgs } from "../../../../scripts/write-build-info.ts";

describe("write-build-info argument parsing", () => {
  it("maps positional tag and commit to buildVersion and buildCommit", () => {
    expect(parseBuildInfoArgs(["canary-20261219-0032", "95dde00"])).toEqual({
      ensure: false,
      buildVersion: "canary-20261219-0032",
      buildCommit: "95dde00",
    });
  });

  it("accepts a tag without an optional commit", () => {
    expect(parseBuildInfoArgs(["v1.2.0"])).toEqual({
      ensure: false,
      buildVersion: "v1.2.0",
      buildCommit: undefined,
    });
  });

  it("only treats --ensure as the placeholder mode", () => {
    expect(parseBuildInfoArgs(["--ensure"])).toEqual({ ensure: true });
    expect(parseBuildInfoArgs(["v1.2.0", "--ensure"])).toEqual({
      ensure: false,
      buildVersion: "v1.2.0",
      buildCommit: "--ensure",
    });
  });

  it("rejects missing arguments and extra --ensure arguments", () => {
    expect(() => parseBuildInfoArgs([])).toThrow(/buildVersion/);
    expect(() => parseBuildInfoArgs(["--ensure", "extra"])).toThrow(/--ensure/);
  });
});
