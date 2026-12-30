import { ARTICLES } from './spoken-articles.js';
import {
  ADDING_WORDS,
  FILLERS,
  LINK_WORDS,
  MIN_STEM,
  sameWord,
  searchForm,
  stem,
} from './spoken-words.js';

// Ein Getraenk, wie ein Gast es nennt: mit der Sorte, die auf der Karte nur als Wahl steht („Cola“ fuer „Softdrink“),
// oder mit dem hinteren Teil des Namens („Wasser“ fuer „Mineralwasser“). Nur fuer Getraenke: Bei Speisen heissen die
// Wahlen „Penne“ oder „Ketchup“, und die meint der Gast nicht als Gericht.

export interface DrinkChoice {
  readonly id: string;
  readonly name: string;
}

export interface DrinkFit {
  // Der Name des Getraenks passt.
  readonly named: boolean;
  // Die passenden Sorten. `whole`: Der Gast nannte sie ganz („Cola“), sonst nur einen Teil („Cola“ fuer „Cola Zero“).
  readonly choices: readonly { readonly choice: DrinkChoice; readonly whole: boolean }[];
}

const NO_FIT: DrinkFit = { named: false, choices: [] };
const IN_WORDS: ReadonlySet<string> = new Set(['in', 'im']);

// Jedes Wort des Gastes muss Sorte, Name oder Kategorie nennen, sonst passt nichts („Flasche Cola“ meint nicht die Dose).
// „mit“, „ohne“, „und“, „oder“ nennen etwas dazu oder ein zweites Getraenk: Dann ist es keine Sorte.
export function drinkFit(
  drink: {
    readonly name: string;
    readonly category: readonly string[];
    // Ohne Angabe ist es kein Getraenk.
    readonly choices: readonly DrinkChoice[] | undefined;
  },
  phrase: string,
): DrinkFit {
  const all = phrase.split(' ');
  if (drink.choices === undefined || all.some((word) => ADDING_WORDS.has(word))) return NO_FIT;
  const words = all.filter(
    (w) => !ARTICLES.has(w) && !FILLERS.has(w) && !LINK_WORDS.has(w) && !IN_WORDS.has(w),
  );
  if (words.length === 0) return NO_FIT;
  const spoken = words.join('');
  const nameWords = drink.name.split(' ');
  const inName = (word: string): boolean => nameWords.some((other) => endsLike(word, other));
  const inItem = (word: string): boolean =>
    inName(word) || drink.category.some((other) => sameWord(word, other));
  return {
    named: nameWords.join('') === spoken || (words.some(inName) && words.every(inItem)),
    choices: drink.choices.filter(isSort).flatMap((choice) => {
      const choiceWords = searchForm(choice.name).split(' ');
      if (choiceWords.join('') === spoken) return [{ choice, whole: true }];
      const inChoice = (word: string): boolean => choiceWords.some((o) => endsLike(word, o));
      if (!words.some(inChoice) || !words.every((w) => inChoice(w) || inItem(w))) return [];
      return [{ choice, whole: namesAll(words, choiceWords) }];
    }),
  };
}

// „ohne Eis“ ist eine Wahl, aber kein Getraenk.
export const isSort = (choice: DrinkChoice): boolean =>
  !ADDING_WORDS.has(searchForm(choice.name).split(' ')[0] ?? '');

// Dasselbe Wort oder der hintere Teil einer Zusammensetzung („Wasser“ in „Mineralwasser“).
function endsLike(spoken: string, onMenu: string): boolean {
  if (sameWord(spoken, onMenu)) return true;
  const end = stem(spoken);
  return end.length >= MIN_STEM && stem(onMenu).endsWith(end);
}

const namesAll = (spoken: readonly string[], wanted: readonly string[]): boolean =>
  wanted.every((word) => spoken.some((other) => sameWord(other, word)));

// Die Wahlen einer Position mit der Sorte aus den Worten des Gastes. Eine mitgeschickte Kennung waehlt unter den Sorten,
// auf die das Wort auch passt („Cola“ mit der Kennung von „Cola Zero“); nennt er eine andere, hat er sich umentschieden,
// und seine Worte gelten. Passen mehrere, bleibt die Gruppe offen und die KI fragt.
export function withSpokenChoice(
  groups: readonly { readonly choices: readonly DrinkChoice[] }[],
  spoken: readonly DrinkChoice[],
  given: readonly string[],
): readonly string[] {
  const [only, second] = spoken;
  if (only === undefined) return given;
  const rivals = groups
    .filter((group) => group.choices.some((c) => spoken.some((s) => s.id === c.id)))
    .flatMap((group) => group.choices);
  const fits = ({ id, name }: DrinkChoice): boolean =>
    spoken.some(
      (s) => s.id === id || namesAll(searchForm(name).split(' '), searchForm(s.name).split(' ')),
    );
  const isDropped = (id: string): boolean => rivals.some((c) => c.id === id && !fits(c));
  const kept = given.filter((id) => !isDropped(id));
  const isAnswered = kept.some((id) => rivals.some((c) => c.id === id));
  return isAnswered || second !== undefined ? kept : [...kept, only.id];
}
