import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OwnerLogEntry, OwnerLogResponse } from '@fluvo/schemas';
import type { OwnerLogApi, OwnerLogRequest, ReadOwnerLogResult } from '../api/owner-log';
import { OwnerLog } from './OwnerLog';

// Der Inhaber sieht im Protokoll, wann der Betreiber in seinem Betrieb war (ADR 0075 Punkt 4, Entscheidung 6): ein
// Filter „Betreiber“ mit allem, was er getan hat, Zeilen für Beginn und Ende mit eigenem Symbol. API
// hereingereicht, Uhr fest, erfundene Testdaten.

const TZ = 'Europe/Berlin';
const NOW = new Date('2026-12-09T12:00:00.000Z');
const OPERATOR = { kind: 'operator', name: null, role: null } as const;

const ENTERED: OwnerLogEntry = {
  id: 'aaaaaaaa-0000-4000-8000-000000000751',
  at: '2026-12-09T10:00:00.000Z',
  area: 'operator_access',
  actor: OPERATOR,
  warning_confirmed: false,
  change: { type: 'operator.entered' },
};
const LEFT: OwnerLogEntry = {
  ...ENTERED,
  id: 'aaaaaaaa-0000-4000-8000-000000000752',
  at: '2026-12-09T10:20:00.000Z',
  change: { type: 'operator.left' },
};

// Was er dazwischen tat, je Zeile in ihrem eigenen Bereich.
const ORDER = { id: 'bbbbbbbb-0000-4000-8000-000000000757', number: '0757' };
const ACTIONS: readonly OwnerLogEntry[] = [
  {
    ...ENTERED,
    id: 'aaaaaaaa-0000-4000-8000-000000000757',
    at: '2026-12-09T10:15:00.000Z',
    area: 'hours_zones',
    change: { type: 'tenant.contact_changed', fields: ['phone'] },
  },
  {
    ...ENTERED,
    id: 'aaaaaaaa-0000-4000-8000-000000000758',
    at: '2026-12-09T10:10:00.000Z',
    area: 'orders',
    change: { type: 'order.acknowledged', order: ORDER },
  },
  {
    ...ENTERED,
    id: 'aaaaaaaa-0000-4000-8000-000000000759',
    at: '2026-12-09T10:05:00.000Z',
    area: 'orders',
    change: { type: 'order.created', order: ORDER, manual_total: false, combos: [] },
  },
];
const NEXT = { at: '2026-12-09T10:00:00.000000Z', id: ENTERED.id };

// Je eine Zeile der übrigen Bereiche mit Zeilen, damit der Filter etwas auszublenden hat.
const JANA = { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' } as const;
const OTHER_AREAS: readonly OwnerLogEntry[] = [
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000753',
    at: '2026-12-09T09:50:00.000Z',
    area: 'orders',
    actor: JANA,
    warning_confirmed: false,
    change: {
      type: 'order.cancelled',
      order: { id: 'bbbbbbbb-0000-4000-8000-000000000753', number: '0753' },
      reason: 'kunde_abgesagt',
    },
  },
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000754',
    at: '2026-12-09T09:40:00.000Z',
    area: 'menu',
    actor: JANA,
    warning_confirmed: false,
    change: { type: 'menu_item.availability_changed', item: 'Cola 0,33 l', available: false },
  },
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000755',
    at: '2026-12-09T09:30:00.000Z',
    area: 'hours_zones',
    actor: JANA,
    warning_confirmed: false,
    change: {
      type: 'closure.added',
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
      special_open: null,
      special_close: null,
    },
  },
  {
    id: 'aaaaaaaa-0000-4000-8000-000000000756',
    at: '2026-12-09T09:20:00.000Z',
    area: 'people',
    actor: JANA,
    warning_confirmed: false,
    change: { type: 'device.revoked', device: 'Theke alt', kind: 'annahme_tablet' },
  },
];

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

function renderLog(logApi: OwnerLogApi) {
  return render(
    <OwnerLog
      api={logApi}
      connection="online"
      timezone={TZ}
      now={() => NOW}
      onSessionExpired={vi.fn()}
      onShowOverview={vi.fn()}
      onShowOrder={vi.fn()}
    />,
  );
}

// Der Platz des Symbols in einer Zeile.
function iconOf(rowText: string): HTMLElement {
  const row = screen.getByText(rowText).closest('.setrow');
  const icon = row?.querySelector('.setrow__ic');
  if (!(icon instanceof HTMLElement)) throw new Error(`no icon for ${rowText}`);
  return icon;
}

describe('OwnerLog with the operator access', () => {
  it('shows start and end with the operator as the one who acted', async () => {
    renderLog(api(ok({ entries: [LEFT, ENTERED], next: null })));
    await screen.findByText('Zugriff auf den Betrieb beendet');

    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual([
      'Zugriff auf den Betrieb beendet11:20 · Betreiber',
      'Zugriff auf den Betrieb begonnen11:00 · Betreiber',
    ]);
    // Nur lesen: Die Zeilen öffnen nichts.
    expect(screen.queryAllByRole('link', { name: /Zugriff auf den Betrieb/ })).toEqual([]);
  });

  it('offers the filter “Betreiber” and shows all he did, whatever the area', async () => {
    const logApi = api(
      ok({ entries: [LEFT, ...OTHER_AREAS], next: null }),
      ok({ entries: [LEFT, ...ACTIONS, ENTERED], next: NEXT }),
      ok({ entries: [], next: null }),
    );
    renderLog(logApi);
    await screen.findByText('Zugriff auf den Betrieb beendet');
    const chips = screen.getByRole('group', { name: 'Bereich wählen' });

    fireEvent.click(within(chips).getByRole('button', { name: 'Betreiber' }));

    await waitFor(() => expect(screen.queryByText(/Cola/)).toBeNull());
    expect(logApi.calls[1]).toEqual({ actor: 'operator' });
    expect(screen.getByText('Zugriff auf den Betrieb begonnen')).toBeTruthy();
    expect(screen.getByText('Bestellung 0757 angelegt')).toBeTruthy();
    expect(screen.getByText('Bestellung 0757 quittiert')).toBeTruthy();
    expect(screen.getByText('Telefon des Restaurants geändert')).toBeTruthy();
    expect(screen.getByText('5 Änderungen. Bereich Betreiber.')).toBeTruthy();
    expect(
      within(chips).getByRole('button', { name: 'Betreiber' }).getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(screen.getByRole('button', { name: 'Mehr laden' }));
    await waitFor(() => expect(logApi.calls).toHaveLength(3));
    expect(logApi.calls[2]).toEqual({ actor: 'operator', before: NEXT });
  });

  // Das Symbol schmückt nur; die Bedeutung trägt der Text. Welches Bild gezeichnet wird, legt das Design-System fest.
  it('marks the rows of the operator access with a decorative symbol and lets the text carry the meaning', async () => {
    renderLog(api(ok({ entries: [LEFT, ENTERED], next: null })));
    await screen.findByText('Zugriff auf den Betrieb beendet');

    for (const text of ['Zugriff auf den Betrieb beendet', 'Zugriff auf den Betrieb begonnen']) {
      const icon = iconOf(text);
      const svgs = [...icon.querySelectorAll('svg')];
      expect(svgs.length, text).toBeGreaterThan(0);
      for (const svg of svgs) expect(svg.getAttribute('aria-hidden'), text).toBe('true');
      expect(icon.textContent, text).toBe('');
      expect(icon.querySelector('title, [aria-label], [role="img"]'), text).toBeNull();

      const item = icon.closest('li');
      if (item === null) throw new Error(`no list item for ${text}`);
      expect(within(item).getByText(text)).toBeTruthy();
    }
  });
});
