import { OPENING_LOOKAHEAD_DAYS, type OpeningNow } from '@fluvo/schemas';
import { formatClock } from '../orders/format';

// Stand des Betriebs auf der Inhaber-Übersicht, nur aus den Öffnungszeiten. Wann geöffnet wird, sagt der Server; hier
// wird der Zeitpunkt nur in der Zeitzone des Restaurants benannt. Die Uhr kommt herein.

export interface OpeningNowText {
  // Die eine große Sache.
  readonly title: string;
  readonly detail: string;
}

const MS_PER_DAY = 86_400_000;

// Kalendertag im Restaurant als UTC-Mitternacht: Tage werden gezählt, nicht Stunden.
function calendarDayOf(at: Date, timezone: string): number {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
  return Date.parse(`${text}T00:00:00.000Z`);
}

function daysUntil(reopensAt: string, timezone: string, nowMs: number): number {
  return (
    (calendarDayOf(new Date(reopensAt), timezone) - calendarDayOf(new Date(nowMs), timezone)) /
    MS_PER_DAY
  );
}

function dayWord(reopensAt: string, timezone: string, days: number): string {
  if (days <= 0) return 'heute';
  if (days === 1) return 'morgen';
  const named = new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(new Date(reopensAt));
  return `am ${named}`;
}

// Wann wieder geöffnet wird, in der Zeit des Restaurants: „heute um 17:00“, „morgen um 11:30“, „am Sa., 19.12. um …“.
export function reopensWhen(reopensAt: string, timezone: string, nowMs: number): string {
  const days = daysUntil(reopensAt, timezone, nowMs);
  return `${dayWord(reopensAt, timezone, days)} um ${formatClock(reopensAt, timezone)}`;
}

export function openingNowText(
  opening: OpeningNow,
  timezone: string,
  nowMs: number,
): OpeningNowText {
  if (opening.open) {
    return { title: 'Alles im Fluss.', detail: `Geöffnet bis ${opening.open_until}` };
  }
  if (opening.reopens_at === null) {
    return {
      title: 'Heute ist Feierabend.',
      detail: `Geschlossen · in den nächsten ${OPENING_LOOKAHEAD_DAYS} Tagen keine Öffnung eingetragen`,
    };
  }
  const days = daysUntil(opening.reopens_at, timezone, nowMs);
  return {
    // Vor der Öffnung am selben Tag ist nur Pause, kein Feierabend.
    title: days <= 0 ? 'Gerade geschlossen.' : 'Heute ist Feierabend.',
    detail: `Geschlossen · öffnet ${reopensWhen(opening.reopens_at, timezone, nowMs)}`,
  };
}
