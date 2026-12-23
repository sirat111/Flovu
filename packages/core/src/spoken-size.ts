import { normalizeSearchText } from '@fluvo/schemas';
import { own, wordNumber } from './spoken-number.js';
import { wordForm } from './spoken-words.js';

// Eine Groesse, wie der Gast sie sagt („zweiunddreissig Zentimeter“, „null Komma drei drei Liter“), einer Groesse der
// Karte („32 cm“, „0,33 l“) zuordnen. Verglichen wird das Mass, gerechnet in Tausendsteln, also ohne Rundung. Nie
// raten: Nennt der Gast kein Mass oder mehrere, oder passen mehrere Groessen, gibt es keinen Treffer.

// Auch ein Artikel; als Zahl zaehlt er nur vor einer Einheit oder einem Komma.
const ARTICLES: ReadonlySet<string> = new Set(['ein', 'eine', 'einen', 'einem', 'einer']);
const HALF: ReadonlySet<string> = new Set(['halb', 'halbe', 'halben', 'halber', 'halbes']);

type Dimension = 'length' | 'volume' | 'weight';
const UNITS: Readonly<Record<string, { readonly dimension: Dimension; readonly factor: number }>> =
  {
    cm: { dimension: 'length', factor: 1 },
    zentimeter: { dimension: 'length', factor: 1 },
    zentimetern: { dimension: 'length', factor: 1 },
    l: { dimension: 'volume', factor: 1000 },
    liter: { dimension: 'volume', factor: 1000 },
    litern: { dimension: 'volume', factor: 1000 },
    ml: { dimension: 'volume', factor: 1 },
    milliliter: { dimension: 'volume', factor: 1 },
    millilitern: { dimension: 'volume', factor: 1 },
    g: { dimension: 'weight', factor: 1 },
    gramm: { dimension: 'weight', factor: 1 },
  };

// Was neben dem Mass stehen darf, ohne etwas ueber die Groesse zu sagen.
const FILLERS: ReadonlySet<string> = new Set([
  ...ARTICLES,
  'der',
  'die',
  'das',
  'den',
  'dem',
  'in',
  'mit',
  'von',
  'zu',
  'bitte',
]);

interface Measure {
  // Die Zahl, wie gesagt, in Tausendsteln.
  readonly milli: number;
  readonly unit: (typeof UNITS)[string] | undefined;
}

interface Parsed {
  readonly measures: readonly Measure[];
  // Woerter, die weder zum Mass gehoeren noch Fuellwort sind.
  readonly words: readonly string[];
}

const tokensOf = (raw: string): string[] =>
  normalizeSearchText(raw)
    // „32cm“ in Zahl und Einheit trennen; „0.33“ bleibt eine Zahl, der Punkt am Satzende faellt weg.
    .replace(/(\d)(?=\p{L})/gu, '$1 ')
    // Ein Preis oder Prozentwert ist kein Mass; das Zeichen bleibt als Wort stehen.
    .replace(/[€$%]/g, ' $& ')
    .split(/[^\p{L}\d.,€$%]+/u)
    .map((token) => token.replace(/^[.,]+|[.,]+$/g, ''))
    .filter((token) => token !== '');

const numberOf = (token: string): number | undefined =>
  /^\d{1,4}$/.test(token) ? Number(token) : wordNumber(token);

// Die Ziffern hinter dem Komma ab `from`: einzeln gesprochen („drei drei“) oder als eine Zahl („dreiunddreissig“).
function decimalsAt(
  tokens: readonly string[],
  from: number,
): { readonly digits: string; readonly next: number } {
  let digits = '';
  let next = from;
  while (next < tokens.length && digits.length < 3) {
    const value = numberOf(tokens[next] ?? '');
    if (value === undefined || value > 999 || (digits !== '' && value > 9)) break;
    digits += String(value);
    next += 1;
    if (value > 9) break;
  }
  return { digits, next };
}

const milliOf = (whole: number, digits: string): number =>
  whole * 1000 + Number(digits.padEnd(3, '0').slice(0, 3));

// Ein Mass ab `at`, oder keines. Verbraucht die Zahl und eine Einheit dahinter.
function measureAt(
  tokens: readonly string[],
  at: number,
): { readonly measure: Measure; readonly next: number } | undefined {
  const token = tokens[at] ?? '';
  const withUnit = (milli: number, next: number) => {
    const unit = own(UNITS, tokens[next] ?? '');
    return { measure: { milli, unit }, next: unit === undefined ? next : next + 1 };
  };
  if (HALF.has(token)) {
    const half = withUnit(500, at + 1);
    return half.measure.unit === undefined ? undefined : half;
  }
  const written = /^(\d{1,4})[.,](\d{1,3})$/.exec(token);
  if (written !== null) {
    // „1.000 ml“: der Punkt trennt Tausender.
    if (token.includes('.') && written[2]?.length === 3 && Number(written[1]) > 0) {
      return withUnit(Number(`${written[1] ?? ''}${written[2]}`) * 1000, at + 1);
    }
    return withUnit(milliOf(Number(written[1]), written[2] ?? ''), at + 1);
  }
  const whole = numberOf(token);
  if (whole === undefined) return undefined;
  const comma = tokens[at + 1] === 'komma';
  // „null dreiunddreissig“ heisst 0,33; das Komma laesst man dabei gern weg.
  if (comma || whole === 0) {
    const { digits, next } = decimalsAt(tokens, comma ? at + 2 : at + 1);
    return digits === '' ? undefined : withUnit(milliOf(whole, digits), next);
  }
  const plain = withUnit(whole * 1000, at + 1);
  return plain.measure.unit === undefined && ARTICLES.has(token) ? undefined : plain;
}

function parse(raw: string, fillers: ReadonlySet<string> = FILLERS): Parsed {
  const tokens = tokensOf(raw);
  const measures: Measure[] = [];
  const words: string[] = [];
  let at = 0;
  while (at < tokens.length) {
    const found = measureAt(tokens, at);
    if (found === undefined) {
      const token = tokens[at] ?? '';
      if (!fillers.has(token)) words.push(token);
      at += 1;
    } else {
      measures.push(found.measure);
      at = found.next;
    }
  }
  return { measures, words };
}

// Passt das gesagte Mass zu diesem der Karte? Eine Einheit, die die Karte nicht oder anders nennt („Liter“ zu „1 Flasche“),
// passt nie. Ausnahme: Besteht der Name nur aus der Zahl („32“), ist die Einheit des Gastes die gemeinte.
function sameMeasure(spoken: Measure, onMenu: Measure, menuHasWords: boolean): boolean {
  if (onMenu.unit === undefined) return !menuHasWords && spoken.milli === onMenu.milli;
  if (spoken.unit === undefined) return !maybeQuantity(spoken) && spoken.milli === onMenu.milli;
  return (
    spoken.unit.dimension === onMenu.unit.dimension &&
    spoken.milli * spoken.unit.factor === onMenu.milli * onMenu.unit.factor
  );
}

// Eine kleine ganze Zahl ohne Einheit ist eher die Menge („zwei“) als eine Groesse.
const maybeQuantity = (measure: Measure): boolean =>
  measure.milli % 1000 === 0 && measure.milli < 10_000;

// „grosse“ passt zu „gross“.
const sameWord = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a);

// „die grosse?“ fragt zurueck, statt zu waehlen. Vor dem Zerlegen pruefen, denn dabei faellt das Zeichen weg.
const isQuestion = (spoken: string): boolean => spoken.includes('?');

// Die eine Groesse, deren Mass der Gast nennt; sagt er mehr dazu („die grosse mit …“), muss auch das zu ihr passen.
export function pickBySpokenSize<T extends { readonly name: string }>(
  sizes: readonly T[],
  spoken: string,
): T | null {
  if (isQuestion(spoken)) return null;
  const wanted = parse(spoken);
  const [measure, second] = wanted.measures;
  if (measure === undefined || second !== undefined) return null;
  const matching = sizes
    .map((size) => ({ size, onMenu: parse(size.name) }))
    .filter(
      ({ onMenu }) =>
        onMenu.measures.some((other) => sameMeasure(measure, other, onMenu.words.length > 0)) &&
        wanted.words.every((word) => onMenu.words.some((other) => sameWord(word, other))),
    );
  const [only, more] = matching;
  // Traegt der Name mehrere Masse („60 x 40 cm“), ist offen, welches der Gast meint.
  return only === undefined || more !== undefined || only.onMenu.measures.length > 1
    ? null
    : only.size;
}

// „die grosse“, „eine kleine“: eine Stufe statt eines Masses. Nur diese ganzen Woerter (nach `normalizeSearchText`);
// „mittelgross“, „groesste“ oder „normal“ sind keine Stufe, weil sie keine eindeutige Groesse benennen.
type Level = 'small' | 'medium' | 'large';
const LEVEL_WORDS: Readonly<Record<string, Level>> = {
  klein: 'small',
  kleine: 'small',
  kleinen: 'small',
  kleines: 'small',
  kleinem: 'small',
  mittel: 'medium',
  mittlere: 'medium',
  mittleren: 'medium',
  mittlerer: 'medium',
  mittleres: 'medium',
  mittlerem: 'medium',
  gross: 'large',
  grosse: 'large',
  grossen: 'large',
  grosser: 'large',
  grosses: 'large',
  grossem: 'large',
};
// Steigerungen („kleiner bitte“, „die groessere“) heissen bei drei Groessen „eine Nummer anders“, nicht die kleinste
// oder groesste; sie zaehlen darum nur bei genau zwei. „kleiner“ steht hier, weil es zugleich Grundform („ein kleiner“)
// und Steigerung ist; nach „in“ („in kleiner“, also in kleiner Groesse) ist es die Grundform. „groesser“ dagegen nicht: Die Normalisierung macht nur „ß“ zu „ss“ und laesst „ö“ stehen, also
// bleibt „grösser“ von „grosser“ (= „großer“) verschieden.
const COMPARATIVE_WORDS: Readonly<Record<string, Level>> = {
  kleiner: 'small',
  kleinere: 'small',
  kleineren: 'small',
  kleinerer: 'small',
  kleineres: 'small',
  kleinerem: 'small',
  grösser: 'large',
  grössere: 'large',
  grösseren: 'large',
  grösserer: 'large',
  grösseres: 'large',
  grösserem: 'large',
};

// Was neben einem Stufenwort stehen darf: Artikel und Gespraechsfuellsel. Bewusst enger als `FILLERS`: „zu gross“,
// „von der grossen“ oder „die grosse mit …“ meinen nicht oder nicht nur die Stufe.
const LEVEL_FILLERS: ReadonlySet<string> = new Set([
  ...ARTICLES,
  'der',
  'die',
  'das',
  'den',
  'dem',
  'bitte',
  'grösse',
  'ja',
  'dann',
  'doch',
  'lieber',
  'also',
  'mal',
  'einmal',
  'gern',
  'gerne',
  'okay',
  'ok',
  'ähm',
  'äh',
  'hm',
  'ich',
  'nehme',
  'nehm',
  'hätte',
  'möchte',
  'will',
  'würde',
  'eher',
  'nur',
  'wir',
  'nehmen',
  'in',
  'als',
]);

const levelOf = (word: string): Level | undefined =>
  own(LEVEL_WORDS, word) ?? own(COMPARATIVE_WORDS, word);

const levelsOf = (words: readonly string[]): ReadonlySet<Level> =>
  new Set(words.flatMap((word) => levelOf(word) ?? []));

// Die Stufe, die der Gast nennt: daneben nur Fuellwoerter, kein Mass und keine zweite Stufe. Ein weiteres Wort
// („nicht“, „zu“, ein Gericht) kann die Bedeutung kippen, darum dann keine.
function spokenLevel(
  spoken: string,
): { readonly level: Level; readonly comparative: boolean } | undefined {
  if (isQuestion(spoken)) return undefined;
  const { measures, words } = parse(spoken, LEVEL_FILLERS);
  if (measures.length > 0 || words.length === 0) return undefined;
  if (!words.every((word) => levelOf(word) !== undefined)) return undefined;
  const [level, other] = levelsOf(words);
  if (level === undefined || other !== undefined) return undefined;
  const comparative =
    words.some((word) => own(COMPARATIVE_WORDS, word) !== undefined) && !isBaseFormOfSmall(spoken);
  return { level, comparative };
}

// „in kleiner“, „in einer kleiner“: gebeugt, nicht gesteigert. „in kleinerer“ bleibt eine Steigerung.
function isBaseFormOfSmall(spoken: string): boolean {
  const tokens = tokensOf(spoken).filter((token) => !ARTICLES.has(token));
  return tokens.every(
    (token, i) =>
      own(COMPARATIVE_WORDS, token) === undefined ||
      (token === 'kleiner' && tokens[i - 1] === 'in'),
  );
}

// Hinter diesen Woertern gehoert eine Stufe nicht zur Groesse des Gerichts („nicht gross“, „mit kleiner …“).
const NOT_BEFORE_SIZE: ReadonlySet<string> = new Set([
  'nicht',
  'kein',
  'keine',
  'keinen',
  'keiner',
  'zu',
  'statt',
  'mit',
  'ohne',
  'und',
  'oder',
  'von',
]);

// Steht die Stufe im Namen, den die KI schickt („Pizza Tonno in klein“, „die grosse Tonno“), werden Gericht und Groesse
// getrennt; beide in den Worten des Gastes. Nur ein Stufenwort am Anfang oder Ende, daneben hoechstens Fuellwoerter.
export function splitSpokenSize(
  query: string,
): { readonly query: string; readonly size: string } | undefined {
  const words = query.split(/[\s,]+/u).filter((word) => word !== '');
  const bare = words.map((word) => tokensOf(word).join(' '));
  const levels = bare.flatMap((word, i) => (levelOf(word) === undefined ? [] : [i]));
  const [at, second] = levels;
  if (at === undefined || second !== undefined) return undefined;
  const isFiller = (word: string | undefined): boolean =>
    word !== undefined && LEVEL_FILLERS.has(word);
  const pair = (size: readonly string[], rest: readonly string[]) =>
    rest.length === 0 ? undefined : { query: rest.join(' '), size: size.join(' ') };
  if (bare.slice(at + 1).every(isFiller)) {
    let from = at;
    while (from > 0 && isFiller(bare[from - 1])) from -= 1;
    if (NOT_BEFORE_SIZE.has(bare[from - 1] ?? '')) return undefined;
    return pair(words.slice(from), words.slice(0, from));
  }
  return bare.slice(0, at).every(isFiller)
    ? pair(words.slice(0, at + 1), words.slice(at + 1))
    : undefined;
}

// Das Mass einer Groesse in der kleinsten Einheit ihrer Dimension, oder keines, wenn der Name nicht genau ein Mass mit
// Einheit traegt.
function amountOf(
  name: string,
): { readonly dimension: Dimension; readonly amount: number } | undefined {
  const [measure, second] = parse(name).measures;
  if (measure?.unit === undefined || second !== undefined) return undefined;
  return { dimension: measure.unit.dimension, amount: measure.milli * measure.unit.factor };
}

// Die Groesse, deren Name die Stufe traegt; `undefined`, wenn kein Name ein Stufenwort traegt (dann zaehlt das Mass).
function pickByLevelInName<T extends { readonly name: string }>(
  sizes: readonly T[],
  level: Level,
): T | null | undefined {
  const named = sizes.map((size) => ({ size, levels: levelsOf(parse(size.name).words) }));
  if (named.some(({ levels }) => levels.size > 1)) return null;
  if (!named.some(({ levels }) => levels.size > 0)) return undefined;
  const [only, more] = named.filter(({ levels }) => levels.has(level));
  return only === undefined || more !== undefined ? null : only.size;
}

// Die eine Groesse, die eine gesagte Stufe meint. Traegt ein Name der Karte selbst ein Stufenwort („Party gross“),
// meint der Gast diesen Namen, nicht das Mass: Dann zaehlt nur die eine Groesse mit dieser Stufe im Namen. Traegt
// irgendein Name mehr als eine Stufe („Gross mit kleinem Salat“, „Klein bis mittel“), ist offen, welche Stufe den
// Namen ausmacht: dann keine. Sonst wird
// nach Mass sortiert, aber nur, wenn die Stufe eindeutig ist: zwei Groessen (klein, gross) oder drei (dazu mittel),
// jede mit genau einem Mass derselben Dimension, alle verschieden. Ab vier Groessen ist „gross“ keine bestimmte mehr.
export function pickBySizeWord<T extends { readonly name: string }>(
  sizes: readonly T[],
  spoken: string,
): T | null {
  const said = spokenLevel(spoken);
  if (said === undefined || (said.comparative && sizes.length !== 2)) return null;
  const { level } = said;

  const byName = pickByLevelInName(sizes, level);
  if (byName !== undefined) return byName;

  const measured: { readonly size: T; readonly amount: number }[] = [];
  let dimension: Dimension | undefined;
  for (const size of sizes) {
    const found = amountOf(size.name);
    if (found === undefined || (dimension !== undefined && found.dimension !== dimension)) {
      return null;
    }
    dimension = found.dimension;
    measured.push({ size, amount: found.amount });
  }
  const ordered = measured.sort((a, b) => a.amount - b.amount);
  if (new Set(ordered.map(({ amount }) => amount)).size !== ordered.length) return null;

  const [smallest, middle, largest, extra] = ordered;
  if (smallest === undefined || middle === undefined || extra !== undefined) return null;
  if (largest === undefined) {
    if (level === 'medium') return null;
    return level === 'small' ? smallest.size : middle.size;
  }
  if (level === 'small') return smallest.size;
  return level === 'medium' ? middle.size : largest.size;
}

// --- Name der Groesse -------------------------------------------------------------------------------

// Woerter fuer das, was die Groesse hat: „Partygrösse“, „Partypizza“, „die Party Pizza“ meinen „Party“.
const SIZED_NOUNS = ['grösse', 'pizza', 'blech', 'portion'] as const;
const FAMILY: ReadonlySet<string> = new Set(['family', 'familie', 'familien']);
const EDGE_UNITS: ReadonlySet<string> = new Set(['cm', 'zentimeter', 'zentimetern']);

interface NamedSize {
  // Zwei Kantenlaengen („60 x 40“), die kleinere zuerst.
  readonly edges: string | undefined;
  readonly words: readonly string[];
}

// Ein Wort im Namen einer Groesse, ohne Endung („normale“ wie „Normal“) und ohne angehaengtes „-grösse“ oder „-pizza“.
function sizeWordOf(word: string): string {
  const noun = SIZED_NOUNS.find((n) => word.endsWith(n) && word.length - n.length >= 3);
  const bare = noun === undefined ? word : word.slice(0, -noun.length);
  return FAMILY.has(bare) ? 'family' : wordForm(bare);
}

function namedSizeOf(raw: string, fillers: ReadonlySet<string>): NamedSize {
  const tokens = tokensOf(raw.replace(/(\d)\s*[x×*]\s*(?=\d)/giu, '$1 mal '));
  const at = tokens.findIndex(
    (token, i) => token === 'mal' && isEdge(tokens[i - 1]) && isEdge(tokens[i + 1]),
  );
  const sides = at < 0 ? [] : [tokens[at - 1], tokens[at + 1]].map((t) => numberOf(t ?? '') ?? 0);
  const others =
    at < 0 ? tokens : tokens.filter((t, i) => (i < at - 1 || i > at + 1) && !EDGE_UNITS.has(t));
  return {
    edges: at < 0 ? undefined : sides.sort((a, b) => a - b).join('x'),
    words: others.filter((t) => !fillers.has(t)),
  };
}

// Eine Kantenlaenge hat mindestens zwei Stellen; „zwei mal drei“ zaehlt etwas anderes.
const isEdge = (token: string | undefined): boolean => (numberOf(token ?? '') ?? 0) >= 10;

// Die eine Groesse, deren Namen der Gast sagt („die Partygrösse“, „Familienpizza“) oder deren zwei Kantenlaengen er nennt
// („sechzig mal vierzig“). Jedes seiner Woerter ausser Artikeln und Fuellseln muss im Namen stehen; ein weiteres
// („nicht“, „zu“, ein Gericht) verhindert den Treffer. Stufen („die grosse“) entscheidet `pickBySizeWord`.
export function pickBySizeName<T extends { readonly name: string }>(
  sizes: readonly T[],
  spoken: string,
): T | null {
  if (isQuestion(spoken)) return null;
  const said = namedSizeOf(spoken, LEVEL_FILLERS);
  if (said.words.some((word) => levelOf(word) !== undefined)) return null;
  const named = sizes.map((size) => {
    const onMenu = namedSizeOf(size.name, NO_WORDS);
    return { size, edges: onMenu.edges, words: new Set(onMenu.words.map(sizeWordOf)) };
  });
  // „die Party Pizza“: Das Hauptwort allein zaehlt nur, wenn eine Groesse so heisst („Blech“).
  const isNoun = (word: string): boolean =>
    SIZED_NOUNS.some((n) => n === word) && !named.some(({ words }) => words.has(sizeWordOf(word)));
  const wanted = said.words.filter((word) => !isNoun(word)).map(sizeWordOf);
  if (wanted.length === 0 && said.edges === undefined) return null;
  const [only, more] = named.filter(
    ({ edges, words }) =>
      (said.edges === undefined || said.edges === edges) && wanted.every((w) => words.has(w)),
  );
  return only === undefined || more !== undefined ? null : only.size;
}
const NO_WORDS: ReadonlySet<string> = new Set();
