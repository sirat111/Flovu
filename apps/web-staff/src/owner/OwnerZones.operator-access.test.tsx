import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DeliveryZonesResponse } from '@fluvo/schemas';
import type { OwnerZonesApi } from '../api/owner-zones';
import { OwnerZones } from './OwnerZones';
import {
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  renderLocked,
} from './operator-access.test-support';

// Lieferzonen im Betreiber-Zugriff (ADR 0075): Jede Karte zeigt alle gespeicherten Werte, deshalb öffnet sich kein
// Blatt; „Neue Zone“, „Bearbeiten“ und die Abholzeit sind gesperrt mit Grund. API hereingereicht, erfundene Testdaten.

const ZONES: DeliveryZonesResponse = {
  zones: [
    {
      id: '33333333-3333-4333-8333-333333333331',
      name: 'Musterstadt/Nord (erfunden)',
      postal_code: '99901',
      delivery_time_minutes: 30,
      delivery_fee_cents: 250,
      min_order_cents: 1500,
      has_streets: true,
    },
  ],
  incomplete: [],
  pickup_time_minutes: 20,
  delivery_raster_minutes: [15, 30, 45, 60],
  pickup_raster_minutes: [10, 20, 30],
};

function zonesApi() {
  const writes = {
    createZone: vi.fn<OwnerZonesApi['createZone']>(),
    updateZone: vi.fn<OwnerZonesApi['updateZone']>(),
    archiveZone: vi.fn<OwnerZonesApi['archiveZone']>(),
    setPickupTime: vi.fn<OwnerZonesApi['setPickupTime']>(),
  };
  const api: OwnerZonesApi = {
    getZones: () => Promise.resolve({ status: 'ok', zones: ZONES }),
    ...writes,
  };
  return { api, writes };
}

describe('Lieferzonen im Betreiber-Zugriff', () => {
  it('zeigt die Werte der Zone und sperrt jede Änderung mit Grund, ohne ein Blatt zu öffnen', async () => {
    const { api, writes } = zonesApi();
    const onSheetChange = vi.fn();
    renderLocked(
      <OwnerZones
        api={api}
        connection="online"
        timezone="Europe/Berlin"
        onSessionExpired={vi.fn()}
        onSheetChange={onSheetChange}
      />,
    );

    const name = await screen.findByText('Musterstadt/Nord (erfunden)');
    const card = name.closest('li');
    if (card === null) throw new Error('Karte fehlt');
    expect(within(card).getByText('2,50 €')).toBeDefined();
    expect(within(card).getByText('15,00 €')).toBeDefined();
    const pickup = screen.getByRole('group', { name: 'Abhol-Zeit' });
    expectReasonOnlyUnderTitle();

    const buttons = [
      screen.getByRole('button', { name: /^Neue Zone/ }),
      within(card).getByRole('button', { name: /^Bearbeiten/ }),
      ...within(pickup).getAllByRole('button'),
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

describe('Lieferzonen im Betreiber-Zugriff: gesperrte Knöpfe', () => {
  it('kündigen kein Blatt an, das nicht aufgeht', async () => {
    const { api } = zonesApi();
    renderLocked(
      <OwnerZones
        api={api}
        connection="online"
        timezone="Europe/Berlin"
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />,
    );
    await screen.findByText('Musterstadt/Nord (erfunden)');

    const locked = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-disabled') === 'true');
    expect(locked.length).toBeGreaterThan(0);
    for (const button of locked) expect(button.getAttribute('aria-haspopup')).toBeNull();
  });
});
