import type { OrderCheckAnswer } from '@fluvo/schemas';
import type { CallRepeats } from './call-repeats.js';
import { fitting } from './speech/format.js';

// Ein Gespraech soll sich nicht im Kreis drehen: Nach einem still berichtigten Aufruf spricht die KI wieder mit dem Gast,
// und dieselbe Rueckfrage bietet irgendwann einen Ausweg. Nur fuer die Pruefungen, die der Gast beantworten kann; die
// uebrigen Funktionen begrenzt der Ablauf der Vorlage.

// Der wievielte ungueltige Aufruf in Folge an einen Menschen uebergibt.
const HAND_OVER_AT = 5;
// Ab dem wievielten Mal dieselbe Rueckfrage einen Ausweg nennt.
const WAY_OUT_AT = 3;

const LEAVE_OUT = 'lassen wir das Gericht weg?';
const BY_NUMBER = `Haben Sie die Nummer von der Karte, oder ${LEAVE_OUT}`;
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
  | { readonly failedAs: 'invalid_repeatedly' };

// `repeated`: Die Antwort weicht ab, weil sich das Gespraech wiederholt.
export function breakLoop(answer: OrderCheckAnswer, repeats: CallRepeats): LoopCheck {
  if (answer.ok) {
    if (!isAnswerable(answer.tool)) return { answer, repeated: false };
    repeats.forget(invalidKey(answer.tool));
    const say = wayOut(answer);
    if (say === undefined) return { answer, repeated: false };
    // Der Satz gehoert zur Frage: „Vesuvio, welche Größe?“ zaehlt getrennt von der nach einem anderen Gericht.
    const times = repeats.count(`${answer.result.outcome}|${answer.say}`);
    return times < WAY_OUT_AT
      ? { answer, repeated: false }
      : { answer: { ...answer, say }, repeated: true };
  }
  if (answer.error !== 'invalid_arguments' || !isAnswerable(answer.tool)) {
    return { answer, repeated: false };
  }
  const times = repeats.count(invalidKey(answer.tool));
  if (times >= HAND_OVER_AT) return { failedAs: 'invalid_repeatedly' };
  if (times === 1) return { answer, repeated: false };
  return { answer: { ...answer, ...NOT_UNDERSTOOD[answer.tool] }, repeated: true };
}

const invalidKey = (tool: string): string => `invalid|${tool}`;

function isAnswerable(tool: string): tool is keyof typeof NOT_UNDERSTOOD {
  return Object.hasOwn(NOT_UNDERSTOOD, tool);
}

// Dieselbe Rueckfrage mit einem Ausweg, oder `undefined`, wenn die Antwort keine Rueckfrage ist.
function wayOut(answer: Extract<OrderCheckAnswer, { readonly ok: true }>): string | undefined {
  switch (answer.result.next_step) {
    case 'ask_size':
    case 'ask_choice':
    case 'ask_extra':
      return fitting(`${answer.say} Oder ${LEAVE_OUT}`, `Was soll es sein, oder ${LEAVE_OUT}`);
    case 'ask_which_item':
      return `Ich bin mir leider nicht sicher, welches Gericht Sie meinen. ${BY_NUMBER}`;
    case 'offer_alternative':
      return answer.result.outcome === 'not_found'
        ? `Das finde ich so leider nicht. ${BY_NUMBER}`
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
