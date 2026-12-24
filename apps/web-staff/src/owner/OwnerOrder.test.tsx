import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOrderView } from '@fluvo/schemas';
import type { OwnerOrderApi, ReadOwnerOrderResult } from '../api/owner-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { formatBusinessDay, formatCents } from '../orders/format';
import { OwnerOrder } from './OwnerOrder';

// Lese-Ansicht einer Bestellung im Protokoll (Prototyp inhaber-protokoll): Nummer, Stand, Positionen, Summe vom
// Server, Kunde wie im Detail der Annahme und der Verlauf mit Grund und Person. Nur lesen: kein Knopf zum Ändern.
// API hereingereicht, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const ORDER_ID = 'bbbbbbbb-0000-4000-8000-000000000002';
const NOW = new Date('2026-10-16T17:42:00.000Z');

const VIEW: OwnerOrderView = {
  order: {
    id: ORDER_ID,
    order_number: '0412',
    order_type: 'pickup',
    status: 'cancelled',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    current_revision: 1,
    business_date: '2026-10-16',
    received_at: '2026-10-16T17:02:00.000Z',
    due_at: null,
    confirmed_minutes: null,
    quoted_minutes: null,
    subtotal_cents: 2300,
    total_cents: 2300,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 2,
        item_number: null,
        item_name: 'Pizza Salami',
        variant_name: 'groß',
        unit_price_cents: 1150,
        line_total_cents: 2300,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
    customer: {
      contact_name: 'Erika Beispiel (erfunden)',
      contact_phone: '+49 30 23125 001',
      note: null,
      address: null,
    },
    delivery: null,
    delivery_address_pending: false,
    ended_at: '2026-10-16T17:34:00.000Z',
    reason_code: 'kunde_abgesagt',
  },
  history: {
    entries: [
      {
        step: {
          type: 'order.created',
          occurred_at: '2026-10-16T17:02:00.000Z',
          actor_kind: 'staff',
          reason_code: null,
          channel: 'manual',
          manual_total: false,
        },
        actor: { kind: 'staff', name: null, role: 'annahme' },
      },
      {
        step: {
          type: 'order.acknowledged',
          occurred_at: '2026-10-16T17:03:00.000Z',
          actor_kind: 'voice',
          reason_code: null,
        },
        actor: { kind: 'voice', name: null, role: null },
      },
      {
        step: {
          type: 'order.cancelled',
          occurred_at: '2026-10-16T17:34:00.000Z',
          actor_kind: 'staff',
          reason_code: 'kunde_abgesagt',
        },
        actor: { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
      },
    ],
    omitted: 0,
  },
};

function api(...answers: ReadOwnerOrderResult[]): OwnerOrderApi & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    readOrder(id) {
      const answer = answers[Math.min(calls.length, answers.length - 1)];
      calls.push(id);
      return Promise.resolve(answer ?? { status: 'failed' });
    },
  };
}

function renderOrder(
  orderApi: OwnerOrderApi,
  connection: ConnectionStatus = 'online',
  backTo: 'log' | 'overview' = 'log',
) {
  const onSessionExpired = vi.fn();
  const onBack = vi.fn();
  const props = {
    api: orderApi,
    orderId: ORDER_ID,
    timezone: TZ,
    now: () => NOW,
    backTo,
    onSessionExpired,
    onBack,
  };
  const view = render(<OwnerOrder {...props} connection={connection} />);
  const rerenderWith = (next: ConnectionStatus) =>
    view.rerender(<OwnerOrder {...props} connection={next} />);
  return { onSessionExpired, onBack, view, rerenderWith };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerOrder', () => {
  it('says on the receipt that the customer data were erased', async () => {
    const order = { ...VIEW.order, customer: null, customer_data_erased: true as const };
    renderOrder(api({ status: 'ok', view: { ...VIEW, order } }));
    expect(await screen.findByText('Kundendaten gelöscht')).toBeDefined();
    expect(screen.getByText('Pizza Salami, groß')).toBeDefined();
  });

  it('sets the focus on the heading and leads back to the log', async () => {
    const orderApi = api({ status: 'ok', view: VIEW });
    const { onBack } = renderOrder(orderApi);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' })).toBeTruthy();
    expect(orderApi.calls).toEqual([ORDER_ID]);
    const back = screen.getByRole('link', { name: 'Protokoll' });
    expect(back.getAttribute('href')).toBe('/inhaber/protokoll');
    fireEvent.click(back, { button: 0 });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('leads back to the overview when it was opened there', async () => {
    const { onBack } = renderOrder(api({ status: 'ok', view: VIEW }), 'online', 'overview');
    await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' });
    const back = screen.getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe('/inhaber');
    fireEvent.click(back, { button: 0 });
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('shows state, positions, the sum from the server and the customer, only to read', async () => {
    renderOrder(api({ status: 'ok', view: VIEW }));
    await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' });
    expect(screen.getByText(formatBusinessDay('2026-10-16'), { exact: false })).toBeTruthy();
    expect(screen.getByText('Storniert', { selector: '.st' })).toBeTruthy();
    const lines = screen.getByRole('list', { name: 'Positionen' });
    expect(within(lines).getByRole('listitem').textContent).toBe(
      `2×Pizza Salami, groß${formatCents(2300)}`,
    );
    expect(screen.getByText('Summe').nextElementSibling?.textContent).toBe(formatCents(2300));
    expect(screen.getByText('Erika Beispiel (erfunden)')).toBeTruthy();
    // Nur lesen: kein Knopf, nur der Weg zurück.
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.getAllByRole('link').map((a) => a.textContent)).toEqual(['Protokoll']);
  });

  it('shows the history with reason; a name only at the log event, otherwise what acted', async () => {
    renderOrder(api({ status: 'ok', view: VIEW }));
    const history = await screen.findByRole('region', { name: 'Verlauf' });
    expect(
      within(history)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      '19:02Angelegt von Hand, durch Annahme',
      '19:03Quittiert, durch KI',
      '19:34Storniert · Kunde hat abgesagt, durch Sven (erfunden)',
    ]);
  });

  it('says when steps of the history are missing', async () => {
    renderOrder(api({ status: 'ok', view: { ...VIEW, history: { ...VIEW.history, omitted: 1 } } }));
    expect(
      await screen.findByText('Verlauf unvollständig: 1 Eintrag kann nicht angezeigt werden.'),
    ).toBeTruthy();
  });

  it('says plainly when the order is not there', async () => {
    renderOrder(api({ status: 'not_found' }));
    expect(await screen.findByText('Diese Bestellung gibt es hier nicht.')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('offers to try again when loading fails and says it is busy meanwhile', async () => {
    let finish: (result: ReadOwnerOrderResult) => void = () => undefined;
    const calls: string[] = [];
    const orderApi: OwnerOrderApi = {
      readOrder(id) {
        calls.push(id);
        if (calls.length === 1) return Promise.resolve({ status: 'failed' });
        return new Promise((resolve) => {
          finish = resolve;
        });
      },
    };
    renderOrder(orderApi);
    const retry = await screen.findByRole('button', { name: 'Erneut versuchen' });
    expect(screen.getByText('Die Bestellung lädt gerade nicht.')).toBeTruthy();
    fireEvent.click(retry);
    const busy = await screen.findByRole('button', { name: /Lädt/ });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(calls).toHaveLength(2);
    finish({ status: 'ok', view: VIEW });
    expect(await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' })).toBeTruthy();
  });

  it('keeps the order without connection and says from when it is', async () => {
    const { rerenderWith } = renderOrder(api({ status: 'ok', view: VIEW }));
    await screen.findByRole('heading', { level: 1, name: 'Bestellung 0412' });
    expect(screen.queryByText('Keine Verbindung')).toBeNull();
    rerenderWith('offline');
    const note = await screen.findByText('Keine Verbindung');
    expect(note.parentElement?.textContent).toContain('Angezeigt ist der Stand von 19:42.');
    expect(screen.getByRole('heading', { level: 1, name: 'Bestellung 0412' })).toBeTruthy();
  });

  it('waits for the connection instead of offering a retry while offline', async () => {
    renderOrder(api({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Die Bestellung lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('hands an expired session back', async () => {
    const { onSessionExpired } = renderOrder(api({ status: 'session_expired' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerOrder: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderOrder(api({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Die Bestellung lädt ohne Verbindung nicht. Sie kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderOrder(api({ status: 'failed' }), 'degraded');
    expect(
      await screen.findByText(
        'Die Bestellung lädt gerade nicht: Der Server ist gestört. Sie kommt, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
