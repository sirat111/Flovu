import type { Cents, ItemTotal, QuoteLine } from '@fluvo/schemas';
import { comboOfLine, sameLine, type OrderDraft, type PieceGroup } from './order-draft';

// Beträge der Stücke im Positionsblatt, fertig aus der Antwort des Servers, hier wird nichts gerechnet (Regel
// 5): je Stück `piece_total_cents` der passenden Zeile, dazu die Zeile selbst für den Ausgleich des Stücks. Passen
// die Zeilen nicht zum Zettel oder fehlt etwas, gibt es gar keinen Betrag, also auch keinen Teil-Betrag;
// `serverLines` kommt aus `matchingServerLines`. Ein Stück sucht seine Zeile nur unter den Zeilen seiner Gruppe
// (frei oder in derselben Kombi): Ein freies und ein gebundenes Stück können gleich aussehen, kosten aber
// verschieden (Anteil am Kombipreis).

export interface PieceAmounts {
  // Je Kennung eines Stücks.
  readonly unitCents: ReadonlyMap<string, Cents>;
  readonly lines: ReadonlyMap<string, QuoteLine>;
  // Summe der Gruppe: `item_totals` des Gerichts, wenn die Gruppe alle seine Zeilen umfasst, sonst der Zeilenbetrag
  // ihrer einzigen Zeile. `null`: Der Server nennt für diese Gruppe keine Summe (mehrere Zeilen neben anderen
  // desselben Gerichts).
  readonly totalCents: Cents | null;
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
  const inGroup = (lineId: string, itemId: string): boolean =>
    itemId === group.itemId && comboOfLine(draft, lineId)?.comboId === group.comboId;
  const unitCents = new Map<string, Cents>();
  const lines = new Map<string, QuoteLine>();
  // Ein gebundenes Teil ist genau eine Zeile mit seiner Kennung; gleiche Teile derselben Kombi tragen verschiedene
  // Anteile (der krumme Cent).
  const bound = group.comboId !== undefined;
  for (const piece of group.pieces) {
    const index = draft.lines.findIndex(
      (line) =>
        inGroup(line.lineId, line.itemId) &&
        sameLine(line, piece) &&
        (!bound || line.lineId === piece.lineId),
    );
    const serverLine = serverLines[index];
    if (serverLine === undefined) return null;
    unitCents.set(piece.lineId, serverLine.piece_total_cents);
    lines.set(piece.lineId, serverLine);
  }
  return { unitCents, lines, totalCents: groupTotalOf(draft, group, serverLines, itemTotal) };
}

function groupTotalOf(
  draft: OrderDraft,
  group: PieceGroup,
  serverLines: readonly QuoteLine[],
  itemTotal: ItemTotal,
): Cents | null {
  const indexes = draft.lines.flatMap((line, index) =>
    line.itemId === group.itemId ? [index] : [],
  );
  const own = indexes.filter((index) => {
    const line = draft.lines[index];
    return line !== undefined && comboOfLine(draft, line.lineId)?.comboId === group.comboId;
  });
  if (own.length === indexes.length) return itemTotal.total_cents;
  const [only] = own;
  return own.length === 1 && only !== undefined
    ? (serverLines[only]?.line_total_cents ?? null)
    : null;
}
