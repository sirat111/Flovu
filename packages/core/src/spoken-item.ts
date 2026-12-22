import { normalizeSearchText } from '@fluvo/schemas';
import { matchesAtWordStart } from './menu-item-suggestions.js';
import { withoutLeadingArticles } from './spoken-articles.js';
import { wordNumber } from './spoken-size.js';

// Ein Gericht finden, wie ein Gast es nennt: mit der Sorte („Pizza Vesuvio“ fuer „Vesuvio“ in der Kategorie „Pizza“),
// mit der Nummer („die Neunundzwanzig“) oder nur mit dem Namen. Rein, ueber die schon gelesene Karte. Es wird nie
// geraten: Die erste Stufe mit Treffern gilt, und was mehrdeutig bleibt, entscheidet der Aufrufer per Rueckfrage.

interface NamedItem {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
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
  | { readonly kind: 'kind_only'; readonly hits: readonly SpokenItemHit<T>[] };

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
}

type MenuCategories<T> = readonly { readonly name: string; readonly items: readonly T[] }[];

export function findSpokenItems<T extends NamedItem>(
  categories: MenuCategories<T>,
  query: string,
): SpokenItems<T> {
  const said = searchForm(query);
  const phrases = [...new Set([said, withoutLeadingArticles(said)])].filter((p) => p !== '');
  const entries = categories.flatMap((category) => {
    const parsed = categoryOf(category.name);
    return category.items.map((item): Entry<T> => ({
      hit: { item, category: category.name },
      category: parsed,
      name: searchForm(item.name),
      number: item.item_number === null ? null : numberKey(searchForm(item.item_number)),
    }));
  });

  // „Vier“ kann die Nummer sein oder „Vier Jahreszeiten“: Dann gilt die Zahl hier noch nicht, und beide passen unten.
  const startsName = (phrase: string): boolean =>
    wordNumber(phrase) !== undefined && entries.some((e) => matchesAtWordStart(e.name, phrase));
  const isWhole = (entry: Entry<T>, phrase: string): boolean =>
    entry.name === phrase || (hasNumber(entry, phrase) && !startsName(phrase));

  const exact =
    first(phrases, (phrase) => entries.filter((e) => isWhole(e, phrase))) ??
    first(phrases, (phrase) =>
      ofKind(entries, phrase, (e, rest) => isWhole(e, rest) || isNamedWithKind(e, rest)),
    );
  if (exact !== undefined) return { kind: 'items', exact: true, hits: hitsOf(exact) };

  const kind = first(phrases, (phrase) => onlyKind(entries, phrase, false));
  if (kind !== undefined) return { kind: 'kind_only', hits: hitsOf(kind) };

  // Beides zusammen: Zu „Pizza Rust“ passen „Rustica“ in der Kategorie „Pizza“ und „Pizza Rustica Spezial“. Nur eines
  // davon zu nehmen, waere geraten.
  const close = first(phrases, (phrase) => {
    const inKind = new Set(ofKind(entries, phrase, isClose));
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

// Bindestriche zaehlen wie Leerzeichen („Vesuvio-Pizza“), ein Satzzeichen am Rand gar nicht.
const searchForm = (raw: string): string =>
  normalizeSearchText(normalizeSearchText(raw).replace(/[-–]+/g, ' ')).replace(
    /^[\s.,;:!?]+|[\s.,;:!?]+$/g,
    '',
  );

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
    splits.push({ kind: words.slice(0, at), rest: words.slice(at).join(' ') });
    splits.push({ kind: words.slice(at), rest: words.slice(0, at).join(' ') });
  }
  const last = words[words.length - 1] ?? '';
  for (let at = MIN_HEAD; at <= last.length - MIN_STEM; at += 1) {
    const rest = [...words.slice(0, -1), last.slice(0, at)].join(' ');
    splits.push({ kind: [last.slice(at)], rest });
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
  matches: (entry: Entry<T>, rest: string) => boolean,
): readonly Entry<T>[] {
  const splits = splitsOf(phrase);
  return entries.filter((e) => splits.some((s) => names(s.kind, e.category) && matches(e, s.rest)));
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

// Traegt der Name die Sorte schon, bleibt er, wie er ist.
function itemNameWithKind(hit: SpokenItemHit<NamedItem>): string {
  const category = categoryOf(hit.category);
  const carriesKind = searchForm(hit.item.name)
    .split(' ')
    .some((word) => names([word], category));
  return carriesKind ? hit.item.name : `${hit.category} ${hit.item.name}`;
}
