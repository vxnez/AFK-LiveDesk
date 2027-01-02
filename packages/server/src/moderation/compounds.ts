/**
 * Vulgar Spanish verbs with their conjugations, compounds (`cogeburros`) and misspellings.
 * Both the input and the rules are reduced to a sound-alike spelling before matching.
 */

const foldLetters = (word: string): string =>
  word
    .replace(/ph/g, "f")
    .replace(/ch/g, "C")
    .replace(/(?:h|gu|w)(?=ue)/g, "u")
    .replace(/h/g, "")
    .replace(/gu(?=[ei])/g, "g")
    .replace(/qu|ck|q/g, "k")
    .replace(/c(?=[ei])/g, "s")
    .replace(/c/g, "k")
    .replace(/g(?=[ei])/g, "j")
    .replace(/z/g, "s")
    .replace(/[vw]/g, "b")
    .replace(/ll/g, "y")
    .replace(/C/g, "ch");

/** Sound-alike spelling of one lowercase word. */
const sound = (word: string): string => foldLetters(word).replace(/([a-z])\1+/g, "$1");

/** Applies `sound` to the literal text of a pattern. Patterns must not use backslash escapes. */
const fold = (source: string): string => source.split(" ").map(sound).join(" ");

/** What may follow a short target inside a glued token. */
const END = "(?=$|x|gamer|yt|tv|mx|ofisial|lol|ja)";

/** Joins a folded pattern. Squeezed input keeps one letter where two words share it. */
const glue = (source: string): string =>
  source
    .replace(/ \?/g, "")
    .replace(/ ([a-z])/g, "$1?")
    .replace(/ /g, "");

const words = (list: string) => list.split(/[\s,]+/).filter(Boolean);
interface Trie {
  end: boolean;
  next: Map<string, Trie>;
}
const emit = (node: Trie): string => {
  const branches = [...node.next].map(([c, child]) => c + emit(child));
  if (branches.length === 0) return "";
  const body = branches.length === 1 && !node.end ? branches[0]! : `(?:${branches.join("|")})`;
  return node.end ? `${body}?` : body;
};
/** Alternation of literal words, shared prefixes merged so it stays fast. */
const group = (items: ReadonlyArray<string>) => {
  const root: Trie = { end: false, next: new Map() };
  for (const item of items) {
    let node = root;
    for (const c of fold(item)) {
      let child = node.next.get(c);
      if (!child) {
        child = { end: false, next: new Map() };
        node.next.set(c, child);
      }
      node = child;
    }
    node.end = true;
  }
  return `(?:${emit(root)})`;
};
/** Target sets stay out of the patterns; a pattern is built only with the targets present in the input. */
const SETS: Array<ReadonlySet<string>> = [];
const ENDS = new Set<number>();
const targets = (items: ReadonlyArray<string>, mustEnd = false) => {
  const id = SETS.push(new Set(items.map(sound))) - 1;
  if (mustEnd) ENDS.add(id);
  return `<${id}>`;
};
const union = (...parts: Array<string>) =>
  targets(parts.flatMap((p) => (p.startsWith("<") ? [...SETS[Number(p.slice(1, -1))]!] : [p])));
const alt = (list: string) => group(list.includes(",") ? list.split(",").map((w) => w.trim()) : words(list));

/** `burr/o` gives both genders, plurals and diminutives; `cabr/a` one gender; `animal` just the plural. */
const nouns = (list: string, plural = false): Array<string> => {
  const out: Array<string> = [];
  for (const item of words(list)) {
    const [stem, kind] = item.split("/") as [string, string | undefined];
    const genders = kind === "o" ? ["o", "a"] : kind ? [kind] : [];
    if (genders.length === 0) {
      const many = /[aeiou]$/.test(stem) ? `${stem}s` : `${stem}es`;
      out.push(...(plural ? [many] : [stem, many]));
      continue;
    }
    for (const g of genders) {
      const small = `${stem.replace(/c$/, "qu").replace(/g$/, "gu").replace(/z$/, "c")}${g === "o" ? "ito" : "ita"}`;
      for (const form of [`${stem}${g}`, small]) out.push(...(plural ? [`${form}s`] : [form, `${form}s`]));
    }
  }
  return out;
};

const AR = alt(
  "o as a amos ais an e aste astes aron aba abas abamos aban are aras ara aremos aran aria arias ariamos arian es emos en ando ado ada ados adas ao ar asteis arse ase asen",
);
const ER = alt(
  "o es e emos eis en i iste istes io imos ieron ia ias iamos ian ere eras era eremos eran eria erias eriamos erian a as amos an iendo ido ida idos idas er iera ieras ieran",
);
const DOER = "(?:[ae]d?or(?:a|es|as)?)";
const TAIL = "(?:(?:te|me|se|nos|le|les|lo|la|los|las|os)(?:l[oa]s?)?)";
const REFLEX = "(?:me|te|se|nos|os)";
const PRON = "(?:me|te|se|nos|le|les|lo|la|los|las|os)";
const AUX = alt(
  "voy a, vas a, va a, vamos a, van a, voya, voa, vas, va, vamos, van, iba a, ibas a, ibamos a, iban a, iba, quiero, quieres, quiere, queremos, quieren, quisiera, quisieras, queria, querias, kero, qiero, qieres, kere, keres, puedo, puedes, puede, podemos, pueden, podria, podrias, podriamos, deberia, deberias, gusta, gustaria, encanta, encantaria, pienso, piensas, piensa, dejame, deja, he, has, ha, hemos, han, habia, habias, habria, habrias, hubiera, hubieras, hubiese, hubieses, haya, hayas, estoy, estas, esta, estamos, estan, estaba, estabas, ando, anda, andas, andan, sigo, sigue, sigues, vengo a, vine a, ven a, vente a, solia, suele, suelo, sueles, suelen, acabo de, acaba de, acabas de, debo, debes, debe, tengo que, tienes que, tiene que, hay que, necesito, necesitas, necesita, prefiero, prefieres, prefiere, fui a, fue a, fuiste a, fueron a",
);

// Verbs. `coger` excludes recoger, escoger, encoger and acoger.
const COG = "(?<!re|es|en|^a| a)co[gj]";
const COGER = `${COG}${ER}`;
const HARD_STEM = "(?:foll|cule|garch|fornic|encul)";
const CULI = "culi(?:ar|o|as|a|amos|an|e|aste|aron|aba|abas|aban|ando|are|aras|aria|arias|arian)";
const HARD = `(?:${HARD_STEM}${AR}|${CULI})`;
const RAPE = `viol${AR}`;
const CHING = `(?:ching${AR}|chingu(?:e|es|en|emos))`;
const JODER = `jod${ER}`;
const SOFT_STEM = "(?:tir|clav|cepill|ensart|empal|pren|embaraz|cach|templ|sing|piol|trajin|desfond|zumb)";
const SOFT_VERBS = `(?:${SOFT_STEM}${AR}|${JODER})`;

const ORAL_STEM = "(?:chup|mam|succion|trag)";
const ORAL = `(?:${ORAL_STEM}${AR}|tragu(?:e|es|en|emos)|lam${ER})`;

const POSS = alt("mi mis tu tus su sus nuestra nuestro nuestras nuestros vuestra vuestro vuestras vuestros");
const DET = `(?:${POSS}|e?l|la|los|las|un|una|unos|unas|ese|esa|esos|esas|este|esta|estos|estas|aquel|aquella|otro|otra|otros|otras|cada|cualquier|dos|tres|cuatro|cinco|diez|cien|mil|varios|varias|muchos|muchas|algun|alguna|algunos|algunas|todos|todas)`;
const ALL = "(?:(?:todo|toda|todos|todas) )?";
const ADJ = `(?:${alt(
  "puta puto putas putos putita pinche pinches pinchi maldita maldito malditos malditas propia propio propios propias querida querido santa santo difunta difunto difuntos difuntas pobre pobres gorda gordo gordas gordos vieja viejo viejos viejas rica rico buena buen bueno buenas buenos hermosa hermoso linda lindo misma mismo chingada chingado jodida jodido perra perro sucia sucio asquerosa asqueroso fea feo senora senor sra sr mejor mejores media medio estupida estupido tonta tonto caliente calientes cachonda cachondo muerta muerto muertos muertas pequena pequeno nueva nuevo otra otro otras otros dos tres ultima ultimo primera primer gran grande enorme flaca flaco sexy sexi bella bello guapa guapo preciosa precioso bonita bonito bendita bendito amada amado unica unico favorita favorito",
)} ){0,2}`;
const TO = `(?:a |al |con |a el )?${ALL}(?:${DET} )?${ADJ}`;
const TO_A = `(?:a (?:${ALL}(?:${DET} )?)|al )${ADJ}`;
const TO_OWN = `a ${ALL}${POSS} ${ADJ}`;
const WITH = `con ${ALL}${DET} ${ADJ}`;
const OF = `(?:de |del )${ALL}(?:${DET} )?${ADJ}`;

// Targets.
const FARM =
  "burr/o perr/o cabr/a chiv/o caball/o vac/a cabrito yegu/a mul/a ovej/a borreg/a borreg/o cerd/o puerc/o cochin/o marran/o chanch/o gallin/a asn/o pollin/o jument/o alpac/a llam/a guajolot/a guajolote becerr/o terner/o novill/o potr/o potranc/a carner/o corder/o camell/o cebr/a jiraf/a animal besti/a mascot/a gat/o pat/o gall/o gans/o pav/o cachorr/o chuch/o vicun/a capibar/a";
const OTHER_ANIMALS =
  "toro buey lechon jabali ganado rebano elefante gorila chimpance delfin ballena tiburon tortug/a iguan/a serpiente culebr/a conej/o hamster cuy cuyo rat/a raton lor/o perico palom/a mapache tlacuache ardill/a os/o leon tigre lob/o zorr/o venad/o cierv/o mon/o chang/o poll/o michi minino firulais pinguino canguro hipopotamo rinoceronte cocodrilo lagart/o ran/a sap/o cuerv/o buitre aguil/a buho lechuz/a foc/a nutria castor huron comadrej/a zorrill/o armadill/o";
const KIN =
  "madre padre madrecita padrecito madrota madraza madrecilla mam/a mami mamacita mamasota mamaza pap/a papi papacito papasote jef/o jefe jefecit/o jefaz/o abuel/o aguel/o awel/o buel/o bisabuel/o tatarabuel/o abuelaz/o abue herman/o hermanastr/o carnal carnal/a nan/o ti/o tiit/o prim/o suegr/o cunad/o padrastr/o madrastr/a hij/o hijastr/o ahijad/o madrin/a padrin/o comadre compadre nuer/a yern/o niet/o sobrin/o familia parentela pariente ancestr/o antepasad/o difunt/o cadaver linaje descendencia progenitor progenitora tata non/o yay/o am/a ap/a amacita apacito mare pare mader pader mdre pdre";
const KIDS =
  "nin/o ninit/o bebe nene nen/a criatur/a infante chamac/o escuincle escuincl/a chiquill/o cria adolescente puber colegial/a escolar";
const PEOPLE_PLURAL = "viej/o muert/o put/o prostitut/a ancian/o monj/a enan/o gord/o embarazad/a";
const PARTNERS =
  "novi/o noviecit/o espos/o mujer mujercita morr/o ruc/o jain/a jermu polol/o jev/a pareja amig/o amiguit/o vecin/o chav/o chic/o";
const PEOPLE = [
  ...nouns(
    `${PARTNERS} ${PEOPLE_PLURAL} senor/a hombre chaval chaval/a hembr/a wach/o guach/o min/a pib/o cham/o maestr/o profesor profesora profe cura travesti trans gay lesbiana homosexual zorr/a ramer/a golf/a tip/o muchach/o joven persona plebe pleb/a flac/o guer/o`,
  ),
  "ex",
];

const ANIMALS = targets([...nouns(FARM), ...nouns(OTHER_ANIMALS)]);
const RELATIVES = targets([...nouns(KIN), ...nouns(KIDS)]);
const FAMILY = union(RELATIVES, "menores", "muertos", "muertas");
const OWNED = union(FAMILY, ANIMALS);
const OTHERS = targets(PEOPLE);
const ANYONE = union(OWNED, OTHERS);
const CHILDREN = targets(nouns("nin/o ninit/o bebe"));

const plurals = (list: string) => nouns(list, true).filter((w) => !/it[oa]s$/.test(w));
const LIVESTOCK =
  "burr/o perr/o cabr/a chiv/o caball/o vac/a yegu/a mul/a ovej/a borreg/o cerd/o puerc/o cochin/o marran/o chanch/o asn/o alpac/a";
/** Targets that make a bare `coge` + noun read as an insult. */
const INSULTS = [
  ...plurals(
    `${LIVESTOCK} animal madre abuel/o aguel/o herman/o prim/o suegr/o cunad/o nin/o cadaver difunt/o ${PEOPLE_PLURAL}`,
  ),
  "menores",
  "travestis",
];
const INSULT_PLURAL = targets(INSULTS);
const ANY_PLURAL = targets([
  ...plurals(
    `${FARM} ${PEOPLE_PLURAL} madre padre abuel/o aguel/o herman/o prim/o ti/o suegr/o cunad/o nin/o bebe cadaver difunt/o toro conej/o mon/o delfin tortug/a os/o lob/o zorr/o mujer hombre chic/o morr/o novi/o espos/o vecin/o amig/o maestr/o hij/o sobrin/o niet/o nene nen/a chamac/o cura gay lesbiana`,
  ),
  "menores",
  "travestis",
  "mamas",
]);
const INSULT_ANY = targets(
  nouns(`${LIVESTOCK} gallin/a madre abuel/o herman/o suegr/o nin/o cadaver put/o`),
  true,
);

// Body parts.
const HARD_BODY =
  "pene pito picha pija polla verga vergota chota nepe culo vagina panocha chocho tetas chichis pezon clitoris vulva entrepierna pinga orto ojete cojon poronga pichula chimbo mecos semen";
const BODY_HARD = targets(nouns(HARD_BODY));
const BODY_COMPOUND = targets([
  ...nouns(HARD_BODY),
  ...words("huevo huevos guebo guebos conchas bicho bichos chimba chimbas anos"),
]);
const BODY_FOOD_SAFE = targets(
  words(
    "pene penes pitos picha pichas pija pijas polla pollas verga vergas chota chotas nepe nepes culos vagina vaginas panocha panochas chocho chochos tetas chichis pezones clitoris pinga pingas orto ortos ojete ojetes poronga porongas pichula pichulas mecos semen",
  ),
);
const PHALLUS = targets(
  words("pene pito picha pija polla verga vergota chota nepe pinga poronga pichula chimbo"),
);
const REAR = targets(words("culo culito orto ojete"));
const DESIRE = alt(
  "quiero, quieres, quiere, queremos, quieren, quisiera, kero, qiero, qieres, keres, ganas de, me gusta, te gusta, le gusta, nos gusta, les gusta, vamos a, ven a, vente a, necesito, necesitas, me encanta, te encanta, le encanta, me gustaria, te gustaria",
);
const HOW = alt(
  "conmigo, contigo, rico, bien rico, duro, bien duro, sabroso, toda la noche, salvaje, como animales, en cuatro, de perrito, sin condon, por el culo",
);

interface CompoundRule {
  readonly id: string;
  readonly severity: number;
  readonly label: string;
  readonly hint: RegExp;
  readonly reach: Reach;
  readonly spaced: string;
  readonly glued: string;
  readonly set: number | undefined;
  readonly built: Map<string, RegExp>;
}

const TARGET = "Frase sexual dirigida a familiares o animales";
const DIRECT = "Frase sexual explícita";

type Reach = "both" | "spaced" | "glued" | "whole";

const HINTS: Record<string, string> = {
  x1: "foy|foli|cul[ei]|garch|fornic|encul",
  x2: "co[gj]",
  x3: "viol|penetr|abus",
  x4: "tir|clav|cepil|ensart|empal|pren|embaraz|cach|templ|sing|piol|trajin|desfond|zumb|jod|com[a-z]+ ?a ?tu",
  x8: "ching",
  x9: "foy|cul[ei]|garch|fornic|encul",
  x10: "co[gj]",
  x12: "chup|mam|succion|trag|lam|come|mete|sopla|besa|masca|muerde|sorbe|sopl",
  x14: "ching|jod|ensart|pren|embaraz|sing|piol|templ|cepil|cach|trajin|mam|chup|lam",
  x15: "pene|pito|pich|pij|poy|verg|chot|nepe|ping|porong|chimb|cul|orto|ojet|desfond|ensart|empal|pren|embaraz|penetr|sodomiz|desvirg|polv",
};
const hintOf = (source: string) => new RegExp(fold(source));
const ANY_HINT = hintOf(Object.values(HINTS).join("|"));

const rule = (id: string, severity: number, source: string, reach: Reach = "both"): CompoundRule => {
  const ref = /<(\d+)>$/.exec(source);
  const head = fold(ref ? source.slice(0, ref.index) : source);
  return {
    id,
    hint: hintOf(HINTS[id]!),
    severity,
    label: severity >= 4 ? TARGET : DIRECT,
    reach,
    spaced: head,
    glued: glue(head.replace("(?<!re|es|en|^a| a)", "(?<!re|(?<!kier)es|en)")),
    set: ref ? Number(ref[1]) : undefined,
    built: new Map(),
  };
};

/** The pattern of a rule for the targets seen in the input, or undefined when none of them fits. */
const pattern = (r: CompoundRule, seen: ReadonlyArray<string>, glued: boolean): RegExp | undefined => {
  if (r.reach === (glued ? "spaced" : "glued")) return undefined;
  let tail = "";
  if (r.set !== undefined) {
    const set = SETS[r.set]!;
    const present = seen.filter((w) => set.has(w));
    if (present.length === 0) return undefined;
    const strict = ENDS.has(r.set);
    tail = `(?:${present
      .sort((a, b) => b.length - a.length)
      .map((w) => (!glued ? w : `${w[0]}?${w.slice(1)}${strict || w.length <= 5 ? END : ""}`))
      .join("|")})`;
  }
  const key = `${glued ? "g" : "s"}${tail}`;
  let re = r.built.get(key);
  if (!re) {
    if (r.built.size > 200) r.built.clear();
    re = new RegExp(
      !glued
        ? `(?<![a-z])(?:${r.spaced}${tail})(?![a-z])`
        : r.reach === "whole"
          ? `^(?:${r.glued}${tail})$`
          : `(?:${r.glued}${tail})`,
    );
    r.built.set(key, re);
  }
  return re;
};

const SELF = `${REFLEX} (?:${AUX} )?`;
const V = (verb: string) => `${verb}(?:${TAIL})?`;

const RULES: ReadonlyArray<CompoundRule> = [
  // Explicit verbs.
  rule("x1", 4, `${V(HARD)} ${TO}${ANYONE}`),
  rule("x1", 4, `(?:${HARD_STEM}|culi)${DOER} ${OF}${ANYONE}`),
  rule("x1", 4, `(?:${HARD_STEM}|culi|foli)a ?${ANY_PLURAL}`),

  // Rape.
  rule("x3", 4, `${V(RAPE)} ${TO}${OWNED}`),
  rule("x3", 4, `${V(`penetr${AR}`)} ${TO_A}${OWNED}`),
  rule(
    "x3",
    4,
    `${V(RAPE)} ${TO}${targets(nouns("mujer hombre chic/o muchach/o senor/a ancian/o novi/o espos/o amig/o vecin/o maestr/o profesor profesora alumn/o estudiante monj/a embarazad/a persona"))}`,
  ),
  rule("x3", 4, `viol${DOER} ${OF}${ANYONE}`),
  rule("x3", 4, `viola ?${ANY_PLURAL}`),
  rule("x3", 4, `(?:te|os|los|las) (?:${AUX} )?viol(?:o|amos|are|aremos|aria|ariamos|ar|ando)`),
  rule("x3", 4, `viol(?:ar|ando|a|en)(?:te|me|nos|os)`),
  rule("x3", 4, `abus${AR} de ${ALL}(?:${DET} )?${ADJ}${CHILDREN}`),
  rule("x3", 4, `abus${DOER} ${OF}${union(CHILDREN, "menores")}`),

  // Coger.
  rule("x2", 4, `${SELF}${COGER} ${TO_A}${union(OWNED, "menor")}`),
  rule("x2", 4, `${SELF}${COGER} ${ALL}${POSS} ${ADJ}${OWNED}`),
  rule("x2", 4, `${SELF}${COGER} ${INSULT_PLURAL}`),
  rule("x2", 4, `${COG}(?:er|iendo|e|an|a|amos)(?:me|te|se|nos) (?:${TO_A}|(?:${POSS} )?${ADJ})${OWNED}`),
  rule("x2", 4, `${COGER} ${WITH}${OWNED}`),
  rule("x2", 4, `${COGER} con ${INSULT_PLURAL}`),
  rule("x2", 4, `${COG}(?:e|es|en|o|er|emos|iendo|ia|ian|ias|io|ieron|i|iste) (?:a )?${INSULT_PLURAL}`),
  rule("x2", 4, `${COG}(?:e|er|iendo|o)${INSULT_ANY}`, "glued"),
  rule("x2", 4, `${COG}(?:e|er|iendo|o)${ANY_PLURAL}`, "glued"),
  rule("x2", 4, `${COG}${DOER} ${OF}${ANYONE}`),

  // Chingar and other regional verbs with animals or in compounds.
  rule("x14", 4, `${SELF}${CHING} ${TO_A}${union(ANIMALS, targets(nouns(KIDS)))}`),
  rule("x14", 4, `ching(?:ar|ando|a|ue|uen)(?:me|te|se|nos) ${TO_A}${union(ANIMALS, targets(nouns(KIDS)))}`),
  rule(
    "x14",
    4,
    `(?:ching(?:a|o|as|an|ar|amos|ando)|jod(?:e|o|es|en|er|iendo)) (?:a )?${targets(plurals(`${LIVESTOCK} gallin/a animal`))}`,
  ),
  rule(
    "x14",
    4,
    `(?:chinga|jode|ensarta|prena|embaraza|singa|piola|templa|cepilla|cacha|trajina)${targets(plurals(FARM))}`,
    "glued",
  ),
  rule(
    "x14",
    4,
    `(?:mama|chupa|lame)${targets(plurals(`${LIVESTOCK.replace(" cabr/a", "")} gallin/a`))}`,
    "glued",
  ),
  rule(
    "x14",
    4,
    `(?:ching|jod|mam|chup|lam|ensart|pren|embaraz|sing|piol)${DOER} ${OF}${union(targets(nouns(FARM)), CHILDREN, "menores")}`,
  ),
  rule(
    "x14",
    3,
    `(?:chinga|jode|ensarta|prena|embaraza|singa|piola|templa|cepilla)${targets(plurals("madre abuel/o herman/o suegr/o viej/o muert/o put/o prostitut/a monj/a"))}`,
    "glued",
  ),
  rule("x14", 3, `(?:ching|jod|mam|chup)${DOER} ${OF}${ANYONE}`),

  // Softer verbs aimed at someone's relatives or partner.
  rule("x8", 3, `${SELF}${CHING} ${TO_A}${ANYONE}`),
  rule("x8", 3, `ching(?:ar|ando|a|ue|uen)(?:me|te|se|nos) ${TO_A}${ANYONE}`),
  rule("x4", 4, `(?:me|te|se) (?:${AUX} )?${SOFT_VERBS} ${TO_OWN}${RELATIVES}`),
  rule("x4", 4, `me (?:${AUX} )?com${ER} a (?:tu|tus) ${ADJ}${RELATIVES}`),
  rule("x4", 4, `(?:${SOFT_STEM}ar|joder)(?:me|te|se|nos) ${TO_OWN}${RELATIVES}`),
  rule("x4", 4, `comerme a (?:tu|tus) ${ADJ}${RELATIVES}`),
  rule("x4", 3, `me (?:${AUX} )?${SOFT_VERBS} a (?:tu|tus) ${ADJ}${targets(nouns(PARTNERS))}`),
  rule("x4", 4, `${V(`(?:pren|embaraz)${AR}`)} ${TO_A}${CHILDREN}`),
  rule("x4", 4, `${V(`(?:sing|piol)${AR}`)} ${TO_A}${union(targets(nouns(FARM)), CHILDREN)}`),

  // Explicit verbs alone.
  rule("x9", 3, `(?:${PRON} ){1,2}(?:${AUX} )?${V(HARD)}`),
  rule("x9", 3, `(?:${HARD_STEM}|culi)(?:ar|ando)${TAIL}`),
  rule("x9", 3, `${AUX} (?:${HARD_STEM}(?:ar|ado|ando)|culi(?:ar|ando))`),
  rule("x9", 3, `(?:${HARD_STEM}|culi)${DOER}`),
  rule(
    "x9",
    3,
    `(?:culi(?:ar|amos|aste|aron|aba|ando|aria|arias|arian|are)|(?:fornic|encul|garch)${AR})`,
    "whole",
  ),

  // Coger between people.
  rule("x10", 3, `${SELF}${COGER} ${TO_A}${OTHERS}`),
  rule("x10", 3, `${COG}(?:er|iendo|e|an|a|amos)(?:me|te|se|nos) ${TO_A}${OTHERS}`),
  rule("x10", 3, `${COGER} ${WITH}${targets(nouns("put/o prostitut/a ramer/a"))}`),
  rule("x10", 3, `te (?:${AUX} )?${COG}(?:o|i|ere|eria|emos|imos|er|iendo|ido|eriamos|eremos)`, "whole"),
  rule("x10", 3, `te ${AUX} ${COG}(?:er|iendo|ido)`),
  rule("x10", 3, `${COG}(?:er|iendo)(?:te|(?:me|te|se)l[oa])`),
  rule("x10", 3, `${COG}(?:e|an)(?:me|(?:me|te|se)l[oa])`, "whole"),
  rule("x10", 3, `${COGER} ${HOW}`),
  rule("x10", 3, `${DESIRE} ${COG}er`, "whole"),

  // Oral.
  rule("x12", 3, `${V(ORAL)} (?:${DET} )?${ADJ}${BODY_HARD}`),
  rule("x12", 3, `${V(`(?:chup|mam)${AR}`)} (?:${DET} )?${ADJ}(?:huevos?|guebos?|conchas|bichos?|chimbas?)`),
  rule("x12", 3, `(?:te|me|se|le|nos|les) (?:la|lo|las|los) (?:${AUX} )?(?:chup|mam)${AR}`, "whole"),
  rule("x12", 3, `(?:te|me|se|le) (?:la|lo) ${AUX} (?:chup|mam)(?:ar|ando|ado)`),
  rule("x12", 3, `(?:chup|mam)(?:ar|ando|a|en|e)(?:me|te|se|nos|le)l[oa]s?`),
  rule("x12", 3, `(?:chupa|mama|lame|succiona) ?${BODY_COMPOUND}`),
  rule("x12", 3, `(?:come|traga|sopla|besa|masca|muerde|sorbe) ?${BODY_FOOD_SAFE}`),
  rule("x12", 3, `mete${BODY_FOOD_SAFE}`, "glued"),
  rule("x12", 3, `(?:traga(?:leches?|sables?|cum)|soplagaitas?)`, "whole"),
  rule("x12", 3, `(?:mam|chup|lam|trag|sopl)${DOER} ${OF}${union(BODY_HARD, "huevos", "conchas")}`),

  // Penetration.
  rule(
    "x15",
    3,
    `${V(`(?:met${ER}|(?:clav|ensart|enterr|entierr|restreg|restrieg|frot|sob|jal|masaje)${AR})`)} (?:${DET} )?${ADJ}${PHALLUS}`,
  ),
  rule(
    "x15",
    3,
    `(?:dame|deme|denme|quiero|quieres|quiere|pasame|prestame|regalame|echame|pides|necesitas|necesita|busco|buscas) (?:mas |mucha |mucho |tu |mi |su )?${PHALLUS}`,
  ),
  rule(
    "x15",
    3,
    `(?:(?:te|me|le|nos|les) (?:${AUX} )?(?:doy|das|da|damos|dan|di|diste|dio|dieron|dare|daria|dar|dando|dado)|(?:dar|dando|da|den)(?:te|me|le|nos|les)) por (?:el )?${REAR}`,
  ),
  rule(
    "x15",
    3,
    `(?:(?:te|le|les) (?:${AUX} )?(?:romp${ER}|part(?:${ER}|ir)|(?:revient|revent|destroz|desfond|desgarr|dilat)${AR})|(?:romper|partir|reventar|destrozar|desfondar)(?:te|le)) (?:el |tu |su |ese )?${REAR}`,
  ),
  rule(
    "x15",
    3,
    `te (?:${AUX} )?(?:desfond|ensart|empal|pren|embaraz|penetr|sodomiz|desvirg)(?:o|are|aria|amos|ar|ando)`,
    "whole",
  ),
  rule(
    "x15",
    3,
    `(?:ech(?:o|as|a|amos|an|e|aste|aron|ar|ando|are|aria|arias|emos|arte|arme|arnos)|hech(?:o|ar)) (?:un|unos) (?:buen |rico )?polv(?:o|os|ito|itos)`,
  ),
];

const VOCABULARY = new Set(SETS.flatMap((set) => [...set]));
const LONGEST = Math.max(...[...VOCABULARY].map((w) => w.length));

const INNOCENT = new RegExp(
  fold(
    "(?<![a-z])(?:" +
      [
        `(?:te (?:${AUX} )?${COGER}|${COG}(?:er|iendo)te) (?:de la mano|la mano|el telefono|la llamada|el movil|el celular|en brazos|carino|mania|prestad[a-z]*|el coche|las llaves|un taxi|el autobus|el bus|el metro|el tren|el avion|sitio|hora|cita|turno|confianza|el gusto|miedo|aprecio|el relevo|la delantera|ventaja|desprevenid[a-z]*|por sorpresa|con las manos|mintiendo|copiando|robando|el recado|el pedido|la medida|las medidas|apuntes|algo|un cafe|una cerveza|la chaqueta|el abrigo|el bolso|la mochila|las cosas|tus cosas|mis cosas|el dinero|a hombros|en el aeropuerto|en la estacion|en la parada|a tiempo|por el brazo)`,
        `${DESIRE} ${COG}er (?!(?:al|a (?:mi|tu|su|mis|tus|sus|la|los|las|un|una|toda|todos|todas)|contigo|conmigo|rico|bien|duro|sabroso|toda|salvaje|como|hoy|ahora|ya|otra|mucho|mas|y|o|pero|porque|en cuatro|de perrito|sin condon|por el culo|con (?:${DET} )?[a-z]+|${group(INSULTS)}|(?:ja)+)(?![a-z]))[a-z]+`,
        `${REFLEX} (?:${AUX} )?${SOFT_VERBS} ${TO_OWN}[a-z]+ a (?:besos|la piscina|la alberca|la cama de|cuestas|hombros)`,
        `(?:el|mi|tu|un|su|la|una) (?:perro|perrito|perra|perrita|gato|gatito|gata|gatita) (?:${PRON} )?lam[a-z]+ (?:${DET} )?[a-z]+`,
        `(?:chup|lam|mam)[a-z]* (?:${DET} )?(?:concha|conchas) (?:de (?:mar|chocolate|vainilla|pan)|marina|marinas)`,
        `mama (?:conchas|bichos)`,
      ].join("|") +
      ")(?![a-z])",
  ),
  "g",
);

const SAFE = new RegExp(
  words("desfol follaj follet hercul chupacabr lament flamen glamour recog escog encog sobrecog")
    .map(sound)
    .join("|"),
);

export interface CompoundHit {
  readonly id: string;
  readonly severity: number;
  readonly label: string;
  readonly text: string;
}

const hit = (r: CompoundRule, text: string): CompoundHit => ({
  id: r.id,
  severity: r.severity,
  label: r.label,
  text,
});

/** Finds a vulgar verb phrase in spaced text and returns the original words. */
export const findCompound = (text: string): CompoundHit | undefined => {
  if (text.length < 6) return undefined;
  const original = text.split(" ");
  const folded = original.map((w) => sound(w) || "_").join(" ");
  if (!ANY_HINT.test(folded)) return undefined;
  const clean = folded.replace(INNOCENT, (m) => m.replace(/[^ ]+/g, "|"));
  const seen = [...new Set(clean.split(" "))].filter((w) => VOCABULARY.has(w));
  for (const r of RULES) {
    if (!r.hint.test(clean)) continue;
    const m = pattern(r, seen, false)?.exec(clean);
    if (!m) continue;
    const start = clean.slice(0, m.index).split(" ").length - 1;
    return hit(r, original.slice(start, start + m[0].split(" ").length).join(" "));
  }
  return undefined;
};

/** Finds a vulgar verb phrase or compound written without spaces. */
export const findGluedCompound = (word: string, bare: string): CompoundHit | undefined => {
  if (word.length < 6 || word.length > 120) return undefined;
  if (/^(?:a|re|es|en|sobre)co[gj]/.test(word)) return undefined;
  const folded = sound(word);
  if (!ANY_HINT.test(folded)) return undefined;
  const seen = new Set<string>();
  for (let i = 1; i < folded.length; i++)
    for (let n = 2; n <= LONGEST && i + n <= folded.length; n++) {
      const w = folded.slice(i, i + n);
      if (VOCABULARY.has(w)) seen.add(w);
    }
  const present = [...seen];
  const forms = bare !== word ? [folded, sound(bare)] : [folded];
  for (const r of RULES) {
    if (!r.hint.test(folded)) continue;
    const re = pattern(r, present, true);
    if (!re) continue;
    for (const w of forms) {
      const m = re.exec(w);
      if (m && !SAFE.test(w.slice(Math.max(0, m.index - 4), m.index + m[0].length + 3))) return hit(r, word);
    }
  }
  return undefined;
};
