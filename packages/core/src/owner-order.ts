import type { Tx } from '@fluvo/db';
import type { OwnerOrderView } from '@fluvo/schemas';
import {
  readOrderHistoryWithActors,
  type DegradedHistoryEntry,
  type SkippedHistoryEntry,
} from './order-history.js';
import { readOrderDetail } from './order-reads.js';

// Lese-Ansicht einer Bestellung im Protokoll des Inhabers: dasselbe Detail wie in der Annahme (Positionen, Summen vom
// Server, Kunde) und derselbe Verlauf, je Schritt mit der handelnden Person (ADR 0052). Nur lesen; kein eigener
// Leseweg, nur die beiden vorhandenen. Fremd, unbekannt und ungueltig sind dasselbe `not_found` (kein Orakel).

export type OwnerOrderResult =
  | {
      readonly ok: true;
      readonly view: OwnerOrderView;
      // Wie beim Verlauf der Annahme: zum personenfreien Protokollieren durch den Aufrufer.
      readonly skipped: readonly SkippedHistoryEntry[];
      readonly degraded: readonly DegradedHistoryEntry[];
    }
  | { readonly ok: false; readonly reason: 'not_found' };

export async function readOwnerOrder(tx: Tx, orderId: string): Promise<OwnerOrderResult> {
  const detail = await readOrderDetail(tx, orderId);
  if (!detail.ok) return detail;
  const history = await readOrderHistoryWithActors(tx, orderId);
  if (!history.ok) return history;
  return {
    ok: true,
    view: {
      order: detail.detail,
      history: { entries: [...history.history], omitted: history.skipped.length },
    },
    skipped: history.skipped,
    degraded: history.degraded,
  };
}
