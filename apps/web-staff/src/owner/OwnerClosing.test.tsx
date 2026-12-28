import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BusinessDayClosingResponse } from '@fluvo/schemas';
import type { CloseDayResult, GetClosingResult, OwnerClosingApi } from '../api/owner-closing';
import type { OrderCommandResult, OrdersApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { recordLiveTexts } from '../../test/live-regions';
import { BackIcon } from '../icons';
import { TOAST_MS } from '../orders/Toast';
import { OwnerClosing } from './OwnerClosing';

// Seite Tagesabschluss (Prototyp inhaber-tagesabschluss, FA-16 Schritt b, ADR 0033 — fluvo kassiert nicht; die Summe
// laut Bons ist reine Anzeige): „noch offen“ oder „abgeschlossen“ als die eine große Sache; offene Bestellungen beendet
// der Inhaber hier über die bestehenden Wege (Rückfrage „als … beenden?“, Grund-Blatt); Zahlen und Storno je Person;
// Abschließen mit Rückfrage; jede Ablehnung des Kerns als klare Meldung. APIs hereingereicht, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const ID_0418 = '0d0d0d0d-0d0d-4d0d-8d0d-000000000418';
const ID_0417 = '0d0d0d0d-0d0d-4d0d-8d0d-000000000417';

const OPEN_DAY: BusinessDayClosingResponse = {
  business_date: '2026-10-06',
  is_today: true,
  closed: null,
  open_until: null,
  open_orders: [
    {
      id: ID_0417,
      order_number: '0417',
      order_type: 'pickup',
      received_at: '2026-10-06T19:05:00.000Z',
      contact_name: null,
    },
    {
      id: ID_0418,
      order_number: '0418',
      order_type: 'delivery',
      received_at: '2026-10-06T19:12:00.000Z',
      contact_name: 'Gast Test (erfunden)',
    },
  ],
  open_orders_truncated: false,
  counts: { orders: 7, open: 2, cancelled: 1, ended_unpaid: 1 },
  completed_total_cents: 6890,
  by_person: [
    { who: { kind: 'staff', name: 'Jana Test (erfunden)' }, cancelled: 1, ended_unpaid: 0 },
    { who: { kind: 'staff', name: 'Mehmet Test (erfunden)' }, cancelled: 0, ended_unpaid: 1 },
  ],
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const READY_DAY: BusinessDayClosingResponse = {
  ...OPEN_DAY,
  open_orders: [],
  counts: { orders: 7, open: 0, cancelled: 1, ended_unpaid: 1 },
};

const CLOSED_DAY: BusinessDayClosingResponse = {
  ...READY_DAY,
  closed: {
    closing_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc061',
    closed_at: '2026-10-06T21:41:00.000Z',
    closed_by_name: 'Inhaber Test (erfunden)',
  },
};

function closingApi(
  answers: readonly GetClosingResult[],
  close: CloseDayResult = { status: 'closed', changed: true },
) {
  const requests: (string | null)[] = [];
  const closes: string[] = [];
  const api: OwnerClosingApi = {
    getClosing: (day) => {
      const answer = answers[Math.min(requests.length, answers.length - 1)];
      requests.push(day);
      return Promise.resolve(answer ?? { status: 'failed' });
    },
    closeDay: (day) => {
      closes.push(day);
      return Promise.resolve(close);
    },
    reopenDay: () => Promise.reject(new Error('not used here')),
  };
  return { api, requests, closes };
}

// Nur Beenden und Stornieren werden hier gebraucht; die übrigen Befehle der Annahme ruft die Seite nie.
function ordersApi(result: OrderCommandResult = { status: 'ok', changed: true }) {
  const unused = () => Promise.reject(new Error('not used on the closing page'));
  return {
    listOrders: unused,
    getOrderDetail: unused,
    acknowledgeOrder: unused,
    completeDeliveryAddress: unused,
    advanceOrder: vi.fn<OrdersApi['advanceOrder']>(() => Promise.resolve(result)),
    cancelOrder: vi.fn<OrdersApi['cancelOrder']>(() => Promise.resolve(result)),
  } satisfies OrdersApi;
}

function renderClosing(
  api: OwnerClosingApi,
  extra: {
    readonly day?: string | null;
    readonly connection?: ConnectionStatus;
    readonly orders?: ReturnType<typeof ordersApi>;
  } = {},
) {
  const onShowDay = vi.fn();
  const onShowOverview = vi.fn();
  const onSessionExpired = vi.fn();
  const onSheetChange = vi.fn();
  const orders = extra.orders ?? ordersApi();
  const props = {
    closingApi: api,
    ordersApi: orders,
    day: extra.day ?? null,
    timezone: TZ,
    now: () => new Date('2026-10-06T21:40:00.000Z'),
    onShowDay,
    onShowOverview,
    onSessionExpired,
    onSheetChange,
  };
  const view = render(<OwnerClosing {...props} connection={extra.connection ?? 'online'} />);
  const rerender = (connection: ConnectionStatus) =>
    view.rerender(<OwnerClosing {...props} connection={connection} />);
  return { onShowDay, onShowOverview, onSessionExpired, onSheetChange, orders, rerender };
}

function stateSection(): HTMLElement {
  return screen.getByRole('region', { name: /offen|beendet|abgeschlossen/ });
}

function closeButton(): HTMLElement {
  return screen.getByRole('button', { name: /abschließen$/ });
}

function statOf(label: string): string | null {
  const term = screen.getByText(label, { selector: 'dt' });
  return term.nextElementSibling?.textContent ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerClosing: Stand des Tages', () => {
  it('setzt den Fokus auf die Überschrift mit dem Geschäftstag', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    const heading = await screen.findByRole('heading', {
      level: 1,
      name: 'Tagesabschluss Di., 6.10.',
    });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('zeigt den Weg zur Übersicht mit dem Zurück-Pfeil wie die übrigen Inhaber-Seiten', async () => {
    const { container: reference } = render(<BackIcon />);
    const expected = reference.querySelector('svg')?.outerHTML;
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    const back = await screen.findByRole('link', { name: 'Übersicht' });
    expect(expected).toBeDefined();
    expect(back.querySelector('svg')?.outerHTML).toBe(expected);
  });

  it('sagt groß, wie viele noch offen sind, und sperrt das Abschließen mit Grund', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch 2 Bestellungen offen' }),
    ).toBeDefined();
    const button = closeButton();
    expect(button.textContent).toBe('Di., 6.10. abschließen');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    const why = document.getElementById(button.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toBe('Erst die 2 offenen Bestellungen unten beenden.');
  });

  it('öffnet bei gesperrtem Abschließen keine Rückfrage, sondern sagt den Grund', async () => {
    const said = recordLiveTexts();
    const { api, closes } = closingApi([{ status: 'ok', closing: OPEN_DAY }]);
    renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Noch 2 Bestellungen offen' });

    fireEvent.click(closeButton());

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(said()).toContain('Erst die 2 offenen Bestellungen unten beenden.'));
    expect(closes).toEqual([]);
  });

  it('nennt eine einzelne offene Bestellung in der Einzahl', async () => {
    renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: {
            ...OPEN_DAY,
            open_orders: OPEN_DAY.open_orders.slice(0, 1),
            counts: { ...OPEN_DAY.counts, open: 1 },
          },
        },
      ]).api,
    );
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch 1 Bestellung offen' }),
    ).toBeDefined();
    expect(screen.getByText('Erst die offene Bestellung unten beenden.')).toBeDefined();
  });

  it('zeigt einen abgeschlossenen Tag mit Zeit und Person, ohne Liste und ohne „abschließen“', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: CLOSED_DAY }]).api);
    const heading = await screen.findByRole('heading', {
      level: 2,
      name: 'Di., 6.10. ist abgeschlossen',
    });
    expect(heading.parentElement?.textContent).toContain(
      'Um 23:41 von Inhaber Test (erfunden). Neue Bestellungen und Stornos sind für diesen Tag gesperrt.',
    );
    expect(screen.queryByRole('button', { name: /abschließen$/ })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Noch offen' })).toBeNull();
  });
});

describe('OwnerClosing: offene Bestellungen', () => {
  it('listet Nummer, Name, Art und Eingang, ohne Betrag', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    const list = await screen.findByRole('region', { name: 'Noch offen' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.stringContaining('0417Gast ohne NamenAbholung · 21:05'),
      expect.stringContaining('0418Gast Test (erfunden)Lieferung · 21:12'),
    ]);
    expect(list.textContent).not.toContain('€');
    expect(
      within(list)
        .getByRole('button', { name: 'Beenden: Bestellung 0418' })
        .getAttribute('aria-haspopup'),
    ).toBe('dialog');
  });

  it('fragt, wie sie ausgegangen ist, mit den Wörtern ihrer Bestellart', async () => {
    const { onSheetChange } = renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));

    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0418 beenden' });
    expect(
      within(sheet)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Zurück', 'Geliefert', 'Nicht zugestellt', 'Storniert']);
    expect(onSheetChange).toHaveBeenLastCalledWith(true);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onSheetChange).toHaveBeenLastCalledWith(false);
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'Beenden: Bestellung 0418' }),
    );
  });

  it('beendet als geliefert über die bestehende Rückfrage und lädt den Tag neu', async () => {
    const said = recordLiveTexts();
    const { api, requests } = closingApi([
      { status: 'ok', closing: OPEN_DAY },
      {
        status: 'ok',
        closing: { ...OPEN_DAY, open_orders: OPEN_DAY.open_orders.slice(0, 1) },
      },
    ]);
    const { orders } = renderClosing(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Geliefert' }));

    const confirm = screen.getByRole('alertdialog', {
      name: 'Bestellung 0418 als geliefert beenden?',
    });
    fireEvent.click(within(confirm).getByRole('button', { name: 'Ja, geliefert' }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(orders.advanceOrder).toHaveBeenCalledWith(ID_0418, {
      to: 'delivered',
      idempotency_key: expect.any(String),
    });
    await waitFor(() => expect(said()).toContain('Bestellung 0418 als geliefert beendet.'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Beenden: Bestellung 0418' })).toBeNull();
  });

  it('storniert über das bestehende Grund-Blatt mit Pflichtgrund', async () => {
    const { orders } = renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0417' }));
    expect(
      within(screen.getByRole('dialog'))
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Zurück', 'Abgeholt', 'Nie abgeholt', 'Storniert']);
    fireEvent.click(screen.getByRole('button', { name: 'Storniert' }));

    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0417 stornieren' });
    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

    await waitFor(() =>
      expect(orders.cancelOrder).toHaveBeenCalledWith(ID_0417, {
        reason: 'fehleingabe',
        idempotency_key: expect.any(String),
      }),
    );
  });

  it.each([
    [
      'already_out',
      'Bestellung 0417 storniert. Bon ist schon gedruckt, bitte der Küche Bescheid sagen.',
    ],
    ['withdrawn', 'Bestellung 0417 storniert. Der Bon wird nicht gedruckt.'],
    ['none', 'Bestellung 0417 storniert. Der Küche Bescheid sagen.'],
  ] as const)(
    'after the cancel it says what became of the bon (%s)',
    async (printOutcome, text) => {
      const orders = ordersApi({ status: 'ok', changed: true, printOutcome });
      renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, { orders });
      fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0417' }));
      fireEvent.click(screen.getByRole('button', { name: 'Storniert' }));
      const sheet = screen.getByRole('dialog', { name: 'Bestellung 0417 stornieren' });
      fireEvent.click(
        within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
      );
      fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

      expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);
    },
  );

  async function cancelWith(result: OrderCommandResult): Promise<void> {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, {
      orders: ordersApi(result),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0417' }));
    fireEvent.click(screen.getByRole('button', { name: 'Storniert' }));
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0417 stornieren' });
    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
  }

  it('a repeated cancel names the bon like the first one', async () => {
    await cancelWith({ status: 'ok', changed: false, printOutcome: 'already_out' });

    expect(
      (
        await screen.findAllByText(
          'Bestellung 0417 storniert. Bon ist schon gedruckt, bitte der Küche Bescheid sagen.',
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it('a bon already in the kitchen: the message stays until it is closed', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await cancelWith({ status: 'ok', changed: true, printOutcome: 'already_out' });
      const close = await screen.findByRole('button', { name: 'Meldung schließen' });
      // Eine eigene Zeile der Seite, kein Toast: Sie liegt nicht über Knöpfen eines Blatts.
      expect(close.closest('.toast')).toBeNull();
      expect(close.closest('.note')).not.toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(TOAST_MS * 2);
      });
      expect(screen.getByRole('button', { name: 'Meldung schließen' })).toBe(close);

      fireEvent.click(close);
      expect(screen.queryByRole('button', { name: 'Meldung schließen' })).toBeNull();
      expect(document.activeElement?.tagName).toBe('H1');
    } finally {
      vi.useRealTimers();
    }
  });

  it('beendet ohne Übergabe über das Grund-Blatt „nie abgeholt“', async () => {
    const { orders } = renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0417' }));
    fireEvent.click(screen.getByRole('button', { name: 'Nie abgeholt' }));

    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0417 nie abgeholt' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Nicht abgeholt' }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Als nie abgeholt beenden' }));

    await waitFor(() =>
      expect(orders.advanceOrder).toHaveBeenCalledWith(ID_0417, {
        to: 'ended_unpaid',
        reason: 'nicht_abgeholt',
        idempotency_key: expect.any(String),
      }),
    );
  });

  it('meldet einen veralteten Stand und lädt neu, statt still zu scheitern', async () => {
    const { api, requests } = closingApi([{ status: 'ok', closing: OPEN_DAY }]);
    renderClosing(api, { orders: ordersApi({ status: 'conflict' }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Geliefert' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ja, geliefert' }));

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Bestellung 0418 ließ sich nicht beenden.');
    expect(requests).toHaveLength(2);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('lässt die Rückfrage bei fehlender Antwort offen und sagt, was zu tun ist', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, {
      orders: ordersApi({ status: 'network' }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Geliefert' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ja, geliefert' }));

    const confirm = screen.getByRole('alertdialog');
    expect((await within(confirm).findByRole('alert')).textContent).toContain('Keine Verbindung.');
  });

  it('sagt, wenn die Liste gekürzt ist', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...OPEN_DAY, open_orders_truncated: true } }]).api,
    );
    expect(
      await screen.findByText('Es sind mehr offen, als hier stehen. Erst diese beenden.'),
    ).toBeDefined();
  });
});

describe('OwnerClosing: unvollständig gespeicherte Bestellungen', () => {
  const BROKEN_0418 = {
    id: ID_0418,
    order_number: '0418',
    business_date: '2026-10-06',
    problem: 'delivery_without_address',
    open: true,
  } as const;
  const ENDED_0399 = {
    id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000399',
    order_number: '0399',
    business_date: '2026-10-06',
    problem: 'delivery_without_address',
    open: false,
  } as const;
  type Orders = BusinessDayClosingResponse['incomplete']['orders'];

  function checked(orders: Orders, truncated = false): BusinessDayClosingResponse['incomplete'] {
    return { orders, truncated, unchecked: [] };
  }

  async function noteWith(title: string): Promise<HTMLElement> {
    const note = (await screen.findByText(title)).closest<HTMLElement>('.note');
    if (note === null) throw new Error(`kein Hinweis zu „${title}“`);
    return note;
  }

  it('kennzeichnet die offene Bestellung in der Liste als unvollständig gespeichert', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...OPEN_DAY, incomplete: checked([BROKEN_0418]) } }])
        .api,
    );
    const list = await screen.findByRole('region', { name: 'Noch offen' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows.map((row) => row.textContent)).toEqual([
      expect.not.stringContaining('unvollständig'),
      expect.stringContaining('Lieferung · 21:12 · unvollständig gespeichert'),
    ]);
  });

  it('beendet sie über denselben Weg wie jede offene Bestellung', async () => {
    const { api, requests } = closingApi([
      { status: 'ok', closing: { ...OPEN_DAY, incomplete: checked([BROKEN_0418]) } },
      {
        status: 'ok',
        closing: {
          ...OPEN_DAY,
          open_orders: OPEN_DAY.open_orders.slice(0, 1),
          incomplete: checked([{ ...BROKEN_0418, open: false }]),
        },
      },
    ]);
    const { orders } = renderClosing(api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Storniert' }));
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0418 stornieren' });
    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));

    await waitFor(() => expect(requests).toHaveLength(2));
    expect(orders.cancelOrder).toHaveBeenCalledWith(ID_0418, {
      reason: 'fehleingabe',
      idempotency_key: expect.any(String),
    });
    const note = await noteWith('Bestellung 0418 ist unvollständig gespeichert');
    expect(note.textContent).toContain('Sie ist schon beendet');
    expect(screen.queryByRole('button', { name: 'Beenden: Bestellung 0418' })).toBeNull();
  });

  it('nennt eine schon beendete mit Nummer und ohne Personendaten', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...READY_DAY, incomplete: checked([ENDED_0399]) } }])
        .api,
    );
    const note = await noteWith('Bestellung 0399 ist unvollständig gespeichert');
    expect(note.textContent).toContain(
      'Sie ist schon beendet und zählt in den Zahlen des Tages mit.',
    );
  });

  it('nennt eine offene, die nicht in der gekürzten Liste steht, oben mit dem, was zu tun ist', async () => {
    const missing = {
      ...BROKEN_0418,
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000777',
      order_number: '0777',
    };
    renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: { ...OPEN_DAY, open_orders_truncated: true, incomplete: checked([missing]) },
        },
      ]).api,
    );
    const note = await noteWith('Bestellung 0777 ist unvollständig gespeichert');
    expect(note.textContent).toContain(
      'Sie ist noch offen, steht aber nicht in der gekürzten Liste. Erst die anderen beenden, dann erscheint sie.',
    );
  });

  it('nennt eine offene, die aus anderem Grund nicht in der Liste steht, ohne auf die gekürzte Liste zu verweisen', async () => {
    const missing = {
      ...BROKEN_0418,
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000778',
      order_number: '0778',
    };
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...OPEN_DAY, incomplete: checked([missing]) } }]).api,
    );
    const note = await noteWith('Bestellung 0778 ist unvollständig gespeichert');
    expect(note.textContent).toContain('Sie ist noch offen. Den Tagesabschluss neu öffnen.');
    expect(note.textContent).not.toContain('gekürzt');
  });

  it('stellt mehrere Hinweise in eine gemeinsame Live-Region', async () => {
    const other = {
      ...ENDED_0399,
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000398',
      order_number: '0398',
    };
    renderClosing(
      closingApi([
        { status: 'ok', closing: { ...READY_DAY, incomplete: checked([ENDED_0399, other]) } },
      ]).api,
    );
    const first = await noteWith('Bestellung 0399 ist unvollständig gespeichert');
    const second = await noteWith('Bestellung 0398 ist unvollständig gespeichert');
    const region = first.closest('.notes');
    expect(region?.getAttribute('role')).toBe('status');
    expect(second.closest('.notes')).toBe(region);
  });

  it('nennt eine in der Liste gekennzeichnete Bestellung nicht noch einmal oben', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...OPEN_DAY, incomplete: checked([BROKEN_0418]) } }])
        .api,
    );
    await screen.findByRole('region', { name: 'Noch offen' });
    expect(screen.queryByText(/ist unvollständig gespeichert/)).toBeNull();
  });

  it('sagt bei gekürzter Liste, dass weitere betroffen sein können', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...READY_DAY, incomplete: checked([], true) } }]).api,
    );
    expect(
      await screen.findByText('Liste gekürzt – es können weitere betroffen sein.'),
    ).toBeDefined();
  });

  it('sagt, wenn sich nicht alles prüfen ließ, zeigt das Geprüfte und verweist auf die Liste', async () => {
    renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: {
            ...OPEN_DAY,
            incomplete: { orders: [BROKEN_0418], truncated: false, unchecked: ['outage_stand'] },
          },
        },
      ]).api,
    );
    const note = await noteWith(
      'Unvollständige Bestellungen lassen sich nicht vollständig prüfen.',
    );
    expect(note.textContent).toContain('Offene Bestellungen stehen unten unter „Noch offen“.');
    const list = screen.getByRole('region', { name: 'Noch offen' });
    expect(within(list).getAllByRole('listitem')[1]?.textContent).toContain(
      'unvollständig gespeichert',
    );
  });

  it('zeigt an einem schon abgeschlossenen Tag eine später angelegte offene Bestellung und lässt sie beenden', async () => {
    const { orders } = renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: {
            ...CLOSED_DAY,
            open_orders: OPEN_DAY.open_orders.slice(1),
            counts: { ...CLOSED_DAY.counts, open: 1 },
            incomplete: checked([BROKEN_0418]),
          },
        },
      ]).api,
    );
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Di., 6.10. ist abgeschlossen' }),
    ).toBeDefined();
    const list = screen.getByRole('region', { name: 'Noch offen' });
    expect(within(list).getByRole('listitem').textContent).toContain('unvollständig gespeichert');

    fireEvent.click(within(list).getByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Storniert' }));
    const sheet = screen.getByRole('dialog', { name: 'Bestellung 0418 stornieren' });
    fireEvent.click(
      within(sheet).getByRole('button', { name: 'Fehleingabe oder doppelt angelegt' }),
    );
    fireEvent.click(within(sheet).getByRole('button', { name: 'Stornieren' }));
    await waitFor(() => expect(orders.cancelOrder).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerClosing: Abschließen', () => {
  it('fragt vorher, nennt die Folgen und schließt den Tag des Servers ab', async () => {
    const said = recordLiveTexts();
    const { api, closes } = closingApi([
      { status: 'ok', closing: READY_DAY },
      { status: 'ok', closing: CLOSED_DAY },
    ]);
    const { onSheetChange } = renderClosing(api);
    expect(await screen.findByRole('heading', { level: 2, name: 'Alles beendet' })).toBeDefined();

    fireEvent.click(closeButton());

    const dialog = screen.getByRole('dialog', { name: 'Di., 6.10. abschließen?' });
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(dialog.textContent).toContain(
      'Erledigte Bestellungen lassen sich nicht mehr stornieren.',
    );
    expect(dialog.textContent).toContain(
      'Neue Bestellungen sind für diesen Tag nicht mehr möglich, auch nicht über die KI am Telefon.',
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tag abschließen' }));

    const heading = await screen.findByRole('heading', {
      level: 2,
      name: 'Di., 6.10. ist abgeschlossen',
    });
    expect(closes).toEqual(['2026-10-06']);
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(said()).toContain('Di., 6.10. ist abgeschlossen.');
    expect(onSheetChange).toHaveBeenLastCalledWith(false);
  });

  it('bricht mit „Zurück“ ab, ohne etwas zu senden', async () => {
    const { api, closes } = closingApi([{ status: 'ok', closing: READY_DAY }]);
    renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(closes).toEqual([]);
    expect(document.activeElement).toBe(closeButton());
  });

  it.each<[string, CloseDayResult, string]>([
    [
      'noch offen',
      { status: 'not_closable', openCount: 2 },
      'Noch 2 Bestellungen offen. Erst beenden, dann abschließen.',
    ],
    [
      'schon abgeschlossen',
      { status: 'closed', changed: false },
      'Di., 6.10. war schon abgeschlossen.',
    ],
    ['nicht erlaubt', { status: 'forbidden' }, 'Das darfst du nicht. Nichts wurde geändert.'],
    [
      'sicher abgelehnt',
      { status: 'rejected' },
      'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
    ],
    [
      'unklar',
      { status: 'unclear' },
      'Unklar, ob der Tag abgeschlossen ist. Der Stand wird neu geladen.',
    ],
  ])('meldet „%s“ klar und lädt den Tag neu', async (_case, result, text) => {
    const { api, requests } = closingApi([{ status: 'ok', closing: READY_DAY }], result);
    renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Tag abschließen' }));

    expect(await screen.findByText(text)).toBeDefined();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(requests).toHaveLength(2);
  });

  it('schickt bei doppeltem Tipp nur ein Abschließen ab', async () => {
    let finish: (() => void) | undefined;
    const closes: string[] = [];
    const api: OwnerClosingApi = {
      getClosing: () => Promise.resolve({ status: 'ok', closing: READY_DAY }),
      closeDay: (day) => {
        closes.push(day);
        return new Promise((resolve) => {
          finish = () => resolve({ status: 'closed', changed: true });
        });
      },
      reopenDay: () => Promise.reject(new Error('not used here')),
    };
    renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());
    const confirm = screen.getByRole('button', { name: 'Tag abschließen' });

    fireEvent.click(confirm);
    fireEvent.click(confirm);

    expect(closes).toHaveLength(1);
    expect(confirm.getAttribute('aria-busy')).toBe('true');
    finish?.();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { api } = closingApi([{ status: 'ok', closing: READY_DAY }], {
      status: 'session_expired',
    });
    const { onSessionExpired } = renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());
    fireEvent.click(screen.getByRole('button', { name: 'Tag abschließen' }));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerClosing: Zahlen und Personen', () => {
  it('zeigt die Anzahlen des Tages', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    await screen.findByRole('region', { name: 'Zahlen des Tages' });
    expect(statOf('Bestellungen')).toBe('7');
    expect(statOf('Geliefert oder abgeholt')).toBe('3');
    expect(statOf('Storniert')).toBe('1');
    expect(statOf('Nicht abgeholt oder zugestellt')).toBe('1');
    expect(screen.getByText('Noch offen: 2.')).toBeDefined();
  });

  it('zeigt unter den Anzahlen die Summe laut Bons in Euro und den Hinweis zur Kasse', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    const figures = await screen.findByRole('region', { name: 'Zahlen des Tages' });
    expect(within(figures).getByText('Summe laut Bons, geliefert oder abgeholt')).toBeDefined();
    expect(within(figures).getByText('Summe der Bons, nicht das Geld in der Kasse.')).toBeDefined();
    // Reihenfolge wie im Prototyp: Anzahlen, „Noch offen“, Summe, Hinweis; Bezeichnung und Betrag getrennt vorgelesen.
    expect(figures.textContent).toMatch(
      /Noch offen: 2\.Summe laut Bons, geliefert oder abgeholt: 68,90\s€Summe der Bons, nicht das Geld in der Kasse\.$/,
    );
  });

  it('zeigt auch an einem Tag ohne Übergabe die Summe, dann 0 €', async () => {
    renderClosing(
      closingApi([{ status: 'ok', closing: { ...OPEN_DAY, completed_total_cents: 0 } }]).api,
    );
    const figures = await screen.findByRole('region', { name: 'Zahlen des Tages' });
    expect(figures.textContent).toMatch(/Summe laut Bons, geliefert oder abgeholt: 0,00\s€/);
  });

  it('zeigt Storno und Nicht abgeholt je Person als Tabelle', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    const table = await screen.findByRole('table');
    const rows = within(table).getAllByRole('row');
    expect(rows.map((row) => row.textContent)).toEqual([
      'PersonStorniertNicht abgeholt oder zugestellt',
      'Jana Test (erfunden)10',
      'Mehmet Test (erfunden)01',
    ]);
  });

  it('nennt Akteure ohne Namen nach ihrer Art', async () => {
    renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: {
            ...OPEN_DAY,
            by_person: [
              { who: { kind: 'staff', name: null }, cancelled: 1, ended_unpaid: 0 },
              { who: { kind: 'system' }, cancelled: 0, ended_unpaid: 1 },
            ],
          },
        },
      ]).api,
    );
    const table = await screen.findByRole('table');
    expect(
      within(table)
        .getAllByRole('rowheader')
        .map((cell) => cell.textContent),
    ).toEqual(['Unbekannte Person', 'System']);
  });

  it('sagt, wenn niemand storniert oder ohne Übergabe beendet hat', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: { ...OPEN_DAY, by_person: [] } }]).api);
    const section = await screen.findByRole('region', {
      name: 'Storno und Nicht abgeholt je Person',
    });
    expect(section.textContent).toContain('Heute nichts.');
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('OwnerClosing: Vortage (FA-16-T33)', () => {
  it('weist auf einen nicht abgeschlossenen Vortag hin und führt dorthin', async () => {
    const { onShowDay } = renderClosing(
      closingApi([
        {
          status: 'ok',
          closing: { ...OPEN_DAY, unclosed_earlier: { count: 1, oldest: '2026-10-05' } },
        },
      ]).api,
    );
    const title = await screen.findByText('Mo., 5.10. ist noch nicht abgeschlossen');
    const note = title.closest('.note') as HTMLElement;
    expect(note.textContent).toContain('Der Betrieb läuft normal weiter.');
    const link = within(note).getByRole('link', { name: 'Mo., 5.10. ansehen' });
    expect(link.getAttribute('href')).toBe('/inhaber/tagesabschluss/2026-10-05');

    fireEvent.click(link, { button: 0 });
    expect(onShowDay).toHaveBeenCalledWith('2026-10-05');
  });

  it('liest einen Vortag, nennt ihn so und führt zurück zu heute', async () => {
    const { api, requests } = closingApi([
      {
        status: 'ok',
        closing: {
          ...READY_DAY,
          business_date: '2026-10-05',
          is_today: false,
          unclosed_earlier: { count: 1, oldest: '2026-10-05' },
        },
      },
    ]);
    const { onShowDay } = renderClosing(api, { day: '2026-10-05' });

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Tagesabschluss Mo., 5.10.' }),
    ).toBeDefined();
    expect(requests).toEqual(['2026-10-05']);
    expect(screen.getByText('Vortag')).toBeDefined();
    expect(screen.queryByText(/noch nicht abgeschlossen/)).toBeNull();
    expect(closeButton().textContent).toBe('Mo., 5.10. abschließen');

    const back = screen.getByRole('link', { name: 'Zurück zu heute' });
    expect(back.getAttribute('href')).toBe('/inhaber/tagesabschluss');
    fireEvent.click(back, { button: 0 });
    expect(onShowDay).toHaveBeenCalledWith(null);
  });

  it('sagt bei einem Tag, den es nicht gibt, wohin es weitergeht', async () => {
    renderClosing(closingApi([{ status: 'not_found' }]).api, { day: '2026-10-09' });
    expect(await screen.findByText('Diesen Geschäftstag gibt es noch nicht.')).toBeDefined();
    expect(screen.getByRole('link', { name: 'Zurück zu heute' })).toBeDefined();
  });
});

describe('OwnerClosing: Laden und Verbindung', () => {
  it('zeigt einen Fehler mit „Erneut versuchen“ statt einer leeren Fläche', async () => {
    const { api, requests } = closingApi([
      { status: 'failed' },
      { status: 'ok', closing: OPEN_DAY },
    ]);
    renderClosing(api);
    expect(await screen.findByText('Der Tagesabschluss lädt gerade nicht.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(
      await screen.findByRole('heading', { level: 2, name: 'Noch 2 Bestellungen offen' }),
    ).toBeDefined();
    expect(requests).toHaveLength(2);
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderClosing(closingApi([{ status: 'session_expired' }]).api);
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('sperrt ohne Verbindung Abschließen und Beenden mit Grund und behält den Stand', async () => {
    const said = recordLiveTexts();
    const { api, closes } = closingApi([{ status: 'ok', closing: READY_DAY }]);
    const { rerender } = renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });

    rerender('offline');

    const note = await screen.findByText('Keine Verbindung');
    expect(note.parentElement?.textContent).toContain('Angezeigt ist der Stand von 23:40.');
    const button = closeButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(
      document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Abschließen geht erst wieder mit Verbindung.');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(said()).toContain('Abschließen geht erst wieder mit Verbindung.'));
    expect(closes).toEqual([]);
  });

  it('nennt bei gestörtem Server den Server als Grund, nicht die Verbindung', async () => {
    const { api } = closingApi([{ status: 'ok', closing: READY_DAY }]);
    const { rerender } = renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });

    rerender('degraded');

    const note = await screen.findByText('Server gestört');
    expect(note.parentElement?.textContent).toContain(
      'Abschließen geht erst wieder, wenn der Server antwortet.',
    );
    const button = closeButton();
    expect(
      document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Abschließen geht erst wieder, wenn der Server antwortet.');
    expect(screen.queryByText(/erst wieder mit Verbindung/)).toBeNull();
  });

  it('öffnet ohne Verbindung kein Beenden, sondern sagt den Grund', async () => {
    const said = recordLiveTexts();
    const { orders } = renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, {
      connection: 'offline',
    });
    const end = await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' });
    expect(end.getAttribute('aria-disabled')).toBe('true');

    fireEvent.click(end);

    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(said().some((text) => text.startsWith('Offline:'))).toBe(true));
    expect(orders.advanceOrder).not.toHaveBeenCalled();
  });
});

// Ein Blatt geht auf, während der Finger noch liegt: der zweite Tipp eines Doppeltipps darf darin nichts auslösen.
describe('OwnerClosing: Tipp-Schutz der Blätter', () => {
  function sheetOf(name: string | RegExp): HTMLElement {
    return screen.getByRole('dialog', { name });
  }

  it('verwirft im Blatt „beenden“ einen Klick ohne Berührung und den zweiten Klick eines Doppeltipps', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    const sheet = sheetOf('Bestellung 0418 beenden');
    const delivered = within(sheet).getByRole('button', { name: 'Geliefert' });

    fireEvent.click(delivered, { detail: 1 });
    fireEvent.pointerDown(sheet, { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(delivered, { detail: 2 });
    fireEvent.click(document.querySelector('.scrim') as HTMLElement, { detail: 2 });

    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sheetOf('Bestellung 0418 beenden')).toBeDefined();

    fireEvent.click(delivered, { detail: 1 });
    expect(
      screen.getByRole('alertdialog', { name: 'Bestellung 0418 als geliefert beenden?' }),
    ).toBeDefined();
  });

  it('verwirft in der Rückfrage zum Abschließen einen Doppeltipp und fokussiert zuerst „Zurück“', async () => {
    const { api, closes } = closingApi([{ status: 'ok', closing: READY_DAY }]);
    renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());
    const sheet = sheetOf('Di., 6.10. abschließen?');
    expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' }));
    const confirm = within(sheet).getByRole('button', { name: 'Tag abschließen' });

    fireEvent.click(confirm, { detail: 1 });
    fireEvent.pointerDown(sheet, { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(confirm, { detail: 2 });
    expect(closes).toEqual([]);

    fireEvent.click(confirm, { detail: 1 });
    await waitFor(() => expect(closes).toEqual(['2026-10-06']));
  });
});

describe('OwnerClosing: Sperre ohne Verbindung', () => {
  it('schickt aus einer offenen Rückfrage nichts, sobald die Verbindung weg ist, und nennt den Grund', async () => {
    const { api, closes } = closingApi([{ status: 'ok', closing: READY_DAY }]);
    const { rerender } = renderClosing(api);
    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    fireEvent.click(closeButton());

    rerender('offline');

    const sheet = screen.getByRole('dialog', { name: 'Di., 6.10. abschließen?' });
    const confirm = within(sheet).getByRole('button', { name: 'Tag abschließen' });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    expect(
      document.getElementById(confirm.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe('Abschließen geht erst wieder mit Verbindung.');
    fireEvent.click(confirm);
    expect(closes).toEqual([]);
  });

  it('verbindet den gesperrten Beenden-Knopf mit einem sichtbaren Grund', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, {
      connection: 'offline',
    });
    const end = await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' });
    const why = document.getElementById(end.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent?.startsWith('Offline:')).toBe(true);
    expect(
      within(screen.getByRole('region', { name: 'Noch offen' })).getByText(why?.textContent ?? ''),
    ).toBe(why);
  });
});

// Ein Tipp auf einen gesperrten Knopf nennt den Grund auch sichtbar als kurze Meldung, für Vorleser ausgeblendet.
describe('OwnerClosing: Grund eines gesperrten Knopfs als Meldung', () => {
  it('zeigt den Grund beim Tipp auf „abschließen“ ohne Verbindung', async () => {
    renderClosing(closingApi([{ status: 'ok', closing: READY_DAY }]).api, {
      connection: 'offline',
    });
    fireEvent.click(await screen.findByRole('button', { name: /abschließen/ }));
    const toast = document.querySelector('.toast');
    expect(toast?.textContent).toBe('Abschließen geht erst wieder mit Verbindung.');
    expect(toast?.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('OwnerClosing: Sperrgrund genau einmal angesagt', () => {
  it('sagt den Grund beim Abschließen ohne Verbindung einmal an', async () => {
    const said = recordLiveTexts();
    renderClosing(closingApi([{ status: 'ok', closing: READY_DAY }]).api, {
      connection: 'offline',
    });
    fireEvent.click(await screen.findByRole('button', { name: /abschließen/ }));
    const why = 'Abschließen geht erst wieder mit Verbindung.';
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(1));
  });

  it('sagt den Grund bei „Beenden“ ohne Verbindung einmal an und zeigt ihn', async () => {
    const said = recordLiveTexts();
    renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api, {
      connection: 'offline',
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    const shown = document.querySelector('.toast')?.textContent ?? '';
    expect(shown).toMatch(/^Offline:/);
    await waitFor(() => expect(said().filter((text) => text === shown)).toHaveLength(1));
  });

  it('sagt den Grund in der Rückfrage zum Beenden einmal an und zeigt ihn', async () => {
    const said = recordLiveTexts();
    const { rerender } = renderClosing(closingApi([{ status: 'ok', closing: OPEN_DAY }]).api);
    fireEvent.click(await screen.findByRole('button', { name: 'Beenden: Bestellung 0418' }));
    fireEvent.click(screen.getByRole('button', { name: 'Geliefert' }));
    rerender('offline');
    const confirm = screen.getByRole('alertdialog', {
      name: 'Bestellung 0418 als geliefert beenden?',
    });
    fireEvent.click(within(confirm).getByRole('button', { name: /^Ja, geliefert/ }));
    const shown = document.querySelector('.toast')?.textContent ?? '';
    expect(shown).not.toBe('');
    await waitFor(() => expect(said().filter((text) => text.includes(shown))).toHaveLength(1));
  });
});

describe('OwnerClosing: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderClosing(closingApi([{ status: 'failed' }]).api, { connection: 'offline' });
    expect(
      await screen.findByText(
        'Der Tagesabschluss lädt ohne Verbindung nicht. Er kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeDefined();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderClosing(closingApi([{ status: 'failed' }]).api, { connection: 'degraded' });
    expect(
      await screen.findByText(
        'Der Tagesabschluss lädt gerade nicht: Der Server ist gestört. Er kommt, sobald er wieder antwortet.',
      ),
    ).toBeDefined();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
