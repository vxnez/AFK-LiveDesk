/**
 * TikTok → unified mapping: canonical ids so a gift combo cannot duplicate in the feed.
 */
import { describe, expect, it } from "@effect/vitest";
import type { LiveEvent } from "@afklivedesk/contracts";
import { normalizeTikTokEvent } from "./normalizeTikTok.ts";

const USER = { userId: "1", uniqueId: "viewer", nickname: "Viewer", profilePictureUrl: "" };
const TIMESTAMP = 1_700_000_000_000;

interface GiftInput {
  readonly streaking: boolean;
  readonly repeatCount: number;
  readonly totalDiamonds: number;
  readonly msgId?: string;
  readonly groupId: string;
}

const giftEvent = (input: GiftInput): LiveEvent => ({
  type: "gift",
  timestamp: TIMESTAMP,
  user: USER,
  giftId: 5655,
  giftName: "Rose",
  giftImageUrl: "",
  diamondCount: 1,
  streaking: input.streaking,
  repeatCount: input.repeatCount,
  totalDiamonds: input.totalDiamonds,
  groupId: input.groupId,
  ...(input.msgId ? { msgId: input.msgId } : {}),
});

describe("normalizeTikTokEvent gift ids", () => {
  it("gives every frame of a combo the same canonical id (groupId, not msgId)", () => {
    const chunk = normalizeTikTokEvent(
      giftEvent({ streaking: true, repeatCount: 1, totalDiamonds: 1, msgId: "10", groupId: "combo-1" }),
    );
    const closing = normalizeTikTokEvent(
      giftEvent({ streaking: false, repeatCount: 5, totalDiamonds: 5, msgId: "11", groupId: "combo-1" }),
    );
    expect(chunk.id).toBe("tiktok:gift:combo-1");
    expect(closing.id).toBe("tiktok:gift:combo-1");
  });

  it("falls back to the msgId when a gift carries no groupId", () => {
    const event = normalizeTikTokEvent(
      giftEvent({ streaking: false, repeatCount: 1, totalDiamonds: 1, msgId: "42", groupId: "" }),
    );
    expect(event.id).toBe("tiktok:42");
  });

  it("keeps the msgId id for non-gift events", () => {
    const event = normalizeTikTokEvent({
      type: "chat",
      timestamp: TIMESTAMP,
      user: USER,
      comment: "hola",
      emotes: [],
      msgId: "77",
    });
    expect(event.id).toBe("tiktok:77");
  });
});

describe("normalizeTikTokEvent chat", () => {
  it("keeps text and emote fragments together so mixed comments never lose their text", () => {
    const event = normalizeTikTokEvent({
      type: "chat",
      timestamp: TIMESTAMP,
      user: {
        ...USER,
        isModerator: false,
        isSubscriber: true,
        isFollower: true,
      },
      comment: "hola",
      emotes: [{ emoteId: "emote-1", imageUrl: "https://example.test/emote.webp" }],
      msgId: "88",
    });
    expect(event).toMatchObject({
      type: "chat",
      message: {
        text: "hola",
        fragments: [
          { type: "text", text: "hola" },
          { type: "emote", text: "emote-1", id: "emote-1", imageUrl: "https://example.test/emote.webp" },
        ],
      },
      user: { isSubscriber: true, isFollower: true },
    });
  });

  it("preserves an emote-only comment as an emote fragment", () => {
    const event = normalizeTikTokEvent({
      type: "chat",
      timestamp: TIMESTAMP,
      user: USER,
      comment: "",
      emotes: [{ emoteId: "emote-2", imageUrl: "" }],
      msgId: "89",
    });
    expect(event).toMatchObject({
      type: "chat",
      message: {
        text: "",
        fragments: [{ type: "emote", text: "emote-2", id: "emote-2", imageUrl: "" }],
      },
    });
  });
});
