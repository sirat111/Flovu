import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DeliveryZonesResponse, OperatorPermission } from '@fluvo/schemas';
import type { OwnerZonesApi } from '../api/owner-zones';
import { OwnerZones } from './OwnerZones';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectOpen,
  expectReasonOnlyUnderTitle,
  renderLocked,
} from './operator-access.test-support';

// Lieferzonen und Abholzeit im Betreiber-Zugriff mit der Befugnis `delivery_zones` (ADR 0075): wie beim Inhaber, je
// Handlung eine Anfrage und ein Neuladen; ohne die Befugnis bleibt alles zu. API hereingereicht, erfundene Testdaten.

const ZONE_ID = '33333333-3333-4333-8333-333333333331';
const ZONE_NAME = 'Musterstadt/Nord (erfunden)';
const ZONES: DeliveryZonesResponse = {
  zones: [
    {
      id: ZONE_ID,
      name: ZONE_NAME,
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
  return {
    getZones: vi.fn<OwnerZonesApi['getZones']>(() =>
      Promise.resolve({ status: 'ok', zones: ZONES }),
    ),
    createZone: vi.fn<OwnerZonesApi['createZone']>(() =>
      Promise.resolve({ status: 'ok', zoneId: ZONE_ID }),
    ),
    updateZone: vi.fn<OwnerZonesApi['updateZone']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    archiveZone: vi.fn<OwnerZonesApi['archiveZone']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
    setPickupTime: vi.fn<OwnerZonesApi['setPickupTime']>(() =>
      Promise.resolve({ status: 'ok', changed: true }),
    ),
  };
}
type Api = ReturnType<typeof zonesApi>;
const WRITES = ['createZone', 'updateZone', 'archiveZone', 'setPickupTime'] as const;

function expectOnlyWrite(api: Api, name: (typeof WRITES)[number]): void {
  for (const write of WRITES) expect(api[write]).toHaveBeenCalledTimes(write === name ? 1 : 0);
}

async function shownInAccess(
  api: Api,
  permissions: readonly OperatorPermission[] = ['delivery_zones'],
) {
  const onSessionExpired = vi.fn();
  renderLocked(
    <OwnerZones
      api={api}
      connection="online"
      timezone="Europe/Berlin"
      onSessionExpired={onSessionExpired}
      onSheetChange={vi.fn()}
    />,
    permissions,
  );
  await screen.findByText(ZONE_NAME);
  return { onSessionExpired };
}

const edit = () => screen.getByRole('button', { name: `Bearbeiten: ${ZONE_NAME}` });
function openEdit(): HTMLElement {
  fireEvent.click(edit());
  return screen.getByRole('dialog', { name: ZONE_NAME });
}
const type = (scope: HTMLElement, label: string, value: string) =>
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
const press = (scope: HTMLElement, name: string) =>
  fireEvent.click(within(scope).getByRole('button', { name }));

describe('Lieferzonen mit der Befugnis', () => {
  it('tragen keinen Sperrgrund; die Knöpfe sind frei und kündigen ihr Blatt an', async () => {
    await shownInAccess(zonesApi());

    expectOpen();
    for (const button of [
      screen.getByRole('button', { name: 'Neue Zone' }),
      edit(),
      ...within(screen.getByRole('group', { name: 'Abhol-Zeit' })).getAllByRole('button'),
    ]) {
      expect(button.getAttribute('aria-disabled')).toBeNull();
    }
    expect(edit().getAttribute('aria-haspopup')).toBe('dialog');
  });

  it('ändern eine Zone in einem Blatt ohne Sperrgrund, mit einer Anfrage und einem Neuladen', async () => {
    const api = zonesApi();
    await shownInAccess(api);
    const sheet = openEdit();
    expectOpen(sheet);

    type(sheet, 'Liefergebühr in €', '3,00');
    press(sheet, 'Speichern');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.updateZone).toHaveBeenCalledWith(ZONE_ID, { delivery_fee_cents: 300 });
    expectOnlyWrite(api, 'updateZone');
    expect(api.getZones).toHaveBeenCalledTimes(2);
  });

  it('legen eine Zone an', async () => {
    const api = zonesApi();
    await shownInAccess(api);
    fireEvent.click(screen.getByRole('button', { name: 'Neue Zone' }));
    const sheet = screen.getByRole('dialog', { name: 'Neue Zone' });
    expectOpen(sheet);

    type(sheet, 'Name', 'Musterstadt/Süd (erfunden)');
    type(sheet, 'PLZ', '99902');
    type(sheet, 'Liefergebühr in €', '2,00');
    type(sheet, 'Mindestbestellwert in €', '12,00');
    press(sheet, 'Anlegen');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectOnlyWrite(api, 'createZone');
  });

  it('entfernen eine Zone nach der Rückfrage', async () => {
    const api = zonesApi();
    await shownInAccess(api);
    press(openEdit(), 'Zone entfernen');
    const ask = screen.getByRole('dialog', { name: `${ZONE_NAME} entfernen?` });
    expectOpen(ask);

    press(ask, 'Zone entfernen');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectOnlyWrite(api, 'archiveZone');
  });

  it('ändern die Abholzeit mit einer Anfrage und einem Neuladen', async () => {
    const api = zonesApi();
    await shownInAccess(api);

    press(screen.getByRole('group', { name: 'Abhol-Zeit' }), '30 Min');

    await waitFor(() => expect(api.getZones).toHaveBeenCalledTimes(2));
    expect(api.setPickupTime).toHaveBeenCalledWith(30);
    expectOnlyWrite(api, 'setPickupTime');
  });
});

describe('Lieferzonen ohne die Befugnis', () => {
  it('bleiben ganz gesperrt, auch wenn alle anderen Befugnisse da sind', async () => {
    const api = zonesApi();
    await shownInAccess(api, allPermissionsBut('delivery_zones'));

    expectReasonOnlyUnderTitle();
    for (const button of [
      screen.getByRole('button', { name: /^Neue Zone/ }),
      screen.getByRole('button', { name: /^Bearbeiten/ }),
      ...within(screen.getByRole('group', { name: 'Abhol-Zeit' })).getAllByRole('button'),
    ]) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    for (const write of WRITES) expect(api[write]).not.toHaveBeenCalled();
  });
});

describe('Lieferzonen mit der Befugnis: Abbruch mitten in der Eingabe', () => {
  it('zeigen eine Ablehnung des Servers im Blatt als Meldung; die Eingabe bleibt stehen', async () => {
    const api = zonesApi();
    api.updateZone.mockImplementation(() => Promise.resolve({ status: 'forbidden' }));
    await shownInAccess(api);
    const sheet = openEdit();
    type(sheet, 'Liefergebühr in €', '3,00');

    press(sheet, 'Speichern');

    const alert = await within(sheet).findByRole('alert');
    expect(alert.textContent).toBe('Das darfst du nicht.');
    expect(within(sheet).getByDisplayValue('3,00')).toBeDefined();
    expect(api.updateZone).toHaveBeenCalledTimes(1);
  });

  it('melden das Ende des Zugriffs', async () => {
    const api = zonesApi();
    api.updateZone.mockImplementation(() => Promise.resolve({ status: 'session_expired' }));
    const { onSessionExpired } = await shownInAccess(api);
    const sheet = openEdit();
    type(sheet, 'Liefergebühr in €', '3,00');

    press(sheet, 'Speichern');

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
    expectOnlyWrite(api, 'updateZone');
  });
});
