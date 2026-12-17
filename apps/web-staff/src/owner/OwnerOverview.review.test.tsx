import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type DaySummaryResponse } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { GetDaySummaryResult, OwnerDayApi, ReviewIncompleteResult } from '../api/owner-day';
import type { OwnerLogApi } from '../api/owner-log';
import type { OwnerStaffApi } from '../api/owner-staff';
import { OwnerOverview } from './OwnerOverview';

// „Gesehen“ in der Übersicht des Inhabers (ADR 0041, Ergänzung 2026-11-10): Nur der Hinweis auf schon beendete,
// unvollständig gespeicherte Bestellungen hat den Knopf; offene werden weiter im Tagesabschluss beendet. Ein Tipp
// schickt die IDs genau dieses Hinweises, danach lädt die Übersicht neu und zeigt den Stand des Servers. APIs
// hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
// Dienstag 2026-10-06, 12:00 Berlin.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';
const YESTERDAY = '2026-10-05';

type OwnerIncompleteOrder = DaySummaryResponse['incomplete']['orders'][number];

function incompleteOf(
  orderNumber: string,
  businessDate: string,
  open: boolean,
): OwnerIncompleteOrder {
  return {
    id: `0d0d0d0d-0d0d-4d0d-8d0d-00000000${orderNumber}`,
    order_number: orderNumber,
    business_date: businessDate,
    problem: 'delivery_without_address',
    open,
  };
}

const OPEN_TODAY = incompleteOf('0418', TODAY, true);
const ENDED_YESTERDAY = [
  incompleteOf('0397', YESTERDAY, false),
  incompleteOf('0398', YESTERDAY, false),
];
const ENDED_TODAY = incompleteOf('0420', TODAY, false);

const ENDED_YESTERDAY_TITLE = '2 beendete Bestellungen vom Mo., 5.10. unvollständig gespeichert';
const ENDED_TODAY_TITLE = '1 beendete Bestellung heute unvollständig gespeichert';
const OPEN_TODAY_TITLE = 'Bestellung 0418 ist unvollständig gespeichert';

function summaryWith(orders: readonly OwnerIncompleteOrder[]): GetDaySummaryResult {
  return {
    status: 'ok',
    summary: {
      business_date: TODAY,
      counts: { orders: 6, open: 2, cancelled: 1, ended_unpaid: 1 },
      completed_total_cents: 4250,
      opening: { open: true, open_until: '23:00' },
      unclosed_earlier: null,
      incomplete: { orders: [...orders], truncated: false, unchecked: [] },
    },
  };
}

interface DayApiStub extends OwnerDayApi {
  readonly summaryCalls: () => number;
  readonly reviewCalls: (readonly string[])[];
}

// Wie der Server: Was mit Erfolg als gesehen gemeldet ist, nennt die nächste Tageszusammenfassung nicht mehr.
function dayApi(
  orders: readonly OwnerIncompleteOrder[],
  review: (ids: readonly string[]) => Promise<ReviewIncompleteResult> = () =>
    Promise.resolve({ status: 'reviewed', changed: true }),
): DayApiStub {
  let calls = 0;
  const seen = new Set<string>();
  const reviewCalls: (readonly string[])[] = [];
  return {
    summaryCalls: () => calls,
    reviewCalls,
    getDaySummary: () => {
      calls += 1;
      return Promise.resolve(summaryWith(orders.filter((order) => !seen.has(order.id))));
    },
    reviewIncompleteOrders: async (ids) => {
      reviewCalls.push([...ids]);
      const result = await review(ids);
      if (result.status === 'reviewed') for (const id of ids) seen.add(id);
      return result;
    },
  };
}

const ALL = [OPEN_TODAY, ...ENDED_YESTERDAY, ENDED_TODAY];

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

function renderOverview(api: OwnerDayApi) {
  const onSessionExpired = vi.fn();
  render(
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
    />,
  );
  return { onSessionExpired };
}

// Der Hinweis, in dem der Titel steht.
async function noteWith(title: string): Promise<HTMLElement> {
  const note = (await screen.findByText(title)).closest<HTMLElement>('.note');
  if (note === null) throw new Error(`kein Hinweis zu „${title}“`);
  return note;
}

// Was Vorleser zu einem Element zusätzlich vorlesen: die Texte hinter `aria-describedby`.
function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

const UNCLEAR = /Unklar, ob es als gesehen markiert ist/;

describe('OwnerOverview: „Gesehen“ am Hinweis auf beendete unvollständige Bestellungen', () => {
  it('hat den Knopf an jedem Hinweis auf beendete Bestellungen, am Hinweis auf offene nicht', async () => {
    renderOverview(dayApi(ALL));

    const yesterday = await noteWith(ENDED_YESTERDAY_TITLE);
    const today = await noteWith(ENDED_TODAY_TITLE);
    const open = await noteWith(OPEN_TODAY_TITLE);

    expect(within(yesterday).getByRole('button', { name: 'Gesehen' })).toBeDefined();
    expect(within(today).getByRole('button', { name: 'Gesehen' })).toBeDefined();
    expect(within(open).queryByRole('button', { name: 'Gesehen' })).toBeNull();
    // Der Weg zum Tagesabschluss bleibt daneben.
    expect(
      within(yesterday).getByRole('link', { name: 'Tagesabschluss Mo., 5.10. ansehen' }),
    ).toBeDefined();
  });

  it('schickt die IDs genau dieses Hinweises, lädt neu, und der Hinweis ist weg', async () => {
    const api = dayApi(ALL);
    renderOverview(api);
    const note = await noteWith(ENDED_YESTERDAY_TITLE);

    fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

    await waitFor(() => expect(screen.queryByText(ENDED_YESTERDAY_TITLE)).toBeNull());
    expect(api.reviewCalls).toEqual([ENDED_YESTERDAY.map((order) => order.id)]);
    expect(api.summaryCalls()).toBeGreaterThanOrEqual(2);
    // Die anderen Hinweise bleiben.
    expect(screen.getByText(ENDED_TODAY_TITLE)).toBeDefined();
    expect(screen.getByText(OPEN_TODAY_TITLE)).toBeDefined();
  });

  it('setzt danach den Fokus auf die Überschrift, statt ihn mit dem Hinweis zu verlieren', async () => {
    renderOverview(dayApi(ALL));
    const heading = screen.getByRole('heading', { level: 1, name: 'Übersicht' });
    const note = await noteWith(ENDED_YESTERDAY_TITLE);
    const button = within(note).getByRole('button', { name: 'Gesehen' });
    button.focus();

    fireEvent.click(button);

    await waitFor(() => expect(screen.queryByText(ENDED_YESTERDAY_TITLE)).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('schickt bei zwei schnellen Tipps nur einmal', async () => {
    let finish: (result: ReviewIncompleteResult) => void = () => undefined;
    const api = dayApi(
      ALL,
      () =>
        new Promise<ReviewIncompleteResult>((resolve) => {
          finish = resolve;
        }),
    );
    renderOverview(api);
    const note = await noteWith(ENDED_YESTERDAY_TITLE);
    const button = within(note).getByRole('button', { name: 'Gesehen' });

    fireEvent.click(button);
    fireEvent.click(button);
    finish({ status: 'reviewed', changed: true });

    await waitFor(() => expect(screen.queryByText(ENDED_YESTERDAY_TITLE)).toBeNull());
    expect(api.reviewCalls).toHaveLength(1);
  });

  it('lässt den Hinweis stehen und neu tippen, wenn der Ausgang unklar ist', async () => {
    const results: ReviewIncompleteResult[] = [
      { status: 'unclear' },
      { status: 'reviewed', changed: true },
    ];
    const api = dayApi(ALL, () => Promise.resolve(results.shift() ?? { status: 'unclear' }));
    renderOverview(api);
    const note = await noteWith(ENDED_YESTERDAY_TITLE);

    fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

    // Der Hinweis steht noch da, der Knopf ist wieder bedienbar.
    await waitFor(() => expect(api.reviewCalls).toHaveLength(1));
    const again = await noteWith(ENDED_YESTERDAY_TITLE);
    const button = within(again).getByRole<HTMLButtonElement>('button', { name: 'Gesehen' });
    await waitFor(() => expect(button.disabled).toBe(false));

    fireEvent.click(button);

    await waitFor(() => expect(screen.queryByText(ENDED_YESTERDAY_TITLE)).toBeNull());
    expect(api.reviewCalls).toHaveLength(2);
  });

  it('meldet nur den getippten Knopf als beschäftigt, die Knöpfe anderer Hinweise nicht', async () => {
    let finish: (result: ReviewIncompleteResult) => void = () => undefined;
    const api = dayApi(
      ALL,
      () =>
        new Promise<ReviewIncompleteResult>((resolve) => {
          finish = resolve;
        }),
    );
    renderOverview(api);
    const today = within(await noteWith(ENDED_TODAY_TITLE)).getByRole('button', {
      name: 'Gesehen',
    });
    const yesterday = within(await noteWith(ENDED_YESTERDAY_TITLE)).getByRole('button', {
      name: 'Gesehen',
    });

    fireEvent.click(today);

    expect(today.getAttribute('aria-busy')).toBe('true');
    expect(yesterday.getAttribute('aria-busy')).not.toBe('true');
    // Der getippte bleibt gegen einen zweiten Tipp gesperrt.
    fireEvent.click(today);
    expect(api.reviewCalls).toEqual([[ENDED_TODAY.id]]);

    finish({ status: 'reviewed', changed: true });
    await waitFor(() => expect(screen.queryByText(ENDED_TODAY_TITLE)).toBeNull());
    expect(yesterday.getAttribute('aria-busy')).not.toBe('true');
  });

  it('nennt einen Fehler im betroffenen Hinweis und liest ihn an dessen Knopf vor, nicht am anderen', async () => {
    const api = dayApi(ALL, () => Promise.resolve({ status: 'unclear' }));
    renderOverview(api);
    const todayNote = await noteWith(ENDED_TODAY_TITLE);

    fireEvent.click(within(todayNote).getByRole('button', { name: 'Gesehen' }));

    await waitFor(() => expect(screen.getAllByText(UNCLEAR)).toHaveLength(1));
    const today = await noteWith(ENDED_TODAY_TITLE);
    const yesterday = await noteWith(ENDED_YESTERDAY_TITLE);
    expect(within(today).getByText(UNCLEAR)).toBeDefined();
    expect(within(yesterday).queryByText(UNCLEAR)).toBeNull();
    // Wer auf dem Knopf steht, hört Hinweis und Fehler; am Knopf des anderen Hinweises nur dessen Titel.
    const todayButton = within(today).getByRole('button', { name: 'Gesehen' });
    const yesterdayButton = within(yesterday).getByRole('button', { name: 'Gesehen' });
    expect(descriptionOf(todayButton)).toContain(ENDED_TODAY_TITLE);
    expect(descriptionOf(todayButton)).toMatch(UNCLEAR);
    expect(descriptionOf(yesterdayButton)).toBe(ENDED_YESTERDAY_TITLE);
  });

  it.each<ReviewIncompleteResult>([
    { status: 'unclear' },
    { status: 'rejected' },
    { status: 'forbidden' },
  ])(
    'setzt nach einem Fehlschlag ($status) den Fokus auf den Knopf des stehengebliebenen Hinweises',
    async (result) => {
      const api = dayApi(ALL, () => Promise.resolve(result));
      renderOverview(api);
      const heading = screen.getByRole('heading', { level: 1, name: 'Übersicht' });
      const note = await noteWith(ENDED_TODAY_TITLE);

      fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

      await waitFor(() => expect(api.summaryCalls()).toBeGreaterThanOrEqual(2));
      // Dort lässt sich sofort neu tippen, und der Fehler wird mit dem Knopf vorgelesen.
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(
            screen.getByText(ENDED_TODAY_TITLE).closest<HTMLElement>('.note') ?? document.body,
          ).getByRole('button', { name: 'Gesehen' }),
        ),
      );
      expect(document.activeElement).not.toBe(heading);
    },
  );

  it('lädt neu, gibt den Knopf frei und nennt einen Fehler im Hinweis, wenn die Anfrage wider Erwarten wirft', async () => {
    const api = dayApi(ALL, () => Promise.reject(new Error('unerwartet (erfunden)')));
    renderOverview(api);
    const note = await noteWith(ENDED_TODAY_TITLE);

    fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

    await waitFor(() => expect(api.summaryCalls()).toBeGreaterThanOrEqual(2));
    const today = await noteWith(ENDED_TODAY_TITLE);
    await waitFor(() => expect(within(today).getByText(UNCLEAR)).toBeDefined());
    const button = within(today).getByRole('button', { name: 'Gesehen' });
    expect(button.getAttribute('aria-busy')).not.toBe('true');
    expect(descriptionOf(button)).toMatch(UNCLEAR);

    // Frei heißt: Ein neuer Tipp wird wieder geschickt.
    fireEvent.click(button);
    await waitFor(() => expect(api.reviewCalls).toHaveLength(2));
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderOverview(
      dayApi(ALL, () => Promise.resolve({ status: 'session_expired' })),
    );
    const note = await noteWith(ENDED_TODAY_TITLE);

    fireEvent.click(within(note).getByRole('button', { name: 'Gesehen' }));

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});
