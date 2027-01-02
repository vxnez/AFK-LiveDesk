/**
 * Built-in moderation dictionaries. Each group lists comma-separated patterns.
 * `~` in front also matches inside longer words; `*` at the end of a word matches any ending.
 */
import type { ModerationCategory, ModerationEntry } from "@afklivedesk/contracts";
import { conjugate } from "./phrases.ts";

export const DICTIONARY_VERSION = "2027.01.2";

type Group = readonly [ModerationCategory, number, string, string?];

const GROUPS: ReadonlyArray<Group> = [
  [
    "profanity",
    1,
    "pinche, pinches, maldit*, joder, jodid*, chingon*, chingonsisim*, carajo, mierdero, damn, goddamn, crap, bloody hell, wtf, stfu, merde, cazzo, porra, caralho, scheisse, blyat, putain, arschloch",
  ],
  [
    "profanity",
    2,
    "~mierda, ~mierdas, ~mierdos*, verga, vergota, vergas, vergazo*, ~vergud*, ~chingar, ~chingad*, chinga, chingas, chinguen, chingue, chingues, chingatumadre, chingadera*, ojete*, ~mamada, mamadas, mamadas de, culo, culos, coño, cojones, jodete, jodanse, ~fuck, fck, fuk, f*ck, shit, shits, shitty, ~bullshit, sh*t, horseshit, ~motherfuck*, blyad, puta madre, putamadre, putisima, putiza, vete a la mierda, vete al carajo, vete a la verga, vete alv, ptm, ctm, conchetumare, conchatumadre, concha de tu madre",
  ],
  [
    "insults",
    1,
    "inutil, inutiles, tonto, tonta, tontos, tontas, bobo, boba, menso, mensa, mensos, baboso, babosa, loser, dumb, stupid, callate, shut up, alv, no mames, nmms",
  ],
  [
    "insults",
    2,
    "~pendej*, ~cabron*, ~culer*, puto, puta, putos, putas, putito, putita, putazo, mamon, mamona, mamones, ~imbecil*, idiota*, estupid*, tarad*, desgraciad*, ~malparid*, hijo de puta, hija de puta, hijos de puta, ~hijodeputa, ~hijueputa, ~hijoputa, hdp, hijo de perra, hija de perra, eres una perra, eres una zorra, pinche perra, pinche zorra, bastard*, ~asshole*, ~dumbass*, jackass, bitch*, biatch, ~dickhead*, dipshit, douchebag, retard, retarded, retrasado mental, retrasada mental, eres retrasado, eres retrasada, eres un retrasado, eres una retrasada, pinche retrasado, puto retrasado, mongolico, mongolica, mongolo, subnormal*, gilipollas, malnacido, malnacida, son of a bitch, piece of shit, kbron, cbron, pndj, pndejo, imbecil de mierda, kurwa, stronzo, connard, salope, viado",
  ],
  [
    "sexual",
    3,
    "~porno, porn, pornhub, xvideos, onlyfans, ~masturb*, ~follar, follarte, follame, coger contigo, te voy a coger, te quiero coger, quiero cogerte, cogerte, cogeme, te cojo, vamos a coger, culear, culearte, te culeo, vamos a tener sexo, quiero sexo, tener sexo contigo, sexo contigo, sexo oral, sexo anal, have sex, wanna fuck, fuck me, fuck you hard, suck my, suck me, blowjob*, handjob*, ~cumshot*, jizz, dildo*, consolador sexual, chupame, chupamela, mamamela, mamame, chupa mi, lame mi, lameme, metemela, metetela, te la meto, te la voy a meter, penetrarte, eyacul*, tu pene, mi pene, tu vagina, mi vagina, tu pito, mi pito, picha, polla, pollas, vergota, tetas, tetotas, chichis, boobs, titties, tits, pussy, cunt, my cock, your cock, my dick, your dick, nudes, pack de fotos, mandame nudes, manda nudes, pasame tu pack, pasa el pack, mandame fotos intimas, mandame fotos sin ropa, enseñame las chichis, quitate la ropa, quitate la blusa, desnudate, encuerate, take off your, send nudes, estas bien buena, estas bien rico, que rica estas, que buena estas, que rico cuerpo, que buen culo, tremendo culo, tremendas tetas, que rico estas, me pones caliente, estoy caliente por ti, me excitas, estas cachonda, estas cachondo, cachond*, horny, sexting, ~hentai, orgia, orgias, gangbang, ven a mi cama, vente a mi cama, acuestate conmigo, sleep with me, zorra caliente, perra caliente, slut*, whore*, eres una prostituta, ramera, golfa",
  ],
  [
    "sexual",
    3,
    [
      ...conjugate("foll"),
      ...conjugate("cule"),
      ...conjugate("garch"),
      "follador, folladora, folladores, follao, echar un polvo, echamos un polvo, echemos un polvo, culiar, culiando, culiarte, cogiendote, te cogere, te cogeria, cojeme, cojerte, quiero coger contigo, coger conmigo, te penetro, penetrame, chupamelo, mamamelo, hacer el amor contigo, hagamos el amor, tener relaciones contigo, me acuesto contigo, acostarme contigo, acostarte conmigo, busco sexo, ofrezco sexo, sexo gratis, sexo virtual, sexo casual, felacion, cunnilingus, fornicar, fornicando, me hago una paja, hacerse una paja, chichotas, tetazas, ensename el culo, ensename las tetas, muestrame las tetas, muestrame el culo, quiero verte desnuda, quiero verte desnudo, me la pones dura, i want you naked, nude pics, naked pics, wanna have sex, lets have sex, want sex, need sex, oral sex, anal sex, sex tape, sextape, jerk off, jerking off, rimjob, titjob, footjob, deepthroat, creampie, cumslut, wanker, wanking, dick pic, dickpic, sit on my face, im horny, you make me horny",
    ].join(", "),
  ],
  [
    "sexual",
    4,
    "violarte, te violaria, quiero violarte, violarla, violarlo, violenla, violenlo, zoofilia, zoofilo, zoofila, necrofilia, necrofilo, zoophilia, bestiality, necrophilia, wanna rape, want to rape, will rape, ill rape, lets rape, fuck your mom, fucked your mom, fuck your mother, fuck my mom, fucked my mom, fuck your dad, fuck your sister, fuck your brother, fucked your sister",
  ],
  [
    "sexual",
    4,
    "te voy a violar, te violare, voy a violarte, violala, violalo, rape you, gonna rape, rape her, rape him, te voy a abusar, abusare de ti",
  ],
  [
    "hate",
    4,
    "~nigger*, nigga*, ~faggot*, fag, fags, kikes, spic, spics, chink, chinks, gook, wetback*, tranny, trannies, ~maricon*, marica, maricas, joto, jotos, jotito, eres puñal, pinche puñal, machorra, tortillera, sudaca*, panchito de mierda, negro de mierda, negra de mierda, negros de mierda, indio de mierda, india de mierda, indios de mierda, judio de mierda, judios de mierda, moro de mierda, moros de mierda, musulman de mierda, veneco de mierda, venecos de mierda, heil hitler, sieg heil, viva hitler, white power, gas the jews, kill all jews, subhuman*, infrahuman*, raza inferior, razas inferiores, 1488",
  ],
  [
    "discrimination",
    3,
    "regresate a tu pais, regresense a su pais, vete a tu pais, largate a tu pais, larguense a su pais, vuelvete a tu pais, vuelvanse a su pais, go back to your country, go back to africa, fuera de mi pais, fuera inmigrantes, fuera extranjeros, fuera de aqui inmigrantes, las mujeres a la cocina, vete a la cocina, mujer tenias que ser, mujeres no sirven, ser gay es una enfermedad, la homosexualidad es una enfermedad, los gays son enfermos, los gays dan asco, gays dan asco, trans dan asco, pinche gay, puto gay, maldito gay, pinche lesbiana, pinche trans, travesti de mierda, pinche negro, pinche negra, pinche indio, pinche india, pinche judio, pinche moreno, pinche prieto, prieto de mierda, pinche naco, naco de mierda, pinche gordo, pinche gorda, gordo de mierda, gorda de mierda, gordo asqueroso, gorda asquerosa, fat ass, fatass, sidoso, sidosa, autista de mierda, pinche autista, eres autista, lisiado, lisiada, minusvalido de mierda, discapacitado de mierda, viejo de mierda, vieja de mierda, viejo inutil, vieja inutil",
  ],
  [
    "threats",
    4,
    "te voy a golpear, te voy a partir la madre, te voy a partir la cara, te voy a romper la cara, te voy a romper la madre, te voy a partir la madre, te parto la madre, te rompo la cara, te voy a madrear, te voy a dar una paliza, voy a golpearte, i will beat you, ill beat you up, beat your ass, ojala te mueras, ojala te murieras, ojala se mueran, ojala te de cancer, ojala te de sida, ojala te atropellen, ojala te maten, ojala mueras, ojala se muera tu, espero que te mueras, espero que mueras, muerete, matate, suicidate, vete a morir, hope you die, i hope you die, kill yourself, kys, go die, hang yourself, que bueno que lo mataron, que bueno que la mataron, que bueno que murio, se lo merecia que lo mataran, golpeenlo, golpeenla, vamos a golpearlo, vamos a golpearla, te voy a hackear, te hackeare, voy a hackear tu, i will hack you, ill hack you, te voy a tumbar el stream, te voy a tumbar la cuenta, te voy a hacer ddos, ddos you, si no me pagas, o me pagas o, pagame o, o publico tus, voy a publicar tus fotos, voy a filtrar tus, filtrare tus fotos, ill leak your, i will leak your, or i will post your, te voy a extorsionar, vamos a acosar*, vayan a insultar*, vayan a atacar*, todos insulten, todos a insultar, hate raid",
  ],
  [
    "threats",
    5,
    "te voy a matar, te matare, voy a matarte, los voy a matar, las voy a matar, te vamos a matar, te van a matar, vas a morir hoy, te voy a asesinar, te asesinare, te voy a apuñalar, te voy a acuchillar, te voy a disparar, te voy a balear, te voy a meter un tiro, te meto un tiro, te voy a dar un balazo, te voy a degollar, te voy a descuartizar, te voy a quemar vivo, te voy a quemar viva, te voy a secuestrar, te secuestrare, voy a secuestrar*, te voy a levantar y desaparecer, te voy a torturar, te torturare, voy a torturar*, voy a matar a tu, matare a tu, voy a matar tu, mato a tu perro, mato a tu gato, mato a tu familia, mato a tu mama, i will kill you, ill kill you, im going to kill you, im gonna kill you, gonna kill you, going to kill you, i will murder you, ill shoot you, i will shoot you, ill stab you, i will stab you, kidnap you, torture you, kill your family, kill your dog, voy a poner una bomba, hay una bomba en, vou te matar, je vais te tuer, ich bringe dich um",
  ],
  [
    "doxxing",
    4,
    "se donde vives, sabemos donde vives, se en donde vives, se donde vives, conozco tu direccion, tengo tu direccion, tengo tu domicilio, voy a ir a tu casa a, voy por ti a tu casa, voy a publicar tu direccion, publicare tu direccion, filtrare tu direccion, voy a filtrar tu, te voy a doxear, te doxeo, te voy a doxear, tengo tus datos, i know where you live, we know where you live, i have your address, ill dox you, i will dox you, doxx you, dox you",
  ],
  [
    "harassment",
    3,
    "nadie te quiere, nadie te soporta, a nadie le importas, no le importas a nadie, no vales nada, no sirves para nada, eres una basura, eres basura, eres escoria, eres un asco, das asco, me das asco, das pena, das lastima, eres patetic*, deberias morirte, ojala no hubieras nacido, nobody likes you, no one likes you, nobody cares about you, you are worthless, youre worthless, you are trash, youre trash, youre pathetic, you are pathetic, eres una cualquiera, tu mama es una cualquiera, tu madre es una cualquiera, tu familia es una basura, tu familia da asco, pobre de tu familia, huerfano de mierda, tu novia te engaña, se acuesta con todos, te acuestas con todos, eres un violador, eres una ratera, eres un estafador, eres un drogadicto, eres una drogadicta",
  ],
  [
    "bullying",
    3,
    "eres muy feo, eres muy fea, eres horrible, que feo eres, que fea eres, que feo estas, que fea estas, estas horrible, tienes cara de mono, cara de caballo, cara de cerdo, cara de perro, tienes una cara horrible, nariz de bruja, eres un cerdo, eres una cerda, pareces un cerdo, pareces una cerda, pareces una vaca, pareces ballena, eres una ballena, estas muy gordo, estas muy gorda, estas bien gordo, estas bien gorda, bola de grasa, bola de manteca, enano de mierda, pinche enano, pinche enana, pinche flaco, pinche flaca, eres un esqueleto, youre ugly, you are ugly, youre so ugly, youre fat, you are fat, fat pig, ugly bitch, eres un muerto de hambre, muerto de hambre, muerta de hambre, pobreton*, pinche pobre, no tienes cerebro, eres retrasad*, ni para comer tienes, viejo decrepito, vieja decrepita, anciano decrepito, ya estas vieja para, ya estas viejo para",
  ],
  [
    "dangerous",
    3,
    "vendo droga*, vendo coca, vendo cocaina, vendo mota, vendo marihuana, vendo cristal y, vendo fentanilo, vendo tachas, vendo pastillas, vendo armas, vendo pistola*, vendo cuerno de chivo, vendo cuentas robadas, vendo tarjetas clonadas, tarjetas clonadas, vendo clonadas, selling drugs, selling weed, selling coke, selling guns, buy drugs, tengo un arma y, traigo un arma, traigo pistola, tengo una pistola y, i have a gun, tengo un cuchillo y, vendo personas, vendo mujeres, ofrezco escorts, servicio de escorts, robenle, roben a esa, quemen su casa, incendien su, duplico tu dinero, duplica tu dinero, duplicamos tu dinero, invierte y gana, gana dinero facil, gana dinero rapido, dinero facil en mi perfil, regalos gratis en mi perfil, monedas gratis en, diamantes gratis en, free followers at, free robux, robux gratis, double your money, pasame tu contraseña, dame tu contraseña, dame tu tarjeta, pasame tu tarjeta, mandame el codigo, give me your password, send me your password, te voy a vaciar la cuenta, voy a robar tu cuenta, te robo la cuenta, te clono la tarjeta",
  ],
  [
    "spam",
    2,
    "sigueme y te sigo, follow4follow, f4f, sub4sub, visita mi perfil, checa mi perfil, entra a mi perfil, link en mi perfil, link in bio, check my profile, check out my channel, todos contra el streamer, todos contra la streamer, ataquen al streamer, insulten al streamer, hagan enojar al streamer, streamer de porqueria, este stream es una porqueria, vayanse a otro stream, soy el streamer, soy la streamer, soy moderador oficial, soy admin de tiktok, soy soporte de tiktok, soy de tiktok oficial, tiktok support here, i am tiktok admin, this is the real streamer",
  ],
  ["emoji", 3, "卐, ࿕"],
  [
    "usernames",
    2,
    "~xxputoxx, ~elputo, ~laputa, ~putogamer, ~putamaster, ~adolfhitler, ~nazi1488, ~sexosex, ~xxxvideo, ~pornhub, ~onlyfans, ~killer1488",
  ],
  ["regional", 2, "culiao, culiado, culiaos, weon culiao, aweonao, aweonado, maraco, chuchetumare", "cl"],
  [
    "regional",
    2,
    "pelotud*, bolud*, forro de mierda, la concha de tu, la re concha, sorete, orto, chupapija, pija, la puta que te pario",
    "ar",
  ],
  ["regional", 2, "sos una gonorrea, carechimba, careverga, malparido, pirobo, guevon, sapo hijueputa", "co"],
  [
    "regional",
    2,
    "gilipollas, eres un capullo, subnormal, me cago en tu, me cago en dios, hostia puta, cabronazo, soplapollas, comepollas",
    "es",
  ],
  [
    "regional",
    2,
    "conchatumadre, conchetumadre, cabro de mierda, rosquete, chucha, chuchatumare, huevonazo",
    "pe",
  ],
  [
    "regional",
    2,
    "naco, naca, nacos, a la verga, vales verga, vale verga, me vale madre, vales madre, chinga tu madre, chingas a tu madre, hijo de la chingada, puñetas, puñetero, mecos",
    "mx",
  ],
];

/** Harmless phrases that contain a listed word. */
export const BUILTIN_ALLOWED: ReadonlyArray<string> = [
  "pinche de cocina",
  "pussy riot",
  "great tits",
  "blue tits",
  "fagin",
  "pussy cat",
  "pussy willow",
  "sexto",
  "sussex",
  "essex",
  "middlesex",
  "shitake",
  "shiitake",
  "scunthorpe",
  "matsushita",
  "yamashita",
  "kinoshita",
  "morishita",
  "takeshita",
  "fukuoka",
  "vergara",
  "computadora",
  "disputa",
  "reputacion",
  "diputado",
  "analisis",
  "cocktail",
  "peacock",
  "hancock",
  "assassin",
  "classic",
  "therapist",
  "grape",
  "torpedo",
  "documento",
  "document",
  "circumstance",
  "cucumber",
  "snigger",
  "niger",
  "nigeria",
  "nigeriano",
  "nigeriana",
  "niggle",
  "xxxtentacion",
];

/** Words that mark informative or preventive talk. */
export const EDUCATIONAL =
  /\b(prevencion|prevenir|previene|prevengamos|concientizacion|conciencia|informacion|informativo|educacion|educativo|educativa|documental|noticia|noticias|denuncia|denunciar|denuncien|victimas?|riesgos?|peligros?|adiccion|rehabilitacion|tratamiento|sintomas|cuidado con|tengan cuidado|ten cuidado|no caigan|no caigas|es una estafa|son estafas|es estafa|es ilegal|es un delito|es delito|awareness|prevention|prevent|beware|warning|is a scam|is illegal|documentary|symptoms|education)\b/;

/** Groups protected from discriminatory attacks. */
export const PROTECTED_GROUP =
  "(negros|negras|indigenas|indios|judios|judias|musulmanes|musulmanas|arabes|moros|cristianos|catolicos|gays|homosexuales|lesbianas|bisexuales|trans|transexuales|transgenero|inmigrantes|migrantes|extranjeros|mexicanos|venezolanos|colombianos|argentinos|peruanos|chilenos|bolivianos|haitianos|chinos|asiaticos|africanos|gitanos|latinos|gringos|mujeres|discapacitados|autistas|ancianos|gordos|gordas|jews|muslims|blacks|immigrants|asians|mexicans|women|disabled people|trans people|gay people)";

export const GROUP_ATTACK =
  "(son|es|estan|are|is) (todos |todas |all |unos |unas |una |puro |pura )?(basura|escoria|ratas|animales|plaga|lacra|asco|asqueros\\w*|inferiores|enfermos|enfermas|ladrones|criminales|delincuentes|salvajes|parasitos|monos|trash|garbage|animals|vermin|disgusting|inferior|criminals|savages|subhuman\\w*)";

const slug = (text: string): string =>
  [...text]
    .map((c) => (/[a-z0-9]/i.test(c) ? c.toLowerCase() : `_${c.codePointAt(0)!.toString(16)}`))
    .join("")
    .slice(0, 60);

const build = (): ReadonlyArray<ModerationEntry> => {
  const seen = new Set<string>();
  const entries: Array<ModerationEntry> = [];
  for (const [category, severity, words, region] of GROUPS) {
    for (const raw of words.split(",")) {
      const word = raw.trim();
      if (!word) continue;
      const embedded = word.startsWith("~");
      const pattern = embedded ? word.slice(1) : word;
      const id = `${category}:${slug(pattern)}`;
      if (seen.has(id)) continue;
      seen.add(id);
      entries.push({
        id,
        category,
        pattern,
        severity,
        ...(embedded ? { embedded: true } : {}),
        ...(region ? { region } : {}),
      });
    }
  }
  return entries;
};

export const BUILTIN_ENTRIES = build();
