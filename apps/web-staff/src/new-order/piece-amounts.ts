import type { Cents, ItemTotal, QuoteLine } from '@fluvo/schemas';
import { sameLine, type OrderDraft, type PieceGroup } from './order-draft';

// Beträge der Stücke im Positionsblatt, fertig aus der Antwort des Servers, hier wird nichts gerechnet (Regel
// 5): je Stück `piece_total_cents` der passenden Zeile, als Summe `item_totals` des Gerichts, dazu die Zeile
// selbst für den Ausgleich des Stücks. Passen die Zeilen
// nicht zum Zettel oder fehlt etwas, gibt es gar keinen Betrag, also auch keinen Teil-Betrag; `serverLines`
// kommt aus `matchingServerLines`.

export interface PieceAmounts {
  // Je Kennung eines Stücks.
  readonly unitCents: ReadonlyMap<string, Cents>;
  readonly lines: ReadonlyMap<string, QuoteLine>;
  readonly totalCents: Cents;
}

export function pieceAmountsOf(
  draft: OrderDraft,
  group: PieceGroup,
  serverLines: readonly QuoteLine[] | null,
  itemTotals: readonly ItemTotal[],
): PieceAmounts | null {
  if (serverLines === null) return null;
  const itemTotal = itemTotals.find((total) => total.item_id === group.itemId);
  if (itemTotal === undefined) return null;
  const unitCents = new Map<string, Cents>();
  const lines = new Map<string, QuoteLine>();
  for (const piece of group.pieces) {
    const serverLine = serverLines[draft.lines.findIndex((line) => sameLine(line, piece))];
    if (serverLine === undefined) return null;
    unitCents.set(piece.lineId, serverLine.piece_total_cents);
    lines.set(piece.lineId, serverLine);
  }
  return { unitCents, lines, totalCents: itemTotal.total_cents };
}
