import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { comboRead, FAMILIENKOMBI_COMBO } from './owner-combos.test-support';
import {
  fakeApi,
  fakeMenuApi,
  NOW,
  PIZZATAG_OFFER,
  readOf,
  TZ,
  type Api,
} from './owner-offers.test-support';
import { OwnerOffers } from './OwnerOffers';
import {
  expectLockedWithReason,
  expectReadOnly,
  expectReasonOnlyUnderTitle,
  expectVisibleReason,
  LockedAccess,
  renderLocked,
} from './operator-access.test-support';

// Angebote im Betreiber-Zugriff (ADR 0075): Jede Karte zeigt, was gespeichert ist (Preis, Tage, Bestellarten,
// Gerichte), deshalb öffnet sich kein Blatt. Anlegen, Schalten, Bearbeiten und die Feiertage sind gesperrt mit Grund;
// das Feld für einen neuen Feiertag nimmt nichts an. APIs hereingereicht, Uhr fest, erfundene Testdaten.

const HOLIDAY = {
  id: '55555555-5555-4555-8555-000000000001',
  holiday_date: '2026-12-25',
  label: 'Weihnachten (erfunden)',
};

function lockedApi(): Api {
  const api = fakeApi(readOf([PIZZATAG_OFFER], [], [HOLIDAY]));
  api.getCombos.mockImplementation(() => Promise.resolve(comboRead([FAMILIENKOMBI_COMBO])));
  return api;
}

const WRITES = [
  'setActive',
  'create',
  'update',
  'archive',
  'addHoliday',
  'removeHoliday',
  'createCombo',
  'updateCombo',
] as const;

describe('Angebote im Betreiber-Zugriff', () => {
  it('zeigt Angebote, Kombis und Feiertage; jede Änderung ist gesperrt mit Grund und schickt nichts', async () => {
    const api = lockedApi();
    const onSheetChange = vi.fn();
    renderLocked(
      <WorkHoldsProvider value={createWorkHolds()}>
        <OwnerOffers
          api={api}
          menuApi={fakeMenuApi()}
          connection="online"
          timezone={TZ}
          now={() => NOW}
          onSessionExpired={vi.fn()}
          onSheetChange={onSheetChange}
        />
      </WorkHoldsProvider>,
    );

    await screen.findByRole('heading', { level: 3, name: PIZZATAG_OFFER.name });
    await screen.findByRole('heading', { level: 3, name: FAMILIENKOMBI_COMBO.name });
    expect(await screen.findByText(/Weihnachten \(erfunden\)/)).toBeDefined();
    expectReasonOnlyUnderTitle();

    // Der Name eines Knopfs beginnt mit der Handlung; der Rest (Angebot, Kombi, Tag) steht dahinter.
    const named = (prefix: string, rest = '') =>
      screen.getByRole('button', {
        name: (name) => name.startsWith(prefix) && name.includes(rest),
      });
    const buttons = [
      named('Neues Angebot'),
      named('Ausschalten: ', PIZZATAG_OFFER.name),
      named('Bearbeiten: ', PIZZATAG_OFFER.name),
      named('Kombi anlegen'),
      named(
        FAMILIENKOMBI_COMBO.active ? 'Ausschalten: ' : 'Einschalten: ',
        FAMILIENKOMBI_COMBO.name,
      ),
      named('Bearbeiten: ', FAMILIENKOMBI_COMBO.name),
      named('Entfernen: ', '25.12.2026'),
      named('Feiertag eintragen'),
    ];
    for (const button of buttons) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    expect(document.querySelectorAll('.blocked')).toHaveLength(0);
    for (const field of [screen.getByLabelText('Datum'), screen.getByLabelText(/^Bezeichnung/)]) {
      expectReadOnly(field);
      expectVisibleReason(field);
    }

    expect(onSheetChange).not.toHaveBeenCalledWith(true);
    for (const name of WRITES) expect(api[name]).not.toHaveBeenCalled();
  });

  it('sperrt auch das Entfernen eines nicht lesbaren Angebots mit Grund', async () => {
    const api = fakeApi(
      readOf(
        [PIZZATAG_OFFER],
        [{ offer_id: '44444444-4444-4444-8444-0000000000ff', problem: 'invalid_offer' }],
      ),
    );
    render(
      <WorkHoldsProvider value={createWorkHolds()}>
        <LockedAccess>
          <OwnerOffers
            api={api}
            menuApi={fakeMenuApi()}
            connection="online"
            timezone={TZ}
            now={() => NOW}
            onSessionExpired={vi.fn()}
            onSheetChange={vi.fn()}
          />
        </LockedAccess>
      </WorkHoldsProvider>,
    );

    const row = (await screen.findByText('Nicht lesbares Angebot 1')).closest('li');
    if (row === null) throw new Error('Zeile fehlt');
    const remove = within(row).getByRole('button', { name: /^Entfernen/ });

    expectLockedWithReason(remove);
    fireEvent.click(remove);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.archive).not.toHaveBeenCalled();
  });
});

describe('Angebote im Betreiber-Zugriff: gesperrte Knöpfe', () => {
  it('kündigen kein Blatt an, das nicht aufgeht', async () => {
    renderLocked(
      <WorkHoldsProvider value={createWorkHolds()}>
        <OwnerOffers
          api={lockedApi()}
          menuApi={fakeMenuApi()}
          connection="online"
          timezone={TZ}
          now={() => NOW}
          onSessionExpired={vi.fn()}
          onSheetChange={vi.fn()}
        />
      </WorkHoldsProvider>,
    );
    await screen.findByRole('heading', { level: 3, name: PIZZATAG_OFFER.name });
    await screen.findByRole('heading', { level: 3, name: FAMILIENKOMBI_COMBO.name });

    const locked = screen
      .getAllByRole('button')
      .filter((button) => button.getAttribute('aria-disabled') === 'true');
    expect(locked.length).toBeGreaterThan(0);
    for (const button of locked) expect(button.getAttribute('aria-haspopup')).toBeNull();
  });
});
