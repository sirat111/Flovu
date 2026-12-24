import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { StaffDevice, StaffPerson } from '@fluvo/schemas';
import type { OwnerStaffApi } from '../api/owner-staff';
import { OwnerStaff } from './OwnerStaff';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  pageReasonDetail,
  renderLocked,
} from './operator-access.test-support';

// Mitarbeiter und Geräte im Betreiber-Zugriff (ADR 0075): Personen (Name, ob eine PIN gesetzt ist) und Geräte stehen
// da; anlegen, PIN setzen, deaktivieren, Gerät einrichten und sperren sind gesperrt und öffnen kein Blatt. API
// hereingereicht, erfundene Testdaten.

const PEOPLE: StaffPerson[] = [
  {
    id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000001',
    display_name: 'Sven (erfunden)',
    role: 'owner',
    active: true,
    has_pin: true,
  },
  {
    id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000002',
    display_name: 'Jana (erfunden)',
    role: 'annahme',
    active: true,
    has_pin: false,
  },
];

const DEVICES: StaffDevice[] = [
  {
    id: '0b0b0b0b-0b0b-4b0b-8b0b-000000000001',
    kind: 'annahme_tablet',
    label: 'Tablet Tresen (erfunden)',
    registered_at: '2026-10-02T08:00:00.000Z',
    revoked_at: null,
    current: false,
  },
];

function staffApi() {
  const writes = {
    createPerson: vi.fn<OwnerStaffApi['createPerson']>(),
    setPin: vi.fn<OwnerStaffApi['setPin']>(),
    deactivate: vi.fn<OwnerStaffApi['deactivate']>(),
    revokeDevice: vi.fn<OwnerStaffApi['revokeDevice']>(),
    registerDevice: vi.fn<OwnerStaffApi['registerDevice']>(),
  };
  const api: OwnerStaffApi = {
    listPeople: () => Promise.resolve({ status: 'ok', people: PEOPLE }),
    listDevices: () => Promise.resolve({ status: 'ok', devices: DEVICES }),
    ...writes,
  };
  return { api, writes };
}

describe('Mitarbeiter und Geräte im Betreiber-Zugriff', () => {
  it('zeigt Personen mit PIN-Stand und Geräte; auch mit allen Befugnissen ist jede Änderung gesperrt und schickt nichts', async () => {
    const { api, writes } = staffApi();
    const onSheetChange = vi.fn();
    renderLocked(
      <OwnerStaff
        api={api}
        connection="online"
        timezone="Europe/Berlin"
        onSessionExpired={vi.fn()}
        onSheetChange={onSheetChange}
      />,
      allPermissionsBut(),
    );

    const people = await screen.findByRole('region', { name: 'Personen' });
    expect(within(people).getByText('Jana (erfunden)')).toBeDefined();
    expect(within(people).getByText('keine PIN')).toBeDefined();
    expect(within(people).getByText(/PIN gesetzt/)).toBeDefined();
    const devices = screen.getByRole('region', { name: 'Geräte' });
    expect(within(devices).getByText('Tablet Tresen (erfunden)')).toBeDefined();
    expectReasonOnlyUnderTitle();
    expect(pageReasonDetail()).toBe('Personen und Geräte kannst du ansehen, aber nicht ändern.');

    const buttons = [
      screen.getByRole('button', { name: /^Person anlegen/ }),
      screen.getByRole('button', { name: /^PIN neu/ }),
      screen.getByRole('button', { name: /^Deaktivieren/ }),
      screen.getByRole('button', { name: /^Gerät einrichten/ }),
      screen.getByRole('button', { name: /^Sperren/ }),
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
