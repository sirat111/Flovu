import { describe, expect, it } from 'vitest';
import {
  MAX_DRAFTS,
  activeDraft,
  addItem,
  applySendOutcome,
  canOpenDraft,
  closeDraft,
  createDraft,
  draftHoldsWork,
  emptyDrafts,
  observeBusinessDay,
  openDraft,
  phoneTailOf,
  selectDraft,
  setCustomerField,
  setOrderType,
  submitDraft,
  updateDraft,
  type DraftEdit,
  type DraftsState,
  type OrderDraft,
} from './order-draft';

// Mehrere Eingaben nebeneinander (Prototyp annahme-bestellung, `MAX_DRAFTS`): höchstens drei offene
// Eingaben je Tablet. Umschalten ändert nur, welche Eingabe zu sehen ist — keine Eingabe verliert dabei
// etwas. Wird eine Eingabe geschlossen, rückt eine andere nach (die zuletzt geöffnete, wie im Prototyp); ist
// keine mehr da, ist keine offen. Erfundene IDs.

const DRAFT_A = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000a';
const DRAFT_B = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000b';
const DRAFT_C = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000c';
const DRAFT_D = '0a1a0a1a-0a1a-4a1a-8a1a-00000000000d';
const ITEM_23 = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const LARGE_23 = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: edit failed (${edit.reason})`);
  return edit.draft;
}

function three(): DraftsState {
  let state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');
  state = openDraft(state, DRAFT_B, 'takeaway');
  return openDraft(state, DRAFT_C, 'delivery');
}

function draftOf(state: DraftsState, id: string): OrderDraft | undefined {
  return state.drafts.find((draft) => draft.id === id);
}

describe('order-draft: höchstens drei offene Eingaben', () => {
  it('erlaubt drei offene Eingaben je Tablet, wie der Prototyp', () => {
    expect(MAX_DRAFTS).toBe(3);
  });

  it('kann bis zur Grenze eine weitere Eingabe öffnen, danach nicht mehr', () => {
    expect(canOpenDraft(emptyDrafts())).toBe(true);
    expect(canOpenDraft(openDraft(emptyDrafts(), DRAFT_A, 'pickup'))).toBe(true);
    expect(canOpenDraft(three())).toBe(false);
  });

  it('öffnet an der Grenze keine vierte Eingabe und lässt den Zustand unverändert', () => {
    const full = three();

    const after = openDraft(full, DRAFT_D, 'pickup');

    expect(after).toBe(full);
    expect(after.drafts.map((draft) => draft.id)).toEqual([DRAFT_A, DRAFT_B, DRAFT_C]);
    expect(activeDraft(after)?.id).toBe(DRAFT_C);
  });

  it('zählt auch angelegte und gesperrte Eingaben mit (sie stehen noch im Kopf)', () => {
    let state = openDraft(emptyDrafts(), DRAFT_A, 'pickup');
    state = updateDraft(state, DRAFT_A, (draft) => {
      const sent = submitDraft(ok(addItem(draft, ITEM_23, LARGE_23)), null);
      if (!sent.ok) throw new Error('test setup: submit');
      return applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    });
    state = openDraft(state, DRAFT_B, 'pickup');
    state = openDraft(state, DRAFT_C, 'pickup');

    expect(canOpenDraft(state)).toBe(false);
  });
});

describe('order-draft: zwischen Eingaben umschalten', () => {
  it('macht die gewählte Eingabe aktiv, ohne eine Eingabe zu ändern', () => {
    const before = three();

    const after = selectDraft(before, DRAFT_A);

    expect(after.activeId).toBe(DRAFT_A);
    expect(after.drafts).toEqual(before.drafts);
    for (const draft of before.drafts) expect(draftOf(after, draft.id)).toBe(draft);
  });

  it('lässt den Zustand bei der schon aktiven Eingabe gleich', () => {
    const state = three();

    expect(selectDraft(state, DRAFT_C)).toBe(state);
  });

  it('lässt den Zustand bei einer unbekannten Eingabe gleich', () => {
    const state = three();

    expect(selectDraft(state, DRAFT_D)).toBe(state);
  });
});

describe('order-draft: Eingabe schließen und nachrücken', () => {
  it('macht nach dem Schließen der aktiven Eingabe die zuletzt geöffnete übrige aktiv', () => {
    const state = three();

    const after = closeDraft(state, DRAFT_C);

    expect(after.drafts.map((draft) => draft.id)).toEqual([DRAFT_A, DRAFT_B]);
    expect(after.activeId).toBe(DRAFT_B);
  });

  it('lässt die aktive Eingabe aktiv, wenn eine andere geschlossen wird', () => {
    const state = selectDraft(three(), DRAFT_B);

    const after = closeDraft(state, DRAFT_A);

    expect(after.drafts.map((draft) => draft.id)).toEqual([DRAFT_B, DRAFT_C]);
    expect(after.activeId).toBe(DRAFT_B);
  });

  it('rückt auch nach, wenn die erste Eingabe die aktive war', () => {
    const state = selectDraft(three(), DRAFT_A);

    const after = closeDraft(state, DRAFT_A);

    expect(after.activeId).toBe(DRAFT_C);
  });

  it('gibt nach dem Schließen wieder Platz für eine neue Eingabe', () => {
    const after = closeDraft(three(), DRAFT_B);

    expect(canOpenDraft(after)).toBe(true);
  });
});

// --- Rufnummer bei Mitnehmen und nach dem Anlegen ------------------------------------------------------

describe('order-draft: Rufnummer bei Mitnehmen', () => {
  it('leert die Rufnummer beim Wechsel auf Mitnehmen (am Tresen gibt es keinen Anruf)', () => {
    const pickup = ok(
      setCustomerField(createDraft(DRAFT_A, 'pickup'), 'phone', '+49 30 23125 101'),
    );

    const takeaway = setOrderType(pickup, 'takeaway');

    expect(takeaway.orderType).toBe('takeaway');
    expect(takeaway.customer.phone).toBe('');
  });
});

describe('order-draft: letzte Ziffern nach dem Anlegen', () => {
  it('nimmt genau die letzten drei Ziffern, sonst keine', () => {
    expect(phoneTailOf('+49 30 23125 101')).toBe('101');
    expect(phoneTailOf('030-23 12-5 77')).toBe('577');
    expect(phoneTailOf('+4')).toBeNull();
    expect(phoneTailOf('')).toBeNull();
  });

  it('behält nach dem Anlegen nur die letzten drei Ziffern; volle Rufnummer und Body sind verworfen', () => {
    const filled = ok(
      setCustomerField(
        ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23)),
        'phone',
        '+49 30 23125 101',
      ),
    );
    const sent = submitDraft(filled, null);
    if (!sent.ok) throw new Error('test setup: submit');

    const created = applySendOutcome(sent.draft, sent.body, {
      status: 'created',
      orderId: '0e5e0e5e-0e5e-4e5e-8e5e-000000000042',
      orderNumber: '0042',
    });

    expect(created.customer.phone).toBe('');
    expect(created.submission).toEqual({
      kind: 'created',
      order: { orderId: '0e5e0e5e-0e5e-4e5e-8e5e-000000000042', orderNumber: '0042' },
      submittedTotal: null,
      phoneTail: '101',
    });
    expect(JSON.stringify(created)).not.toContain('23125');
  });
});

// --- Über den Tageswechsel mitgenommen -----------------------------------------------------------------

describe('order-draft: mitgenommene Eingabe bleibt beim Vortag', () => {
  function carriedSending(): { readonly state: DraftsState; readonly body: unknown } {
    const filled = ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
    const sent = submitDraft(filled, null);
    if (!sent.ok) throw new Error('test setup: submit');
    let state: DraftsState = {
      drafts: [sent.draft],
      activeId: DRAFT_A,
      businessDay: '2026-10-06',
      dayDiscards: 0,
    };
    state = observeBusinessDay(state, '2026-10-07');
    return { state, body: sent.body };
  }

  it('bleibt nach einer sicheren Ablehnung gesperrt und vom Vortag, statt wieder änderbar zu werden', () => {
    const { state } = carriedSending();
    const sending = state.drafts[0];
    if (sending?.submission.kind !== 'sending') throw new Error('test setup: sending');

    const after = applySendOutcome(sending, sending.submission.body, {
      status: 'rejected',
      error: 'closed',
      paths: [],
    });

    expect(after.submission.kind).toBe('locked');
    expect(after.carriedFrom).toBe('2026-10-06');
  });

  it('lässt eine Eingabe vom Vortag nicht mehr senden', () => {
    const { state } = carriedSending();
    const sending = state.drafts[0];
    if (sending?.submission.kind !== 'sending') throw new Error('test setup: sending');
    const locked = applySendOutcome(sending, sending.submission.body, { status: 'unclear' });

    const again = submitDraft(locked, null);

    expect(again).toEqual({ ok: false, reason: 'carried' });
  });
});

// Was ein Neuladen verlöre (ADR 0042): eine neue App-Fassung wartet, solange das für eine Eingabe gilt.
describe('order-draft: draftHoldsWork', () => {
  function filled(): OrderDraft {
    return ok(addItem(createDraft(DRAFT_A, 'pickup'), ITEM_23, LARGE_23));
  }
  function sent() {
    const result = submitDraft(filled(), null);
    if (!result.ok) throw new Error('test setup: submit');
    return result;
  }

  it('hält eine leere Eingabe nicht, auch nicht mit gewählter Bestellart', () => {
    expect(draftHoldsWork(createDraft(DRAFT_A, 'delivery'))).toBe(false);
    expect(draftHoldsWork(createDraft(DRAFT_A, 'pickup'))).toBe(false);
  });

  it('hält eine Eingabe mit Position', () => {
    expect(draftHoldsWork(filled())).toBe(true);
  });

  it('hält eine Eingabe mit Kundenangabe ohne Position', () => {
    const typed = ok(setCustomerField(createDraft(DRAFT_A, 'pickup'), 'phone', '+49 30 23125 601'));
    expect(draftHoldsWork(typed)).toBe(true);
  });

  it('hält eine laufende Anlage', () => {
    expect(draftHoldsWork(sent().draft)).toBe(true);
  });

  it('hält eine gesperrte Anlage mit unklarem Ausgang', () => {
    const { draft, body } = sent();
    const locked = applySendOutcome(draft, body, { status: 'unclear' });
    expect(locked.submission.kind).toBe('locked');
    expect(draftHoldsWork(locked)).toBe(true);
  });

  it('hält eine angelegte Eingabe, deren Bestätigung noch niemand geschlossen hat', () => {
    const { draft, body } = sent();
    const created = applySendOutcome(draft, body, {
      status: 'created',
      orderId: '0e5e0e5e-0e5e-4e5e-8e5e-000000000042',
      orderNumber: '0042',
    });
    expect(draftHoldsWork(created)).toBe(true);
  });
});
