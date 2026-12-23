import {
  compareCodeUnits,
  menuNameKey,
  RETELL_MAX_BOOSTED_KEYWORDS,
  type AgentSpec,
} from '@fluvo/schemas';

// Hörhilfe (R14, ADR 0068 Punkt 3, Q5): worauf die Spracherkennung besonders achtet. Retell nimmt je Liste eine feste
// Zahl von Einträgen. Passen alle Namen der Karte hinein, stehen sie so darin. Sonst zählen einzelne Wörter statt ganzer
// Namen — ein Wort hilft jedem Gericht, das es trägt —, und zwar zuerst die, die eine deutsche Erkennung am ehesten
// verhört. Rein und fest: Dieselbe Karte ergibt immer dieselben Wörter.

type Names = Pick<AgentSpec, 'menu_names' | 'prompt_dish_names' | 'category_names'>;

// Nur ganze Wörter aus Buchstaben: Maße („0,33 l“), Nummern und kurze Bindewörter („con“, „e“) helfen beim Hören nicht.
const WORD = /\p{L}+/gu;
const MIN_LENGTH = 4;

// Schreibweisen, an denen sich ein Wort aus dem Italienischen oder einer anderen fremden Karte zeigt: Endung auf einen
// Vokal außer „e“, „c“ ohne „h“ oder „k“, dazu Folgen und Zeichen, die im Deutschen kaum vorkommen. Kein Wörterbuch;
// ein deutsches Wort, das hier durchgeht, kostet höchstens einen Platz.
const FOREIGN = /[aiouy]$|c(?![hk])|gh|gn|gli|zz|[xyàáèéìíòóùúçñ]/;

function wordsOf(names: readonly string[]): readonly string[] {
  return names.flatMap((name) =>
    (name.normalize('NFC').match(WORD) ?? []).filter((word) => word.length >= MIN_LENGTH),
  );
}

export function hearingWordsOf(names: Names): string[] {
  if (names.menu_names.length <= RETELL_MAX_BOOSTED_KEYWORDS) return [...names.menu_names];
  const kinds = new Set(wordsOf(names.category_names).map(menuNameKey));
  const dishes = new Set(wordsOf(names.prompt_dish_names).map(menuNameKey));
  const counted = new Map<string, { word: string; count: number }>();
  for (const word of wordsOf(names.menu_names)) {
    const key = menuNameKey(word);
    const seen = counted.get(key);
    if (seen === undefined) {
      counted.set(key, { word, count: 1 });
      continue;
    }
    seen.count += 1;
    // Von mehreren Schreibweisen die nach Zeichencode erste, also „Pizza“ vor „pizza“.
    if (compareCodeUnits(word, seen.word) < 0) seen.word = word;
  }
  // Fremde Sorten und Gerichte zuerst, dann die übrigen Sorten und Gerichte, zuletzt Extras, Wahlen und Größen.
  const rankOf = (key: string): number => {
    const isForeign = FOREIGN.test(key);
    if (kinds.has(key)) return isForeign ? 0 : 2;
    if (dishes.has(key)) return isForeign ? 1 : 4;
    return isForeign ? 3 : 5;
  };
  return [...counted]
    .map(([key, { word, count }]) => ({ key, word, count, rank: rankOf(key) }))
    .sort((a, b) => a.rank - b.rank || b.count - a.count || compareCodeUnits(a.key, b.key))
    .slice(0, RETELL_MAX_BOOSTED_KEYWORDS)
    .map(({ word }) => word);
}
