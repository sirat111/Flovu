import type { OpeningCheck } from '@fluvo/schemas';
import { clock, weekdayAndTime } from './format.js';

// `open_until` ist schon Uhrzeit des Restaurants, `reopens_at` UTC und wird in dessen Zeitzone gesprochen.
export function speakOpeningCheck(result: OpeningCheck): string {
  switch (result.outcome) {
    case 'open':
      return `Wir haben geöffnet bis ${clock(result.open_until)} Uhr.`;
    case 'closed':
      return result.reopens_at === null
        ? 'Wir haben gerade geschlossen, und es ist noch keine nächste Öffnung eingetragen.'
        : `Wir haben gerade geschlossen und öffnen wieder am ${weekdayAndTime(result.reopens_at, result.timezone)}.`;
  }
}
