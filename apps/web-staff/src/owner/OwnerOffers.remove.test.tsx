import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  card,
  fakeApi,
  openEdit,
  PIZZATAG,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  renderOffers,
  SWITCH_OFF,
  text,
  toastText,
  type,
  asInput,
} from './owner-offers.test-support';
import { answer } from './unsaved-question.test-support';

// Ein Angebot entfernen (Prototyp inhaber-angebote, Zustand „Entfernen“): erst nach einer Rückfrage mit den Folgen;
// „Zurück“ und Escape führen ins Formular zurück, ohne Eingaben zu verlieren; ein aktives Angebot lässt sich
// stattdessen ausschalten. Ein Angebot, das sich nicht lesen lässt, ist über seine ID entfernbar. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const PIZZATAG_NAME = 'Pizzatag (erfunden)';
const UNREADABLE = '44444444-4444-4444-8444-000000000077';

async function askRemove(): Promise<HTMLElement> {
  const sheet = await openEdit(PIZZATAG_NAME);
  type(sheet, 'Name', 'Pizzatag geändert (erfunden)');
  press(sheet, 'Angebot entfernen');
  return sheet;
}

describe('OwnerOffers: Entfernen mit Rückfrage', () => {
  it('fragt mit den Folgen nach und setzt den Fokus auf die Frage', async () => {
    renderOffers(fakeApi());
    const sheet = await askRemove();
    const title = within(sheet).getByRole('heading', { name: `${PIZZATAG_NAME} entfernen?` });
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(screen.getByRole('dialog', { name: `${PIZZATAG_NAME} entfernen?` })).toBe(sheet);
    const consequences = within(sheet)
      .getAllByRole('listitem')
      .map((item) => text(item));
    expect(consequences).toEqual([
      'Gilt ab der nächsten Bestellung nicht mehr.',
      'Angenommene Bestellungen behalten ihren Preis.',
      'Ein entferntes Angebot kommt nicht zurück.',
    ]);
    expect(within(sheet).getByText('Nur für eine Weile? Dann lieber ausschalten.')).toBeTruthy();
  });

  it('führt mit „Zurück“ ins Formular zurück, Fokus auf „Angebot entfernen“, Eingaben bleiben', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await askRemove();
    press(sheet, 'Zurück');
    const remove = within(sheet).getByRole('button', { name: 'Angebot entfernen' });
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(asInput(within(sheet).getByLabelText('Name')).value).toBe(
      'Pizzatag geändert (erfunden)',
    );
    expect(api.archive).not.toHaveBeenCalled();
  });

  it('führt mit Escape ebenso ins Formular zurück, nicht aus dem Blatt', async () => {
    renderOffers(fakeApi());
    const sheet = await askRemove();
    fireEvent.keyDown(within(sheet).getByRole('heading', { name: /entfernen\?$/ }), {
      key: 'Escape',
    });
    expect(screen.getByRole('dialog')).toBe(sheet);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Angebot entfernen' }),
      ),
    );
    expect(asInput(within(sheet).getByLabelText('Name')).value).toBe(
      'Pizzatag geändert (erfunden)',
    );
  });

  it('entfernt nach der Bestätigung, lädt neu, meldet es und setzt den Fokus auf „Neues Angebot“', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      readOf(READ.offers.filter((offer) => offer.id !== PIZZATAG)),
    );
    renderOffers(api);
    const sheet = await askRemove();
    press(sheet, 'Angebot entfernen');
    await waitFor(() => expect(api.archive).toHaveBeenCalledWith(PIZZATAG));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neues Angebot' })),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toastText()).toBe(
      `${PIZZATAG_NAME} entfernt. Gilt ab der nächsten Bestellung nicht mehr.`,
    );
    expect(screen.queryByRole('heading', { level: 3, name: PIZZATAG_NAME })).toBeNull();
    expect(api.update).not.toHaveBeenCalled();
  });

  it('schaltet stattdessen aus, schließt das Blatt und setzt den Fokus auf „Bearbeiten“ des Angebots', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await askRemove();
    press(sheet, 'Stattdessen ausschalten');
    // Der geänderte Name ginge mit dem Blatt verloren.
    expect(api.setActive).not.toHaveBeenCalled();
    answer('Verwerfen');
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(PIZZATAG, false));
    expect(api.archive).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.getByRole('button', { name: SWITCH_OFF })).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${PIZZATAG_NAME}` }),
      ),
    );
  });

  it('bietet bei einem ausgeschalteten Angebot kein „Stattdessen ausschalten“', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    press(sheet, 'Angebot entfernen');
    expect(within(sheet).queryByRole('button', { name: 'Stattdessen ausschalten' })).toBeNull();
    expect(within(sheet).queryByText('Nur für eine Weile? Dann lieber ausschalten.')).toBeNull();
  });

  it('schließt bei 404, weil es das Angebot nicht mehr gibt', async () => {
    const api = fakeApi();
    api.archive.mockResolvedValue({ status: 'not_found' });
    renderOffers(api);
    const sheet = await askRemove();
    press(sheet, 'Angebot entfernen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      await screen.findByText('Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.', {
        selector: '.note span',
      }),
    ).toBeTruthy();
  });

  it('bleibt bei unklarem Ausgang in der Rückfrage und sagt, was zu tun ist', async () => {
    const api = fakeApi();
    api.archive.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await askRemove();
    press(sheet, 'Angebot entfernen');
    await waitFor(() =>
      expect(text(sheet.querySelector('[data-focus-key="offer-form-error"]'))).toBe(
        'Keine sichere Antwort vom Server. Die Liste ist neu geladen — bitte prüfen, ob das Angebot noch dasteht.',
      ),
    );
    expect(screen.getByRole('dialog', { name: `${PIZZATAG_NAME} entfernen?` })).toBe(sheet);
    expect(api.getOffers).toHaveBeenCalledTimes(2);
  });

  it('sperrt Entfernen ohne Verbindung mit Grund', async () => {
    const api = fakeApi();
    const { setConnection } = renderOffers(api);
    const sheet = await askRemove();
    setConnection('offline');
    const remove = within(sheet).getByRole('button', { name: /^Angebot entfernen/ });
    expect(remove.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(remove);
    expect(api.archive).not.toHaveBeenCalled();
  });
});

describe('OwnerOffers: nicht lesbares Angebot entfernen', () => {
  it('bietet „Entfernen“ je nicht lesbarem Angebot und entfernt es nach der Rückfrage über seine ID', async () => {
    const api = fakeApi(
      readOf([PIZZATAG_OFFER], [{ offer_id: UNREADABLE, problem: 'invalid_offer' }]),
      readOf([PIZZATAG_OFFER]),
    );
    renderOffers(api);
    await card(PIZZATAG_NAME);
    const trigger = screen.getByRole('button', { name: 'Entfernen: nicht lesbares Angebot 1' });
    fireEvent.click(trigger);
    const sheet = screen.getByRole('dialog', { name: 'Nicht lesbares Angebot 1 entfernen?' });
    expect(within(sheet).getByText('Ein entferntes Angebot kommt nicht zurück.')).toBeTruthy();
    press(sheet, 'Zurück');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    fireEvent.click(trigger);
    press(screen.getByRole('dialog'), 'Angebot entfernen');
    await waitFor(() => expect(api.archive).toHaveBeenCalledWith(UNREADABLE));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(
      screen.queryByRole('button', { name: 'Entfernen: nicht lesbares Angebot 1' }),
    ).toBeNull();
  });
});
