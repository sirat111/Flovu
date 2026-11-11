import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  OrderQuoteDraftSchema,
} from '@fluvo/schemas';
import { withExtra, withNote } from './draft-lines.test-support';
import {
  addItem,
  addPieceOption,
  applySendOutcome,
  changePieceVariant,
  changeQuantity,
  closePieces,
  createDraft,
  openPieces,
  quoteDraftOf,
  removePieceOption,
  selectPiece,
  setManualTotal,
  setPieceNote,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
} from './order-draft';

// Extras und Notiz je Stück (Prototyp annahme-bestellung, Blatt „Extras und Notiz“): genau die Felder von
// `CreateOrderItem` — `option_ids` (höchstens `MAX_POSITION_OPTIONS`, keine doppelt) und `note` (höchstens
// `MAX_POSITION_NOTE_LENGTH`). Der Entwurf führt nur die Auswahl, nie einen Aufpreis; den rechnet der Server je
// Größe (Regel 5). Gleicher Artikel in gleicher Größe erhöht beim Aufnehmen nur eine Position ohne Extras und
// ohne Notiz. Sind zwei Positionen gleich (gleiche Extras, gleiche Notiz ohne Rand-Leerraum), fasst das
// Schließen des Blatts (`closePieces`) sie zusammen (`groupPieces` im Prototyp). Die Vorschau bekommt die
// Extras, nie die Notiz (die Notiz ändert keinen Betrag; `OrderQuoteDraftSchema` kennt sie nicht). Eine
// gesperrte Eingabe ist nicht änderbar und ihr Body bleibt derselbe. Die Größe wechselt `changePieceVariant`:
// Extras ohne Aufpreis in der neuen Größe fallen weg (welche das sind, sagt die Karte, der Entwurf kennt sie
// nicht). Erfundene IDs und Texte.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000c1';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';
const CHEESE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const ONION = '0e5e0e5e-0e5e-4e5e-8e5e-000000000002';

const NOTE = 'ohne Zwiebeln (erfunden)';

// Reihenfolge der Extras auf der Karte: Käse vor Zwiebeln.
const CARD: readonly string[] = [CHEESE, ONION];

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function optionId(n: number): string {
  return `0e5e0e5e-0e5e-4e5e-8e5e-${String(100 + n).padStart(12, '0')}`;
}

function pickupWithLarge23(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
}

// Blatt über die Position geöffnet; das Stück der Position ist gewählt.
function opened(draft: OrderDraft, lineId = 'p1'): PieceGroup {
  const opening = openPieces(draft, lineId);
  if (!opening.ok) throw new Error(`test setup: ${opening.reason}`);
  return opening.group;
}

// Blatt geöffnet und ohne weitere Änderung wieder geschlossen.
function closed(draft: OrderDraft, lineId: string): OrderDraft {
  return ok(closePieces(draft, opened(draft, lineId)));
}

interface Step {
  readonly draft: OrderDraft;
  readonly group: PieceGroup;
}

function step(edit: PieceEdit): Step {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return { draft: edit.draft, group: edit.group };
}

// Ein Extra über das Blatt aufgenommen und geschlossen.
function extraBySheet(draft: OrderDraft, optionIdToAdd: string, lineId = 'p1'): OrderDraft {
  return step(addPieceOption(draft, opened(draft, lineId), optionIdToAdd, CARD)).draft;
}

function noteBySheet(draft: OrderDraft, note: string, lineId = 'p1'): OrderDraft {
  return step(setPieceNote(draft, opened(draft, lineId), note)).draft;
}

function variantBySheet(
  draft: OrderDraft,
  variantId: string,
  priced: readonly string[],
  lineId = 'p1',
): OrderDraft {
  return step(changePieceVariant(draft, opened(draft, lineId), variantId, priced)).draft;
}

describe('order-draft: Grenzen aus dem Schema', () => {
  it('nimmt die Grenzen für Extras und Positionsnotiz aus @fluvo/schemas', () => {
    expect(MAX_POSITION_OPTIONS).toBe(10);
    expect(MAX_POSITION_NOTE_LENGTH).toBe(140);
  });
});

describe('order-draft: neue Position', () => {
  it('beginnt ohne Extras und ohne Notiz', () => {
    const draft = pickupWithLarge23();

    expect(draft.lines[0]).toMatchObject({ optionIds: [], note: '' });
  });
});

describe('order-draft: Extras eines Stücks', () => {
  it('nimmt ein Extra in die Position auf', () => {
    const draft = pickupWithLarge23();

    const next = extraBySheet(draft, CHEESE);

    expect(next.lines[0]?.optionIds).toEqual([CHEESE]);
    // Unverändert bleibt der Ausgangsentwurf (reine Funktion).
    expect(draft.lines[0]?.optionIds).toEqual([]);
  });

  it('nimmt dasselbe Extra nicht zweimal auf (das Schema lehnt Doppelte ab)', () => {
    const start = pickupWithLarge23();
    const first = step(addPieceOption(start, opened(start), CHEESE, CARD));

    const again = step(addPieceOption(first.draft, first.group, CHEESE, CARD));

    expect(again.draft.lines[0]?.optionIds).toEqual([CHEESE]);
    expect(again.group.pieces[0]?.optionIds).toEqual([CHEESE]);
    expect(again.draft).toBe(first.draft);
  });

  it('nimmt ein gewähltes Extra wieder heraus', () => {
    const start = pickupWithLarge23();
    const cheese = step(addPieceOption(start, opened(start), CHEESE, CARD));
    const both = step(addPieceOption(cheese.draft, cheese.group, ONION, CARD));

    const next = step(removePieceOption(both.draft, both.group, CHEESE));

    expect(next.draft.lines[0]?.optionIds).toEqual([ONION]);
  });

  it('lehnt mehr als 10 Extras je Stück als Grenze ab', () => {
    const start = pickupWithLarge23();
    let current = { draft: start, group: opened(start) };
    for (let n = 0; n < MAX_POSITION_OPTIONS; n += 1) {
      current = step(addPieceOption(current.draft, current.group, optionId(n), CARD));
    }

    const over = addPieceOption(current.draft, current.group, optionId(MAX_POSITION_OPTIONS), CARD);

    expect(over).toEqual({ ok: false, reason: 'option_limit', piece: 1 });
    expect(current.draft.lines[0]?.optionIds).toHaveLength(MAX_POSITION_OPTIONS);
  });

  it('meldet eine Position, die nicht mehr auf dem Zettel steht, als typisiertes Ergebnis', () => {
    const draft = pickupWithLarge23();
    const group = opened(draft);
    const gone = { ...draft, lines: [] };
    const unknown = { ok: false, reason: 'unknown_line' };

    expect(openPieces(draft, 'p99')).toEqual(unknown);
    expect(addPieceOption(gone, group, CHEESE, CARD)).toEqual(unknown);
    expect(removePieceOption(gone, group, CHEESE)).toEqual(unknown);
  });
});

describe('order-draft: Notiz eines Stücks', () => {
  it('hält die Notiz im Blatt so, wie sie getippt ist', () => {
    const draft = pickupWithLarge23();

    const next = step(setPieceNote(draft, opened(draft), `${NOTE} `));

    expect(next.group.pieces[0]?.note).toBe(`${NOTE} `);
  });

  it(`lässt genau ${MAX_POSITION_NOTE_LENGTH} Zeichen zu und lehnt mehr als Grenze ab`, () => {
    const draft = pickupWithLarge23();
    const group = opened(draft);

    expect(setPieceNote(draft, group, 'x'.repeat(MAX_POSITION_NOTE_LENGTH)).ok).toBe(true);
    expect(setPieceNote(draft, group, 'x'.repeat(MAX_POSITION_NOTE_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'field_limit',
      piece: 1,
    });
  });

  it('meldet eine Position, die nicht mehr auf dem Zettel steht, als typisiertes Ergebnis', () => {
    const draft = pickupWithLarge23();

    expect(setPieceNote({ ...draft, lines: [] }, opened(draft), NOTE)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
  });
});

describe('order-draft: gleicher Artikel nach Extras oder Notiz', () => {
  it('legt beim Aufnehmen eine neue Zeile an, wenn die vorhandene Extras hat', () => {
    const withCheese = extraBySheet(pickupWithLarge23(), CHEESE);

    const draft = ok(addItem(withCheese, ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => [line.quantity, line.optionIds])).toEqual([
      [1, [CHEESE]],
      [1, []],
    ]);
  });

  it('legt beim Aufnehmen eine neue Zeile an, wenn die vorhandene eine Notiz hat', () => {
    const noted = noteBySheet(pickupWithLarge23(), NOTE);

    const draft = ok(addItem(noted, ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => line.note)).toEqual([NOTE, '']);
  });

  it('erhöht die Position ohne Extras, auch wenn davor eine mit Extras steht', () => {
    const draft = ok(addItem(extraBySheet(pickupWithLarge23(), CHEESE), ITEM_23, LARGE_23));

    const again = ok(addItem(draft, ITEM_23, LARGE_23));

    expect(again.lines.map((line) => line.quantity)).toEqual([1, 2]);
  });
});

describe('order-draft: gleiche Positionen zusammenfassen', () => {
  // Zwei Zeilen „23 groß“: die erste mit extra Käse, die zweite ohne.
  function twoLines(): OrderDraft {
    return ok(addItem(withExtra(pickupWithLarge23(), 'p1', CHEESE), ITEM_23, LARGE_23));
  }

  it('fasst eine Position mit einer gleichen zusammen und addiert die Mengen', () => {
    const draft = withExtra(twoLines(), 'p2', CHEESE);

    const merged = closed(draft, 'p2');

    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0]).toMatchObject({
      lineId: 'p1',
      itemId: ITEM_23,
      variantId: LARGE_23,
      quantity: 2,
      choiceIds: [],
      optionIds: [CHEESE],
    });
  });

  it('fasst schon zusammen, sobald das Blatt ein Stück dem anderen gleich macht', () => {
    const draft = twoLines();

    const next = step(addPieceOption(draft, opened(draft, 'p2'), CHEESE, CARD));

    expect(next.draft.lines).toHaveLength(1);
    expect(next.draft.lines[0]).toMatchObject({ lineId: 'p1', quantity: 2, optionIds: [CHEESE] });
  });

  it('vergleicht Extras als Menge, unabhängig von der Reihenfolge', () => {
    const first = withExtra(withExtra(pickupWithLarge23(), 'p1', CHEESE), 'p1', ONION);
    const second = ok(addItem(first, ITEM_23, LARGE_23));
    const draft = withExtra(withExtra(second, 'p2', ONION), 'p2', CHEESE);

    expect(closed(draft, 'p2').lines).toHaveLength(1);
  });

  it('vergleicht die Notiz ohne Rand-Leerraum', () => {
    const first = withNote(pickupWithLarge23(), 'p1', NOTE);
    const draft = withNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', `  ${NOTE} `);

    const merged = closed(draft, 'p2');

    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0]?.quantity).toBe(2);
  });

  it('lässt Positionen mit verschiedener Notiz getrennt', () => {
    const first = withNote(pickupWithLarge23(), 'p1', NOTE);
    const draft = withNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', 'extra scharf (erfunden)');

    expect(closed(draft, 'p2').lines).toHaveLength(2);
  });

  it('lässt Positionen mit verschiedenen Extras getrennt', () => {
    const draft = withExtra(twoLines(), 'p2', ONION);

    expect(closed(draft, 'p2').lines).toHaveLength(2);
  });

  it('lässt verschiedene Größen und verschiedene Artikel getrennt', () => {
    const small = ok(addItem(withExtra(pickupWithLarge23(), 'p1', CHEESE), ITEM_23, SMALL_23));
    const sizes = withExtra(small, 'p2', CHEESE);
    expect(closed(sizes, 'p2').lines).toHaveLength(2);

    const other = ok(addItem(withNote(pickupWithLarge23(), 'p1', NOTE), ITEM_41, ONLY_41));
    const items = withNote(other, 'p2', NOTE);
    expect(closed(items, 'p2').lines).toHaveLength(2);
  });

  it(`fasst nicht über ${MAX_POSITION_QUANTITY} Stück zusammen — keine Menge geht verloren`, () => {
    let draft = twoLines();
    for (let n = 1; n < MAX_POSITION_QUANTITY; n += 1) draft = ok(changeQuantity(draft, 'p1', 1));
    draft = withExtra(draft, 'p2', CHEESE);

    const merged = closed(draft, 'p2');

    expect(merged.lines.map((line) => line.quantity)).toEqual([MAX_POSITION_QUANTITY, 1]);
  });

  it('gibt ohne gleiche Position denselben Entwurf zurück', () => {
    const draft = twoLines();

    expect(closed(draft, 'p1')).toBe(draft);
  });

  it('ändert einen gesperrten Entwurf nicht', () => {
    const draft = withExtra(twoLines(), 'p2', CHEESE);
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(closePieces(sent.draft, opened(draft, 'p2'))).toEqual({ ok: false, reason: 'locked' });
    expect(openPieces(sent.draft, 'p2')).toEqual({ ok: false, reason: 'locked' });
  });
});

describe('order-draft: Body mit Extras und Notiz', () => {
  function withExtrasAndNote(): OrderDraft {
    const cheese = extraBySheet(pickupWithLarge23(), CHEESE);
    const both = extraBySheet(cheese, ONION);
    const noted = noteBySheet(both, `  ${NOTE}  `);
    return ok(addItem(noted, ITEM_41, ONLY_41));
  }

  it('schickt je Position die gewählten Extras und die Notiz ohne Rand-Leerraum', () => {
    const sent = submitDraft(withExtrasAndNote(), null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(sent.body.items).toEqual([
      {
        item_id: ITEM_23,
        variant_id: LARGE_23,
        quantity: 1,
        option_ids: [CHEESE, ONION],
        note: NOTE,
      },
      { item_id: ITEM_41, variant_id: ONLY_41, quantity: 1 },
    ]);
    expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
  });

  it('schneidet Rand-Leerraum im Body auch dann ab, wenn er im Entwurf steht', () => {
    const sent = submitDraft(withNote(pickupWithLarge23(), 'p1', `  ${NOTE}  `), null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(sent.body.items[0]).toMatchObject({ note: NOTE });
  });

  it('lässt eine Notiz aus nur Leerraum weg (das Schema verlangt mindestens ein Zeichen)', () => {
    for (const draft of [
      noteBySheet(pickupWithLarge23(), '   '),
      withNote(pickupWithLarge23(), 'p1', '   '),
    ]) {
      const sent = submitDraft(draft, null);
      if (!sent.ok) throw new Error('test setup: submit');

      expect(sent.body.items[0]).not.toHaveProperty('note');
      expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
    }
  });

  it('schickt zwei getrennte Positionen mit verschiedener Notiz als zwei Positionen', () => {
    const first = withNote(pickupWithLarge23(), 'p1', NOTE);
    const draft = withNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', 'extra scharf (erfunden)');
    const sent = submitDraft(closed(draft, 'p2'), null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(sent.body.items.map((item) => item.note)).toEqual([NOTE, 'extra scharf (erfunden)']);
  });

  it('schickt der Vorschau die Extras, aber nie die Notiz', () => {
    const quote = quoteDraftOf(withExtrasAndNote());

    expect(quote?.items).toEqual([
      { item_id: ITEM_23, variant_id: LARGE_23, quantity: 1, option_ids: [CHEESE, ONION] },
      { item_id: ITEM_41, variant_id: ONLY_41, quantity: 1 },
    ]);
    expect(OrderQuoteDraftSchema.safeParse(quote).success).toBe(true);
  });

  it('ändert die Vorschau nicht, wenn sich nur die Notiz ändert', () => {
    const draft = pickupWithLarge23();
    const noted = noteBySheet(draft, NOTE);

    expect(JSON.stringify(quoteDraftOf(noted))).toBe(JSON.stringify(quoteDraftOf(draft)));
  });
});

describe('order-draft: gesperrte Eingabe', () => {
  function lockedDraft() {
    const draft = noteBySheet(extraBySheet(pickupWithLarge23(), CHEESE), NOTE);
    const group = opened(draft);
    const sent = submitDraft(draft, 1300);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    return { locked, group, body: sent.body };
  }

  it('lehnt Extras und Notiz an einer gesperrten Eingabe ab', () => {
    const { locked, group } = lockedDraft();

    expect(addPieceOption(locked, group, ONION, CARD)).toEqual({ ok: false, reason: 'locked' });
    expect(removePieceOption(locked, group, CHEESE)).toEqual({ ok: false, reason: 'locked' });
    expect(setPieceNote(locked, group, 'anders (erfunden)')).toEqual({
      ok: false,
      reason: 'locked',
    });
  });

  it('schickt beim erneuten Versuch genau denselben Body mit Extras und Notiz', () => {
    const { locked, body } = lockedDraft();

    const again = submitDraft(locked, null);

    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.body).toBe(body);
    expect(again.body.items[0]).toMatchObject({ option_ids: [CHEESE], note: NOTE });
  });
});

describe('order-draft: Reihenfolge der Extras', () => {
  it('ordnet gewählte Extras nach der übergebenen Kartenreihenfolge', () => {
    const start = pickupWithLarge23();
    const onion = step(addPieceOption(start, opened(start), ONION, CARD));

    const both = step(addPieceOption(onion.draft, onion.group, CHEESE, CARD));

    expect(both.draft.lines[0]?.optionIds).toEqual([CHEESE, ONION]);
  });
});

describe('order-draft: Zusammenfassen räumt Ablehnungen', () => {
  it('nimmt auch die Ablehnung der behaltenen Position weg', () => {
    const first = withExtra(pickupWithLarge23(), 'p1', CHEESE);
    const two = ok(addItem(first, ITEM_23, LARGE_23));
    const sent = submitDraft(two, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['items.0.option_ids', 'items.1.quantity'],
    });

    const merged = step(addPieceOption(rejected, opened(rejected, 'p2'), CHEESE, CARD)).draft;

    expect(merged.lines).toHaveLength(1);
    expect(merged.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('order-draft: Größe eines Stücks', () => {
  // Für „klein“ hat nur der Käse einen Aufpreis.
  const PRICED_SMALL: readonly string[] = [CHEESE];

  function withBothExtras(): OrderDraft {
    return extraBySheet(extraBySheet(pickupWithLarge23(), CHEESE), ONION);
  }

  it('wechselt die Größe und behält Menge, Notiz und die Extras, die es weiter gibt', () => {
    const noted = withNote(ok(changeQuantity(withBothExtras(), 'p1', 1)), 'p1', NOTE);

    const next = step(
      changePieceVariant(noted, selectPiece(opened(noted), null), SMALL_23, CARD),
    ).draft;

    expect(next.lines[0]).toEqual({
      lineId: 'p1',
      itemId: ITEM_23,
      variantId: SMALL_23,
      quantity: 2,
      choiceIds: [],
      optionIds: [CHEESE, ONION],
      removedIngredientIds: [],
      note: NOTE,
    });
    // Unverändert bleibt der Ausgangsentwurf (reine Funktion).
    expect(noted.lines[0]?.variantId).toBe(LARGE_23);
  });

  it('entfernt Extras ohne Aufpreis in der neuen Größe und lässt die übrigen in ihrer Reihenfolge', () => {
    const next = variantBySheet(withBothExtras(), SMALL_23, PRICED_SMALL);

    expect(next.lines[0]?.optionIds).toEqual([CHEESE]);
  });

  it('entfernt auch ein Extra, das nicht mehr auf der Karte steht', () => {
    const draft = withExtra(pickupWithLarge23(), 'p1', optionId(1));

    const next = variantBySheet(draft, SMALL_23, CARD);

    expect(next.lines[0]?.optionIds).toEqual([]);
  });

  it('liefert bei gleicher Größe denselben Entwurf, auch wenn ein Extra dort keinen Aufpreis hätte', () => {
    const draft = withBothExtras();

    expect(variantBySheet(draft, LARGE_23, [])).toBe(draft);
  });

  it('ändert nur das Gericht des Blatts', () => {
    const draft = ok(addItem(pickupWithLarge23(), ITEM_41, ONLY_41));

    const next = variantBySheet(draft, SMALL_23, CARD);

    expect(next.lines[1]).toBe(draft.lines[1]);
    expect(next.lines[0]?.variantId).toBe(SMALL_23);
  });

  it('erledigt die Ablehnung dieser Position und lässt die einer anderen stehen', () => {
    const two = ok(addItem(pickupWithLarge23(), ITEM_41, ONLY_41));
    const sent = submitDraft(two, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['items.0.variant_id', 'items.1.quantity'],
    });

    const next = variantBySheet(rejected, SMALL_23, CARD);

    expect(next.submission).toMatchObject({
      kind: 'editing',
      rejection: { error: 'invalid_input', paths: ['items.1.quantity'] },
    });
  });

  it('erledigt eine Ablehnung ohne Stelle (Position ohne Preis) wie jede Änderung einer Position', () => {
    const sent = submitDraft(pickupWithLarge23(), null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'price_missing',
      paths: [],
    });

    const next = variantBySheet(rejected, SMALL_23, CARD);

    expect(next.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('lehnt die Änderung an einer gesperrten Eingabe ab; ihr Body bleibt derselbe', () => {
    const draft = withBothExtras();
    const group = opened(draft);
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });

    expect(changePieceVariant(locked, group, SMALL_23, CARD)).toEqual({
      ok: false,
      reason: 'locked',
    });
    expect(changePieceVariant(sent.draft, group, SMALL_23, CARD)).toEqual({
      ok: false,
      reason: 'locked',
    });
    const again = submitDraft(locked, null);
    if (!again.ok) throw new Error('test setup: submit');
    expect(again.body).toBe(sent.body);
  });

  it('meldet eine Position, die nicht mehr auf dem Zettel steht, als typisiertes Ergebnis', () => {
    const draft = pickupWithLarge23();

    expect(changePieceVariant({ ...draft, lines: [] }, opened(draft), SMALL_23, CARD)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
  });

  it('schickt Vorschau und Body mit der neuen Größe und den verbliebenen Extras', () => {
    const next = variantBySheet(withBothExtras(), SMALL_23, PRICED_SMALL);

    const quote = quoteDraftOf(next);
    expect(quote?.items).toEqual([
      { item_id: ITEM_23, variant_id: SMALL_23, quantity: 1, option_ids: [CHEESE] },
    ]);
    expect(OrderQuoteDraftSchema.safeParse(quote).success).toBe(true);
    const sent = submitDraft(next, null);
    if (!sent.ok) throw new Error('test setup: submit');
    expect(sent.body.items).toEqual([
      { item_id: ITEM_23, variant_id: SMALL_23, quantity: 1, option_ids: [CHEESE] },
    ]);
    expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
  });

  it('lässt einen Gesamtpreis von Hand stehen: ob er gilt, sagt der Server', () => {
    const manual = ok(setManualTotal(pickupWithLarge23(), 999));

    expect(variantBySheet(manual, SMALL_23, CARD).manualTotalCents).toBe(999);
  });

  it('macht ein Stück einem anderen gleich: Sie sind sofort eine Position', () => {
    const two = ok(addItem(pickupWithLarge23(), ITEM_23, SMALL_23));

    const next = variantBySheet(two, LARGE_23, CARD, 'p2');

    expect(next.lines).toHaveLength(1);
    expect(next.lines[0]).toMatchObject({ lineId: 'p1', variantId: LARGE_23, quantity: 2 });
  });
});
