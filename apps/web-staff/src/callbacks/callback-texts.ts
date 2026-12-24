import type { OutageCause } from '../connectivity/outage-cause';
import type { CallbackDraft, CallbackReason, CallbackTicketView } from '@fluvo/schemas';
import { shortDay, todayIn } from '../new-order/time-text';
import { formatClock } from '../orders/format';

// Wortlaut der Rückruf-Zettel (Prototyp annahme-uebersicht, rueckruf.js). Ansagen nennen nie Nummer, Name oder Adresse:
// Sie hört jeder im Raum.

export const REASON_TEXT: Readonly<Record<CallbackReason, string>> = {
  asked_for_human: 'Möchte mit einem Menschen sprechen',
  discount: 'Fragt nach einem Rabatt',
  change_or_cancel: 'Möchte ändern oder stornieren',
  complaint: 'Beschwerde',
  order_status: 'Fragt nach der eigenen Bestellung',
  allergy: 'Frage zu Allergenen',
  area_exception: 'Adresse außerhalb des Liefergebiets',
  minimum_exception: 'Unter dem Mindestbestellwert',
  not_understood: 'Von der KI nicht verstanden',
  language: 'Andere Sprache',
  large_order: 'Große Bestellung',
  technical: 'Technische Störung im Gespräch',
  preorder_too_far: 'Vorbestellung zu weit im Voraus',
  other: 'Anderes Anliegen',
};

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

// Wie lange der Anrufer schon wartet, an der Uhr des Servers.
export function ageText(createdAt: string, nowMs: number): string {
  const minutes = Math.floor((nowMs - Date.parse(createdAt)) / MS_PER_MINUTE);
  if (minutes < 1) return 'seit eben';
  if (minutes < MINUTES_PER_HOUR) return `seit ${minutes} Min`;
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return `seit ${hours} Std`;
  const days = Math.floor(hours / HOURS_PER_DAY);
  return days === 1 ? 'seit 1 Tag' : `seit ${days} Tagen`;
}

function dayAndClock(iso: string, timezone: string): string {
  return `${shortDay(todayIn(Date.parse(iso), timezone))}, ${formatClock(iso, timezone)}`;
}

// Am selben Kalendertag reicht die Uhrzeit; ein Zettel von gestern Abend nennt auch den Tag.
export function ticketTitle(createdAt: string, nowMs: number, timezone: string): string {
  const today = todayIn(Date.parse(createdAt), timezone) === todayIn(nowMs, timezone);
  return `Rückruf von ${today ? formatClock(createdAt, timezone) : dayAndClock(createdAt, timezone)}`;
}

function dayBefore(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00.000Z`) - HOURS_PER_DAY * 60 * MS_PER_MINUTE)
    .toISOString()
    .slice(0, 10);
}

export function resolvedText(resolvedAt: string, nowMs: number, timezone: string): string {
  const day = todayIn(Date.parse(resolvedAt), timezone);
  const today = todayIn(nowMs, timezone);
  if (day === today) return `erledigt heute ${formatClock(resolvedAt, timezone)}`;
  if (day === dayBefore(today)) return `erledigt gestern ${formatClock(resolvedAt, timezone)}`;
  return `erledigt ${dayAndClock(resolvedAt, timezone)}`;
}

const BLOCK = 4;

function inBlocks(digits: string): string {
  const blocks = digits.match(/\d{1,4}/g) ?? [];
  const last = blocks[blocks.length - 1];
  // Eine einzelne Ziffer am Ende überliest man beim Abtippen; sie hängt am vorigen Block.
  if (last === undefined || last.length > 1 || digits.length <= BLOCK) return blocks.join(' ');
  return `${blocks.slice(0, -1).join(' ')}${last}`;
}

// Die Nummer zum Abtippen am Telefon des Restaurants: deutsche mit führender Null statt „+49“; kam sie ohne jede
// Trennung an, in Blöcken. Wo die Vorwahl endet, weiß die App nicht und rät es nicht. Trennzeichen bleiben sonst, wie
// sie genannt wurden.
export function phoneText(phone: string | null): string {
  if (phone === null) return 'Keine Nummer';
  const national = phone.replace(/^(?:\+|00)49\s*(?=[1-9])/, '0');
  const plain = /^(\+?)(\d+)$/.exec(national);
  return plain === null ? national : `${plain[1] ?? ''}${inBlocks(plain[2] ?? '')}`;
}

// Was von der Adresse da ist, in einer Zeile; `null` ohne jede Angabe.
export function draftAddressText(address: CallbackDraft['delivery_address']): string | null {
  if (address === undefined) return null;
  const line = [
    [address.street, address.house_number],
    [address.postal_code, address.city_district],
    [address.floor],
  ]
    .map((part) => part.filter((value) => value !== undefined && value !== null).join(' '))
    .filter((part) => part !== '')
    .join(', ');
  return line === '' ? null : line;
}

export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^+0-9]/g, '')}`;
}

export function openCountText(count: number): string {
  return `${count} ${count === 1 ? 'offener Rückruf' : 'offene Rückrufe'}`;
}

export function offlineText(
  ticket: Pick<CallbackTicketView, 'draft' | 'callback_phone'>,
  canResolve = true,
  cause: OutageCause = 'offline',
): string {
  const both = canResolve ? 'Übernehmen und Erledigen gehen' : 'Übernehmen geht';
  const what = ticket.draft === null ? 'Erledigen geht' : both;
  const call = ticket.callback_phone === null ? '' : ' Zurückrufen geht.';
  return cause === 'degraded'
    ? `Server gestört: ${what} erst wieder, wenn der Server antwortet.${call}`
    : `Keine Verbindung: ${what} erst wieder mit Internet.${call}`;
}
