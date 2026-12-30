import { normalizeSearchText } from '@fluvo/schemas';
import { soundDistance, soundOf } from './spoken-words.js';

// Wie nah ein Ortsteil, wie ihn die KI schreibt, am Namen einer Zone liegt. Damit wird nie eine Zone gefunden
// (`resolveDeliveryZone`): Es sagt nur, ob er einer schon bestaetigten Zone widerspricht (`withConfirmedPlace`), und
// ordnet die Orte einer Rueckfrage.

const wordsOf = (name: string): readonly string[] =>
  normalizeSearchText(name)
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '');

// Ziffern und sehr kurze Woerter muessen gleich sein: Der Klang fasst doppelte Zeichen zusammen, „Bezirk 11“ klaenge wie
// „Bezirk 1“ und „Dorf II“ wie „Dorf I“.
const hasSound = (word: string): boolean => /^\p{L}{3,}$/u.test(word);

function wordDistance(a: string, b: string): number | undefined {
  if (a === b) return 0;
  return hasSound(a) && hasSound(b) ? soundDistance(soundOf(a), soundOf(b)) : undefined;
}

const soundsLikeOne = (words: readonly string[], others: readonly string[]): boolean =>
  [...words, ...others].every(hasSound) && soundOf(words.join('')) === soundOf(others.join(''));

// Abstaende: derselbe Name, einer mit gleichem Klang (dazu je Wort hoechstens ein Laut), einer, von dem nur ein Teil
// genannt ist. Jeder geht jedem weiter hinten vor.
const SAME = 0;
const ALIKE = 1;
const PART = 100;

// Der Abstand zum Namen der Zone, kleiner ist naeher, oder `undefined`, wenn der Ortsteil ihr widerspricht:
//  - derselbe Name, gleich wie getrennt („Musterdorf Nord“ fuer „Musterdorf/Nord“);
//  - fast gleich: ebenso viele Woerter, jedes hoechstens einen Laut anders („Musterdorf Nort“);
//  - ein Teil des Namens („Nord“) oder der Name mit einem Zusatz, je weniger Woerter fehlen oder zu viel sind, desto
//    naeher.
export function districtDistance(spoken: string, zoneName: string): number | undefined {
  const said = wordsOf(spoken);
  const name = wordsOf(zoneName);
  if (said.length === 0 || name.length === 0) return undefined;
  if (said.join('') === name.join('')) return SAME;
  if (soundsLikeOne(said, name)) return ALIKE;
  if (said.length === name.length) {
    const apart = said.map((word, at) => wordDistance(word, name[at] ?? '') ?? Infinity);
    if (apart.every((distance) => distance <= 1)) {
      return ALIKE + apart.reduce((sum, distance) => sum + distance, 0);
    }
  }
  const isIn = (words: readonly string[], others: readonly string[]): boolean =>
    words.every((word) => others.some((other) => wordDistance(word, other) === 0));
  return isIn(said, name) || isIn(name, said)
    ? PART + Math.abs(said.length - name.length)
    : undefined;
}

// Ein Wort, zu dem der Name nichts Aehnliches fuehrt; weiter als jeder Abstand, den `soundDistance` nennt.
const UNLIKE = 3;

// Die Eintraege, deren Name dem Gesagten am aehnlichsten klingt, zuerst; sonst bleibt die Reihenfolge. Nur fuer eine
// Rueckfrage.
export function byLikeness<T>(
  spoken: string,
  entries: readonly T[],
  nameOf: (entry: T) => string,
): readonly T[] {
  const said = wordsOf(spoken);
  const unlikeness = (entry: T): number => {
    const name = wordsOf(nameOf(entry));
    return said.reduce(
      (sum, word) => sum + Math.min(UNLIKE, ...name.map((n) => wordDistance(word, n) ?? UNLIKE)),
      0,
    );
  };
  return entries
    .map((entry) => ({ entry, unlikeness: unlikeness(entry) }))
    .sort((a, b) => a.unlikeness - b.unlikeness)
    .map(({ entry }) => entry);
}
