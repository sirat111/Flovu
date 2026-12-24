import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type DaySummaryResponse, type OwnerLogEntry } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { GetDaySummaryResult, OwnerDayApi } from '../api/owner-day';
import type { OwnerLogApi, OwnerLogRequest, ReadOwnerLogResult } from '../api/owner-log';
import type { OwnerStaffApi } from '../api/owner-staff';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OwnerOverview } from './OwnerOverview';

// Übersicht des Inhaberbereichs (Prototyp inhaber-uebersicht): der Stand des Betriebs als eine große Sache, die
// Tageszahlen mit der Summe laut Bons als reiner Anzeige (fluvo kassiert nicht, ADR 0033) und alle Bereiche als
// Kacheln, jede ein Link. Der Stand kommt nur aus den Öffnungszeiten; den Zustand der KI zeigt ihre eigene
// Seite. APIs hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
// Dienstag 2026-10-06, 12:00 Berlin.
const NOW = new Date('2026-10-06T10:00:00.000Z');

const OPEN_DAY: DaySummaryResponse = {
  business_date: '2026-10-06',
  counts: { orders: 6, open: 2, cancelled: 1, ended_unpaid: 1 },
  completed_total_cents: 4250,
  opening: { open: true, open_until: '23:00' },
  unclosed_earlier: null,
  incomplete: { orders: [], truncated: false, unchecked: [] },
};

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001',
      name: 'Pizza (erfunden)',
      items: ['1', '2', '3'].map((n, i) => ({
        id: `0b0b0b0b-0b0b-4b0b-8b0b-00000000000${n}`,
        name: `Pizza ${n} (erfunden)`,
        item_number: n,
        available: i !== 2,
        variants: [
          { id: `0c0c0c0c-0c0c-4c0c-8c0c-00000000000${n}`, name: 'Standard', price_cents: 800 },
        ],
        options: [],
        ingredients: [],
      })),
    },
  ],
  incomplete: [],
});

function dayApi(...answers: GetDaySummaryResult[]): OwnerDayApi & { calls: number } {
  const api = {
    calls: 0,
    getDaySummary: () => {
      const answer = answers[Math.min(api.calls, answers.length - 1)];
      api.calls += 1;
      return Promise.resolve(answer ?? { status: 'failed' as const });
    },
    reviewIncompleteOrders: () => Promise.resolve({ status: 'unclear' as const }),
  };
  return api;
}

const menuOk = {
  getMenu: (): Promise<GetMenuResult> => Promise.resolve({ status: 'ok', menu: MENU }),
};

const staffOk: Pick<OwnerStaffApi, 'listPeople' | 'listDevices'> = {
  listPeople: () =>
    Promise.resolve({
      status: 'ok',
      people: [
        {
          id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
          display_name: 'Sven (erfunden)',
          role: 'owner',
          active: true,
          has_pin: true,
        },
        {
          id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000002',
          display_name: 'Jana (erfunden)',
          role: 'annahme',
          active: true,
          has_pin: true,
        },
        {
          id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000003',
          display_name: 'Lea (erfunden)',
          role: 'annahme',
          active: false,
          has_pin: true,
        },
      ],
    }),
  listDevices: () =>
    Promise.resolve({
      status: 'ok',
      devices: [
        {
          id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000001',
          kind: 'annahme_tablet',
          label: null,
          registered_at: '2026-10-02T08:00:00.000Z',
          revoked_at: null,
          current: true,
        },
        {
          id: '0e0e0e0e-0e0e-4e0e-8e0e-000000000002',
          kind: 'annahme_tablet',
          label: null,
          registered_at: '2026-09-02T08:00:00.000Z',
          revoked_at: '2026-10-01T08:00:00.000Z',
          current: false,
        },
      ],
    }),
};

const ANNAHME_CHANGE = {
  id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000001',
  at: '2026-10-06T09:12:00.000Z',
  area: 'menu',
  actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
  warning_confirmed: false,
  change: { type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: false },
} as const;

function logApiOf(answer: ReadOwnerLogResult): OwnerLogApi & { calls: OwnerLogRequest[] } {
  const calls: OwnerLogRequest[] = [];
  return {
    calls,
    readLog(request) {
      calls.push(request);
      return Promise.resolve(answer);
    },
  };
}

const logEmpty = logApiOf({ status: 'ok', page: { entries: [], next: null } });

function renderOverview(
  api: OwnerDayApi,
  extra: {
    readonly connection?: ConnectionStatus;
    readonly menuApi?: { getMenu(): Promise<GetMenuResult> };
    readonly logApi?: OwnerLogApi;
    readonly returnToOrderId?: string;
  } = {},
) {
  const onShowMenu = vi.fn();
  const onShowClosing = vi.fn();
  const onShowZones = vi.fn();
  const onShowOffers = vi.fn();
  const onShowHours = vi.fn();
  const onShowStaff = vi.fn();
  const onShowLog = vi.fn();
  const onShowCustomers = vi.fn();
  const onShowAi = vi.fn();
  const onShowOrder = vi.fn();
  const onReturnFocusDone = vi.fn();
  const onSessionExpired = vi.fn();
  const view = render(
    <OwnerOverview
      dayApi={api}
      menuApi={extra.menuApi ?? menuOk}
      staffApi={staffOk}
      logApi={extra.logApi ?? logEmpty}
      connection={extra.connection ?? 'online'}
      timezone={TZ}
      now={() => NOW}
      onShowMenu={onShowMenu}
      onShowClosing={onShowClosing}
      onShowOffers={onShowOffers}
      onShowZones={onShowZones}
      onShowHours={onShowHours}
      onShowStaff={onShowStaff}
      onShowLog={onShowLog}
      onShowCustomers={onShowCustomers}
      onShowAi={onShowAi}
      onShowOrder={onShowOrder}
      returnToOrderId={extra.returnToOrderId ?? null}
      onReturnFocusDone={onReturnFocusDone}
      onSessionExpired={onSessionExpired}
    />,
  );
  return {
    onReturnFocusDone,
    onShowLog,
    onShowCustomers,
    onShowAi,
    onShowOrder,
    onShowMenu,
    onShowClosing,
    onShowOffers,
    onShowZones,
    onShowHours,
    onShowStaff,
    onSessionExpired,
    view,
  };
}

function statOf(label: string): string | null {
  const term = screen.getByText(label, { selector: 'dt' });
  return term.nextElementSibling?.textContent ?? null;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerOverview: Kopf und Stand des Betriebs', () => {
  it('setzt den Fokus auf die Überschrift der Seite', async () => {
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const heading = screen.getByRole('heading', { level: 1, name: 'Übersicht' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('zeigt bei geöffnetem Betrieb, bis wann geöffnet ist', async () => {
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const now = await screen.findByRole('region', { name: 'Alles im Fluss.' });
    expect(now.textContent).toContain('Geöffnet bis 23:00');
  });

  it('sagt, wann heute wieder geöffnet wird', async () => {
    renderOverview(
      dayApi({
        status: 'ok',
        summary: { ...OPEN_DAY, opening: { open: false, reopens_at: '2026-10-06T15:00:00.000Z' } },
      }),
    );
    const now = await screen.findByRole('region', { name: 'Gerade geschlossen.' });
    expect(now.textContent).toContain('Geschlossen · öffnet heute um 17:00');
  });

  it('nennt nach Feierabend den nächsten Tag', async () => {
    renderOverview(
      dayApi({
        status: 'ok',
        summary: { ...OPEN_DAY, opening: { open: false, reopens_at: '2026-10-07T15:00:00.000Z' } },
      }),
    );
    const now = await screen.findByRole('region', { name: 'Heute ist Feierabend.' });
    expect(now.textContent).toContain('Geschlossen · öffnet morgen um 17:00');
  });

  it('sagt ehrlich, wenn keine Öffnung eingetragen ist', async () => {
    renderOverview(
      dayApi({
        status: 'ok',
        summary: { ...OPEN_DAY, opening: { open: false, reopens_at: null } },
      }),
    );
    const now = await screen.findByRole('region', { name: 'Heute ist Feierabend.' });
    expect(now.textContent).toContain('in den nächsten 14 Tagen keine Öffnung eingetragen');
  });
});

describe('OwnerOverview: Tageszahlen', () => {
  it('zeigt Bestellungen, offen, storniert und nicht abgeholt des Geschäftstags', async () => {
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    await screen.findByRole('heading', { level: 2, name: /^Heute, Di\., 6\.10\./ });
    expect(statOf('Bestellungen')).toBe('6');
    expect(statOf('Noch offen')).toBe('2');
    expect(statOf('Storniert')).toBe('1');
    expect(statOf('Nicht abgeholt')).toBe('1');
  });

  it('zeigt unter den Anzahlen die Summe laut Bons in Euro, darunter den Hinweis zur Kasse', async () => {
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const section = await screen.findByRole('region', { name: /^Heute, / });
    expect(within(section).getByText('Summe laut Bons, geliefert oder abgeholt')).toBeDefined();
    expect(within(section).getByText('Summe der Bons, nicht das Geld in der Kasse.')).toBeDefined();
    // Reihenfolge wie im Prototyp: Anzahlen, Summe, Hinweis; Bezeichnung und Betrag getrennt vorgelesen.
    expect(section.textContent).toMatch(
      /Nicht abgeholt1Summe laut Bons, geliefert oder abgeholt: 42,50\s€Summe der Bons, nicht das Geld in der Kasse\.$/,
    );
  });

  it('zeigt 0 € als Summe, solange nichts geliefert oder abgeholt ist', async () => {
    renderOverview(dayApi({ status: 'ok', summary: { ...OPEN_DAY, completed_total_cents: 0 } }));
    const section = await screen.findByRole('region', { name: /^Heute, / });
    await within(section).findByText('Summe laut Bons, geliefert oder abgeholt');
    expect(section.textContent).toMatch(/Summe laut Bons, geliefert oder abgeholt: 0,00\s€/);
  });

  it('sagt an einem Tag ohne Bestellung, wo neue erscheinen', async () => {
    renderOverview(
      dayApi({
        status: 'ok',
        summary: {
          ...OPEN_DAY,
          counts: { orders: 0, open: 0, cancelled: 0, ended_unpaid: 0 },
          completed_total_cents: 0,
        },
      }),
    );
    expect(
      await screen.findByText(
        'Noch keine Bestellung heute. Neue Bestellungen erscheinen in der Annahme am Tablet.',
      ),
    ).toBeDefined();
    expect(screen.queryByText('Bestellungen', { selector: 'dt' })).toBeNull();
    // Wie im Prototyp: ohne Bestellung steht nur der Hinweis, keine Summe.
    expect(screen.queryByText('Summe laut Bons, geliefert oder abgeholt')).toBeNull();
  });

  it('zeigt einen Fehler mit „Erneut versuchen“ statt einer leeren Fläche', async () => {
    const api = dayApi({ status: 'failed' }, { status: 'ok', summary: OPEN_DAY });
    renderOverview(api);
    expect(await screen.findByText('Die Tageszahlen laden gerade nicht.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    expect(await screen.findByText('Bestellungen', { selector: 'dt' })).toBeDefined();
    expect(api.calls).toBe(2);
  });

  it('sagt ohne Verbindung, dass die Zahlen erst mit Verbindung kommen', async () => {
    renderOverview(dayApi({ status: 'failed' }), { connection: 'offline' });
    expect(
      await screen.findByText(
        'Die Tageszahlen laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeDefined();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('behält ohne Verbindung den letzten Stand und sagt, von wann er ist', async () => {
    const api = dayApi({ status: 'ok', summary: OPEN_DAY });
    const { view } = renderOverview(api);
    await screen.findByText('Bestellungen', { selector: 'dt' });

    view.rerender(
      <OwnerOverview
        dayApi={api}
        menuApi={menuOk}
        staffApi={staffOk}
        logApi={logEmpty}
        connection="offline"
        timezone={TZ}
        now={() => NOW}
        onShowMenu={() => undefined}
        onShowClosing={() => undefined}
        onShowOffers={() => undefined}
        onShowZones={() => undefined}
        onShowHours={() => undefined}
        onShowStaff={() => undefined}
        onShowLog={() => undefined}
        onShowCustomers={() => undefined}
        onShowAi={() => undefined}
        onShowOrder={() => undefined}
        onSessionExpired={() => undefined}
      />,
    );

    const note = await screen.findByText('Keine Verbindung');
    expect(note.parentElement?.textContent).toContain('Angezeigt ist der Stand von 12:00.');
    expect(statOf('Bestellungen')).toBe('6');
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = renderOverview(dayApi({ status: 'session_expired' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

describe('OwnerOverview: Bereiche', () => {
  it('führt über die Kachel zur Speisekarte und nennt deren Stand', async () => {
    const { onShowMenu } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Speisekarte/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/speisekarte');
    await waitFor(() => expect(tile.textContent).toContain('3 Artikel · 1 momentan aus'));

    fireEvent.click(tile, { button: 0 });
    expect(onShowMenu).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zum Tagesabschluss von heute', () => {
    const { onShowClosing } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Tagesabschluss/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/tagesabschluss');
    expect(tile.textContent).toContain('am Ende des Tages');

    fireEvent.click(tile, { button: 0 });
    expect(onShowClosing).toHaveBeenCalledWith(null);
  });

  it('führt über die Kachel nach der Speisekarte zu den Angeboten', () => {
    const { onShowOffers } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Angebote/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/angebote');
    expect(tile.textContent).toContain('Tagespreise');
    const names = within(areas)
      .getAllByRole('link')
      .map((link) => link.querySelector('b')?.textContent);
    expect(names.indexOf('Angebote')).toBe(names.indexOf('Speisekarte') + 1);

    fireEvent.click(tile, { button: 0 });
    expect(onShowOffers).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zu den Lieferzonen', () => {
    const { onShowZones } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Lieferzonen/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/lieferzonen');

    fireEvent.click(tile, { button: 0 });
    expect(onShowZones).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zu den Öffnungszeiten', () => {
    const { onShowHours } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Öffnungszeiten/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/oeffnungszeiten');

    fireEvent.click(tile, { button: 0 });
    expect(onShowHours).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zu Mitarbeitern und Geräten und nennt, was aktiv ist', async () => {
    const { onShowStaff } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Mitarbeiter und Geräte/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/mitarbeiter');
    await waitFor(() => expect(tile.textContent).toContain('2 Personen · 1 Gerät'));

    fireEvent.click(tile, { button: 0 });
    expect(onShowStaff).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zum Protokoll', () => {
    const { onShowLog } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Protokoll/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/protokoll');
    expect(tile.textContent).toContain('wer was wann geändert hat');

    fireEvent.click(tile, { button: 0 });
    expect(onShowLog).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zu den Kundendaten', () => {
    const { onShowCustomers } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    const tile = within(areas).getByRole('link', { name: /^Kundendaten/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/kundendaten');
    expect(tile.textContent).toContain('Auskunft und Löschung');

    fireEvent.click(tile, { button: 0 });
    expect(onShowCustomers).toHaveBeenCalledTimes(1);
  });

  it('führt über die Kachel zu KI und Annahmestopp; keine Kachel ist mehr „Noch nicht da“', () => {
    const { onShowAi } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    const areas = screen.getByRole('region', { name: 'Einstellen' });
    expect(within(areas).getAllByRole('link')).toHaveLength(9);
    expect(areas.textContent).not.toContain('Noch nicht da');
    const tile = within(areas).getByRole('link', { name: /^KI und Annahmestopp/ });
    expect(tile.getAttribute('href')).toBe('/inhaber/ki');
    expect(tile.textContent).toContain('KI an oder aus');

    fireEvent.click(tile, { button: 0 });
    expect(onShowAi).toHaveBeenCalledTimes(1);
  });

  it('zeigt die letzten Änderungen der Annahme und führt zum Protokoll', async () => {
    const logApi = logApiOf({ status: 'ok', page: { entries: [ANNAHME_CHANGE], next: null } });
    const { onShowLog } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }), { logApi });
    const section = await screen.findByRole('region', { name: 'Was die Annahme geändert hat' });
    expect(logApi.calls).toEqual([{ role: 'annahme', limit: 3 }]);
    expect(
      within(section)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual(['Cola 0,33 l auf „momentan aus“ gestellt11:12 · Jana (erfunden)']);
    const all = within(section).getByRole('link', { name: 'Alles ansehen' });
    expect(all.getAttribute('href')).toBe('/inhaber/protokoll');
    fireEvent.click(all, { button: 0 });
    expect(onShowLog).toHaveBeenCalledTimes(1);
  });

  it('sagt wie das Protokoll, wenn eine Änderung mit Warnung gespeichert wurde', async () => {
    const warned: OwnerLogEntry = {
      ...ANNAHME_CHANGE,
      warning_confirmed: true,
      change: {
        type: 'menu_item.allergens_changed',
        item: 'Pizza Salami',
        added: ['mustard'],
        removed: [],
      },
    };
    const logApi = logApiOf({ status: 'ok', page: { entries: [warned], next: null } });
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }), { logApi });
    const section = await screen.findByRole('region', { name: 'Was die Annahme geändert hat' });
    expect(within(section).getByRole('listitem').textContent).toBe(
      'Allergene von Pizza Salami geändert: Senf ergänzt11:12 · Jana (erfunden) · mit Warnung',
    );
  });

  it('öffnet eine Bestellung der Annahme aus ihrer Zeile zum Lesen', async () => {
    const orderId = 'bbbbbbbb-0000-4000-8000-000000000002';
    const storno: OwnerLogEntry = {
      ...ANNAHME_CHANGE,
      area: 'orders',
      change: {
        type: 'order.cancelled',
        order: { id: orderId, number: '0412' },
        reason: 'kunde_abgesagt',
      },
    };
    const logApi = logApiOf({
      status: 'ok',
      page: { entries: [storno, ANNAHME_CHANGE], next: null },
    });
    const { onShowOrder } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }), { logApi });
    const section = await screen.findByRole('region', { name: 'Was die Annahme geändert hat' });
    const link = within(section).getByRole('link', {
      name: /Bestellung 0412 storniert: Kunde hat abgesagt/,
    });
    expect(link.getAttribute('href')).toBe(`/inhaber/protokoll/bestellung/${orderId}`);
    fireEvent.click(link, { button: 0 });
    expect(onShowOrder).toHaveBeenCalledWith(orderId);
    const cola = within(section).getByText('Cola 0,33 l auf „momentan aus“ gestellt').closest('li');
    expect(cola?.querySelector('a')).toBeNull();
  });

  it('setzt beim Zurückkommen aus einer Bestellung den Fokus auf ihre Zeile', async () => {
    const orderId = 'bbbbbbbb-0000-4000-8000-000000000002';
    const storno: OwnerLogEntry = {
      ...ANNAHME_CHANGE,
      area: 'orders',
      change: {
        type: 'order.cancelled',
        order: { id: orderId, number: '0412' },
        reason: 'kunde_abgesagt',
      },
    };
    const logApi = logApiOf({ status: 'ok', page: { entries: [storno], next: null } });
    const { onReturnFocusDone } = renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }), {
      logApi,
      returnToOrderId: orderId,
    });
    const link = await screen.findByRole('link', { name: /Bestellung 0412 storniert/ });
    await waitFor(() => expect(document.activeElement).toBe(link));
    expect(onReturnFocusDone).toHaveBeenCalledTimes(1);
  });

  it('zeigt den Abschnitt nicht, solange die Annahme nichts geändert hat', async () => {
    const logApi = logApiOf({ status: 'ok', page: { entries: [], next: null } });
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }), { logApi });
    await screen.findByText('Bestellungen', { selector: 'dt' });
    await waitFor(() => expect(logApi.calls).toHaveLength(1));
    expect(screen.queryByText(/Was die Annahme geändert hat/)).toBeNull();
  });
});

type OwnerIncomplete = DaySummaryResponse['incomplete'];

function incompleteOf(
  orderNumber: string,
  businessDate: string,
  open = true,
): OwnerIncomplete['orders'][number] {
  return {
    id: `0d0d0d0d-0d0d-4d0d-8d0d-00000000${orderNumber}`,
    order_number: orderNumber,
    business_date: businessDate,
    problem: 'delivery_without_address',
    open,
  };
}

function summaryWith(orders: OwnerIncomplete['orders'], truncated = false): GetDaySummaryResult {
  return {
    status: 'ok',
    summary: { ...OPEN_DAY, incomplete: { orders, truncated, unchecked: [] } },
  };
}

// Der Hinweis, in dem der Titel steht.
async function noteWith(title: string): Promise<HTMLElement> {
  const note = (await screen.findByText(title)).closest<HTMLElement>('.note');
  if (note === null) throw new Error(`kein Hinweis zu „${title}“`);
  return note;
}

describe('OwnerOverview: unvollständig gespeicherte Bestellungen', () => {
  it('nennt eine offene Bestellung von heute nur mit Nummer und führt zum Tagesabschluss', async () => {
    const { onShowClosing } = renderOverview(
      dayApi(summaryWith([incompleteOf('0418', '2026-10-06')])),
    );
    const note = await noteWith('Bestellung 0418 ist unvollständig gespeichert');
    expect(note.textContent).toContain('Sie lässt sich im Tagesabschluss beenden.');
    const link = within(note).getByRole('link', { name: 'Tagesabschluss ansehen' });
    expect(link.getAttribute('href')).toBe('/inhaber/tagesabschluss');

    fireEvent.click(link, { button: 0 });
    expect(onShowClosing).toHaveBeenCalledWith(null);
  });

  it('fasst mehrere eines Tages in einem Hinweis zusammen', async () => {
    renderOverview(
      dayApi(summaryWith([incompleteOf('0418', '2026-10-06'), incompleteOf('0420', '2026-10-06')])),
    );
    const note = await noteWith('Bestellungen 0418, 0420 sind unvollständig gespeichert');
    expect(note.textContent).toContain('Sie lassen sich im Tagesabschluss beenden.');
    expect(screen.getAllByRole('link', { name: 'Tagesabschluss ansehen' })).toHaveLength(1);
  });

  it('stellt mehrere Hinweise in eine gemeinsame Live-Region', async () => {
    renderOverview(
      dayApi(summaryWith([incompleteOf('0399', '2026-10-05'), incompleteOf('0418', '2026-10-06')])),
    );
    const first = await noteWith('Bestellung 0399 ist unvollständig gespeichert');
    const second = await noteWith('Bestellung 0418 ist unvollständig gespeichert');
    const region = first.closest('.notes');
    expect(region?.getAttribute('role')).toBe('status');
    expect(second.closest('.notes')).toBe(region);
    expect(first.getAttribute('role')).toBeNull();
  });

  it('führt bei einer Bestellung eines Vortags zum Tagesabschluss dieses Tages', async () => {
    const { onShowClosing } = renderOverview(
      dayApi(summaryWith([incompleteOf('0399', '2026-10-05')])),
    );
    const note = await noteWith('Bestellung 0399 ist unvollständig gespeichert');
    expect(note.textContent).toContain('Sie ist vom Mo., 5.10.');
    const link = within(note).getByRole('link', { name: 'Tagesabschluss Mo., 5.10. ansehen' });
    expect(link.getAttribute('href')).toBe('/inhaber/tagesabschluss/2026-10-05');

    fireEvent.click(link, { button: 0 });
    expect(onShowClosing).toHaveBeenCalledWith('2026-10-05');
  });

  it('nennt eine Vorbestellung für einen späteren Tag ohne Weg, der noch nicht geht', async () => {
    renderOverview(dayApi(summaryWith([incompleteOf('0430', '2026-10-08')])));
    const note = await noteWith('Bestellung 0430 ist unvollständig gespeichert');
    expect(note.textContent).toContain(
      'Sie ist für Do., 8.10. vorbestellt und lässt sich im Tagesabschluss beenden, sobald dieser Tag läuft.',
    );
    expect(within(note).queryByRole('link')).toBeNull();
  });

  it('nennt schon beendete ruhig mit ihrer Anzahl und dem Weg zum Tagesabschluss', async () => {
    const { onShowClosing } = renderOverview(
      dayApi(summaryWith([incompleteOf('0418', '2026-10-06', false)])),
    );
    const note = await noteWith('1 beendete Bestellung heute unvollständig gespeichert');
    expect(note.className).toContain('note--info');
    expect(note.textContent).not.toContain('0418');
    fireEvent.click(within(note).getByRole('link', { name: 'Tagesabschluss ansehen' }), {
      button: 0,
    });
    expect(onShowClosing).toHaveBeenCalledWith(null);
  });

  it('nennt beendete eines Vortags mit dem Tag und führt zu dessen Tagesabschluss', async () => {
    renderOverview(
      dayApi(
        summaryWith([
          incompleteOf('0397', '2026-10-05', false),
          incompleteOf('0398', '2026-10-05', false),
        ]),
      ),
    );
    const note = await noteWith('2 beendete Bestellungen vom Mo., 5.10. unvollständig gespeichert');
    expect(
      within(note)
        .getByRole('link', { name: 'Tagesabschluss Mo., 5.10. ansehen' })
        .getAttribute('href'),
    ).toBe('/inhaber/tagesabschluss/2026-10-05');
  });

  it('sagt bei gekürzter Liste, dass weitere betroffen sein können', async () => {
    renderOverview(dayApi(summaryWith([], true)));
    expect(
      await screen.findByText('Liste gekürzt – es können weitere betroffen sein.'),
    ).toBeDefined();
  });

  it('sagt, wenn sich nicht alles prüfen ließ, zeigt das Geprüfte und führt zum Tagesabschluss', async () => {
    const { onShowClosing } = renderOverview(
      dayApi({
        status: 'ok',
        summary: {
          ...OPEN_DAY,
          incomplete: {
            orders: [incompleteOf('0418', '2026-10-06')],
            truncated: false,
            unchecked: ['day_list'],
          },
        },
      }),
    );
    const note = await noteWith(
      'Unvollständige Bestellungen lassen sich nicht vollständig prüfen.',
    );
    expect(note.textContent).toContain('Offene Bestellungen stehen im Tagesabschluss.');
    expect(note.textContent).not.toContain('gerade');
    expect(await screen.findByText('Bestellung 0418 ist unvollständig gespeichert')).toBeDefined();
    expect(statOf('Bestellungen')).toBe('6');
    fireEvent.click(within(note).getByRole('link', { name: 'Tagesabschluss ansehen' }), {
      button: 0,
    });
    expect(onShowClosing).toHaveBeenCalledWith(null);
  });

  it('zeigt bei gescheitertem Neuladen trotz Verbindung den Stand von wann und lässt neu laden', async () => {
    const api = dayApi(
      { status: 'ok', summary: OPEN_DAY },
      { status: 'failed' },
      summaryWith([incompleteOf('0418', '2026-10-06')]),
    );
    renderOverview(api);
    await screen.findByText('Bestellungen', { selector: 'dt' });

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    const note = await noteWith('Neu laden hat nicht geklappt');
    expect(note.textContent).toContain('Angezeigt ist der Stand von 12:00.');
    expect(statOf('Bestellungen')).toBe('6');

    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    expect(await screen.findByText('Bestellung 0418 ist unvollständig gespeichert')).toBeDefined();
    expect(screen.queryByText('Neu laden hat nicht geklappt')).toBeNull();
    expect(api.calls).toBe(3);
  });

  it('lädt bei Rückkehr in den Tab neu und nennt dann, was dazugekommen ist', async () => {
    const api = dayApi(
      { status: 'ok', summary: OPEN_DAY },
      summaryWith([incompleteOf('0418', '2026-10-06')]),
    );
    renderOverview(api);
    await screen.findByText('Bestellungen', { selector: 'dt' });
    expect(api.calls).toBe(1);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    fireEvent(document, new Event('visibilitychange'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    fireEvent(document, new Event('visibilitychange'));

    expect(await screen.findByText('Bestellung 0418 ist unvollständig gespeichert')).toBeDefined();
    expect(api.calls).toBe(2);
  });
});

describe('OwnerOverview: nicht abgeschlossene Vortage (FA-16-T33)', () => {
  it('nennt den Vortag, sagt, dass der Betrieb weiterläuft, und führt dorthin', async () => {
    const { onShowClosing } = renderOverview(
      dayApi({
        status: 'ok',
        summary: { ...OPEN_DAY, unclosed_earlier: { count: 1, oldest: '2026-10-05' } },
      }),
    );
    const note = await noteWith('Mo., 5.10. ist noch nicht abgeschlossen');
    expect(note.textContent).toContain('Der Betrieb läuft normal weiter.');
    const link = within(note).getByRole('link', { name: 'Mo., 5.10. ansehen' });
    expect(link.getAttribute('href')).toBe('/inhaber/tagesabschluss/2026-10-05');

    fireEvent.click(link, { button: 0 });
    expect(onShowClosing).toHaveBeenCalledWith('2026-10-05');
    const tile = within(screen.getByRole('region', { name: 'Einstellen' })).getByRole('link', {
      name: /^Tagesabschluss/,
    });
    expect(tile.textContent).toContain('Vortag noch offen');
  });

  it('nennt bei mehreren Vortagen die Zahl und führt zum ältesten', async () => {
    renderOverview(
      dayApi({
        status: 'ok',
        summary: { ...OPEN_DAY, unclosed_earlier: { count: 3, oldest: '2026-10-02' } },
      }),
    );
    const note = await noteWith('3 Vortage sind noch nicht abgeschlossen');
    expect(note.textContent).toContain('Der älteste ist Fr., 2.10.');
    expect(
      within(note).getByRole('link', { name: 'Fr., 2.10. ansehen' }).getAttribute('href'),
    ).toBe('/inhaber/tagesabschluss/2026-10-02');
  });

  it('zeigt keinen Hinweis, wenn alle Vortage abgeschlossen sind', async () => {
    renderOverview(dayApi({ status: 'ok', summary: OPEN_DAY }));
    await screen.findByText('Bestellungen', { selector: 'dt' });
    expect(screen.queryByText(/noch nicht abgeschlossen/)).toBeNull();
  });
});

describe('OwnerOverview: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderOverview(dayApi({ status: 'failed' }), { connection: 'offline' });
    expect(
      await screen.findByText(
        'Die Tageszahlen laden ohne Verbindung nicht. Sie kommen, sobald wieder Verbindung da ist.',
      ),
    ).toBeDefined();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderOverview(dayApi({ status: 'failed' }), { connection: 'degraded' });
    expect(
      await screen.findByText(
        'Die Tageszahlen laden gerade nicht: Der Server ist gestört. Sie kommen, sobald er wieder antwortet.',
      ),
    ).toBeDefined();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
