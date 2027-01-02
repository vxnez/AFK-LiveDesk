/**
 * Content moderation: settings, dictionaries, verdicts and the audit log served by
 * `/api/moderation`. See docs/PROTOCOL.md.
 */
import * as Schema from "effect/Schema";

const Text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const Int = (minimum: number, maximum: number) => Schema.Int.check(Schema.isBetween({ minimum, maximum }));
const List = <S extends Schema.Top>(item: S, max: number) =>
  Schema.Array(item).check(Schema.isMaxLength(max));

export const MODERATION_CATEGORIES = [
  "profanity",
  "insults",
  "sexual",
  "hate",
  "discrimination",
  "threats",
  "harassment",
  "bullying",
  "doxxing",
  "dangerous",
  "minors",
  "spam",
  "emoji",
  "usernames",
  "regional",
  "custom",
] as const;
export const ModerationCategory = Schema.Literals(MODERATION_CATEGORIES);
export type ModerationCategory = typeof ModerationCategory.Type;

/** Categories that stay on even when moderation is switched off. */
export const LOCKED_MODERATION_CATEGORIES: ReadonlyArray<ModerationCategory> = [
  "threats",
  "doxxing",
  "hate",
  "minors",
];

/** 0 allowed, 1 mild, 2 insult, 3 harassment or discrimination, 4 threat or abuse, 5 critical. */
export const ModerationSeverity = Int(0, 5);
export type ModerationSeverity = number;

export const ModerationMode = Schema.Literals(["strict", "balanced", "custom"]);
export type ModerationMode = typeof ModerationMode.Type;

export const ModerationAction = Schema.Literals(["allow", "censor", "block"]);
export type ModerationAction = typeof ModerationAction.Type;

export const ModerationContentType = Schema.Literals(["comment", "username", "gift", "event", "tts"]);
export type ModerationContentType = typeof ModerationContentType.Type;

/** One dictionary entry. `*` at the end of a word matches any ending. */
export const ModerationEntry = Schema.Struct({
  id: Text(80),
  category: ModerationCategory,
  pattern: Text(120),
  severity: Int(1, 5),
  /** Also matches inside longer words and handles. */
  embedded: Schema.optionalKey(Schema.Boolean),
  region: Schema.optionalKey(Text(20)),
});
export type ModerationEntry = typeof ModerationEntry.Type;

const EmojiList = List(Text(40), 500);

export const EmojiSettings = Schema.Struct({
  /** Read allowed emoji aloud. */
  read: Schema.Boolean,
  /** Read only the emoji in `allowed`. */
  onlyAllowed: Schema.Boolean,
  sexual: Schema.Boolean,
  offensive: Schema.Boolean,
  contextual: Schema.Boolean,
  antiSpam: Schema.Boolean,
  readAmbiguous: Schema.Boolean,
  /** What speech does with a run longer than `maxSequence`. */
  longSequence: Schema.Literals(["reduce", "skip", "block"]),
  limits: Schema.Struct({
    maxPerComment: Int(1, 500),
    maxReadings: Int(0, 20),
    maxConsecutive: Int(1, 100),
    maxDistinct: Int(1, 100),
    maxSequence: Int(1, 100),
    /** Percent of the comment made of emoji. */
    concentration: Int(10, 100),
    windowSeconds: Int(5, 600),
    maxSpokenChars: Int(10, 500),
    /** Emoji one sender may have read inside the window. */
    maxPerUser: Int(1, 1000),
  }),
  allowed: EmojiList,
  blocked: EmojiList,
  muted: EmojiList,
  /** Custom spoken names. */
  names: Schema.Record(Text(40), Text(60)),
});
export type EmojiSettings = typeof EmojiSettings.Type;

export const DEFAULT_EMOJI_SETTINGS: EmojiSettings = {
  read: true,
  onlyAllowed: false,
  sexual: true,
  offensive: true,
  contextual: true,
  antiSpam: true,
  readAmbiguous: false,
  longSequence: "reduce",
  limits: {
    maxPerComment: 60,
    maxReadings: 4,
    maxConsecutive: 10,
    maxDistinct: 12,
    maxSequence: 8,
    concentration: 80,
    windowSeconds: 60,
    maxSpokenChars: 90,
    maxPerUser: 40,
  },
  allowed: [],
  blocked: [],
  muted: [],
  names: {},
};

export const ModerationSettings = Schema.Struct({
  enabled: Schema.Boolean,
  mode: ModerationMode,
  /** Actions for severities 1 to 3 in `custom` mode. 4 and 5 always block. */
  customActions: Schema.Struct({
    mild: ModerationAction,
    insult: ModerationAction,
    harassment: Schema.Literals(["censor", "block"]),
  }),
  disabledCategories: List(ModerationCategory, 20),
  /** Regional dictionaries in use. */
  regions: List(Text(20), 20),
  /** Shown instead of an offensive name. */
  neutralName: Text(40),
  tts: Schema.Struct({
    /** `neutral` reads with the neutral name; `skip` cancels the reading. */
    badName: Schema.Literals(["neutral", "skip"]),
    /** Mild language that stays visible is still not spoken. */
    blockMild: Schema.Boolean,
  }),
  limits: Schema.Struct({
    /** A run of this many equal characters counts as spam. */
    maxRepeat: Int(4, 200),
    /** Identical messages from one sender inside the window before they count as spam. */
    maxDuplicates: Int(2, 50),
    /** Messages from one sender inside the window before they count as flood. */
    maxMessages: Int(5, 500),
    windowSeconds: Int(5, 600),
  }),
  /** Extra character substitutions, such as `{ "9": "g" }`. */
  substitutions: Schema.Record(Text(2), Text(2)),
  customEntries: List(ModerationEntry, 2000),
  /** Built-in entries switched off. */
  removedEntries: List(Text(80), 2000),
  /** Exceptions: words or phrases that are never flagged. */
  allowedWords: List(Text(120), 2000),
  /** Absent means `DEFAULT_EMOJI_SETTINGS`. */
  emoji: Schema.optionalKey(EmojiSettings),
});
export type ModerationSettings = typeof ModerationSettings.Type;

export const DEFAULT_MODERATION_SETTINGS: ModerationSettings = {
  enabled: true,
  mode: "balanced",
  customActions: { mild: "allow", insult: "censor", harassment: "block" },
  disabledCategories: [],
  regions: ["mx", "ar", "co", "es", "cl", "pe"],
  neutralName: "Usuario moderado",
  tts: { badName: "neutral", blockMild: true },
  limits: { maxRepeat: 30, maxDuplicates: 5, maxMessages: 30, windowSeconds: 30 },
  substitutions: {},
  customEntries: [],
  removedEntries: [],
  allowedWords: [],
  emoji: DEFAULT_EMOJI_SETTINGS,
};

export const ModerationVerdict = Schema.Struct({
  allowed: Schema.Boolean,
  /** Text safe to display. Empty when blocked. */
  display: Schema.String,
  /** Text safe to speak. Empty when it must not be spoken. */
  tts: Schema.String,
  categories: Schema.Array(ModerationCategory),
  severity: ModerationSeverity,
  reason: Schema.String,
  action: ModerationAction,
  /** Matched rule. Opaque for the minors category. */
  rule: Schema.String,
});
export type ModerationVerdict = typeof ModerationVerdict.Type;

export const ModerationLogEntry = Schema.Struct({
  id: Schema.String,
  timestamp: Schema.Finite,
  contentType: ModerationContentType,
  categories: Schema.Array(ModerationCategory),
  severity: ModerationSeverity,
  rule: Schema.String,
  reason: Schema.String,
  action: ModerationAction,
  tts: Schema.Literals(["allowed", "blocked", "neutral", "removed"]),
  result: Schema.String,
  /** Original text, kept in memory only for lower severities. */
  content: Schema.optionalKey(Schema.String),
  canUndo: Schema.Boolean,
  undone: Schema.optionalKey(Schema.Boolean),
});
export type ModerationLogEntry = typeof ModerationLogEntry.Type;

/** Published in the multichat status. Never carries content. */
export const ModerationStatus = Schema.Struct({
  total: Schema.Finite,
  lastAlert: Schema.optionalKey(
    Schema.Struct({
      id: Schema.String,
      timestamp: Schema.Finite,
      severity: ModerationSeverity,
      category: ModerationCategory,
    }),
  ),
});
export type ModerationStatus = typeof ModerationStatus.Type;

export const ModerationDictionaryEntry = Schema.Struct({
  ...ModerationEntry.fields,
  builtin: Schema.Boolean,
  active: Schema.Boolean,
  locked: Schema.Boolean,
  matches: Schema.Finite,
});
export type ModerationDictionaryEntry = typeof ModerationDictionaryEntry.Type;

export const ModerationState = Schema.Struct({
  settings: ModerationSettings,
  dictionaryVersion: Schema.String,
  locked: Schema.Array(ModerationCategory),
  entries: Schema.Array(ModerationDictionaryEntry),
  log: Schema.Array(ModerationLogEntry),
});
export type ModerationState = typeof ModerationState.Type;

/** Body of `POST /api/moderation/check`. */
export const ModerationCheckRequest = Schema.Struct({
  text: Schema.String.check(Schema.isMaxLength(2000)),
  contentType: Schema.optionalKey(ModerationContentType),
});
export type ModerationCheckRequest = typeof ModerationCheckRequest.Type;

/** Body of `POST /api/moderation/import`. */
export const ModerationImport = Schema.Struct({
  version: Schema.optionalKey(Schema.String),
  entries: List(ModerationEntry, 2000),
  allowedWords: Schema.optionalKey(List(Text(120), 2000)),
});
export type ModerationImport = typeof ModerationImport.Type;
