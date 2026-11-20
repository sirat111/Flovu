import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  MAX_ORDER_POSITIONS,
  MAX_POSITION_QUANTITY,
  OrderQuoteDraftSchema,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import {
  addItem,
  addPiece,
  addPieceOption,
  applySendOutcome,
  changePieceVariant,
  changeQuantity,
  chooseComboSuggestion,
  closePieces,
  comboOfLine,
  createDraft,
  openPieces,
  quoteDraftOf,
  quoteKeyOf,
  releaseCombo,
  removeAllPieces,
  removeLine,
  removePiece,
  setPieceNote,
  submitDraft,
  type ComboPick,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
} from './order-draft';

// Kombi-Wahl im Entwurf (ADR 0065 Punkt 6, Nachtrag 2026-11-19; Prototyp annahme-bestellung, Zustände kombi bis
// kombimehr): Die Wahl hängt an Zeilen, die Stellen der Positionen entstehen erst für Vorschau und Anlegen. „Wählen“
// teilt Positionen mit Menge über 1 auf. Gebundene Zeilen haben Menge 1 und werden nie mit gleichen Stücken
// zusammengelegt. Erfundene IDs.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000d1';
const MARGHERITA = '0b2b0b2b-0b2b-4b2b-8b2b-000000000021';
const SALAMI = '0b2b0b2b-0b2b-4b2b-8b2b-000000000022';
const SALAD = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const COLA = '0b2b0b2b-0b2b-4b2b-8b2b-000000000061';
const MARGHERITA_M = '0c3c0c3c-0c3c-4c3c-8c3c-000000002101';
const MARGHERITA_L = '0c3c0c3c-0c3c-4c3c-8c3c-000000002102';
const SALAMI_M = '0c3c0c3c-0c3c-4c3c-8c3c-000000002201';
const SALAD_ONLY = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const COLA_ONLY = '0c3c0c3c-0c3c-4c3c-8c3c-000000006101';
const CHEESE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const OFFER_DUO = '0f6f0f6f-0f6f-4f6f-8f6f-0000000000a1';
const OFFER_DRINK = '0f6f0f6f-0f6f-4f6f-8f6f-0000000000a2';
const NOTE = 'gut durch (erfunden)';

// Für jede Änderung mit Ergebnis `{ ok, draft }` oder `{ ok: false, reason }`.
function ok(
  edit:
    | { readonly ok: true; readonly draft: OrderDraft }
    | { readonly ok: false; readonly reason: string },
): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function picked(pick: ComboPick): OrderDraft {
  if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
  return pick.draft;
}

function add(draft: OrderDraft, itemId: string, variantId: string, quantity = 1): OrderDraft {
  let next = ok(addItem(draft, itemId, variantId));
  const line = next.lines[next.lines.length - 1];
  if (line === undefined) throw new Error('test setup: keine Zeile');
  for (let n = 1; n < quantity; n += 1) next = ok(changeQuantity(next, line.lineId, 1));
  return next;
}

// Margherita (p1), Salami (p2), Salat (p3), Cola (p4), je einmal.
function fourSingles(): OrderDraft {
  let draft = createDraft(DRAFT_A, 'pickup');
  draft = add(draft, MARGHERITA, MARGHERITA_M);
  draft = add(draft, SALAMI, SALAMI_M);
  draft = add(draft, SALAD, SALAD_ONLY);
  return add(draft, COLA, COLA_ONLY);
}

// 4 Margherita (p1) und `salads` Salat (p2).
function fourMargherita(salads = 1): OrderDraft {
  const draft = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M, 4);
  return add(draft, SALAD, SALAD_ONLY, salads);
}

// Wählt den Vorschlag gegen den Stand, zu dem die Vorschau gefragt wurde (hier: der stehende Zettel).
function choose(draft: OrderDraft, offerId: string, indexes: readonly number[]): ComboPick {
  return chooseComboSuggestion(
    draft,
    { offer_id: offerId, item_indexes: indexes },
    quoteKeyOf(draft),
  );
}

function quoteOf(draft: OrderDraft): OrderQuoteDraft {
  const quote = quoteDraftOf(draft);
  if (quote === null) throw new Error('test setup: keine Vorschau');
  return quote;
}

function rows(draft: OrderDraft): readonly (readonly [string, number])[] {
  return draft.lines.map((line) => [line.lineId, line.quantity] as const);
}

function comboId(draft: OrderDraft, index = 0): string {
  const combo = draft.combos[index];
  if (combo === undefined) throw new Error(`test setup: keine Kombi ${index}`);
  return combo.comboId;
}

function opened(draft: OrderDraft, lineId: string): PieceGroup {
  const result = openPieces(draft, lineId);
  if (!result.ok) throw new Error(`test setup: ${result.reason}`);
  return result.group;
}

function step(edit: PieceEdit): { draft: OrderDraft; group: PieceGroup } {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return { draft: edit.draft, group: edit.group };
}

describe('order-draft: Kombi wählen', () => {
  it('bindet die Zeilen eines Vorschlags ohne Aufteilen und nennt sie in der Vorschau mit ihren Stellen', () => {
    const draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1, 2, 3]));

    expect(rows(draft)).toEqual([
      ['p1', 1],
      ['p2', 1],
      ['p3', 1],
      ['p4', 1],
    ]);
    expect(draft.combos).toEqual([
      { comboId: comboId(draft), offerId: OFFER_DUO, lineIds: ['p1', 'p2', 'p3', 'p4'] },
    ]);
    expect(quoteOf(draft).combos).toEqual([{ offer_id: OFFER_DUO, item_indexes: [0, 1, 2, 3] }]);
    expect(OrderQuoteDraftSchema.safeParse(quoteOf(draft)).success).toBe(true);
  });

  it('teilt 4 Margherita auf: 2 bleiben eine Position, 2 werden gebundene Zeilen mit Menge 1 direkt dahinter', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));

    expect(rows(draft)).toEqual([
      ['p1', 2],
      ['p3', 1],
      ['p4', 1],
      ['p2', 1],
    ]);
    expect(draft.lines.map((line) => line.itemId)).toEqual([
      MARGHERITA,
      MARGHERITA,
      MARGHERITA,
      SALAD,
    ]);
    expect(draft.combos[0]?.lineIds).toEqual(['p3', 'p4', 'p2']);
    expect(draft.nextLineNo).toBe(5);
    expect(quoteOf(draft).combos).toEqual([{ offer_id: OFFER_DUO, item_indexes: [1, 2, 3] }]);
  });

  it('nimmt eine Position ganz in Stücke auseinander, wenn die Kombi alle ihre Stücke nimmt', () => {
    let draft = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M, 2);
    draft = add(draft, SALAD, SALAD_ONLY);
    draft = picked(choose(draft, OFFER_DUO, [0, 0, 1]));

    expect(rows(draft)).toEqual([
      ['p1', 1],
      ['p3', 1],
      ['p2', 1],
    ]);
    expect(draft.combos[0]?.lineIds).toEqual(['p1', 'p3', 'p2']);
  });

  it('übernimmt beim Aufteilen Größe, Wahl, Extras, Weggelassenes und Notiz der Position', () => {
    let draft = fourMargherita();
    draft = {
      ...draft,
      lines: draft.lines.map((line) =>
        line.lineId === 'p1' ? { ...line, optionIds: [CHEESE], note: NOTE } : line,
      ),
    };
    draft = picked(choose(draft, OFFER_DUO, [0, 0, 1]));

    for (const line of draft.lines.filter((candidate) => candidate.itemId === MARGHERITA)) {
      expect(line.optionIds).toEqual([CHEESE]);
      expect(line.note).toBe(NOTE);
      expect(line.variantId).toBe(MARGHERITA_M);
    }
  });

  it('folgt mit den Stellen dem Zettel: rückt eine Zeile davor weg, rücken die Stellen der Kombi auf', () => {
    let draft = add(createDraft(DRAFT_A, 'pickup'), COLA, COLA_ONLY);
    draft = add(draft, MARGHERITA, MARGHERITA_M);
    draft = add(draft, SALAD, SALAD_ONLY);
    draft = picked(choose(draft, OFFER_DUO, [1, 2]));
    expect(quoteOf(draft).combos).toEqual([{ offer_id: OFFER_DUO, item_indexes: [1, 2] }]);

    draft = ok(removeLine(draft, 'p1'));

    expect(draft.combos[0]?.lineIds).toEqual(['p2', 'p3']);
    expect(quoteOf(draft).combos).toEqual([{ offer_id: OFFER_DUO, item_indexes: [0, 1] }]);
  });

  it('zeigt, an welcher Kombi eine Zeile hängt', () => {
    const draft = picked(choose(fourSingles(), OFFER_DUO, [0, 2]));

    expect(comboOfLine(draft, 'p1')?.offerId).toBe(OFFER_DUO);
    expect(comboOfLine(draft, 'p3')?.offerId).toBe(OFFER_DUO);
    expect(comboOfLine(draft, 'p2')).toBeNull();
  });

  it('nimmt mehrere Kombis in der Reihenfolge der Wahl', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    draft = picked(choose(draft, OFFER_DRINK, [2, 3]));

    expect(draft.combos.map((combo) => combo.offerId)).toEqual([OFFER_DUO, OFFER_DRINK]);
    expect(comboId(draft, 0)).not.toBe(comboId(draft, 1));
    expect(quoteOf(draft).combos).toEqual([
      { offer_id: OFFER_DUO, item_indexes: [0, 1] },
      { offer_id: OFFER_DRINK, item_indexes: [2, 3] },
    ]);
  });

  it('nimmt dieselbe Kombi zweimal auf getrennten Zeilen', () => {
    let draft = picked(choose(fourMargherita(2), OFFER_DUO, [0, 0, 1]));
    expect(rows(draft)).toEqual([
      ['p1', 2],
      ['p3', 1],
      ['p4', 1],
      ['p2', 1],
      ['p5', 1],
    ]);

    draft = picked(choose(draft, OFFER_DUO, [0, 0, 3]));

    expect(rows(draft)).toEqual([
      ['p1', 1],
      ['p6', 1],
      ['p3', 1],
      ['p4', 1],
      ['p2', 1],
      ['p5', 1],
    ]);
    expect(draft.combos.map((combo) => combo.lineIds)).toEqual([
      ['p3', 'p4', 'p5'],
      ['p1', 'p6', 'p2'],
    ]);
    expect(comboId(draft, 0)).not.toBe(comboId(draft, 1));
    expect(quoteOf(draft).combos).toEqual([
      { offer_id: OFFER_DUO, item_indexes: [2, 3, 5] },
      { offer_id: OFFER_DUO, item_indexes: [0, 1, 4] },
    ]);
  });

  it('lehnt das Aufteilen über die Grenze der Positionen mit „position_limit“ ab und lässt den Entwurf, wie er ist', () => {
    let draft = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M, 3);
    const first = draft.lines[0];
    if (first === undefined) throw new Error('test setup: keine Zeile');
    for (let n = draft.lines.length; n < MAX_ORDER_POSITIONS; n += 1) {
      const cola = { ...first, lineId: `x${n}`, itemId: COLA, variantId: COLA_ONLY, quantity: 1 };
      draft = { ...draft, lines: [...draft.lines, cola] };
    }

    expect(choose(draft, OFFER_DUO, [0, 0])).toEqual({ ok: false, reason: 'position_limit' });
  });

  it('lehnt im abgeschickten Entwurf mit „locked“ ab', () => {
    const sent = submitDraft(fourSingles(), null);
    if (!sent.ok) throw new Error('test setup: nicht gesendet');

    expect(choose(sent.draft, OFFER_DUO, [0, 1])).toEqual({ ok: false, reason: 'locked' });
  });

  it('nimmt nach einer Wahl den Hinweis auf eine weggefallene Kombi zurück', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    draft = ok(removeLine(draft, 'p2'));
    expect(draft.droppedCombo).not.toBeNull();

    draft = picked(choose(draft, OFFER_DUO, [0, 1]));

    expect(draft.droppedCombo).toBeNull();
  });
});

describe('order-draft: Kombi-Vorschlag gegen einen anderen Stand', () => {
  it('verwirft den Vorschlag, wenn seit der Vorschau eine Zeile entfernt wurde', () => {
    const draft = fourSingles();
    const basis = quoteKeyOf(draft);
    const changed = ok(removeLine(draft, 'p1'));

    const pick = chooseComboSuggestion(
      changed,
      { offer_id: OFFER_DUO, item_indexes: [0, 1, 2] },
      basis,
    );

    expect(pick).toEqual({ ok: false, reason: 'stale' });
  });

  it('verwirft den Vorschlag, wenn die Zeilen seit der Vorschau anders stehen', () => {
    let before = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M);
    before = add(before, SALAD, SALAD_ONLY);
    let after = add(createDraft(DRAFT_A, 'pickup'), SALAD, SALAD_ONLY);
    after = add(after, MARGHERITA, MARGHERITA_M);

    const pick = chooseComboSuggestion(
      after,
      { offer_id: OFFER_DUO, item_indexes: [0, 1] },
      quoteKeyOf(before),
    );

    expect(pick).toEqual({ ok: false, reason: 'stale' });
  });

  it('verwirft den Vorschlag, wenn seit der Vorschau eine Menge geändert wurde', () => {
    const draft = fourMargherita();
    const basis = quoteKeyOf(draft);
    const changed = ok(changeQuantity(draft, 'p1', -1));

    const pick = chooseComboSuggestion(
      changed,
      { offer_id: OFFER_DUO, item_indexes: [0, 0, 1] },
      basis,
    );

    expect(pick).toEqual({ ok: false, reason: 'stale' });
  });

  it('verwirft den Vorschlag, wenn seit der Vorschau eine Kombi gewählt wurde', () => {
    const draft = fourSingles();
    const basis = quoteKeyOf(draft);
    const changed = picked(choose(draft, OFFER_DRINK, [2, 3]));

    const pick = chooseComboSuggestion(
      changed,
      { offer_id: OFFER_DUO, item_indexes: [0, 1] },
      basis,
    );

    expect(pick).toEqual({ ok: false, reason: 'stale' });
  });

  it('verwirft einen Vorschlag mit einer Stelle ohne Position, einer gebundenen Zeile oder zu vielen Stücken', () => {
    const bound = picked(choose(fourSingles(), OFFER_DRINK, [2, 3]));

    expect(choose(fourSingles(), OFFER_DUO, [0, 4])).toEqual({ ok: false, reason: 'stale' });
    expect(choose(bound, OFFER_DUO, [0, 2])).toEqual({ ok: false, reason: 'stale' });
    expect(choose(fourSingles(), OFFER_DUO, [0, 0])).toEqual({ ok: false, reason: 'stale' });
  });
});

describe('order-draft: gebundene Zeilen zusammenlegen', () => {
  it('legt ein neu aufgenommenes gleiches Gericht nicht auf eine gebundene Zeile', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));

    draft = ok(addItem(draft, MARGHERITA, MARGHERITA_M));

    expect(rows(draft)).toEqual([
      ['p1', 1],
      ['p2', 1],
      ['p3', 1],
      ['p4', 1],
      ['p5', 1],
    ]);
    expect(draft.combos[0]?.lineIds).toEqual(['p1', 'p2']);
  });

  it('öffnet im Blatt gebundene und freie Stücke desselben Gerichts getrennt', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));

    const free = opened(draft, 'p1');
    const bound = opened(draft, 'p3');

    expect(free.pieces.map((piece) => piece.lineId)).toEqual(['p1', 'p5']);
    expect(free.comboId).toBeUndefined();
    expect(bound.pieces.map((piece) => piece.lineId)).toEqual(['p3', 'p4']);
    expect(bound.comboId).toBe(comboId(draft));
  });

  it('bündelt gleiche gebundene Stücke im Blatt nicht und lässt freie Stücke daneben, wo sie stehen', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const noted = step(setPieceNote(draft, { ...bound, selected: null }, NOTE));
    const closed = ok(closePieces(noted.draft, noted.group));

    expect(rows(closed)).toEqual([
      ['p1', 2],
      ['p3', 1],
      ['p4', 1],
      ['p2', 1],
    ]);
    expect(closed.combos[0]?.lineIds).toEqual(['p3', 'p4', 'p2']);
  });

  it('legt beim Bündeln freier Stücke keine gebundene Zeile dazu', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const free = opened(draft, 'p1');

    const edited = step(setPieceNote(draft, free, NOTE));
    const back = step(setPieceNote(edited.draft, edited.group, ''));
    const closed = ok(closePieces(back.draft, back.group));

    expect(rows(closed)).toEqual([
      ['p1', 2],
      ['p3', 1],
      ['p4', 1],
      ['p2', 1],
    ]);
  });
});

describe('order-draft: Kombi fällt weg', () => {
  it('fällt weg, wenn eine gebundene Zeile entfernt wird; die übrigen Zeilen bleiben, wie sie sind', () => {
    let draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));

    draft = ok(removeLine(draft, 'p2'));

    expect(draft.combos).toEqual([]);
    expect(draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'line_removed' });
    expect(rows(draft)).toEqual([
      ['p1', 2],
      ['p3', 1],
      ['p4', 1],
    ]);
    expect(quoteOf(draft).combos).toBeUndefined();
  });

  it('fällt weg, wenn die Menge einer gebundenen Zeile steigt', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));

    draft = ok(changeQuantity(draft, 'p1', 1));

    expect(draft.combos).toEqual([]);
    expect(draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'quantity_changed' });
    expect(rows(draft)[0]).toEqual(['p1', 2]);
  });

  it('fällt mit „line_removed“ weg, wenn die Menge einer gebundenen Zeile unter 1 fällt', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));

    draft = ok(changeQuantity(draft, 'p1', -1));

    expect(draft.combos).toEqual([]);
    expect(draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'line_removed' });
  });

  it('lässt eine andere Kombi stehen, wenn eine Zeile der einen entfernt wird', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    draft = picked(choose(draft, OFFER_DRINK, [2, 3]));

    draft = ok(removeLine(draft, 'p1'));

    expect(draft.combos.map((combo) => combo.offerId)).toEqual([OFFER_DRINK]);
    expect(quoteOf(draft).combos).toEqual([{ offer_id: OFFER_DRINK, item_indexes: [1, 2] }]);
  });

  it('lässt die Kombi stehen, wenn eine freie Zeile entfernt oder ihre Menge geändert wird', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));

    draft = ok(changeQuantity(draft, 'p3', 1));
    draft = ok(removeLine(draft, 'p4'));

    expect(draft.combos.map((combo) => combo.lineIds)).toEqual([['p1', 'p2']]);
    expect(draft.droppedCombo).toBeNull();
  });

  it('fällt weg, wenn im Blatt ein gebundenes Stück entfernt wird; das Blatt zeigt dann die freien Stücke', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const removal = removePiece(draft, bound, 'p4');
    if (!removal.ok || removal.group === null) throw new Error('test setup: nicht entfernt');

    expect(removal.draft.combos).toEqual([]);
    expect(removal.draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'line_removed' });
    expect(removal.draft.lines.filter((line) => line.itemId === MARGHERITA).length).toBeGreaterThan(
      0,
    );
    expect(
      removal.draft.lines
        .filter((line) => line.itemId === MARGHERITA)
        .reduce((sum, line) => sum + line.quantity, 0),
    ).toBe(3);
    expect(removal.group.comboId).toBeUndefined();
    expect(removal.group.pieces).toHaveLength(3);
  });

  it('fällt weg, wenn im Blatt einer gebundenen Gruppe ein Stück dazukommt', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const added = step(addPiece(draft, bound));

    expect(added.draft.combos).toEqual([]);
    expect(added.draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'quantity_changed' });
    expect(
      added.draft.lines
        .filter((line) => line.itemId === MARGHERITA)
        .reduce((sum, line) => sum + line.quantity, 0),
    ).toBe(5);
    expect(added.group.comboId).toBeUndefined();
    expect(added.group.pieces).toHaveLength(5);
  });

  it('entfernt mit „alle entfernen“ im Blatt einer gebundenen Gruppe nur deren Stücke', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const next = ok(removeAllPieces(draft, bound));

    expect(rows(next)).toEqual([
      ['p1', 2],
      ['p2', 1],
    ]);
    expect(next.combos).toEqual([]);
    expect(next.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'line_removed' });
  });
});

describe('order-draft: Kombi bleibt', () => {
  it('bleibt, wenn an einer gebundenen Zeile Extras oder Notiz geändert werden', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const extra = step(addPieceOption(draft, bound, CHEESE, [CHEESE]));
    const noted = step(setPieceNote(extra.draft, extra.group, NOTE));
    const closed = ok(closePieces(noted.draft, noted.group));

    expect(closed.combos[0]?.lineIds).toEqual(['p3', 'p4', 'p2']);
    expect(closed.droppedCombo).toBeNull();
    const line = closed.lines.find((candidate) => candidate.lineId === 'p3');
    expect(line?.optionIds).toEqual([CHEESE]);
    expect(line?.note).toBe(NOTE);
    expect(closed.lines.find((candidate) => candidate.lineId === 'p4')?.optionIds).toEqual([]);
  });

  it('bleibt bei einer anderen Größe; ob sie dann noch passt, sagt der Server', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');

    const changed = step(changePieceVariant(draft, bound, MARGHERITA_L, []));

    expect(changed.draft.combos[0]?.lineIds).toEqual(['p3', 'p4', 'p2']);
    expect(changed.draft.lines.find((line) => line.lineId === 'p3')?.variantId).toBe(MARGHERITA_L);
  });
});

describe('order-draft: Kombi lösen', () => {
  it('entfernt die Wahl ohne Hinweis und legt die aufgeteilten Stücke wieder auf die gleiche Position (wie im Prototyp)', () => {
    const draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));

    const released = ok(releaseCombo(draft, comboId(draft)));

    expect(released.combos).toEqual([]);
    expect(released.droppedCombo).toBeNull();
    expect(rows(released)).toEqual([
      ['p1', 4],
      ['p2', 1],
    ]);
    expect(quoteOf(released).combos).toBeUndefined();
  });

  it('lässt eine gelöste Zeile mit Extras für sich stehen', () => {
    let draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    const bound = opened(draft, 'p3');
    draft = step(addPieceOption(draft, { ...bound, selected: 'p3' }, CHEESE, [CHEESE])).draft;

    const released = ok(releaseCombo(draft, comboId(draft)));

    expect(rows(released)).toEqual([
      ['p1', 3],
      ['p3', 1],
      ['p2', 1],
    ]);
  });

  it('lässt die andere Kombi stehen', () => {
    let draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    draft = picked(choose(draft, OFFER_DRINK, [2, 3]));

    const released = ok(releaseCombo(draft, comboId(draft, 0)));

    expect(released.combos.map((combo) => combo.offerId)).toEqual([OFFER_DRINK]);
  });

  it('legt auch eine gleiche freie Zeile dahinter auf die gelöste Zeile (wie im Prototyp)', () => {
    let draft = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M);
    draft = add(draft, SALAMI, SALAMI_M);
    draft = picked(choose(draft, OFFER_DUO, [0, 1]));
    draft = add(draft, MARGHERITA, MARGHERITA_M);
    expect(rows(draft)).toEqual([
      ['p1', 1],
      ['p2', 1],
      ['p3', 1],
    ]);

    const released = ok(releaseCombo(draft, comboId(draft)));

    expect(rows(released)).toEqual([
      ['p1', 2],
      ['p2', 1],
    ]);
  });

  it('legt beim Lösen nur bis zur Höchstmenge zusammen; kein Stück geht verloren', () => {
    let draft = add(createDraft(DRAFT_A, 'pickup'), MARGHERITA, MARGHERITA_M);
    draft = add(draft, SALAMI, SALAMI_M);
    draft = picked(choose(draft, OFFER_DUO, [0, 1]));
    draft = add(draft, MARGHERITA, MARGHERITA_M, MAX_POSITION_QUANTITY - 1);
    const free = draft.lines[2];
    if (free === undefined) throw new Error('test setup: keine freie Zeile');
    // Ein Stand, den der Zettel selbst nicht hinterlässt: noch eine gleiche freie Zeile dahinter.
    draft = { ...draft, lines: [...draft.lines, { ...free, lineId: 'x1', quantity: 1 }] };

    const released = ok(releaseCombo(draft, comboId(draft)));

    expect(rows(released)).toEqual([
      ['p1', MAX_POSITION_QUANTITY],
      ['p2', 1],
      ['x1', 1],
    ]);
  });

  it('meldet eine unbekannte Kombi mit „unknown_combo“ und einen abgeschickten Entwurf mit „locked“', () => {
    const draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: nicht gesendet');

    expect(releaseCombo(draft, 'unbekannt')).toEqual({ ok: false, reason: 'unknown_combo' });
    expect(releaseCombo(sent.draft, comboId(draft))).toEqual({ ok: false, reason: 'locked' });
  });

  it('erledigt eine Ablehnung der Kombi', () => {
    const draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: nicht gesendet');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'combo_mismatch',
      paths: [],
    });
    expect(rejected.submission).toMatchObject({ rejection: { error: 'combo_mismatch' } });

    const released = ok(releaseCombo(rejected, comboId(rejected)));

    expect(released.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('order-draft: Kombi im Body', () => {
  it('bricht ab, statt eine Kombi mit einer fehlenden Zeile gekürzt zu schicken', () => {
    const draft = picked(choose(fourSingles(), OFFER_DUO, [0, 1]));
    const combo = draft.combos[0];
    if (combo === undefined) throw new Error('test setup: keine Kombi');
    const broken: OrderDraft = { ...draft, combos: [{ ...combo, lineIds: ['p1', 'p9'] }] };

    expect(() => quoteDraftOf(broken)).toThrow();
    expect(() => submitDraft(broken, null)).toThrow();
  });

  it('ändert den Schlüssel der Vorschau mit der Wahl; ohne Position ist er leer', () => {
    const draft = fourSingles();
    const chosen = picked(choose(draft, OFFER_DUO, [0, 1]));

    expect(quoteKeyOf(chosen)).not.toBe(quoteKeyOf(draft));
    expect(quoteKeyOf(createDraft(DRAFT_A, 'pickup'))).toBe('');
  });

  it('schickt je Kombi nur Angebot und Stellen, nie einen Betrag', () => {
    let draft = picked(choose(fourMargherita(), OFFER_DUO, [0, 0, 1]));
    draft = add(draft, COLA, COLA_ONLY);

    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: nicht gesendet');

    expect(sent.body.combos).toEqual([{ offer_id: OFFER_DUO, item_indexes: [1, 2, 3] }]);
    for (const combo of sent.body.combos ?? []) {
      expect(Object.keys(combo).sort()).toEqual(['item_indexes', 'offer_id']);
    }
    expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
  });

  it('schickt ohne Wahl kein Feld für Kombis', () => {
    const sent = submitDraft(fourSingles(), null);
    if (!sent.ok) throw new Error('test setup: nicht gesendet');

    expect('combos' in sent.body).toBe(false);
    expect('combos' in quoteOf(fourSingles())).toBe(false);
  });
});

describe('order-draft: Name der gewählten Kombi', () => {
  const NAME = 'Duo (erfunden)';

  it('merkt den Namen des Vorschlags an der Wahl und am Hinweis, schickt ihn aber nie', () => {
    const start = fourSingles();
    let draft = picked(
      chooseComboSuggestion(
        start,
        { offer_id: OFFER_DUO, item_indexes: [0, 1], name: NAME },
        quoteKeyOf(start),
      ),
    );

    expect(draft.combos[0]?.name).toBe(NAME);
    expect(JSON.stringify(quoteOf(draft))).not.toContain(NAME);

    draft = ok(removeLine(draft, 'p2'));

    expect(draft.droppedCombo).toEqual({ offerId: OFFER_DUO, reason: 'line_removed', name: NAME });
  });
});
