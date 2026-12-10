import type { OrderType } from '@fluvo/schemas';

// Die Zeit, die ein Restaurant zusagt, in Minuten: bei Abholen und Mitnehmen sein Abhol-Zeitwert, bei einer Lieferung
// der Wert der bestimmten Zone (`zoneMinutes`, `null` ohne Zone oder ohne gepflegten Wert). Eine Zone mit 0 Minuten
// sagt nichts zu. Eine Regel fuer die Vorauswahl der Annahme und die Zusage eines Angebots (ADR 0070).
export function promisedMinutesOf(
  orderType: OrderType,
  pickupMinutes: number,
  zoneMinutes: number | null,
): number | null {
  if (orderType !== 'delivery') return pickupMinutes;
  return zoneMinutes !== null && zoneMinutes > 0 ? zoneMinutes : null;
}
