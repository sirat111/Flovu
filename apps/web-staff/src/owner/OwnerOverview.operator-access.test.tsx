import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type DaySummaryResponse,
  type OperatorPermission,
} from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { OwnerDayApi, ReviewIncompleteResult } from '../api/owner-day';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerStaffApi } from '../api/owner-staff';
import { OwnerOverview } from './OwnerOverview';
import {
  allPermissionsBut,
  expectLockedAtPlace,
  expectOpen,
  visibleReasonCount,
  LOCK_REASON,
  renderLocked,
} from './operator-access.test-support';

// Übersicht des Inhabers im Betreiber-Zugriff (ADR 0075): Tageszahlen und Hinweise stehen da; „Gesehen“ an einem
// Hinweis auf unvollständig gespeicherte Bestellungen ändert etwas und ist nur mit der Befugnis für Bestellungen offen.
// APIs hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';

type IncompleteOrder = DaySummaryResponse['incomplete']['orders'][number];

const ENDED: IncompleteOrder = {
  id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000420',
  order_number: '0420',
  business_date: TODAY,
  problem: 'delivery_without_address',
  open: false,
};

function dayApi(outcome: ReviewIncompleteResult = { status: 'reviewed', changed: true }) {
  const reviewIncompleteOrders = vi.fn<OwnerDayApi['reviewIncompleteOrders']>(() =>
    Promise.resolve(outcome),
  );
  const getDaySummary = vi.fn<OwnerDayApi['getDaySummary']>(() =>
    Promise.resolve({
      status: 'ok',
      summary: {
        business_date: TODAY,
        counts: { orders: 6, open: 2, cancelled: 1, ended_unpaid: 1 },
        completed_total_cents: 4250,
        opening: { open: true, open_until: '23:00' },
        unclosed_earlier: null,
        incomplete: { orders: [ENDED], truncated: false, unchecked: [] },
      },
    }),
  );
  const api: OwnerDayApi = { getDaySummary, reviewIncompleteOrders };
  return { api, getDaySummary, reviewIncompleteOrders };
}

const menuOk = {
  getMenu: (): Promise<GetMenuResult> =>
    Promise.resolve({
      status: 'ok',
      menu: OrderingMenuSchema.parse({ categories: [], incomplete: [] }),
    }),
};

const staffOk: Pick<OwnerStaffApi, 'listPeople' | 'listDevices'> = {
  listPeople: () => Promise.resolve({ status: 'ok', people: [] }),
  listDevices: () => Promise.resolve({ status: 'ok', devices: [] }),
};

const logEmpty: OwnerLogApi = {
  readLog: () => Promise.resolve({ status: 'ok', page: { entries: [], next: null } }),
};

function renderOverview(
  api: OwnerDayApi,
  {
    access = true,
    permissions,
  }: { readonly access?: boolean; readonly permissions?: readonly OperatorPermission[] } = {},
) {
  const onSessionExpired = vi.fn();
  const page = (
    <OwnerOverview
      dayApi={api}
      menuApi={menuOk}
      staffApi={staffOk}
      logApi={logEmpty}
      connection="online"
      timezone={TZ}
      now={() => NOW}
      onShowMenu={vi.fn()}
      onShowClosing={vi.fn()}
      onShowOffers={vi.fn()}
      onShowZones={vi.fn()}
      onShowHours={vi.fn()}
      onShowStaff={vi.fn()}
      onShowLog={vi.fn()}
      onShowCustomers={vi.fn()}
      onShowAi={vi.fn()}
      onShowOrder={vi.fn()}
      returnToOrderId={null}
      onReturnFocusDone={vi.fn()}
      onSessionExpired={onSessionExpired}
    />
  );
  if (access) renderLocked(page, permissions);
  else render(page);
  return { onSessionExpired };
}

describe('Übersicht im Betreiber-Zugriff', () => {
  it('zeigt Tageszahlen und den Hinweis, „Gesehen“ ist gesperrt mit Grund und schickt nichts', async () => {
    const { api, reviewIncompleteOrders } = dayApi();
    renderOverview(api);

    const title = await screen.findByText('1 beendete Bestellung heute unvollständig gespeichert');
    expect(screen.getByText('6')).toBeDefined();
    const note = title.closest('.note');
    if (!(note instanceof HTMLElement)) throw new Error('Hinweis fehlt');
    const seen = within(note).getByRole('button', { name: 'Gesehen' });

    // Sonst ist auf der Übersicht nichts gesperrt: Der Grund steht am Knopf, nicht unter dem Titel.
    expectLockedAtPlace(seen);
    expect(visibleReasonCount()).toBe(1);
    fireEvent.click(seen);

    expect(reviewIncompleteOrders).not.toHaveBeenCalled();
    expect(screen.getAllByText(LOCK_REASON).length).toBeGreaterThan(0);
  });
});

describe('„Gesehen“ im Betreiber-Zugriff mit der Befugnis für Bestellungen', () => {
  const TITLE = '1 beendete Bestellung heute unvollständig gespeichert';
  const seen = () => screen.getByRole('button', { name: 'Gesehen' });

  it('ist frei, ohne Sperrgrund, und schickt genau eine Anfrage und lädt einmal neu', async () => {
    const { api, getDaySummary, reviewIncompleteOrders } = dayApi();
    renderOverview(api, { permissions: ['orders'] });
    await screen.findByText(TITLE);
    expect(seen().getAttribute('aria-disabled')).toBeNull();
    expectOpen();
    const reads = getDaySummary.mock.calls.length;

    fireEvent.click(seen());

    await waitFor(() => expect(getDaySummary).toHaveBeenCalledTimes(reads + 1));
    expect(reviewIncompleteOrders).toHaveBeenCalledTimes(1);
    expect(reviewIncompleteOrders).toHaveBeenCalledWith([ENDED.id]);
  });

  it('bleibt ohne sie gesperrt, auch wenn alle anderen Befugnisse da sind', async () => {
    const { api, reviewIncompleteOrders } = dayApi();
    renderOverview(api, { permissions: allPermissionsBut('orders') });
    await screen.findByText(TITLE);

    expectLockedAtPlace(seen());
    fireEvent.click(seen());

    expect(reviewIncompleteOrders).not.toHaveBeenCalled();
  });

  it('zeigt eine Ablehnung des Servers am Hinweis, in der Live-Region der Hinweise', async () => {
    const { api } = dayApi({ status: 'forbidden' });
    renderOverview(api, { permissions: ['orders'] });
    const note = (await screen.findByText(TITLE)).closest('.note');

    fireEvent.click(seen());

    await waitFor(() =>
      expect(note?.querySelector('b + span')?.textContent).toBe('Das darfst du nicht.'),
    );
    expect(note?.closest('[role="status"]')).not.toBeNull();
  });

  it('meldet das Ende des Zugriffs', async () => {
    const { api, getDaySummary } = dayApi({ status: 'session_expired' });
    const { onSessionExpired } = renderOverview(api, { permissions: ['orders'] });
    await screen.findByText(TITLE);
    const reads = getDaySummary.mock.calls.length;

    fireEvent.click(seen());

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(getDaySummary).toHaveBeenCalledTimes(reads);
  });
});

describe('Übersicht im Betreiber-Zugriff: Tipp auf „Gesehen“', () => {
  it('sagt den Grund an, einmal je Tipp', async () => {
    const { api } = dayApi();
    renderOverview(api);
    const title = await screen.findByText('1 beendete Bestellung heute unvollständig gespeichert');
    const note = title.closest('.note');
    if (!(note instanceof HTMLElement)) throw new Error('Hinweis fehlt');
    const said = () =>
      [...document.querySelectorAll('.visually-hidden[role="status"]')].filter((region) =>
        region.textContent.includes(LOCK_REASON),
      );
    expect(said()).toHaveLength(0);

    fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

    expect(said()).toHaveLength(1);
    expect(screen.getAllByText(LOCK_REASON).length).toBeGreaterThan(1);
    expect(document.querySelectorAll('.blocked:not(.blocked--info)')).toHaveLength(0);
  });
});

describe('Übersicht ohne Betreiber-Zugriff', () => {
  it('hat keine eigene Status-Region für den Grund gesperrter Knöpfe', async () => {
    const { api } = dayApi();
    renderOverview(api, { access: false });

    await screen.findByText('1 beendete Bestellung heute unvollständig gespeichert');

    expect(document.querySelectorAll('.visually-hidden[role="status"]')).toHaveLength(0);
  });
});
