import { OPENING_LOOKAHEAD_DAYS, type AiIntakeState } from '@fluvo/schemas';
import { reopensWhen } from '../owner/opening-now';

// Wie der Zustand der KI-Annahme heißt (FA-13, Q15), immer als Wort: kurz für den Status im Kopf der Annahme, als
// Titel und Satz für die große Anzeige. Ob die KI abnimmt, entscheidet der Server; hier wird es nur benannt, die
// Wiederöffnung in der Zeitzone des Restaurants. Die Uhr kommt herein.

export interface AiIntakeText {
  readonly short: string;
  readonly title: string;
  readonly detail: string;
}

const TO_STAFF = 'Bis dahin gehen Anrufe ans Personal.';

export function aiIntakeText(state: AiIntakeState, timezone: string, nowMs: number): AiIntakeText {
  if (state.decision === 'switched_off') {
    return {
      short: 'KI aus',
      title: 'KI aus',
      detail: 'Die KI nimmt keine Bestellungen an. Anrufe gehen ans Personal.',
    };
  }
  if (state.opening.outcome === 'open') {
    return {
      short: 'KI an',
      title: 'KI an',
      detail: `Nimmt Anrufe an · geöffnet bis ${state.opening.open_until}`,
    };
  }
  const reopensAt = state.opening.reopens_at;
  return {
    short: 'KI an · geschlossen',
    title: 'KI an, aber geschlossen',
    detail:
      reopensAt === null
        ? `In den nächsten ${OPENING_LOOKAHEAD_DAYS} Tagen ist keine Öffnung eingetragen. ${TO_STAFF}`
        : `Öffnet wieder ${reopensWhen(reopensAt, timezone, nowMs)}. ${TO_STAFF}`,
  };
}
