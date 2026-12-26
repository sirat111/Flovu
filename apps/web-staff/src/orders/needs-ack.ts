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

// Was aufs Quittieren wartet, der Reihe nach, für den Tipp-Schutz (`useTapPause`): Fällt eine weg, rücken die übrigen
// nach, in der Leiste „Jetzt“ und in der Spalte. Die Knöpfe dort tragen `data-tap-moves`. Über der Spalte stehen die
// Rückruf-Zettel (`callers`): Kommt oder geht einer, verschiebt sie sich als Ganzes.
export function ackLaneKey(
  orders: readonly AckLaneItem[],
  callers: readonly { readonly ticket_id: string }[] = [],
): string {
  const waiting = orders.filter(needsAcknowledgement).map((o) => o.id);
  return waiting.length === 0 ? '' : `${callers.map((c) => c.ticket_id).join()};${waiting.join()}`;
}
