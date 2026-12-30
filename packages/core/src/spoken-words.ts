import { normalizeSearchText } from '@fluvo/schemas';
import { ARTICLES } from './spoken-articles.js';
import { wordNumber } from './spoken-number.js';

// Wie zwei Woerter eines Gespraechs verglichen werden: ohne Endung („grünen“ wie „Grüner“) oder nach dem Klang („Fungi“
// wie „Funghi“). Alles erwartet normalisierten Suchtext. Ohne Endung heisst dasselbe Wort; ein aehnlicher Klang reicht
// nur fuer eine Rueckfrage.

const ENDINGS = ['en', 'em', 'er', 'es', 'e', 'n', 's'] as const;
const MIN_ROOT = 3;

// Das Wort ohne seine laengste Endung, solange ein Stamm bleibt; ein Zahlwort als Ziffern („vier“ wie „4“).
export function wordForm(word: string): string {
  const value = ARTICLES.has(word) ? undefined : wordNumber(word);
  if (value !== undefined) return String(value);
  const ending = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= MIN_ROOT);
  return ending === undefined ? word : word.slice(0, -ending.length);
}

export const phraseForm = (phrase: string): string => phrase.split(' ').map(wordForm).join(' ');

// Italienische und deutsche Schreibweisen desselben Lauts auf eine gebracht, Doppelbuchstaben einfach, ohne Leer- und
// Satzzeichen. Die Reihenfolge zaehlt: Laengeres zuerst.
const SOUNDS: readonly (readonly [RegExp, string])[] = [
  [/[^\p{L}\p{N}]+/gu, ''],
  [/tsch/g, 'k'],
  [/dsch/g, 'g'],
  [/gn/g, 'nj'],
  [/ph/g, 'f'],
  [/th/g, 't'],
  [/gh/g, 'g'],
  [/qu/g, 'kv'],
  [/ch|ck|c/g, 'k'],
  [/w/g, 'v'],
  [/z/g, 's'],
  [/y/g, 'i'],
  [/ä/g, 'e'],
  [/ö/g, 'o'],
  [/ü/g, 'u'],
  [/(.)\1+/gu, '$1'],
];
export const soundOf = (text: string): string =>
  SOUNDS.reduce((sound, [pattern, by]) => sound.replace(pattern, by), text);

// Wie viele Buchstaben sich zwischen zwei Klaengen unterscheiden (fehlend, zu viel oder anders), oder `undefined`, wenn
// es fuer eine Rueckfrage zu viele sind: hoechstens einer je vier Buchstaben und nie mehr als zwei. Sonst klaenge bei
// langen Namen „Pizza …“ wie „Pasta …“. Gleicher Klang zaehlt auch bei kurzen Woertern.
export function soundDistance(a: string, b: string): number | undefined {
  if (a === b && a.length >= MIN_ROOT) return 0;
  const most = Math.min(2, Math.floor(Math.max(a.length, b.length) / 4));
  if (Math.min(a.length, b.length) < MIN_ROOT || most === 0) return undefined;
  if (Math.abs(a.length - b.length) > most) return undefined;
  const distance = lettersApart(a, b);
  return distance <= most ? distance : undefined;
}

// Wie viele Buchstaben zwei Klaenge trennen, ohne Grenze.
export function lettersApart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const replaced = (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1);
      next.push(Math.min(replaced, (row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1));
    }
    row = next;
  }
  return row[b.length] ?? 0;
}

// Bindestriche zaehlen wie Leerzeichen („Vesuvio-Pizza“), ein Satzzeichen am Rand eines Wortes gar nicht.
export const searchForm = (raw: string): string =>
  normalizeSearchText(
    normalizeSearchText(raw)
      .replace(/[-–]+/g, ' ')
      .replace(/(?<=^|\s)[.,;:!?]+|[.,;:!?]+(?=\s|$)/g, ''),
  );

// Woerter eines Gespraechs, die vor oder hinter einem Gericht nichts bedeuten. „mit“, „ohne“, „nicht“ gehoeren nie dazu.
export const FILLERS: ReadonlySet<string> = new Set(
  'ja okay ok also dann noch bitte gern gerne mal äh ähm hm ich nehme nehm hätte möchte will zwar'.split(
    ' ',
  ),
);

// „mit Salami“, „ohne Salami“, „und Salami“: ein Extra, eine Zutat oder ein zweites Gericht, nie das gemeinte.
export const ADDING_WORDS: ReadonlySet<string> = new Set(['mit', 'ohne', 'und', 'oder']);

// Verbindungswoerter nennen allein nichts.
export const LINK_WORDS: ReadonlySet<string> = new Set(
  'und oder mit ohne aus vom von zum zur für der die das dem den alle alles unsere'.split(' '),
);

// Einzahl und Mehrzahl gelten gleich („Pizza“, „Pizzen“), auch in „Nudelgerichte“ und „Pizzaspezialitäten“. Jede andere
// Zusammensetzung ist eine andere Sorte: „Pizza“ meint nie „Pizzabrötchen“. Unter vier Buchstaben bleibt das Wort, wie
// es ist.
export function stem(word: string): string {
  const kind = word.replace(/(?<=\p{L}{3})(?:gerichte?|spezialität(?:en)?)$/u, '');
  const cut = kind.replace(/(?:en|es|as|er|n|e|s|a)$/, '');
  return cut.length >= MIN_STEM ? cut : kind;
}
export const MIN_STEM = 4;

export const sameWord = (spoken: string, onMenu: string): boolean => stem(spoken) === stem(onMenu);
