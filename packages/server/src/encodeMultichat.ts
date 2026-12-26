/** Shared JSON encoder for `/ws/multichat` sockets that send the same message object. */
import type { MultichatServerMessage } from "@afklivedesk/contracts";

export const makeMultichatEncoder = () => {
  // Hub broadcasts reuse one object per fan-out. Weak keys drop the text when that object is gone.
  const encoded = new WeakMap<object, string>();
  return (message: MultichatServerMessage): string => {
    const cached = encoded.get(message);
    if (cached !== undefined) return cached;
    const text = JSON.stringify(message);
    encoded.set(message, text);
    return text;
  };
};

/** Returns one message object per key for the duration of a single hub fan-out. */
export const makeSharedMessage = <K extends object, M extends MultichatServerMessage>() => {
  const shared = new WeakMap<K, M>();
  return (key: K, build: () => M): M => {
    const cached = shared.get(key);
    if (cached !== undefined) return cached;
    const message = build();
    shared.set(key, message);
    return message;
  };
};
