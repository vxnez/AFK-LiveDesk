/**
 * What a text-to-speech engine should say for a viewer's name, a chat message or a mention.
 *
 * A nickname is shown exactly as typed in chat, alerts and rankings. Spoken aloud, decorative
 * characters, stylised Unicode alphabets ("fancy fonts"), emoji and non-Latin scripts make the
 * synthesizer stutter or read long strings of symbols. Everything spoken goes through the helpers
 * in this module: names and `@mentions` end up as readable Latin letters and digits, and the rest
 * is dropped before it reaches Piper or the browser voice.
 */

/**
 * One emoji as a whole sequence: a pictograph with an optional modifier or variation selector,
 * ZWJ-joined pictographs, a pair of regional indicators (flags), or a keycap. Matching it as a
 * single token keeps its joiners and selectors together, so `1️⃣` is removed as one emoji instead
 * of leaving a stray `1`.
 */
const EMOJI = String.raw`(?:\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?(?:\u200D\p{Extended_Pictographic}(?:\p{Emoji_Modifier}|[\uFE0E\uFE0F])?)*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)`;

const EMOJI_SEQUENCE = new RegExp(EMOJI, "gu");

/**
 * Stylised Latin letters that Unicode's NFKD normalization does *not* decompose, mostly the
 * "small capitals" used by fancy-font generators (`ᴠᴀᴀɴ`, `ꜱᴀᴍ`). They are mapped to their
 * lowercase counterparts so the name reads in the same case it was written.
 */
const SMALL_CAPITALS: Readonly<Record<string, string>> = {
  ᴀ: "a",
  ʙ: "b",
  ᴄ: "c",
  ᴅ: "d",
  ᴇ: "e",
  ꜰ: "f",
  ɢ: "g",
  ʜ: "h",
  ɪ: "i",
  ᴊ: "j",
  ᴋ: "k",
  ʟ: "l",
  ᴍ: "m",
  ɴ: "n",
  ᴏ: "o",
  ᴘ: "p",
  ꞯ: "q",
  ʀ: "r",
  ꜱ: "s",
  ᴛ: "t",
  ᴜ: "u",
  ᴠ: "v",
  ᴡ: "w",
  ʏ: "y",
  ᴢ: "z",
};

const SMALL_CAPITAL_ANY = new RegExp(`[${Object.keys(SMALL_CAPITALS).join("")}]`, "gu");

/** Latin letters Spanish needs (accents and `ñ` included), in both cases. */
const LETTERS = "A-Za-zÁÉÍÓÚÜÑáéíóúüñ";

/** Characters that survive in a spoken name: readable letters, digits and spaces. */
const NICKNAME_CHARS = new RegExp(`[${LETTERS}0-9\\s]`, "gu");

/**
 * Characters that survive in a spoken sentence: readable letters and digits, printable ASCII
 * (rule templates use `/`, `|`, `#`, `=` as separators, and dropping them would mangle the
 * sentence), Spanish inverted marks, dashes and typographic quotes. Decorative symbols such as
 * `★` or `꧁`, emoji and non-Latin scripts are removed.
 */
const MESSAGE_CHARS = new RegExp(`[\\x20-\\x7E${LETTERS}¿¡—–…“”‘’]`, "gu");

/**
 * Decorative ASCII that has no place in speech: isolated underscores, backticks, carets, tildes
 * and backslashes. Printable ASCII used by rule templates (`/`, `|`, `#`, `=`) is kept.
 */
const DECORATIVE_ASCII = /[_`^~\\]/gu;

/**
 * Turns fancy fonts and decorated text into plain Latin:
 *
 * 1. drops emoji sequences first, so a keycap or a family emoji can't leave a digit behind;
 * 2. applies NFKD, which maps mathematical/fullwidth/enclosed alphabets (`𝕵`, `ｖ`, `Ⓢ`) to ASCII;
 * 3. restores the small capitals NFKD ignores;
 * 4. recomposes Spanish accents (`é`, `ñ`, `ü`) and removes any diacritic that has no precomposed
 *    letter form (stray combining marks, zalgo, Arabic harakat, etc.).
 */
const normalizeSpoken = (text: string): string =>
  text
    .replace(EMOJI_SEQUENCE, " ")
    .normalize("NFKD")
    .replace(SMALL_CAPITAL_ANY, (char) => SMALL_CAPITALS[char] ?? char)
    .normalize("NFC")
    .replace(/\p{M}+/gu, "");

/** Collapses runs of whitespace and trims. */
const collapse = (text: string): string => text.replace(/\s+/gu, " ").trim();

/**
 * Long numeric tails (the `1257378` TikTok appends to display names) are read digit by digit and
 * turn a greeting into a phone number. Runs of five digits or more keep only their first three;
 * short runs — years, "2026", "K1ng" — stay untouched so real names keep reading naturally.
 */
const LONG_DIGIT_RUN = /\d{5,}/gu;
const capDigitRuns = (text: string): string => text.replace(LONG_DIGIT_RUN, (run) => run.slice(0, 3));

/**
 * Expressive letter repetition (`holaaaaaaa`, `NOOOO`) makes the synthesizer drag each letter out.
 * Three or more of the same letter collapse to two, which Piper reads as a natural, slightly
 * stretched vowel instead of a stutter. Letters only: `!!!` is sentence punctuation and is
 * handled separately by the message sanitizer.
 */
const LETTER_SPAM = new RegExp(`([${LETTERS}])\\1{2,}`, "giu");
const collapseLetterSpam = (text: string): string => text.replace(LETTER_SPAM, "$1$1");

/**
 * Short Spanish readings for a normal emoji. Piper cannot pronounce the glyph, so a lone emoji
 * is spoken as a word. Unknown sequences stay silent instead of being read as code points.
 */
const SPOKEN_EMOJI: Readonly<Record<string, string>> = {
  "❤": "corazón",
  "❤️": "corazón",
  "😂": "risa",
  "🤣": "risa",
  "😊": "sonrisa",
  "😁": "sonrisa",
  "😍": "enamorado",
  "👍": "bien",
  "👎": "mal",
  "🔥": "fuego",
  "🎉": "fiesta",
  "👏": "aplausos",
  "🙏": "gracias",
  "😭": "llanto",
  "😢": "triste",
  "😡": "enojo",
  "😎": "genial",
  "💀": "calavera",
  "✨": "brillo",
  "💯": "cien",
  "🎵": "música",
  "🎮": "juego",
  "🌹": "rosa",
  "🎁": "regalo",
  "🥰": "cariño",
  "😘": "beso",
  "😉": "guiño",
  "🤔": "pensando",
  "🙌": "celebración",
  "💪": "fuerza",
  "👀": "ojos",
  "🤝": "saludo",
};

const emojiKey = (sequence: string): string => sequence.replace(/[\uFE0E\uFE0F]|\p{Emoji_Modifier}/gu, "");

const spokenEmoji = (sequence: string): string =>
  SPOKEN_EMOJI[sequence] ?? SPOKEN_EMOJI[emojiKey(sequence)] ?? "";

/** Words that must not be spoken, even when the chat message itself stays visible. */
const RESTRICTED_SPEECH = new Set(
  [
    "puta",
    "puto",
    "putas",
    "putos",
    "mierda",
    "pendejo",
    "pendeja",
    "pendejos",
    "cabron",
    "cabrona",
    "cabrones",
    "verga",
    "vergas",
    "pito",
    "coño",
    "joder",
    "jodido",
    "jodida",
    "chingar",
    "chinga",
    "chingada",
    "chingado",
    "mamada",
    "mamadas",
    "culero",
    "culera",
    "culo",
    "pinche",
    "pendeja",
    "maricon",
    "maricón",
    "marica",
    "fuck",
    "fucking",
    "shit",
    "bitch",
    "asshole",
    "dick",
    "pussy",
    "slut",
    "whore",
    "nigger",
    "nigga",
    "faggot",
  ].map((word) => foldSpeechToken(word)),
);

const LEET: Readonly<Record<string, string>> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "@": "a",
  $: "s",
};

/** Fold a token for restricted-word checks. Doubled letters collapse so `puuuta` still matches. */
function foldSpeechToken(token: string): string {
  return token
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[013457@$]/gu, (char) => LEET[char] ?? char)
    .replace(/[^a-zñ]/gu, "")
    .replace(/(.)\1+/gu, "$1");
}

const isRestrictedToken = (token: string): boolean => {
  const folded = foldSpeechToken(token);
  return folded.length > 0 && RESTRICTED_SPEECH.has(folded);
};

/** Drop restricted words from speech and keep the rest of the sentence. */
export const stripRestrictedSpeech = (text: string): string =>
  collapse(
    text
      .split(" ")
      .filter((token) => token.length > 0 && !isRestrictedToken(token))
      .join(" "),
  );

/**
 * Spam is a long emoji run, a message that is mostly emoji, or the same short pattern repeated.
 * A sentence with one or two emoji is normal use and is not spam.
 */
export const isTtsSpeechSpam = (text: string): boolean => {
  const matches = text.match(EMOJI_SEQUENCE) ?? [];
  if (matches.length >= 5) return true;
  let run = 1;
  for (let index = 1; index < matches.length; index += 1) {
    run = emojiKey(matches[index] ?? "") === emojiKey(matches[index - 1] ?? "") ? run + 1 : 1;
    if (run >= 4) return true;
  }
  const letters = text.replace(EMOJI_SEQUENCE, "").match(/\p{L}/gu)?.length ?? 0;
  if (matches.length >= 3 && letters < 4) return true;
  const compact = text.replace(/\s+/gu, "").toLowerCase();
  if (/^(.{1,8})\1{3,}$/u.test(compact)) return true;
  const tokens = text
    .toLowerCase()
    .split(/\s+/u)
    .filter((token) => token.length > 0);
  return tokens.length >= 4 && tokens.every((token) => token === tokens[0]);
};

const replaceSpokenEmoji = (text: string): string =>
  text.replace(EMOJI_SEQUENCE, (sequence) => {
    const word = spokenEmoji(sequence);
    return word === "" ? " " : ` ${word} `;
  });

/** Only the readable characters of a name, with single spaces. Empty when nothing is left. */
const speakableNickname = (text: string): string =>
  stripRestrictedSpeech(
    collapseLetterSpam(capDigitRuns(collapse((normalizeSpoken(text).match(NICKNAME_CHARS) ?? []).join("")))),
  );

/** A name that never leaves the synthesizer without anything to say. */
const mentioned = (token: string): string => {
  // Keep trailing punctuation outside the name: "@Ana," reads as "Ana,".
  const trailing = token.match(/[.,!?;:]+$/u)?.[0] ?? "";
  const body = trailing === "" ? token : token.slice(0, -trailing.length);
  return `${speakableNickname(body) || "alguien"}${trailing}`;
};

/**
 * A mention is `@` followed by a run of non-space characters, as long as the `@` isn't part of a
 * word (so an email address isn't rewritten as a mention).
 */
const MENTION = /(?<![\p{L}\p{N}_])@([^\s@]+)/gu;

/**
 * The `{nickname}` value for a speak step. Stylised Unicode letters are normalized to readable
 * Latin, emoji and decorative symbols are omitted, and only letters, digits and single spaces
 * remain. Long numeric tails are capped to three digits and runs of repeated letters are
 * collapsed so the name reads like a person, not like a spam filter. When nothing is left (a
 * nickname made only of symbols/emoji, or a handle in another script), it falls back to the
 * sanitized username and then to "Alguien", so the sentence never starts with a bare " dice:" and
 * the synthesizer never receives numbers or code points.
 */
export const sanitizeTtsNickname = (nickname: string, fallbackUsername = ""): string =>
  speakableNickname(nickname) || speakableNickname(fallbackUsername) || "Alguien";

/**
 * Rewrites every `@mention` in a sentence with the same sanitizer used for nicknames, so
 * `@꧁_K1ng_★꧂` is spoken as `K1ng` rather than as decorative symbols or code points. Mentions
 * that clean down to nothing become "alguien".
 */
const replaceMentions = (text: string): string =>
  text.replace(MENTION, (_whole, token: string) => mentioned(token));

export const sanitizeTtsMentions = (text: string): string => {
  // Mentions are replaced on the raw text, before emoji removal, so a mention made only of emoji
  // (`@👻🔥`) is still seen as a mention and becomes "alguien" instead of a bare "@".
  return normalizeSpoken(replaceMentions(text));
};

/**
 * Keeps words apart across line breaks and tabs, and folds Latin accents Spanish doesn't use
 * (`è`, `ç`, `ã`) to their base letter. `MESSAGE_CHARS` would otherwise delete both.
 */
const foldMessageChars = (text: string): string =>
  text
    .replace(/\s+/gu, " ")
    .replace(/(?![ÁÉÍÓÚÜÑáéíóúüñ])\p{Script=Latin}/gu, (char) =>
      char.normalize("NFD").replace(/\p{M}+/gu, ""),
    );

/**
 * The text of a speak step. Applies the nickname/mention normalization to the whole sentence,
 * drops emoji and decorative symbols, keeps basic punctuation and collapses repeated marks
 * (`!!!` → `!`) and letter spam (`holaaaaaaa` → `holaa`). The result is deterministic so a rule's
 * `{comment}` is read exactly like the sender's nickname and any `@mention` inside it.
 */
export const sanitizeTtsMessage = (text: string): string => {
  if (isTtsSpeechSpam(text)) return "";
  // Mentions first, then a normal emoji becomes a spoken word. Spam never reaches this point.
  const prepared = foldMessageChars(normalizeSpoken(replaceSpokenEmoji(replaceMentions(text))));
  return stripRestrictedSpeech(
    collapse((prepared.replace(DECORATIVE_ASCII, " ").match(MESSAGE_CHARS) ?? []).join(""))
      .replace(LETTER_SPAM, "$1$1")
      .replace(/([.,!?;:])\1+/gu, "$1")
      .replace(/¿{2,}/gu, "¿")
      .replace(/¡{2,}/gu, "¡"),
  );
};
