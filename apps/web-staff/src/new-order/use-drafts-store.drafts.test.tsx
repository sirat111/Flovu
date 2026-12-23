import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type { CreateOrderOutcome } from '../api/new-order';
import {
  addItem,
  applySendOutcome,
  setCustomerField,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { submissionSignal } from './submission-signal';
import { useDraftsStore } from './use-drafts-store';

// Mehrere offene Eingaben im Entwurfsspeicher der App (Prototyp annahme-bestellung): „+ Neue Bestellung“
// öffnet eine weitere, ohne die anderen zu verlieren, höchstens drei. Umschalten wechselt nur die aktive
// Eingabe. Ein Kopfknopf öffnet immer eine neue Eingabe, solange Platz ist — auch wenn die aktive
// gesperrt ist oder gerade gesendet wird; nur eine leere aktive Eingabe wird mit der Bestellart genutzt. Wird eine Eingabe geschlossen, rückt eine andere nach; nur
// wenn keine mehr offen ist, entsteht eine frische. Tageswechsel, Neu-Einrichten und die Warnung beim
// Verlassen gelten für alle Eingaben. Erfundene IDs.

const ITEM = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const VARIANT = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const UNCLEAR: CreateOrderOutcome = { status: 'unclear' };

let nextId = 0;
function ids(): string {
  nextId += 1;
  return `0a1a0a1a-0a1a-4a1a-8a1a-${String(nextId).padStart(12, '0')}`;
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function renderStore() {
  return renderHook(() => useDraftsStore(ids));
}

type Store = ReturnType<typeof renderStore>;

function warns(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

function idsOf(store: Store): string[] {
  return store.result.current.state.drafts.map((draft) => draft.id);
}

function draftOf(store: Store, id: string): OrderDraft | undefined {
  return store.result.current.state.drafts.find((draft) => draft.id === id);
}

// Eine Position (Abholung) auf die aktive Eingabe.
function fillActive(store: Store): OrderDraft {
  const base = store.result.current.active;
  const filled = ok(addItem({ ...base, orderType: 'pickup' }, ITEM, VARIANT));
  act(() => {
    store.result.current.replace(base, filled);
  });
  return filled;
}

// Die aktive Eingabe mit Position abschicken; `outcome` kommt sofort zurück, ohne `outcome` bleibt sie
// im Senden.
function sendActive(store: Store, outcome?: CreateOrderOutcome): string {
  const filled = fillActive(store);
  const submitted = submitDraft(filled, null);
  if (!submitted.ok) throw new Error('test setup: submit');
  act(() => {
    store.result.current.beginSend(filled.id, filled, submitted.draft);
  });
  if (outcome !== undefined) {
    act(() =>
      store.result.current.update(filled.id, (current) =>
        applySendOutcome(current, submitted.body, outcome),
      ),
    );
  }
  return filled.id;
}

function openNew(store: Store): string {
  let result: string = '';
  act(() => {
    result = store.result.current.openNew();
  });
  if (result !== 'opened') throw new Error(`test setup: openNew ${result}`);
  return store.result.current.active.id;
}

afterEach(() => {
  nextId = 0;
});

describe('useDraftsStore: „+ Neue Bestellung“', () => {
  it('öffnet eine zweite Eingabe als Lieferung und macht sie aktiv; die erste bleibt unverändert', () => {
    const store = renderStore();
    const first = fillActive(store);

    let result: string = '';
    act(() => {
      result = store.result.current.openNew();
    });

    expect(result).toBe('opened');
    expect(idsOf(store)).toHaveLength(2);
    expect(store.result.current.active.id).not.toBe(first.id);
    expect(store.result.current.active.orderType).toBe('delivery');
    expect(store.result.current.active.lines).toEqual([]);
    expect(draftOf(store, first.id)).toBe(first);
  });

  it('meldet bei drei offenen Eingaben mit Inhalt „full“ und ändert nichts', () => {
    const store = renderStore();
    fillActive(store);
    openNew(store);
    fillActive(store);
    openNew(store);
    fillActive(store);
    const before = store.result.current.state;

    let result: string = '';
    act(() => {
      result = store.result.current.openNew();
    });

    expect(result).toBe('full');
    expect(store.result.current.state).toBe(before);
  });

  it('öffnet auf Wunsch eine Eingabe mit der genannten Bestellart', () => {
    const store = renderStore();

    act(() => {
      store.result.current.openNew('takeaway');
    });

    expect(store.result.current.active.orderType).toBe('takeaway');
  });
});

describe('useDraftsStore: umschalten', () => {
  it('macht die gewählte Eingabe aktiv; Zettel, Schritt und Kundenangaben beider bleiben', () => {
    const store = renderStore();
    const first = fillActive(store);
    const second = openNew(store);
    const base = store.result.current.active;
    const typed = ok(setCustomerField(base, 'phone', '+49 30 23125 102'));
    act(() => {
      store.result.current.replace(base, typed);
    });

    act(() => {
      store.result.current.select(first.id);
    });

    expect(store.result.current.active).toBe(first);
    expect(draftOf(store, second)).toBe(typed);

    act(() => {
      store.result.current.select(second);
    });
    expect(store.result.current.active).toBe(typed);
  });

  it('ignoriert eine unbekannte Eingabe', () => {
    const store = renderStore();
    const before = store.result.current.state;

    act(() => {
      store.result.current.select('0a1a0a1a-0a1a-4a1a-8a1a-0000000000ff');
    });

    expect(store.result.current.state).toBe(before);
  });

  it('wendet ein Ergebnis auf seine Eingabe an, auch wenn eine andere aktiv ist', () => {
    const store = renderStore();
    const filled = fillActive(store);
    const submitted = submitDraft(filled, null);
    if (!submitted.ok) throw new Error('test setup: submit');
    act(() => {
      store.result.current.beginSend(filled.id, filled, submitted.draft);
    });
    const other = openNew(store);

    act(() =>
      store.result.current.update(filled.id, (current) =>
        applySendOutcome(current, submitted.body, UNCLEAR),
      ),
    );

    expect(store.result.current.active.id).toBe(other);
    expect(store.result.current.active.submission.kind).toBe('editing');
    expect(draftOf(store, filled.id)?.submission.kind).toBe('locked');
  });
});

describe('useDraftsStore: Kopfknöpfe bei gesperrter Eingabe', () => {
  it('öffnet bei gesperrter aktiver Eingabe eine neue mit der gewählten Bestellart', () => {
    const store = renderStore();
    const locked = sendActive(store, UNCLEAR);

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('takeaway');
    });

    expect(result).toBe('opened');
    expect(store.result.current.active.id).not.toBe(locked);
    expect(store.result.current.active.orderType).toBe('takeaway');
    expect(draftOf(store, locked)?.submission.kind).toBe('locked');
  });

  it('öffnet auch während des Sendens der aktiven Eingabe eine neue', () => {
    const store = renderStore();
    const sending = sendActive(store);

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('pickup');
    });

    expect(result).toBe('opened');
    expect(store.result.current.active.id).not.toBe(sending);
    expect(draftOf(store, sending)?.submission.kind).toBe('sending');
  });

  it('meldet „full“ und bleibt bei der gesperrten Eingabe, wenn schon drei Eingaben mit Inhalt offen sind', () => {
    const store = renderStore();
    const locked = sendActive(store, UNCLEAR);
    openNew(store);
    fillActive(store);
    openNew(store);
    fillActive(store);
    act(() => {
      store.result.current.select(locked);
    });
    const before = store.result.current.state;

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('pickup');
    });

    expect(result).toBe('full');
    expect(store.result.current.state).toBe(before);
    expect(store.result.current.active.id).toBe(locked);
  });

  it('nutzt eine leere aktive Eingabe mit der gewählten Bestellart, statt eine neue zu öffnen', () => {
    const store = renderStore();
    fillActive(store);
    openNew(store);
    const active = store.result.current.active.id;

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('takeaway');
    });

    expect(result).toBe('reused');
    expect(idsOf(store)).toHaveLength(2);
    expect(store.result.current.active.id).toBe(active);
    expect(store.result.current.active.orderType).toBe('takeaway');
  });

  it('öffnet bei einer änderbaren aktiven Eingabe mit Inhalt eine neue; die alte bleibt unverändert', () => {
    const store = renderStore();
    const filled = fillActive(store);

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('takeaway');
    });

    expect(result).toBe('opened');
    expect(idsOf(store)).toHaveLength(2);
    expect(store.result.current.active.orderType).toBe('takeaway');
    expect(draftOf(store, filled.id)).toBe(filled);
  });

  it('öffnet bei einer angelegten aktiven Eingabe eine neue; die angelegte bleibt, bis sie erledigt ist', () => {
    const store = renderStore();
    const created = sendActive(store, {
      status: 'created',
      orderId: '0e5e0e5e-0e5e-4e5e-8e5e-000000000042',
      orderNumber: '0042',
    });

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('pickup');
    });

    expect(result).toBe('opened');
    expect(draftOf(store, created)?.submission.kind).toBe('created');
  });

  it('meldet „full“, wenn drei Eingaben offen sind und die aktive Inhalt hat', () => {
    const store = renderStore();
    fillActive(store);
    openNew(store);
    fillActive(store);
    openNew(store);
    fillActive(store);
    const before = store.result.current.state;

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('pickup');
    });

    expect(result).toBe('full');
    expect(store.result.current.state).toBe(before);
  });
});

describe('useDraftsStore: schließen und nachrücken', () => {
  it('macht nach dem Schließen der aktiven Eingabe eine andere offene aktiv, ohne eine frische anzulegen', () => {
    const store = renderStore();
    const first = fillActive(store);
    const second = openNew(store);

    act(() => store.result.current.close(second));

    expect(idsOf(store)).toEqual([first.id]);
    expect(store.result.current.active).toBe(first);
  });

  it('ersetzt eine Eingabe durch eine frische mit der genannten Bestellart; die anderen bleiben', () => {
    const store = renderStore();
    const first = fillActive(store);
    const done = openNew(store);

    act(() => {
      store.result.current.replaceWithNew(done, 'takeaway');
    });

    expect(idsOf(store)).toHaveLength(2);
    expect(idsOf(store)).toContain(first.id);
    expect(idsOf(store)).not.toContain(done);
    expect(store.result.current.active.orderType).toBe('takeaway');
    expect(store.result.current.active.lines).toEqual([]);
  });
});

describe('useDraftsStore: Tageswechsel über mehrere Eingaben', () => {
  it('verwirft alle änderbaren Eingaben mit Inhalt, behält die gesperrte und öffnet eine frische', () => {
    const store = renderStore();
    act(() => store.result.current.observeBusinessDay('2026-10-06'));
    const locked = sendActive(store, UNCLEAR);
    openNew(store);
    fillActive(store);
    openNew(store);
    fillActive(store);

    act(() => store.result.current.observeBusinessDay('2026-10-07'));

    expect(idsOf(store)).toHaveLength(2);
    expect(draftOf(store, locked)?.carriedFrom).toBe('2026-10-06');
    expect(store.result.current.active.id).not.toBe(locked);
    expect(store.result.current.active.lines).toEqual([]);
    expect(store.result.current.state.dayDiscards).toBe(2);
  });

  it('lässt eine gesperrte aktive Eingabe aktiv und legt dann keine frische an', () => {
    const store = renderStore();
    act(() => store.result.current.observeBusinessDay('2026-10-06'));
    fillActive(store);
    openNew(store);
    const locked = sendActive(store, UNCLEAR);

    act(() => store.result.current.observeBusinessDay('2026-10-07'));

    expect(idsOf(store)).toEqual([locked]);
    expect(store.result.current.active.id).toBe(locked);
    expect(store.result.current.state.dayDiscards).toBe(1);
  });
});

describe('useDraftsStore: Neu-Einrichten mit mehreren Eingaben', () => {
  it('verwirft alle Eingaben; eine frische leere steht bereit', () => {
    const store = renderStore();
    fillActive(store);
    openNew(store);
    fillActive(store);
    openNew(store);

    act(() => {
      store.result.current.clear();
    });

    expect(idsOf(store)).toHaveLength(1);
    expect(store.result.current.active.lines).toEqual([]);
  });
});

describe('useDraftsStore: Warnung über alle Eingaben', () => {
  it('warnt, wenn eine nicht angezeigte Eingabe Inhalt hat, auch wenn die angezeigte leer ist', () => {
    const store = renderStore();
    fillActive(store);
    openNew(store);

    expect(store.result.current.active.lines).toEqual([]);
    expect(warns()).toBe(true);
    expect(submissionSignal()).toBe('open');
  });

  it('meldet einer Fehlergrenze eine gesperrte Eingabe, auch wenn eine andere angezeigt wird', () => {
    const store = renderStore();
    sendActive(store, UNCLEAR);
    openNew(store);

    expect(submissionSignal()).toBe('pending');
    expect(warns()).toBe(true);
  });
});

describe('useDraftsStore: Kopfknöpfe nutzen jede leere Eingabe', () => {
  it('nutzt eine leere, nicht aktive Eingabe mit der gewählten Bestellart und macht sie aktiv', () => {
    const store = renderStore();
    const filled = fillActive(store);
    const empty = openNew(store);
    act(() => {
      store.result.current.select(filled.id);
    });

    let result: string = '';
    act(() => {
      result = store.result.current.startNewOrder('takeaway');
    });

    expect(result).toBe('reused');
    expect(idsOf(store)).toHaveLength(2);
    expect(store.result.current.active.id).toBe(empty);
    expect(store.result.current.active.orderType).toBe('takeaway');
  });
});

describe('useDraftsStore: „+ Neue Bestellung“ nutzt eine leere Eingabe', () => {
  it('schaltet auf eine leere, nicht aktive Eingabe, statt eine weitere zu öffnen', () => {
    const store = renderStore();
    const filled = fillActive(store);
    const empty = openNew(store);
    act(() => {
      store.result.current.select(filled.id);
    });

    let result: string = '';
    act(() => {
      result = store.result.current.openNew();
    });

    expect(result).toBe('reused');
    expect(idsOf(store)).toHaveLength(2);
    expect(store.result.current.active.id).toBe(empty);
  });
});
