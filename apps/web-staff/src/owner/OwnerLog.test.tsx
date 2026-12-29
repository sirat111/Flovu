import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerLogEntry, OwnerLogResponse } from '@fluvo/schemas';
import type { OwnerLogApi, OwnerLogRequest, ReadOwnerLogResult } from '../api/owner-log';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { formatBusinessDay } from '../orders/format';
import { recordLiveTexts } from '../../test/live-regions';
import { OwnerLog } from './OwnerLog';

// Protokoll des Inhabers (Prototyp inhaber-protokoll): nur lesen, nach Tag gruppiert, nach Bereich filterbar, ältere
// Änderungen über „Mehr laden“. Je Zeile was, Uhrzeit, Person und „mit Warnung“. API hereingereicht, Uhr fest,
// erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-10-16T17:42:00.000Z');

function entry(
  n: number,
  at: string,
  change: OwnerLogEntry['change'],
  extra: Partial<OwnerLogEntry> = {},
): OwnerLogEntry {
  const area = change.type.startsWith('order')
    ? 'orders'
    : change.type.startsWith('menu')
      ? 'menu'
      : change.type.startsWith('device')
        ? 'people'
        : 'hours_zones';
  return {
    id: `aaaaaaaa-0000-4000-8000-00000000000${n}`,
    at,
    area,
    actor: { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    warning_confirmed: false,
    change,
    ...extra,
  };
}

const COLA = entry(1, '2026-10-16T17:12:00.000Z', {
  type: 'menu_item.availability_changed',
  item: 'Cola 0,33 l',
  available: false,
});
const HOLIDAY = entry(2, '2026-10-16T15:05:00.000Z', {
  type: 'closure.added',
  kind: 'feiertag',
  date_from: '2026-12-24',
  date_to: '2026-12-24',
  special_open: null,
  special_close: null,
});
const TAX = entry(
  3,
  '2026-10-15T08:58:00.000Z',
  { type: 'menu_item.tax_rate_changed', item: 'Cola', from: 'reduced', to: 'standard' },
  {
    actor: { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
    warning_confirmed: true,
  },
);
const TABLET = entry(
  4,
  '2026-10-14T07:30:00.000Z',
  { type: 'device.revoked', device: 'Theke alt', kind: 'annahme_tablet' },
  { actor: { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' } },
);
const ORDER_ID = 'bbbbbbbb-0000-4000-8000-000000000002';
const STORNO = entry(5, '2026-10-16T17:34:00.000Z', {
  type: 'order.cancelled',
  order: { id: ORDER_ID, number: '0412' },
  reason: 'kunde_abgesagt',
});
const CURSOR = { at: '2026-10-15T08:58:00.000123Z', id: TAX.id };

function api(...answers: ReadOwnerLogResult[]): OwnerLogApi & { calls: OwnerLogRequest[] } {
  const calls: OwnerLogRequest[] = [];
  return {
    calls,
    readLog(request) {
      const answer = answers[Math.min(calls.length, answers.length - 1)];
      calls.push(request);
      return Promise.resolve(answer ?? { status: 'failed' });
    },
  };
}

const ok = (page: OwnerLogResponse): ReadOwnerLogResult => ({ status: 'ok', page });

function renderLog(logApi: OwnerLogApi, connection: ConnectionStatus = 'online') {
  const onSessionExpired = vi.fn();
  const onShowOverview = vi.fn();
  const onShowOrder = vi.fn();
  const view = render(
    <OwnerLog
      api={logApi}
      connection={connection}
      timezone={TZ}
      now={() => NOW}
      onSessionExpired={onSessionExpired}
      onShowOverview={onShowOverview}
      onShowOrder={onShowOrder}
    />,
  );
  return { onSessionExpired, onShowOverview, onShowOrder, view };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('OwnerLog', () => {
  it('sets the focus on the heading and leads back to the overview', () => {
    const { onShowOverview } = renderLog(api(ok({ entries: [], next: null })));
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 1, name: 'Protokoll' }),
    );
    const back = screen.getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe('/inhaber');
    fireEvent.click(back, { button: 0 });
    expect(onShowOverview).toHaveBeenCalledTimes(1);
  });

  it('groups the changes by day, newest first, with time, person and the warning', async () => {
    renderLog(api(ok({ entries: [COLA, HOLIDAY, TAX, TABLET], next: null })));
    await screen.findByText('Cola 0,33 l auf „momentan aus“ gestellt');

    const days = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(days).toEqual([
      formatBusinessDay('2026-10-16'),
      formatBusinessDay('2026-10-15'),
      formatBusinessDay('2026-10-14'),
    ]);
    const firstDay = screen.getAllByRole('list')[0] as HTMLElement;
    expect(
      within(firstDay)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      'Cola 0,33 l auf „momentan aus“ gestellt19:12 · Jana (erfunden)',
      `${formatBusinessDay('2026-12-24')} als Feiertag eingetragen17:05 · Jana (erfunden)`,
    ]);
    const tax = screen.getByText('Steuersatz von Cola geändert: 7 % auf 19 %').closest('li');
    expect(tax?.textContent).toContain('10:58 · Sven (erfunden) · mit Warnung');
    expect(screen.getByText('Annahme-Tablet „Theke alt“ gesperrt')).toBeTruthy();
    // Nur lesen: keine Knöpfe in den Zeilen.
    expect(within(firstDay).queryAllByRole('button')).toEqual([]);
  });

  it('filters by area and says when an area has nothing', async () => {
    const logApi = api(
      ok({ entries: [COLA, TABLET], next: null }),
      ok({ entries: [TABLET], next: null }),
      ok({ entries: [], next: null }),
    );
    renderLog(logApi);
    await screen.findByText('Cola 0,33 l auf „momentan aus“ gestellt');
    const chips = screen.getByRole('group', { name: 'Bereich wählen' });
    expect(
      within(chips)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'Alles',
      'Bestellungen',
      'Speisekarte',
      'Zeiten und Zonen',
      'KI und Stopp',
      'Tagesabschluss',
      'Personen und Geräte',
      'Betreiber',
    ]);
    expect(within(chips).getByRole('button', { name: 'Alles' }).getAttribute('aria-pressed')).toBe(
      'true',
    );

    fireEvent.click(within(chips).getByRole('button', { name: 'Personen und Geräte' }));
    await waitFor(() => expect(screen.queryByText(/Cola/)).toBeNull());
    expect(screen.getByText('Annahme-Tablet „Theke alt“ gesperrt')).toBeTruthy();
    expect(logApi.calls[1]).toEqual({ area: 'people' });
    // Zahl zuerst, dann der Bereich.
    expect(
      screen.getByText('1 Änderung. Bereich Personen und Geräte.').closest('[role="status"]'),
    ).not.toBeNull();
    expect(
      within(chips)
        .getByRole('button', { name: 'Personen und Geräte' })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(within(chips).getByRole('button', { name: 'KI und Stopp' }));
    expect(await screen.findByText('In diesem Bereich steht nichts.')).toBeTruthy();
    expect(logApi.calls[2]).toEqual({ area: 'ki_stop' });
    expect(screen.getByText('0 Änderungen. Bereich KI und Stopp.')).toBeTruthy();
  });

  it('opens an order from its row to read it; other rows stay plain', async () => {
    const { onShowOrder } = renderLog(api(ok({ entries: [STORNO, COLA], next: null })));
    const link = await screen.findByRole('link', {
      name: /Bestellung 0412 storniert: Kunde hat abgesagt/,
    });
    expect(link.getAttribute('href')).toBe(`/inhaber/protokoll/bestellung/${ORDER_ID}`);
    expect(link.textContent).toContain('19:34 · Jana (erfunden)');
    fireEvent.click(link, { button: 0 });
    expect(onShowOrder).toHaveBeenCalledWith(ORDER_ID);
    // Die Pflege-Zeile öffnet nichts.
    const cola = screen.getByText('Cola 0,33 l auf „momentan aus“ gestellt').closest('li');
    expect(cola?.querySelector('a')).toBeNull();
  });

  it('shows only the orders in their own area', async () => {
    const logApi = api(
      ok({ entries: [STORNO, COLA], next: null }),
      ok({ entries: [STORNO], next: null }),
    );
    renderLog(logApi);
    await screen.findByText('Cola 0,33 l auf „momentan aus“ gestellt');
    const chips = screen.getByRole('group', { name: 'Bereich wählen' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Bestellungen' }));
    await waitFor(() => expect(screen.queryByText(/Cola/)).toBeNull());
    expect(logApi.calls[1]).toEqual({ area: 'orders' });
    expect(screen.getByText('1 Änderung. Bereich Bestellungen.')).toBeTruthy();
  });

  it('comes back from an order with the chosen area and the focus on its row', async () => {
    const logApi = api(ok({ entries: [STORNO], next: null }));
    const onAreaChange = vi.fn();
    const onReturnFocusDone = vi.fn();
    render(
      <OwnerLog
        api={logApi}
        connection="online"
        timezone={TZ}
        now={() => NOW}
        onSessionExpired={vi.fn()}
        onShowOrder={vi.fn()}
        initialArea="orders"
        onAreaChange={onAreaChange}
        returnToOrderId={ORDER_ID}
        onReturnFocusDone={onReturnFocusDone}
      />,
    );
    const link = await screen.findByRole('link', { name: /Bestellung 0412 storniert/ });
    expect(logApi.calls[0]).toEqual({ area: 'orders' });
    const chips = screen.getByRole('group', { name: 'Bereich wählen' });
    expect(
      within(chips).getByRole('button', { name: 'Bestellungen' }).getAttribute('aria-pressed'),
    ).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(link));
    expect(onReturnFocusDone).toHaveBeenCalledTimes(1);

    fireEvent.click(within(chips).getByRole('button', { name: 'Alles' }));
    expect(onAreaChange).toHaveBeenCalledWith('all');
  });

  it('uses up the way back also when the first load fails; a later load does not jump to the row', async () => {
    const onReturnFocusDone = vi.fn();
    render(
      <OwnerLog
        api={api({ status: 'failed' }, ok({ entries: [STORNO], next: null }))}
        connection="online"
        timezone={TZ}
        now={() => NOW}
        onSessionExpired={vi.fn()}
        onShowOrder={vi.fn()}
        returnToOrderId={ORDER_ID}
        onReturnFocusDone={onReturnFocusDone}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    expect(onReturnFocusDone).toHaveBeenCalledTimes(1);
    const link = await screen.findByRole('link', { name: /Bestellung 0412 storniert/ });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Änderungen' }),
      ),
    );
    expect(document.activeElement).not.toBe(link);
  });

  it('puts the focus on the list heading when the order is no longer in the list', async () => {
    render(
      <OwnerLog
        api={api(ok({ entries: [COLA], next: null }))}
        connection="online"
        timezone={TZ}
        now={() => NOW}
        onSessionExpired={vi.fn()}
        onShowOrder={vi.fn()}
        returnToOrderId={ORDER_ID}
      />,
    );
    await screen.findByText('Cola 0,33 l auf „momentan aus“ gestellt');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('heading', { level: 2, name: 'Änderungen' }),
      ),
    );
  });

  it('says when nothing has been changed yet', async () => {
    renderLog(api(ok({ entries: [], next: null })));
    expect(await screen.findByText('Noch nichts geändert.')).toBeTruthy();
    // Beim Öffnen wird nichts angesagt: Die Überschrift hat den Fokus.
    expect(screen.queryByText(/Änderungen\. Bereich/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mehr laden' })).toBeNull();
  });

  it('loads older changes with the cursor and appends them', async () => {
    const logApi = api(
      ok({ entries: [COLA, HOLIDAY, TAX], next: CURSOR }),
      ok({ entries: [TABLET], next: null }),
    );
    renderLog(logApi);
    const more = await screen.findByRole('button', { name: 'Mehr laden' });

    fireEvent.click(more);
    await screen.findByText('Annahme-Tablet „Theke alt“ gesperrt');
    expect(logApi.calls[1]).toEqual({ before: CURSOR });
    expect(screen.getByText('Cola 0,33 l auf „momentan aus“ gestellt')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Mehr laden' })).toBeNull();
    expect(
      screen.getByText('1 ältere Änderung geladen.').closest('[role="status"]'),
    ).not.toBeNull();
    // Der Knopf ist weg: Der Fokus landet auf der Überschrift der Liste, nicht im Leeren.
    expect(document.activeElement).toBe(
      screen.getByRole('heading', { level: 2, name: 'Änderungen' }),
    );
  });

  it('keeps the focus on “Mehr laden” while there is still more', async () => {
    const logApi = api(
      ok({ entries: [COLA], next: CURSOR }),
      ok({ entries: [HOLIDAY], next: CURSOR }),
    );
    renderLog(logApi);
    const more = await screen.findByRole('button', { name: 'Mehr laden' });
    more.focus();
    fireEvent.click(more);
    await screen.findByText(`${formatBusinessDay('2026-12-24')} als Feiertag eingetragen`);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Mehr laden' }));
  });

  it('shows a failure with “Erneut versuchen” instead of an empty page', async () => {
    const logApi = api({ status: 'failed' }, ok({ entries: [COLA], next: null }));
    renderLog(logApi);
    expect(await screen.findByText('Das Protokoll lädt gerade nicht.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByText('Cola 0,33 l auf „momentan aus“ gestellt');
  });

  it('says offline that the log comes with the connection', async () => {
    renderLog(api({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Das Protokoll lädt ohne Verbindung nicht. Es kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('leads to the sign-in when the session has expired', async () => {
    const { onSessionExpired } = renderLog(api({ status: 'session_expired' }));
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });
});

// Ein Tipp auf einen gesperrten Knopf nennt den Grund auch sichtbar als kurze Meldung, für Vorleser ausgeblendet.
describe('OwnerLog: Grund eines gesperrten Knopfs als Meldung', () => {
  it('zeigt den Grund beim Tipp auf „Mehr laden“ ohne Verbindung', async () => {
    renderLog(api(ok({ entries: [COLA], next: CURSOR })), 'offline');
    const more = await screen.findByRole('button', { name: /^Mehr laden/ });
    fireEvent.click(more);
    const toast = document.querySelector('.toast');
    expect(toast?.textContent).toMatch(/Verbindung/);
    expect(toast?.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

describe('OwnerLog: Sperrgrund bei „Mehr laden“', () => {
  it('sagt den Grund bei jedem Tipp genau einmal an', async () => {
    const said = recordLiveTexts();
    renderLog(api(ok({ entries: [COLA], next: CURSOR })), 'offline');
    const more = await screen.findByRole('button', { name: /^Mehr laden/ });
    fireEvent.click(more);
    const why = document.querySelector('.toast')?.textContent ?? '';
    expect(why).toMatch(/Verbindung/);
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(1));
    fireEvent.click(more);
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(2));
  });

  it('sagt den Grund auch an, wenn während des Ladens die Verbindung weggeht', async () => {
    const said = recordLiveTexts();
    let release: (result: ReadOwnerLogResult) => void = () => undefined;
    const pending = new Promise<ReadOwnerLogResult>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    const logApi: OwnerLogApi = {
      readLog() {
        calls += 1;
        return calls === 1 ? Promise.resolve(ok({ entries: [COLA], next: CURSOR })) : pending;
      },
    };
    const props = {
      api: logApi,
      timezone: TZ,
      now: () => NOW,
      onSessionExpired: vi.fn(),
      onShowOverview: vi.fn(),
      onShowOrder: vi.fn(),
    };
    const view = render(<OwnerLog {...props} connection="online" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Mehr laden' }));
    view.rerender(<OwnerLog {...props} connection="offline" />);
    fireEvent.click(screen.getByRole('button', { name: /^Mehr laden/ }));
    const why = document.querySelector('.toast')?.textContent ?? '';
    expect(why).toMatch(/Verbindung/);
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(1));
    release(ok({ entries: [], next: null }));
  });
});

describe('OwnerLog: Laden bei Ausfall nennt die Ursache', () => {
  it('sagt ohne Verbindung, dass es mit der Verbindung kommt', async () => {
    renderLog(api({ status: 'failed' }), 'offline');
    expect(
      await screen.findByText(
        'Das Protokoll lädt ohne Verbindung nicht. Es kommt, sobald wieder Verbindung da ist.',
      ),
    ).toBeTruthy();
  });

  it('nennt bei gestörtem Server den Server und nicht die Verbindung', async () => {
    renderLog(api({ status: 'failed' }), 'degraded');
    expect(
      await screen.findByText(
        'Das Protokoll lädt gerade nicht: Der Server ist gestört. Es kommt, sobald er wieder antwortet.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });
});
