import type { OpenOrderListItem } from '@fluvo/schemas';
import type { AcknowledgeFailure } from './end-actions';

type AckLaneItem = Pick<OpenOrderListItem, 'id' | 'acknowledged'>;

// Ob eine Bestellung quittiert werden muss, entscheidet allein das Merkmal vom Server (ADR 0010): der
// Eingang legt Bestellungen von Hand schon quittiert an, der Kanal spielt hier keine Rolle. Die Regel
// steht nur hier, damit Leiste, Spalten und Blatt nicht auseinanderlaufen.
export function needsAcknowledgement(order: { readonly acknowledged: boolean }): boolean {
  return !order.acknowledged;
}

// Der Fehler beim Quittieren steht über der Liste nur, solange sie die Bestellung noch als unquittiert
// führt. Bei offenem Blatt steht er im Blatt; ein zweiter Alarm dahinter würde doppelt angesagt.
export function ackFailureOverList(
  failure: AcknowledgeFailure | null,
  sheetOpen: boolean,
  orders: readonly AckLaneItem[],
): AcknowledgeFailure | null {
  if (failure === null || sheetOpen) return null;
  return orders.some((o) => o.id === failure.orderId && needsAcknowledgement(o)) ? failure : null;
}

// Die Bestellungen nach `id` in der Spalte „Quittieren": Kandidaten für den Fokus, wenn ihre Zeile
// nach dem Quittieren verschwindet.
export function laterInAckLane(orders: readonly AckLaneItem[], id: string): readonly string[] {
  const ids = orders.filter(needsAcknowledgement).map((o) => o.id);
  return ids.slice(ids.indexOf(id) + 1);
}
