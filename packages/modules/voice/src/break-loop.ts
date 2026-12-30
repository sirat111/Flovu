import type { NextStep, OrderCheckAnswer } from '@fluvo/schemas';
import type { CallRepeats } from './call-repeats.js';
import { fitting } from './speech/format.js';

// Ein Gespraech soll sich nicht im Kreis drehen: Nach einem still berichtigten Aufruf spricht die KI wieder mit dem Gast,
// und dieselbe Rueckfrage bietet irgendwann einen Ausweg oder beendet das Gespraech ehrlich. Nur, was der Gast
// beantworten kann; das uebrige begrenzt der Ablauf der Vorlage.

// Der wievielte ungueltige Aufruf in Folge an einen Menschen uebergibt.
const HAND_OVER_AT = 5;
// Ab dem wievielten Mal dieselbe Rueckfrage einen Ausweg nennt. „Nicht gefunden“ hilft dem Gast nicht weiter: Dort kommt
// der Ausweg schon beim zweiten Mal.
const WAY_OUT_AT = 3;
const WAY_OUT_NOT_FOUND_AT = 2;
// Beim wievielten Mal dieselbe Rueckfrage das Gespraech beendet. Zur Adresse erst nach dem Angebot, abzuholen. Nach einem
// Gericht darf dieselbe Frage in einer grossen Bestellung oefter kommen. Beim Angebot spricht die Vorlage den Satz des
// Servers, ohne Ausweg; dort ist frueher Schluss.
const END_AT = { validate_address: 5, quote_order: 3 } as const;

const LEAVE_OUT = 'lassen wir das Gericht weg?';
const BY_NUMBER = `Haben Sie die Nummer von der Karte, oder ${LEAVE_OUT}`;
const DRINK_AGAIN = 'Sagen Sie es mir bitte noch einmal anders, oder lassen wir es weg?';
const NOT_UNDERSTOOD = {
  check_menu_item: {
    next_step: 'ask_which_item',
    say: 'Das habe ich leider nicht richtig verstanden. Welches Gericht möchten Sie?',
  },
  validate_address: {
    next_step: 'ask_street',
    say: 'Das habe ich leider nicht richtig verstanden. Nennen Sie mir bitte noch einmal Ihre Adresse mit Postleitzahl.',
  },
} as const;

export type LoopCheck =
  | { readonly answer: OrderCheckAnswer; readonly repeated: boolean }
  | { readonly failedAs: 'invalid_repeatedly' | 'asked_too_often' };

// `repeated`: Die Antwort weicht ab, weil sich das Gespraech wiederholt. `dishes`: Kennzeichen der Gerichte und Angebote,
// die der Aufruf trug; aendert der Gast sie, geht es voran, auch wenn der Satz derselbe bleibt. `aboutDrink`: Der Gast
// fragte nach einem Getraenk; nach dessen Nummer fragt der Ausweg nicht.
export function breakLoop(
  answer: OrderCheckAnswer,
  repeats: CallRepeats,
  { dishes, aboutDrink }: { readonly dishes: string; readonly aboutDrink: boolean },
): LoopCheck {
  if (answer.ok) {
    if (answer.tool === 'quote_order') {
      repeats.forget(invalidKey(answer.tool));
      const key = ABOUT_DISHES.has(answer.result.next_step)
        ? `${sentenceKey(answer)}|${dishes}`
        : sentenceKey(answer);
      return isQuestion(answer) && repeats.count(key) >= END_AT.quote_order
        ? { failedAs: 'asked_too_often' }
        : { answer, repeated: false };
    }
    if (!isAnswerable(answer.tool)) return { answer, repeated: false };
    repeats.forget(invalidKey(answer.tool));
    const say = wayOut(answer, aboutDrink);
    if (say === undefined) return { answer, repeated: false };
    // Der Satz gehoert zur Frage: „Vesuvio, welche Größe?“ zaehlt getrennt von der nach einem anderen Gericht.
    const times = repeats.count(sentenceKey(answer));
    if (answer.tool === 'validate_address' && times >= END_AT.validate_address) {
      return { failedAs: 'asked_too_often' };
    }
    const wayOutAt = answer.result.outcome === 'not_found' ? WAY_OUT_NOT_FOUND_AT : WAY_OUT_AT;
    return times < wayOutAt
      ? { answer, repeated: false }
      : { answer: { ...answer, say }, repeated: true };
  }
  if (answer.error !== 'invalid_arguments') return { answer, repeated: false };
  if (answer.tool !== 'quote_order' && !isAnswerable(answer.tool)) {
    return { answer, repeated: false };
  }
  const times = repeats.count(invalidKey(answer.tool));
  if (times >= HAND_OVER_AT) return { failedAs: 'invalid_repeatedly' };
  // Nach einem ungueltigen Angebot bittet die Vorlage selbst, die Bestellung noch einmal zu sagen.
  if (times === 1 || answer.tool === 'quote_order') return { answer, repeated: false };
  return { answer: { ...answer, ...NOT_UNDERSTOOD[answer.tool] }, repeated: true };
}

const invalidKey = (tool: string): string => `invalid|${tool}`;

type Answered = Extract<OrderCheckAnswer, { readonly ok: true }>;

const sentenceKey = (answer: Answered): string =>
  `${answer.tool}|${answer.result.outcome}|${answer.say}`;

// Der Gast ist am Zug: kein neues Angebot, keine Uebergabe, kein Kombi-Hinweis (den gibt es ohnehin nur einmal) und
// nicht „geschlossen“, womit die Vorlage das Gespraech beendet.
const NO_QUESTION: ReadonlySet<NextStep> = new Set([
  'proceed',
  'hand_to_human',
  'offer_combo',
  'inform_closed',
]);
// Fragen zu Gerichten und Angeboten; die uebrigen gelten Name, Rufnummer und Adresse. `offer_alternative` traegt auch eine
// Adresse ausserhalb des Liefergebiets: Mit denselben Gerichten ist dort bei der dritten Schluss.
const ABOUT_DISHES: ReadonlySet<NextStep> = new Set(['ask_choice', 'offer_alternative']);
const isQuestion = (answer: Answered): boolean => !NO_QUESTION.has(answer.result.next_step);

function isAnswerable(tool: string): tool is keyof typeof NOT_UNDERSTOOD {
  return Object.hasOwn(NOT_UNDERSTOOD, tool);
}

// Dieselbe Rueckfrage mit einem Ausweg, oder `undefined`, wenn die Antwort keine Rueckfrage ist.
function wayOut(answer: Answered, aboutDrink: boolean): string | undefined {
  switch (answer.result.next_step) {
    case 'ask_size':
    case 'ask_choice':
    case 'ask_extra':
      return fitting(`${answer.say} Oder ${LEAVE_OUT}`, `Was soll es sein, oder ${LEAVE_OUT}`);
    case 'ask_which_item':
      return aboutDrink
        ? `Ich bin mir leider nicht sicher, welches Getränk Sie meinen. ${DRINK_AGAIN}`
        : `Ich bin mir leider nicht sicher, welches Gericht Sie meinen. ${BY_NUMBER}`;
    case 'offer_alternative':
      return answer.result.outcome === 'not_found'
        ? `Das finde ich so leider nicht. ${aboutDrink ? DRINK_AGAIN : BY_NUMBER}`
        : undefined;
    case 'ask_street':
    case 'ask_postal_code':
    case 'ask_district':
      return fitting(
        `${answer.say} Oder möchten Sie lieber abholen?`,
        'Das finde ich so leider nicht. Möchten Sie lieber abholen?',
      );
    default:
      return undefined;
  }
}
