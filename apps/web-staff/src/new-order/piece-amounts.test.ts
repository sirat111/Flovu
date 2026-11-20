import { describe, expect, it } from 'vitest';
import type { ItemTotal, QuoteLine } from '@fluvo/schemas';
import { pieceAmountsOf } from './piece-amounts';
import {
  addItem,
  addPieceOption,
  changeQuantity,
  chooseComboSuggestion,
  createDraft,
  openPieces,
  quoteKeyOf,
  selectPiece,
  type DraftEdit,
  type OrderDraft,
  type PieceGroup,
} from './order-draft';

// Beträge der Stücke im Blatt, nur aus der Antwort des Servers: je Stück `piece_total_cents` der passenden
// Zeile, als Summe `item_totals` des Gerichts. Hier wird nichts gerechnet: Die krummen Beträge passen
// absichtlich nicht zueinander. Passt etwas nicht zum Zettel, gibt es gar keinen Betrag, auch keinen
// Teil-Betrag. Erfundene IDs.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000d2';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const CHEESE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function opened(draft: OrderDraft, lineId = 'p1'): PieceGroup {
  const result = openPieces(draft, lineId);
  if (!result.ok) throw new Error(`test setup: ${result.reason}`);
  return result.group;
}

function serverLine(piece: number): QuoteLine {
  return {
    item_name: 'Pizza Funghi (erfunden)',
    item_number: '23',
    variant_name: 'groß',
    quantity: 1,
    // Gehört nicht zum Stückpreis: Sie darf nirgends im Ergebnis auftauchen.
    unit_price_cents: 1,
    tax_rate: 'reduced',
    piece_total_cents: piece,
    line_total_cents: 2,
    tax_cents: 0,
    choices_snapshot: [],
    options_snapshot: [{ name: 'Extra (erfunden)', surcharge_cents: 3 }],
    removals_snapshot: [],
    credit_cents: 0,
    offer: null,
  };
}

const TOTAL_23: readonly ItemTotal[] = [
  { item_id: ITEM_41, total_cents: 111 },
  { item_id: ITEM_23, total_cents: 2397 },
];

function large23(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
}

describe('pieceAmountsOf', () => {
  it('nennt je Stück `piece_total_cents` der passenden Zeile und als Summe `item_totals`', () => {
    const draft = ok(changeQuantity(large23(), 'p1', 1));
    const group = opened(draft);

    const amounts = pieceAmountsOf(draft, group, [serverLine(1127)], TOTAL_23);

    expect(amounts?.totalCents).toBe(2397);
    expect(group.pieces.map((piece) => amounts?.unitCents.get(piece.lineId))).toEqual([1127, 1127]);
  });

  it('nimmt für verschiedene Stücke die jeweils eigene Zeile', () => {
    const start = ok(changeQuantity(large23(), 'p1', 1));
    const edit = addPieceOption(start, opened(start), CHEESE, [CHEESE]);
    if (!edit.ok) throw new Error('test setup: Extra');

    const amounts = pieceAmountsOf(
      edit.draft,
      edit.group,
      [serverLine(1270), serverLine(1127)],
      TOTAL_23,
    );

    expect(edit.group.pieces.map((piece) => amounts?.unitCents.get(piece.lineId))).toEqual([
      1270, 1127,
    ]);
  });

  it('führt je Stück die Zeile des Servers, damit das Blatt den Ausgleich daraus nennt', () => {
    const draft = large23();
    const group = opened(draft);
    const line = {
      ...serverLine(1127),
      removals_snapshot: [{ name: 'Champignons (erfunden)', credit_cents: 41 }],
      credit_cents: 37,
    };

    const amounts = pieceAmountsOf(draft, group, [line], TOTAL_23);

    expect(amounts?.lines.get('p1')).toBe(line);
  });

  it('nimmt die Summe des Gerichts auch bei getrennt stehenden Positionen unverändert', () => {
    const two = ok(addItem(large23(), ITEM_41, ONLY_41));
    const draft = ok(addItem(two, ITEM_23, SMALL_23));

    const amounts = pieceAmountsOf(
      draft,
      opened(draft),
      [serverLine(1127), serverLine(333), serverLine(881)],
      TOTAL_23,
    );

    expect(amounts?.totalCents).toBe(2397);
  });

  it('nennt ohne passende Zeilen gar keinen Betrag', () => {
    const draft = large23();

    expect(pieceAmountsOf(draft, opened(draft), null, TOTAL_23)).toBeNull();
  });

  it('nennt keinen Betrag, wenn die Summe des Gerichts fehlt', () => {
    const draft = large23();
    const other = [{ item_id: ITEM_41, total_cents: 111 }];

    expect(pieceAmountsOf(draft, opened(draft), [serverLine(1127)], other)).toBeNull();
    expect(pieceAmountsOf(draft, opened(draft), [serverLine(1127)], [])).toBeNull();
  });

  it('nennt keinen Teil-Betrag, wenn eine Zeile des Gerichts fehlt', () => {
    const draft = ok(addItem(large23(), ITEM_23, SMALL_23));

    expect(pieceAmountsOf(draft, opened(draft), [serverLine(1127)], TOTAL_23)).toBeNull();
  });

  it('nennt keinen Betrag, wenn der Zettel das gezeigte Stück nicht mehr führt', () => {
    const draft = ok(changeQuantity(large23(), 'p1', 1));
    const group = selectPiece(opened(draft), null);
    const edit = addPieceOption(draft, group, CHEESE, [CHEESE]);
    if (!edit.ok) throw new Error('test setup: Extra');

    expect(pieceAmountsOf(draft, edit.group, [serverLine(1127)], TOTAL_23)).toBeNull();
  });
});

// Gleiche Stücke eines Gerichts, eins frei und eins in einer Kombi: Beide Zeilen sehen gleich aus, kosten aber
// verschieden (Anteil am Kombipreis). Jedes Stück nimmt die Zeile seiner eigenen Gruppe.
describe('pieceAmountsOf mit einer Kombi', () => {
  const OFFER = '0f6f0f6f-0f6f-4f6f-8f6f-0000000000b1';

  function lineOf(piece: number, total: number): QuoteLine {
    return { ...serverLine(piece), options_snapshot: [], line_total_cents: total };
  }

  // 2 × 23 groß (p1) und 41 (p2); die Kombi nimmt ein Stück 23 und die 41: p1 bleibt mit Menge 1 frei, das gebundene
  // Stück 23 (p3) steht direkt dahinter.
  function freeAndBound(): OrderDraft {
    const start = ok(addItem(ok(changeQuantity(large23(), 'p1', 1)), ITEM_41, ONLY_41));
    const pick = chooseComboSuggestion(
      start,
      { offer_id: OFFER, item_indexes: [0, 1] },
      quoteKeyOf(start),
    );
    if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
    return pick.draft;
  }

  const LINES = [lineOf(1127, 1127), lineOf(653, 653), lineOf(212, 212)];

  it('nimmt für das gebundene Stück die Zeile der Kombi, nicht die gleiche freie davor', () => {
    const draft = freeAndBound();
    expect(draft.lines.map((line) => line.lineId)).toEqual(['p1', 'p3', 'p2']);

    const amounts = pieceAmountsOf(draft, opened(draft, 'p3'), LINES, TOTAL_23);

    expect(amounts?.unitCents.get('p3')).toBe(653);
    expect(amounts?.lines.get('p3')).toBe(LINES[1]);
  });

  it('nimmt für das freie Stück die freie Zeile', () => {
    const draft = freeAndBound();

    const amounts = pieceAmountsOf(draft, opened(draft, 'p1'), LINES, TOTAL_23);

    expect(amounts?.unitCents.get('p1')).toBe(1127);
  });

  it('nennt als Summe der Gruppe den Zeilenbetrag ihrer einen Zeile, nicht die Summe des ganzen Gerichts', () => {
    const draft = freeAndBound();

    expect(pieceAmountsOf(draft, opened(draft, 'p3'), LINES, TOTAL_23)?.totalCents).toBe(653);
    expect(pieceAmountsOf(draft, opened(draft, 'p1'), LINES, TOTAL_23)?.totalCents).toBe(1127);
  });

  // Zwei gleiche Teile in derselben Kombi: Der Server verteilt den krummen Cent, die Anteile weichen um 1 Cent ab.
  it('nimmt für gleiche Teile derselben Kombi je die eigene Zeile', () => {
    const start = ok(addItem(ok(changeQuantity(large23(), 'p1', 1)), ITEM_41, ONLY_41));
    const pick = chooseComboSuggestion(
      start,
      { offer_id: OFFER, item_indexes: [0, 0, 1] },
      quoteKeyOf(start),
    );
    if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
    const draft = pick.draft;
    const lines = [lineOf(653, 653), lineOf(652, 652), lineOf(212, 212)];
    const group = opened(draft, draft.lines[0]?.lineId ?? '');

    const amounts = pieceAmountsOf(draft, group, lines, TOTAL_23);

    expect(group.pieces.map((piece) => amounts?.unitCents.get(piece.lineId))).toEqual([653, 652]);
  });
});
