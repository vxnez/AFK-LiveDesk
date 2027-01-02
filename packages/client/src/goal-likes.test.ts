import { describe, expect, it } from "@effect/vitest";

type LikeEvent = { id: string; type: "like"; count: number; total?: number };

/** Runs the unified-feed handler of goal.html and records each rendered value. */
const loadGoal = async (): Promise<{ send: (event: LikeEvent) => void; rendered: Array<number> }> => {
  const specifier = "node:fs/promises";
  const fs = (await import(specifier)) as {
    readFile: (path: URL, encoding: string) => Promise<string>;
  };
  const source = await fs.readFile(
    new URL("../../../examples/overlays/overlays/goal.html", import.meta.url),
    "utf8",
  );
  const start = source.indexOf("let value = 0;");
  const end = source.indexOf("(function connect()", start);
  if (start < 0 || end < 0) throw new Error("goal.html handler not found");
  const rendered: Array<number> = [];
  const send = new Function("render", `${source.slice(start, end)}\nreturn handle;`)((value: number) =>
    rendered.push(value),
  ) as (event: LikeEvent) => void;
  return { send, rendered };
};

describe("likes goal on the unified feed", () => {
  it("catches up with TikTok's room total", async () => {
    const { send, rendered } = await loadGoal();
    send({ id: "1", type: "like", count: 12, total: 40 });
    send({ id: "2", type: "like", count: 5, total: 48 });
    expect(rendered).toEqual([40, 48]);
  });

  it("keeps adding batches when the total is lower or missing", async () => {
    const { send, rendered } = await loadGoal();
    send({ id: "1", type: "like", count: 10, total: 10 });
    send({ id: "2", type: "like", count: 10, total: 10 });
    send({ id: "3", type: "like", count: 3 });
    expect(rendered).toEqual([10, 20, 23]);
  });
});
