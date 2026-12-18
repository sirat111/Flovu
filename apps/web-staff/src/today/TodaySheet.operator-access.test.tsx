import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  type OrderDetail,
  type ReprintDecisionBody,
  type ReprintNotice,
} from '@fluvo/schemas';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import type { ReprintOutcome } from '../api/order-reprint';
import type { GetOrderDetailResult, TodaySheetApi } from '../api/orders';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import {
  LOCK_REASON,
  expectLockedWithReason,
  renderLocked,
  sheetReasons,
} from '../owner/operator-access.test-support';
import { TOAST_MS } from '../orders/Toast';
import { historySettled } from '../../test/history-settle';
import { TodaySheet } from './TodaySheet';

// Pflicht-Hinweis „Bon geändert“ (ADR 0022 Punkt 9) auf „Heute“ im Betreiber-Zugriff (ADR 0075): Jede Wahl ändert
// etwas, deshalb geht kein Dialog auf. Das Blatt sagt still, dass der Bon nicht stimmt, mit dem Grund der Sperre, und
// schickt nichts. Erfundene Testdaten.

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  await historySettled();
});

const ID = '0a0a0a0a-0a0a-4a0a-8a0a-0000000000e1';
const NOTICE: ReprintNotice = {
  reason: 'amount',
  copies: 'both',
  from_total_cents: 1600,
  to_total_cents: 1850,
  notice_seq: 2,
};

function order(): OrderDetail {
  return OrderDetailSchema.parse({
    id: ID,
    order_number: '3202',
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 2,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z',
    due_at: null,
    subtotal_cents: 1500,
    total_cents: 1850,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1500,
        line_total_cents: 1500,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: 'Probe Heute (erfunden)',
      contact_phone: '+49 30 23125 322',
      note: null,
      address: {
        street: 'Heuteweg (erfunden)',
        house_number: '5',
        postal_code: '99901',
        city_district: null,
        floor: null,
      },
    },
    delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
    ended_at: null,
    reason_code: null,
    reprint_notice: NOTICE,
  });
}

describe('TodaySheet im Betreiber-Zugriff mit offenem Pflicht-Hinweis', () => {
  it('öffnet keinen Dialog; das Blatt nennt still den Grund und schickt nichts', async () => {
    const api: TodaySheetApi = {
      getOrderDetail: async (): Promise<GetOrderDetailResult> => ({
        status: 'ok',
        order: order(),
      }),
      getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
    };
    const recordReprintDecision = vi.fn(
      async (_id: string, _body: ReprintDecisionBody): Promise<ReprintDecisionOutcome> => ({
        status: 'recorded',
      }),
    );
    const changedBonApi: OrderChangedBonApi = {
      requestChangedBon: async () => ({ status: 'requested' }),
      recordReprintDecision,
    };
    renderLocked(
      <TodaySheet
        api={api}
        orderId={ID}
        orderNumber="3202"
        timezone="Europe/Berlin"
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        changedBonApi={changedBonApi}
      />,
    );

    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 3202' });
    await within(sheet).findByRole('list', { name: 'Positionen' });

    const line = within(sheet).getByText(/Bon stimmt nicht mehr/, { selector: '.warn-note' });
    expect(line.textContent).toContain(LOCK_REASON);
    expect(line.textContent).not.toMatch(/Fahrer bitte selbst informieren/);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(sheet.hasAttribute('inert')).toBe(false);
    expect(recordReprintDecision).not.toHaveBeenCalled();
  });
});

// Ausdrucken auf „Heute“ im Zugriff: Die Knöpfe stehen gesperrt da und verweisen auf den Grund im Kopf des Blatts; ein
// Tipp schickt nichts, sagt den Grund im Blatt an und zeigt ihn kurz als Meldung.
describe('TodaySheet im Betreiber-Zugriff: Ausdrucken', () => {
  function sheetUi() {
    const api: TodaySheetApi = {
      getOrderDetail: async (): Promise<GetOrderDetailResult> => ({
        status: 'ok',
        // Ohne Pflicht-Hinweis: nur der Abschnitt „Ausdrucken“ zählt.
        order: OrderDetailSchema.parse({ ...order(), reprint_notice: undefined }),
      }),
      getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
    };
    const requestReprint = vi.fn(async (): Promise<ReprintOutcome> => ({ status: 'requested' }));
    const ui = (
      <TodaySheet
        api={api}
        orderId={ID}
        orderNumber="3202"
        timezone="Europe/Berlin"
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
        reprintApi={{ requestReprint }}
      />
    );
    return { ui, requestReprint };
  }

  async function printButtons(): Promise<{ sheet: HTMLElement; buttons: HTMLElement[] }> {
    const sheet = await screen.findByRole('dialog', { name: 'Bestellung 3202' });
    await within(sheet).findByRole('list', { name: 'Positionen' });
    const section = within(sheet).getByRole('region', { name: 'Ausdrucken' });
    return { sheet, buttons: within(section).getAllByRole('button') };
  }

  it('sperrt die Knöpfe mit dem Grund im Kopf des Blatts', async () => {
    const { ui } = sheetUi();
    renderLocked(ui);
    const { sheet, buttons } = await printButtons();

    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expectLockedWithReason(button);
    expect(sheetReasons(sheet)).toHaveLength(1);
  });

  it('zeigt beim Tipp den Grund kurz als Meldung, sagt ihn im Blatt an und schickt nichts', async () => {
    const { ui, requestReprint } = sheetUi();
    renderLocked(ui);
    const { sheet, buttons } = await printButtons();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

    const [first] = buttons;
    if (first === undefined) throw new Error('Knopf fehlt');
    fireEvent.click(first);

    const toast = document.querySelector('.toast');
    expect(toast?.textContent).toBe(LOCK_REASON);
    expect(toast?.closest('[aria-hidden="true"]')).not.toBeNull();
    const said = within(sheet)
      .getAllByRole('status')
      .filter((region) => region.textContent.includes(LOCK_REASON));
    expect(said).toHaveLength(1);
    expect(requestReprint).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(document.querySelector('.toast')).toBeNull();
  });

  it('nennt ohne Betreiber-Zugriff keinen Grund einer Sperre', async () => {
    const { ui } = sheetUi();
    render(ui);
    const { sheet } = await printButtons();

    expect(sheetReasons(sheet)).toEqual([]);
    expect(document.body.textContent).not.toContain(LOCK_REASON);
  });
});
