/**
 * Emoji recognition, classification and speech. Works on whole grapheme clusters of the raw
 * text, before normalization can split joiners.
 */
import type { EmojiSettings } from "@afklivedesk/contracts";
import { EMOJI_NAMES } from "./emojiNames.ts";

export type EmojiClass =
  | "neutral"
  | "positive"
  | "negative"
  | "humor"
  | "reaction"
  | "sexual"
  | "vulgar"
  | "offensive"
  | "discriminatory"
  | "violent"
  | "threatening"
  | "ambiguous"
  | "harassment";

export interface EmojiToken {
  readonly raw: string;
  /** Without skin tone or variation selector. */
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

const segmenter = new Intl.Segmenter("es", { granularity: "grapheme" });
const IS_EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u;
const NOT_EMOJI = /^[©®™‼⁉↔-↙↩↪▪▫▶◀◻-◾〰〽\u{1f150}-\u{1f189}]/u;

export const emojiKey = (raw: string): string => raw.replace(/[\ufe0e\ufe0f]|\p{Emoji_Modifier}/gu, "");

export const findEmoji = (text: string): Array<EmojiToken> => {
  if (!/[\u0080-\uffff]/.test(text)) return [];
  const out: Array<EmojiToken> = [];
  for (const { segment, index } of segmenter.segment(text)) {
    if (segment.length === 1 && segment.charCodeAt(0) < 128) continue;
    if (!IS_EMOJI.test(segment)) continue;
    if (NOT_EMOJI.test(segment) && !segment.includes("\ufe0f")) continue;
    if (/^[\u{1f150}-\u{1f189}]/u.test(segment)) continue;
    out.push({ raw: segment, key: emojiKey(segment), start: index, end: index + segment.length });
  }
  return out;
};

const keysOf = (list: string): Array<string> => findEmoji(list).map((e) => e.key);

const CLASSES = new Map<string, EmojiClass>();
const assign = (cls: EmojiClass, list: string) => {
  for (const k of keysOf(list)) CLASSES.set(k, cls);
};
assign("positive", "😀😃😄😁😊🥰😍😘❤🧡💛💚💙💜🖤🤍💖💗💕👍👏🙏🎉🥳🤗✨💯🙌💪🌹🎁");
assign("negative", "😢😭😞😔😡😠🤬😤👎💔😒😩😫");
assign("humor", "😂🤣😆😹💀😅😝😜🤪");
assign("reaction", "😮😱😲😳🤯👀🙄😬🤦🤷🔥");
assign("ambiguous", "🍆🍑🍌🌭💦👅🥒🍒🥵😏🫦👉👌");
assign("sexual", "🔞");
assign("vulgar", "💩");
assign("offensive", "🖕");
assign("violent", "🔪🔫💣🩸🪓");
assign("harassment", "🤡🤮");

const SEXUAL_COMBOS = [
  "🍆💦",
  "💦🍆",
  "🍑💦",
  "💦🍑",
  "🍆🍑",
  "🍑🍆",
  "👉👌",
  "👌👈",
  "👅🍆",
  "🍆👅",
  "👅🍑",
  "🍑👅",
  "👅💦",
  "💦👅",
  "🥵🍆",
  "🥵🍑",
  "🥵💦",
  "🍌💦",
  "🌭💦",
  "🥒💦",
  "🍒👅",
  "👅🍒",
  "🫦👅",
  "🍌👅",
  "👅🍌",
].map(keysOf);
const THREAT_COMBOS = [
  "🔪🩸",
  "🔫🩸",
  "👉🔪",
  "👉🔫",
  "🫵🔪",
  "🫵🔫",
  "🔪🫵",
  "🔫🫵",
  "💣💥",
  "🔪😈",
  "😈🔪",
].map(keysOf);
const HARASS_COMBOS = ["🫵😂", "👉😂", "🫵🤡", "👉🤡", "🫵🤮", "👉🤮", "🫵💩", "👉💩"].map(keysOf);
const HATE_COMBOS = ["🐒👉", "👉🐒", "🦍👉", "👉🦍"].map(keysOf);

const SEXUAL_CONTEXT =
  /\b(cama|desnud\w*|privad\w*|dm|md|solos|solas|rico|rica|caliente|chupar|lamer|meter|noche|cuerpo|pack|fotos?|sexy|sex|hot|bed|naked|private|quiero tu|dame tu|ensename)\b/;
const TARGET_CONTEXT = /\b(tu|te|ti|eres|estas|usted|you|your|u|ur)\b/;
const THREAT_CONTEXT =
  /\b(cuidate|te espero|vas a ver|te busco|ya veras|watch out|youre next|te toca|te encuentro)\b/;
const HATE_CONTEXT =
  /\b(negr[oa]s?|indi[oa]s?|judi[oa]s?|gays?|trans|gord[oa]s?|musulman\w*|inmigrantes?|monkey)\b/;

export interface EmojiFinding {
  readonly id: string;
  readonly cls: EmojiClass;
  readonly severity: number;
  readonly label: string;
  /** Offsets in the analyzed text. Empty means the whole text. */
  readonly spans: ReadonlyArray<number>;
}

const hasCombo = (keys: ReadonlyArray<string>, combos: ReadonlyArray<ReadonlyArray<string>>): boolean =>
  combos.some((combo) => keys.some((_, i) => combo.every((k, j) => keys[i + j] === k)));

export const classifyEmoji = (key: string): EmojiClass => CLASSES.get(key) ?? "neutral";

/** Longest run of consecutive emoji. */
const runsOf = (text: string, tokens: ReadonlyArray<EmojiToken>): Array<Array<EmojiToken>> => {
  const runs: Array<Array<EmojiToken>> = [];
  let prev: EmojiToken | undefined;
  for (const t of tokens) {
    if (prev && /^[\s,.·_-]{0,2}$/.test(text.slice(prev.end, t.start))) runs.at(-1)!.push(t);
    else runs.push([t]);
    prev = t;
  }
  return runs;
};

const letterCount = (text: string): number => (text.match(/[\p{L}\p{N}]/gu) ?? []).length;

export const judgeEmoji = (
  text: string,
  folded: string,
  settings: EmojiSettings,
  spam: boolean,
): Array<EmojiFinding> => {
  const tokens = findEmoji(text);
  if (tokens.length === 0) return [];
  const out: Array<EmojiFinding> = [];
  const add = (id: string, cls: EmojiClass, severity: number, label: string, spans: Array<number> = []) =>
    out.push({ id, cls, severity, label, spans });
  const keys = tokens.map((t) => t.key);
  // Repeats inside a combo don't hide it.
  const compact = keys.filter((k, i) => k !== keys[i - 1]);
  const of = (cls: EmojiClass) => tokens.filter((t) => classifyEmoji(t.key) === cls);
  const spans = (list: ReadonlyArray<EmojiToken>) => list.map((t) => t.start);
  const ctx = settings.contextual;
  const targeted = ctx && TARGET_CONTEXT.test(folded);

  const blocked = new Set(settings.blocked.map(emojiKey));
  const hit = tokens.filter((t) => blocked.has(t.key));
  if (hit.length > 0) add("e1", "offensive", 3, "Emoji bloqueado", spans(hit));

  if (settings.sexual) {
    const explicit = of("sexual");
    const ambiguous = of("ambiguous");
    if (hasCombo(compact, SEXUAL_COMBOS)) add("e2", "sexual", 3, "Combinación sexual de emojis");
    else if (
      ctx &&
      ambiguous.some((t) => /[🍆🍑🍌🌭💦👅🥒🍒🥵🫦]/u.test(t.key)) &&
      SEXUAL_CONTEXT.test(folded)
    )
      add("e3", "sexual", 3, "Emoji con contexto sexual");
    else if (explicit.length > 0) add("e4", "sexual", 2, "Emoji para adultos", spans(explicit));
  }
  if (settings.offensive) {
    const rude = of("offensive");
    if (rude.length > 0) add("e5", "offensive", targeted ? 3 : 2, "Gesto ofensivo", spans(rude));
    if (hasCombo(compact, THREAT_COMBOS) || (ctx && of("violent").length > 0 && THREAT_CONTEXT.test(folded)))
      add("e6", "threatening", 4, "Amenaza con emojis");
    if (
      hasCombo(compact, HATE_COMBOS) ||
      (ctx && HATE_CONTEXT.test(folded) && keys.some((k) => /[🐒🐵🦍🐷💩🤮🤡]/u.test(k)))
    )
      add("e7", "discriminatory", 4, "Discriminación con emojis");
    const mock = [...of("harassment"), ...of("vulgar")];
    if (hasCombo(compact, HARASS_COMBOS) || (targeted && mock.length >= 2))
      add("e8", "harassment", 2, "Burla con emojis", spans(mock.length > 0 ? mock : tokens));
  }
  if (spam && settings.antiSpam) {
    const { maxPerComment, maxConsecutive, maxDistinct } = settings.limits;
    let longest = 0;
    let run = 0;
    keys.forEach((k, i) => {
      run = k === keys[i - 1] ? run + 1 : 1;
      longest = Math.max(longest, run);
    });
    if (
      keys.length > maxPerComment ||
      longest > Math.max(maxConsecutive * 3, 30) ||
      new Set(keys).size > maxDistinct * 3
    )
      add("e9", "neutral", 3, "Exceso de emojis");
  }
  return out;
};

/** Removes the emoji at the given offsets. */
export const dropEmoji = (text: string, spans: ReadonlySet<number>): string => {
  let out = "";
  let last = 0;
  for (const t of findEmoji(text)) {
    if (!spans.has(t.start)) continue;
    out += text.slice(last, t.start);
    last = t.end;
  }
  return (out + text.slice(last)).replace(/ {2,}/g, " ").trim();
};

export const stripEmoji = (text: string): string => {
  const tokens = findEmoji(text);
  if (tokens.length === 0) return text;
  let out = "";
  let last = 0;
  for (const t of tokens) {
    out += `${text.slice(last, t.start)} `;
    last = t.end;
  }
  return out + text.slice(last);
};

const SILENT = new Set<EmojiClass>(["sexual", "offensive", "violent", "threatening", "discriminatory"]);

const nameOf = (key: string, s: EmojiSettings, custom: Map<string, string>): string => {
  const cls = classifyEmoji(key);
  if (SILENT.has(cls)) return "";
  if (s.blocked.some((e) => emojiKey(e) === key) || s.muted.some((e) => emojiKey(e) === key)) return "";
  const listed = s.allowed.some((e) => emojiKey(e) === key);
  if (s.onlyAllowed && !listed) return "";
  if (cls === "ambiguous" && !s.readAmbiguous && !listed) return "";
  return custom.get(key) ?? EMOJI_NAMES.get(key) ?? "";
};

const joinNames = (names: ReadonlyArray<string>): string => {
  if (names.length < 2) return names[0] ?? "";
  const last = names.at(-1)!;
  return `${names.slice(0, -1).join(", ")} ${/^h?i(?![ae])/i.test(last) ? "e" : "y"} ${last}`;
};
const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

/**
 * Replaces emoji with natural Spanish. `clean` sanitizes the surrounding text.
 * Returns "" when the whole comment should stay silent.
 */
export const emojiToSpeech = (
  text: string,
  s: EmojiSettings,
  clean: (text: string) => string,
  mute = false,
): string => {
  const tokens = findEmoji(text);
  if (tokens.length === 0) return clean(text);
  const plain = clean(stripEmoji(text));
  if (!s.read || mute) return plain;
  const { limits } = s;
  const runs = runsOf(text, tokens);
  const longest = Math.max(...runs.map((r) => r.length));
  const distinct = new Set(tokens.map((t) => t.key)).size;
  const letters = letterCount(plain);
  const concentration = (tokens.length * 100) / (tokens.length + letters);
  const long =
    s.antiSpam &&
    (longest > limits.maxSequence || distinct > limits.maxDistinct || tokens.length > limits.maxPerComment);
  if (long && s.longSequence === "block") return "";
  if (long && s.longSequence === "skip") return plain;
  const saturated =
    s.antiSpam && concentration >= limits.concentration && tokens.length > limits.maxConsecutive;
  let budget = long || saturated ? Math.min(2, limits.maxReadings) : limits.maxReadings;
  let chars = limits.maxSpokenChars;
  const custom = new Map(Object.entries(s.names).map(([k, v]) => [emojiKey(k), v]));
  const said = new Set<string>();

  let out = "";
  let last = 0;
  let afterEmoji = false;
  const pushText = (part: string) => {
    const t = clean(part);
    if (!t) return;
    out += out ? `${afterEmoji && !/[.!?]$/.test(out) ? "." : ""} ${t}` : t;
    afterEmoji = false;
  };
  for (const run of runs) {
    pushText(text.slice(last, run[0]!.start));
    last = run.at(-1)!.end;
    const names: Array<string> = [];
    for (const t of run) {
      if (budget <= 0) break;
      if (s.antiSpam && said.has(t.key)) continue;
      const name = nameOf(t.key, s, custom);
      if (!name || name.length > chars) continue;
      said.add(t.key);
      names.push(name);
      budget--;
      chars -= name.length;
    }
    if (names.length === 0) continue;
    const phrase = capital(joinNames(names));
    out = out ? `${out.replace(/[,;:]$/, "")}${/[.!?]$/.test(out) ? "" : "."} ${phrase}` : phrase;
    afterEmoji = true;
  }
  pushText(text.slice(last));
  return afterEmoji && /[.!?] /.test(out) ? `${out}.` : out;
};

/** Per-sender emoji budget across messages. */
export class EmojiRate {
  readonly #senders = new Map<string, Array<{ at: number; count: number; sig: string }>>();

  /** True when this sender's emoji may still be read. */
  allow(sender: string, text: string, s: EmojiSettings, now: number): boolean {
    const tokens = findEmoji(text);
    if (!sender || !s.antiSpam || tokens.length === 0) return true;
    const since = now - s.limits.windowSeconds * 1000;
    const sig = [...new Set(tokens.map((t) => t.key))].sort().join("");
    const past = (this.#senders.get(sender) ?? []).filter((p) => p.at > since);
    const total = past.reduce((n, p) => n + p.count, 0);
    const similar = past.filter(
      (p) => p.sig === sig || [...p.sig].some((c) => sig.includes(c) && p.sig.length <= sig.length + 4),
    ).length;
    const same = past.filter((p) => p.sig === sig).length;
    const ok =
      total + tokens.length <= s.limits.maxPerUser + (past.length === 0 ? tokens.length : 0) &&
      past.length < 8 &&
      same < 3 &&
      similar < 5;
    past.push({ at: now, count: tokens.length, sig });
    this.#senders.delete(sender);
    this.#senders.set(sender, past.slice(-30));
    if (this.#senders.size > 2000) this.#senders.delete(this.#senders.keys().next().value!);
    return ok;
  }
}
