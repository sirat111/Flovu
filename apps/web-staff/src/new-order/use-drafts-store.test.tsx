import { act, render, renderHook } from '@testing-library/react';
import { Component, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

// Der Entwurfsspeicher der App: Änderungen gelten nur, wenn der Entwurf im Speicher noch genau der ist,
// von dem sie ausgingen (`expected === current`) — so überschreibt eine alte Kopie nie ein eingetroffenes
// Ergebnis. `beginSend` prüft das synchron, bevor die Anfrage hinausgeht. Genau eine Warnung beim
// Verlassen der Seite, solange eine Eingabe Inhalt hat, gesendet wird oder gesperrt ist. Erfundene IDs.

const ITEM = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const VARIANT = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000042';
const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0042' };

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

function warns(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

// Eine Position auf den offenen Zettel, dann absenden; liefert Body und Sendestand.
function startSending(store: ReturnType<typeof renderStore>) {
  const base = store.result.current.active;
  const withLine = ok(addItem({ ...base, orderType: 'pickup' }, ITEM, VARIANT));
  act(() => {
    store.result.current.replace(base, withLine);
  });
  const submitted = submitDraft(store.result.current.active, null);
  if (!submitted.ok) throw new Error('test setup: submit');
  let started = false;
  act(() => {
    started = store.result.current.beginSend(withLine.id, withLine, submitted.draft);
  });
  return { started, body: submitted.body, sending: submitted.draft, before: withLine };
}

afterEach(() => {
  nextId = 0;
  vi.restoreAllMocks();
});

describe('useDraftsStore: kein blindes Überschreiben', () => {
  it('wendet eine Änderung nur auf genau den Entwurf an, von dem sie ausging', () => {
    const store = renderStore();
    const base = store.result.current.active;
    const first = ok(setCustomerField(base, 'note', 'eins'));
    const second = ok(setCustomerField(base, 'note', 'zwei'));

    act(() => {
      store.result.current.replace(base, first);
      store.result.current.replace(base, second);
    });

    expect(store.result.current.active.customer.note).toBe('eins');
  });

  it('lässt ein eingetroffenes „angelegt“ stehen, wenn danach eine alte Kopie zurückgeschrieben wird', () => {
    const store = renderStore();
    const { body, sending, before } = startSending(store);

    act(() => {
      store.result.current.update(sending.id, (current) =>
        applySendOutcome(current, body, CREATED),
      );
      store.result.current.replace(before, ok(setCustomerField(before, 'name', 'alt')));
      store.result.current.replace(sending, sending);
    });

    expect(store.result.current.active.submission.kind).toBe('created');
  });
});

describe('useDraftsStore: beginSend', () => {
  it('beginnt das Senden nur, wenn der Entwurf noch der erwartete ist', () => {
    const store = renderStore();
    const { started, sending } = startSending(store);

    expect(started).toBe(true);
    expect(store.result.current.active).toBe(sending);
  });

  it('meldet false und ändert nichts, wenn der Entwurf inzwischen ein anderer ist', () => {
    const store = renderStore();
    const { sending, before } = startSending(store);

    let again = true;
    act(() => {
      again = store.result.current.beginSend(before.id, before, sending);
    });

    expect(again).toBe(false);
    expect(store.result.current.active).toBe(sending);
  });

  it('meldet false für einen unbekannten Entwurf', () => {
    const store = renderStore();
    const { sending, before } = startSending(store);

    let started = true;
    act(() => {
      started = store.result.current.beginSend(
        '0a1a0a1a-0a1a-4a1a-8a1a-0000000000ff',
        before,
        sending,
      );
    });
    expect(started).toBe(false);
  });
});

describe('useDraftsStore: Warnung beim Verlassen', () => {
  it('warnt nicht bei leerem Zettel', () => {
    renderStore();

    expect(warns()).toBe(false);
  });

  it('warnt bei einer Eingabe mit Position oder Kundenangabe', () => {
    const store = renderStore();
    const base = store.result.current.active;
    act(() => {
      store.result.current.replace(base, ok(setCustomerField(base, 'phone', '030')));
    });

    expect(warns()).toBe(true);
  });

  it('warnt während des Sendens und solange der Entwurf gesperrt ist; nach dem Anlegen nicht mehr', () => {
    const store = renderStore();
    const { body, sending } = startSending(store);
    expect(warns()).toBe(true);

    act(() =>
      store.result.current.update(sending.id, (current) =>
        applySendOutcome(current, body, { status: 'unclear' }),
      ),
    );
    expect(warns()).toBe(true);

    act(() => {
      const locked = store.result.current.active;
      const resent = submitDraft(locked, null);
      if (!resent.ok) throw new Error('test setup');
      store.result.current.beginSend(locked.id, locked, resent.draft);
      store.result.current.update(locked.id, (current) =>
        applySendOutcome(current, resent.body, CREATED),
      );
    });
    expect(warns()).toBe(false);
  });

  it('meldet einer Fehlergrenze, ob eine Eingabe offen oder eine Anlage unterwegs bzw. gesperrt ist', () => {
    const store = renderStore();
    expect(submissionSignal()).toBe('none');

    const base = store.result.current.active;
    act(() => {
      store.result.current.replace(base, ok(setCustomerField(base, 'note', 'x')));
    });
    expect(submissionSignal()).toBe('open');

    const { body, sending } = startSending(store);
    expect(submissionSignal()).toBe('pending');

    act(() =>
      store.result.current.update(sending.id, (current) =>
        applySendOutcome(current, body, { status: 'unclear' }),
      ),
    );
    expect(submissionSignal()).toBe('pending');
  });

  it('setzt das Signal synchron: ein Absturz im ersten Zeichnen nach beginSend sieht die offene Anlage', () => {
    let seenAtCrash: string | null = null;
    class Catch extends Component<{ readonly children: ReactNode }, { readonly crashed: boolean }> {
      override state = { crashed: false };
      static getDerivedStateFromError() {
        return { crashed: true };
      }
      override render() {
        if (this.state.crashed) {
          seenAtCrash = submissionSignal();
          return <p>abgestürzt</p>;
        }
        return this.props.children;
      }
    }
    let begin: () => void = () => undefined;
    function Probe() {
      const store = useDraftsStore(ids);
      const { active } = store;
      if (active.submission.kind === 'sending') throw new Error('Absturz beim Zeichnen (erfunden)');
      begin = () => {
        const withLine = ok(addItem({ ...active, orderType: 'pickup' }, ITEM, VARIANT));
        const submitted = submitDraft(withLine, null);
        if (!submitted.ok) throw new Error('test setup');
        store.replace(active, withLine);
        store.beginSend(withLine.id, withLine, submitted.draft);
      };
      return null;
    }
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    render(
      <Catch>
        <Probe />
      </Catch>,
    );

    act(() => begin());

    expect(seenAtCrash).toBe('pending');
  });
});

describe('useDraftsStore: replace meldet, ob es gegriffen hat', () => {
  it('liefert true für den erwarteten Stand und false für eine alte Kopie', () => {
    const store = renderStore();
    const base = store.result.current.active;
    let first = false;
    let second = true;
    act(() => {
      first = store.result.current.replace(base, ok(setCustomerField(base, 'note', 'eins')));
      second = store.result.current.replace(base, ok(setCustomerField(base, 'note', 'zwei')));
    });

    expect(first).toBe(true);
    expect(second).toBe(false);
  });
});

describe('openFilled', () => {
  const withPhone = (phone: string) => (draft: OrderDraft) =>
    ok(setCustomerField(draft, 'phone', phone));
  const fillWith = (store: ReturnType<typeof renderStore>, origin: string, phone: string) => {
    let outcome: string | undefined;
    act(() => {
      outcome = store.result.current.openFilled(origin, 'delivery', withPhone(phone)).kind;
    });
    return outcome;
  };

  it('nimmt den Platz einer leeren Eingabe und zeigt beim zweiten Mal dieselbe', () => {
    const store = renderStore();
    expect(fillWith(store, 'zettel-a', '030 23125 001')).toBe('filled');
    expect(store.result.current.state.drafts).toHaveLength(1);
    expect(fillWith(store, 'zettel-b', '030 23125 002')).toBe('filled');
    expect(fillWith(store, 'zettel-a', '030 23125 009')).toBe('resumed');
    expect(store.result.current.state.drafts).toHaveLength(2);
    expect(store.result.current.active.customer.phone).toBe('030 23125 001');
  });

  it('führt nie zur Eingabe eines anderen, der die leer gebliebene weiterbenutzt hat', () => {
    const store = renderStore();
    expect(fillWith(store, 'zettel-a', '')).toBe('filled');
    act(() => {
      store.result.current.openNew('delivery');
      const { active } = store.result.current;
      store.result.current.update(active.id, withPhone('030 23125 077'));
    });
    expect(fillWith(store, 'zettel-a', '030 23125 001')).toBe('filled');
    expect(store.result.current.active.customer.phone).toBe('030 23125 001');
    expect(store.result.current.state.drafts).toHaveLength(2);
  });

  it('vergisst den Zettel, sobald seine Eingabe geleert ist', () => {
    const store = renderStore();
    expect(fillWith(store, 'zettel-a', '030 23125 001')).toBe('filled');
    const { id } = store.result.current.active;
    act(() => store.result.current.update(id, withPhone('')));
    act(() => store.result.current.update(id, withPhone('030 23125 077')));
    expect(fillWith(store, 'zettel-a', '030 23125 001')).toBe('filled');
    expect(store.result.current.state.drafts).toHaveLength(2);
  });
});
