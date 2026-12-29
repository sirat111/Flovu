import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { BusinessDayClosingResponse } from '@fluvo/schemas';
import type { OwnerClosingApi } from '../api/owner-closing';
import type { OrdersApi } from '../api/orders';
import { OwnerClosing } from './OwnerClosing';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  pageReasonDetail,
  renderLocked,
} from './operator-access.test-support';

// Tagesabschluss im Betreiber-Zugriff (ADR 0075): Zahlen, Stand und offene Bestellungen stehen da; Abschließen und
// Beenden ändern etwas und sind gesperrt, auch wenn der Tag sonst abgeschlossen werden könnte. APIs hereingereicht,
// erfundene Testdaten.

const TZ = 'Europe/Berlin';

const OPEN_DAY: BusinessDayClosingResponse = {
  business_date: '2026-10-06',
  is_today: true,
  closed: null,
  open_until: null,
  open_orders: [
    {
      id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000418',
      order_number: '0418',
      order_type: 'delivery',
      received_at: '2026-10-06T19:12:00.000Z',
      contact_name: 'Gast Test (erfunden)',
    },
  ],
  open_orders_truncated: false,
  counts: { orders: 7, open: 1, cancelled: 1, ended_unpaid: 1 },
  completed_total_cents: 6890,
  by_person: [
    { who: { kind: 'staff', name: 'Jana Test (erfunden)' }, cancelled: 1, ended_unpaid: 0 },
  ],
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const READY_DAY: BusinessDayClosingResponse = {
  ...OPEN_DAY,
  open_orders: [],
  counts: { orders: 7, open: 0, cancelled: 1, ended_unpaid: 1 },
};

function apis(closing: BusinessDayClosingResponse) {
  const closeDay = vi.fn<OwnerClosingApi['closeDay']>(() =>
    Promise.resolve({ status: 'closed', changed: true }),
  );
  const reopenDay = vi.fn<OwnerClosingApi['reopenDay']>(() =>
    Promise.resolve({ status: 'reopened', dayOpen: true }),
  );
  const closingApi: OwnerClosingApi = {
    getClosing: () => Promise.resolve({ status: 'ok', closing }),
    closeDay,
    reopenDay,
  };
  const unused = () => Promise.reject(new Error('not used on the closing page'));
  const ordersApi = {
    listOrders: unused,
    getOrderDetail: unused,
    acknowledgeOrder: unused,
    completeDeliveryAddress: unused,
    advanceOrder: vi.fn<OrdersApi['advanceOrder']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    cancelOrder: vi.fn<OrdersApi['cancelOrder']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  } satisfies OrdersApi;
  return { closingApi, ordersApi, closeDay, reopenDay };
}

function renderClosing(closing: BusinessDayClosingResponse) {
  const all = apis(closing);
  renderLocked(
    <OwnerClosing
      closingApi={all.closingApi}
      ordersApi={all.ordersApi}
      day={null}
      connection="online"
      timezone={TZ}
      now={() => new Date('2026-10-06T21:40:00.000Z')}
      onShowDay={vi.fn()}
      onShowOverview={vi.fn()}
      onSessionExpired={vi.fn()}
      onSheetChange={vi.fn()}
    />,
    allPermissionsBut(),
  );
  return all;
}

describe('Tagesabschluss im Betreiber-Zugriff', () => {
  it('zeigt die Zahlen und sperrt das Abschließen eines fertigen Tags mit Grund', async () => {
    const { closeDay } = renderClosing(READY_DAY);

    await screen.findByRole('heading', { level: 2, name: 'Alles beendet' });
    expect(screen.getByText('Jana Test (erfunden)')).toBeDefined();
    const close = screen.getByRole('button', { name: /abschließen$/ });
    expectReasonOnlyUnderTitle();
    expect(pageReasonDetail()).toBe('Den Tagesabschluss kannst du ansehen, aber nicht ändern.');

    expectLockedWithReason(close);
    fireEvent.click(close);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);
    expect(closeDay).not.toHaveBeenCalled();
  });

  it('zeigt einen abgeschlossenen Tag und sperrt das Wieder-Öffnen mit Grund', async () => {
    const { reopenDay } = renderClosing({
      ...READY_DAY,
      closed: {
        closing_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc061',
        closed_at: '2026-10-06T21:41:00.000Z',
        closed_by_name: 'Inhaber Test (erfunden)',
      },
    });

    const reopen = await screen.findByRole('button', { name: 'Tag wieder öffnen' });
    expectReasonOnlyUnderTitle();
    expectLockedWithReason(reopen);
    fireEvent.click(reopen);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reopenDay).not.toHaveBeenCalled();
  });

  it('sperrt „Beenden“ an einer offenen Bestellung mit Grund, ein Tipp öffnet nichts', async () => {
    const { ordersApi } = renderClosing(OPEN_DAY);

    const open = await screen.findByRole('region', { name: 'Noch offen' });
    expect(within(open).getByText('Gast Test (erfunden)')).toBeDefined();
    const end = within(open).getByRole('button', { name: /Beenden/ });

    expectLockedWithReason(end);
    fireEvent.click(end);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(ordersApi.advanceOrder).not.toHaveBeenCalled();
    expect(ordersApi.cancelOrder).not.toHaveBeenCalled();
  });
});
