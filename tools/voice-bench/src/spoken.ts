import { normalizeSearchText } from '@fluvo/schemas';
import { BENCH_CATEGORY, DISHES, type Choice, type Dish, type Size } from './menu.js';

// Wie der echte Server Größe und Gericht aus Worten liest, so weit die Fälle es brauchen (Kern: `spoken-size.ts`,
// `spoken-item.ts`). Hört der Prüfstand weniger als der Server, wird ein Fall rot, obwohl die KI alles richtig macht.

const LEVELS: Readonly<Record<Size, RegExp>> = {
  klein: /^klein(?:e[nms]?|er(?:e[nmrs]?)?)?$/u,
  groß: /^(?:gross(?:e[nmrs]?)?|grösser(?:e[nmrs]?)?)$/u,
};

// Was neben der Größe stehen darf, ohne sie zu ändern. „Zu groß“ und „nicht groß“ sind keine Größe.
const FILLERS: ReadonlySet<string> = new Set(
  (
    'ein eine einen einem einer der die das den dem bitte grösse ja dann doch lieber also mal einmal gern gerne okay ok ' +
    'ähm äh hm ich nehme nehm hätte möchte will würde eher nur wir nehmen in als'
  ).split(' '),
);
const ARTICLES: ReadonlySet<string> = new Set(['ein', 'eine', 'einen', 'der', 'die', 'das', 'den']);

const wordsOf = (text: string): string[] =>
  normalizeSearchText(text)
    .split(/[^\p{L}\d]+/u)
    .filter((word) => word !== '');

const levelOf = (word: string): Size | undefined =>
  LEVELS.klein.test(word) ? 'klein' : LEVELS.groß.test(word) ? 'groß' : undefined;

export function sizeIn(spoken: string): Size | undefined {
  if (spoken.includes('?')) return undefined;
  const levels = new Set(
    wordsOf(spoken)
      .filter((word) => !FILLERS.has(word))
      .map(levelOf),
  );
  const [level, second] = levels;
  return second === undefined && levels.size === 1 ? level : undefined;
}

// Steht die Größe mit im Namen („große Pizza Salami“, „Salami in groß“), gehört sie an den Anfang oder ans Ende.
function splitSize(words: readonly string[]): {
  readonly name: readonly string[];
  readonly size: Size | undefined;
} {
  const at = words.findIndex((word) => levelOf(word) !== undefined);
  if (at < 0) return { name: words, size: undefined };
  const size = levelOf(words[at] ?? '');
  const filler = (word: string): boolean => FILLERS.has(word);
  const before = words.slice(0, at);
  const after = words.slice(at + 1);
  if (before.every(filler) && after.length > 0) return { name: after, size };
  if (!after.every(filler)) return { name: words, size: undefined };
  // Füllwörter direkt vor der Größe gehören zu ihr: „Salami in groß“.
  let end = before.length;
  while (end > 0 && filler(before[end - 1] ?? '')) end -= 1;
  return end === 0 ? { name: words, size: undefined } : { name: before.slice(0, end), size };
}

export type SpokenDish =
  | {
      readonly kind: 'dishes';
      readonly dishes: readonly Dish[];
      readonly size: Size | undefined;
      // Die Sorte, die er genannt hat; sie ist dann schon gewählt.
      readonly choice?: Choice;
    }
  // Nur die Sorte: „Pizza“.
  | { readonly kind: 'category'; readonly dishes: readonly Dish[] };

// Der ganze Name, sonst sein Anfang („Tagliatelle“); mit der Sorte davor oder dahinter kommen nur Pizzen in Frage.
export function dishesIn(query: string): SpokenDish {
  const { name, size } = splitSize(wordsOf(query));
  const start = name.findIndex((word) => !ARTICLES.has(word));
  const spoken = start < 0 ? [] : name.slice(start);
  const category = normalizeSearchText(BENCH_CATEGORY);
  const rest = spoken.filter((word) => word !== category).join(' ');
  const pool = spoken.includes(category) ? DISHES.filter((d) => d.pizza) : DISHES;
  if (rest === '') return { kind: 'category', dishes: spoken.length === 0 ? [] : pool };
  const nameOf = (dish: Dish): string => wordsOf(dish.name).join(' ');
  const whole = pool.filter((dish) => nameOf(dish) === rest);
  const dishes = whole.length > 0 ? whole : pool.filter((d) => nameOf(d).startsWith(`${rest} `));
  if (dishes.length > 0) return { kind: 'dishes', dishes, size };
  const sort = pool.flatMap((dish) =>
    (dish.choices ?? []).flatMap((choice) =>
      sortWords(dish, choice).some((said) => wordsOf(said).join(' ') === rest)
        ? [{ dishes: [dish], choice }]
        : [],
    ),
  )[0];
  return { kind: 'dishes', dishes, size, ...sort };
}

// Eine Sorte allein oder mit dem Artikel davor oder dahinter.
export const sortWords = (dish: Dish, { name }: Choice): readonly string[] => [
  name,
  `${dish.name} ${name}`,
  `${name} ${dish.name}`,
];

// Die übliche Form zuerst; dahinter, wie die KI es sonst noch weitergibt.
export const SIZE_WORDS: Readonly<
  Record<Size, { readonly usual: readonly string[]; readonly rare: readonly string[] }>
> = {
  klein: { usual: ['klein', 'kleine'], rare: rareSizes('klein', 'kleine') },
  groß: { usual: ['groß', 'große'], rare: rareSizes('groß', 'große') },
};
function rareSizes(plain: string, inflected: string): string[] {
  const upper = (word: string): string => word.charAt(0).toLocaleUpperCase('de-DE') + word.slice(1);
  return [
    upper(plain),
    upper(inflected),
    `${inflected}n`,
    `${plain} bitte`,
    `eine ${inflected}`,
    `die ${inflected}`,
    `doch ${plain}`,
    `Doch ${plain}`,
    `in ${plain}`,
  ];
}

export function dishWords(dish: Dish): {
  readonly usual: readonly string[];
  readonly rare: readonly string[];
} {
  const lower = (names: readonly string[]): string[] =>
    names.map((name) => name.toLocaleLowerCase('de-DE'));
  if (dish.pizza) {
    const usual = [dish.name, `${BENCH_CATEGORY} ${dish.name}`];
    return { usual, rare: lower(usual) };
  }
  const [beforeWith = dish.name] = dish.name.split(' mit ');
  // Lange Namen kürzt jeder anders; der Server nimmt jeden Anfang.
  const words = dish.name.split(' ');
  const starts = words.map((_word, index) => words.slice(0, words.length - index).join(' '));
  const [first = dish.name] = words;
  const usual = [...new Set([dish.name, beforeWith === dish.name ? first : beforeWith])];
  const others = starts.filter((name) => !usual.includes(name));
  return { usual, rare: [...others, ...lower(starts)] };
}
