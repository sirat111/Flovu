import { MAX_SIMILAR_CANDIDATES, normalizeSearchText } from '@fluvo/schemas';
import { matchesAtWordStart } from './menu-item-suggestions.js';
import { ARTICLES, withoutLeadingArticles } from './spoken-articles.js';
import { wordNumber } from './spoken-number.js';
import { lettersApart, phraseForm, soundDistance, soundOf } from './spoken-words.js';

// Ein Gericht finden, wie ein Gast es nennt: mit der Sorte („Pizza Vesuvio“ fuer „Vesuvio“ in der Kategorie „Pizza“),
// mit der Nummer („die Neunundzwanzig“), mit beidem, gebeugt („einen grünen Salat“) oder nur mit dem Namen. Rein, ueber
// die schon gelesene Karte. Es wird nie geraten: Die erste Stufe mit Treffern gilt, und was mehrdeutig bleibt oder nur
// aehnlich klingt, entscheidet der Aufrufer per Rueckfrage.

interface NamedItem {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
  readonly variants?: readonly { readonly name: string }[];
}

export interface SpokenItemHit<T> {
  readonly item: T;
  // Der Name der Kategorie, wie er auf der Karte steht.
  readonly category: string;
}

export type SpokenItems<T> =
  | { readonly kind: 'none' }
  // `exact`: Der ganze Name oder die ganze Nummer gleicht der Angabe, mit oder ohne Sorte.
  | { readonly kind: 'items'; readonly exact: boolean; readonly hits: readonly SpokenItemHit<T>[] }
  // Der Gast nannte nur die Sorte.
  | { readonly kind: 'kind_only'; readonly hits: readonly SpokenItemHit<T>[] }
  // Nichts passt, aber diese klingen aehnlich, das aehnlichste zuerst: nur zum Nachfragen, nie als Treffer.
  // `misheardKind`: Auch das Wort fuer die Sorte war nicht zu verstehen; die Rueckfrage muss sie nennen.
  | {
      readonly kind: 'similar';
      readonly misheardKind: boolean;
      readonly hits: readonly SpokenItemHit<T>[];
    };

interface Category {
  // Die Woerter des Namens; Verbindungswoerter („vom“ in „Fleisch vom Grill“) nennen allein keine Sorte.
  readonly words: readonly string[];
  // „Pizza & Pasta“: Nicht jedes Gericht darin ist von der Sorte, die der Gast nennt.
  readonly isList: boolean;
}

interface Entry<T> {
  readonly hit: SpokenItemHit<T>;
  readonly category: Category;
  readonly name: string;
  readonly number: string | null;
}

// Eine Angabe, zerlegt in Woerter, die eine Sorte nennen sollen, und den Rest, der das Gericht nennt.
interface Split {
  readonly kind: readonly string[];
  readonly rest: string;
  // „zwei Pizza“: Eine Zahl vor der Sorte ist die Menge, keine Nummer.
  readonly restFirst: boolean;
}

type MenuCategories<T> = readonly { readonly name: string; readonly items: readonly T[] }[];

export function findSpokenItems<T extends NamedItem>(
  categories: MenuCategories<T>,
  query: string,
): SpokenItems<T> {
  const entries = categories.flatMap((category) => {
    const parsed = categoryOf(category.name);
    return category.items.map((item): Entry<T> => ({
      hit: { item, category: category.name },
      category: parsed,
      name: searchForm(item.name),
      number: item.item_number === null ? null : numberKey(searchForm(item.item_number)),
    }));
  });
  const said = searchForm(query);
  const found = lookUp(entries, said);
  if (found.kind !== 'none') return found;
  const similar = similarTo(entries, said);
  return similar === undefined ? found : { kind: 'similar', ...similar };
}

function lookUp<T extends NamedItem>(entries: readonly Entry<T>[], said: string): SpokenItems<T> {
  const plain = withoutFillers(said);
  // Nur Fuellwoerter („ja bitte“) nennen nichts, auch wenn ein Name so beginnt.
  if (plain === '') return { kind: 'none' };
  const phrases = [
    ...new Set([said, withoutLeadingArticles(said), plain, withoutLeadingArticles(plain)]),
  ];

  // „Vier“ kann die Nummer sein oder „Vier Jahreszeiten“: Dann gilt die Zahl hier noch nicht, und beide passen unten.
  const startsName = (phrase: string): boolean =>
    wordNumber(phrase) !== undefined && entries.some((e) => matchesAtWordStart(e.name, phrase));
  const isWhole = (entry: Entry<T>, phrase: string): boolean =>
    entry.name === phrase || (hasNumber(entry, phrase) && !startsName(phrase));

  const exact =
    first(phrases, (phrase) => entries.filter((e) => isWhole(e, phrase))) ??
    first(phrases, (phrase) =>
      ofKind(entries, phrase, (e, { rest, restFirst }) =>
        restFirst && isBareNumber(rest)
          ? e.name === rest
          : isWhole(e, rest) || isNamedWithKind(e, rest),
      ),
    );
  if (exact !== undefined) return { kind: 'items', exact: true, hits: hitsOf(exact) };

  const inflected =
    first(phrases, (phrase) => entries.filter((e) => isInflected(e, phrase))) ??
    first(phrases, (phrase) => ofKind(entries, phrase, (e, { rest }) => isInflected(e, rest)));
  if (inflected !== undefined) return { kind: 'items', exact: false, hits: hitsOf(inflected) };

  const numbered = withNumber(entries, withoutLeadingArticles(plain));
  if (numbered !== undefined) return numbered;

  const kind = first(phrases, (phrase) => onlyKind(entries, phrase, false));
  if (kind !== undefined) return { kind: 'kind_only', hits: hitsOf(kind) };

  // Beides zusammen: Zu „Pizza Rust“ passen „Rustica“ in der Kategorie „Pizza“ und „Pizza Rustica Spezial“. Nur eines
  // davon zu nehmen, waere geraten.
  const close = first(phrases, (phrase) => {
    const inKind = new Set(ofKind(entries, phrase, (e, { rest }) => isClose(e, rest)));
    return entries.filter((e) => inKind.has(e) || isClose(e, phrase));
  });
  if (close !== undefined) return { kind: 'items', exact: false, hits: hitsOf(close) };

  const listed = first(phrases, (phrase) => onlyKind(entries, phrase, true));
  return listed === undefined ? { kind: 'none' } : { kind: 'kind_only', hits: hitsOf(listed) };
}

function first<P, R>(phrases: readonly P[], find: (phrase: P) => readonly R[]) {
  for (const phrase of phrases) {
    const found = find(phrase);
    if (found.length > 0) return found;
  }
  return undefined;
}

const hitsOf = <T>(entries: readonly Entry<T>[]): readonly SpokenItemHit<T>[] =>
  entries.map((e) => e.hit);

// Bindestriche zaehlen wie Leerzeichen („Vesuvio-Pizza“), ein Satzzeichen am Rand eines Wortes gar nicht.
const searchForm = (raw: string): string =>
  normalizeSearchText(
    normalizeSearchText(raw)
      .replace(/[-–]+/g, ' ')
      .replace(/(?<=^|\s)[.,;:!?]+|[.,;:!?]+(?=\s|$)/g, ''),
  );

// Woerter eines Gespraechs, die vor oder hinter einem Gericht nichts bedeuten. „mit“, „ohne“, „nicht“ gehoeren nie dazu.
const FILLERS: ReadonlySet<string> = new Set(
  'ja okay ok also dann noch bitte gern gerne mal äh ähm hm ich nehme nehm hätte möchte will zwar'.split(
    ' ',
  ),
);

function withoutFillers(phrase: string): string {
  const words = phrase.split(' ');
  while (FILLERS.has(words[0] ?? '')) words.shift();
  while (FILLERS.has(words[words.length - 1] ?? '')) words.pop();
  return words.join(' ');
}

// --- Name und Nummer ---------------------------------------------------------------------------------

function hasNumber<T>(entry: Entry<T>, phrase: string): boolean {
  return entry.number !== null && entry.number === spokenNumber(phrase);
}

// Mit genannter Sorte gleicht „Vesuvio“ auch dem Namen „Pizza Vesuvio“ in der Kategorie „Pizza“.
function isNamedWithKind<T>(entry: Entry<T>, phrase: string): boolean {
  return splitsOf(entry.name).some((s) => s.rest === phrase && names(s.kind, entry.category));
}

// Am Wortanfang im Namen; eine Nummer ganz oder um einen Buchstaben verlaengert („23“ fuer „23a“), nie um eine Ziffer.
function isClose<T>(entry: Entry<T>, phrase: string): boolean {
  if (matchesAtWordStart(entry.name, phrase)) return true;
  const number = spokenNumber(phrase);
  return (
    number !== undefined &&
    entry.number !== null &&
    entry.number.startsWith(number) &&
    /^\p{L}*$/u.test(entry.number.slice(number.length))
  );
}

// Derselbe Name mit anderen Endungen („grünen Salat“) oder anders getrennt. Ein einzelnes Wort, das die Sorte nennt
// („Salate“), meint die Sorte, auch wenn ein Gericht „Salat“ heisst.
function isInflected<T>(entry: Entry<T>, phrase: string): boolean {
  if (phraseForm(entry.name) !== phraseForm(phrase)) return false;
  return phrase.includes(' ') || !names([phrase], entry.category);
}

const numberKey = (text: string): string =>
  text.replace(/[^\p{L}\p{N}]+/gu, '').replace(/^0+(?=\d)/, '');

const NUMBER_WORDS: ReadonlySet<string> = new Set(['nummer', 'nr']);
// Vor einem Gericht sind sie Artikel oder Menge, keine Nummer; „eins“ ist eine.
const NOT_A_NUMBER: ReadonlySet<string> = new Set(['ein', 'eine', 'einen', 'einem', 'einer']);

// Eine Artikelnummer, wie der Gast sie sagt: „29“, „Nummer neunundzwanzig“, „dreiundzwanzig a“, „P zwoelf“.
function spokenNumber(phrase: string): string | undefined {
  const words = phrase.split(/[^\p{L}\p{N}]+/u).filter((word) => word !== '');
  const from = NUMBER_WORDS.has(words[0] ?? '') ? 1 : 0;
  const parts = words.slice(from).map((word) => {
    if (/^\p{L}$/u.test(word) || /\d/.test(word)) return word;
    const value = NOT_A_NUMBER.has(word) ? undefined : wordNumber(word);
    return value === undefined ? undefined : String(value);
  });
  if (parts.includes(undefined) || parts.filter((p) => /\d/.test(p ?? '')).length !== 1) {
    return undefined;
  }
  return numberKey(parts.join(''));
}

const isBareNumber = (phrase: string): boolean =>
  spokenNumber(phrase) !== undefined && !NUMBER_WORDS.has(phrase.split(' ')[0] ?? '');

// So viele Stueck nennt ein Gast hoechstens vor dem Gericht; eine hoehere Zahl davor ist eine Nummer.
const MAX_COUNT = 12;

// Eine Angabe mit Nummer und Name. `count`: Eine kleine Zahl steht ohne „Nummer“ davor („zwei Funghi“) und kann auch die
// Menge sein. Ohne `number` war die Nummer nicht zu verstehen.
interface Numbered {
  readonly number: string | undefined;
  readonly count: boolean;
  readonly rest: string;
}

// Alle Lesarten, die wahrscheinlichste zuerst. Eine Nummer sind hoechstens zwei Woerter („dreiundzwanzig a“). Folgt auf
// „Nummer“ keine, faellt erst nur dieses Wort weg, dann auch das dahinter („Nummer fruchtig grüner Salat“).
function numberedOf(phrase: string): readonly Numbered[] {
  const words = phrase.split(' ');
  const stated = words.findIndex((word) => NUMBER_WORDS.has(word));
  const cut = (from: number, length: number): Numbered => {
    const number = spokenNumber(words.slice(from, from + length).join(' '));
    return {
      number,
      count: stated < 0 && from === 0 && Number(number) <= MAX_COUNT,
      rest: betweenLinks([
        ...words.slice(0, stated < 0 ? from : stated),
        ...words.slice(from + length),
      ]),
    };
  };
  const withName = (readings: readonly Numbered[]) => readings.filter((r) => r.rest !== '');
  const understood = (readings: readonly Numbered[]) =>
    readings.filter((r) => r.number !== undefined);
  if (stated >= 0) {
    const readings = understood([2, 1].map((length) => cut(stated + 1, length)));
    return withName(
      readings.length > 0 ? readings : [0, 1].map((length) => cut(stated + 1, length)),
    );
  }
  const behind = [2, 1].filter((length) => length < words.length);
  return withName(
    understood([
      ...[2, 1].map((length) => cut(0, length)),
      ...behind.map((length) => cut(words.length - length, length)),
    ]),
  );
}

// „mit Salami“, „ohne Salami“, „und Salami“: ein Extra, eine Zutat oder ein zweites Gericht, nie das gemeinte.
const ADDING_WORDS: ReadonlySet<string> = new Set(['mit', 'ohne', 'und', 'oder']);

// Ohne Artikel, Verbindungs- und Fuellwoerter am Rand („grünen Salat mit der“, „also der grüne Salat“).
function betweenLinks(words: readonly string[]): string {
  const isLink = (word: string | undefined): boolean =>
    word !== undefined && (LINK_WORDS.has(word) || ARTICLES.has(word) || FILLERS.has(word));
  let from = 0;
  let to = words.length;
  while (from < to && isLink(words[from]) && !ADDING_WORDS.has(words[from] ?? '')) from += 1;
  while (to > from && isLink(words[to - 1])) to -= 1;
  return words.slice(from, to).join(' ');
}

// Nummer und Name zusammen („Nummer vierundfünfzig grüner Salat“): das Gericht, auf das beides passt. Widersprechen sie
// sich, bleiben beide zur Wahl; eine kleine Zahl davor ist dann die Menge. Fuehrt kein Gericht die Nummer, gilt der Name.
function withNumber<T extends NamedItem>(
  entries: readonly Entry<T>[],
  phrase: string,
): SpokenItems<T> | undefined {
  for (const { number, count, rest } of numberedOf(phrase)) {
    const byName = lookUp(entries, rest);
    if (byName.kind !== 'items' && byName.kind !== 'kind_only') continue;
    const byNumber = hitsOf(entries.filter((e) => number !== undefined && e.number === number));
    if (byNumber.length === 0) return byName;
    // „Pasta Nummer 29“ bei einer Pizza 29: Die Nummer gehoert zu einer anderen Sorte.
    if (byName.kind === 'kind_only') return count ? byName : undefined;
    const both = byName.hits.filter((h) => byNumber.some((n) => n.item === h.item));
    if (both.length > 0) return { kind: 'items', exact: true, hits: both };
    return count ? byName : { ...byName, exact: false, hits: [...byNumber, ...byName.hits] };
  }
  return undefined;
}

// --- Klang -------------------------------------------------------------------------------------------

// Nur wenn sonst nichts passt: das Gericht mit der genannten Nummer, dessen Name nicht zu verstehen war, dann die
// Gerichte, deren Name aehnlich klingt, das aehnlichste zuerst; zuletzt die, bei denen auch die Sorte verhoert ist.
function similarTo<T extends NamedItem>(
  entries: readonly Entry<T>[],
  said: string,
): { readonly misheardKind: boolean; readonly hits: readonly SpokenItemHit<T>[] } | undefined {
  const phrase = betweenLinks(said.split(' '));
  if (phrase === '' || spokenNumber(phrase) !== undefined) return undefined;
  // Nennt der Rest nur eine Sorte („Salat Nummer 27“ bei einer Pizza 27), gibt es nichts zu fragen.
  const numbered = numberedOf(phrase).filter(
    ({ rest }) => onlyKind(entries, rest, false).length === 0,
  );
  const byNumber = numbered.flatMap(({ number, count }) =>
    entries.filter((e) => !count && number !== undefined && e.number === number),
  );
  const phrases = [phrase, ...numbered.map((n) => n.rest)];
  const bySound = soundingLike(entries, [
    saidOfKind(phrases),
    saidOfMisheardKind(entries, phrases),
  ]);
  const hits = [...new Set([...byNumber, ...bySound.map((s) => s.entry)])].slice(
    0,
    MAX_SIMILAR_CANDIDATES,
  );
  if (hits.length === 0) return undefined;
  const misheardKind = bySound.some((s) => s.misheardKind && hits.includes(s.entry));
  return { misheardKind, hits: hitsOf(hits) };
}

// Was der Gast ueber die Gerichte einer Kategorie gesagt haben kann.
interface Said {
  readonly words: string;
  // Wie weit seine Sorte von der Kategorie entfernt klingt; 0, wenn er sie oder gar keine nennt.
  readonly kindDistance: number;
  readonly misheardKind: boolean;
}
type SaidOf = (category: Category) => readonly Said[];

// Nennt der Gast eine Sorte, zaehlt nur der Name dahinter und nur ein Gericht dieser Sorte.
function saidOfKind(phrases: readonly string[]): SaidOf {
  const splits = phrases.flatMap(splitsOf);
  return (category) =>
    [...phrases, ...splits.filter((s) => names(s.kind, category)).map((s) => s.rest)].map(
      (words) => ({ words, kindDistance: 0, misheardKind: false }),
    );
}

// „Pisek Tuno“: Ein oder zwei Woerter vor oder hinter dem Namen, die nur so aehnlich wie eine Sorte klingen. Ein Wort der
// Karte ist nie eine verhoerte Sorte, und eines, das keiner Sorte aehnelt, kann etwas bedeuten: Dann wird nicht gefragt.
// Ueber „mit“ oder „ohne“ hinweg gehoert der Name nicht zur Sorte.
function saidOfMisheardKind<T extends NamedItem>(
  entries: readonly Entry<T>[],
  phrases: readonly string[],
): SaidOf {
  const known = new Set(
    entries.flatMap(({ name, hit }) =>
      [name, ...(hit.item.variants ?? []).map((v) => searchForm(v.name))].flatMap((text) =>
        text.split(' '),
      ),
    ),
  );
  const splits = phrases.flatMap((phrase) => {
    const words = phrase.split(' ');
    return [1, 2].flatMap((length) => [
      { kind: words.slice(0, length), rest: words.slice(length) },
      { kind: words.slice(-length), rest: words.slice(0, -length) },
    ]);
  });
  const misheard = splits.filter(
    ({ kind, rest }) =>
      rest.length > 0 &&
      !ADDING_WORDS.has(rest[0] ?? '') &&
      !ADDING_WORDS.has(rest[rest.length - 1] ?? '') &&
      kind.every((word) => !known.has(word) && !LINK_WORDS.has(word) && !PROPERTY.test(word)) &&
      !entries.some((e) => names(kind, e.category)),
  );
  return (category) =>
    misheard.flatMap(({ kind, rest }) => {
      const distances = category.words.flatMap((word) => kindDistanceOf(kind.join(''), word) ?? []);
      return distances.length === 0
        ? []
        : [
            {
              words: rest.join(' '),
              kindDistance: Math.min(...distances),
              misheardKind: true,
            },
          ];
    });
}

// Eigenschaften, an denen Gesundheit oder Glaube haengen kann („vegane“, „glutenfreie“, „halal“): nie eine Sorte, die nur
// aehnlich klingt.
const PROPERTY = /^(?:vegan|vegetar|halal|kosc?her)|(?:frei|arm)(?:e[mnrs]?)?$/;

// Weiter als bei einem Namen („pisek“ fuer „pizza“), denn dahinter muss noch der Name passen: ein Laut anders, bei
// gleichem Anlaut zwei. Kurze Woerter klingen schnell aehnlich und zaehlen nicht.
function kindDistanceOf(spoken: string, onMenu: string): number | undefined {
  if (spoken.length < MIN_STEM || onMenu.length < MIN_STEM || LINK_WORDS.has(onMenu)) {
    return undefined;
  }
  const [said, kind] = [soundOf(spoken), soundOf(onMenu)];
  const distance = lettersApart(said, kind);
  return distance <= (said[0] === kind[0] ? 2 : 1) ? distance : undefined;
}

// Die Gerichte, deren Name aehnlich klingt wie das Gesagte. Ein laengerer Name passt auch mit ebenso vielen seiner
// Woerter, aber erst nach dem, der ganz passt. Klingt einer gleich, zaehlen die nur aehnlichen nicht.
function soundingLike<T>(
  entries: readonly Entry<T>[],
  readings: readonly SaidOf[],
): readonly { readonly entry: Entry<T>; readonly misheardKind: boolean }[] {
  const scored = entries.flatMap((entry) => {
    const matches = readings
      .flatMap((saidOf) => saidOf(entry.category))
      .flatMap(({ words, kindDistance, misheardKind }) =>
        namesOfLength(entry.name, words.split(' ').length).flatMap((name) => {
          const apart = soundDistance(soundOf(words), soundOf(name));
          if (apart === undefined) return [];
          return [{ distance: kindDistance + apart, part: name !== entry.name, misheardKind }];
        }),
      );
    const [best] = matches.sort(byDistance);
    return best === undefined ? [] : [{ entry, ...best }];
  });
  const best = Math.min(...scored.map((s) => s.distance));
  return scored.filter((s) => best > 0 || s.distance === 0).sort(byDistance);
}

interface Scored {
  readonly distance: number;
  readonly part: boolean;
}
const byDistance = (a: Scored, b: Scored): number =>
  a.distance - b.distance || Number(a.part) - Number(b.part);

// Der ganze Name und jede Folge von `length` seiner Woerter.
function namesOfLength(name: string, length: number): readonly string[] {
  const words = name.split(' ');
  const parts = words
    .slice(0, Math.max(0, words.length - length + 1))
    .map((_, at) => words.slice(at, at + length).join(' '));
  return [...new Set([name, ...parts])];
}

// --- Sorte -------------------------------------------------------------------------------------------

const LINK_WORDS: ReadonlySet<string> = new Set(
  'und oder mit ohne aus vom von zum zur für der die das dem den alle alles unsere'.split(' '),
);

function categoryOf(name: string): Category {
  const text = searchForm(name);
  return {
    words: text.split(/[^\p{L}\p{N}]+/u).filter((w) => w !== ''),
    isList: /[&,/+]|\sund\s|\soder\s/.test(text),
  };
}

// Einzahl und Mehrzahl gelten gleich („Pizza“, „Pizzen“), auch in „Nudelgerichte“ und „Pizzaspezialitäten“. Jede andere
// Zusammensetzung ist eine andere Sorte: „Pizza“ meint nie „Pizzabrötchen“. Unter vier Buchstaben bleibt das Wort, wie
// es ist.
function stem(word: string): string {
  const kind = word.replace(/(?<=\p{L}{3})(?:gerichte?|spezialität(?:en)?)$/u, '');
  const cut = kind.replace(/(?:en|es|as|er|n|e|s|a)$/, '');
  return cut.length >= MIN_STEM ? cut : kind;
}
const MIN_STEM = 4;

const sameWord = (spoken: string, onMenu: string): boolean => stem(spoken) === stem(onMenu);

// Nennt jedes dieser Woerter die Kategorie? Eine Zahl allein („28“ in „Pizza 28 cm“) ist keine Sorte. Ein
// Verbindungswort muss die Kategorie selbst tragen: „Pizza ohne Salami“ meint nicht „Salami“ in „Pizza“.
function names(words: readonly string[], category: Category): boolean {
  return (
    words.some((word) => /^\p{L}{3,}$/u.test(word) && !LINK_WORDS.has(word)) &&
    words.every((word) =>
      category.words.some((other) =>
        LINK_WORDS.has(word) ? word === other : sameWord(word, other),
      ),
    )
  );
}

// Alle Zerlegungen in Sorte und Rest: Sorte davor, dahinter oder am letzten Wort („Vesuviopizza“). Ein Rest nur aus
// Verbindungswoertern („Pizza mit“) nennt kein Gericht.
function splitsOf(phrase: string): readonly Split[] {
  const words = phrase.split(' ');
  const splits: Split[] = [];
  for (let at = 1; at < words.length; at += 1) {
    const [head, tail] = [words.slice(0, at), words.slice(at)];
    splits.push({ kind: head, rest: tail.join(' '), restFirst: false });
    splits.push({ kind: tail, rest: head.join(' '), restFirst: true });
  }
  const last = words[words.length - 1] ?? '';
  for (let at = MIN_HEAD; at <= last.length - MIN_STEM; at += 1) {
    const rest = [...words.slice(0, -1), last.slice(0, at)].join(' ');
    splits.push({ kind: [last.slice(at)], rest, restFirst: true });
  }
  return splits
    .map((s) => ({ ...s, rest: withoutLeadingArticles(s.rest) }))
    .filter((s) => s.rest.split(' ').some((word) => !LINK_WORDS.has(word)));
}
const MIN_HEAD = 3;

// Die Gerichte einer genannten Sorte, die zum Rest passen.
function ofKind<T>(
  entries: readonly Entry<T>[],
  phrase: string,
  matches: (entry: Entry<T>, split: Split) => boolean,
): readonly Entry<T>[] {
  const splits = splitsOf(phrase);
  return entries.filter((e) => splits.some((s) => names(s.kind, e.category) && matches(e, s)));
}

// Nennt der Gast nur die Sorte: alle Gerichte dieser Kategorien und die, deren Name sie nennt.
function onlyKind<T>(
  entries: readonly Entry<T>[],
  phrase: string,
  lists: boolean,
): readonly Entry<T>[] {
  const words = phrase.split(' ');
  const inKind = (e: Entry<T>): boolean => e.category.isList === lists && names(words, e.category);
  if (!entries.some(inKind)) return [];
  return entries.filter((e) => inKind(e) || matchesAtWordStart(e.name, phrase));
}

// Der Name, den der Gast hoert. Fuehrt eine andere Kategorie dasselbe Gericht, steht die Kategorie davor („Pizza
// Rustica“): Sonst klaenge das falsche der beiden wie das richtige.
export function spokenItemName(
  categories: MenuCategories<NamedItem>,
  hit: SpokenItemHit<NamedItem>,
): string {
  const name = searchForm(hit.item.name);
  const elsewhere = categories.some(
    (c) => c.name !== hit.category && c.items.some((item) => searchForm(item.name) === name),
  );
  return elsewhere ? itemNameWithKind(hit) : hit.item.name;
}

// Der Name mit seiner Kategorie davor („Pizza Tonno“). Traegt er die Sorte schon, bleibt er, wie er ist.
export function itemNameWithKind(hit: SpokenItemHit<NamedItem>): string {
  const category = categoryOf(hit.category);
  const carriesKind = searchForm(hit.item.name)
    .split(' ')
    .some((word) => names([word], category));
  return carriesKind ? hit.item.name : `${hit.category} ${hit.item.name}`;
}
