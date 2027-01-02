/**
 * Text normalization shared by moderation, display and speech. Every function returns a new
 * string; the original is never rewritten.
 */
import { UTS39_GROUPS } from "./confusables.ts";

const pairs = (from: string, to: string): Record<string, string> =>
  Object.fromEntries([...from].map((char, i) => [char, to[i]!]));

const LATIN = "abcdefghijklmnopqrstuvwxyz";

/** Stylised Latin letters NFKC leaves alone. They are always decorative. */
const STYLED: Readonly<Record<string, string>> = {
  ...pairs("ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ", LATIN.replace("q", "").replace("x", "")),
  ...pairs("ǫꞯɑɡɩı", "qqagii"),
};

/** Latin letters with strokes or ligatures, folded for analysis only. */
const EXTENDED: Readonly<Record<string, string>> = {
  ...pairs("øłđħŧƀɨʉƶȼɇɍɏ", "oldhtbiuzcery"),
  ß: "ss",
  æ: "ae",
  œ: "oe",
};

const UTS39: Record<string, string> = {};
for (const [target, chars] of Object.entries(UTS39_GROUPS)) for (const c of chars) UTS39[c] = target;

/** How decorative names usually read Cyrillic and Greek letters. Takes priority over UTS #39. */
const LOOKALIKES: Readonly<Record<string, string>> = {
  ...pairs("авекмнорстухіјѕԁԛԝһӏпгч", "abekmhopctyxijsdqwhlnru"),
  ...pairs("αβεικνορτυχγημωτσδλς", "abeiknoptuxynmwtsdls"),
  ...pairs("ΑΒΕΖΗΙΚΜΝΟΡΤΥΧΓΠΣΩ", "ABEZHIKMNOPTYXGPSO"),
  ...pairs("АВЕКМНОРСТУХІЈЅ", "ABEKMHOPCTYXIJS"),
};

const lookalike = (char: string): string | undefined => {
  const direct = LOOKALIKES[char];
  if (direct !== undefined) return direct;
  const lower = char.toLowerCase();
  const mapped = LOOKALIKES[lower] ?? UTS39[char] ?? UTS39[lower];
  if (mapped === undefined) return undefined;
  return lower !== char ? mapped.toUpperCase() : mapped.toLowerCase();
};

export const DEFAULT_SUBSTITUTIONS: Readonly<Record<string, string>> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "6": "g",
  "7": "t",
  "8": "b",
  "9": "g",
  "@": "a",
  $: "s",
  "!": "i",
  "|": "i",
  "€": "e",
  "+": "t",
};

export const MAX_TEXT = 2000;
const MAX_NAME = 60;

const ASCII = /^[\x20-\x7e]*$/;
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/gu;
const BIDI = /[\u202a-\u202e\u2066-\u2069]/g;
const CONTROL = /[^\P{Cc}\n\r\t]/gu;
const EMOJI =
  /(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\ufe0e\ufe0f])?(?:\u200d\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\ufe0e\ufe0f])?)*|\p{Regional_Indicator}{2}|[0-9#*]\ufe0f?\u20e3)/gu;
/** Scripts where joiners and several stacked marks are part of normal writing. */
const JOINING =
  /[\p{Script=Arabic}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Syriac}\p{Script=Myanmar}\p{Script=Khmer}]/u;
const SUPPORTED =
  /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Myanmar}\p{Script=Khmer}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Bopomofo}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Ethiopic}]/u;
const ALPHABETIC = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}]/u;

const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

/** Enclosed letters without a compatibility mapping. */
const enclosed = (code: number): string | undefined => {
  for (const start of [0x1f150, 0x1f170, 0x1f1e6])
    if (code >= start && code < start + 26) return String.fromCharCode(65 + code - start);
  return undefined;
};

const mapEnclosed = (text: string, flags: boolean): string =>
  text.replace(/[\u{1f150}-\u{1f1ff}]/gu, (c) => {
    const code = c.codePointAt(0)!;
    return code >= 0x1f1e6 && !flags ? c : (enclosed(code) ?? c);
  });

/** Lowercase, accent-free text with lookalikes folded. `ñ` survives so `coño` and `cono` differ. */
export const fold = (text: string): string => {
  if (ASCII.test(text)) return text.toLowerCase();
  let out = "";
  const clean = mapEnclosed(text.replace(INVISIBLE, "").replace(CONTROL, ""), true).normalize("NFC");
  for (const original of clean) {
    const char = original.toLowerCase();
    if (char.charCodeAt(0) < 128 || char === "ñ") {
      out += char;
      continue;
    }
    const mapped = STYLED[char] ?? EXTENDED[char] ?? lookalike(original);
    if (mapped !== undefined) {
      out += mapped.toLowerCase();
      continue;
    }
    for (const part of char
      .normalize("NFKD")
      .replace(/\p{M}+/gu, "")
      .toLowerCase())
      out += (STYLED[part] ?? EXTENDED[part] ?? lookalike(part) ?? part).toLowerCase();
  }
  return out.replace(/[‘’ʼ`´]/g, "'").replace(/[\u2010-\u2015\u2212]/g, "-");
};

export const squeeze = (word: string): string => word.replace(/(.)\1+/g, "$1");

/** Rough Spanish/English sound-alike key. */
export const phonetic = (word: string): string =>
  squeeze(
    word
      .replace(/ph/g, "f")
      .replace(/qu|ck|q/g, "k")
      .replace(/c(?=[ei])/g, "s")
      .replace(/c(?!h)/g, "k")
      .replace(/g(?=[ei])/g, "j")
      .replace(/x/g, "j")
      .replace(/z/g, "s")
      .replace(/v|w/g, "b")
      .replace(/y/g, "i")
      .replace(/(?<!c)h/g, ""),
  );

export interface Token {
  readonly raw: string;
  readonly word: string;
  /** Index of the whitespace-separated chunk this token came from. */
  readonly chunk: number;
  readonly evaded: boolean;
}

const EDGE = /^[^a-z0-9ñ@$]+|[^a-z0-9ñ$]+$/g;

export const tokenize = (
  text: string,
  substitutions: Readonly<Record<string, string>>,
): { chunks: Array<string>; tokens: Array<Token> } => {
  const chunks = text.split(/\s+/u).filter(Boolean);
  const tokens: Array<Token> = [];
  const substitute = (value: string) => [...value].map((c) => substitutions[c] ?? c).join("");
  chunks.forEach((chunk, index) => {
    const core = fold(chunk).replace(EDGE, "");
    if (!core) return;
    const hasLetter = /[a-zñ]/.test(core);
    // `p.e.n.d.e.j.o` and `pen-dejo` read as one word.
    const parts = core.split(/[^a-z0-9ñ@$!|+€]+/).filter(Boolean);
    const push = (part: string, evaded: boolean) => {
      const letters = /[a-zñ]/.test(part);
      const word = letters ? substitute(part).replace(/[^a-z0-9ñ]/g, "") : part.replace(/[^a-z0-9]/g, "");
      if (word) tokens.push({ raw: part, word, chunk: index, evaded: evaded || (letters && word !== part) });
    };
    if (parts.length > 1 && hasLetter && parts.every((p) => p.length <= 3) && parts.join("").length >= 4) {
      push(parts.join(""), true);
      return;
    }
    for (const part of parts) push(part, false);
  });
  return { chunks, tokens };
};

/** Emoji and symbols only, without modifiers or joiners. */
export const emojiOnly = (text: string): string =>
  (
    text
      .replace(/[\p{Emoji_Modifier}\ufe0e\ufe0f\u200d]/gu, "")
      .match(/[\p{So}\p{Extended_Pictographic}卐卍࿕࿖࿗࿘]/gu) ?? []
  ).join("");

// ---- representations ----

export type TextAnomaly =
  | "zeroWidth"
  | "joiner"
  | "bidi"
  | "control"
  | "excessMarks"
  | "repeatedMarks"
  | "mixedScript"
  | "anomalous"
  | "tooLong";

export interface NormalizedText {
  readonly rawText: string;
  /** NFC. */
  readonly canonicalText: string;
  /** NFKC. */
  readonly compatibilityText: string;
  /** Case-folded, accent-free and lookalike-folded. */
  readonly moderationText: string;
  /** UTS #39 style skeleton. For comparison only, never shown. */
  readonly confusableSkeleton: string;
  readonly displayText: string;
  /** Text prepared for the speech sanitizer. */
  readonly speechText: string;
  readonly anomalies: ReadonlyArray<TextAnomaly>;
}

/** Visual skeleton after UTS #39: lookalikes share one prototype. */
export const confusableSkeleton = (text: string): string => {
  let out = "";
  for (const c of mapEnclosed(text.slice(0, MAX_TEXT), true).normalize("NFD").replace(INVISIBLE, "")) {
    if (/\p{M}/u.test(c)) continue;
    const mapped = UTS39[c] ?? STYLED[c] ?? LOOKALIKES[c] ?? c.normalize("NFKD");
    for (const p of mapped) out += UTS39[p] ?? p;
  }
  return out
    .replace(/I|\||1/g, "l")
    .replace(/0/g, "O")
    .replace(/rn/g, "m")
    .replace(/vv/g, "w")
    .normalize("NFD");
};

/** True when two different names look alike. */
export const confusable = (a: string, b: string): boolean =>
  a !== b && confusableSkeleton(a).toLowerCase() === confusableSkeleton(b).toLowerCase();

const scriptsOf = (word: string) => ({
  latin: /\p{Script=Latin}/u.test(word),
  other: /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Cherokee}\p{Script=Coptic}]/u.test(word),
});

const isMixed = (word: string): boolean => {
  const s = scriptsOf(word);
  return s.latin && s.other;
};

const WORD = /[\p{L}\p{M}\p{N}]+/gu;

const anomaliesOf = (text: string): Array<TextAnomaly> => {
  if (ASCII.test(text)) return text.length > MAX_TEXT ? ["tooLong"] : [];
  const found = new Set<TextAnomaly>();
  if (text.length > MAX_TEXT) found.add("tooLong");
  const t = text.slice(0, MAX_TEXT);
  const bare = t.replace(EMOJI, "");
  if (/[\u200b\u2060\ufeff\u00ad\u180e]|\u034f/.test(bare)) found.add("zeroWidth");
  if (/[\u200c\u200d]/.test(bare) && !JOINING.test(bare)) found.add("joiner");
  if (/[\u202a-\u202e\u2066-\u2069]/.test(t)) found.add("bidi");
  if (/[^\P{Cc}\n\r\t]/u.test(t)) found.add("control");
  if (
    /[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]{3,}/.test(bare) ||
    /\p{M}{6,}/u.test(bare)
  )
    found.add("excessMarks");
  if (/(\p{M})\1/u.test(bare)) found.add("repeatedMarks");
  if (/[\p{Co}\p{Cn}\p{Cs}]/u.test(t) || /^\p{M}/u.test(t)) found.add("anomalous");
  for (const word of t.normalize("NFKC").match(WORD) ?? [])
    if (isMixed(word)) {
      found.add("mixedScript");
      break;
    }
  return [...found];
};

/** Maps stylised letters to plain ones and leaves real scripts as written. */
const unstyle = (text: string): string => {
  let out = "";
  for (const c of mapEnclosed(text, false)) {
    const code = c.codePointAt(0)!;
    if (code < 128) out += c;
    else if (STYLED[c] !== undefined) out += STYLED[c];
    else if (c === "ª" || c === "º" || c === "…") out += c;
    else {
      const k = c.normalize("NFKC");
      if (k === c) out += c;
      else if (/^\(?[A-Za-z0-9 .,:;!?'"&@#\-_+/=]+\)?$/.test(k))
        out += k.replace(/^\(([A-Za-z0-9])\)$/, "$1");
      // Halfwidth kana and Arabic presentation forms.
      else if (/[\uff61-\uff9f\ufb50-\ufdff\ufe70-\ufefc]/.test(c)) out += k;
      else out += c;
    }
  }
  return out.normalize("NFC");
};

const unmix = (text: string, whole = false): string =>
  text.replace(WORD, (word) => {
    if (!whole && !isMixed(word)) return word;
    return [...word].map((c) => (/\p{Script=Latin}/u.test(c) ? c : (lookalike(c) ?? c))).join("");
  });

/** Drops invisible and control characters, keeping those real scripts and emoji need. */
const clean = (text: string): string => {
  if (ASCII.test(text)) return text;
  const joining = JOINING.test(text);
  const stripped = text
    .replace(CONTROL, "")
    .replace(BIDI, "")
    .replace(/[\u115f\u1160\u2800\u3164\uffa0]/g, " ")
    .replace(/(?<=[\p{Script=Latin}\p{N}])[\u200b-\u200f\u2060\ufeff\u00ad]+/gu, "")
    .replace(/[\u200b-\u200f\u2060\ufeff\u00ad]+(?=[\p{Script=Latin}])/gu, "")
    .replace(/[\u2060\ufeff\u00ad\u180e]|\u034f/g, "")
    .replace(/(\p{M})\1+/gu, "$1")
    .replace(
      /([\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff]{2})[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff]+/g,
      "$1",
    )
    .replace(/(\p{M}{5})\p{M}+/gu, "$1");
  return (joining ? stripped : stripped.replace(/\u200c/g, "")).normalize("NFC");
};

const readable = (text: string): string =>
  unmix(unstyle(clean(text))).replace(/[\u0300-\u036f\u20d0-\u20ff]/g, "");

/** Joins runs of three or more single letters: `A L A N`. */
const joinSpaced = (text: string): string =>
  text.replace(/(?<![\p{L}\p{N}])\p{Script=Latin}(?: \p{Script=Latin}){2,}(?![\p{L}\p{N}])/gu, (run) =>
    run.replace(/ /g, ""),
  );

const displayName = (raw: string): { text: string; decoded: boolean } => {
  const source = raw.slice(0, 300);
  if (/^[A-Za-z0-9]+(?:[ ._-][A-Za-z0-9]+)*$/.test(source) || /^[A-Za-z0-9._-]+$/.test(source)) {
    if (/[A-Za-z0-9]/.test(source)) {
      const joined = joinSpaced(source);
      return { text: joined.slice(0, MAX_NAME), decoded: joined !== source };
    }
  }
  const letters = mapEnclosed(source, false);
  const emoji = letters.match(EMOJI) ?? [];
  const bare = letters.replace(EMOJI, " ");
  const styled = unstyle(clean(bare));
  let text = unmix(styled)
    .replace(/[\u0300-\u036f\u20d0-\u20ff]/g, "")
    .replace(/[‘’ʼ]/g, "'");
  let kept = "";
  for (const c of text) {
    if (/[A-Za-z0-9 ._'-]/.test(c)) kept += c;
    else if (c === "ー" || c === "・") kept += c;
    else if (/\p{L}/u.test(c)) kept += SUPPORTED.test(c) ? c : " ";
    else if (/\p{N}/u.test(c)) kept += SUPPORTED.test(c) ? c : " ";
    else if (/\p{M}/u.test(c))
      kept += /\p{L}|\p{M}/u.test(kept.slice(-2)) && !ALPHABETIC.test(kept.slice(-1)) ? c : "";
    else if (/[\u200c\u200d]/.test(c)) kept += JOINING.test(kept.slice(-1)) ? c : "";
    else kept += " ";
  }
  text = collapse(kept);
  if (text !== collapse(styled) || styled !== clean(bare) || emoji.length > 0) {
    // Decorated names lose stray punctuation around words.
    text = text
      .split(" ")
      .map((w) => w.replace(/^[._'-]+|[._'-]+$/g, ""))
      .filter(Boolean)
      .join(" ");
  }
  text = joinSpaced(text);
  if (!/[\p{L}\p{N}]/u.test(text)) return { text: emoji.slice(0, 3).join("") || "Usuario", decoded: true };
  const chars = [...text];
  return { text: chars.length > MAX_NAME ? chars.slice(0, MAX_NAME).join("").trim() : text, decoded: true };
};

/** Prepares a sentence for speech: plain letters, no lookalikes or unknown symbols. */
export const speechSource = (text: string): string => {
  if (ASCII.test(text)) return text;
  const t = mapEnclosed(text.slice(0, MAX_TEXT), false);
  // Emoji stay so the sanitizer can still voice the known ones.
  let out = "";
  let last = 0;
  for (const m of t.matchAll(EMOJI)) {
    out += readable(t.slice(last, m.index)) + m[0];
    last = m.index + m[0].length;
  }
  out += readable(t.slice(last));
  return out.replace(
    /[^\s\x20-\x7e\p{Script=Latin}¿¡—–…“”‘’\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\p{M}]/gu,
    " ",
  );
};

/** Spoken reading of a name. Names rebuilt from decorative lettering read in lowercase. */
export const spokenName = (raw: string): string => {
  const source = raw.slice(0, 300);
  if (ASCII.test(source)) return joinSpaced(source) === source ? source : joinSpaced(source).toLowerCase();
  const bare = mapEnclosed(source, false).replace(EMOJI, " ");
  const letters = (t: string) => t.replace(/[^\p{L}\p{N}]+/gu, "");
  const plain = readable(bare);
  const spaced = collapse(plain.replace(/[^\p{L}\p{N}]+/gu, " "));
  const joined = joinSpaced(spaced);
  const latin = (joined !== spaced ? joined : plain).replace(/[øłđħŧßæœØŁĐ]/g, (c) => fold(c));
  const decoded = joined !== spaced || letters(plain) !== letters(bare.normalize("NFC"));
  return decoded ? latin.toLowerCase() : latin;
};

const cache = new Map<string, NormalizedText>();

export const normalizeText = (rawText: string, kind: "text" | "name" = "text"): NormalizedText => {
  const key = `${kind}:${rawText}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const bounded = rawText.slice(0, MAX_TEXT);
  const canonicalText = bounded.normalize("NFC");
  const compatibilityText = bounded.normalize("NFKC");
  const displayText = kind === "name" ? (rawText ? displayName(rawText).text : "") : clean(bounded);
  const moderationText =
    kind === "name"
      ? fold(displayText)
          .replace(/[^\p{L}\p{N} ]+/gu, "")
          .trim()
      : collapse(fold(bounded));
  const result: NormalizedText = {
    rawText,
    canonicalText,
    compatibilityText,
    moderationText,
    confusableSkeleton: confusableSkeleton(bounded),
    displayText,
    speechText: kind === "name" ? (rawText ? spokenName(rawText) : "") : speechSource(bounded),
    anomalies: anomaliesOf(rawText),
  };
  if (rawText.length <= 500) {
    cache.set(key, result);
    if (cache.size > 3000) cache.delete(cache.keys().next().value!);
  }
  return result;
};

/** Every distinct reading of a text that moderation must inspect. */
export const variantsOf = (n: NormalizedText, kind: "text" | "name"): Array<string> => {
  const raw = n.rawText.slice(0, MAX_TEXT);
  const out = new Set<string>([raw]);
  if (kind === "name") {
    out.add(n.displayText);
    out.add(n.speechText);
  }
  if (!ASCII.test(raw)) {
    out.add(n.canonicalText);
    out.add(n.compatibilityText);
    out.add(n.moderationText);
    out.add(n.confusableSkeleton);
    out.add(n.speechText);
    // Invisible characters used as word separators.
    if (
      n.anomalies.includes("zeroWidth") ||
      n.anomalies.includes("joiner") ||
      n.anomalies.includes("control")
    )
      out.add(raw.replace(INVISIBLE, " ").replace(CONTROL, " "));
    // Right-to-left override shows the text reversed.
    if (raw.includes("\u202e")) out.add([...raw].reverse().join(""));
    // Ambiguous lookalikes: η as e, γ as g, ν as v, ρ as p.
    const alt = raw.replace(/[ηγνυ]/g, (c) => ({ η: "e", γ: "g", ν: "v", υ: "y" })[c] ?? c);
    out.add(alt);
  }
  out.delete("");
  return [...out];
};
