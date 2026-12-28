import { OPENING_LOOKAHEAD_DAYS } from '@fluvo/schemas';
import { formatClock } from '../orders/format';
import type { OrderPreviewState } from './use-order-preview';

// Öffnungszeit auf „Neue Bestellung“ (ADR 0040, Nachtrag 2026-11-03): Texte und der Stand, der zwischen zwei
// Antworten stehen bleibt. Wann geöffnet wird, sagt nur der Server (`reopens_at`); hier wird der Zeitpunkt
// nur in der Zeitzone des Restaurants benannt. Die Uhr kommt herein.

export const CLOSED_TITLE = 'Geschlossen';

// Grund am Zettel neben dem Betrag: kurz, die Uhrzeit nennt schon der Hinweis der Seite.
export const CLOSED_ON_TICKET_TEXT = 'Geschlossen.';

// Zonenbox: Ist geschlossen, bestimmt der Server die Zone gar nicht erst. Das ist kein Fehler des Ortes.
export const CLOSED_ZONE_TEXT =
  'Geschlossen: Liefergebiet und Liefergebühr stehen fest, sobald geöffnet ist.';

const MS_PER_DAY = 86_400_000;

// Kalendertag im Restaurant als UTC-Mitternacht: Tage werden gezählt, nicht Stunden, und ein Tag mit
// Zeitumstellung bleibt ein Tag.
function calendarDayOf(at: Date, timezone: string): number {
  const text = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
  return Date.parse(`${text}T00:00:00.000Z`);
}

function dayOfOpening(reopensAt: string, timezone: string, nowMs: number): string {
  const opening = new Date(reopensAt);
  const days =
    (calendarDayOf(opening, timezone) - calendarDayOf(new Date(nowMs), timezone)) / MS_PER_DAY;
  if (days <= 0) return 'heute';
  if (days === 1) return 'morgen';
  const named = new Intl.DateTimeFormat('de-DE', {
    timeZone: timezone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
  }).format(opening);
  return `am ${named}`;
}

function opensText(reopensAt: string, timezone: string, nowMs: number): string {
  const day = dayOfOpening(reopensAt, timezone, nowMs);
  return `öffnet ${day} um ${formatClock(reopensAt, timezone)}`;
}

// Hinweis der Seite, unter dem fetten Titel.
export function closedDetailText(
  reopensAt: string | null,
  timezone: string,
  nowMs: number,
): string {
  if (reopensAt === null) {
    // Auch langer Urlaub landet hier: Der Server schaut nur begrenzt voraus. „Nichts hinterlegt“ wäre falsch.
    return `Das Restaurant hat gerade geschlossen. In den nächsten ${OPENING_LOOKAHEAD_DAYS} Tagen ist keine Öffnung eingetragen. Es geht nur eine Vorbestellung.`;
  }
  return `Das Restaurant ${opensText(reopensAt, timezone, nowMs)}. Bis dahin geht nur eine Vorbestellung.`;
}

// Grund am Knopf „Bestellung anlegen“, zugleich die Ansage. Nie ein Betrag.
export function closedBlockText(reopensAt: string | null, timezone: string, nowMs: number): string {
  if (reopensAt === null) {
    return `Geschlossen: in den nächsten ${OPENING_LOOKAHEAD_DAYS} Tagen keine Öffnung eingetragen.`;
  }
  return `Geschlossen: das Restaurant ${opensText(reopensAt, timezone, nowMs)}.`;
}

// Geschlossen laut letzter Antwort; `null`: offen oder nicht bekannt.
export interface OpeningKnown {
  readonly reopensAt: string | null;
}

// Stand nach dem nächsten Zeichnen, gemessen an jetzt: Die Rechnung selbst gilt bei einer Vorbestellung für die
// Wunschzeit. Während neu gerechnet wird oder kurz gebremst ist, bleibt er stehen: Bei
// jedem Antippen verschwände der Hinweis sonst kurz, und die Seite spränge. Ohne Antwort ist nichts bekannt
// (offline, ADR 0013; leerer Zettel: Es geht keine Vorschau hinaus). Gleiche Antwort, dasselbe Objekt.
export function nextOpeningKnown(
  last: OpeningKnown | null,
  state: OrderPreviewState,
): OpeningKnown | null {
  switch (state.kind) {
    case 'pending':
    case 'rate_limited':
    case 'held':
      return last;
    case 'ready': {
      const { now } = state.preview.time;
      if (now.open) return null;
      return last?.reopensAt === now.reopens_at ? last : { reopensAt: now.reopens_at };
    }
    case 'empty':
    case 'failed':
    case 'invalid':
    case 'expired':
    case 'offline':
      return null;
  }
}

const RECHECK_SLACK_MS = 1_000;
// Die Uhr des Geräts kann vor dem Server gehen: Dann nennt er noch geschlossen, und die Seite fragt nicht
// im Sekundentakt.
const RECHECK_MIN_MS = 5_000;
// Auch ohne genannte Öffnung: Zeiten können gepflegt werden, und aus „morgen“ wird „heute“.
const RECHECK_MAX_MS = 15 * 60_000;

// Wann die Seite den Server wieder fragt, solange geschlossen ist.
export function recheckDelayMs(reopensAt: string | null, nowMs: number): number {
  if (reopensAt === null) return RECHECK_MAX_MS;
  const untilOpening = Date.parse(reopensAt) - nowMs + RECHECK_SLACK_MS;
  return Math.min(RECHECK_MAX_MS, Math.max(RECHECK_MIN_MS, untilOpening));
}
