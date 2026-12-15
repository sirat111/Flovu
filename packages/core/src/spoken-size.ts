import { normalizeSearchText } from '@fluvo/schemas';

// Eine Groesse, wie der Gast sie sagt („zweiunddreissig Zentimeter“, „null Komma drei drei Liter“), einer Groesse der
// Karte („32 cm“, „0,33 l“) zuordnen. Verglichen wird das Mass, gerechnet in Tausendsteln, also ohne Rundung. Nie
// raten: Nennt der Gast kein Mass oder mehrere, oder passen mehrere Groessen, gibt es keinen Treffer.

const SMALL: Readonly<Record<string, number>> = {
  null: 0,
  ein: 1,
  eins: 1,
  eine: 1,
  einen: 1,
  einem: 1,
  einer: 1,
  zwei: 2,
  zwo: 2,
  drei: 3,
  vier: 4,
  fünf: 5,
  sechs: 6,
  sieben: 7,
  acht: 8,
  neun: 9,
  zehn: 10,
  elf: 11,
  zwölf: 12,
  dreizehn: 13,
  vierzehn: 14,
  fünfzehn: 15,
  sechzehn: 16,
  siebzehn: 17,
  achtzehn: 18,
  neunzehn: 19,
};
const TENS: Readonly<Record<string, number>> = {
  zwanzig: 20,
  dreissig: 30,
  vierzig: 40,
  fünfzig: 50,
  sechzig: 60,
  siebzig: 70,
  achtzig: 80,
  neunzig: 90,
};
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

const own = <T>(table: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(table, key) ? table[key] : undefined;

// Ein Zahlwort von 0 bis 999 („zweiunddreissig“, „dreihundertdreissig“).
function wordNumber(word: string): number | undefined {
  const hundred = word.indexOf('hundert');
  if (hundred >= 0) {
    const head = word.slice(0, hundred);
    const tail = word.slice(hundred + 'hundert'.length);
    const hundreds = head === '' ? 1 : own(SMALL, head);
    const rest = tail === '' ? 0 : belowHundred(tail);
    if (hundreds === undefined || hundreds < 1 || hundreds > 9 || rest === undefined) {
      return undefined;
    }
    return hundreds * 100 + rest;
  }
  return belowHundred(word);
}

function belowHundred(word: string): number | undefined {
  const direct = own(SMALL, word) ?? own(TENS, word);
  if (direct !== undefined) return direct;
  const and = word.indexOf('und');
  if (and <= 0) return undefined;
  const ones = own(SMALL, word.slice(0, and));
  const tens = own(TENS, word.slice(and + 'und'.length));
  return ones === undefined || ones < 1 || ones > 9 || tens === undefined ? undefined : tens + ones;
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

function parse(raw: string): Parsed {
  const tokens = tokensOf(raw);
  const measures: Measure[] = [];
  const words: string[] = [];
  let at = 0;
  while (at < tokens.length) {
    const found = measureAt(tokens, at);
    if (found === undefined) {
      const token = tokens[at] ?? '';
      if (!FILLERS.has(token)) words.push(token);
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

// Die eine Groesse, deren Mass der Gast nennt; sagt er mehr dazu („die grosse mit …“), muss auch das zu ihr passen.
export function pickBySpokenSize<T extends { readonly name: string }>(
  sizes: readonly T[],
  spoken: string,
): T | null {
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
