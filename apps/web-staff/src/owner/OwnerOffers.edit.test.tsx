import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  dish,
  fakeApi,
  group,
  LARGE,
  NUDELTAG,
  openEdit,
  PIZZATAG,
  press,
  READ,
  READ_PIZZATAG_OFF,
  renderOffers,
  SCHNITZELTAG,
  search,
  sheetSaid,
  SMALL,
  text,
  toastText,
  type,
  asInput,
} from './owner-offers.test-support';

// Ein Angebot ändern (Prototyp inhaber-angebote, Zustände „Bearbeiten“ und „Nicht günstiger“): Name, Preis, Tage,
// Bestellarten, Ausnahmen bzw. Gerichte. Art der Auswahl, Kategorie und Größe stehen fest. Die App schickt nur, was sich
// geändert hat, und Gerichte als Zugänge und Abgänge. An/aus wirkt sofort über den Schalter. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const PIZZATAG_NAME = 'Pizzatag (erfunden)';
const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);

async function savedPatch(api: ReturnType<typeof fakeApi>, sheet: HTMLElement) {
  press(sheet, 'Speichern');
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
  return api.update.mock.calls[0];
}

describe('OwnerOffers: Bearbeiten öffnen', () => {
  it('öffnet mit den gespeicherten Werten und dem Fokus auf „Zurück“', async () => {
    const { onSheetChange } = renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: 'Zurück' })),
    );
    expect(onSheetChange).toHaveBeenLastCalledWith(true);
    expect(asInput(within(sheet).getByLabelText('Name')).value).toBe(PIZZATAG_NAME);
    expect(asInput(within(sheet).getByLabelText('Preis je Gericht in €')).value).toBe('6,00');
    const pressed = (name: string) =>
      within(sheet).getByRole('button', { name }).getAttribute('aria-pressed');
    expect(pressed('Montag')).toBe('true');
    expect(pressed('Dienstag')).toBe('false');
    expect(pressed('Mitnehmen')).toBe('true');
  });

  it('zeigt Art, Kategorie und Größe fest, ohne sie wählen zu lassen', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    expect(within(sheet).queryByRole('radiogroup')).toBeNull();
    expect(within(sheet).getByText('Ganze Kategorie')).toBeTruthy();
    expect(within(sheet).getByText('beim Anlegen gewählt, bleibt so')).toBeTruthy();
    const term = (label: string) =>
      text(within(sheet).getByText(label, { selector: 'dt' }).nextElementSibling);
    expect(term('Kategorie')).toBe('Pizza');
    expect(term('Größe')).toBe('28 cm');
    expect(
      within(sheet).getByText('Kategorie und Größe lassen sich nach dem Anlegen nicht ändern.'),
    ).toBeTruthy();
  });

  it('nennt bei einer Kategorie ohne Größe „keine“', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit('Familientag (erfunden)');
    expect(text(within(sheet).getByText('Größe', { selector: 'dt' }).nextElementSibling)).toBe(
      'keine',
    );
  });

  it('zeigt die Ausnahmen nach Nummer mit „Wieder aufnehmen“', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    const excepted = await within(sheet).findByRole('list', { name: 'Ausnahmen · 2' });
    expect(
      within(excepted)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual([
      'Wieder aufnehmen: Nr. 10 · Pizza Rustica',
      'Wieder aufnehmen: Nr. 21 · Pizza Tonno',
    ]);
  });

  it('zeigt die Warnung des Servers für den gespeicherten Stand und rechnet bei neuem Preis nichts nach', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit('Nudeltag (erfunden)');
    const note = within(sheet).getByText('Wirkt für Nr. 127 nicht').closest('.note');
    expect(text(note)).toContain('Dort ist die Karte nicht teurer als 8,90 €.');
    expect(text(note)).toContain('gespeicherten Stand');
    type(sheet, 'Preis je Gericht in €', '5,00');
    expect(within(sheet).getByText('Wirkt für Nr. 127 nicht')).toBeTruthy();
  });

  it('schließt mit „Zurück“ und gibt den Fokus an „Bearbeiten“ des Angebots zurück', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Zurück');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${PIZZATAG_NAME}` }),
      ),
    );
  });
});

describe('OwnerOffers: Ändern schickt einen Patch', () => {
  it('sperrt „Speichern“ mit Grund, solange nichts geändert ist, auch nach Hin und Zurück', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    const save = within(sheet).getByRole('button', { name: /^Speichern/ });
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(text(save)).toContain('Gesperrt. Noch nichts geändert.');
    press(sheet, 'Dienstag');
    expect(save.getAttribute('aria-disabled')).toBeNull();
    press(sheet, 'Dienstag');
    expect(save.getAttribute('aria-disabled')).toBe('true');
    press(sheet, /^Speichern/);
    await waitFor(() => expect(sheetSaid()).toBe('Noch nichts geändert.'));
    expect(api.update).not.toHaveBeenCalled();
  });

  it('schickt nur den Namen', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Name', '  Pizzatag neu (erfunden) ');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      { name: 'Pizzatag neu (erfunden)', idempotency_key: KEY },
    ]);
  });

  it('schickt nur den Preis in Cent', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5.5');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      { price_cents: 550, idempotency_key: KEY },
    ]);
  });

  it('schickt nur die Wochentage, in der Reihenfolge 0 = Sonntag', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Samstag');
    press(sheet, 'Sonntag');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      { weekdays: [0, 1, 6], idempotency_key: KEY },
    ]);
  });

  it('schaltet mit „Jeden Tag“ alle sieben Tage und schickt sie', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Jeden Tag, schaltet alle sieben Tage');
    expect(
      within(sheet)
        .getByRole('button', { name: 'Jeden Tag, schaltet alle sieben Tage' })
        .getAttribute('aria-pressed'),
    ).toBe('true');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      { weekdays: [0, 1, 2, 3, 4, 5, 6], idempotency_key: KEY },
    ]);
  });

  it('nimmt mit „Jeden Tag“ bei allen sieben alle wieder heraus', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit('Familientag (erfunden)');
    press(sheet, 'Jeden Tag, schaltet alle sieben Tage');
    for (const day of ['Montag', 'Sonntag']) {
      expect(within(sheet).getByRole('button', { name: day }).getAttribute('aria-pressed')).toBe(
        'false',
      );
    }
  });

  it('schickt nur die Bestellarten', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Lieferung');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      { order_types: ['pickup', 'takeaway'], idempotency_key: KEY },
    ]);
  });

  it('schickt Ausnahmen als Zugänge und Abgänge', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    await within(sheet).findByRole('list', { name: 'Gerichte der Kategorie' });
    press(sheet, 'Wieder aufnehmen: Nr. 10 · Pizza Rustica');
    press(sheet, 'Ausnehmen: Nr. 23 · Pizza Funghi');
    expect(await savedPatch(api, sheet)).toEqual([
      PIZZATAG,
      {
        add_excluded_item_ids: [dish('23')],
        remove_excluded_item_ids: [dish('10')],
        idempotency_key: KEY,
      },
    ]);
  });

  it('schickt einzelne Gerichte als Zugänge und Abgänge, nicht die volle Menge', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit('Nudeltag (erfunden)');
    const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 4' });
    press(chosen, 'Entfernen: Nr. 133 · Penne Arrabbiata');
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    press(group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art'), 'klein');
    expect(await savedPatch(api, sheet)).toEqual([
      NUDELTAG,
      {
        add_items: [{ item_id: dish('61'), size_id: SMALL }],
        remove_items: [{ item_id: dish('133'), size_id: null }],
        idempotency_key: KEY,
      },
    ]);
  });

  it('schickt den Wechsel von bestimmten Größen zu „Jede Größe“ als Zugang und Abgänge', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    const sizes = await waitFor(() => group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art'));
    expect(within(sizes).getByRole('button', { name: 'klein' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    press(sizes, 'Jede Größe');
    expect(await savedPatch(api, sheet)).toEqual([
      SCHNITZELTAG,
      {
        add_items: [{ item_id: dish('61'), size_id: null }],
        remove_items: [
          { item_id: dish('61'), size_id: SMALL },
          { item_id: dish('61'), size_id: LARGE },
        ],
        idempotency_key: KEY,
      },
    ]);
  });

  it('verlangt auch beim Ändern mindestens ein Gericht', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 2' });
    press(chosen, 'Entfernen: Nr. 61 · Schnitzel Wiener Art');
    press(sheet, 'Entfernen: Kinderschnitzel');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(within(sheet).getByText('Bitte mindestens ein Gericht wählen.')).toBeTruthy(),
    );
    expect(api.update).not.toHaveBeenCalled();
  });
});

describe('OwnerOffers: nach dem Speichern', () => {
  it('schließt, lädt die Liste, meldet es und setzt den Fokus auf „Bearbeiten“', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${PIZZATAG_NAME}` }),
      ),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(toastText()).toBe(
      `${PIZZATAG_NAME} gespeichert. Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.`,
    );
  });

  it('sagt ehrlich, wenn der Server nichts geändert hat', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'ok', changed: false });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(toastText()).toBe('Nichts geändert.'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('nimmt für die nächste Änderung einen neuen Schlüssel', async () => {
    const api = fakeApi();
    const view = renderOffers(api);
    let sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Ein anderes Gerät hat den alten Preis wieder gespeichert.
    api.getOffers.mockResolvedValue({ status: 'ok', offers: READ });
    view.reconnect();
    await waitFor(() =>
      expect(
        text(screen.getByRole('heading', { level: 3, name: PIZZATAG_NAME }).closest('li')),
      ).toContain('6,00'),
    );
    sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[0]?.[1].idempotency_key).not.toBe(
      api.update.mock.calls[1]?.[1].idempotency_key,
    );
  });
});

describe('OwnerOffers: an und aus im Blatt', () => {
  it('schaltet sofort über den Schalt-Weg, ohne Speichern, und behält den Fokus im Blatt', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      { status: 'ok', offers: READ_PIZZATAG_OFF },
    );
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    expect(within(sheet).getByText('Wirkt sofort, ohne Speichern.')).toBeTruthy();
    expect(text(within(sheet).getByText(/Das Angebot ist/))).toBe('Das Angebot ist an.');
    const toggle = press(sheet, 'Ausschalten');
    await waitFor(() => expect(api.setActive).toHaveBeenCalledWith(PIZZATAG, false));
    await waitFor(() =>
      expect(text(within(sheet).getByText(/Das Angebot ist/))).toBe('Das Angebot ist aus.'),
    );
    expect(screen.getByRole('dialog')).toBe(sheet);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Einschalten' }),
      ),
    );
    expect(toggle).toBeTruthy();
    await waitFor(() =>
      expect(sheetSaid()).toBe(`${PIZZATAG_NAME} ist jetzt aus. Gilt ab der nächsten Bestellung.`),
    );
    expect(api.update).not.toHaveBeenCalled();
  });

  it('zeigt beim Anlegen statt des Schalters die Wahl „Gleich an / Erst einmal aus“', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    expect(within(sheet).queryByRole('radiogroup', { name: 'Nach dem Anlegen' })).toBeNull();
  });
});
