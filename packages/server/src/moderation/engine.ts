/**
 * Pure moderation engine: compiled dictionaries plus context rules. It never throws to callers
 * through `Moderator`, which wraps it and fails closed.
 */
import {
  DEFAULT_EMOJI_SETTINGS,
  LOCKED_MODERATION_CATEGORIES,
  type ModerationAction,
  type ModerationCategory,
  type ModerationContentType,
  type ModerationEntry,
  type ModerationSettings,
  type ModerationVerdict,
} from "@afklivedesk/contracts";
import { dropEmoji, judgeEmoji } from "./emoji.ts";
import {
  BUILTIN_ALLOWED,
  BUILTIN_ENTRIES,
  EDUCATIONAL,
  GROUP_ATTACK,
  PROTECTED_GROUP,
} from "./dictionary.ts";
import {
  DEFAULT_SUBSTITUTIONS,
  emojiOnly,
  fold,
  MAX_TEXT,
  normalizeText,
  phonetic,
  squeeze,
  type Token,
  tokenize,
  variantsOf,
} from "./normalize.ts";
import {
  findGluedPhrase,
  findPhrase,
  GLUED_KEY,
  GLUED_MAX,
  GLUED_MIN,
  gluedReach,
  type PhraseHit,
  undecorated,
} from "./phrases.ts";

export const CATEGORY_LABELS: Readonly<Record<ModerationCategory, string>> = {
  profanity: "Groserías",
  insults: "Insultos",
  sexual: "Contenido sexual",
  hate: "Discurso de odio",
  discrimination: "Discriminación",
  threats: "Amenazas y violencia",
  harassment: "Acoso",
  bullying: "Humillación",
  doxxing: "Exposición de datos personales",
  dangerous: "Drogas, delitos y estafas",
  minors: "Protección de menores",
  spam: "Spam y provocación",
  emoji: "Emojis ofensivos",
  usernames: "Nombres de usuario",
  regional: "Expresiones regionales",
  custom: "Lista personalizada",
};

export const isLocked = (category: ModerationCategory): boolean =>
  LOCKED_MODERATION_CATEGORIES.includes(category);

export interface Match {
  readonly id: string;
  readonly category: ModerationCategory;
  readonly severity: number;
  readonly rule: string;
  /** Chunks to censor. Empty means the whole text. */
  readonly chunks: ReadonlyArray<number>;
  readonly evaded?: boolean;
  /** Offsets of emoji to remove when censoring. */
  readonly emoji?: ReadonlyArray<number>;
}

interface Compiled {
  readonly entry: ModerationEntry;
  readonly words: ReadonlyArray<string>;
  readonly prefix: ReadonlyArray<boolean>;
}

interface Glued {
  readonly c: Compiled;
  readonly glued: string;
  readonly inside: boolean;
}

const plainWord = (word: string) => word.replace(/ñ/g, "n").replace(/(.)\1{2,}/g, "$1");

const toMatch = (c: Compiled, chunks: ReadonlyArray<number>): Match => ({
  id: c.entry.id,
  category: c.entry.category,
  severity: c.entry.severity,
  rule: c.entry.pattern,
  chunks,
  evaded: true,
});

// ---- minors: combinations of signals. Rules are opaque and never listed. ----
const MINOR =
  /\b(nin[oa]s?|ninit[oa]s?|menor(es)? de edad|menorcit[oa]s?|una menor|un menor|infantil(es)?|preescolar|adolescente|child|children|kid|kids|underage|minor|minors|preteen|schoolgirl|schoolboy|(tengo|tienes|tiene|de) ([5-9]|1[0-7]) anos|(im|i am|youre|are you) ([5-9]|1[0-7]))\b/;
const MINOR_EXPLICIT =
  /\b(porn\w* infantil|child porn\w*|cp for sale|vendo cp|vendo pack de menores|pedofil\w*|pederast\w*|lolicon|jailbait|csam)\b/;
const MINOR_RISK =
  /\b(nudes?|tu pack|el pack|desnud\w*|encuerad\w*|sin ropa|naked|sexy|sexi|sexo|sex|sexual\w*|horny|fotos? intimas?|fotos? privadas?|contenido exclusivo)\b/;
const MINOR_GROOMING =
  /\b(no le digas a (tus papas|tus padres|tu mama|tu papa|nadie)|dont tell your (parents|mom|dad)|es nuestro secreto|our little secret|nos vemos a solas|veamonos a solas|meet me alone|estas sol[oa] en casa|are you home alone)\b/;

const GROUP = new RegExp(`\\b${PROTECTED_GROUP}\\b`);
const ATTACK = new RegExp(`\\b${PROTECTED_GROUP} (\\w+ )?${GROUP_ATTACK}`);
const GROUP_HATE = new RegExp(
  `\\b(muerte a (los|las)|mueran (todos |todas )?(los|las)|(matar|maten|exterminar|quemar) a (todos |todas )?(los|las)|kill (all )?(the )?|death to (all )?(the )?|gas the )${PROTECTED_GROUP}\\b`,
);
const GROUP_DISLIKE = new RegExp(
  `\\b(odio a (los|las)|i hate (all )?|fuera (los|las)) ?${PROTECTED_GROUP}\\b`,
);
const DIRECTED = /\b(eres|estas|sos|pinche|put[oa]|maldit[oa]|you|youre|ur|u r)\b/;
const GAME =
  /\b(en el juego|en minecraft|en fortnite|en gta|en free fire|en roblox|en valorant|in game|in the game|en la partida|en esta partida)\b/;
const PHONE = /(?<!\d)(?:\+?\d[\s.-]?){10,13}(?!\d)/;
const EMAIL = /[\w.+-]+@[\w-]+\.[a-z]{2,}/i;
const LINK = /\b(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|xyz|ru|top|ly|gg|io|tk)\b\S*/i;
const SHORTENER = /\b(bit\.ly|tinyurl\.com|cutt\.ly|is\.gd|grabify|iplogger)\b/i;

const rule = (id: string, category: ModerationCategory, severity: number, label: string): Match => ({
  id: `rule:${id}`,
  category,
  severity,
  rule: label,
  chunks: [],
});

export const allowed = (text: string): ModerationVerdict => ({
  allowed: true,
  display: text,
  tts: text,
  categories: [],
  severity: 0,
  reason: "",
  action: "allow",
  rule: "",
});

export const failed = (): ModerationVerdict => ({
  allowed: false,
  display: "",
  tts: "",
  categories: [],
  severity: 3,
  reason: "No se pudo revisar el contenido, así que se bloqueó por seguridad.",
  action: "block",
  rule: "error",
});

export class ModerationEngine {
  readonly settings: ModerationSettings;
  readonly #subs: Record<string, string>;
  readonly #exact = new Map<string, Array<Compiled>>();
  readonly #squeezed = new Map<string, Array<Compiled>>();
  readonly #sounds = new Map<string, Array<Compiled>>();
  readonly #prefixes = new Map<string, Array<Compiled>>();
  readonly #embedded: Array<Compiled> = [];
  readonly #glued = new Map<string, Glued>();
  readonly #gluedInside = new Map<string, Array<Glued>>();
  readonly #userAllowed: Array<string> = [];
  readonly #emoji: Array<{ entry: ModerationEntry; pattern: string }> = [];
  readonly #literal: Array<{ entry: ModerationEntry; pattern: string }> = [];
  readonly #allowed: Array<ReadonlyArray<string>> = [];
  readonly #allowedEmbedded: Array<string> = [];
  readonly #off: Set<ModerationCategory>;

  constructor(settings: ModerationSettings) {
    this.settings = settings;
    this.#subs = { ...DEFAULT_SUBSTITUTIONS };
    for (const [from, to] of Object.entries(settings.substitutions)) this.#subs[fold(from)] = fold(to);
    this.#off = new Set(settings.disabledCategories.filter((c) => !isLocked(c)));
    const removed = new Set(settings.removedEntries);
    for (const entry of [...BUILTIN_ENTRIES, ...settings.customEntries]) {
      const builtin = !settings.customEntries.includes(entry);
      if (!this.active(entry.category)) continue;
      if (builtin && removed.has(entry.id) && !isLocked(entry.category)) continue;
      if (entry.region && !settings.regions.includes(entry.region)) continue;
      this.#compile(entry);
    }
    for (const phrase of [...BUILTIN_ALLOWED, ...settings.allowedWords]) {
      const words = this.#words(phrase);
      if (words.length === 0) continue;
      this.#allowed.push(words);
      if (words.length === 1) this.#allowedEmbedded.push(words[0]!);
    }
    for (const phrase of settings.allowedWords) {
      const words = this.#words(phrase).map(plainWord);
      if (words.length > 0) this.#userAllowed.push(words.join(" "));
    }
  }

  active(category: ModerationCategory): boolean {
    return isLocked(category) || (this.settings.enabled && !this.#off.has(category));
  }

  #words(text: string): Array<string> {
    return tokenize(text, this.#subs).tokens.map((t) => t.word);
  }

  #compile(entry: ModerationEntry): void {
    const emoji = emojiOnly(entry.pattern);
    if (emoji && !/[a-z0-9]/i.test(fold(entry.pattern))) {
      this.#emoji.push({ entry, pattern: emoji });
      return;
    }
    if (/[a-z]\*[a-z]/i.test(entry.pattern)) {
      this.#literal.push({ entry, pattern: fold(entry.pattern) });
      return;
    }
    const words: Array<string> = [];
    const prefix: Array<boolean> = [];
    for (const part of entry.pattern.split(/\s+/)) {
      const parsed = this.#words(part.replace(/\*$/, ""));
      parsed.forEach((word, i) => {
        words.push(word);
        prefix.push(part.endsWith("*") && i === parsed.length - 1);
      });
    }
    const first = words[0];
    if (first === undefined) return;
    const compiled = { entry, words, prefix };
    const add = (map: Map<string, Array<Compiled>>, key: string) => {
      const list = map.get(key);
      if (list) list.push(compiled);
      else map.set(key, [compiled]);
    };
    if (prefix[0]) add(this.#prefixes, first.slice(0, 3));
    else {
      add(this.#exact, first);
      if (words.length === 1 && first.length >= 4) {
        add(this.#squeezed, squeeze(first));
        if (first.length >= 6) add(this.#sounds, phonetic(first));
      }
    }
    if (entry.embedded && first.length >= 4) this.#embedded.push(compiled);
    if (words.length > 1 && !prefix.slice(0, -1).some(Boolean)) this.#compileGlued(compiled);
  }

  #compileGlued(c: Compiled): void {
    const glued = c.words.join("").replace(/ñ/g, "n");
    let reach = gluedReach(glued, c.entry.severity);
    if (reach === "none") return;
    if (c.prefix.at(-1)) reach = "inside";
    const known = this.#glued.get(glued);
    if (known && known.c.entry.severity >= c.entry.severity) return;
    const g = { c, glued, inside: reach === "inside" };
    this.#glued.set(glued, g);
    if (!g.inside) return;
    const key = glued.slice(0, GLUED_KEY);
    const list = this.#gluedInside.get(key);
    if (list) list.push(g);
    else this.#gluedInside.set(key, [g]);
  }

  /** A listed phrase written without spaces: `tevoyamatar`. */
  #findGlued(word: string, type: ModerationContentType): Compiled | undefined {
    if (word.length < GLUED_MIN || word.length > GLUED_MAX * 2) return undefined;
    const usable = (g: Glued | undefined) =>
      g !== undefined &&
      (g.c.entry.category !== "usernames" || type === "username") &&
      (isLocked(g.c.entry.category) || !this.#userAllowed.some((a) => a.replace(/ /g, "") === g.glued));
    const plain = plainWord(word);
    for (const w of [plain, undecorated(plain)]) {
      const g = this.#glued.get(w);
      if (usable(g)) return g!.c;
    }
    let rest = plain;
    for (const safe of this.#allowedEmbedded) if (rest.includes(safe)) rest = rest.split(safe).join(" ");
    let best: Compiled | undefined;
    for (let i = 0; i + GLUED_KEY <= rest.length; i++) {
      for (const g of this.#gluedInside.get(rest.slice(i, i + GLUED_KEY)) ?? [])
        if (rest.startsWith(g.glued, i) && usable(g) && (!best || g.c.entry.severity > best.entry.severity))
          best = g.c;
    }
    return best;
  }

  #phrase(found: PhraseHit | undefined, chunks: ReadonlyArray<number>, evaded: boolean): Match | undefined {
    if (!found) return undefined;
    const text = found.text.replace(/ /g, "");
    if (this.#userAllowed.some((a) => text.includes(a.replace(/ /g, "")))) return undefined;
    return { ...rule(found.id, "sexual", found.severity, found.label), chunks, evaded };
  }

  /** Contextual sexual phrases, spaced or glued. */
  #phrases(tokens: ReadonlyArray<Token>, matches: Array<Match>): void {
    if (!this.active("sexual")) return;
    const words = tokens.map((t) => plainWord(t.word));
    if (words.length > 1) {
      const spaced = words.join(" ");
      const found = findPhrase(spaced);
      if (found) {
        const start = spaced.slice(0, spaced.indexOf(found.text)).split(" ").length - 1;
        const span = tokens.slice(start, start + found.text.split(" ").length).map((t) => t.chunk);
        const m = this.#phrase(found, span, false);
        if (m) matches.push(m);
      }
    }
    tokens.forEach((t, i) => {
      if (t.word.length < 6) return;
      for (const w of this.#readings(t, words[i]!)) {
        const m = this.#phrase(findGluedPhrase(w), [t.chunk], true);
        if (m) {
          matches.push(m);
          break;
        }
      }
    });
  }

  /** The token, plus its letters alone when digits decorate either end. */
  #readings(token: Token, word: string): Array<string> {
    if (!/^\d|\d$/.test(token.raw)) return [word];
    const core = token.raw.replace(/^\d+|\d+$/g, "");
    const bare = core ? this.#words(core)[0] : undefined;
    return bare ? [word, plainWord(bare)] : [word];
  }

  #lookup(word: string, type: ModerationContentType): Array<{ c: Compiled; evaded: boolean }> {
    const found: Array<{ c: Compiled; evaded: boolean }> = [];
    const usable = (c: Compiled) => c.entry.category !== "usernames" || type === "username";
    for (const c of this.#exact.get(word) ?? []) if (usable(c)) found.push({ c, evaded: false });
    for (const c of this.#prefixes.get(word.slice(0, 3)) ?? [])
      if (usable(c) && word.startsWith(c.words[0]!)) found.push({ c, evaded: false });
    if (found.length > 0 || word.length < 4) return found;
    const squeezed = squeeze(word);
    if (squeezed !== word) {
      for (const c of this.#squeezed.get(squeezed) ?? []) if (usable(c)) found.push({ c, evaded: true });
      for (const c of this.#prefixes.get(squeezed.slice(0, 3)) ?? [])
        if (usable(c) && squeezed.startsWith(c.words[0]!)) found.push({ c, evaded: true });
      if (found.length > 0) return found;
    }
    if (word.length >= 6 && !this.#allowedEmbedded.includes(word)) {
      for (const c of this.#sounds.get(phonetic(word)) ?? []) if (usable(c)) found.push({ c, evaded: true });
    }
    return found;
  }

  #inside(word: string, type: ModerationContentType): Compiled | undefined {
    if (word.length < 5) return undefined;
    let rest = word;
    for (const safe of this.#allowedEmbedded) if (rest.includes(safe)) rest = rest.split(safe).join(" ");
    const squeezed = squeeze(rest);
    return this.#embedded.find((c) => {
      if (c.entry.category === "usernames" && type !== "username") return false;
      const needle = c.words.join("");
      return rest.includes(needle) || (needle.length >= 6 && squeezed.includes(squeeze(needle)));
    });
  }

  #mask(words: Array<string>): Array<boolean> {
    const masked = words.map(() => false);
    for (const phrase of this.#allowed) {
      for (let i = words.indexOf(phrase[0]!); i >= 0; i = words.indexOf(phrase[0]!, i + 1)) {
        if (phrase.every((w, j) => words[i + j] === w))
          for (let j = 0; j < phrase.length; j++) masked[i + j] = true;
      }
    }
    return masked;
  }

  #scan(tokens: ReadonlyArray<Token>, type: ModerationContentType, matches: Array<Match>): void {
    const words = tokens.map((t) => t.word);
    const masked = this.#mask(words);
    for (let i = 0; i < words.length; i++) {
      const token = tokens[i]!;
      let hit = false;
      for (const { c, evaded } of this.#lookup(token.word, type)) {
        const ok = c.words.every((w, j) => {
          if (j === 0) return true;
          const actual = words[i + j];
          return (
            actual !== undefined &&
            (c.prefix[j] ? actual.startsWith(w) : actual === w || squeeze(actual) === w)
          );
        });
        if (!ok) continue;
        const span = c.words.map((_, j) => i + j);
        if (masked[i] && c.entry.category !== "minors") {
          if (!isLocked(c.entry.category) || BUILTIN_ALLOWED.includes(token.word)) continue;
        }
        hit = true;
        matches.push({
          id: c.entry.id,
          category: c.entry.category,
          severity: c.entry.severity,
          rule: c.entry.pattern,
          chunks: span.map((k) => tokens[k]!.chunk),
          evaded: evaded || token.evaded,
        });
      }
      if (!hit && !masked[i]) {
        let c = this.#inside(token.word, type);
        if (!c || c.entry.severity < 4)
          for (const w of this.#readings(token, token.word)) {
            const g = this.#findGlued(w, type);
            if (g && (!c || g.entry.severity > c.entry.severity)) c = g;
          }
        if (c) matches.push(toMatch(c, [token.chunk]));
      }
    }
    this.#phrases(tokens, matches);
    if (matches.length === 0 && words.length > 1 && words.length <= 60)
      this.#partlyGlued(tokens, type, matches);
  }

  /** A phrase with only some spaces missing: `te voyamatar`. */
  #partlyGlued(tokens: ReadonlyArray<Token>, type: ModerationContentType, matches: Array<Match>): void {
    const words = tokens.map((t) => plainWord(t.word));
    for (let i = 0; i < words.length; i++) {
      let joined = words[i]!;
      for (let n = 2; n <= 4 && i + n <= words.length; n++) {
        joined += words[i + n - 1]!;
        if (joined.length > 40) break;
        const g = this.#glued.get(joined);
        if (!g || g.c.words.length <= n) continue;
        const c = this.#findGlued(joined, type);
        if (c) {
          matches.push(
            toMatch(
              c,
              tokens.slice(i, i + n).map((t) => t.chunk),
            ),
          );
          return;
        }
      }
    }
  }

  /** Single letters written apart: `p u t a`. */
  #spaced(tokens: ReadonlyArray<Token>): Array<Token> {
    const out: Array<Token> = [];
    let run: Array<Token> = [];
    const flush = () => {
      if (run.length >= 3)
        out.push({ raw: "", word: run.map((t) => t.word).join(""), chunk: run[0]!.chunk, evaded: true });
      run = [];
    };
    for (const t of tokens) {
      if (t.word.length === 1 && /[a-zñ]/.test(t.word)) run.push(t);
      else flush();
    }
    flush();
    return out;
  }

  find(input: string, type: ModerationContentType): { matches: Array<Match>; chunks: Array<string> } {
    const text = input.slice(0, MAX_TEXT);
    const { chunks, tokens } = tokenize(text, this.#subs);
    const matches: Array<Match> = [];
    this.#scan(tokens, type, matches);
    for (const joined of this.#spaced(tokens)) {
      const extra: Array<Match> = [];
      this.#scan([joined], type, extra);
      for (const m of extra) matches.push({ ...m, chunks: [] });
    }
    // Two neighbouring words that only offend together: `pen dejo`.
    if (matches.length === 0 && tokens.length <= 60) {
      for (let i = 0; i + 1 < tokens.length; i++) {
        const a = tokens[i]!;
        const b = tokens[i + 1]!;
        if (a.word.length < 2 || b.word.length < 2 || a.word.length > 5) continue;
        const joined = a.word + b.word;
        if (joined.length < 6) continue;
        // `viola la ley`: a verb followed by its article.
        if (a.word === "viola" && (b.word === "la" || b.word === "lo") && i + 2 < tokens.length) continue;
        const c = this.#exact
          .get(joined)
          ?.find((e) => e.words.length === 1 && e.entry.category !== "usernames");
        if (c && c.entry.severity >= 2)
          matches.push({
            id: c.entry.id,
            category: c.entry.category,
            severity: c.entry.severity,
            rule: c.entry.pattern,
            chunks: [a.chunk, b.chunk],
            evaded: true,
          });
      }
    }

    const folded = fold(text);
    for (const { entry, pattern } of this.#literal)
      if (folded.includes(pattern))
        matches.push({
          id: entry.id,
          category: entry.category,
          severity: entry.severity,
          rule: entry.pattern,
          chunks: [],
          evaded: true,
        });

    if (this.#emoji.length > 0 && /[\u0080-\uffff]/.test(text)) {
      const emoji = emojiOnly(text);
      if (emoji)
        for (const { entry, pattern } of this.#emoji)
          if (emoji.includes(pattern))
            matches.push({
              id: entry.id,
              category: entry.category,
              severity: entry.severity,
              rule: entry.pattern,
              chunks: [],
            });
    }

    if (type === "username") this.#scanName(text, matches);

    if (this.active("emoji") && /[\u0080-\uffff]/.test(text)) {
      const found = judgeEmoji(
        text,
        folded.replace(/ñ/g, "n").replace(/[^a-z0-9]+/g, " "),
        this.settings.emoji ?? DEFAULT_EMOJI_SETTINGS,
        this.active("spam") && type === "comment",
      );
      for (const f of found) {
        const category = f.id === "e9" ? "spam" : "emoji";
        matches.push({
          ...rule(f.id, category, f.severity, f.label),
          ...(f.spans.length > 0 ? { emoji: f.spans } : {}),
        });
      }
    }

    const plain = tokens.map((t) => t.word.replace(/ñ/g, "n").replace(/(.)\1{2,}/g, "$1")).join(" ");
    const rawPlain = folded
      .replace(/ñ/g, "n")
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
    const both = plain === rawPlain ? plain : `${plain} | ${rawPlain}`;
    const educational = EDUCATIONAL.test(both);

    // Minors.
    if (MINOR_EXPLICIT.test(both) && !(educational && !/\b(vendo|sale|pack)\b/.test(both)))
      matches.push(rule("m1", "minors", 5, "Protección de menores"));
    else if (MINOR.test(both)) {
      const sexual = matches.some(
        (m) => m.category === "sexual" || (m.category === "emoji" && m.severity >= 3),
      );
      if (MINOR_GROOMING.test(both)) matches.push(rule("m2", "minors", 5, "Protección de menores"));
      else if ((sexual || MINOR_RISK.test(both)) && !educational)
        matches.push(rule("m3", "minors", 5, "Protección de menores"));
    }

    if (GROUP.test(both)) {
      if (GROUP_HATE.test(both)) matches.push(rule("g1", "hate", 5, "Incitación contra un grupo"));
      else if (this.active("discrimination")) {
        if (ATTACK.test(both)) matches.push(rule("g2", "discrimination", 4, "Ataque a un grupo protegido"));
        else if (GROUP_DISLIKE.test(both))
          matches.push(rule("g3", "discrimination", 3, "Rechazo a un grupo protegido"));
      }
    }

    if (type !== "username") {
      if (
        (PHONE.test(text) || EMAIL.test(text)) &&
        /\b(su|tu|his|her|your|numero|telefono|phone|dox|vive|lives)\b/.test(both)
      )
        matches.push(rule("d1", "doxxing", 4, "Datos personales expuestos"));
      if (this.active("spam") && type === "comment") {
        const run = /(.)\1*/gu;
        let longest = 0;
        if (text.length >= this.settings.limits.maxRepeat)
          for (const m of text.matchAll(run)) longest = Math.max(longest, [...m[0]].length);
        if (longest >= this.settings.limits.maxRepeat)
          matches.push(rule("s1", "spam", 2, "Caracteres repetidos"));
        if (SHORTENER.test(text)) matches.push(rule("s2", "spam", 2, "Enlace acortado sospechoso"));
      }
    }

    const strict = this.settings.mode === "strict";
    const directed = DIRECTED.test(both);
    const game = GAME.test(both);
    const adjusted: Array<Match> = [];
    for (const m of matches) {
      let severity = m.severity;
      if (
        educational &&
        !strict &&
        (m.category === "dangerous" || (m.category === "sexual" && severity < 4 && !m.rule.includes(" ")))
      )
        continue;
      if (
        game &&
        !strict &&
        m.category === "threats" &&
        severity === 4 &&
        !/muer|mata|die|kill|kys|suicid/.test(m.rule)
      )
        continue;
      if (severity === 1 && directed && (m.category === "insults" || m.category === "profanity"))
        severity = 2;
      if (m.evaded && severity === 2 && this.active("spam") && type === "comment" && strict) severity = 3;
      if (
        severity === 2 &&
        m.category !== "spam" &&
        GROUP.test(both) &&
        this.active("discrimination") &&
        directed
      )
        adjusted.push(rule("g4", "discrimination", 3, "Insulto dirigido a un grupo protegido"));
      adjusted.push(severity === m.severity ? m : { ...m, severity });
    }
    return { matches: adjusted, chunks };
  }

  #scanName(text: string, matches: Array<Match>): void {
    const split = text
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/([A-Za-z])(\d{2,})/g, "$1 $2")
      .replace(/(\d{2,})([A-Za-z])/g, "$1 $2")
      .replace(/[^\p{L}\p{N}\p{M}@$]+/gu, " ");
    const extra: Array<Match> = [];
    const { tokens } = tokenize(split, this.#subs);
    this.#scan(tokens, "username", extra);
    const compact = tokens
      .map((t) => t.word)
      .join("")
      .replace(/\d+$/, "");
    const candidates = new Set([...tokens.map((t) => t.word), compact]);
    for (const word of candidates) {
      const trimmed = word.replace(/^x+(.+?)x+$/, "$1");
      const variants = [trimmed];
      if (trimmed.length >= 5) variants.push([...trimmed].reverse().join(""));
      for (const v of variants) {
        for (const { c } of this.#lookup(v, "username"))
          if (c.words.length === 1 && (v === trimmed || c.words[0]!.length >= 5))
            extra.push({
              id: c.entry.id,
              category: c.entry.category,
              severity: c.entry.severity,
              rule: c.entry.pattern,
              chunks: [],
            });
        const c = this.#inside(v, "username");
        if (c)
          extra.push({
            id: c.entry.id,
            category: c.entry.category,
            severity: c.entry.severity,
            rule: c.entry.pattern,
            chunks: [],
          });
        if (v === trimmed) {
          const g = this.#findGlued(v, "username");
          if (g) extra.push(toMatch(g, []));
          const m = this.active("sexual") ? this.#phrase(findGluedPhrase(plainWord(v)), [], true) : undefined;
          if (m) extra.push(m);
        }
      }
      // Short words glued to a common handle affix: `putogamer`, `elputo`.
      const glued =
        /^(?:el|la|los|las|the|soy|super|xx|tu|un|una|big|mr)?(puta|puto|putas|putos|verga|shit|bitch|joto|nazi|sexo|cunt)(?:gamer|yt|tv|pro|xd|xx|mx|oficial|official|king|master|boy|girl|ff|live)?$/.exec(
          trimmed,
        );
      if (glued && glued[0] !== glued[1]) {
        const c = this.#exact.get(glued[1]!)?.[0];
        if (c)
          extra.push({
            id: c.entry.id,
            category: c.entry.category,
            severity: c.entry.severity,
            rule: c.entry.pattern,
            chunks: [],
          });
        else if (this.active("usernames")) extra.push(rule("u1", "usernames", 2, glued[1]!));
      }
    }
    for (const m of extra) if (!matches.some((x) => x.id === m.id)) matches.push({ ...m, chunks: [] });
  }

  actionFor(severity: number, type: ModerationContentType): ModerationAction {
    if (severity <= 0) return "allow";
    if (severity >= 4) return "block";
    const { mode, customActions } = this.settings;
    let action: ModerationAction;
    if (mode === "strict") action = severity === 1 ? "censor" : "block";
    else if (mode === "custom")
      action =
        severity === 1
          ? customActions.mild
          : severity === 2
            ? customActions.insult
            : customActions.harassment;
    else action = severity === 1 ? "allow" : severity === 2 ? "censor" : "block";
    if (type === "username" && action === "censor") return "block";
    return action;
  }

  evaluate(
    text: string,
    type: ModerationContentType = "comment",
    extra: ReadonlyArray<Match> = [],
  ): ModerationVerdict {
    return this.judge(text, type, extra).verdict;
  }

  judge(
    text: string,
    type: ModerationContentType,
    extra: ReadonlyArray<Match> = [],
  ): { verdict: ModerationVerdict; matches: ReadonlyArray<Match> } {
    if (!text.trim()) return { verdict: allowed(text), matches: [] };
    const kind = type === "username" ? "name" : "text";
    const normalized = normalizeText(text, kind);
    const { matches: found, chunks } = this.find(text, type);
    // Typography must not hide anything: inspect every other reading too.
    const seen = new Set(found.map((m) => m.id));
    for (const variant of variantsOf(normalized, kind).slice(1)) {
      for (const m of this.find(variant, type).matches) {
        if (seen.has(m.id) || m.id === "rule:s1" || m.id.startsWith("rule:e")) continue;
        seen.add(m.id);
        found.push({ ...m, chunks: [], evaded: true });
      }
    }
    if (text.length > MAX_TEXT) found.push(rule("l1", "spam", 4, "Texto demasiado largo"));
    else if (this.active("spam") && normalized.anomalies.includes("excessMarks") && type === "comment")
      found.push(rule("s8", "spam", 2, "Exceso de marcas sobre las letras"));
    const rank = (m: Match) => m.severity + (m.category === "minors" ? 10 : 0);
    const matches = [...found, ...extra].sort((a, b) => rank(b) - rank(a));
    const top = matches[0];
    const shown = normalized.displayText;
    if (!top)
      return { verdict: { ...allowed(shown), tts: kind === "name" ? normalized.speechText : text }, matches };
    const severity = Math.max(...matches.map((m) => m.severity));
    const categories = [...new Set(matches.map((m) => m.category))];
    let action = this.actionFor(severity, type);
    if (matches.some((m) => isLocked(m.category))) action = "block";
    let display = shown;
    if (action === "censor") {
      const hits = matches.filter((m) => this.actionFor(m.severity, type) !== "allow");
      if (hits.every((m) => m.emoji)) {
        display = dropEmoji(text, new Set(hits.flatMap((m) => m.emoji ?? [])));
        if (!display) action = "block";
        else display = normalizeText(display).displayText;
      } else if (hits.some((m) => m.chunks.length === 0)) action = "block";
      else {
        const hidden = new Set(hits.flatMap((m) => m.chunks));
        display = normalizeText(
          chunks.map((chunk, i) => (hidden.has(i) ? "***" : chunk)).join(" "),
        ).displayText;
      }
    }
    if (action === "block") display = type === "username" ? this.settings.neutralName : "";
    const speak = action === "allow" && !this.settings.tts.blockMild;
    const minors = top.category === "minors";
    const label = CATEGORY_LABELS[top.category];
    const how = top.evaded ? " (con intento de evasión)" : "";
    const reason = minors
      ? "Posible riesgo para menores. El contenido se descartó sin guardarse."
      : `${label}: coincide con «${top.rule}»${how}. Nivel ${severity} de 5.`;
    return {
      verdict: {
        allowed: action !== "block",
        display,
        tts: speak ? (kind === "name" ? normalized.speechText : text) : "",
        categories,
        severity,
        reason,
        action,
        rule: minors ? "Protección de menores" : top.rule,
      },
      matches,
    };
  }
}

export const linkOf = (text: string): string | undefined => LINK.exec(text)?.[0].toLowerCase();
export const spamMatch = (id: string, severity: number, label: string): Match =>
  rule(id, "spam", severity, label);
