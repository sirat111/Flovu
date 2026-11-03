import { describe, expect, it } from 'vitest';
import {
  CreateOrderBodySchema,
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  OrderQuoteDraftSchema,
} from '@fluvo/schemas';
import {
  addItem,
  addOption,
  applySendOutcome,
  changeQuantity,
  changeVariant,
  createDraft,
  mergeTwins,
  quoteDraftOf,
  removeOption,
  setLineNote,
  setManualTotal,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Extras und Notiz je Position (Prototyp annahme-bestellung, Blatt „Extras und Notiz“): genau die Felder
// von `CreateOrderItem` — `option_ids` (höchstens `MAX_POSITION_OPTIONS`, keine doppelt) und `note`
// (höchstens `MAX_POSITION_NOTE_LENGTH`). Der Entwurf führt nur die Auswahl, nie einen Aufpreis; den
// rechnet der Server je Größe (Regel 5). Gleicher Artikel in gleicher Größe erhöht beim Aufnehmen nur
// eine Position ohne Extras und ohne Notiz. Wird eine Position durch Extras oder Notiz einer anderen
// gleich (gleiche Extras, gleiche Notiz ohne Rand-Leerraum), fasst `mergeTwins` beide zu einer Position
// zusammen (`twin` im Prototyp). Die Vorschau bekommt die Extras, nie die Notiz (die Notiz ändert keinen
// Betrag; `OrderQuoteDraftSchema` kennt sie nicht). Eine gesperrte Eingabe ist nicht änderbar und ihr
// Body bleibt derselbe. Die Größe einer Position wechselt `changeVariant`: Extras ohne Aufpreis in der
// neuen Größe fallen weg (welche das sind, sagt die Karte, der Entwurf kennt sie nicht). Erfundene IDs und
// Texte.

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

function lineIdAt(draft: OrderDraft, index: number): string {
  const line = draft.lines[index];
  if (line === undefined) throw new Error(`test setup: keine Zeile ${index}`);
  return line.lineId;
}

function pickupWithLarge23(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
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

describe('order-draft: Extras einer Position', () => {
  it('nimmt ein Extra in die Position auf', () => {
    const draft = pickupWithLarge23();

    const next = ok(addOption(draft, lineIdAt(draft, 0), CHEESE, CARD));

    expect(next.lines[0]?.optionIds).toEqual([CHEESE]);
    // Unverändert bleibt der Ausgangsentwurf (reine Funktion).
    expect(draft.lines[0]?.optionIds).toEqual([]);
  });

  it('nimmt dasselbe Extra nicht zweimal auf (das Schema lehnt Doppelte ab)', () => {
    const draft = ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD));

    const again = addOption(draft, 'p1', CHEESE, CARD);

    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(again.draft.lines[0]?.optionIds).toEqual([CHEESE]);
  });

  it('nimmt ein gewähltes Extra wieder heraus', () => {
    const draft = ok(
      addOption(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), 'p1', ONION, CARD),
    );

    const next = ok(removeOption(draft, 'p1', CHEESE));

    expect(next.lines[0]?.optionIds).toEqual([ONION]);
  });

  it('lehnt mehr als 10 Extras je Position als Grenze ab', () => {
    let draft = pickupWithLarge23();
    for (let n = 0; n < MAX_POSITION_OPTIONS; n += 1) {
      draft = ok(addOption(draft, 'p1', optionId(n), CARD));
    }

    const over = addOption(draft, 'p1', optionId(MAX_POSITION_OPTIONS), CARD);

    expect(over).toEqual({ ok: false, reason: 'option_limit' });
    expect(draft.lines[0]?.optionIds).toHaveLength(MAX_POSITION_OPTIONS);
  });

  it('meldet eine unbekannte Position als typisiertes Ergebnis', () => {
    expect(addOption(pickupWithLarge23(), 'p99', CHEESE, CARD)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
    expect(removeOption(pickupWithLarge23(), 'p99', CHEESE)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
  });
});

describe('order-draft: Notiz einer Position', () => {
  it('setzt die Notiz einer Position so, wie sie getippt ist', () => {
    const next = ok(setLineNote(pickupWithLarge23(), 'p1', `${NOTE} `));

    expect(next.lines[0]?.note).toBe(`${NOTE} `);
  });

  it(`lässt genau ${MAX_POSITION_NOTE_LENGTH} Zeichen zu und lehnt mehr als Grenze ab`, () => {
    const draft = pickupWithLarge23();

    expect(setLineNote(draft, 'p1', 'x'.repeat(MAX_POSITION_NOTE_LENGTH)).ok).toBe(true);
    expect(setLineNote(draft, 'p1', 'x'.repeat(MAX_POSITION_NOTE_LENGTH + 1))).toEqual({
      ok: false,
      reason: 'field_limit',
    });
  });

  it('meldet eine unbekannte Position als typisiertes Ergebnis', () => {
    expect(setLineNote(pickupWithLarge23(), 'p99', NOTE)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
  });
});

describe('order-draft: gleicher Artikel nach Extras oder Notiz', () => {
  it('legt beim Aufnehmen eine neue Zeile an, wenn die vorhandene Extras hat', () => {
    const withCheese = ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD));

    const draft = ok(addItem(withCheese, ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => [line.quantity, line.optionIds])).toEqual([
      [1, [CHEESE]],
      [1, []],
    ]);
  });

  it('legt beim Aufnehmen eine neue Zeile an, wenn die vorhandene eine Notiz hat', () => {
    const withNote = ok(setLineNote(pickupWithLarge23(), 'p1', NOTE));

    const draft = ok(addItem(withNote, ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(2);
    expect(draft.lines.map((line) => line.note)).toEqual([NOTE, '']);
  });

  it('erhöht die Position ohne Extras, auch wenn davor eine mit Extras steht', () => {
    const draft = ok(
      addItem(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), ITEM_23, LARGE_23),
    );

    const again = ok(addItem(draft, ITEM_23, LARGE_23));

    expect(again.lines.map((line) => line.quantity)).toEqual([1, 2]);
  });
});

describe('order-draft: gleiche Positionen zusammenfassen', () => {
  // Zwei Zeilen „23 groß“: die erste mit extra Käse, die zweite ohne.
  function twoLines(): OrderDraft {
    const first = ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD));
    return ok(addItem(first, ITEM_23, LARGE_23));
  }

  it('fasst eine Position mit einer gleichen zusammen und addiert die Mengen', () => {
    const draft = ok(addOption(twoLines(), 'p2', CHEESE, CARD));

    const merged = mergeTwins(draft, 'p2');

    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0]).toMatchObject({
      lineId: 'p1',
      itemId: ITEM_23,
      variantId: LARGE_23,
      quantity: 2,
      optionIds: [CHEESE],
    });
  });

  it('vergleicht Extras als Menge, unabhängig von der Reihenfolge', () => {
    const first = ok(
      addOption(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), 'p1', ONION, CARD),
    );
    const second = ok(addItem(first, ITEM_23, LARGE_23));
    const draft = ok(addOption(ok(addOption(second, 'p2', ONION, [])), 'p2', CHEESE, []));

    expect(mergeTwins(draft, 'p2').lines).toHaveLength(1);
  });

  it('vergleicht die Notiz ohne Rand-Leerraum', () => {
    const first = ok(setLineNote(pickupWithLarge23(), 'p1', NOTE));
    const draft = ok(setLineNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', `  ${NOTE} `));

    const merged = mergeTwins(draft, 'p2');

    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0]?.quantity).toBe(2);
  });

  it('lässt Positionen mit verschiedener Notiz getrennt', () => {
    const first = ok(setLineNote(pickupWithLarge23(), 'p1', NOTE));
    const draft = ok(
      setLineNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', 'extra scharf (erfunden)'),
    );

    expect(mergeTwins(draft, 'p2').lines).toHaveLength(2);
  });

  it('lässt Positionen mit verschiedenen Extras getrennt', () => {
    const draft = ok(addOption(twoLines(), 'p2', ONION, CARD));

    expect(mergeTwins(draft, 'p2').lines).toHaveLength(2);
  });

  it('lässt verschiedene Größen und verschiedene Artikel getrennt', () => {
    const small = ok(
      addItem(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), ITEM_23, SMALL_23),
    );
    const sizes = ok(addOption(small, 'p2', CHEESE, CARD));
    expect(mergeTwins(sizes, 'p2').lines).toHaveLength(2);

    const other = ok(addItem(ok(setLineNote(pickupWithLarge23(), 'p1', NOTE)), ITEM_41, ONLY_41));
    const items = ok(setLineNote(other, 'p2', NOTE));
    expect(mergeTwins(items, 'p2').lines).toHaveLength(2);
  });

  it(`fasst nicht über ${MAX_POSITION_QUANTITY} Stück zusammen — keine Menge geht verloren`, () => {
    let draft = twoLines();
    for (let n = 1; n < MAX_POSITION_QUANTITY; n += 1) draft = ok(changeQuantity(draft, 'p1', 1));
    draft = ok(addOption(draft, 'p2', CHEESE, CARD));

    const merged = mergeTwins(draft, 'p2');

    expect(merged.lines.map((line) => line.quantity)).toEqual([MAX_POSITION_QUANTITY, 1]);
  });

  it('gibt ohne gleiche Position denselben Entwurf zurück', () => {
    const draft = twoLines();

    expect(mergeTwins(draft, 'p1')).toBe(draft);
  });

  it('ändert einen gesperrten Entwurf nicht', () => {
    const draft = ok(addOption(twoLines(), 'p2', CHEESE, CARD));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(mergeTwins(sent.draft, 'p2')).toBe(sent.draft);
  });
});

describe('order-draft: Body mit Extras und Notiz', () => {
  function withExtrasAndNote(): OrderDraft {
    const cheese = ok(
      addOption(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), 'p1', ONION, CARD),
    );
    const noted = ok(setLineNote(cheese, 'p1', `  ${NOTE}  `));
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

  it('lässt eine Notiz aus nur Leerraum weg (das Schema verlangt mindestens ein Zeichen)', () => {
    const draft = ok(setLineNote(pickupWithLarge23(), 'p1', '   '));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');

    expect(sent.body.items[0]).not.toHaveProperty('note');
    expect(CreateOrderBodySchema.safeParse(sent.body).success).toBe(true);
  });

  it('schickt zwei getrennte Positionen mit verschiedener Notiz als zwei Positionen', () => {
    const first = ok(setLineNote(pickupWithLarge23(), 'p1', NOTE));
    const draft = ok(
      setLineNote(ok(addItem(first, ITEM_23, LARGE_23)), 'p2', 'extra scharf (erfunden)'),
    );
    const sent = submitDraft(mergeTwins(draft, 'p2'), null);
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
    const noted = ok(setLineNote(draft, 'p1', NOTE));

    expect(JSON.stringify(quoteDraftOf(noted))).toBe(JSON.stringify(quoteDraftOf(draft)));
  });
});

describe('order-draft: gesperrte Eingabe', () => {
  function lockedDraft() {
    const draft = ok(
      setLineNote(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), 'p1', NOTE),
    );
    const sent = submitDraft(draft, 1300);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    return { locked, body: sent.body };
  }

  it('lehnt Extras und Notiz an einer gesperrten Eingabe ab', () => {
    const { locked } = lockedDraft();

    expect(addOption(locked, 'p1', ONION, CARD)).toEqual({ ok: false, reason: 'locked' });
    expect(removeOption(locked, 'p1', CHEESE)).toEqual({ ok: false, reason: 'locked' });
    expect(setLineNote(locked, 'p1', 'anders (erfunden)')).toEqual({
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
    const onion = ok(addOption(pickupWithLarge23(), 'p1', ONION, CARD));

    const both = ok(addOption(onion, 'p1', CHEESE, CARD));

    expect(both.lines[0]?.optionIds).toEqual([CHEESE, ONION]);
  });
});

describe('order-draft: Zusammenfassen räumt Ablehnungen', () => {
  it('nimmt auch die Ablehnung der behaltenen Position weg', () => {
    const first = ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD));
    const two = ok(addItem(first, ITEM_23, LARGE_23));
    const sent = submitDraft(two, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const rejected = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'invalid_input',
      paths: ['items.0.option_ids', 'items.1.quantity'],
    });
    const same = ok(addOption(rejected, 'p2', CHEESE, CARD));

    const merged = mergeTwins(same, 'p2');

    expect(merged.lines).toHaveLength(1);
    expect(merged.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('order-draft: Größe einer Position', () => {
  // Für „klein“ hat nur der Käse einen Aufpreis.
  const PRICED_SMALL: readonly string[] = [CHEESE];

  function withBothExtras(): OrderDraft {
    return ok(addOption(ok(addOption(pickupWithLarge23(), 'p1', CHEESE, CARD)), 'p1', ONION, CARD));
  }

  it('wechselt die Größe und behält Menge, Notiz und die Extras, die es weiter gibt', () => {
    const noted = ok(setLineNote(ok(changeQuantity(withBothExtras(), 'p1', 1)), 'p1', NOTE));

    const next = ok(changeVariant(noted, 'p1', SMALL_23, CARD));

    expect(next.lines[0]).toEqual({
      lineId: 'p1',
      itemId: ITEM_23,
      variantId: SMALL_23,
      quantity: 2,
      optionIds: [CHEESE, ONION],
      note: NOTE,
    });
    // Unverändert bleibt der Ausgangsentwurf (reine Funktion).
    expect(noted.lines[0]?.variantId).toBe(LARGE_23);
  });

  it('entfernt Extras ohne Aufpreis in der neuen Größe und lässt die übrigen in ihrer Reihenfolge', () => {
    const next = ok(changeVariant(withBothExtras(), 'p1', SMALL_23, PRICED_SMALL));

    expect(next.lines[0]?.optionIds).toEqual([CHEESE]);
  });

  it('entfernt auch ein Extra, das nicht mehr auf der Karte steht', () => {
    const gone = optionId(1);
    const draft = ok(addOption(pickupWithLarge23(), 'p1', gone, CARD));

    const next = ok(changeVariant(draft, 'p1', SMALL_23, CARD));

    expect(next.lines[0]?.optionIds).toEqual([]);
  });

  it('liefert bei gleicher Größe denselben Entwurf, auch wenn ein Extra dort keinen Aufpreis hätte', () => {
    const draft = withBothExtras();

    const same = ok(changeVariant(draft, 'p1', LARGE_23, []));

    expect(same).toBe(draft);
  });

  it('ändert nur die gewählte Position', () => {
    const draft = ok(addItem(pickupWithLarge23(), ITEM_41, ONLY_41));

    const next = ok(changeVariant(draft, 'p1', SMALL_23, CARD));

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

    const next = ok(changeVariant(rejected, 'p1', SMALL_23, CARD));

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

    const next = ok(changeVariant(rejected, 'p1', SMALL_23, CARD));

    expect(next.submission).toMatchObject({ kind: 'editing', rejection: null });
  });

  it('lehnt die Änderung an einer gesperrten Eingabe ab; ihr Body bleibt derselbe', () => {
    const sent = submitDraft(withBothExtras(), null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });

    expect(changeVariant(locked, 'p1', SMALL_23, CARD)).toEqual({ ok: false, reason: 'locked' });
    expect(changeVariant(sent.draft, 'p1', SMALL_23, CARD)).toEqual({
      ok: false,
      reason: 'locked',
    });
    const again = submitDraft(locked, null);
    if (!again.ok) throw new Error('test setup: submit');
    expect(again.body).toBe(sent.body);
  });

  it('meldet eine unbekannte Position als typisiertes Ergebnis', () => {
    expect(changeVariant(pickupWithLarge23(), 'p99', SMALL_23, CARD)).toEqual({
      ok: false,
      reason: 'unknown_line',
    });
  });

  it('schickt Vorschau und Body mit der neuen Größe und den verbliebenen Extras', () => {
    const next = ok(changeVariant(withBothExtras(), 'p1', SMALL_23, PRICED_SMALL));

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

    expect(ok(changeVariant(manual, 'p1', SMALL_23, CARD)).manualTotalCents).toBe(999);
  });

  it('macht eine Position einer anderen gleich: erst das Zusammenfassen beim Schließen legt sie zusammen', () => {
    const two = ok(addItem(pickupWithLarge23(), ITEM_23, SMALL_23));

    const next = ok(changeVariant(two, 'p2', LARGE_23, CARD));

    expect(next.lines).toHaveLength(2);
    const merged = mergeTwins(next, 'p2');
    expect(merged.lines).toHaveLength(1);
    expect(merged.lines[0]).toMatchObject({ lineId: 'p1', variantId: LARGE_23, quantity: 2 });
  });
});
