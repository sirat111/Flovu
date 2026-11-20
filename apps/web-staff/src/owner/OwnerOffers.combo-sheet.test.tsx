import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  comboApi,
  comboRead,
  FAMILIENKOMBI,
  FAMILIENKOMBI_COMBO,
  heads,
  NEW_COMBO,
  openComboEdit,
  openNewCombo,
  partHead,
  PIZZA_PART,
} from './owner-combos.test-support';
import {
  card,
  dish,
  group,
  pick,
  PIZZA,
  press,
  renderOffers,
  said,
  search,
  sheetSaid,
  SIZE_32,
  text,
  toastText,
  type,
} from './owner-offers.test-support';

// Das Blatt „Kombi“ (Prototyp inhaber-angebote, Zustände „Kombi: neu“, „Bestandteil offen“, „Angaben fehlen“, „vom
// Server abgelehnt“, „unklarer Ausgang“, „unklar beim Ändern“, „bearbeiten“, „offline“, „entfernen“): Grundfelder wie
// beim Tagespreis, Bestandteile mit Anzahl, Auswahl der Gerichte und inklusiven Belägen als Chips aus den Extras der
// gewählten Gerichte. Die App wandelt nur (Euro → Cent, Tage → 0 = Sonntag) und schickt genau, was der Inhaber gewählt
// hat; ob die Kombi gilt, sagt der Server. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const CREATED = {
  ...FAMILIENKOMBI_COMBO,
  id: NEW_COMBO,
  name: 'Neue Familienkombi (erfunden)',
};

// Bestandteil 1: zwei große Pizzen mit zwei Belägen; Bestandteil 2: Spaghetti Napoli.
async function fillCombo(sheet: HTMLElement) {
  type(sheet, 'Name', 'Neue Familienkombi (erfunden)');
  type(sheet, 'Kombipreis in €', '25,90');
  press(sheet, 'Freitag');
  press(sheet, /^Ein Stück mehr/);
  pick(sheet, /Ganze Kategorie/);
  pick(sheet, 'Pizza');
  pick(sheet, '32 cm');
  press(sheet, /^Ein Belag mehr/);
  press(sheet, /^Ein Belag mehr/);
  fireEvent.click(await within(sheet).findByRole('button', { name: 'Extra Käse' }));
  press(sheet, 'Champignons');
  press(sheet, 'Fertig: Bestandteil 1 zuklappen');
  press(sheet, 'Bestandteil hinzufügen');
  pick(sheet, /Einzelne Gerichte/);
  search(sheet, '125');
  press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
}

const PIZZA_SELECTION = {
  mode: 'category',
  category_id: PIZZA,
  size_id: SIZE_32,
  excluded_item_ids: [],
} as const;

describe('OwnerOffers: Kombi anlegen', () => {
  it('legt eine Kombi mit Bestandteilen und Belag-Chips an und schickt keine fremden Felder', async () => {
    const api = comboApi(comboRead([]), comboRead([CREATED]));
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.createCombo).toHaveBeenCalledTimes(1));
    expect(api.createCombo.mock.calls[0]?.[0]).toEqual({
      name: 'Neue Familienkombi (erfunden)',
      price_cents: 2590,
      weekdays: [5],
      order_types: ['delivery', 'pickup', 'takeaway'],
      active: true,
      components: [
        {
          quantity: 2,
          included_topping_count: 2,
          included_toppings: ['extra käse', 'champignons'],
          selection: PIZZA_SELECTION,
        },
        {
          quantity: 1,
          included_topping_count: 0,
          included_toppings: [],
          selection: { mode: 'items', items: [{ item_id: dish('125'), size_id: null }] },
        },
      ],
      idempotency_key: expect.any(String),
    });
    // Die Beläge der noch nicht gespeicherten Auswahl kommen vom Server.
    expect(api.comboToppings).toHaveBeenCalledWith({ selection: PIZZA_SELECTION });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(
      'Neue Familienkombi (erfunden) angelegt. Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten Kombi und Preis.',
    );
    const scope = await card('Neue Familienkombi (erfunden)');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(scope).getByRole('button', { name: 'Bearbeiten: Neue Familienkombi (erfunden)' }),
      ),
    );
  });

  it('nennt den Wert der Mengenwahl im Namen und die Chips als Mehrfachwahl mit aria-pressed', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    expect(group(sheet, 'Anzahl 1')).toBeTruthy();
    press(sheet, /^Ein Stück mehr/);
    expect(group(sheet, 'Anzahl 2')).toBeTruthy();
    pick(sheet, /Ganze Kategorie/);
    pick(sheet, 'Pizza');
    pick(sheet, '32 cm');
    press(sheet, /^Ein Belag mehr/);
    expect(group(sheet, 'Beläge inklusive je Stück 1')).toBeTruthy();
    const chip = await within(sheet).findByRole('button', { name: 'Peperoni' });
    expect(chip.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(chip);
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    expect(group(sheet, /^Welche Extras als Belag zählen · 1 gewählt/)).toBeTruthy();
  });

  it('sperrt „Ein Stück weniger“ bei 1 und „Ein Belag mehr“ ohne Extras, jeweils mit Grund', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    const less = press(sheet, /^Ein Stück weniger/);
    expect(less.getAttribute('aria-disabled')).toBe('true');
    expect(sheetSaid()).toBe('Mindestens 1 Stück. Zum Weglassen den Bestandteil entfernen.');
    pick(sheet, /Einzelne Gerichte/);
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    await within(sheet).findByText(/Die gewählten Gerichte haben keine Extras/, { selector: 'p' });
    const more = press(sheet, /^Ein Belag mehr/);
    expect(more.getAttribute('aria-disabled')).toBe('true');
    expect(sheetSaid()).toBe('Die gewählten Gerichte haben keine Extras.');
  });

  it('sagt vor dem Senden, was fehlt; am zugeklappten Bestandteil steht der Fehler unter dem Kopf', async () => {
    const api = comboApi(comboRead([]));
    renderOffers(api);
    const sheet = await openNewCombo();
    press(sheet, 'Fertig: Bestandteil 1 zuklappen');
    press(sheet, 'Anlegen');
    expect(api.createCombo).not.toHaveBeenCalled();
    expect(sheetSaid()).toBe(
      '4 Angaben fehlen. Bitte einen Namen eingeben, zum Beispiel Familienkombi.',
    );
    expect(partHead(sheet, 1).getAttribute('aria-expanded')).toBe('false');
    expect(text(partHead(sheet, 1).closest('li'))).toContain(
      'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
    );
  });
});

describe('OwnerOffers: Bestandteil entfernen und zurückholen', () => {
  it('entfernt ohne Rückfrage, lässt die Fehler mitwandern und holt mit „Rückgängig“ zurück', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    type(sheet, 'Name', 'Abend (erfunden)');
    type(sheet, 'Kombipreis in €', '19,90');
    press(sheet, 'Freitag');
    pick(sheet, /Ganze Kategorie/);
    pick(sheet, 'Pizza');
    pick(sheet, '32 cm');
    press(sheet, 'Fertig: Bestandteil 1 zuklappen');
    press(sheet, 'Bestandteil hinzufügen');
    press(sheet, 'Fertig: Bestandteil 2 zuklappen');
    press(sheet, 'Anlegen');
    // Bestandteil 2 hat noch keine Art: Er geht auf, sein Fehler steht dort.
    expect(partHead(sheet, 2).getAttribute('aria-expanded')).toBe('true');
    press(sheet, 'Fertig: Bestandteil 2 zuklappen');
    expect(text(partHead(sheet, 2).closest('li'))).toContain(
      'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
    );

    fireEvent.click(partHead(sheet, 1));
    press(sheet, 'Bestandteil entfernen: Bestandteil 1');
    expect(heads(sheet)).toHaveLength(1);
    // Der frühere Bestandteil 2 heißt jetzt 1 und trägt seinen Fehler mit.
    expect(text(partHead(sheet, 1).closest('li'))).toContain(
      'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
    );
    const undo = within(sheet).getByRole('button', {
      name: 'Rückgängig: Bestandteil 1 zurückholen',
    });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    expect(sheetSaid()).toBe(
      'Bestandteil 1 entfernt. Bestandteil 2 heißt jetzt 1. Rückgängig unter den Bestandteilen.',
    );

    fireEvent.click(undo);
    expect(heads(sheet)).toHaveLength(2);
    expect(partHead(sheet, 1).getAttribute('aria-expanded')).toBe('true');
    expect(text(partHead(sheet, 1))).toContain('Pizza 32 cm');
    expect(text(partHead(sheet, 2).closest('li'))).toContain(
      'Bitte wählen: ganze Kategorie oder einzelne Gerichte.',
    );
    await waitFor(() => expect(document.activeElement).toBe(partHead(sheet, 1)));
    expect(sheetSaid()).toBe('Bestandteil 1 ist zurück.');
  });

  it('beendet „Rückgängig“ mit der nächsten Handlung', async () => {
    renderOffers(comboApi(comboRead([])));
    const sheet = await openNewCombo();
    press(sheet, 'Bestandteil hinzufügen');
    press(sheet, 'Bestandteil entfernen: Bestandteil 2');
    expect(within(sheet).getByRole('button', { name: /^Rückgängig/ })).toBeTruthy();
    type(sheet, 'Name', 'Abend (erfunden)');
    expect(within(sheet).queryByRole('button', { name: /^Rückgängig/ })).toBeNull();
  });
});

describe('OwnerOffers: Kombi ändern', () => {
  it('öffnet mit zugeklappten Bestandteilen und schickt nur, was sich geändert hat', async () => {
    const renamed = { ...FAMILIENKOMBI_COMBO, name: 'Familienkombi XL (erfunden)' };
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([renamed]));
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    expect(heads(sheet)).toHaveLength(2);
    expect(partHead(sheet, 1).getAttribute('aria-expanded')).toBe('false');
    expect(text(partHead(sheet, 1))).toContain('2× Pizza 32 cm außer Nr. 21 (2 Beläge inkl.)');
    press(sheet, /^Speichern/);
    expect(sheetSaid()).toBe('Noch nichts geändert.');
    type(sheet, 'Name', 'Familienkombi XL (erfunden)');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.updateCombo).toHaveBeenCalledTimes(1));
    expect(api.updateCombo).toHaveBeenCalledWith(FAMILIENKOMBI, {
      name: 'Familienkombi XL (erfunden)',
      idempotency_key: expect.any(String),
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toContain('Familienkombi XL (erfunden) gespeichert.');
  });

  it('ersetzt die Bestandteile als Ganzes, wenn ein Belag abgewählt ist', async () => {
    const fewer = {
      ...FAMILIENKOMBI_COMBO,
      components: [
        { ...PIZZA_PART, included_toppings: [{ name: 'extra käse', offered: true }] },
        FAMILIENKOMBI_COMBO.components[1] ?? PIZZA_PART,
      ],
    };
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([fewer]));
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    fireEvent.click(partHead(sheet, 1));
    const chip = within(sheet).getByRole('button', { name: 'Champignons' });
    expect(chip.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chip);
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.updateCombo).toHaveBeenCalledTimes(1));
    expect(api.updateCombo.mock.calls[0]?.[1]).toEqual({
      components: [
        {
          quantity: 2,
          included_topping_count: 2,
          included_toppings: ['extra käse'],
          selection: { ...PIZZA_SELECTION, excluded_item_ids: [dish('21')] },
        },
        {
          quantity: 1,
          included_topping_count: 0,
          included_toppings: [],
          selection: { mode: 'items', items: [{ item_id: dish('125'), size_id: null }] },
        },
      ],
      idempotency_key: expect.any(String),
    });
    // Die Beläge der gespeicherten Auswahl kennt die Seite schon aus der Liste.
    expect(api.comboToppings).not.toHaveBeenCalled();
  });

  it('zeigt eine Ablehnung des Servers oben mit „Zur Stelle“ und am betroffenen Gericht', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    api.updateCombo.mockResolvedValue({
      status: 'conflict',
      error: 'exclude_outside_category',
      componentIndex: 0,
      itemIds: [dish('21')],
    });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    type(sheet, 'Kombipreis in €', '24,90');
    press(sheet, 'Speichern');
    const note = await within(sheet).findByText('Nicht gespeichert');
    const box = note.closest('[tabindex="-1"]');
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(text(box)).toContain('Die Speisekarte wurde inzwischen geändert. Bestandteil 1 prüfen.');
    // Zugeklappt nennt der Kopf den Fehler.
    expect(partHead(sheet, 1).getAttribute('aria-describedby')).toBeTruthy();
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zur Stelle: Bestandteil 1' }));
    const back = await within(sheet).findByRole('button', {
      name: 'Wieder aufnehmen: Nr. 21 · Pizza Tonno',
    });
    await waitFor(() => expect(document.activeElement).toBe(back));
    expect(text(back.closest('li'))).toContain(
      'Gehört nicht mehr zur Kategorie. Bitte wieder aufnehmen.',
    );
  });

  it('behält nach einem unklaren Ändern die Eingabe und sagt oben, was zu tun ist', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    api.updateCombo.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    type(sheet, 'Kombipreis in €', '24,90');
    press(sheet, 'Speichern');
    const title = await within(sheet).findByText('Nicht sicher, ob die Änderung gespeichert ist');
    const box = title.closest('[tabindex="-1"]');
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(text(box)).toContain(
      'Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.',
    );
    expect(within(sheet).getByLabelText<HTMLInputElement>('Kombipreis in €').value).toBe('24,90');
    expect(api.getCombos.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('entfernt eine Kombi erst nach der Rückfrage', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]), comboRead([]));
    renderOffers(api);
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    press(sheet, 'Kombi entfernen');
    const ask = screen.getByRole('dialog', { name: 'Familienkombi (erfunden) entfernen?' });
    expect(text(ask)).toContain('Angenommene Bestellungen behalten die Kombi mit Namen und Preis.');
    expect(api.archive).not.toHaveBeenCalled();
    press(ask, 'Kombi entfernen');
    await waitFor(() => expect(api.archive).toHaveBeenCalledWith(FAMILIENKOMBI));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(
      'Familienkombi (erfunden) entfernt. Die Annahme bekommt sie ab der nächsten Bestellung nicht mehr vorgeschlagen.',
    );
  });
});

describe('OwnerOffers: Kombi anlegen mit unklarem Ausgang', () => {
  it('wiederholt unverändert mit demselben Schlüssel und warnt vor einer geänderten Eingabe', async () => {
    const api = comboApi(comboRead([]));
    api.createCombo.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openNewCombo();
    await fillCombo(sheet);
    press(sheet, 'Anlegen');
    const title = await within(sheet).findByText('Nicht sicher, ob die Kombi angelegt ist');
    await waitFor(() => expect(document.activeElement).toBe(title.closest('[tabindex="-1"]')));
    press(sheet, 'Noch einmal anlegen');
    await waitFor(() => expect(api.createCombo).toHaveBeenCalledTimes(2));
    const keyOf = (call: number) => api.createCombo.mock.calls[call]?.[0].idempotency_key;
    expect(keyOf(1)).toBe(keyOf(0));

    type(sheet, 'Name', 'Andere Kombi (erfunden)');
    press(sheet, 'Noch einmal anlegen');
    expect(
      await within(sheet).findByText(
        /Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam/,
      ),
    ).toBeTruthy();
    expect(api.createCombo).toHaveBeenCalledTimes(2);
    press(sheet, 'Noch einmal anlegen');
    await waitFor(() => expect(api.createCombo).toHaveBeenCalledTimes(3));
    expect(keyOf(2)).not.toBe(keyOf(0));
  });
});

describe('OwnerOffers: Kombis ohne Verbindung', () => {
  it('sperrt Anlegen, Schalten und Speichern mit Grund; Bearbeiten öffnet', async () => {
    const api = comboApi(comboRead([FAMILIENKOMBI_COMBO]));
    renderOffers(api, { connection: 'offline' });
    const scope = await card('Familienkombi (erfunden)');
    const why = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
    fireEvent.click(screen.getByRole('button', { name: /^Kombi anlegen/ }));
    expect(said()).toBe(why);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(within(scope).getByRole('button', { name: /^Ausschalten: Familienkombi/ }));
    expect(api.setActive).not.toHaveBeenCalled();
    const sheet = await openComboEdit('Familienkombi (erfunden)');
    type(sheet, 'Name', 'Familienkombi XL (erfunden)');
    const save = press(sheet, /^Speichern/);
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(sheetSaid()).toBe(why);
    expect(text(sheet.querySelector('.sheet__actions'))).toContain(why);
    expect(api.updateCombo).not.toHaveBeenCalled();
  });
});
