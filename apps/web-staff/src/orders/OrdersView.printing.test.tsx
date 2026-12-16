import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import type {
  OpenOrderListItem,
  OrderDetail,
  OrderPrintCopiesResponse,
  PrintingStatusResponse,
} from '@fluvo/schemas';
import type { GetOrderDetailResult, ListOrdersResult, OrdersApi } from '../api/orders';
import type {
  GetOrderPrintCopiesResult,
  GetPrintingStatusResult,
  PrintingApi,
} from '../api/printing';
import { historySettled } from '../../test/history-settle';
import { audibleAlerts, recordLiveEntries } from '../../test/live-regions';
import { PrintStatusAlert } from '../printing/PrintStatusNotes';
import { OrdersView } from './OrdersView';

// Druckzustand in der Übersicht: Oben auf der Seite steht der Hinweis zu Drucker und wartenden Bons (den Stand fragt
// die Hülle ab und reicht ihn herein); „Ansehen“ öffnet das Detailblatt der Bestellung, nach dem Schließen steht der
// Fokus wieder dort oder auf dem nächsten Ziel, das bleibt. Im Blatt sagt die zweite Stufe nach dem Quittieren, wie es
// um den Bon steht (gedruckt mit Uhrzeit, wird gedruckt, nicht gedruckt mit Handgriff, kein Drucker), solange nichts
// geladen ist nur „quittiert“; geladen wird nur, wenn die Stufe zu sehen ist. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const PICKUP_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000881';
const DELIVERY_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000882';
const VOICE_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000883';
const CONTACT = 'Erika Beispiel (erfunden)';

function item(overrides: Partial<OpenOrderListItem>): OpenOrderListItem {
  return {
    id: PICKUP_ID,
    order_number: '0881',
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    contact_name: CONTACT,
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    ...overrides,
  };
}

const PICKUP = item({});
const DELIVERY = item({
  id: DELIVERY_ID,
  order_number: '0882',
  order_type: 'delivery',
  delivery_address: { street: 'Musterweg (erfunden)', house_number: '12', city_district: null },
});
const VOICE = item({ id: VOICE_ID, order_number: '0883', channel: 'voice', acknowledged: false });
const ITEMS = [PICKUP, DELIVERY, VOICE];

function detailOf(list: OpenOrderListItem): OrderDetail {
  return {
    id: list.id,
    order_number: list.order_number,
    order_type: list.order_type,
    status: 'received',
    channel: list.channel,
    acknowledged: list.acknowledged,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: list.business_date,
    received_at: list.received_at,
    due_at: null,
    subtotal_cents: list.total_cents,
    total_cents: list.total_cents,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: list.total_cents,
        line_total_cents: list.total_cents,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
    customer: {
      contact_name: list.contact_name,
      contact_phone: '+49 30 23125 881',
      note: null,
      address:
        list.order_type === 'delivery'
          ? {
              street: 'Musterweg (erfunden)',
              house_number: '12',
              postal_code: '99901',
              city_district: null,
              floor: null,
            }
          : null,
    },
    delivery:
      list.order_type === 'delivery' ? { zone_name: 'Zone Mitte (erfunden)', fee_cents: 0 } : null,
    ended_at: null,
    reason_code: null,
  };
}

function ordersApi(): OrdersApi {
  const open: ListOrdersResult = {
    status: 'ok',
    view: 'open',
    list: {
      orders: ITEMS,
      incomplete: [],
      server_time: '2026-10-06T16:10:00.000Z',
      preorder_highlight_minutes: 30,
      truncated: false,
    },
  };
  return {
    async listOrders(view) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      return open;
    },
    async getOrderDetail(id): Promise<GetOrderDetailResult> {
      const found = ITEMS.find((i) => i.id === id);
      return found === undefined
        ? { status: 'not_found' }
        : { status: 'ok', order: detailOf(found) };
    },
    advanceOrder: () => Promise.resolve({ status: 'error' }),
    cancelOrder: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: () => Promise.resolve({ status: 'error' }),
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  };
}

interface Printing {
  readonly api: PrintingApi;
  readonly copyIds: string[];
  readonly value: PrintingStatusResponse;
}

function printing(
  value: PrintingStatusResponse,
  copies: (
    orderId: string,
  ) => GetOrderPrintCopiesResult | Promise<GetOrderPrintCopiesResult> = () => ({
    status: 'ok',
    copies: [],
  }),
) {
  const copyIds: string[] = [];
  const api: PrintingApi = {
    getPrintingStatus(): Promise<GetPrintingStatusResult> {
      return Promise.resolve({ status: 'ok', printing: value });
    },
    getOrderPrintCopies(orderId) {
      copyIds.push(orderId);
      return Promise.resolve(copies(orderId));
    },
  };
  return { api, copyIds, value };
}

function statusOf(
  printer: PrintingStatusResponse['printer'],
  waiting: PrintingStatusResponse['waiting'] = [],
): PrintingStatusResponse {
  return { printer, waiting, waiting_more: 0, checked_at: '2026-10-06T16:10:00.000Z' };
}

function copiesResult(copies: OrderPrintCopiesResponse['copies']): GetOrderPrintCopiesResult {
  return { status: 'ok', copies };
}

function renderView({ api, value }: Printing) {
  const headingRef = createRef<HTMLHeadingElement>();
  const ui = (status: PrintingStatusResponse, unknownSince: string | null = null) => (
    <>
      <h1 ref={headingRef} tabIndex={-1}>
        Offene Bestellungen
      </h1>
      <OrdersView
        api={ordersApi()}
        timezone={TIMEZONE}
        businessDay={BUSINESS_DAY}
        onSessionExpired={() => undefined}
        headingRef={headingRef}
        printingApi={api}
        printStatus={{ status, unknownSince }}
      />
    </>
  );
  const view = render(ui(value));
  return {
    headingRef,
    setStatus: (status: PrintingStatusResponse, unknownSince: string | null = null) =>
      view.rerender(ui(status, unknownSince)),
  };
}

async function ready(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Quittieren/ });
}

async function openSheet(number: string): Promise<HTMLElement> {
  await ready();
  fireEvent.click(screen.getByRole('button', { name: `Bestellung ${number} öffnen` }));
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

function secondStage(dialog: HTMLElement): string {
  const list = within(dialog).getByRole('list', { name: 'Stand der Bestellung' });
  const stages = within(list)
    .getAllByRole('listitem')
    .map((li) => li.textContent ?? '');
  return stages[1] ?? '';
}

afterEach(async () => {
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Übersicht: Hinweis zum Druck oben auf der Seite', () => {
  it('nennt einen gestörten Drucker über der Liste', async () => {
    renderView(
      printing(statusOf({ state: 'fault', cause: 'paper_out', since: '2026-10-06T16:02:00.000Z' })),
    );
    await ready();

    const title = await screen.findByText('Drucker: Papier leer.', { selector: 'b' });
    expect(title.closest('[role="dialog"]')).toBeNull();
  });

  it('nennt einen wartenden Bon ohne Personendaten und öffnet mit „Ansehen“ sein Blatt', async () => {
    renderView(
      printing(
        statusOf({ state: 'silent', last_seen_at: '2026-10-06T16:01:00.000Z' }, [
          {
            order_id: DELIVERY_ID,
            order_number: '0882',
            copy_label: 'fahrer_kunde',
            cause: 'printer_silent',
            waiting_since: '2026-10-06T16:03:00.000Z',
          },
        ]),
      ),
    );
    await ready();

    const title = await screen.findByText('Bestellung 0882: Fahrer/Kunde nicht gedruckt', {
      selector: 'b',
    });
    const note = title.closest<HTMLElement>('.note');
    if (note === null) throw new Error('Hinweis fehlt');
    expect(note.textContent ?? '').not.toMatch(/Erika|23125|Musterweg/);

    fireEvent.click(within(note).getByRole('button', { name: /^Ansehen/ }));

    expect(await screen.findByRole('dialog', { name: 'Bestellung 0882' })).toBeDefined();
  });
});

describe('Übersicht: Handgriff „noch einmal drucken“ verweist auf „Heute“', () => {
  // Der Druckknopf steht nur im Blatt auf „Heute“; die Übersicht sagt, wo es geht.
  it.each([
    ['failed', 'Drucken hat nicht geklappt. Unter „Heute“ noch einmal drucken.'],
    [
      'fetched_unconfirmed',
      'Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, unter „Heute“ noch einmal drucken.',
    ],
  ] as const)('nennt im Hinweis oben bei %s den Weg über „Heute“', async (cause, text) => {
    renderView(
      printing(
        statusOf({ state: 'ok' }, [
          {
            order_id: PICKUP_ID,
            order_number: '0881',
            copy_label: 'single',
            cause,
            waiting_since: '2026-10-06T16:03:00.000Z',
          },
        ]),
      ),
    );
    await ready();

    const title = await screen.findByText('Bestellung 0881: Bon nicht gedruckt', { selector: 'b' });
    expect(title.closest('.note')?.textContent ?? '').toContain(text);
  });

  it.each([
    ['failed', 'Drucken hat nicht geklappt. Unter „Heute“ noch einmal drucken.'],
    [
      'fetched_unconfirmed',
      'Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, unter „Heute“ noch einmal drucken.',
    ],
  ] as const)('nennt im Blatt bei %s den Weg über „Heute“', async (reason, text) => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([{ copy_label: 'single', state: { state: 'not_printed', reason } }]),
      ),
    );
    const dialog = await openSheet('0881');

    const title = await within(dialog).findByText('Bon nicht gedruckt', { selector: 'b' });
    expect(title.closest('.note')?.textContent ?? '').toContain(text);
  });
});

describe('Übersicht: Stand des Bons im Detailblatt', () => {
  it('nennt „Bon gedruckt“ mit der Uhrzeit des spätesten Exemplars, wenn alle angeforderten gedruckt sind', async () => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([
          { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T16:06:00.000Z' } },
          {
            copy_label: 'fahrer_kunde',
            state: { state: 'printed', at: '2026-10-06T16:07:00.000Z' },
          },
        ]),
      ),
    );
    const dialog = await openSheet('0882');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon gedruckt 18:07'));
    expect(secondStage(dialog)).toContain('Quittiert');
  });

  it('zählt ein nicht angefordertes Exemplar nicht mit', async () => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([
          { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T16:06:00.000Z' } },
          { copy_label: 'fahrer_kunde', state: { state: 'not_requested' } },
        ]),
      ),
    );
    const dialog = await openSheet('0882');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon gedruckt 18:06'));
  });

  it('nennt „Bon wird gedruckt“, solange ein Exemplar wartet', async () => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([{ copy_label: 'single', state: { state: 'waiting' } }]),
      ),
    );
    const dialog = await openSheet('0881');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon wird gedruckt'));
  });

  it('nennt „Bon nicht gedruckt“, wenn ein Exemplar nicht gedruckt ist', async () => {
    renderView(
      printing(
        statusOf({ state: 'fault', cause: 'cover_open', since: '2026-10-06T16:02:00.000Z' }),
        () =>
          copiesResult([
            { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T16:06:00.000Z' } },
            { copy_label: 'fahrer_kunde', state: { state: 'not_printed', reason: 'cover_open' } },
          ]),
      ),
    );
    const dialog = await openSheet('0882');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon nicht gedruckt'));
    expect(secondStage(dialog)).not.toContain('Bon gedruckt');
  });

  it('nennt „Kein Drucker eingerichtet“ ohne Drucker und ohne Aufträge', async () => {
    renderView(
      printing(statusOf({ state: 'none' }), () =>
        copiesResult([{ copy_label: 'single', state: { state: 'not_requested' } }]),
      ),
    );
    const dialog = await openSheet('0881');

    await waitFor(() => expect(secondStage(dialog)).toContain('Kein Drucker eingerichtet'));
  });

  it('nennt nur „Quittiert“, solange der Stand des Bons nicht geladen ist', async () => {
    const setup = printing(
      statusOf({ state: 'ok' }),
      () => new Promise<GetOrderPrintCopiesResult>(() => undefined),
    );
    const { copyIds } = setup;
    renderView(setup);
    const dialog = await openSheet('0881');

    await waitFor(() => expect(copyIds).toContain(PICKUP_ID));
    const stage = secondStage(dialog);
    // Grossgeschrieben wie die Stufe in den uebrigen Tests der Uebersicht.
    expect(stage).toMatch(/Quittiert$/);
    expect(stage).not.toMatch(/gedruckt|Drucker/);
  });

  it.each([
    ['cover_open', 'Deckel offen. Deckel schließen, der Bon druckt dann von selbst.'],
    [
      'printer_revoked',
      'Drucker ist abgemeldet und druckt nicht mehr. Bon von Hand schreiben und den Inhaber ansprechen.',
    ],
  ] as const)(
    'nennt zu einem nicht gedruckten Exemplar (%s) den Handgriff',
    async (reason, text) => {
      renderView(
        printing(statusOf({ state: 'ok' }), () =>
          copiesResult([
            { copy_label: 'station', state: { state: 'printed', at: '2026-10-06T16:06:00.000Z' } },
            { copy_label: 'fahrer_kunde', state: { state: 'not_printed', reason } },
          ]),
        ),
      );
      const dialog = await openSheet('0882');

      const title = await within(dialog).findByText('Fahrer/Kunde nicht gedruckt', {
        selector: 'b',
      });
      expect(title.closest('.note')?.textContent ?? '').toContain(text);
    },
  );

  it('nennt bei einer nicht quittierten Bestellung erst einen Bon, wenn es einen gibt', async () => {
    const setup = printing(statusOf({ state: 'ok' }), () =>
      copiesResult([{ copy_label: 'single', state: { state: 'not_requested' } }]),
    );
    renderView(setup);
    const dialog = await openSheet('0883');

    await waitFor(() => expect(setup.copyIds).toContain(VOICE_ID));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(secondStage(dialog)).toMatch(/Quittieren\s*noch offen$/);
  });

  it('nennt „Kein Drucker eingerichtet“ auch, solange nicht quittiert ist', async () => {
    renderView(
      printing(statusOf({ state: 'none' }), () =>
        copiesResult([{ copy_label: 'single', state: { state: 'not_requested' } }]),
      ),
    );
    const dialog = await openSheet('0883');

    await waitFor(() => expect(secondStage(dialog)).toContain('Kein Drucker eingerichtet'));
    expect(secondStage(dialog)).toContain('noch offen');
  });

  it.each(['failed', 'fetched_unconfirmed'] as const)(
    'schickt bei einem nicht gedruckten Bon (%s) zuerst zum Quittieren',
    async (reason) => {
      renderView(
        printing(statusOf({ state: 'ok' }), () =>
          copiesResult([{ copy_label: 'single', state: { state: 'not_printed', reason } }]),
        ),
      );
      const dialog = await openSheet('0883');

      await waitFor(() =>
        expect(dialog.textContent).toContain(
          'rst quittieren, dann unter „Heute“ noch einmal drucken.',
        ),
      );
    },
  );

  it('nennt bei einer nicht quittierten Bestellung den von selbst gedruckten Bon', async () => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([
          { copy_label: 'single', state: { state: 'printed', at: '2026-10-06T16:06:00.000Z' } },
        ]),
      ),
    );
    const dialog = await openSheet('0883');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon gedruckt 18:06'));
    expect(secondStage(dialog)).toContain('noch offen');
  });

  it('nennt bei einer nicht quittierten Bestellung Ursache und Handgriff eines nicht gedruckten Bons', async () => {
    renderView(
      printing(statusOf({ state: 'ok' }), () =>
        copiesResult([
          { copy_label: 'single', state: { state: 'not_printed', reason: 'cover_open' } },
        ]),
      ),
    );
    const dialog = await openSheet('0883');

    await waitFor(() => expect(secondStage(dialog)).toContain('Bon nicht gedruckt'));
    expect(dialog.textContent).toContain('Deckel schließen, der Bon druckt dann von selbst.');
  });

  it('nennt bei unbekanntem Stand nicht den alten „Kein Drucker eingerichtet“', async () => {
    const setup = printing(statusOf({ state: 'none' }), () =>
      copiesResult([{ copy_label: 'single', state: { state: 'not_requested' } }]),
    );
    const { setStatus } = renderView(setup);
    setStatus(setup.value, '2026-10-06T16:09:00.000Z');
    const dialog = await openSheet('0881');
    await waitFor(() => expect(setup.copyIds).toContain(PICKUP_ID));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(secondStage(dialog)).not.toContain('Kein Drucker eingerichtet');
  });

  it('lädt den Stand nicht neu, solange eine Ebene das Blatt verdeckt', async () => {
    const setup = printing(statusOf({ state: 'ok' }), () =>
      copiesResult([{ copy_label: 'single', state: { state: 'waiting' } }]),
    );
    const { setStatus } = renderView(setup);
    const dialog = await openSheet('0881');
    await waitFor(() => expect(setup.copyIds).toHaveLength(1));

    fireEvent.click(within(dialog).getByRole('button', { name: 'Stornieren' }));
    await screen.findByRole('dialog', { name: /storn/i });
    // Das Neuzeichnen mit dem neuen Stand läuft samt seinen Effekten vollständig, bevor `setStatus` zurückkehrt.
    setStatus({ ...statusOf({ state: 'ok' }), checked_at: '2026-10-06T16:10:30.000Z' });

    expect(setup.copyIds).toHaveLength(1);
  });
});

describe('Übersicht: Fokus nach dem Schließen eines Blatts aus „Ansehen“', () => {
  function waiting(...orders: (readonly [string, string])[]): PrintingStatusResponse['waiting'] {
    return orders.map(([id, number]) => ({
      order_id: id,
      order_number: number,
      copy_label: 'single',
      cause: 'paper_out',
      waiting_since: '2026-10-06T16:03:00.000Z',
    }));
  }

  const PAPER = { state: 'fault', cause: 'paper_out', since: '2026-10-06T16:02:00.000Z' } as const;

  async function openFromNote(number: string): Promise<void> {
    await ready();
    fireEvent.click(
      await screen.findByRole('button', { name: new RegExp(`^Ansehen: Bestellung ${number}`) }),
    );
    await screen.findByRole('dialog', { name: `Bestellung ${number}` });
  }

  function closeSheet(): void {
    fireEvent.keyDown(document, { key: 'Escape' });
  }

  it('geht zurück auf „Ansehen“, solange es dasteht', async () => {
    renderView(printing(statusOf(PAPER, waiting([PICKUP_ID, '0881']))));
    await openFromNote('0881');

    closeSheet();

    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Ansehen: Bestellung 0881, Bon',
      ),
    );
  });

  it('geht auf das nächste andere „Ansehen“, wenn das eigene inzwischen weg ist', async () => {
    const { setStatus } = renderView(
      printing(statusOf(PAPER, waiting([PICKUP_ID, '0881'], [VOICE_ID, '0883']))),
    );
    await openFromNote('0881');

    setStatus(statusOf(PAPER, waiting([VOICE_ID, '0883'])));
    closeSheet();

    await waitFor(() =>
      expect(document.activeElement?.getAttribute('aria-label')).toBe(
        'Ansehen: Bestellung 0883, Bon',
      ),
    );
  });

  it('geht auf die Zeile der Bestellung, wenn kein „Ansehen“ mehr dasteht', async () => {
    const { setStatus } = renderView(printing(statusOf(PAPER, waiting([PICKUP_ID, '0881']))));
    await openFromNote('0881');

    setStatus(statusOf(PAPER));
    closeSheet();

    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Bestellung 0881 öffnen' }),
      ),
    );
  });

  it('geht auf die Überschrift, wenn weder „Ansehen“ noch die Zeile dasteht', async () => {
    const GONE_ID = '0c0c0c0c-0c0c-4c0c-8c0c-000000000889';
    const { setStatus, headingRef } = renderView(
      printing(statusOf(PAPER, waiting([GONE_ID, '0889']))),
    );
    await openFromNote('0889');

    setStatus(statusOf(PAPER));
    closeSheet();

    await waitFor(() => expect(document.activeElement).toBe(headingRef.current));
  });

  describe('ohne Blatt', () => {
    function ansehen(number: string): HTMLElement {
      return screen.getByRole('button', { name: `Ansehen: Bestellung ${number}, Bon` });
    }

    it('geht auf das nächste „Ansehen“, wenn das fokussierte verschwindet', async () => {
      const { setStatus } = renderView(
        printing(statusOf(PAPER, waiting([PICKUP_ID, '0881'], [VOICE_ID, '0883']))),
      );
      await ready();
      ansehen('0881').focus();

      setStatus(statusOf(PAPER, waiting([VOICE_ID, '0883'])));

      await waitFor(() => expect(document.activeElement).toBe(ansehen('0883')));
    });

    it('geht auf die Überschrift, wenn kein „Ansehen“ mehr dasteht', async () => {
      const { setStatus, headingRef } = renderView(
        printing(statusOf(PAPER, waiting([PICKUP_ID, '0881']))),
      );
      await ready();
      ansehen('0881').focus();

      setStatus(statusOf(PAPER));

      await waitFor(() => expect(document.activeElement).toBe(headingRef.current));
    });

    it('geht auf die Überschrift, wenn der Stand unbekannt wird', async () => {
      const value = statusOf(PAPER, waiting([PICKUP_ID, '0881']));
      const { setStatus, headingRef } = renderView(printing(value));
      await ready();
      ansehen('0881').focus();

      setStatus(value, '2026-10-06T16:09:00.000Z');

      await waitFor(() => expect(document.activeElement).toBe(headingRef.current));
    });

    it('lässt den Fokus auf „Ansehen“, solange es dasteht', async () => {
      const { setStatus } = renderView(printing(statusOf(PAPER, waiting([PICKUP_ID, '0881']))));
      await ready();
      ansehen('0881').focus();

      setStatus({
        ...statusOf(PAPER, waiting([PICKUP_ID, '0881'])),
        checked_at: '2026-10-06T16:10:30.000Z',
      });

      expect(document.activeElement).toBe(ansehen('0881'));
    });
  });
});

// Die Ansage zum Druck kommt aus der Hülle (`PrintStatusAlert`); hier umschließt sie die Übersicht wie dort. Liegt eine
// modale Ebene über Liste oder Blatt, hört niemand eine Region darunter: dann wird zurückgehalten und angesagt, sobald
// die Ebene zu ist.
describe('Übersicht: Ansage zum Druck mit offenen Ebenen', () => {
  const PAPER = { state: 'fault', cause: 'paper_out', since: '2026-10-06T16:02:00.000Z' } as const;
  const FIRST = statusOf(PAPER);
  const NEW_TITLE = 'Bestellung 0882: Fahrer/Kunde nicht gedruckt';
  const SECOND: PrintingStatusResponse = {
    ...statusOf(PAPER, [
      {
        order_id: DELIVERY_ID,
        order_number: '0882',
        copy_label: 'fahrer_kunde',
        cause: 'printer_silent',
        waiting_since: '2026-10-06T16:03:00.000Z',
      },
    ]),
    checked_at: '2026-10-06T16:10:30.000Z',
  };

  function renderWithAlert(first: PrintingStatusResponse) {
    const { api } = printing(first);
    const ui = (status: PrintingStatusResponse) => (
      <PrintStatusAlert status={status} unknownSince={null} timezone={TIMEZONE} page="orders">
        <OrdersView
          api={ordersApi()}
          timezone={TIMEZONE}
          businessDay={BUSINESS_DAY}
          onSessionExpired={() => undefined}
          printingApi={api}
          printStatus={{ status, unknownSince: null }}
        />
      </PrintStatusAlert>
    );
    const view = render(ui(first));
    return { setStatus: (status: PrintingStatusResponse) => view.rerender(ui(status)) };
  }

  function audibleText(): string {
    return audibleAlerts()
      .map((region) => region.textContent ?? '')
      .join(' ');
  }

  function saidAlerts(said: () => { text: string; alert: boolean }[]): string {
    return said()
      .filter((entry) => entry.alert)
      .map((entry) => entry.text)
      .join(' ');
  }

  it('hält die Ansage zurück, solange eine Ebene über dem Blatt liegt, und sagt sie danach im Blatt', async () => {
    const { setStatus } = renderWithAlert(FIRST);
    const sheet = await openSheet('0881');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    const layer = await screen.findByRole('dialog', { name: /storn/i });
    const said = recordLiveEntries();

    setStatus(SECOND);

    expect(saidAlerts(said)).not.toContain(NEW_TITLE);

    fireEvent.click(within(layer).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /storn/i })).toBeNull());

    await waitFor(() => expect(saidAlerts(said)).toContain(NEW_TITLE));
    expect(audibleText()).toContain(NEW_TITLE);
    expect(audibleAlerts().every((region) => sheet.contains(region))).toBe(true);
  });

  it('hält die Ansage zurück, solange eine Rückfrage aus der Liste offen ist, und sagt sie danach', async () => {
    const { setStatus } = renderWithAlert(FIRST);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: 'Abgeholt, Bestellung 0881' }));
    const confirm = await screen.findByRole('alertdialog');
    const said = recordLiveEntries();

    setStatus(SECOND);

    expect(saidAlerts(said)).not.toContain(NEW_TITLE);

    fireEvent.click(within(confirm).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    await waitFor(() => expect(saidAlerts(said)).toContain(NEW_TITLE));
    expect(audibleText()).toContain(NEW_TITLE);
  });

  it('zeigt in einem neu geöffneten Blatt nicht die Ansage aus dem vorigen', async () => {
    const { setStatus } = renderWithAlert(FIRST);
    const first = await openSheet('0881');
    setStatus(SECOND);
    await waitFor(() =>
      expect(within(first).getByRole('alert').textContent ?? '').toContain(NEW_TITLE),
    );
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    const second = await openSheet('0882');

    expect(within(second).getByRole('alert').textContent ?? '').toBe('');
  });
});
