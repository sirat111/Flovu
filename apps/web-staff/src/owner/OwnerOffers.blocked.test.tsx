import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordLiveTexts } from '../../test/live-regions';
import { comboApi, comboRead, openNewCombo } from './owner-combos.test-support';
import { fakeApi, press, renderOffers, toastText } from './owner-offers.test-support';

// Ein Tipp auf einen gesperrten Knopf nennt den Grund auch sichtbar als kurze Meldung unten (Prototyp
// shared/inhaber.js), angesagt wird er dabei genau einmal: Die Meldung ist für Vorleser ausgeblendet. Erfundene
// Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';

function shownToast(): HTMLElement | null {
  return document.querySelector('.toast');
}

describe('OwnerOffers: Grund eines gesperrten Knopfs als Meldung', () => {
  it('zeigt den Grund beim Tipp auf „Neues Angebot“ ohne Verbindung und sagt ihn einmal an', async () => {
    const said = recordLiveTexts();
    renderOffers(fakeApi(), { connection: 'offline' });
    fireEvent.click(await screen.findByRole('button', { name: /^Neues Angebot/ }));
    expect(toastText()).toBe(OFFLINE_WHY);
    expect(shownToast()?.closest('[aria-hidden="true"]')).not.toBeNull();
    await waitFor(() => expect(said().filter((text) => text === OFFLINE_WHY)).toHaveLength(1));
  });

  it('zeigt den Grund auch im Blatt, etwa bei „Ein Stück weniger“ bei einem Stück', async () => {
    const said = recordLiveTexts();
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    press(sheet, /^Ein Stück weniger/);
    const why = 'Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.';
    await waitFor(() => expect(said().filter((text) => text === why)).toHaveLength(1));
    expect(toastText()).toBe('Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.');
    expect(
      within(sheet).queryByText('Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.', {
        selector: '.toast',
      }),
    ).toBeNull();
  });
});
