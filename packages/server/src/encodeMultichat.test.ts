import { expect, it } from "@effect/vitest";
import type { MultichatServerMessage } from "@afklivedesk/contracts";
import { makeMultichatEncoder, makeSharedMessage } from "./encodeMultichat.ts";

it("serializes the same multichat message object once", () => {
  const encode = makeMultichatEncoder();
  const message: MultichatServerMessage = {
    type: "overlay.control",
    target: "alerts",
    action: "skip",
  };
  const first = encode(message);
  const second = encode(message);
  expect(first).toBe(second);
  expect(JSON.parse(first)).toEqual(message);
});

it("serializes a different object even when the payload matches", () => {
  const encode = makeMultichatEncoder();
  const left: MultichatServerMessage = { type: "overlay.control", target: "tts", action: "mute" };
  const right: MultichatServerMessage = { type: "overlay.control", target: "tts", action: "mute" };
  expect(encode(left)).toBe(encode(left));
  expect(JSON.parse(encode(right))).toEqual(left);
  expect(encode(right)).toBe(encode(right));
});

it("reuses one built message for sockets that share the fan-out key", () => {
  const share = makeSharedMessage<object, MultichatServerMessage>();
  const key = { id: 1 };
  let builds = 0;
  const build = (): MultichatServerMessage => {
    builds += 1;
    return { type: "overlay.control", target: "alerts", action: "clear" };
  };
  const first = share(key, build);
  const second = share(key, build);
  expect(builds).toBe(1);
  expect(first).toBe(second);
});
