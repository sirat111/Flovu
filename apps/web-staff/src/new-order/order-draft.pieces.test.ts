import { describe, expect, it } from 'vitest';
import {
  MAX_ORDER_POSITIONS,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
} from '@fluvo/schemas';
import {
  addItem,
  addPiece,
  addPieceOption,
  applySendOutcome,
  changePieceVariant,
  changeQuantity,
  closePieces,
  createDraft,
  openPieces,
  quoteDraftOf,
  removeAllPieces,
  removePiece,
  removePieceOption,
  sameLine,
  selectPiece,
  setManualTotal,
  setPieceNote,
  shownPieceOf,
  submitDraft,
  type DraftEdit,
  type DraftLine,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
} from './order-draft';
import { withExtra, withNote } from './draft-lines.test-support';

// Stücke im Positionsblatt (Prototyp annahme-bestellung, `openPieces`, `groupPieces`): Öffnet man eine
// Position, liegen alle Positionen desselben Gerichts als einzelne Stücke mit Menge 1 im Arbeitsstand des
// Blatts, in ihrer Reihenfolge. Anders als im Prototyp bleibt der Entwurf dabei unberührt: Das Öffnen ändert
// nichts am Zettel und an der Fassung der Vorschau. Jede Änderung schreibt die Stücke gebündelt zurück
// (`sameLine`: Gericht, Größe, Extras als Menge, Notiz ohne Rand-Leerraum; Menge aufaddiert, über der
// Höchstmenge bleibt der Rest eigene Zeile), der Zettel steht also immer schon so da wie nach dem Schließen,
// während die Stücke im Blatt ihre Reihenfolge und Nummer behalten. Erfundene IDs und Texte.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000d1';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const CHEESE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const ONION = '0e5e0e5e-0e5e-4e5e-8e5e-000000000002';
const NOTE = 'halb Salami (erfunden)';

const CARD: readonly string[] = [CHEESE, ONION];

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function large23(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
}

// „23 groß“ mit Menge `quantity`.
function large23Times(quantity: number): OrderDraft {
  let draft = large23();
  for (let n = 1; n < quantity; n += 1) draft = ok(changeQuantity(draft, 'p1', 1));
  return draft;
}

function opened(draft: OrderDraft, lineId = 'p1'): PieceGroup {
  const result = openPieces(draft, lineId);
  if (!result.ok) throw new Error(`test setup: ${result.reason}`);
  return result.group;
}

interface Step {
  readonly draft: OrderDraft;
  readonly group: PieceGroup;
}

function step(edit: PieceEdit): Step {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return { draft: edit.draft, group: edit.group };
}

function pieceId(group: PieceGroup, index: number): string {
  const piece = group.pieces[index];
  if (piece === undefined) throw new Error(`test setup: kein Stück ${index}`);
  return piece.lineId;
}

// Inhalt einer Zeile, wie ihn der Zettel liest.
function shape(line: DraftLine) {
  return {
    variantId: line.variantId,
    quantity: line.quantity,
    optionIds: line.optionIds,
    note: line.note,
  };
}

describe('order-draft: Stücke öffnen', () => {
  it('zerlegt eine Position mit Menge 2 in zwei Stücke mit Menge 1, gewählt ist das erste', () => {
    const group = opened(large23Times(2));

    expect(group.itemId).toBe(ITEM_23);
    expect(group.pieces.map((piece) => piece.quantity)).toEqual([1, 1]);
    expect(group.pieces.map((piece) => piece.variantId)).toEqual([LARGE_23, LARGE_23]);
    expect(group.selected).toBe(pieceId(group, 0));
  });

  it('gibt jedem Stück eine eigene Kennung; das erste trägt die der Position', () => {
    const group = opened(large23Times(3));
    const ids = group.pieces.map((piece) => piece.lineId);

    expect(ids[0]).toBe('p1');
    expect(new Set(ids).size).toBe(3);
  });

  it('zieht alle Positionen desselben Gerichts zusammen, in ihrer Reihenfolge, andere Gerichte nicht', () => {
    const two = ok(addItem(large23(), ITEM_41, ONLY_41));
    const draft = ok(addItem(two, ITEM_23, SMALL_23));

    const group = opened(draft, 'p3');

    expect(group.pieces.map((piece) => piece.variantId)).toEqual([LARGE_23, SMALL_23]);
    expect(group.pieces.every((piece) => piece.itemId === ITEM_23)).toBe(true);
  });

  it('wählt das Stück der angetippten Position', () => {
    const draft = ok(addItem(large23(), ITEM_23, SMALL_23));

    const group = opened(draft, 'p2');

    expect(group.selected).toBe('p2');
    expect(shownPieceOf(group)?.variantId).toBe(SMALL_23);
  });

  it('kollidiert nicht mit Kennungen von Zeilen, die schon im Entwurf stehen', () => {
    const draft = ok(changeQuantity(ok(addItem(large23(), ITEM_41, ONLY_41)), 'p1', 1));

    const group = opened(draft);

    const taken = draft.lines.map((line) => line.lineId).filter((id) => id !== 'p1');
    expect(group.pieces.some((piece) => taken.includes(piece.lineId))).toBe(false);
  });

  it('meldet eine unbekannte Position und einen gesperrten Entwurf', () => {
    const draft = large23();
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(openPieces(draft, 'p9')).toEqual({ ok: false, reason: 'unknown_line' });
    expect(openPieces(sent.draft, 'p1')).toEqual({ ok: false, reason: 'locked' });
  });
});

describe('order-draft: Öffnen und Schließen ohne Änderung', () => {
  it('gibt denselben Entwurf zurück: gleicher Zettel, gleiche Fassung der Vorschau', () => {
    const draft = large23Times(3);

    expect(ok(closePieces(draft, opened(draft)))).toBe(draft);
  });

  it('lässt auch getrennt stehende Positionen desselben Gerichts an ihrer Stelle', () => {
    const two = ok(addItem(large23(), ITEM_41, ONLY_41));
    const draft = ok(addItem(two, ITEM_23, SMALL_23));

    expect(ok(closePieces(draft, opened(draft)))).toBe(draft);
  });

  it('lässt eine Position mit Rand-Leerraum in der Notiz unverändert', () => {
    const draft = withNote(large23(), 'p1', ` ${NOTE} `);

    expect(ok(closePieces(draft, opened(draft)))).toBe(draft);
  });

  it('lässt die Höchstmenge und ihren Rest unverändert', () => {
    const full = withExtra(large23Times(MAX_POSITION_QUANTITY), 'p1', CHEESE);
    const draft = withExtra(ok(addItem(full, ITEM_23, LARGE_23)), 'p2', CHEESE);

    expect(ok(closePieces(draft, opened(draft)))).toBe(draft);
  });
});

describe('order-draft: Stück wählen', () => {
  it('wählt ein Stück oder alle, ohne den Entwurf zu brauchen', () => {
    const group = opened(large23Times(2));
    const second = pieceId(group, 1);

    expect(selectPiece(group, second).selected).toBe(second);
    expect(selectPiece(group, null).selected).toBeNull();
  });

  it('zeigt bei „alle“ die Werte des ersten Stücks', () => {
    const draft = ok(addItem(large23(), ITEM_23, SMALL_23));

    expect(shownPieceOf(selectPiece(opened(draft), null))?.variantId).toBe(LARGE_23);
  });

  it('bleibt bei einem unbekannten oder schon gewählten Stück derselbe Stand', () => {
    const group = opened(large23Times(2));

    expect(selectPiece(group, 'p99')).toBe(group);
    expect(selectPiece(group, group.selected)).toBe(group);
  });
});

describe('order-draft: Größe eines Stücks', () => {
  it('ändert nur das gewählte Stück und teilt die Position auf dem Zettel', () => {
    const draft = large23Times(2);
    const group = opened(draft);

    const next = step(changePieceVariant(draft, group, SMALL_23, CARD));

    expect(next.group.pieces.map((piece) => piece.variantId)).toEqual([SMALL_23, LARGE_23]);
    expect(next.draft.lines.map(shape)).toEqual([
      { variantId: SMALL_23, quantity: 1, optionIds: [], note: '' },
      { variantId: LARGE_23, quantity: 1, optionIds: [], note: '' },
    ]);
  });

  it('behält die Nummern der Stücke, auch wenn der Zettel sie anders bündelt', () => {
    const draft = large23Times(3);
    const group = selectPiece(opened(draft), pieceId(opened(draft), 1));

    const next = step(changePieceVariant(draft, group, SMALL_23, CARD));

    expect(next.group.pieces.map((piece) => piece.variantId)).toEqual([
      LARGE_23,
      SMALL_23,
      LARGE_23,
    ]);
    expect(next.group.selected).toBe(pieceId(group, 1));
    expect(next.draft.lines.map(shape)).toEqual([
      { variantId: LARGE_23, quantity: 2, optionIds: [], note: '' },
      { variantId: SMALL_23, quantity: 1, optionIds: [], note: '' },
    ]);
  });

  it('wirkt bei „alle“ auf jedes Stück und bündelt sie zu einer Position', () => {
    const draft = ok(addItem(large23(), ITEM_23, SMALL_23));
    const group = selectPiece(opened(draft), null);

    const next = step(changePieceVariant(draft, group, SMALL_23, CARD));

    expect(next.draft.lines.map(shape)).toEqual([
      { variantId: SMALL_23, quantity: 2, optionIds: [], note: '' },
    ]);
    expect(next.group.pieces).toHaveLength(2);
    expect(next.group.selected).toBeNull();
  });

  it('nimmt Extras ohne Aufpreis in der neuen Größe nur beim gewählten Stück heraus', () => {
    const start = large23Times(2);
    const withExtras = step(addPieceOption(start, opened(start), ONION, CARD));
    const second = selectPiece(withExtras.group, pieceId(withExtras.group, 1));
    const both = step(addPieceOption(withExtras.draft, second, ONION, CARD));
    const onFirst = selectPiece(both.group, pieceId(both.group, 0));

    const next = step(changePieceVariant(both.draft, onFirst, SMALL_23, [CHEESE]));

    expect(next.group.pieces.map((piece) => piece.optionIds)).toEqual([[], [ONION]]);
  });

  it('bleibt bei gleicher Größe derselbe Entwurf: keine neue Vorschau', () => {
    const draft = large23Times(2);

    const next = step(changePieceVariant(draft, opened(draft), LARGE_23, CARD));

    expect(next.draft).toBe(draft);
  });

  it('schreibt die Zeilen aus zwei getrennt stehenden Positionen nebeneinander, wie im Prototyp', () => {
    const two = ok(addItem(large23(), ITEM_41, ONLY_41));
    const draft = ok(addItem(two, ITEM_23, SMALL_23));
    const group = opened(draft);

    const next = step(changePieceVariant(draft, group, SMALL_23, CARD));

    // Beide Stücke sind jetzt gleich: eine Position an der Stelle der ersten, das andere Gericht dahinter.
    expect(next.draft.lines.map((line) => line.itemId)).toEqual([ITEM_23, ITEM_41]);
    expect(next.draft.lines[0]?.quantity).toBe(2);
  });

  it('lässt den Gesamtpreis von Hand stehen', () => {
    const draft = ok(setManualTotal(large23Times(2), 999));

    const next = step(changePieceVariant(draft, opened(draft), SMALL_23, CARD));

    expect(next.draft.manualTotalCents).toBe(999);
  });

  it('nennt der Vorschau die gebündelten Positionen', () => {
    const draft = large23Times(2);

    const next = step(changePieceVariant(draft, opened(draft), SMALL_23, CARD));

    expect(quoteDraftOf(next.draft)?.items).toEqual([
      { item_id: ITEM_23, variant_id: SMALL_23, quantity: 1 },
      { item_id: ITEM_23, variant_id: LARGE_23, quantity: 1 },
    ]);
  });
});

describe('order-draft: Extras eines Stücks', () => {
  it('nimmt ein Extra nur beim gewählten Stück auf, nach der Karte geordnet', () => {
    const draft = large23Times(2);
    const first = step(addPieceOption(draft, opened(draft), ONION, CARD));

    const next = step(addPieceOption(first.draft, first.group, CHEESE, CARD));

    expect(next.group.pieces.map((piece) => piece.optionIds)).toEqual([[CHEESE, ONION], []]);
  });

  it('nimmt ein Extra bei „alle“ überall auf, wo es fehlt und Platz ist', () => {
    const draft = large23Times(2);
    const onFirst = step(addPieceOption(draft, opened(draft), CHEESE, CARD));

    const next = step(addPieceOption(onFirst.draft, selectPiece(onFirst.group, null), ONION, CARD));

    expect(next.group.pieces.map((piece) => piece.optionIds)).toEqual([[CHEESE, ONION], [ONION]]);
  });

  it(`meldet die Grenze von ${MAX_POSITION_OPTIONS} Extras am gewählten Stück`, () => {
    const start = large23();
    const ids = Array.from({ length: MAX_POSITION_OPTIONS + 1 }, (_, n) => `option-${n}`);
    let current = { draft: start, group: opened(start) };
    for (const id of ids.slice(0, MAX_POSITION_OPTIONS)) {
      current = step(addPieceOption(current.draft, current.group, id, ids));
    }
    const last = ids[MAX_POSITION_OPTIONS];
    if (last === undefined) throw new Error('test setup: Extra');

    expect(addPieceOption(current.draft, current.group, last, ids)).toEqual({
      ok: false,
      reason: 'option_limit',
      piece: 1,
    });
  });

  it('ändert bei „alle“ gar nichts, wenn ein Stück voll ist, und nennt dieses Stück', () => {
    const start = large23Times(2);
    const ids = Array.from({ length: MAX_POSITION_OPTIONS + 1 }, (_, n) => `option-${n}`);
    const second = selectPiece(opened(start), pieceId(opened(start), 1));
    let current = { draft: start, group: second };
    for (const id of ids.slice(0, MAX_POSITION_OPTIONS)) {
      current = step(addPieceOption(current.draft, current.group, id, ids));
    }
    const last = ids[MAX_POSITION_OPTIONS];
    if (last === undefined) throw new Error('test setup: Extra');

    const next = addPieceOption(current.draft, selectPiece(current.group, null), last, ids);

    expect(next).toEqual({ ok: false, reason: 'option_limit', piece: 2 });
  });

  it('nimmt ein Extra bei „alle“ auch dann auf, wenn das volle Stück es schon hat', () => {
    const start = large23Times(2);
    const ids = Array.from({ length: MAX_POSITION_OPTIONS }, (_, n) => `option-${n}`);
    let current = { draft: start, group: opened(start) };
    for (const id of ids) current = step(addPieceOption(current.draft, current.group, id, ids));
    const last = ids[MAX_POSITION_OPTIONS - 1];
    if (last === undefined) throw new Error('test setup: Extra');

    const next = step(addPieceOption(current.draft, selectPiece(current.group, null), last, ids));

    expect(next.group.pieces[0]?.optionIds).toHaveLength(MAX_POSITION_OPTIONS);
    expect(next.group.pieces[1]?.optionIds).toEqual([last]);
  });

  it('nimmt ein Extra beim gewählten Stück oder bei allen heraus', () => {
    const draft = large23Times(2);
    const onFirst = step(addPieceOption(draft, selectPiece(opened(draft), null), CHEESE, CARD));
    const first = selectPiece(onFirst.group, pieceId(onFirst.group, 0));

    const one = step(removePieceOption(onFirst.draft, first, CHEESE));
    expect(one.group.pieces.map((piece) => piece.optionIds)).toEqual([[], [CHEESE]]);

    const all = step(removePieceOption(one.draft, selectPiece(one.group, null), CHEESE));
    expect(all.group.pieces.map((piece) => piece.optionIds)).toEqual([[], []]);
    expect(all.draft.lines.map(shape)).toEqual([
      { variantId: LARGE_23, quantity: 2, optionIds: [], note: '' },
    ]);
  });
});

describe('order-draft: Notiz eines Stücks', () => {
  it('hält im Blatt den getippten Text und auf dem Zettel den Text ohne Rand-Leerraum', () => {
    const draft = large23Times(2);

    const next = step(setPieceNote(draft, opened(draft), `${NOTE} `));

    expect(next.group.pieces[0]?.note).toBe(`${NOTE} `);
    expect(next.draft.lines.map((line) => line.note)).toEqual([NOTE, '']);
  });

  it('setzt die Notiz bei „alle“ auf jedes Stück: die Position bleibt eine', () => {
    const draft = large23Times(2);

    const next = step(setPieceNote(draft, selectPiece(opened(draft), null), NOTE));

    expect(next.draft.lines.map(shape)).toEqual([
      { variantId: LARGE_23, quantity: 2, optionIds: [], note: NOTE },
    ]);
    expect(quoteDraftOf(next.draft)).toEqual(quoteDraftOf(draft));
  });

  it('nennt die Grenze am rohen Wert', () => {
    const draft = large23();

    expect(setPieceNote(draft, opened(draft), 'x'.repeat(MAX_POSITION_NOTE_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'field_limit',
      piece: 1,
    });
  });

  it('bleibt beim Tippen von Rand-Leerraum derselbe Entwurf', () => {
    const start = large23();
    const first = step(setPieceNote(start, opened(start), NOTE));

    const next = step(setPieceNote(first.draft, first.group, `${NOTE} `));

    expect(next.draft).toBe(first.draft);
    expect(next.group.pieces[0]?.note).toBe(`${NOTE} `);
  });
});

describe('order-draft: Noch ein Stück', () => {
  it('legt ein Stück wie das gezeigte an, ohne Extras und Notiz, und wählt es', () => {
    const draft = withNote(withExtra(large23(), 'p1', CHEESE), 'p1', NOTE);

    const next = step(addPiece(draft, opened(draft)));

    expect(next.group.pieces).toHaveLength(2);
    expect(next.group.pieces[1]).toMatchObject({
      variantId: LARGE_23,
      quantity: 1,
      optionIds: [],
      removedIngredientIds: [],
      note: '',
    });
    expect(next.group.selected).toBe(pieceId(next.group, 1));
    expect(next.draft.lines.map((line) => line.quantity)).toEqual([1, 1]);
  });

  it('erhöht die Menge, wenn das neue Stück dem Bestehenden gleicht', () => {
    const draft = large23();

    const next = step(addPiece(draft, opened(draft)));

    expect(next.draft.lines.map(shape)).toEqual([
      { variantId: LARGE_23, quantity: 2, optionIds: [], note: '' },
    ]);
  });

  it('vergibt neue Kennungen nie doppelt, auch nach dem nächsten Aufnehmen', () => {
    const draft = large23();
    const next = step(addPiece(draft, opened(draft)));
    const afterwards = step(addPiece(next.draft, next.group));
    const split = step(changePieceVariant(afterwards.draft, afterwards.group, SMALL_23, CARD));

    const added = ok(addItem(split.draft, ITEM_41, ONLY_41));

    const ids = added.lines.map((line) => line.lineId);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it(`hält bei ${MAX_POSITION_QUANTITY} Stück an`, () => {
    const draft = large23Times(MAX_POSITION_QUANTITY);

    expect(addPiece(draft, opened(draft))).toEqual({ ok: false, reason: 'quantity_limit' });
  });
});

describe('order-draft: Stück entfernen', () => {
  it('nimmt ein Stück heraus; war es gewählt, ist das erste gewählt', () => {
    const draft = large23Times(3);
    const group = opened(draft);
    const second = selectPiece(group, pieceId(group, 1));

    const next = removePiece(draft, second, pieceId(group, 1));

    if (!next.ok || next.group === null) throw new Error('test setup: entfernen');
    expect(next.group.pieces).toHaveLength(2);
    expect(next.group.selected).toBe(pieceId(group, 0));
    expect(next.draft.lines[0]?.quantity).toBe(2);
  });

  it('lässt ein anderes gewähltes Stück und „alle“ stehen', () => {
    const draft = large23Times(3);
    const group = opened(draft);
    const second = selectPiece(group, pieceId(group, 1));

    const keeps = removePiece(draft, second, pieceId(group, 2));
    const all = removePiece(draft, selectPiece(group, null), pieceId(group, 2));

    if (!keeps.ok || keeps.group === null) throw new Error('test setup: entfernen');
    if (!all.ok || all.group === null) throw new Error('test setup: entfernen');
    expect(keeps.group.selected).toBe(pieceId(group, 1));
    expect(all.group.selected).toBeNull();
  });

  it('wählt das letzte verbleibende Stück, auch nach „alle“', () => {
    const draft = large23Times(2);
    const group = selectPiece(opened(draft), null);

    const next = removePiece(draft, group, pieceId(group, 1));

    if (!next.ok || next.group === null) throw new Error('test setup: entfernen');
    expect(next.group.selected).toBe(pieceId(group, 0));
  });

  it('entfernt mit dem letzten Stück die Position und meldet, dass kein Stück bleibt', () => {
    const draft = ok(addItem(large23(), ITEM_41, ONLY_41));
    const group = opened(draft);

    const next = removePiece(draft, group, pieceId(group, 0));

    if (!next.ok) throw new Error('test setup: entfernen');
    expect(next.group).toBeNull();
    expect(next.draft.lines.map((line) => line.itemId)).toEqual([ITEM_41]);
  });

  it('meldet ein unbekanntes Stück', () => {
    const draft = large23();

    expect(removePiece(draft, opened(draft), 'p99')).toEqual({ ok: false, reason: 'unknown_line' });
  });

  it('nimmt mit „alle entfernen“ jede Position des Gerichts vom Zettel, andere bleiben', () => {
    const two = ok(addItem(large23(), ITEM_41, ONLY_41));
    const draft = ok(addItem(two, ITEM_23, SMALL_23));

    const next = ok(removeAllPieces(draft, opened(draft)));

    expect(next.lines.map((line) => line.itemId)).toEqual([ITEM_41]);
  });
});

describe('order-draft: gleiche Stücke bündeln', () => {
  function twoDifferent(): Step {
    const draft = large23Times(2);
    return step(addPieceOption(draft, opened(draft), CHEESE, CARD));
  }

  it('bündelt zwei wieder gleiche Stücke zu einer Position und addiert die Menge', () => {
    const { draft, group } = twoDifferent();

    const next = step(removePieceOption(draft, group, CHEESE));

    expect(next.draft.lines).toHaveLength(1);
    expect(next.draft.lines[0]).toMatchObject({ lineId: 'p1', quantity: 2, optionIds: [] });
  });

  it('vergleicht Extras als Menge, unabhängig von der Reihenfolge', () => {
    const base = {
      lineId: 'a',
      itemId: ITEM_23,
      variantId: LARGE_23,
      quantity: 1,
      choiceIds: [],
      removedIngredientIds: [],
      note: '',
    };

    expect(
      sameLine({ ...base, optionIds: [CHEESE, ONION] }, { ...base, optionIds: [ONION, CHEESE] }),
    ).toBe(true);
  });

  it('vergleicht die Notiz ohne Rand-Leerraum', () => {
    const start = large23Times(2);
    const noted = step(setPieceNote(start, opened(start), NOTE));
    const second = selectPiece(noted.group, pieceId(noted.group, 1));

    const next = step(setPieceNote(noted.draft, second, `  ${NOTE} `));

    expect(next.draft.lines).toHaveLength(1);
    expect(next.draft.lines[0]?.quantity).toBe(2);
    // Ein Stück behält im Blatt, was getippt ist; der Zettel kennt nur den getrimmten Text.
    expect(next.group.pieces[1]?.note).toBe(`  ${NOTE} `);
  });

  it('lässt verschiedene Notizen, Extras und Größen getrennt', () => {
    const start = large23Times(3);
    const noted = step(setPieceNote(start, opened(start), NOTE));
    const second = selectPiece(noted.group, pieceId(noted.group, 1));
    const extra = step(addPieceOption(noted.draft, second, CHEESE, CARD));
    const third = selectPiece(extra.group, pieceId(extra.group, 2));

    const next = step(changePieceVariant(extra.draft, third, SMALL_23, CARD));

    expect(next.draft.lines).toHaveLength(3);
  });

  it('legt beim Schließen auch schon gleich dastehende Positionen zusammen', () => {
    const first = withExtra(large23(), 'p1', CHEESE);
    const draft = withExtra(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', CHEESE);

    const next = ok(closePieces(draft, opened(draft)));

    expect(next.lines.map(shape)).toEqual([
      { variantId: LARGE_23, quantity: 2, optionIds: [CHEESE], note: '' },
    ]);
  });

  it(`deckelt bei ${MAX_POSITION_QUANTITY}: es geht nichts verloren, der Rest bleibt eigene Zeile`, () => {
    const full = withExtra(large23Times(MAX_POSITION_QUANTITY), 'p1', CHEESE);
    const draft = ok(addItem(full, ITEM_23, LARGE_23));
    const group = opened(draft, 'p2');
    expect(group.pieces).toHaveLength(MAX_POSITION_QUANTITY + 1);

    const next = step(addPieceOption(draft, group, CHEESE, CARD));

    expect(next.draft.lines.map((line) => line.quantity)).toEqual([MAX_POSITION_QUANTITY, 1]);
  });

  it(`hält ${MAX_ORDER_POSITIONS} Positionen ein und ändert dann nichts`, () => {
    let draft = large23Times(2);
    for (let n = 1; n < MAX_ORDER_POSITIONS; n += 1) {
      draft = ok(addItem(draft, `gericht-${n}`, `groesse-${n}`));
    }
    const group = opened(draft);

    expect(addPieceOption(draft, group, CHEESE, CARD)).toEqual({
      ok: false,
      reason: 'position_limit',
    });
  });
});

describe('order-draft: Stücke und Ablehnungen', () => {
  function rejected(paths: readonly string[], error: 'invalid_input' | 'item_unavailable') {
    const two = ok(addItem(large23Times(2), ITEM_41, ONLY_41));
    const sent = submitDraft(two, null);
    if (!sent.ok) throw new Error('test setup: submit');
    return applySendOutcome(sent.draft, sent.body, { status: 'rejected', error, paths });
  }

  it('erledigt die Ablehnung einer Position ohne Stelle mit der Änderung', () => {
    const draft = rejected([], 'item_unavailable');

    const next = step(addPieceOption(draft, opened(draft), CHEESE, CARD));

    expect(next.draft.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('nimmt den Pfad des Gerichts weg und schiebt die Pfade dahinter nach', () => {
    const draft = rejected(['items.0.quantity', 'items.1.quantity'], 'invalid_input');

    const next = step(addPieceOption(draft, opened(draft), CHEESE, CARD));

    // Aus einer Zeile werden zwei: die andere Position rückt von Stelle 1 auf Stelle 2.
    expect(next.draft.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'invalid_input', paths: ['items.2.quantity'] },
    });
  });

  it('schiebt die Zeichen-Pfade mit den Pfaden nach', () => {
    const two = ok(addItem(large23Times(2), ITEM_41, ONLY_41));
    const sent = submitDraft(two, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const draft = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['items.0.quantity', 'items.1.note'],
      formatPaths: ['items.1.note'],
    });

    const next = step(addPieceOption(draft, opened(draft), CHEESE, CARD));

    expect(next.draft.submission).toMatchObject({
      kind: 'editing',
      rejection: { paths: ['items.2.note'], formatPaths: ['items.2.note'] },
    });
  });

  it('lässt eine Ablehnung beim Öffnen und Schließen ohne Änderung stehen', () => {
    const draft = rejected(['items.0.quantity'], 'invalid_input');

    expect(ok(closePieces(draft, opened(draft)))).toBe(draft);
  });
});

describe('order-draft: Stücke im gesperrten Entwurf', () => {
  it('lehnt jede Änderung ab und lässt den Entwurf beim Schließen, wie er ist', () => {
    const draft = large23Times(2);
    const group = opened(draft);
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = { ok: false, reason: 'locked' };

    expect(changePieceVariant(sent.draft, group, SMALL_23, CARD)).toEqual(locked);
    expect(addPieceOption(sent.draft, group, CHEESE, CARD)).toEqual(locked);
    expect(removePieceOption(sent.draft, group, CHEESE)).toEqual(locked);
    expect(setPieceNote(sent.draft, group, NOTE)).toEqual(locked);
    expect(addPiece(sent.draft, group)).toEqual(locked);
    expect(removePiece(sent.draft, group, pieceId(group, 0))).toEqual(locked);
    expect(removeAllPieces(sent.draft, group)).toEqual(locked);
    expect(closePieces(sent.draft, group)).toEqual(locked);
  });
});
