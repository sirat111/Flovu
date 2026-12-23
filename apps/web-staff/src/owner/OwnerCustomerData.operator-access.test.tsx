import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { OwnerCustomerDataApi } from '../api/owner-customer-data';
import type { OwnerRetentionApi } from '../api/owner-retention';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerCustomerData } from './OwnerCustomerData';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectReasonOnlyUnderTitle,
  pageReasonDetail,
  LockedAccess,
} from './operator-access.test-support';

// Kundendaten im Betreiber-Zugriff (ADR 0075): Die Löschfristen stehen da. Die Suche ist eine ändernde Anfrage (POST)
// und deshalb gesperrt, ebenso das Ändern der Fristen; ohne Suche gibt es nichts zu löschen. APIs hereingereicht,
// erfundene Testdaten.

function apis() {
  const search = vi.fn<OwnerCustomerDataApi['search']>(() => Promise.resolve({ status: 'failed' }));
  const erase = vi.fn<OwnerCustomerDataApi['erase']>(() => Promise.resolve({ status: 'unclear' }));
  const save = vi.fn<OwnerRetentionApi['save']>(() => Promise.resolve({ status: 'unclear' }));
  const retentionApi: OwnerRetentionApi = {
    read: () =>
      Promise.resolve({
        status: 'ok',
        settings: { customer_entry_months: 24, order_customer_data_months: 18 },
      }),
    save,
  };
  return { api: { search, erase }, retentionApi, search, erase, save };
}

describe('Kundendaten im Betreiber-Zugriff', () => {
  it('zeigt die Löschfristen; Suchen und Ändern sind gesperrt mit Grund und schicken nichts', async () => {
    const all = apis();
    const onSheetChange = vi.fn();
    render(
      <WorkHoldsProvider value={createWorkHolds()}>
        <LockedAccess permissions={allPermissionsBut()}>
          <OwnerCustomerData
            api={all.api}
            retentionApi={all.retentionApi}
            connection="online"
            timezone="Europe/Berlin"
            restaurantName="Pizzeria Beispiel (erfunden)"
            now={() => new Date('2026-10-16T17:42:00.000Z')}
            saveFile={vi.fn()}
            onSessionExpired={vi.fn()}
            onSheetChange={onSheetChange}
          />
        </LockedAccess>
      </WorkHoldsProvider>,
    );

    const retention = await screen.findByRole('region', { name: 'Löschfristen' });
    expect(await within(retention).findByText(/^18 Monate/)).toBeDefined();
    expectReasonOnlyUnderTitle();
    expect(pageReasonDetail()).toBe(
      'Die Löschfristen kannst du ansehen, aber nicht ändern. Die Suche nach Kundendaten ist gesperrt.',
    );
    const field = screen.getByLabelText('Rufnummer');
    fireEvent.change(field, { target: { value: '030 23125 017' } });
    fireEvent.keyDown(field, { key: 'Enter' });

    const buttons = [
      screen.getByRole('button', { name: /^Suchen/ }),
      ...within(retention).getAllByRole('button', { name: /^Ändern/ }),
    ];
    expect(buttons).toHaveLength(3);
    for (const button of buttons) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);

    expect(onSheetChange).not.toHaveBeenCalledWith(true);
    expect(all.search).not.toHaveBeenCalled();
    expect(all.erase).not.toHaveBeenCalled();
    expect(all.save).not.toHaveBeenCalled();
  });
});
