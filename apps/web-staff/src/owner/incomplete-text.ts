import type { OwnerIncompleteOrder } from '@fluvo/schemas';
import { formatBusinessDay } from '../orders/format';

// Wortlaut der Hinweise auf unvollständig gespeicherte Bestellungen im Inhaberbereich (ADR 0041, Ergänzung
// 2026-11-10). Nur Nummern und Tage, keine Personendaten.

export const INCOMPLETE_TRUNCATED = 'Liste gekürzt – es können weitere betroffen sein.';
export const INCOMPLETE_UNCHECKED =
  'Unvollständige Bestellungen lassen sich nicht vollständig prüfen.';
export const INCOMPLETE_UNCHECKED_OVERVIEW = 'Offene Bestellungen stehen im Tagesabschluss.';
export const INCOMPLETE_UNCHECKED_CLOSING = 'Offene Bestellungen stehen unten unter „Noch offen“.';

export function incompleteTitle(numbers: readonly string[]): string {
  return numbers.length === 1
    ? `Bestellung ${numbers[0] ?? ''} ist unvollständig gespeichert`
    : `Bestellungen ${numbers.join(', ')} sind unvollständig gespeichert`;
}

// Übersicht: wo sich die offenen Bestellungen eines Geschäftstags beenden lassen. `today` ist der laufende
// Geschäftstag des Servers; ISO-Daten vergleichen sich als Text richtig.
export function overviewDetail(day: string, today: string, one: boolean): string {
  const lets = one ? 'lässt sich' : 'lassen sich';
  const is = one ? 'Sie ist' : 'Sie sind';
  if (day === today) return `Sie ${lets} im Tagesabschluss beenden.`;
  const label = formatBusinessDay(day);
  return day < today
    ? `${is} vom ${label} und ${lets} im Tagesabschluss dieses Tages beenden.`
    : `${is} für ${label} vorbestellt und ${lets} im Tagesabschluss beenden, sobald dieser Tag läuft.`;
}

// Tagesabschluss: eine Bestellung, die nicht gekennzeichnet in „Noch offen“ steht. Offen und nicht in der Liste heißt
// entweder gekürzte Liste oder ein Stand, der sich seit dem Laden geändert hat.
export function closingDetail(order: OwnerIncompleteOrder, openOrdersTruncated: boolean): string {
  if (!order.open) return 'Sie ist schon beendet und zählt in den Zahlen des Tages mit.';
  return openOrdersTruncated
    ? 'Sie ist noch offen, steht aber nicht in der gekürzten Liste. Erst die anderen beenden, dann erscheint sie.'
    : 'Sie ist noch offen. Den Tagesabschluss neu öffnen.';
}

// Übersicht: schon beendete eines Geschäftstags, ruhig und nur als Anzahl. Die Annahme sagt „Inhaber verständigen“;
// so läuft das nicht ins Leere.
export function endedTitle(count: number, day: string, today: string): string {
  const what = count === 1 ? '1 beendete Bestellung' : `${count} beendete Bestellungen`;
  const when = day === today ? 'heute' : `vom ${formatBusinessDay(day)}`;
  return `${what} ${when} unvollständig gespeichert`;
}
