import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  type OrderDetail,
  type ReprintDecisionBody,
  type ReprintNotice,
} from '@fluvo/schemas';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import type { GetOrderDetailResult, TodaySheetApi } from '../api/orders';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { isNewOrderSheetEntry } from '../new-order/use-sheet-history';
import { fingerTap } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';
import { TodaySheet } from './TodaySheet';

// Auch das Detailblatt der Seite „Heute“ zeigt einen offenen Pflicht-Hinweis (ADR 0022 Punkt 9) mit demselben Dialog
// wie die Übersicht: nicht wegklickbar, das Blatt darunter ist so lange unerreichbar. Nach einer protokollierten Wahl
// lädt das Blatt neu; ist sie sicher nicht protokolliert, bleibt die Aufforderung im Blatt stehen. Ohne Zugang für die
// Wahl bleibt es bei der Aufforderung. Erfundene Testdaten.

afterEach(async () => {
  cleanup();
  await historySettled();
});

const ID = '0a0a0a0a-0a0a-4a0a-8a0a-0000000000d1';
const STREET = 'Heuteweg (erfunden)';
const NOTICE: ReprintNotice = {
  reason: 'address',
  copies: 'driver_only',
  from_total_cents: 1600,
  to_total_cents: 1600,
  notice_seq: 3,
};
const MOVED = 'Neuweg (erfunden)';
const UNRECORDED =
  'Die Wahl konnte nicht protokolliert werden. Den Fahrer bitte selbst informieren.';

function order(notice: ReprintNotice | undefined, street = STREET): OrderDetail {
  return OrderDetailSchema.parse({
    id: ID,
    order_number: '3201',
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
    subtotal_cents: 1250,
    total_cents: 1600,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1250,
        line_total_cents: 1250,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: 'Probe Heute (erfunden)',
      contact_phone: '+49 30 23125 321',
      note: null,
      address: {
        street,
        house_number: '5',
        postal_code: '99901',
        city_district: null,
        floor: null,
      },
    },
    delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
    ended_at: null,
    reason_code: null,
    ...(notice === undefined ? {} : { reprint_notice: notice }),
  });
}

function renderSheet(
  details: (OrderDetail | GetOrderDetailResult)[],
  outcome?: ReprintDecisionOutcome,
  callbacks: { readonly onClose?: () => void; readonly onSessionExpired?: () => void } = {},
) {
  const queue = [...details];
  const getOrderDetail = vi.fn(async (): Promise<GetOrderDetailResult> => {
    const next = queue.length > 1 ? queue.shift() : queue[0];
    if (next === undefined) return { status: 'not_found' };
    return 'order_number' in next ? { status: 'ok', order: next } : next;
  });
  const api: TodaySheetApi = {
    getOrderDetail,
    getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
  };
  const recordReprintDecision = vi.fn(
    async (_id: string, _body: ReprintDecisionBody): Promise<ReprintDecisionOutcome> =>
      outcome ?? { status: 'recorded' },
  );
  const changedBonApi: OrderChangedBonApi = {
    requestChangedBon: async () => ({ status: 'requested' }),
    recordReprintDecision,
  };
  render(
    <TodaySheet
      api={api}
      orderId={ID}
      orderNumber="3201"
      timezone="Europe/Berlin"
      onClose={callbacks.onClose ?? (() => undefined)}
      onSessionExpired={callbacks.onSessionExpired ?? (() => undefined)}
      onEditInOverview={() => undefined}
      changedBonApi={changedBonApi}
    />,
  );
  return { getOrderDetail, recordReprintDecision };
}

function statusText(root: HTMLElement): string {
  return [...root.querySelectorAll('[role="status"]')].map((r) => r.textContent ?? '').join(' ');
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Bestellung 3201', hidden: true });
}

describe('TodaySheet with an open reprint notice', () => {
  it('asks to acknowledge first as long as nobody did, without the notice on top', async () => {
    renderSheet([{ ...order(NOTICE), acknowledged: false }]);

    await waitFor(() => expect(statusText(sheet())).toContain('Erst in der Übersicht quittieren'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(
      within(sheet()).getByText(/Erst in der Übersicht quittieren/, { selector: '.warn-note' }),
    ).toBeDefined();
  });

  it('shows the notice over the sheet, which is out of reach meanwhile', async () => {
    renderSheet([order(NOTICE)]);

    const notice = await screen.findByRole('alertdialog', { name: 'Adresse geändert' });

    expect(notice.textContent).toContain(STREET);
    expect(
      within(sheet()).getByRole('heading', { name: 'Bestellung 3201' }).closest('[inert]'),
    ).not.toBeNull();
  });

  it('only one modal dialog at a time: the sheet is not modal while the notice stands, and is again after', async () => {
    renderSheet([order(NOTICE), order(undefined)]);
    const notice = await screen.findByRole('alertdialog');

    expect(sheet().getAttribute('aria-modal')).not.toBe('true');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(sheet().getAttribute('aria-modal')).toBe('true');
  });

  it('the region that announces the outcome is never inside an inert part, also while the notice stands', async () => {
    renderSheet([order(NOTICE), order(undefined)]);
    const notice = await screen.findByRole('alertdialog');
    const regions = [...sheet().querySelectorAll('[role="status"]')];
    const inertBefore = new Map(
      regions.map((region) => [region, region.closest('[inert]') !== null]),
    );

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const announcing = regions.find((region) =>
      (region.textContent ?? '').includes('Fahrer anders informiert, protokolliert.'),
    );
    expect(announcing).toBeDefined();
    expect(inertBefore.get(announcing ?? sheet())).toBe(false);
  });

  it('the order is gone on the re-read: only „nicht mehr vorhanden“, no word about a settled notice', async () => {
    renderSheet([order(NOTICE), { status: 'not_found' }], {
      status: 'notice_changed',
      notice: { ...NOTICE, notice_seq: 8 },
    });
    const notice = await screen.findByRole('alertdialog');
    const regions = [...sheet().querySelectorAll('[role="status"]')];
    const reachable = regions.filter((region) => region.closest('[inert]') === null);

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(statusText(sheet())).toContain('nicht mehr vorhanden'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(statusText(sheet())).not.toContain('schon entschieden');
    // Gesagt in einer Region, die schon erreichbar war: Die des Blatts wird im selben Zug erst erreichbar.
    expect(reachable.map((region) => region.textContent ?? '').join(' ')).toContain(
      'nicht mehr vorhanden',
    );
  });

  it('the order is gone on the re-read: said once, shown in the sheet, focus on its heading', async () => {
    renderSheet([order(NOTICE), { status: 'not_found' }], {
      status: 'notice_changed',
      notice: { ...NOTICE, notice_seq: 8 },
    });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(statusText(sheet())).toContain('nicht mehr vorhanden'));
    const announcing = [...sheet().querySelectorAll('[role="status"]')].filter((region) =>
      (region.textContent ?? '').includes('nicht mehr vorhanden'),
    );
    expect(announcing).toHaveLength(1);
    const shown = within(sheet()).getAllByText(/nicht mehr vorhanden/);
    expect(shown.some((line) => line.closest('.visually-hidden') === null)).toBe(true);
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('heading', { level: 2, name: 'Bestellung 3201' }),
    );
  });

  it('a recorded choice closes it and the sheet loads anew', async () => {
    const view = renderSheet([order(NOTICE), order(undefined)]);
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(view.recordReprintDecision.mock.calls[0]?.[1]).toMatchObject({
      decision: 'driver_informed',
      notice_seq: 3,
    });
    await waitFor(() => expect(view.getOrderDetail).toHaveBeenCalledTimes(2));
    expect(sheet().closest('[inert]')).toBeNull();
  });

  it('the second tap of a double tap on a choice does not close the sheet below', async () => {
    const onClose = vi.fn();
    renderSheet([order(NOTICE), order(undefined)], undefined, { onClose });
    const notice = await screen.findByRole('alertdialog');
    const first = { detail: 1, x: 700, y: 400, atMs: 1000 };
    fingerTap(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }), first);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());

    const close = within(sheet()).getByRole('button', { name: 'Schließen' });
    fingerTap(close, { ...first, detail: 2, atMs: 1200 });
    expect(onClose).not.toHaveBeenCalled();
    fingerTap(close, { ...first, atMs: 2000 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('after the choice: focus on the heading of the sheet and the outcome is announced', async () => {
    renderSheet([order(NOTICE), order(undefined)]);
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('heading', { name: 'Bestellung 3201' }),
    );
    expect(statusText(sheet())).toContain('Fahrer anders informiert, protokolliert.');
  });

  it('the standing request stands quietly in the sheet, in no live region: the dialog said it already', async () => {
    renderSheet([order(NOTICE)], { status: 'not_found' });
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(sheet().textContent).toContain(UNRECORDED));
    const live = [...document.querySelectorAll('[role="status"], [role="alert"], [aria-live]')];
    expect(live.map((region) => region.textContent ?? '').join(' ')).not.toContain(UNRECORDED);
  });

  it('a notice changed meanwhile: the sheet reads the order again and the dialog names its address', async () => {
    const changed: ReprintNotice = { ...NOTICE, notice_seq: 8 };
    const view = renderSheet([order(NOTICE), order(changed, MOVED)], {
      status: 'notice_changed',
      notice: changed,
    });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(view.getOrderDetail).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(notice.textContent).toContain(MOVED));
  });

  it('the back gesture says in the notice what is needed: a choice', async () => {
    renderSheet([order(NOTICE)]);
    const notice = await screen.findByRole('alertdialog');

    await act(async () => {
      window.history.back();
      await historySettled();
    });

    expect(screen.getByRole('alertdialog')).toBe(notice);
    await waitFor(() =>
      expect(within(notice).getByRole('status').textContent).toContain(
        'Erst wählen: Drucken oder Fahrer anders informiert.',
      ),
    );
  });

  it('Escape after the session expired closes the sheet; opened again, the notice is back', async () => {
    const onClose = vi.fn();
    renderSheet([order(NOTICE)], { status: 'session_expired' }, { onClose });
    const notice = await screen.findByRole('alertdialog');
    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    const acts = notice.querySelector('.confirm__acts');
    await waitFor(() => expect(acts?.getAttribute('aria-busy')).toBeNull());

    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
    cleanup();
    await historySettled();
    renderSheet([order(NOTICE)]);
    expect(await screen.findByRole('alertdialog')).toBeTruthy();
  });

  it('after the session expired the notice no longer holds the back gesture, like Escape', async () => {
    renderSheet([order(NOTICE)], { status: 'session_expired' });
    const notice = await screen.findByRole('alertdialog');
    await historySettled();
    expect(isNewOrderSheetEntry(window.history.state)).toBe(true);

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(isNewOrderSheetEntry(window.history.state)).toBe(false));
    await historySettled();
  });

  it('a choice surely not recorded leaves the request in the sheet', async () => {
    renderSheet([order(NOTICE)], { status: 'not_found' });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(sheet().textContent).toContain(UNRECORDED);
  });

  it('without a way to record the choice the request stands in the sheet', async () => {
    const api: TodaySheetApi = {
      getOrderDetail: async () => ({ status: 'ok', order: order(NOTICE) }),
      getOrderHistory: async () => ({ status: 'ok', history: { entries: [], omitted: 0 } }),
    };
    render(
      <TodaySheet
        api={api}
        orderId={ID}
        orderNumber="3201"
        timezone="Europe/Berlin"
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
      />,
    );

    await waitFor(() =>
      expect(sheet().textContent).toContain(
        'Der Bon des Fahrers ist schon gedruckt und stimmt nicht mehr. Den Fahrer bitte selbst informieren.',
      ),
    );
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // Kein Dialog hat sie gesagt: Das Blatt sagt sie einmal an.
    await waitFor(() =>
      expect(statusText(sheet())).toContain(
        'Der Bon des Fahrers ist schon gedruckt und stimmt nicht mehr.',
      ),
    );
  });

  it('a quiet reload that fails keeps the dialog on the state it shows, with its choices and the focus inside', async () => {
    const changed: ReprintNotice = { ...NOTICE, notice_seq: 8 };
    const view = renderSheet([order(NOTICE), { status: 'error' }], {
      status: 'notice_changed',
      notice: changed,
    });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(view.getOrderDetail).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(notice.textContent).toContain('inzwischen noch einmal geändert'));
    expect(screen.getByRole('alertdialog')).toBe(notice);
    expect(within(notice).getByRole('button', { name: 'Fahrer anders informiert' })).toBeTruthy();
    expect(notice.contains(document.activeElement)).toBe(true);
    expect(
      within(sheet()).getByRole('heading', { name: 'Bestellung 3201' }).closest('[inert]'),
    ).not.toBeNull();
  });

  it('after „Weiter“ the outcome the dialog said is not announced a second time', async () => {
    renderSheet([order(NOTICE)], { status: 'not_found' });
    const notice = await screen.findByRole('alertdialog');
    const heard: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (
          !(record.target instanceof Element) ||
          record.target.closest('[role="status"]') === null
        )
          continue;
        for (const node of record.addedNodes) heard.push(node.textContent ?? '');
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    observer.disconnect();

    expect(sheet().textContent).toContain(UNRECORDED);
    expect(heard.filter((text) => text.includes(UNRECORDED))).toHaveLength(1);
  });

  it('no sure answer, then „Weiter“: the sheet says the choice may not have arrived', async () => {
    renderSheet([order(NOTICE)], { status: 'unclear', cause: 'server' });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Drucken' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    const request = within(sheet()).getByText(
      'Nicht sicher, ob die Wahl angekommen ist. Fahrer bitte selbst informieren.',
    );
    expect(request.className).toBe('warn-note');
    expect(sheet().textContent).not.toContain(UNRECORDED);
  });

  it('a notice that comes back on the next read after a choice, with the same state, is asked again', async () => {
    // Nach „Drucken“ entstand kein Bon für den Fahrer: Der Server meldet denselben Hinweis wieder offen.
    const view = renderSheet([order(NOTICE), order(NOTICE)]);
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Drucken' }));

    await waitFor(() => expect(view.getOrderDetail).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole('alertdialog', { name: 'Adresse geändert' })).toBeTruthy();
  });

  it('settled elsewhere: after „Weiter“ the sheet does not announce it a second time', async () => {
    const settled = 'Für diese Bestellung ist schon entschieden.';
    renderSheet([order(NOTICE), order(undefined)], {
      status: 'refused',
      error: 'nothing_to_decide',
    });
    const notice = await screen.findByRole('alertdialog');
    const heard: string[] = [];
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        if (
          !(record.target instanceof Element) ||
          record.target.closest('[role="status"]') === null
        )
          continue;
        for (const node of record.addedNodes) heard.push(node.textContent ?? '');
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));
    fireEvent.click(await within(notice).findByRole('button', { name: 'Weiter' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    observer.disconnect();

    expect(heard.filter((text) => text.includes(settled))).toHaveLength(1);
  });

  it('the notice vanishes on a re-read without a choice here: focus on the heading, and it says it is settled', async () => {
    renderSheet([order(NOTICE), order(undefined)], {
      status: 'notice_changed',
      notice: { ...NOTICE, notice_seq: 8 },
    });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet()).getByRole('heading', { name: 'Bestellung 3201' }),
      ),
    );
    expect(statusText(sheet())).toContain('Für diese Bestellung ist schon entschieden.');
  });

  it('the notice vanishes on a re-read because the order was cancelled elsewhere: it says „Bestellung ist storniert.“', async () => {
    renderSheet(
      [
        order(NOTICE),
        {
          ...order(undefined),
          status: 'cancelled',
          ended_at: '2026-10-06T16:30:00.000Z',
          reason_code: 'kunde_abgesagt',
        },
      ],
      {
        status: 'notice_changed',
        notice: { ...NOTICE, notice_seq: 8 },
      },
    );
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Fahrer anders informiert' }));

    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(statusText(sheet())).toContain('Bestellung ist storniert.'));
    expect(statusText(sheet())).not.toContain('schon entschieden');
  });

  it('delivered meanwhile: a tap on „Drucken“ says „Bestellung ist abgeschlossen.“, not „schon entschieden“', async () => {
    const view = renderSheet([order(NOTICE), order(undefined)], {
      status: 'refused',
      error: 'order_ended',
    });
    const notice = await screen.findByRole('alertdialog');

    fireEvent.click(within(notice).getByRole('button', { name: 'Drucken' }));

    await within(notice).findByText('Bestellung ist abgeschlossen.');
    expect(notice.textContent).not.toContain('schon entschieden');
    fireEvent.click(within(notice).getByRole('button', { name: 'Weiter' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    expect(view.recordReprintDecision).toHaveBeenCalledTimes(1);
  });
});
