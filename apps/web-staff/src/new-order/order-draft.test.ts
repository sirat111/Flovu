import { describe, expect, it } from 'vitest';
import { MAX_ORDER_POSITIONS, MAX_POSITION_QUANTITY, OrderQuoteDraftSchema } from '@fluvo/schemas';
import {
  activeDraft,
  addItem,
  changeQuantity,
  createDraft,
  emptyDrafts,
  newDraftId,
  openDraft,
  quoteDraftOf,
  removeLine,
  setOrderType,
  updateDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Entwurf einer Bestellung von Hand, bevor sie angelegt wird: Bestellart und Positionen (Artikel,
// Größe, Menge) — keine Preise, keine Summen; die rechnet nur der Server (Regel 5). Jede Eingabe ist
// ein eigener Entwurf mit eigener ID, damit später mehrere Eingaben nebeneinander offen sein können.
// Die Grenzen kommen aus dem Schema (höchstens 50 Positionen, Menge 1 bis 99). Erwartbares (Grenze
// erreicht, Zeile unbekannt) ist ein typisiertes Ergebnis, nichts wird geworfen. Erfundene IDs.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const DRAFT_B = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000b';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const ITEM_41 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000041';
const SMALL_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ONLY_41 = '0c3c0c3c-0c3c-4c3c-8c3c-000000004101';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

// Eine Größe je Artikel-Nummer, um viele verschiedene Positionen zu bauen.
function itemId(n: number): string {
  return `0d4d0d4d-0d4d-4d4d-8d4d-${String(n).padStart(12, '0')}`;
}

describe('order-draft: neuer Entwurf', () => {
  it('beginnt leer mit seiner ID und Bestellart', () => {
    const draft = createDraft(DRAFT_A, 'pickup');

    expect(draft.id).toBe(DRAFT_A);
    expect(draft.orderType).toBe('pickup');
    expect(draft.lines).toEqual([]);
  });
});

describe('order-draft: Positionen aufnehmen', () => {
  it('nimmt einen Artikel in einer Größe mit Menge 1 auf', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0]).toMatchObject({ itemId: ITEM_23, variantId: LARGE_23, quantity: 1 });
  });

  it('erhöht bei gleichem Artikel in gleicher Größe die Menge statt einer neuen Zeile', () => {
    let draft = createDraft(DRAFT_A, 'pickup');
    draft = ok(addItem(draft, ITEM_23, LARGE_23));
    draft = ok(addItem(draft, ITEM_23, LARGE_23));

    expect(draft.lines).toHaveLength(1);
    expect(draft.lines[0]?.quantity).toBe(2);
  });

  it('führt eine andere Größe desselben Artikels als eigene Zeile, in Reihenfolge der Aufnahme', () => {
    let draft = createDraft(DRAFT_A, 'pickup');
    draft = ok(addItem(draft, ITEM_23, LARGE_23));
    draft = ok(addItem(draft, ITEM_41, ONLY_41));
    draft = ok(addItem(draft, ITEM_23, SMALL_23));

    expect(draft.lines.map((line) => line.variantId)).toEqual([LARGE_23, ONLY_41, SMALL_23]);
    expect(new Set(draft.lines.map((line) => line.lineId)).size).toBe(3);
  });

  it('ändert den bisherigen Entwurf nicht (neuer Wert statt Änderung an Ort und Stelle)', () => {
    const before = createDraft(DRAFT_A, 'pickup');

    ok(addItem(before, ITEM_23, LARGE_23));

    expect(before.lines).toEqual([]);
  });

  it(`nimmt höchstens ${MAX_ORDER_POSITIONS} Positionen auf und meldet die Grenze`, () => {
    let draft = createDraft(DRAFT_A, 'pickup');
    for (let n = 1; n <= MAX_ORDER_POSITIONS; n += 1) {
      draft = ok(addItem(draft, itemId(n), itemId(1000 + n)));
    }

    const edit = addItem(draft, itemId(999), itemId(1999));

    expect(edit).toEqual({ ok: false, reason: 'position_limit' });
    expect(draft.lines).toHaveLength(MAX_ORDER_POSITIONS);
  });

  it(`erhöht beim Aufnehmen über die Grenze von ${MAX_POSITION_QUANTITY} nicht weiter`, () => {
    let draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
    const lineId = draft.lines[0]?.lineId ?? '';
    for (let n = 1; n < MAX_POSITION_QUANTITY; n += 1) {
      draft = ok(changeQuantity(draft, lineId, 1));
    }

    expect(addItem(draft, ITEM_23, LARGE_23)).toEqual({ ok: false, reason: 'quantity_limit' });
    expect(draft.lines[0]?.quantity).toBe(MAX_POSITION_QUANTITY);
  });
});

describe('order-draft: Menge ändern und entfernen', () => {
  function withOneLine(): { readonly draft: OrderDraft; readonly lineId: string } {
    const draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
    return { draft, lineId: draft.lines[0]?.lineId ?? '' };
  }

  it('erhöht und senkt die Menge um eins', () => {
    const { draft, lineId } = withOneLine();

    const up = ok(changeQuantity(ok(changeQuantity(draft, lineId, 1)), lineId, 1));
    expect(up.lines[0]?.quantity).toBe(3);

    const down = ok(changeQuantity(up, lineId, -1));
    expect(down.lines[0]?.quantity).toBe(2);
  });

  it('entfernt die Zeile, wenn die Menge unter 1 fiele', () => {
    const { draft, lineId } = withOneLine();

    const after = ok(changeQuantity(draft, lineId, -1));

    expect(after.lines).toEqual([]);
  });

  it(`meldet die Grenze bei Menge ${MAX_POSITION_QUANTITY} und lässt sie stehen`, () => {
    const start = withOneLine();
    const { lineId } = start;
    let { draft } = start;
    for (let n = 1; n < MAX_POSITION_QUANTITY; n += 1) {
      draft = ok(changeQuantity(draft, lineId, 1));
    }

    expect(changeQuantity(draft, lineId, 1)).toEqual({ ok: false, reason: 'quantity_limit' });
    expect(draft.lines[0]?.quantity).toBe(MAX_POSITION_QUANTITY);
  });

  it('entfernt eine Zeile ganz, die anderen bleiben', () => {
    let draft = createDraft(DRAFT_A, 'pickup');
    draft = ok(addItem(draft, ITEM_23, LARGE_23));
    draft = ok(addItem(draft, ITEM_41, ONLY_41));
    const first = draft.lines[0]?.lineId ?? '';

    const after = ok(removeLine(draft, first));

    expect(after.lines.map((line) => line.itemId)).toEqual([ITEM_41]);
  });

  it('meldet eine unbekannte Zeile, statt etwas zu ändern', () => {
    const { draft } = withOneLine();

    expect(changeQuantity(draft, 'unknown-line', 1)).toEqual({ ok: false, reason: 'unknown_line' });
    expect(removeLine(draft, 'unknown-line')).toEqual({ ok: false, reason: 'unknown_line' });
  });
});

describe('order-draft: Body der Vorschau', () => {
  it('baut für Abholung genau Bestellart und Positionen, gültig nach dem Schema der Vorschau', () => {
    let draft = createDraft(DRAFT_A, 'pickup');
    draft = ok(addItem(draft, ITEM_23, LARGE_23));
    draft = ok(addItem(draft, ITEM_23, LARGE_23));
    draft = ok(addItem(draft, ITEM_41, ONLY_41));

    const body = quoteDraftOf(draft);

    expect(body).toEqual({
      order_type: 'pickup',
      items: [
        { item_id: ITEM_23, variant_id: LARGE_23, quantity: 2 },
        { item_id: ITEM_41, variant_id: ONLY_41, quantity: 1 },
      ],
    });
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
  });

  it('baut für Mitnehmen denselben Body mit Bestellart „takeaway“', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'takeaway'), ITEM_23, SMALL_23));

    expect(quoteDraftOf(draft)).toEqual({
      order_type: 'takeaway',
      items: [{ item_id: ITEM_23, variant_id: SMALL_23, quantity: 1 }],
    });
  });

  it('trägt keine ID des Entwurfs, keine Zeilen-ID und keine Beträge', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));

    const text = JSON.stringify(quoteDraftOf(draft));

    expect(text).not.toContain(DRAFT_A);
    expect(text).not.toContain(draft.lines[0]?.lineId ?? '');
    expect(text).not.toMatch(/cents|price|total/);
  });

  it('gibt ohne Position keinen Body (nichts zu rechnen)', () => {
    expect(quoteDraftOf(createDraft(DRAFT_A, 'pickup'))).toBeNull();
  });

  it('fragt bei Lieferung ohne Ort ohne Adresse, gültig nach dem Schema der Vorschau', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'delivery'), ITEM_23, LARGE_23));

    const body = quoteDraftOf(draft);
    expect(body).toEqual({
      order_type: 'delivery',
      items: [{ item_id: ITEM_23, variant_id: LARGE_23, quantity: 1 }],
    });
    expect(OrderQuoteDraftSchema.safeParse(body).success).toBe(true);
  });

  it('behält beim Wechsel der Bestellart die Positionen', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));

    const switched = setOrderType(draft, 'takeaway');

    expect(switched.orderType).toBe('takeaway');
    expect(switched.lines).toEqual(draft.lines);
    expect(switched.id).toBe(DRAFT_A);
  });
});

describe('order-draft: mehrere Entwürfe', () => {
  it('hat zu Beginn keinen Entwurf', () => {
    expect(activeDraft(emptyDrafts())).toBeNull();
  });

  it('führt jeden geöffneten Entwurf unter seiner eigenen ID; der zuletzt geöffnete ist aktiv', () => {
    let state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');
    state = openDraft(state, DRAFT_B, 'takeaway');

    expect(state.drafts.map((draft) => draft.id)).toEqual([DRAFT_A, DRAFT_B]);
    expect(activeDraft(state)?.id).toBe(DRAFT_B);
    expect(activeDraft(state)?.orderType).toBe('takeaway');
  });

  it('ändert nur den Entwurf mit der genannten ID', () => {
    let state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');
    state = openDraft(state, DRAFT_B, 'pickup');

    state = updateDraft(state, DRAFT_A, (draft) => ok(addItem(draft, ITEM_23, LARGE_23)));

    expect(state.drafts.find((draft) => draft.id === DRAFT_A)?.lines).toHaveLength(1);
    expect(state.drafts.find((draft) => draft.id === DRAFT_B)?.lines).toEqual([]);
  });

  it('lässt den Zustand bei einer unbekannten ID unverändert', () => {
    const state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');

    const after = updateDraft(state, DRAFT_B, (draft) => ok(addItem(draft, ITEM_23, LARGE_23)));

    expect(after).toEqual(state);
  });
});

describe('order-draft: nichts ändern, wenn nichts zu ändern ist', () => {
  it('gibt bei gleicher Bestellart denselben Entwurf zurück (keine neue Fassung)', () => {
    const draft = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));

    expect(setOrderType(draft, 'pickup')).toBe(draft);
  });

  it('gibt denselben Zustand zurück, wenn die Änderung den Entwurf unverändert lässt', () => {
    const state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');

    expect(updateDraft(state, DRAFT_A, (draft) => draft)).toBe(state);
  });
});

describe('order-draft: ID eines Entwurfs', () => {
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  it('nimmt randomUUID, wo es das gibt', () => {
    expect(newDraftId({ randomUUID: () => DRAFT_B, getRandomValues: (array) => array })).toBe(
      DRAFT_B,
    );
  });

  it('baut ohne randomUUID (kein sicherer Kontext) eine zufällige UUID aus getRandomValues', () => {
    const source = {
      getRandomValues<T extends ArrayBufferView | null>(array: T): T {
        if (array instanceof Uint8Array) array.fill(0xab);
        return array;
      },
    };

    const id = newDraftId(source);

    expect(id).toMatch(UUID);
  });
});
