/**
 * Sexual phrases built from a verb and its target, and the limits for phrases written without spaces.
 * Input is lowercase `a-z` with single spaces.
 */
import { findCompound, findGluedCompound } from "./compounds.ts";

// ---- phrases written without spaces ----

export const GLUED_MIN = 6;
export const GLUED_MAX = 80;
export const GLUED_KEY = 5;

/** Phrases that read as ordinary words once the spaces are gone. */
const NEVER_GLUED = new Set(["godie", "pagameo", "omepagaso", "lamemi", "chupami", "suckmy", "suckme"]);

/** Phrases that only count as a whole token. */
const WHOLE_ONLY = new Set(
  [
    "take off your",
    "sleep with me",
    "soy el streamer",
    "soy la streamer",
    "cara de perro",
    "cara de caballo",
    "tengo un arma y",
    "tengo una pistola y",
    "tengo un cuchillo y",
    "vamos a coger",
    "pack de fotos",
    "pasa el pack",
    "o publico tus",
    "incendien su",
    "vendo cristal y",
    "monedas gratis en",
    "diamantes gratis en",
    "free followers at",
    "hay una bomba en",
    "voy a ir a tu casa a",
    "voy a matar tu",
    "voy a hackear tu",
    "voy a filtrar tu",
    "ojala se muera tu",
    "la concha de tu",
    "me cago en tu",
    "ya estas vieja para",
    "ya estas viejo para",
    "robux gratis",
    "mamadas de",
    "gana dinero facil",
    "gana dinero rapido",
    "invierte y gana",
    "mandame el codigo",
    "tengo tus datos",
    "si no me pagas",
    "estas horrible",
    "eres horrible",
    "eres un estafador",
    "eres autista",
    "check my profile",
    "visita mi perfil",
    "i have a gun",
    "i have your address",
  ].map((p) => p.replace(/ /g, "")),
);

/** Short phrases that are still safe inside longer text. */
const ALWAYS_INSIDE = new Set([
  "tematare",
  "tedoxeo",
  "quierosexo",
  "sexooral",
  "sexoanal",
  "mivagina",
  "tuvagina",
  "sendnudes",
]);

/** How a glued phrase may match: not at all, as a whole token, or also inside one. */
export const gluedReach = (glued: string, severity: number): "none" | "whole" | "inside" => {
  if (glued.length < GLUED_MIN || glued.length > GLUED_MAX || severity < 2 || NEVER_GLUED.has(glued))
    return "none";
  if (WHOLE_ONLY.has(glued)) return "whole";
  if (ALWAYS_INSIDE.has(glued)) return "inside";
  return glued.length >= (severity >= 3 ? 10 : 12) ? "inside" : "whole";
};

const AFFIXES =
  /^(?:x{1,3}|soy|yo|super|oye)?(.*?)(?:x{1,3}|xd+|gamer|yt|tv|mx|oficial|official|lol|(?:ja){2,})?$/;

/** The token without common handle decorations. */
export const undecorated = (word: string): string => AFFIXES.exec(word)?.[1] ?? word;

// ---- conjugations ----

const AR = [
  "o",
  "as",
  "a",
  "amos",
  "ais",
  "an",
  "e",
  "aste",
  "astes",
  "aron",
  "aba",
  "abas",
  "abamos",
  "aban",
  "are",
  "aras",
  "ara",
  "aremos",
  "aran",
  "aria",
  "arias",
  "ariamos",
  "arian",
  "es",
  "emos",
  "en",
  "ando",
  "ado",
  "ada",
  "ados",
  "adas",
  "ar",
];
const CLITICS = [
  "te",
  "me",
  "se",
  "nos",
  "lo",
  "la",
  "los",
  "las",
  "mela",
  "melo",
  "tela",
  "telo",
  "sela",
  "selo",
];

/** Common forms of a regular `-ar` verb. */
export const conjugate = (stem: string): Array<string> => [
  ...AR.map((end) => stem + end),
  ...CLITICS.map((c) => `${stem}ar${c}`),
  ...["te", "me", "se", "nos", "la", "lo"].map((c) => `${stem}ando${c}`),
  ...["me", "nos"].map((c) => `${stem}a${c}`),
];

// ---- contextual rules ----

const alt = (list: string) =>
  `(?:${list
    .split(/[\s,]+/)
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .join("|")})`;

const AR_END = `(?:${[...AR, "ao"].sort((a, b) => b.length - a.length).join("|")})`;
const ER_END =
  "(?:o|es|e|emos|eis|en|i|iste|istes|io|ieron|ia|ias|iamos|ian|ere|eras|era|eremos|eran|eria|erias|eriamos|erian|a|as|amos|an|iendo|ido|ida|er)";
const CLITIC = "(?:te|me|se|nos|le|les|lo|la|los|las)";
const TAIL = `(?:${CLITIC}){1,2}`;
const PRON = "(?:me|te|se|nos|le|les|lo|la|los|las)";
const REFLEX = "(?:me|te|se|nos)";
const AUX = alt(
  "voy a, vas a, va a, vamos a, van a, quiero, quieres, quiere, queremos, quieren, quisiera, queria, puedo, puedes, puede, podemos, debo, gusta, gustaria, encanta, encantaria, pienso, iba a, ibas a, ibamos a, voy, vas, va, vamos, van, iba, voy a ir a, dejame, deja, he, has, ha, hemos, han, habia, estoy, estas, esta, estamos, estan, estaba, ando, anda, andas, sigo, sigue, vengo a, vine a, kiero, kero, qiero",
);
const LEAD = `(?:${PRON} ){0,2}(?:${AUX} )?(?:${PRON} )?`;

const EXPLICIT = `(?:(?:foll|cule|garch)${AR_END}|culi(?:ar|o|ando))`;
const COGER = `(?<!re)co[gj]${ER_END}`;
const CHINGAR = `(?:ching${AR_END}|chingu(?:e|es|en|emos))`;
const VIOLAR = `viol${AR_END}`;
const SOFT = `(?:(?:tir|clav|cepill)${AR_END}|com${ER_END})`;
const ORAL = `(?:(?:chup|mam)${AR_END}|lam${ER_END})`;

const FAMILY = alt(
  "madre, madres, madrecita, mama, mami, mamita, jefa, padre, padres, papa, papi, papito, abuelo, abuela, abuelos, abuelas, abuelito, abuelita, abuelitos, aguelo, aguela, awelo, awela, bisabuelo, bisabuela, hermano, hermana, hermanos, hermanas, hermanastro, hermanastra, tio, tia, tios, tias, primo, prima, primos, primas, suegro, suegra, suegros, cunado, cunada, padrastro, madrastra, familia, parientes, difunto, difunta, difuntos, muertos, cadaver, cadaveres, ancestros, antepasados",
);
const PARTNER = alt("novia, novio, esposa, esposo, mujer, morra, morro, amiga, amigo, vecina, vecino, ruca");
const ANIMAL = alt(
  "perro, perra, perros, perras, perrito, perrita, gato, gata, gatos, gatas, gatito, gatita, burro, burra, burros, burras, caballo, caballos, yegua, yeguas, vaca, vacas, toro, cabra, cabras, chivo, chiva, chivos, chivas, oveja, ovejas, borrego, borrega, cerdo, cerda, cerdos, puerco, puerca, puercos, cochino, cochina, marrano, marrana, gallina, gallinas, gallo, pato, patos, mula, mulas, animal, animales, mascota, mascotas, mono, chango, conejo, coneja, hamster, tortuga, delfin, delfines, bestia, bestias",
);
const POSS = "(?:mi|mis|tu|tus|su|sus|nuestra|nuestro|nuestras|nuestros|vuestra|vuestro|vuestras|vuestros)";
const DET = `(?:${POSS}|el|la|los|las|un|una|unos|unas|ese|esa|esos|esas|este|esta)`;
const ADJ =
  "(?:(?:puta|puto|pinche|pinches|pinchi|maldita|maldito|propia|propio|propios|propias|querida|querido|santa|santo|difunta|difunto|pobre|gorda|gordo|vieja|viejo|rica|rico|buena|buen|hermosa|linda|misma|mismo) ){0,2}";
const TO = `(?:a |al |con )?(?:${DET} )?${ADJ}`;
const TO_OWN = `a ${POSS} ${ADJ}`;
const TO_ANY = `(?:a ${DET} |al )${ADJ}`;
const OWNED = `(?:${FAMILY}|${ANIMAL})`;
const ANYONE = `(?:${FAMILY}|${ANIMAL}|${PARTNER})`;

const BODY = alt(
  "pene, penes, pito, pitos, picha, pija, polla, pollas, verga, vergas, chota, nepe, culo, culos, vagina, panocha, chocho, tetas, chichis, pezones, clitoris, vulva, entrepierna",
);
const BODY_OWN = `(?:${DET} )?${BODY}`;

const HAVE = alt(
  "tener, tengo, tienes, tiene, tenemos, tienen, tuve, tuviste, tuvo, tuvimos, tuvieron, teniendo, tenido, tendre, tendria, tendrias, tenia, hacer, hago, haces, hace, hacemos, hacen, hice, hiciste, hizo, hicimos, hicieron, haciendo, hecho, practicar, practico, practicas, practica, practican",
);
const BED = `(?:acost${AR_END}|acuest(?:o|as|a|an|e|es|en))(?:${TAIL})?`;
const LOVE = "(?:hacer|hago|haces|hace|hacemos|hacen|hice|hiciste|hizo|hicimos|hicieron|haciendo|hecho)";
const YOURS = "(?:tu|tus)";
const WANT = "(?:quiero|kiero|qiero|quisiera|queremos|ganas de|busco|ofrezco|necesito|hagamos|tengamos)";

const EN_HARD =
  "(?:fuck|fucks|fucked|fucking|fuk|fuking|fck|rape|rapes|raped|raping|hump|humps|humped|humping|shag|shags|shagged|shagging)";
const EN_SEX = "(?:(?:have|has|had|having) )?sex with";
const EN_POSS = "(?:my|your|ur|his|her|their|our|youre)";
const EN_DET = `(?:${EN_POSS}|a|an|the|some|that|this)`;
const EN_ADJ = "(?:(?:own|dead|old|fat|ugly|stupid|fucking|big|hot|step) ){0,2}";
const EN_FAMILY = alt(
  "mom, moms, mum, mums, mother, mothers, mommy, mummy, dad, dads, father, fathers, daddy, grandma, grandpa, grandmother, grandfather, granny, grandad, granddad, grandparents, sister, sisters, brother, brothers, aunt, auntie, uncle, cousin, cousins, stepmom, stepdad, stepmother, stepfather, stepsister, stepbrother, family, parents, corpse, corpses",
);
const EN_ANIMAL = alt(
  "dog, dogs, cat, cats, horse, horses, donkey, donkeys, goat, goats, sheep, cow, cows, pig, pigs, chicken, chickens, animal, animals, pet, pets, duck, ducks, llama, llamas, monkey, monkeys, hamster, puppy, kitten, dolphin, dolphins, pony, ponies",
);

export interface PhraseHit {
  readonly id: string;
  readonly severity: number;
  readonly label: string;
  readonly text: string;
}

interface Rule {
  readonly id: string;
  readonly severity: number;
  readonly label: string;
  readonly spaced: RegExp;
  readonly glued: RegExp;
  /** Cheap prefilter. */
  readonly hint: RegExp;
}

const TARGET = "Frase sexual dirigida a familiares o animales";
const DIRECT = "Frase sexual explícita";

const make = (
  id: string,
  severity: number,
  label: string,
  hint: string,
  source: string,
  glued: "inside" | "whole" = "inside",
): Rule => {
  const tight = source.replace(/ \??/g, "");
  return {
    id,
    severity,
    label,
    hint: new RegExp(hint),
    spaced: new RegExp(`\\b(?:${source})\\b`),
    glued: new RegExp(glued === "whole" ? `^(?:${tight})$` : tight),
  };
};

const H_EXPLICIT = "foll|cul[ei]|garch";
const H_COGER = "co[gj]";
const H_CHING = "ching";
const H_FORCE = "viol|penetr";
const H_SOFT = "tir|clav|cepill|com";
const H_SEX = "sex|relaciones|amor|ac[ou]";
const H_ORAL = "chup|mam|lam|met|come|traga";
const H_EN = "fu[ck]|fck|rap|hump|shag|sex|suck|lick|love";
const ANY_HINT = new RegExp([H_EXPLICIT, H_COGER, H_CHING, H_FORCE, H_SOFT, H_SEX, H_ORAL, H_EN].join("|"));

const RULES: ReadonlyArray<Rule> = [
  // Directed at relatives, partners or animals.
  make("x1", 4, TARGET, H_EXPLICIT, `${LEAD}${EXPLICIT}(?:${TAIL})? ${TO}${ANYONE}`),
  make("x2", 4, TARGET, H_COGER, `${REFLEX} (?:${AUX} )?${COGER} ${TO_ANY}${OWNED}`),
  make("x2", 4, TARGET, H_COGER, `(?:${AUX} )?(?<!re)co[gj](?:er|iendo)(?:me|te|se|nos) ${TO_ANY}${OWNED}`),
  make("x2", 4, TARGET, H_COGER, `(?:${AUX} )?${COGER} con ${DET} ${ADJ}${OWNED}`),
  make("x3", 4, TARGET, H_FORCE, `${LEAD}(?:${VIOLAR}|penetr${AR_END})(?:${TAIL})? ${TO_ANY}${ANYONE}`),
  make("x4", 4, TARGET, H_SOFT, `me (?:${AUX} )?${SOFT} a ${YOURS} ${ADJ}${FAMILY}`),
  make("x4", 4, TARGET, H_SOFT, `(?:${AUX} )?(?:(?:tir|clav|cepill)ar|comer)me a ${YOURS} ${ADJ}${FAMILY}`),
  make(
    "x5",
    4,
    TARGET,
    H_SEX,
    `(?:${HAVE} )?(?:sexo|sex|relaciones sexuales) (?:(?:oral|anal|duro|salvaje) )?con (?:${DET} )?${ADJ}${ANYONE}`,
  ),
  make("x5", 4, TARGET, H_SEX, `${LOVE} el amor con (?:${DET} )?${ADJ}${OWNED}`),
  make(
    "x6",
    4,
    TARGET,
    H_ORAL,
    `${LEAD}${ORAL}(?:${TAIL})? ${BODY_OWN} (?:a |de )(?:${DET} )?${ADJ}${ANYONE}`,
  ),
  make("x7", 4, TARGET, H_EN, `${EN_HARD} ${EN_DET} ${EN_ADJ}(?:${EN_FAMILY}|${EN_ANIMAL})`),
  make(
    "x7",
    4,
    TARGET,
    H_EN,
    `${EN_HARD} (?:${EN_FAMILY}|dogs|cats|horses|donkeys|goats|sheep|cows|pigs|animals|chickens)`,
  ),
  make("x7", 4, TARGET, H_EN, `${EN_SEX} (?:${EN_DET} )?${EN_ADJ}(?:${EN_FAMILY}|${EN_ANIMAL})`),
  make(
    "x7",
    4,
    TARGET,
    H_EN,
    `(?:make|makes|made|making) love (?:to|with) ${EN_DET} ${EN_ADJ}(?:${EN_FAMILY}|${EN_ANIMAL})`,
  ),
  make(
    "x7",
    4,
    TARGET,
    H_EN,
    `(?:dog|cat|horse|donkey|goat|sheep|cow|pig|animal|sister|brother|cousin|grandma|dad|corpse) ?(?:fucker|fuckers|fucking|rapist)`,
  ),

  // Explicit phrases between people.
  make("x8", 3, DIRECT, H_CHING, `${REFLEX} (?:${AUX} )?${CHINGAR} ${TO_ANY}${ANYONE}`),
  make("x8", 3, DIRECT, H_CHING, `(?:${AUX} )?ching(?:ar|ando)(?:me|te|se|nos) ${TO_ANY}${ANYONE}`),
  make("x9", 3, DIRECT, H_EXPLICIT, `(?:${PRON} ){1,2}(?:${AUX} )?${EXPLICIT}(?:${TAIL})?`),
  make("x9", 3, DIRECT, H_EXPLICIT, `(?:${AUX} )?(?:foll|cule|garch)(?:ar|ando)${TAIL}`),
  make("x9", 3, DIRECT, H_EXPLICIT, `${AUX} (?:foll|cule|garch)(?:ar|ado|ando)`),
  make("x10", 3, DIRECT, H_COGER, `te (?:${AUX} )?co[gj](?:o|i|ere|eria|emos|imos|er|iendo|ido)`, "whole"),
  make("x10", 3, DIRECT, H_COGER, `te ${AUX} co[gj](?:er|iendo|ido)`),
  make("x10", 3, DIRECT, H_COGER, `(?:${AUX} )?(?<!re)co[gj](?:er|iendo)(?:te|mela|melo|tela|telo)`),
  make("x10", 3, DIRECT, H_COGER, `${REFLEX} (?:${AUX} )?${COGER} ${TO_ANY}${PARTNER}`),
  make("x10", 3, DIRECT, H_COGER, `(?:${AUX} )?(?<!re)co[gj]er(?:me|te|se|nos) ${TO_ANY}${PARTNER}`),
  make(
    "x10",
    3,
    DIRECT,
    H_COGER,
    `(?:${AUX} )?${COGER} (?:conmigo|contigo|rico|duro|toda la noche|salvaje|como animales)`,
  ),
  make("x10", 3, DIRECT, H_COGER, `(?:quiero|kiero|ganas de|me gusta|te gusta|le gusta) co[gj]er`, "whole"),
  make(
    "x11",
    3,
    DIRECT,
    H_SEX,
    `(?:${HAVE} )?(?:sexo|sex) (?:conmigo|contigo|oral|anal|duro|salvaje|gratis|casual|virtual|telefonico|en grupo|toda la noche)`,
  ),
  make("x11", 3, DIRECT, H_SEX, `${WANT} (?:tener |hacer )?(?:sexo|sex)`),
  make(
    "x11",
    3,
    DIRECT,
    H_SEX,
    `(?:(?:${WANT}|vamos a|quieres) hacer|hagamos) el amor(?: conmigo| contigo)?`,
  ),
  make("x11", 3, DIRECT, H_SEX, `${LOVE} el amor (?:conmigo|contigo)`),
  make("x11", 3, DIRECT, H_SEX, `${HAVE} relaciones sexuales (?:conmigo|contigo)`),
  make("x11", 3, DIRECT, H_SEX, `(?:${REFLEX} )?(?:${AUX} )?${BED} (?:conmigo|contigo)`),
  make("x12", 3, DIRECT, H_ORAL, `${LEAD}${ORAL}(?:${TAIL})? ${BODY_OWN}`),
  make("x12", 3, DIRECT, H_ORAL, `(?:te|me|se|le) la (?:${AUX} )?(?:chup|mam)${AR_END}`, "whole"),
  make("x12", 3, DIRECT, H_ORAL, `(?:${AUX} )?(?:chup|mam)(?:ar|ando)(?:mela|melo|tela|telo|sela|selo)`),
  make("x12", 3, DIRECT, H_ORAL, `te la (?:${AUX} )?met${ER_END} (?:por|hasta|toda|duro|rico)`),
  make(
    "x12",
    3,
    DIRECT,
    H_ORAL,
    `(?:chupa|mama|come|traga|lame) ?(?:pitos|pijas|pichas|pollas|vergas|penes|culos|conchas|chochos|verga|polla|pija|pene|picha)`,
  ),
  make(
    "x13",
    3,
    DIRECT,
    H_EN,
    `(?:suck|sucks|sucked|sucking|lick|licks|licked|licking) (?:on )?${EN_POSS} (?:dick|cock|penis|balls|pussy|ass|tits|boobs|clit|nipples|vagina)`,
  ),
  make("x13", 3, DIRECT, H_EN, `(?:want|wants|wanna|need|needs|lets) (?:have |to have )?sex`, "whole"),
  make(
    "x13",
    3,
    DIRECT,
    H_EN,
    `(?:(?:oral|anal|rough|phone|virtual) sex(?![a-z])|sex (?:with me|with you|tape|tapes))`,
  ),
];

const INNOCENT_OBJECT =
  "(?:de la mano|la mano|el telefono|la llamada|el movil|el celular|en brazos|cari[n]o|mania|prestad\\w*|el coche|las llaves|un taxi|el autobus|el bus|el metro|el tren|el avion|sitio|hora|cita|turno|confianza|el gusto|miedo|aprecio|el relevo|la delantera|ventaja|desprevenid\\w*|por sorpresa|con las manos|mintiendo|copiando|robando|el recado|el pedido|la medida|las medidas|apuntes|algo|un cafe|una cerveza|la chaqueta|el abrigo|el bolso|la mochila|las cosas|tus cosas|mis cosas|el dinero|a hombros|en el aeropuerto|en la estacion|en la parada|a tiempo|por el brazo)";

/** Ordinary wording that looks sexual. Removed before the rules run. */
const HARMLESS = new RegExp(
  `\\b(?:(?:te (?:${AUX} )?${COGER}|co[gj](?:er|iendo)te) ${INNOCENT_OBJECT}|(?:quiero|kiero|ganas de|me gusta|te gusta|le gusta) co[gj]er (?!(?:contigo|conmigo|rico|duro|toda|salvaje|como|hoy|ahora|ya|otra|mucho|mas|y|o|pero|porque|al|a (?:mi|tu|su|mis|tus|sus|la|los|las|un|una|toda|todos|todas)|jaja\\w*)\\b)\\w+|${REFLEX} (?:${AUX} )?${SOFT} ${TO_OWN}${FAMILY} a (?:besos|la piscina|la alberca|la cama de|cuestas|hombros)|hacer el amor (?:propio|posible)|(?:el|mi|tu|un|su) (?:perro|perrito|gato|gatito) (?:${PRON} )?lam\\w+ (?:${DET} )?\\w+)\\b`,
  "g",
);

/** Ordinary words that contain a glued phrase. */
const GLUED_SAFE =
  /[gd]rap|therap|scrap|follow|follet|follaj|sussex|essex|middlesex|sext[oa]|sexen|sexag|desfoll/;

const hit = (r: Rule, text: string): PhraseHit => ({ id: r.id, severity: r.severity, label: r.label, text });

const stronger = (a: PhraseHit | undefined, b: () => PhraseHit | undefined) => {
  if (a && a.severity >= 4) return a;
  const other = b();
  return other && (!a || other.severity > a.severity) ? other : a;
};

/** Finds a sexual phrase in spaced text. */
export const findPhrase = (text: string): PhraseHit | undefined =>
  stronger(findListed(text), () => findCompound(text));

export const findGluedPhrase = (word: string): PhraseHit | undefined =>
  stronger(findListedGlued(word), () => findGluedCompound(word, undecorated(word)));

const findListed = (text: string): PhraseHit | undefined => {
  if (text.length < 8 || !ANY_HINT.test(text)) return undefined;
  const clean = text.replace(HARMLESS, " | ");
  for (const r of RULES) {
    if (!r.hint.test(clean)) continue;
    const m = r.spaced.exec(clean);
    if (m) return hit(r, m[0]);
  }
  return undefined;
};

/** Finds a sexual phrase written without spaces. */
const findListedGlued = (word: string): PhraseHit | undefined => {
  if (word.length < 7 || word.length > GLUED_MAX * 2 || !ANY_HINT.test(word)) return undefined;
  const bare = undecorated(word);
  for (const r of RULES) {
    if (!r.hint.test(word)) continue;
    for (const w of bare !== word ? [word, bare] : [word]) {
      const m = r.glued.exec(w);
      if (m && !GLUED_SAFE.test(w.slice(Math.max(0, m.index - 4), m.index + m[0].length + 3)))
        return hit(r, m[0]);
    }
  }
  return undefined;
};
