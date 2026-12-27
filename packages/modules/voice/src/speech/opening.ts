import type { OpeningCheck } from '@fluvo/schemas';
import { clock, dayAndTime } from './format.js';

type Closed = Extract<OpeningCheck, { readonly outcome: 'closed' }>;

// `open_until` ist schon Uhrzeit des Restaurants, `reopens_at` UTC und wird in dessen Zeitzone gesprochen.
export function speakOpeningCheck(result: OpeningCheck, now: Date): string {
  switch (result.outcome) {
    case 'open':
      return `Wir haben geöffnet bis ${clock(result.open_until)} Uhr.`;
    case 'closed':
      return speakClosed(result, now);
  }
}

// Der eine Satz fuer „geschlossen“, gleich welche Funktion es feststellt. `now` ist die Uhr des Aufrufs.
export function speakClosed(
  { reopens_at, timezone }: Pick<Closed, 'reopens_at' | 'timezone'>,
  now: Date,
): string {
  return reopens_at === null
    ? 'Wir haben gerade geschlossen, und es ist noch keine nächste Öffnung eingetragen.'
    : `Wir haben gerade geschlossen und öffnen wieder ${dayAndTime(reopens_at, timezone, now)}.`;
}
