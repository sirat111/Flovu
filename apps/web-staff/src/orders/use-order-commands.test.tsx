import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useCallback, useRef, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  AcknowledgeOrderBody,
  AdvanceOrderBody,
  CancelOrderBody,
  OpenOrderListItem,
} from '@fluvo/schemas';
import type { OrderCommandResult, OrdersApi } from '../api/orders';
import { BUSY_TEXT, type OrderTarget } from './end-actions';
import { needsAcknowledgement } from './needs-ack';
import { REASON_LABEL } from './reason-labels';
import { useOrderCommands, type LayerOpening } from './use-order-commands';

// Befehle der Übersicht: Sperre, Ebene (Rückfrage, Grund-Blatt), Quittieren, Hinweise, Neuladen und
// Fokus danach. Angenommene Schnittstelle:
//
//   useOrderCommands({
//     api: OrdersApi,
//     openSheetId: string | null,                // Blatt, das JETZT offen ist (gilt auch nach await)
//     orders: readonly OpenOrderListItem[],      // aktuelle Liste ([] ohne Liste)
//     listPhase: 'loading' | 'reloading' | 'ready' | 'failed',
//     closeSheetAfterCommand: () => void,        // Blatt der Bestellung des Befehls schließen
//     reloadAfterCommand: () => void,            // überholend neu laden, ohne Ansage
//     onExpired: () => void,
//     contentRef: RefObject<HTMLElement | null>, // Spalten: [data-ack-id], .lane--ack h2
//     reloadButtonRef: RefObject<HTMLElement | null>,
//   }): {
//     layer: { kind: 'confirm' | 'end'; endKind?; target; trigger; busy; failure } | null,
//     stale: { command: 'end' | 'acknowledge'; orderNumber: string } | null,
//     ackFailure: { orderId; orderNumber; failure; sheetId: string | null } | null,
//     sheetReloadKey: number,                    // ändert sich → offenes Blatt lädt still nach
//     lock: CommandLock,
//     toast: { id: number; text: string; wait: boolean } | null,
//     dismissToast(), onAcknowledgeSlotChange(canShow),
//     openConfirm(target, trigger), openEnd(endKind, target, trigger), closeLayer(),
//     confirmAdvance(), confirmEnd(choice),
//     acknowledgeRow(id, orderNumber), acknowledgeBar(id, orderNumber), acknowledgeSheet(id, orderNumber),
//   }
//
// Handler sind über Neu-Rendern stabil. Erfundene, erkennbar unechte Testdaten; die API wird
// hereingereicht und antwortet der Reihe nach, auf Wunsch erst auf Zuruf (Deferred).

type Options = Parameters<typeof useOrderCommands>[0];
type Commands = ReturnType<typeof useOrderCommands>;

const ORDER_A = '0d0d0d0d-0d0d-4d0d-8d0d-000000000712';
const ORDER_B = '0d0d0d0d-0d0d-4d0d-8d0d-000000000713';
const ORDER_C = '0d0d0d0d-0d0d-4d0d-8d0d-000000000714';

function voiceDelivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    id: ORDER_A,
    order_number: '0712',
    order_type: 'delivery',
    channel: 'voice',
    acknowledged: false,
    is_preorder: false,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: { street: 'Musterweg', house_number: '12', city_district: null },
    ...overrides,
  };
}

function voicePickup(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...voiceDelivery(),
    id: ORDER_B,
    order_number: '0713',
    order_type: 'pickup',
    contact_name: 'Max Muster (erfunden)',
    total_cents: 895,
    delivery_address: null,
    received_at: '2026-10-06T16:10:00.000Z',
    due_at: null,
    ...overrides,
  };
}

function manualDelivery(overrides: Partial<OpenOrderListItem> = {}): OpenOrderListItem {
  return {
    ...voiceDelivery(),
    id: ORDER_C,
    order_number: '0714',
    channel: 'manual',
    acknowledged: true,
    contact_name: 'Familie Beispiel (erfunden)',
    received_at: '2026-10-06T16:20:00.000Z',
    due_at: null,
    ...overrides,
  };
}

const ORDERS: readonly OpenOrderListItem[] = [voiceDelivery(), voicePickup(), manualDelivery()];

const TARGET_A: OrderTarget = { id: ORDER_A, orderNumber: '0712', orderType: 'delivery' };

function targetOf(order: OpenOrderListItem): OrderTarget {
  return { id: order.id, orderNumber: order.order_number, orderType: order.order_type };
}

const OK: OrderCommandResult = { status: 'ok', changed: true };

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Eine Makroaufgabe abwarten (`setTimeout` 0, keine echte Wartezeit): bis dahin sind alle anstehenden
// Mikroaufgaben gelaufen, auch die Fortsetzungen nach `await`.
function flushMicrotasks(): Promise<void> {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

async function tap(action: () => void): Promise<void> {
  await act(async () => {
    action();
    await flushMicrotasks();
  });
}

async function settle<T>(pending: Deferred<T>, value: T): Promise<void> {
  await act(async () => {
    pending.resolve(value);
    await flushMicrotasks();
  });
}

type CommandCall =
  | { readonly kind: 'acknowledge'; readonly id: string; readonly body: AcknowledgeOrderBody }
  | { readonly kind: 'advance'; readonly id: string; readonly body: AdvanceOrderBody }
  | { readonly kind: 'cancel'; readonly id: string; readonly body: CancelOrderBody };

type Answer = OrderCommandResult | Promise<OrderCommandResult>;

interface Recorded {
  readonly api: OrdersApi;
  readonly calls: CommandCall[];
}

// Alle Befehle teilen sich eine Antwortreihe; ohne weitere Antwort gilt Erfolg.
function makeApi(answers: Answer[] = []): Recorded {
  const calls: CommandCall[] = [];
  const next = (): Answer => answers.shift() ?? OK;
  const api: OrdersApi = {
    async listOrders() {
      return { status: 'error' };
    },
    async getOrderDetail() {
      return { status: 'error' };
    },
    async advanceOrder(id, body) {
      calls.push({ kind: 'advance', id, body });
      return next();
    },
    async cancelOrder(id, body) {
      calls.push({ kind: 'cancel', id, body });
      return next();
    },
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    async acknowledgeOrder(id, body) {
      calls.push({ kind: 'acknowledge', id, body });
      return next();
    },
  };
  return { api, calls };
}

function keyOf(call: CommandCall | undefined): string {
  const key = call?.body.idempotency_key;
  if (typeof key !== 'string' || key.length === 0) throw new Error('test: missing idempotency key');
  return key;
}

function setup(api: OrdersApi, initial: Partial<Options> = {}) {
  const reloadAfterCommand = vi.fn<() => void>();
  const closeSheetAfterCommand = vi.fn<() => void>();
  const onExpired = vi.fn<() => void>();
  let props: Options = {
    api,
    openSheetId: null,
    orders: ORDERS,
    listPhase: 'ready',
    closeSheetAfterCommand,
    reloadAfterCommand,
    onExpired,
    contentRef: { current: null },
    reloadButtonRef: { current: null },
    ...initial,
  };
  const hook = renderHook((current: Options) => useOrderCommands(current), {
    initialProps: props,
  });
  return {
    result: hook.result,
    unmount: hook.unmount,
    reloadAfterCommand,
    closeSheetAfterCommand,
    onExpired,
    update(change: Partial<Options>) {
      props = { ...props, ...change };
      hook.rerender(props);
    },
  };
}

function trigger(): HTMLElement {
  return document.createElement('button');
}

const UNCLEAR: readonly OrderCommandResult[] = [
  { status: 'network' },
  { status: 'timeout' },
  { status: 'error' },
];
const REJECTED: readonly OrderCommandResult[] = [
  { status: 'bad_request' },
  { status: 'forbidden' },
];
const SETTLED: readonly OrderCommandResult[] = [
  { status: 'ok', changed: true },
  { status: 'ok', changed: false },
  { status: 'conflict' },
  { status: 'not_found' },
];

function label(result: OrderCommandResult): string {
  return result.status === 'ok' ? `ok (changed ${String(result.changed)})` : result.status;
}

afterEach(() => {
  vi.restoreAllMocks();
});

// ---------------------------------------------------------------------------------------------------

describe('useOrderCommands: Sperre', () => {
  it('zeigt das laufende Quittieren in lock und weist einen zweiten Befehl mit „Bitte warten" ab', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, calls } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    expect(view.result.current.lock).toEqual({ locked: true, acknowledgingId: ORDER_A });

    await tap(() => view.result.current.acknowledgeBar(ORDER_B, '0713'));

    expect(calls).toHaveLength(1);
    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
    expect(view.result.current.lock).toEqual({ locked: true, acknowledgingId: ORDER_A });
  });

  it('nimmt einen Doppeltipp im selben Takt nur einmal an', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, calls } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => {
      view.result.current.acknowledgeRow(ORDER_A, '0712');
      view.result.current.acknowledgeRow(ORDER_A, '0712');
    });

    expect(calls).toHaveLength(1);
  });

  it('öffnet während eines Befehls weder Rückfrage noch Grund-Blatt, sondern sagt „Bitte warten"', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    expect(view.result.current.layer).toBeNull();
    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });

    await tap(() => view.result.current.dismissToast());
    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    expect(view.result.current.layer).toBeNull();
    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });

    await settle(pending, OK);
    expect(view.result.current.layer).toBeNull();
  });

  it('zeigt die Rückfrage beschäftigt, sperrt ohne „läuft" und lässt sie nicht schließen', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, calls } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => {
      view.result.current.confirmAdvance();
      view.result.current.confirmAdvance();
    });

    expect(calls).toHaveLength(1);
    expect(view.result.current.layer).toMatchObject({ kind: 'confirm', busy: true, failure: null });
    expect(view.result.current.lock).toEqual({ locked: true, acknowledgingId: null });

    await tap(() => view.result.current.closeLayer());
    expect(view.result.current.layer).toMatchObject({ kind: 'confirm', busy: true });
  });

  it('sagt beim Schließen der Ebene während eines Befehls „Bitte warten“', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);
    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());

    await tap(() => view.result.current.closeLayer());

    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
    expect(view.result.current.layer).toMatchObject({ kind: 'confirm', busy: true });
    await settle(pending, { status: 'bad_request' });
    expect(view.result.current.toast).toBeNull();
  });

  it('gibt nach Erfolg frei und ersetzt den Warte-Toast durch die Meldung', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    await tap(() => view.result.current.acknowledgeBar(ORDER_B, '0713'));
    await settle(pending, OK);

    expect(view.result.current.lock).toEqual({ locked: false, acknowledgingId: null });
    expect(view.result.current.toast).toMatchObject({
      text: 'Bestellung 0712 quittiert.',
      wait: false,
    });
  });

  it('gibt nach einer Ablehnung frei und räumt den Warte-Toast', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    await tap(() => view.result.current.acknowledgeBar(ORDER_B, '0713'));
    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
    await settle(pending, { status: 'bad_request' });

    expect(view.result.current.ackFailure).toMatchObject({
      orderId: ORDER_A,
      failure: 'bad_request',
    });
    expect(view.result.current.lock).toEqual({ locked: false, acknowledgingId: null });
    expect(view.result.current.toast).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------

describe('useOrderCommands: Pflicht-Hinweis und laufender Befehl', () => {
  it('öffnet den Pflicht-Hinweis nicht, solange ein Befehl läuft, und bietet ihn danach wieder an', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const reload = document.createElement('button');
    const view = setup(api, { reprintNotices: true, reloadButtonRef: { current: reload } });
    const notice = {
      reason: 'amount',
      copies: 'both',
      from_total_cents: 1250,
      to_total_cents: 1600,
      notice_seq: 4,
    } as const;
    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    const whileBusy = view.result.current.openReprint;

    let answer: boolean | 'later' = true;
    await tap(() => {
      answer = whileBusy(TARGET_A, notice, null);
    });
    expect(answer).toBe('later');
    expect(view.result.current.layer).toBeNull();

    await settle(pending, OK);
    expect(view.result.current.openReprint).not.toBe(whileBusy);
    await tap(() => {
      answer = view.result.current.openReprint(TARGET_A, notice, null);
    });
    expect(answer).toBe(true);
    expect(view.result.current.layer?.kind).toBe('reprint');
  });
});

describe('useOrderCommands: Grund-Blatt aus dem Pflicht-Hinweis', () => {
  it('meldet „busy“, solange ein Befehl läuft; still gerufen ohne Toast der Seite', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);
    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    let opening: LayerOpening | null = null;
    await tap(() => {
      opening = view.result.current.openEnd('cancel', TARGET_A, trigger(), null, 'silent');
    });

    expect(opening).toBe('busy');
    expect(view.result.current.layer).toBeNull();
    expect(view.result.current.toast).toBeNull();
    await tap(() => {
      opening = view.result.current.openEnd('cancel', TARGET_A, trigger());
    });
    expect(opening).toBe('busy');
    expect(view.result.current.toast).toMatchObject({ text: BUSY_TEXT, wait: true });
    await settle(pending, OK);
  });

  it('meldet „blocked“ ohne Verbindung und öffnet, sobald sie wieder steht', async () => {
    const { api } = makeApi();
    const view = setup(api, { connection: 'offline' });

    let opening: LayerOpening | null = null;
    await tap(() => {
      opening = view.result.current.openEnd('cancel', TARGET_A, trigger(), null, 'silent');
    });
    expect(opening).toBe('blocked');
    expect(view.result.current.layer).toBeNull();

    view.update({ connection: 'online' });
    await tap(() => {
      opening = view.result.current.openEnd('cancel', TARGET_A, trigger(), null, 'silent');
    });
    expect(opening).toBe('opened');
    expect(view.result.current.layer?.kind).toBe('end');
  });
});

describe('useOrderCommands: Fokus, wenn der Pflicht-Hinweis wiederkommen sollte', () => {
  it('kommt er nach „Zurück“ aus dem Storno doch nicht, landet der Fokus auf „Schließen“', async () => {
    const close = document.createElement('button');
    close.setAttribute('data-detail-close', '');
    close.textContent = 'Schließen';
    document.body.append(close);
    try {
      const { api } = makeApi();
      // Die Übersicht meldet den Hinweis als wiederkehrend, protokollieren kann sie ihn aber nicht: Er öffnet nicht.
      const view = setup(api, { reopensNotice: () => true, reprintNotices: false });
      await tap(() => {
        view.result.current.openEnd('cancel', TARGET_A, trigger(), null, 'silent');
      });
      expect(view.result.current.layer?.kind).toBe('end');

      await tap(() => view.result.current.closeLayer());

      expect(view.result.current.layer).toBeNull();
      expect(document.activeElement).toBe(close);
    } finally {
      close.remove();
    }
  });
});

describe('useOrderCommands: Aufrufe und Meldungen', () => {
  it('meldet beim Quittieren „quittiert." bzw. „war bereits quittiert."', async () => {
    const { api, calls } = makeApi([OK, { status: 'ok', changed: false }]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    expect(calls[0]).toMatchObject({ kind: 'acknowledge', id: ORDER_A });
    expect(view.result.current.toast?.text).toBe('Bestellung 0712 quittiert.');

    await tap(() => view.result.current.acknowledgeBar(ORDER_B, '0713'));
    expect(view.result.current.toast?.text).toBe('Bestellung 0713 war bereits quittiert.');
  });

  it('beendet aus der Rückfrage mit advanceOrder und dem Ziel der Bestellart', async () => {
    const { api, calls } = makeApi();
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());

    expect(calls).toEqual([
      {
        kind: 'advance',
        id: ORDER_A,
        body: { to: 'delivered', idempotency_key: keyOf(calls[0]) },
      },
    ]);
    expect(view.result.current.toast?.text).toBe('Bestellung 0712 als geliefert beendet.');
    expect(view.result.current.layer).toBeNull();
  });

  it('storniert aus dem Grund-Blatt mit cancelOrder, ohne leere Notiz', async () => {
    const { api, calls } = makeApi();
    const view = setup(api);

    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    expect(view.result.current.layer).toMatchObject({ kind: 'end', endKind: 'cancel' });
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

    expect(calls).toEqual([
      {
        kind: 'cancel',
        id: ORDER_A,
        body: { reason: 'kunde_abgesagt', idempotency_key: keyOf(calls[0]) },
      },
    ]);
    expect(view.result.current.toast?.text).toBe(
      'Bestellung 0712 storniert. Der Küche Bescheid sagen.',
    );
  });

  it.each([
    [
      'already_out',
      'Bestellung 0712 storniert. Bon ist schon gedruckt, bitte der Küche Bescheid sagen.',
    ],
    ['withdrawn', 'Bestellung 0712 storniert. Der Bon wird nicht gedruckt.'],
    ['none', 'Bestellung 0712 storniert. Der Küche Bescheid sagen.'],
  ] as const)('sagt nach dem Storno, was mit dem Bon ist: %s', async (outcome, text) => {
    const { api } = makeApi([{ status: 'ok', changed: true, printOutcome: outcome }]);
    const view = setup(api);

    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

    // Was die Küche wissen muss, steht als eigene Zeile; der Rest als Toast.
    expect((view.result.current.standing ?? view.result.current.toast)?.text).toBe(text);
  });

  it('sagt auch bei einer Wiederholung des Stornos, was mit dem Bon ist', async () => {
    const { api } = makeApi([{ status: 'ok', changed: false, printOutcome: 'already_out' }]);
    const view = setup(api);

    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

    expect(view.result.current.standing?.text).toBe(
      'Bestellung 0712 storniert. Bon ist schon gedruckt, bitte der Küche Bescheid sagen.',
    );
  });

  it.each([
    ['already_out', true],
    ['withdrawn', false],
    ['none', false],
  ] as const)(
    'die Meldung nach dem Storno bleibt nur stehen, wenn die Küche Bescheid braucht: %s',
    async (outcome, persistent) => {
      const { api } = makeApi([{ status: 'ok', changed: true, printOutcome: outcome }]);
      const view = setup(api);

      await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
      await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

      expect(view.result.current.standing !== null).toBe(persistent);
      expect(view.result.current.toast !== null).toBe(!persistent);
    },
  );

  it('beendet ohne Übergabe mit Grund und Notiz und nennt den Grund im Toast', async () => {
    const { api, calls } = makeApi();
    const view = setup(api);

    await tap(() => view.result.current.openEnd('unpaid', TARGET_A, trigger()));
    await tap(() =>
      view.result.current.confirmEnd({
        kind: 'unpaid',
        reason: 'nicht_zustellbar',
        note: 'Klingel defekt (erfunden)',
      }),
    );

    expect(calls).toEqual([
      {
        kind: 'advance',
        id: ORDER_A,
        body: {
          to: 'ended_unpaid',
          reason: 'nicht_zustellbar',
          note: 'Klingel defekt (erfunden)',
          idempotency_key: keyOf(calls[0]),
        },
      },
    ]);
    expect(view.result.current.toast?.text).toBe(
      `Bestellung 0712 beendet: ${REASON_LABEL.nicht_zustellbar}.`,
    );
  });

  it('meldet bei changed false aus der Ebene „war bereits beendet."', async () => {
    const { api } = makeApi([{ status: 'ok', changed: false }]);
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());

    expect(view.result.current.toast?.text).toBe('Bestellung 0712 war bereits beendet.');
  });

  for (const result of [{ status: 'conflict' }, { status: 'not_found' }] as const) {
    it(`setzt bei ${result.status} den Hinweis auf den veralteten Stand je Befehl`, async () => {
      const { api } = makeApi([result, result]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
      expect(view.result.current.stale).toEqual({ command: 'acknowledge', orderNumber: '0712' });

      await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
      await tap(() => view.result.current.confirmAdvance());
      expect(view.result.current.stale).toEqual({ command: 'end', orderNumber: '0712' });
      expect(view.result.current.layer).toBeNull();
    });
  }

  it('räumt Hinweis und Quittier-Fehler bei einem neuen Quittieren und beim Öffnen einer Ebene', async () => {
    const { api } = makeApi([{ status: 'conflict' }, OK, { status: 'bad_request' }]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    expect(view.result.current.stale).not.toBeNull();
    await tap(() => view.result.current.acknowledgeRow(ORDER_B, '0713'));
    expect(view.result.current.stale).toBeNull();

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    expect(view.result.current.ackFailure).not.toBeNull();
    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    expect(view.result.current.ackFailure).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------
// Die Antwort wirkt nur auf die Ebene, aus der der Befehl kam: maßgeblich ist das Blatt, das bei der
// Antwort offen ist, nicht das beim Tipp.

describe('useOrderCommands: nur die eigene Ebene', () => {
  it('lässt ein inzwischen geöffnetes Blatt einer anderen Bestellung offen', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));
    view.update({ openSheetId: ORDER_B });
    await settle(pending, OK);

    expect(view.closeSheetAfterCommand).not.toHaveBeenCalled();
    expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
  });

  it('schließt das Blatt, das inzwischen für die Bestellung des Befehls offen ist', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    view.update({ openSheetId: ORDER_A });
    await settle(pending, OK);

    expect(view.closeSheetAfterCommand).toHaveBeenCalledTimes(1);
  });

  it('schließt kein Blatt, wenn das Blatt der Bestellung inzwischen zu ist', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));
    view.update({ openSheetId: null });
    await settle(pending, OK);

    expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
    expect(view.closeSheetAfterCommand).not.toHaveBeenCalled();
  });

  it('schließt bei einem Konflikt aus der Ebene Ebene und Blatt dieser Bestellung', async () => {
    const { api } = makeApi([{ status: 'conflict' }]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'fehleingabe' }));

    expect(view.result.current.layer).toBeNull();
    expect(view.closeSheetAfterCommand).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('useOrderCommands: Neuladen nach dem Befehl', () => {
  for (const result of SETTLED) {
    it(`lädt beim Quittieren nach ${label(result)} genau einmal neu`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

      expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
      expect(view.result.current.ackFailure).toBeNull();
    });

    it(`lädt aus der Ebene nach ${label(result)} genau einmal neu und schließt sie`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
      await tap(() => view.result.current.confirmAdvance());

      expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
      expect(view.result.current.layer).toBeNull();
    });
  }

  for (const result of UNCLEAR) {
    it(`lädt beim Quittieren nach ${result.status} genau einmal neu und meldet den Fehler`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

      expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
      expect(view.result.current.ackFailure).toEqual({
        orderId: ORDER_A,
        orderNumber: '0712',
        failure: result.status,
        sheetId: null,
      });
    });

    it(`lädt aus der Ebene nach ${result.status} genau einmal neu, die Ebene bleibt offen`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
      await tap(() => view.result.current.confirmAdvance());

      expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
      expect(view.result.current.layer).toMatchObject({
        kind: 'confirm',
        target: TARGET_A,
        busy: false,
        failure: result.status,
      });
      expect(view.closeSheetAfterCommand).not.toHaveBeenCalled();
    });
  }

  for (const result of REJECTED) {
    it(`lädt beim Quittieren nach ${result.status} nicht neu und meldet den Fehler`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

      expect(view.reloadAfterCommand).not.toHaveBeenCalled();
      expect(view.result.current.ackFailure).toMatchObject({
        orderId: ORDER_A,
        failure: result.status,
      });
    });

    it(`lädt aus der Ebene nach ${result.status} nicht neu, die Ebene bleibt mit Fehler offen`, async () => {
      const { api } = makeApi([result]);
      const view = setup(api);

      await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
      await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

      expect(view.reloadAfterCommand).not.toHaveBeenCalled();
      expect(view.result.current.layer).toMatchObject({
        kind: 'end',
        busy: false,
        failure: result.status,
      });
    });
  }

  it('lässt nach einem Fehler in der Ebene einen neuen Versuch zu, der den Fehler räumt', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api, calls } = makeApi([{ status: 'network' }, pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());
    await tap(() => view.result.current.confirmAdvance());

    expect(calls).toHaveLength(2);
    expect(view.result.current.layer).toMatchObject({ busy: true, failure: null });
  });

  it('meldet eine abgelaufene Sitzung beim Quittieren nach oben, ohne Neuladen und ohne Fehler', async () => {
    const { api } = makeApi([{ status: 'session_expired' }]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    expect(view.onExpired).toHaveBeenCalledTimes(1);
    expect(view.reloadAfterCommand).not.toHaveBeenCalled();
    expect(view.result.current.ackFailure).toBeNull();
  });

  it('schließt bei abgelaufener Sitzung die Ebene und meldet sie nach oben, ohne Neuladen', async () => {
    const { api } = makeApi([{ status: 'session_expired' }]);
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());

    expect(view.onExpired).toHaveBeenCalledTimes(1);
    expect(view.reloadAfterCommand).not.toHaveBeenCalled();
    expect(view.result.current.layer).toBeNull();
  });

  it('behandelt eine API, die entgegen dem Vertrag wirft, wie einen unklaren Fehler', async () => {
    const { api: base } = makeApi();
    const api: OrdersApi = {
      ...base,
      completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
      async acknowledgeOrder() {
        throw new Error('test: api throws');
      },
    };
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    expect(view.result.current.ackFailure).toMatchObject({ orderId: ORDER_A, failure: 'error' });
    expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
    expect(view.result.current.lock.locked).toBe(false);
  });

  for (const result of [OK, { status: 'timeout' }, { status: 'session_expired' }] as const) {
    it(`tut nach dem Abbau nichts mehr, wenn ${label(result)} noch eintrifft`, async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const pending = deferred<OrderCommandResult>();
      const { api, calls } = makeApi([pending.promise]);
      const view = setup(api, { openSheetId: ORDER_A });

      await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));
      expect(calls).toHaveLength(1);
      expect(view.result.current.lock.locked).toBe(true);
      view.unmount();
      await settle(pending, result);

      expect(view.reloadAfterCommand).not.toHaveBeenCalled();
      expect(view.closeSheetAfterCommand).not.toHaveBeenCalled();
      expect(view.onExpired).not.toHaveBeenCalled();
      expect(errors).not.toHaveBeenCalled();
    });
  }
});

// ---------------------------------------------------------------------------------------------------
// Ein neuer Tipp nach einem unklaren Ausgang schickt denselben Schlüssel für dieselbe Bestellung; was
// abgeschlossen oder sicher abgelehnt ist, verbraucht ihn. Es gibt nur einen Platz für den Schlüssel.

describe('useOrderCommands: Idempotenz-Schlüssel', () => {
  for (const result of UNCLEAR) {
    it(`schickt beim Quittieren nach ${result.status} denselben Schlüssel`, async () => {
      const { api, calls } = makeApi([result, OK]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

      expect(calls).toHaveLength(2);
      expect(keyOf(calls[1])).toBe(keyOf(calls[0]));
    });
  }

  for (const result of [...SETTLED, ...REJECTED]) {
    it(`schickt beim Quittieren nach ${label(result)} einen neuen Schlüssel`, async () => {
      const { api, calls } = makeApi([result, OK]);
      const view = setup(api);

      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
      await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

      expect(calls).toHaveLength(2);
      expect(keyOf(calls[1])).not.toBe(keyOf(calls[0]));
    });
  }

  it('hält nur einen Schlüssel: nach einer anderen Bestellung bekommt die erste einen neuen', async () => {
    const { api, calls } = makeApi([{ status: 'timeout' }, { status: 'timeout' }, OK]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    await tap(() => view.result.current.acknowledgeRow(ORDER_B, '0713'));
    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    expect(calls.map((c) => c.id)).toEqual([ORDER_A, ORDER_B, ORDER_A]);
    expect(keyOf(calls[1])).not.toBe(keyOf(calls[0]));
    expect(keyOf(calls[2])).not.toBe(keyOf(calls[0]));
    expect(keyOf(calls[2])).not.toBe(keyOf(calls[1]));
  });

  it('teilt den Schlüssel zwischen Zeile, Leiste und Blatt derselben Bestellung', async () => {
    const { api, calls } = makeApi([{ status: 'network' }, { status: 'network' }, OK]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    await tap(() => view.result.current.acknowledgeBar(ORDER_A, '0712'));
    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(keyOf(calls[1])).toBe(keyOf(calls[0]));
    expect(keyOf(calls[2])).toBe(keyOf(calls[0]));
  });

  it('schickt in der Rückfrage beim neuen Versuch denselben Schlüssel', async () => {
    const { api, calls } = makeApi([{ status: 'network' }, OK]);
    const view = setup(api);

    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());
    await tap(() => view.result.current.confirmAdvance());

    expect(keyOf(calls[1])).toBe(keyOf(calls[0]));
  });

  it('schickt nach Schließen und neuem Öffnen der Ebene einen neuen Schlüssel', async () => {
    const { api, calls } = makeApi([{ status: 'timeout' }, OK]);
    const view = setup(api);

    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));
    await tap(() => view.result.current.closeLayer());
    await tap(() => view.result.current.openEnd('cancel', TARGET_A, trigger()));
    await tap(() => view.result.current.confirmEnd({ kind: 'cancel', reason: 'kunde_abgesagt' }));

    expect(calls).toHaveLength(2);
    expect(keyOf(calls[1])).not.toBe(keyOf(calls[0]));
  });
});

// ---------------------------------------------------------------------------------------------------
// Wo ein Fehler beim Quittieren angesagt wurde: `sheetId` nennt das Blatt, das ihn beim Fehler selbst
// zeigte (dann ist ein Alarm über der Liste danach doppelt), `null` heißt „noch nicht angesagt".
// `sheetReloadKey` lässt das Blatt derselben Bestellung nach einem unklaren Ausgang still nachladen.

describe('useOrderCommands: Quittier-Fehler und Blatt', () => {
  it('gilt ohne offenes Blatt als nicht angesagt und lädt kein Blatt nach', async () => {
    const { api } = makeApi([{ status: 'network' }]);
    const view = setup(api);
    const before = view.result.current.sheetReloadKey;

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    expect(view.result.current.ackFailure?.sheetId).toBeNull();
    expect(view.result.current.sheetReloadKey).toBe(before);
  });

  it('gilt bei offenem Blatt einer anderen Bestellung als dort angesagt, ohne es nachzuladen', async () => {
    const { api } = makeApi([{ status: 'timeout' }]);
    const view = setup(api, { openSheetId: ORDER_B });
    const before = view.result.current.sheetReloadKey;

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));

    expect(view.result.current.ackFailure).toEqual({
      orderId: ORDER_A,
      orderNumber: '0712',
      failure: 'timeout',
      sheetId: ORDER_B,
    });
    expect(view.result.current.sheetReloadKey).toBe(before);
  });

  it('nimmt das Blatt, das bei der Antwort offen ist, nicht das beim Tipp', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api);

    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    view.update({ openSheetId: ORDER_B });
    await settle(pending, { status: 'bad_request' });

    expect(view.result.current.ackFailure?.sheetId).toBe(ORDER_B);
  });

  it('gilt im eigenen Blatt als angesagt, wenn das Blatt den Fehler zeigen kann', async () => {
    const { api } = makeApi([{ status: 'forbidden' }]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.onAcknowledgeSlotChange(true));
    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(view.result.current.ackFailure?.sheetId).toBe(ORDER_A);
  });

  it('gilt im eigenen Blatt als nicht angesagt, solange das Blatt ihn nicht zeigen kann', async () => {
    const { api } = makeApi([{ status: 'forbidden' }]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(view.result.current.ackFailure?.sheetId).toBeNull();
  });

  it('fragt erst bei der Antwort, ob das Blatt den Fehler zeigen kann', async () => {
    const pending = deferred<OrderCommandResult>();
    const { api } = makeApi([pending.promise]);
    const view = setup(api, { openSheetId: ORDER_A });

    await tap(() => view.result.current.onAcknowledgeSlotChange(true));
    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));
    await tap(() => view.result.current.onAcknowledgeSlotChange(false));
    await settle(pending, { status: 'bad_request' });

    expect(view.result.current.ackFailure?.sheetId).toBeNull();
  });

  it('lädt nach einem unklaren Ausgang das Blatt derselben Bestellung und die Liste je einmal nach', async () => {
    const { api } = makeApi([{ status: 'timeout' }]);
    const view = setup(api, { openSheetId: ORDER_A });
    await tap(() => view.result.current.onAcknowledgeSlotChange(true));
    const before = view.result.current.sheetReloadKey;

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(view.result.current.sheetReloadKey).not.toBe(before);
    expect(view.reloadAfterCommand).toHaveBeenCalledTimes(1);
    expect(view.result.current.ackFailure).toMatchObject({ failure: 'timeout', sheetId: ORDER_A });
  });

  it('lädt das Blatt nach einem unklaren Ausgang auch nach, wenn es den Fehler noch nicht zeigen kann', async () => {
    const { api } = makeApi([{ status: 'network' }]);
    const view = setup(api, { openSheetId: ORDER_A });
    const before = view.result.current.sheetReloadKey;

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(view.result.current.sheetReloadKey).not.toBe(before);
    expect(view.result.current.ackFailure?.sheetId).toBeNull();
  });

  it('lädt das Blatt nach einer sicheren Ablehnung nicht nach', async () => {
    const { api } = makeApi([{ status: 'bad_request' }]);
    const view = setup(api, { openSheetId: ORDER_A });
    const before = view.result.current.sheetReloadKey;

    await tap(() => view.result.current.acknowledgeSheet(ORDER_A, '0712'));

    expect(view.result.current.ackFailure).toMatchObject({
      orderId: ORDER_A,
      failure: 'bad_request',
    });
    expect(view.result.current.sheetReloadKey).toBe(before);
  });
});

// ---------------------------------------------------------------------------------------------------

describe('useOrderCommands: stabile Handler', () => {
  it('liefert über neue Eingaben und Zustandswechsel dieselben Handler', async () => {
    const { api } = makeApi([{ status: 'network' }]);
    const view = setup(api);
    const before: Commands = view.result.current;

    view.update({ openSheetId: ORDER_B, orders: [voicePickup()], listPhase: 'reloading' });
    await tap(() => view.result.current.openConfirm(TARGET_A, trigger()));
    await tap(() => view.result.current.confirmAdvance());
    const after: Commands = view.result.current;

    expect(after.dismissToast).toBe(before.dismissToast);
    expect(after.onAcknowledgeSlotChange).toBe(before.onAcknowledgeSlotChange);
    expect(after.openConfirm).toBe(before.openConfirm);
    expect(after.openEnd).toBe(before.openEnd);
    expect(after.closeLayer).toBe(before.closeLayer);
    expect(after.confirmAdvance).toBe(before.confirmAdvance);
    expect(after.confirmEnd).toBe(before.confirmEnd);
    expect(after.acknowledgeRow).toBe(before.acknowledgeRow);
    expect(after.acknowledgeBar).toBe(before.acknowledgeBar);
    expect(after.acknowledgeSheet).toBe(before.acknowledgeSheet);
  });
});

// ---------------------------------------------------------------------------------------------------
// Fokus: eine schlanke Host-Komponente stellt die Spalte „Quittieren" ([data-ack-id], .lane--ack h2),
// „Neu laden", ein Blatt und die Rückfrage dar. Neuladen läuft wie in der Übersicht: erst „lädt neu",
// dann die neue Liste.

interface HostProps {
  readonly api: OrdersApi;
  readonly openSheetId: string | null;
  readonly initialOrders: readonly OpenOrderListItem[];
  readonly loadOrders: () => Promise<readonly OpenOrderListItem[]>;
  readonly closeSheetAfterCommand: () => void;
}

const noop = (): void => undefined;

function Host({ api, openSheetId, initialOrders, loadOrders, closeSheetAfterCommand }: HostProps) {
  const [orders, setOrders] = useState(initialOrders);
  const [listPhase, setListPhase] = useState<'ready' | 'reloading'>('ready');
  const contentRef = useRef<HTMLDivElement>(null);
  const reloadButtonRef = useRef<HTMLButtonElement>(null);
  const reloadAfterCommand = useCallback(() => {
    setListPhase('reloading');
    void (async () => {
      const next = await loadOrders();
      setOrders(next);
      setListPhase('ready');
    })();
  }, [loadOrders]);
  const commands = useOrderCommands({
    api,
    openSheetId,
    orders,
    listPhase,
    closeSheetAfterCommand,
    reloadAfterCommand,
    onExpired: noop,
    contentRef,
    reloadButtonRef,
  });
  const waiting = orders.filter(needsAcknowledgement);
  const firstWaiting = waiting[0];
  const sheetOrder = orders.find((o) => o.id === openSheetId);
  return (
    <>
      <div ref={contentRef}>
        <button ref={reloadButtonRef} type="button">
          Neu laden
        </button>
        {firstWaiting !== undefined ? (
          <button
            type="button"
            onClick={() => commands.acknowledgeBar(firstWaiting.id, firstWaiting.order_number)}
          >
            Jetzt quittieren
          </button>
        ) : null}
        <section className="lane--ack" aria-label="Quittieren">
          <h2 tabIndex={-1}>Quittieren</h2>
          {waiting.map((o) => (
            <button
              key={o.id}
              type="button"
              data-ack-id={o.id}
              onClick={() => commands.acknowledgeRow(o.id, o.order_number)}
            >
              Quittieren {o.order_number}
            </button>
          ))}
        </section>
        {orders.map((o) => (
          <button
            key={o.id}
            type="button"
            onClick={(event) => commands.openConfirm(targetOf(o), event.currentTarget)}
          >
            Beenden {o.order_number}
          </button>
        ))}
      </div>
      {openSheetId !== null ? (
        <div role="dialog" aria-label="Blatt">
          <button type="button">Im Blatt</button>
          {sheetOrder !== undefined ? (
            <button
              type="button"
              onClick={() => commands.acknowledgeSheet(sheetOrder.id, sheetOrder.order_number)}
            >
              Blatt quittieren
            </button>
          ) : null}
        </div>
      ) : null}
      {commands.layer !== null ? (
        <div role="alertdialog" aria-label="Rückfrage">
          <button type="button" onClick={commands.closeLayer}>
            Abbrechen
          </button>
          <button type="button" onClick={commands.confirmAdvance}>
            Ja, beenden
          </button>
        </div>
      ) : null}
    </>
  );
}

function renderHost(answers: Answer[], openSheetId: string | null = null, orders = ORDERS) {
  const { api } = makeApi(answers);
  const load = deferred<readonly OpenOrderListItem[]>();
  const loadOrders = () => load.promise;
  const closeSheetAfterCommand = vi.fn<() => void>();
  const element = (sheetId: string | null) => (
    <Host
      api={api}
      openSheetId={sheetId}
      initialOrders={orders}
      loadOrders={loadOrders}
      closeSheetAfterCommand={closeSheetAfterCommand}
    />
  );
  const view = render(element(openSheetId));
  return {
    load,
    closeSheetAfterCommand,
    openSheet(sheetId: string | null) {
      view.rerender(element(sheetId));
    },
  };
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name });
}

function focusAndClick(element: HTMLElement): void {
  element.focus();
  fireEvent.click(element);
}

const ACKNOWLEDGED_A = [voiceDelivery({ acknowledged: true }), voicePickup(), manualDelivery()];

describe('useOrderCommands: Fokus nach dem Befehl', () => {
  it('setzt nach Quittieren in der Zeile den Fokus auf den nächsten Quittieren-Knopf, sobald die Liste da ist', async () => {
    const pending = deferred<OrderCommandResult>();
    const host = renderHost([pending.promise]);
    const row = button('Quittieren 0712');

    await tap(() => focusAndClick(row));
    await settle(pending, OK);
    expect(document.activeElement).toBe(row);

    await settle(host.load, ACKNOWLEDGED_A);
    expect(document.activeElement).toBe(button('Quittieren 0713'));
  });

  it('setzt den Fokus nach dem letzten Quittieren auf die Überschrift der Spalte', async () => {
    const host = renderHost([OK], null, [voiceDelivery(), manualDelivery()]);

    await tap(() => focusAndClick(button('Quittieren 0712')));
    await settle(host.load, [voiceDelivery({ acknowledged: true }), manualDelivery()]);

    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Quittieren' }));
  });

  it('lässt den Fokus, wo er inzwischen ist', async () => {
    const pending = deferred<OrderCommandResult>();
    const host = renderHost([pending.promise]);

    await tap(() => focusAndClick(button('Quittieren 0712')));
    const elsewhere = button('Beenden 0714');
    elsewhere.focus();
    await settle(pending, OK);
    await settle(host.load, ACKNOWLEDGED_A);

    // Die Zeile ist mit dem neuen Stand verschwunden; der Fokus lag aber nicht mehr dort.
    expect(screen.queryByRole('button', { name: 'Quittieren 0712' })).toBeNull();
    expect(document.activeElement).toBe(elsewhere);
  });

  it('springt nach einem unklaren Ausgang weiter, wenn die neue Liste die Bestellung quittiert zeigt', async () => {
    const host = renderHost([{ status: 'timeout' }]);

    await tap(() => focusAndClick(button('Quittieren 0712')));
    await settle(host.load, ACKNOWLEDGED_A);

    expect(document.activeElement).toBe(button('Quittieren 0713'));
  });

  it('setzt nach Quittieren in der Jetzt-Leiste den Fokus auf „Neu laden"', async () => {
    const host = renderHost([OK]);

    await tap(() => focusAndClick(button('Jetzt quittieren')));
    expect(document.activeElement).toBe(button('Neu laden'));

    await settle(host.load, ACKNOWLEDGED_A);
    expect(document.activeElement).toBe(button('Neu laden'));
  });

  it('schließt nach Quittieren im Blatt das Blatt und setzt den Fokus auf „Neu laden"', async () => {
    const host = renderHost([OK], ORDER_A);

    await tap(() => focusAndClick(button('Blatt quittieren')));

    expect(host.closeSheetAfterCommand).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button('Neu laden'));
  });

  it('lässt den Fokus im Blatt einer anderen Bestellung, das während des Befehls aufging', async () => {
    const pending = deferred<OrderCommandResult>();
    const host = renderHost([pending.promise]);

    await tap(() => focusAndClick(button('Quittieren 0712')));
    host.openSheet(ORDER_B);
    const inSheet = button('Im Blatt');
    inSheet.focus();
    await settle(pending, OK);
    await settle(host.load, ACKNOWLEDGED_A);

    expect(screen.queryByRole('button', { name: 'Quittieren 0712' })).toBeNull();
    expect(host.closeSheetAfterCommand).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(inSheet);
  });

  it('gibt den Fokus nach „Abbrechen" der Rückfrage an ihren Auslöser zurück', async () => {
    renderHost([]);
    const opener = button('Beenden 0712');

    await tap(() => focusAndClick(opener));
    await tap(() => focusAndClick(button('Abbrechen')));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(opener);
  });

  it('setzt nach Erfolg aus der Rückfrage den Fokus auf „Neu laden"', async () => {
    renderHost([OK]);

    await tap(() => focusAndClick(button('Beenden 0712')));
    await tap(() => focusAndClick(button('Ja, beenden')));

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(document.activeElement).toBe(button('Neu laden'));
  });

  it('lässt den Fokus nach einem Fehler in der Rückfrage und gibt ihn danach an den Auslöser zurück', async () => {
    const host = renderHost([{ status: 'network' }]);
    const opener = button('Beenden 0712');

    await tap(() => focusAndClick(opener));
    const confirm = button('Ja, beenden');
    await tap(() => focusAndClick(confirm));
    await settle(host.load, ORDERS);
    expect(document.activeElement).toBe(confirm);

    await tap(() => focusAndClick(button('Abbrechen')));
    expect(document.activeElement).toBe(opener);
  });
});

// ---------------------------------------------------------------------------------------------------
// Fokus in der Spalte hängt am Stand der Liste: erst eine fertige neue Liste setzt ihn, ein Fehlschlag
// des Neuladens verwirft die Kandidaten.

function ackLane(): { readonly root: HTMLDivElement; readonly rowA: HTMLButtonElement } {
  const root = document.createElement('div');
  const lane = document.createElement('section');
  lane.className = 'lane--ack';
  const heading = document.createElement('h2');
  heading.tabIndex = -1;
  heading.textContent = 'Quittieren';
  lane.append(heading);
  const rows = [ORDER_A, ORDER_B].map((id) => {
    const row = document.createElement('button');
    row.type = 'button';
    row.dataset.ackId = id;
    lane.append(row);
    return row;
  });
  root.append(lane);
  document.body.append(root);
  const rowA = rows[0];
  if (rowA === undefined) throw new Error('test: missing row');
  return { root, rowA };
}

describe('useOrderCommands: Fokus und Stand der Liste', () => {
  it('verwirft die Fokus-Kandidaten, wenn das Neuladen scheitert', async () => {
    const { root, rowA } = ackLane();
    const view = setup(makeApi([OK]).api, { contentRef: { current: root } });

    rowA.focus();
    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    view.update({ listPhase: 'reloading' });
    view.update({ listPhase: 'failed', orders: [] });
    rowA.remove();
    view.update({ listPhase: 'ready', orders: ACKNOWLEDGED_A });

    expect(document.activeElement).toBe(document.body);
    root.remove();
  });

  it('setzt den Fokus erst, wenn eine laufende Neuladung fertig ist', async () => {
    const { root, rowA } = ackLane();
    const view = setup(makeApi([OK]).api, {
      contentRef: { current: root },
      listPhase: 'reloading',
    });

    rowA.focus();
    await tap(() => view.result.current.acknowledgeRow(ORDER_A, '0712'));
    rowA.remove();
    // Ein neues Rendern während des Neuladens setzt noch keinen Fokus.
    view.update({ orders: [...ORDERS] });
    expect(document.activeElement).toBe(document.body);

    view.update({ listPhase: 'ready', orders: ACKNOWLEDGED_A });
    expect(document.activeElement).toBe(root.querySelector(`[data-ack-id="${ORDER_B}"]`));
    root.remove();
  });
});
