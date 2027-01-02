/**
 * The one moderation layer every output goes through. Owns settings, the audit log and the
 * short per-sender history used for spam. Any internal failure blocks the content.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_EMOJI_SETTINGS,
  DEFAULT_MODERATION_SETTINGS,
  LOCKED_MODERATION_CATEGORIES,
  type LiveEvent,
  ModerationSettings,
  type ModerationCategory,
  type ModerationContentType,
  type ModerationImport,
  type ModerationLogEntry,
  type ModerationState,
  type ModerationStatus,
  type ModerationVerdict,
  sanitizeTtsMessage,
  sanitizeTtsNickname,
  type UnifiedEvent,
  type UnifiedMessage,
  type UnifiedUser,
} from "@afklivedesk/contracts";
import * as Schema from "effect/Schema";
import { EmojiRate, emojiToSpeech, findEmoji } from "./emoji.ts";
import { BUILTIN_ENTRIES, DICTIONARY_VERSION } from "./dictionary.ts";
import { failed, isLocked, linkOf, type Match, ModerationEngine, spamMatch } from "./engine.ts";
import { fold, type NormalizedText, normalizeText, speechSource, spokenName } from "./normalize.ts";

const MAX_LOG = 200;
const MAX_CACHE = 5000;
const MAX_SENDERS = 2000;

const hash = (value: string): string => createHash("sha256").update(value).digest("hex").slice(0, 12);

const remember = <K, V>(map: Map<K, V>, key: K, value: V, max: number): void => {
  map.delete(key);
  map.set(key, value);
  if (map.size > max) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
};

type Sender = { times: Array<number>; texts: Array<{ key: string; at: number }>; strikes: Array<number> };

export interface ModeratorOptions {
  readonly dataDir?: string;
  readonly now?: () => number;
  /** Test seam for engine failures. */
  readonly engine?: (settings: ModerationSettings) => ModerationEngine;
  /** Test seam for normalization failures. */
  readonly normalize?: typeof normalizeText;
}

/** Every representation of one text, with the verdict. Internal: never sent to outputs. */
export interface AnalyzedText extends NormalizedText {
  readonly moderationResult: ModerationVerdict;
}

export interface SpeechInput {
  readonly template: string;
  readonly values: Readonly<Record<string, string | undefined>>;
}

const NAME_KEYS = ["nickname", "username"];
const TEXT_KEYS = ["comment", "message", "args", "arg1", "arg2"];

export class Moderator {
  #settings: ModerationSettings = DEFAULT_MODERATION_SETTINGS;
  #engine: ModerationEngine | undefined;
  readonly #build: (settings: ModerationSettings) => ModerationEngine;
  readonly #file: string | undefined;
  readonly #now: () => number;
  #mtime = 0;
  #checkedAt = 0;
  #revision = 0;
  #log: Array<ModerationLogEntry> = [];
  #undo = new Map<string, { term: string; release?: () => void }>();
  #counts = new Map<string, number>();
  #names = new Map<string, ModerationVerdict>();
  #texts = new Map<string, { verdict: ModerationVerdict; matches: ReadonlyArray<Match> }>();
  /** Original text behind censored or rebuilt output, so speech checks the source. */
  #origins = new WeakMap<object, { censored: boolean; name?: string; sender?: string }>();
  readonly #emojiRate = new EmojiRate();
  readonly #normalize: typeof normalizeText;
  #loggedNames = new Set<string>();
  #senders = new Map<string, Sender>();
  #crowd = new Map<string, Map<string, number>>();
  #seen = new Map<string, UnifiedEvent | undefined>();
  #liveSeen = new WeakSet<object>();
  #seq = 0;
  #status: ModerationStatus = { total: 0 };
  readonly #listeners = new Set<(status: ModerationStatus) => void>();
  readonly #changes = new Set<() => void>();

  constructor(options: ModeratorOptions = {}) {
    this.#now = options.now ?? Date.now;
    this.#normalize = options.normalize ?? normalizeText;
    this.#build = options.engine ?? ((settings) => new ModerationEngine(settings));
    this.#file = options.dataDir ? join(options.dataDir, "multichat", "moderation.json") : undefined;
    this.#apply(DEFAULT_MODERATION_SETTINGS);
    this.reload();
  }

  get settings(): ModerationSettings {
    this.#hotReload();
    return this.#settings;
  }

  get status(): ModerationStatus {
    return this.#status;
  }

  onStatus(listener: (status: ModerationStatus) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** Called after settings change, so queued speech and history can be rechecked. */
  onChange(listener: () => void): () => void {
    this.#changes.add(listener);
    return () => this.#changes.delete(listener);
  }

  #apply(settings: ModerationSettings): void {
    this.#settings = {
      ...settings,
      emoji: settings.emoji ?? DEFAULT_EMOJI_SETTINGS,
      disabledCategories: settings.disabledCategories.filter((c) => !isLocked(c)),
    };
    this.#engine = this.#build(this.#settings);
    this.#names.clear();
    this.#texts.clear();
    this.#loggedNames.clear();
    this.#seen.clear();
    this.#liveSeen = new WeakSet();
  }

  /** Re-reads the settings file. An invalid file keeps the settings in use. */
  reload(): boolean {
    if (!this.#file || !existsSync(this.#file)) return false;
    try {
      this.#mtime = statSync(this.#file).mtimeMs;
      const raw = JSON.parse(readFileSync(this.#file, "utf8")) as Record<string, unknown>;
      const decoded = Schema.decodeUnknownExit(ModerationSettings)({
        ...DEFAULT_MODERATION_SETTINGS,
        ...raw,
      });
      if (decoded._tag === "Failure") return false;
      this.#apply(decoded.value);
      this.#revision++;
      this.#changed();
      return true;
    } catch {
      return false;
    }
  }

  #hotReload(): void {
    if (!this.#file) return;
    const now = this.#now();
    if (now - this.#checkedAt < 2000) return;
    this.#checkedAt = now;
    try {
      if (existsSync(this.#file) && statSync(this.#file).mtimeMs !== this.#mtime) this.reload();
    } catch {
      // Keep the settings in use.
    }
  }

  #changed(): void {
    for (const listener of this.#changes) {
      try {
        listener();
      } catch {
        // Each consumer rechecks on its own path too.
      }
    }
  }

  save(settings: ModerationSettings): ModerationSettings {
    const name = settings.neutralName.trim();
    if (!name) throw new Error("Escribe un nombre neutro.");
    const next = {
      ...settings,
      neutralName: name,
      disabledCategories: settings.disabledCategories.filter((c) => !isLocked(c)),
    };
    if (this.#build(next).evaluate(name, "username").severity > 0)
      throw new Error("El nombre neutro contiene una expresión bloqueada.");
    if (this.#file) {
      mkdirSync(dirname(this.#file), { recursive: true });
      const temp = `${this.#file}.tmp`;
      writeFileSync(temp, JSON.stringify(next, null, 2), "utf8");
      renameSync(temp, this.#file);
      this.#mtime = statSync(this.#file).mtimeMs;
    }
    this.#apply(next);
    this.#revision++;
    this.#changed();
    return this.#settings;
  }

  exportDictionary(): ModerationImport {
    const s = this.settings;
    return { version: this.#version(), entries: s.customEntries, allowedWords: s.allowedWords };
  }

  importDictionary(data: ModerationImport): ModerationSettings {
    const s = this.settings;
    const builtin = new Set(BUILTIN_ENTRIES.map((e) => e.id));
    const merged = new Map(s.customEntries.map((e) => [e.id, e]));
    for (const entry of data.entries) {
      const id = builtin.has(entry.id) ? `custom:${hash(entry.id)}` : entry.id;
      merged.set(id, { ...entry, id });
    }
    const allowedWords = [...new Set([...s.allowedWords, ...(data.allowedWords ?? [])])];
    if (merged.size > 2000 || allowedWords.length > 2000)
      throw new Error("El diccionario supera 2000 entradas.");
    return this.save({ ...s, customEntries: [...merged.values()], allowedWords });
  }

  #version(): string {
    return `${DICTIONARY_VERSION}+${this.#revision}`;
  }

  state(): ModerationState {
    const settings = this.settings;
    const removed = new Set(settings.removedEntries);
    const view = (builtin: boolean) => (entry: (typeof BUILTIN_ENTRIES)[number]) => ({
      ...entry,
      builtin,
      locked: builtin && isLocked(entry.category),
      active: !(builtin && removed.has(entry.id) && !isLocked(entry.category)),
      matches: this.#counts.get(entry.id) ?? 0,
    });
    return {
      settings,
      dictionaryVersion: this.#version(),
      locked: LOCKED_MODERATION_CATEGORIES,
      entries: [...settings.customEntries.map(view(false)), ...BUILTIN_ENTRIES.map(view(true))].filter(
        (e) => e.category !== "minors" || !e.builtin,
      ),
      log: [...this.#log].reverse(),
    };
  }

  clearLog(): void {
    this.#log = [];
    this.#undo.clear();
  }

  /** Adds the matched term as an exception and releases the held message. */
  undo(id: string): boolean {
    const held = this.#undo.get(id);
    if (!held) return false;
    this.#undo.delete(id);
    this.#log = this.#log.map((e) => (e.id === id ? { ...e, canUndo: false, undone: true } : e));
    const s = this.settings;
    if (held.term && !s.allowedWords.includes(held.term))
      this.save({ ...s, allowedWords: [...s.allowedWords, held.term] });
    held.release?.();
    return true;
  }

  // ---- evaluation ----

  #judge(
    text: string,
    type: ModerationContentType,
    extra: ReadonlyArray<Match> = [],
  ): { verdict: ModerationVerdict; matches: ReadonlyArray<Match> } {
    try {
      this.#hotReload();
      if (extra.length > 0) return this.#engine!.judge(text, type, extra);
      const key = `${this.#version()}|${type}|${text}`;
      const hit = this.#texts.get(key);
      if (hit) return hit;
      const result = this.#engine!.judge(text, type, extra);
      if (text.length <= 500 && result.verdict.severity < 4) remember(this.#texts, key, result, 2000);
      return result;
    } catch {
      return { verdict: failed(), matches: [] };
    }
  }

  /** All representations of a text after moderation. */
  analyze(text: string, type: ModerationContentType = "comment"): AnalyzedText {
    const name = type === "username";
    try {
      const n = this.#normalize(text, name ? "name" : "text");
      const moderationResult = this.check(text, type);
      const speechText = name
        ? moderationResult.allowed && moderationResult.tts
          ? sanitizeTtsNickname(moderationResult.tts)
          : ""
        : moderationResult.tts
          ? this.#voice(text)
          : "";
      return { ...n, displayText: moderationResult.display, speechText, moderationResult };
    } catch {
      return {
        rawText: text,
        canonicalText: "",
        compatibilityText: "",
        moderationText: "",
        confusableSkeleton: "",
        displayText: name ? this.#settings.neutralName : "",
        speechText: "",
        anomalies: [],
        moderationResult: failed(),
      };
    }
  }

  /** Evaluates without logging. */
  check(text: string, type: ModerationContentType = "comment"): ModerationVerdict {
    if (type === "username") return this.#name(text);
    if (type === "tts") {
      const verdict = this.#judge(text, "tts").verdict;
      if (verdict.tts === "" && text.trim()) return { ...verdict, allowed: false };
      try {
        const tts = this.#voice(text);
        if (tts && this.#judge(tts, "tts").verdict.tts === "") return { ...verdict, allowed: false, tts: "" };
        return { ...verdict, tts };
      } catch {
        return failed();
      }
    }
    return this.#judge(text, type).verdict;
  }

  #name(name: string): ModerationVerdict {
    if (!name) return this.#judge("", "username").verdict;
    this.#hotReload();
    if (name === this.#settings.neutralName) return { ...this.#judge("", "username").verdict, display: name };
    const key = `${this.#version()}|${name}`;
    const cached = this.#names.get(key);
    if (cached) return cached;
    let verdict: ModerationVerdict;
    try {
      const n = this.#normalize(name, "name");
      verdict = this.#judge(name, "username").verdict;
      // The spoken form drops symbols, which can join letters into a new word.
      if (verdict.allowed) {
        const spoken = sanitizeTtsNickname(n.speechText);
        if (spoken !== name && spoken !== "Alguien") {
          const second = this.#judge(spoken, "username").verdict;
          if (!second.allowed) verdict = second;
        }
      }
      if (!verdict.allowed) verdict = { ...verdict, display: this.#settings.neutralName, tts: "" };
    } catch {
      verdict = failed();
    }
    if (verdict.rule !== "error" && name.length <= 300) remember(this.#names, key, verdict, MAX_CACHE);
    return verdict;
  }

  #record(
    type: ModerationContentType,
    verdict: ModerationVerdict,
    matches: ReadonlyArray<Match>,
    content: string,
    tts: ModerationLogEntry["tts"],
    result: string,
    release?: () => void,
  ): string {
    const id = `m${++this.#seq}`;
    const timestamp = this.#now();
    for (const m of matches) this.#counts.set(m.id, (this.#counts.get(m.id) ?? 0) + 1);
    const sensitive =
      verdict.severity >= 4 || verdict.categories.includes("minors") || verdict.rule === "error";
    const top = matches[0];
    const canUndo = !sensitive && top !== undefined && !isLocked(top.category) && verdict.action !== "allow";
    if (canUndo) {
      const term = top.id.startsWith("rule:") ? "" : top.rule.replace(/\*/g, "");
      remember(this.#undo, id, { term, ...(release ? { release } : {}) }, MAX_LOG);
    }
    this.#log.push({
      id,
      timestamp,
      contentType: type,
      categories: verdict.categories,
      severity: verdict.severity,
      rule: verdict.rule,
      reason: verdict.reason,
      action: verdict.action,
      tts,
      result,
      ...(sensitive ? {} : { content: content.slice(0, 200) }),
      canUndo,
    });
    if (this.#log.length > MAX_LOG) this.#log.shift();
    const category: ModerationCategory | undefined = verdict.categories[0];
    this.#status = {
      ...this.#status,
      total: this.#status.total + 1,
      ...(verdict.severity >= 4 && category
        ? { lastAlert: { id, timestamp, severity: verdict.severity, category } }
        : {}),
    };
    for (const listener of this.#listeners) {
      try {
        listener(this.#status);
      } catch {
        // Ignore listener failure.
      }
    }
    return id;
  }

  /** The name to show. Logs each offensive name once. */
  safeName(name: string): string {
    const verdict = this.#name(name);
    if (verdict.allowed) return verdict.display;
    const key = hash(name);
    if (!this.#loggedNames.has(key)) {
      if (this.#loggedNames.size > MAX_CACHE) this.#loggedNames.clear();
      this.#loggedNames.add(key);
      const { matches } = this.#judge(name, "username");
      this.#record(
        "username",
        verdict,
        matches,
        name,
        this.#settings.tts.badName === "neutral" ? "neutral" : "blocked",
        "Nombre reemplazado",
      );
    }
    return this.#settings.neutralName;
  }

  #spam(sender: string, text: string, offensive: boolean): Array<Match> {
    if (!sender || !this.#engine?.active("spam")) return [];
    const now = this.#now();
    const { windowSeconds, maxDuplicates, maxMessages } = this.#settings.limits;
    const since = now - windowSeconds * 1000;
    const s = this.#senders.get(sender) ?? { times: [], texts: [], strikes: [] };
    const key = fold(text).replace(/[^a-z0-9ñ]+/g, "");
    s.times = [...s.times.filter((t) => t > since), now].slice(-maxMessages - 1);
    s.texts = [...s.texts.filter((t) => t.at > since), { key, at: now }].slice(-50);
    s.strikes = s.strikes.filter((t) => t > now - 600_000);
    if (offensive) s.strikes.push(now);
    remember(this.#senders, sender, s, MAX_SENDERS);
    const out: Array<Match> = [];
    const repeats = s.texts.filter((t) => t.key === key).length;
    if (offensive && s.strikes.length >= 3) out.push(spamMatch("s3", 3, "Insultos repetidos"));
    if (s.times.length > maxMessages) out.push(spamMatch("s4", 3, "Demasiados mensajes seguidos"));
    else if (key && repeats > maxDuplicates) out.push(spamMatch("s5", 3, "Mensaje repetido"));
    const link = linkOf(text);
    if (link && repeats > 2) out.push(spamMatch("s6", 3, "Enlace repetido"));
    if (offensive && key.length > 3) {
      const crowd = this.#crowd.get(key) ?? new Map<string, number>();
      for (const [who, at] of crowd) if (at <= since) crowd.delete(who);
      crowd.set(sender, now);
      remember(this.#crowd, key, crowd, 500);
      if (crowd.size >= 4) out.push(spamMatch("s7", 3, "Provocación coordinada"));
    }
    return out;
  }

  /** Moderates free text. Returns undefined when it must be dropped. */
  #text(
    text: string,
    type: ModerationContentType,
    options: { sender?: string; quiet?: boolean; release?: () => void } = {},
  ): string | undefined {
    if (!text) return text;
    let { verdict, matches } = this.#judge(text, type);
    if (options.sender && verdict.rule !== "error") {
      try {
        const extra = this.#spam(options.sender, text, verdict.severity >= 2);
        if (extra.length > 0) ({ verdict, matches } = this.#judge(text, type, extra));
      } catch {
        verdict = failed();
      }
    }
    if (verdict.severity === 0) return verdict.display;
    if (!options.quiet && verdict.action !== "allow")
      this.#record(
        type,
        verdict,
        matches,
        text,
        "blocked",
        verdict.action === "block" ? "Contenido bloqueado" : "Contenido censurado",
        options.release,
      );
    return verdict.allowed ? verdict.display : undefined;
  }

  #gift(name: string): string {
    const verdict = this.#judge(name, "gift");
    if (verdict.verdict.action === "allow") return name;
    const key = `g${hash(name)}`;
    if (!this.#loggedNames.has(key)) {
      this.#loggedNames.add(key);
      this.#record("gift", verdict.verdict, verdict.matches, name, "blocked", "Nombre de regalo reemplazado");
    }
    return "Regalo";
  }

  // ---- speech ----

  /**
   * Validates each part of a spoken line on its own, then the whole line before and after
   * sanitizing. Returns undefined to cancel the reading.
   */
  speak(
    input: SpeechInput,
    render: (values: Record<string, string>) => string,
    origin?: object,
  ): string | undefined {
    try {
      const values: Record<string, string> = {};
      for (const [k, v] of Object.entries(input.values)) if (v !== undefined) values[k] = v;
      const used = (key: string) => new RegExp(`\\{${key}\\}`, "i").test(input.template);
      const neutral = this.#settings.neutralName;
      const source = origin ? this.#origins.get(origin) : undefined;
      if (source?.censored && TEXT_KEYS.some(used)) {
        this.#record(
          "tts",
          {
            ...failed(),
            rule: "censura",
            severity: 2,
            reason: "El comentario fue censurado y no se lee en voz alta.",
          },
          [],
          values.comment ?? "",
          "blocked",
          "Lectura cancelada",
        );
        return undefined;
      }
      if (NAME_KEYS.some(used)) {
        for (const key of NAME_KEYS) {
          const shown = values[key] ?? "";
          if (!shown) continue;
          const value = key === "nickname" && source?.name ? source.name : shown;
          const verdict = this.#name(value);
          const bad = value === neutral || !verdict.allowed || (verdict.severity > 0 && verdict.tts === "");
          if (!bad) {
            values[key] = spokenName(value);
            continue;
          }
          if (!verdict.allowed) this.safeName(value);
          if (this.#settings.tts.badName === "skip") {
            this.#record("tts", verdict, [], value, "blocked", "Lectura cancelada por el nombre");
            return undefined;
          }
          values[key] = neutral;
        }
      }
      for (const key of TEXT_KEYS) {
        const value = values[key];
        if (!value || !used(key)) continue;
        if (!this.#speakable(value)) return undefined;
      }
      if (values.giftName && used("giftName") && !this.#speakable(values.giftName)) return undefined;
      const raw = render(values);
      if (!this.#speakable(raw)) return undefined;
      const said =
        TEXT_KEYS.filter(used)
          .map((k) => values[k] ?? "")
          .sort((a, b) => b.length - a.length)[0] ?? "";
      const mute = source?.sender
        ? !this.#emojiRate.allow(source.sender, said, this.#emoji(), this.#now())
        : false;
      const spoken = this.#voice(raw, mute);
      if (!spoken.trim()) return undefined;
      return this.#speakable(spoken) ? spoken : undefined;
    } catch {
      return undefined;
    }
  }

  #emoji() {
    return this.#settings.emoji ?? DEFAULT_EMOJI_SETTINGS;
  }

  #voice(text: string, mute = false): string {
    this.#normalize(text, "text");
    const clean = (part: string) => (part.trim() ? sanitizeTtsMessage(speechSource(part)) : "");
    if (findEmoji(text).length === 0) return clean(text);
    const spoken = emojiToSpeech(text, this.#emoji(), clean, mute);
    return spoken ? sanitizeTtsMessage(spoken) : "";
  }

  /** Final speech text for a direct request, or undefined when it must stay silent. */
  voice(text: string): string | undefined {
    try {
      if (!this.#speakable(text)) return undefined;
      const spoken = this.#voice(text);
      return spoken && !this.#speakable(spoken) ? undefined : spoken;
    } catch {
      return undefined;
    }
  }

  #speakable(text: string, tts: ModerationLogEntry["tts"] = "blocked"): boolean {
    const { verdict, matches } = this.#judge(text, "tts");
    if (verdict.tts !== "" || !text.trim()) return true;
    this.#record(
      "tts",
      verdict,
      matches,
      text,
      tts,
      tts === "removed" ? "Retirado de la cola de voz" : "Lectura cancelada",
    );
    return false;
  }

  /** Final gate for any text about to be spoken. */
  canSpeak(text: string, queued = false): boolean {
    return this.#speakable(text, queued ? "removed" : "blocked");
  }

  /** Gate for text leaving through a webhook. */
  canSend(template: string, values: Readonly<Record<string, string | undefined>>): boolean {
    return TEXT_KEYS.every((key) => {
      const value = values[key];
      if (!value || !new RegExp(`\\{${key}\\}`, "i").test(template)) return true;
      return this.#judge(value, "event").verdict.action === "allow";
    });
  }

  // ---- events ----

  /** Walks a TikTok payload and replaces every name and free-text field. */
  #scrub<T>(value: T, depth = 0): T {
    if (depth > 8 || value === null || typeof value !== "object") return value;
    if (Array.isArray(value)) {
      let changed = false;
      const next = value.map((item) => {
        const out = this.#scrub(item, depth + 1);
        if (out !== item) changed = true;
        return out;
      });
      return (changed ? next : value) as T;
    }
    const source = value as Record<string, unknown>;
    let out: Record<string, unknown> | undefined;
    const set = (key: string, next: unknown) => {
      if (next === source[key]) return;
      out ??= { ...source };
      out[key] = next;
    };
    for (const [key, item] of Object.entries(source)) {
      if (typeof item === "string") {
        if (key === "nickname" || key === "uniqueId" || key === "displayName" || key === "username") {
          const safe = this.safeName(item);
          set(key, safe);
          if (safe !== item && source.userId === item && !this.#name(item).allowed)
            set("userId", `mod-${hash(item)}`);
        } else if (key === "giftName") set(key, this.#gift(item));
        else if (key === "description") set(key, this.#text(item, "event") ?? "");
      } else if (typeof item === "object") set(key, this.#scrub(item, depth + 1));
    }
    return (out ?? value) as T;
  }

  /** Carries what speech needs to know from a TikTok event to its unified copy. */
  link(from: object, to: object): void {
    const origin = this.#origins.get(from);
    if (origin) this.#origins.set(to, origin);
  }

  /** Safe copy of any payload holding viewer names (points, session status). */
  scrubNames<T>(value: T): T {
    try {
      return this.#scrub(value);
    } catch {
      throw new Error("Moderation failed");
    }
  }

  moderateLive(event: LiveEvent, options: { simulated?: boolean } = {}): LiveEvent | undefined {
    try {
      if (this.#liveSeen.has(event)) return event;
      let out: LiveEvent = this.#scrub(event);
      const sender =
        "user" in event && !options.simulated ? `tiktok:${event.user.userId || event.user.uniqueId}` : "";
      let censored = false;
      if (out.type === "chat") {
        const comment = this.#text(out.comment, "comment", { sender });
        if (comment === undefined) return undefined;
        censored = this.#judge(out.comment, "comment").verdict.action !== "allow";
        if (comment !== out.comment) out = { ...out, comment };
      } else if (out.type === "question") {
        const question = this.#text(out.question, "comment", { sender });
        if (question === undefined) return undefined;
        if (question !== out.question) out = { ...out, question };
      }
      const name = "user" in event ? event.user.nickname : "";
      this.#origins.set(out, {
        censored,
        ...(name && this.#name(name).allowed ? { name } : {}),
        ...(sender ? { sender } : {}),
      });
      this.#liveSeen.add(out);
      return out;
    } catch {
      return undefined;
    }
  }

  #user(user: UnifiedUser): UnifiedUser {
    const displayName = this.safeName(user.displayName);
    const username = this.safeName(user.username);
    if (displayName === user.displayName && username === user.username) return user;
    if (this.#name(user.displayName).allowed && this.#name(user.username).allowed)
      return { ...user, displayName, username };
    const neutral = this.#settings.neutralName;
    const leaks = user.id !== undefined && username !== user.username && user.id.includes(user.username);
    return {
      ...user,
      displayName: neutral,
      username: neutral,
      ...(leaks ? { id: `mod-${hash(user.id!)}` } : {}),
    };
  }

  #message(message: UnifiedMessage, safe: string): UnifiedMessage {
    if (safe !== message.text) return { text: safe, fragments: [{ type: "text", text: safe }] };
    let changed = false;
    const fragments = message.fragments.map((f) => {
      if (f.type === "mention") {
        const shown = f.text.replace(/^@/, "");
        const name = f.username ?? shown;
        const safeName = this.safeName(name);
        const safeShown = this.safeName(shown);
        if (safeName === name && safeShown === shown) return f;
        changed = true;
        if (this.#name(name).allowed && this.#name(shown).allowed)
          return { ...f, text: `@${safeShown}`, ...(f.username ? { username: safeName } : {}) };
        return { type: "text" as const, text: `@${this.#settings.neutralName}` };
      }
      if (f.type === "text" && !message.text.includes(f.text)) {
        const text = this.#text(f.text, "comment");
        if (text === f.text) return f;
        changed = true;
        return { ...f, text: text ?? "***" };
      }
      if (
        f.type === "emote" &&
        /[a-z]{4}/i.test(f.text) &&
        this.#judge(f.text, "event").verdict.action !== "allow"
      ) {
        changed = true;
        return { type: "text" as const, text: "***" };
      }
      return f;
    });
    if (!changed) return message;
    return { text: fragments.map((f) => f.text).join(""), fragments };
  }

  /**
   * Safe copy of a unified event, or undefined when it must not be delivered.
   * `release` republishes a held event if the block is undone.
   */
  moderate(
    event: UnifiedEvent,
    options: { preview?: boolean; recheck?: boolean; release?: (event: UnifiedEvent) => void } = {},
  ): UnifiedEvent | undefined {
    try {
      this.#hotReload();
      const tracked = !options.preview && !options.recheck;
      if (tracked && this.#seen.has(event.id)) return this.#seen.get(event.id);
      const out = this.#moderate(event, options);
      const origin = this.#origins.get(event);
      if (out && origin) this.#origins.set(out, origin);
      if (tracked && !(event.type === "gift" && event.gift.streaking))
        remember(this.#seen, event.id, out, 2000);
      return out;
    } catch {
      this.#record("event", failed(), [], "", "blocked", "Evento descartado");
      return undefined;
    }
  }

  #moderate(
    event: UnifiedEvent,
    options: { preview?: boolean; recheck?: boolean; release?: (event: UnifiedEvent) => void },
  ): UnifiedEvent | undefined {
    const quiet = options.preview === true || options.recheck === true;
    const author = event.user;
    const sender =
      quiet || event.simulated || !author ? "" : `${event.platform}:${author.id ?? author.username}`;
    const release = options.release;
    const opts = {
      ...(sender ? { sender } : {}),
      quiet,
      ...(release
        ? {
            release: () => {
              const again = this.moderate(event, { recheck: true });
              if (again) release(again);
            },
          }
        : {}),
    };
    let out: UnifiedEvent = event;
    let changed = false;
    const patch = (fields: Record<string, unknown>) => {
      out = { ...out, ...fields } as UnifiedEvent;
      changed = true;
    };
    if (author) {
      const user = this.#user(author);
      if (user !== author) patch({ user });
    }
    const optional = (text: string | undefined, key: string, type: ModerationContentType) => {
      if (!text) return;
      const safe = this.#text(text, type, opts);
      if (safe === text) return;
      if (safe === undefined) {
        const copy = { ...out } as Record<string, unknown>;
        delete copy[key];
        out = copy as unknown as UnifiedEvent;
        changed = true;
      } else patch({ [key]: safe });
    };
    const recipient = (r: { readonly id?: string; readonly displayName: string } | undefined) => {
      if (!r) return;
      const displayName = this.safeName(r.displayName);
      if (displayName !== r.displayName) patch({ recipient: { ...r, displayName } });
    };
    switch (event.type) {
      case "chat": {
        // TikTok appends emote ids as fragments; they are not part of the text.
        const tiktok = event.platform === "tiktok" && !event.simulated;
        const joined = event.message.fragments
          .filter((f) => !(tiktok && f.type === "emote"))
          .map((f) => f.text)
          .join("");
        let safe = this.#text(event.message.text, "comment", opts);
        if (safe !== undefined && joined && joined !== event.message.text) {
          const other = this.#text(joined, "comment", { quiet });
          if (other === undefined) safe = undefined;
          else if (this.#judge(joined, "comment").verdict.action !== "allow") safe = other;
        }
        if (safe === undefined) return undefined;
        const message = this.#message(event.message, safe);
        if (message !== event.message) {
          patch({ message });
          if (event.id.includes(event.message.text.slice(0, 24)) && event.message.text)
            patch({ id: `${event.platform}:mod-${hash(event.id)}` });
        }
        break;
      }
      case "question": {
        const question = this.#text(event.question, "comment", opts);
        if (question === undefined) return undefined;
        if (question !== event.question) patch({ question });
        break;
      }
      case "gift": {
        const name = this.#gift(event.gift.name);
        if (name !== event.gift.name) patch({ gift: { ...event.gift, name } });
        recipient(event.recipient);
        break;
      }
      case "giftSubscribe":
        if (event.gifter) {
          const gifter = this.#user(event.gifter);
          if (gifter !== event.gifter) patch({ gifter });
        }
        recipient(event.recipient);
        break;
      case "subscribe":
      case "resubscribe":
      case "bits":
        optional(event.message, "message", "comment");
        break;
      case "moderation":
        if (event.targetDisplayName) {
          const target = this.safeName(event.targetDisplayName);
          if (target !== event.targetDisplayName) patch({ targetDisplayName: target });
        }
        optional(event.reason, "reason", "event");
        break;
      case "system":
        if (event.originalType !== "emote" && event.text) {
          const text = this.#text(event.text, "event", opts);
          if (text === undefined) return undefined;
          if (text !== event.text) patch({ text });
        }
        break;
      case "streamEnd":
        if (event.simulated) {
          const reason = this.#text(event.reason, "event", opts) ?? "ended";
          if (reason !== event.reason) patch({ reason });
        }
        break;
      default:
        break;
    }
    if ("tier" in event && event.tier && this.#judge(event.tier, "event").verdict.action !== "allow")
      patch({ tier: "" });
    const reason = event.metadata.reason;
    if (typeof reason === "string" && reason && this.#judge(reason, "event").verdict.action !== "allow")
      patch({ metadata: { ...event.metadata, reason: "" } });

    // The raw payload must not carry what was just removed.
    const source = event.source as Record<string, unknown> | null;
    if (event.platform === "tiktok" && !event.simulated && source && typeof source === "object") {
      const scrubbed = this.#scrub(source);
      if (scrubbed !== source || changed) {
        const copy: Record<string, unknown> = { ...scrubbed };
        if (out.type === "chat" && "comment" in copy) copy.comment = out.message.text;
        if (out.type === "question" && "question" in copy) copy.question = out.question;
        out = { ...out, source: copy } as UnifiedEvent;
      }
    } else if (changed) {
      out = { ...out, source: { moderated: true } } as UnifiedEvent;
    } else if (event.platform !== "tiktok" && !event.simulated && this.#rawUnsafe(source, 0)) {
      out = { ...out, source: { moderated: true } } as UnifiedEvent;
    }
    if (changed && !this.#origins.has(event)) {
      const said =
        event.type === "chat" ? event.message.text : "message" in event ? (event.message ?? "") : "";
      const censored = said !== "" && this.#judge(said, "comment").verdict.action !== "allow";
      const name = author && this.#name(author.displayName).allowed ? author.displayName : "";
      this.#origins.set(out, { censored, ...(name ? { name } : {}), ...(sender ? { sender } : {}) });
    } else if (sender && !this.#origins.has(out) && !this.#origins.has(event))
      this.#origins.set(out, { censored: false, sender });
    return out;
  }

  /** Looks for viewer-written fields that only exist in another platform's raw payload. */
  #rawUnsafe(value: unknown, depth: number): boolean {
    if (depth > 6 || value === null || typeof value !== "object") return false;
    if (Array.isArray(value)) return value.slice(0, 50).some((v) => this.#rawUnsafe(v, depth + 1));
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string") {
        if (/^(text|content|message|system_message|user_input|title|reason|simpleText)$/.test(key)) {
          if (item && this.#judge(item, "event").verdict.action !== "allow") return true;
        } else if (/(name|login|slug)$/i.test(key) && !/(reward|badge|emote|game|category)/i.test(key)) {
          if (item && !this.#name(item).allowed) return true;
        }
      } else if (this.#rawUnsafe(item, depth + 1)) return true;
    }
    return false;
  }
}
