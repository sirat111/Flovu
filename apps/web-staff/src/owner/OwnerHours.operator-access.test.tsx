import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OpeningHoursResponse } from '@fluvo/schemas';
import type { OwnerHoursApi } from '../api/owner-hours';
import { OwnerHours } from './OwnerHours';
import {
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  renderLocked,
} from './operator-access.test-support';

// Öffnungszeiten im Betreiber-Zugriff (ADR 0075): Jede Zeile der Woche zeigt ihre Zeiten, deshalb öffnet sich kein
// Blatt; die Zeilen, „Eintragen“ und „Entfernen“ sind gesperrt mit Grund. API hereingereicht, Uhr fest, erfundene
// Testdaten.

const HOURS: OpeningHoursResponse = {
  business_day_cutoff: '04:00',
  week: [
    {
      weekday: 0,
      windows: [{ id: '77777777-7777-4777-8777-777777777771', open: '12:00', close: '22:00' }],
    },
    { weekday: 1, windows: [] },
  ],
  closures: [
    {
      id: '66666666-6666-4666-8666-666666666661',
      kind: 'feiertag',
      date_from: '2026-12-24',
      date_to: '2026-12-24',
      special_open: null,
      special_close: null,
      created_by_name: 'Jana (erfunden)',
    },
  ],
};

function hoursApi() {
  const writes = {
    setDay: vi.fn<OwnerHoursApi['setDay']>(),
    addClosure: vi.fn<OwnerHoursApi['addClosure']>(),
    removeClosure: vi.fn<OwnerHoursApi['removeClosure']>(),
  };
  const api: OwnerHoursApi = {
    getHours: () => Promise.resolve({ status: 'ok', hours: HOURS }),
    ...writes,
  };
  return { api, writes };
}

describe('Öffnungszeiten im Betreiber-Zugriff', () => {
  it('zeigt Woche und Ausnahmen und sperrt jede Änderung mit Grund, ohne ein Blatt zu öffnen', async () => {
    const { api, writes } = hoursApi();
    const onSheetChange = vi.fn();
    renderLocked(
      <OwnerHours
        api={api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T10:00:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={onSheetChange}
      />,
    );

    const week = await screen.findByRole('list', { name: 'Woche' });
    expect(within(week).getByText('12:00 bis 22:00')).toBeDefined();
    expect(within(week).getAllByText('Ruhetag').length).toBeGreaterThan(0);
    const closures = screen.getByRole('region', { name: 'Urlaub und einzelne Tage' });
    expectReasonOnlyUnderTitle();

    const buttons = [
      ...within(week).getAllByRole('button'),
      within(closures).getByRole('button', { name: /^Eintragen/ }),
      within(closures).getByRole('button', { name: /^Entfernen/ }),
    ];
    for (const button of buttons) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);

    expect(onSheetChange).not.toHaveBeenCalledWith(true);
    for (const write of Object.values(writes)) expect(write).not.toHaveBeenCalled();
  });
});

describe('Öffnungszeiten im Betreiber-Zugriff: gesperrte Knöpfe', () => {
  it('kündigen kein Blatt an, das nicht aufgeht', async () => {
    const { api } = hoursApi();
    renderLocked(
      <OwnerHours
        api={api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T10:00:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />,
    );
    await screen.findByRole('list', { name: 'Woche' });

    const locked = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-disabled') === 'true');
    expect(locked.length).toBeGreaterThan(0);
    for (const button of locked) expect(button.getAttribute('aria-haspopup')).toBeNull();
  });
});
