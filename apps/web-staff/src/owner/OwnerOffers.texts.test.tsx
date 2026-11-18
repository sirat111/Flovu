import { fireEvent, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import {
  dish,
  fakeApi,
  formErrorOf,
  group,
  include,
  openEdit,
  openNew,
  pick,
  press,
  READ,
  readOf,
  renderOffers,
  SCHNITZELTAG,
  SCHNITZELTAG_OFFER,
  sheetSaid,
  SMALL,
  text,
  type,
} from './owner-offers.test-support';

// Texte im Blatt (Preis, Name, Grenzen, Fehler über „Speichern“) und ein älterer Bestand, in dem ein Gericht mit „jede
// Größe“ und einer bestimmten Größe steht. Die App wandelt nur Euro in Cent, sie rechnet keinen Preis. Erfundene
// Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const PRICE = 'Preis je Gericht in €';
const UNREADABLE_PRICE =
  'Der Preis lässt sich nicht lesen. Bitte nur Ziffern und ein Komma eingeben, zum Beispiel 6,50.';

async function newPastaOffer(price: string) {
  const api = fakeApi();
  renderOffers(api);
  const sheet = await openNew();
  await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
  type(sheet, 'Name', 'Pastatag (erfunden)');
  type(sheet, PRICE, price);
  press(sheet, 'Montag');
  pick(sheet, /^Ganze Kategorie/);
  pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
  press(sheet, 'Anlegen');
  return { api, sheet };
}

function describedTexts(field: HTMLElement): string[] {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => text(document.getElementById(id)));
}

describe('OwnerOffers: Preis-Eingaben im Blatt', () => {
  it.each([
    ['6.5', 650],
    ['0,07', 7],
    ['12', 1200],
  ])('wandelt „%s“ in %i Cent', async (price, cents) => {
    const { api } = await newPastaOffer(price);
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    expect(api.create.mock.calls[0]?.[0].price_cents).toBe(cents);
  });

  it.each([
    ['1.000,00', UNREADABLE_PRICE],
    ['abc', UNREADABLE_PRICE],
    ['0', 'Der Preis muss über 0 € liegen.'],
    ['10000,01', 'Der Preis ist zu hoch: höchstens 10.000,00 €.'],
  ])('lehnt „%s“ am Feld mit eigenem Text ab', async (price, message) => {
    const { api, sheet } = await newPastaOffer(price);
    const field = within(sheet).getByLabelText(PRICE);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(describedTexts(field)).toContain(message);
    expect(api.create).not.toHaveBeenCalled();
    await waitFor(() => expect(sheetSaid()).toBe(`Eine Angabe passt nicht. ${message}`));
  });
});

describe('OwnerOffers: Name', () => {
  it('sagt, wenn eingefügter Text wegen der 40 Zeichen gekürzt wird', async () => {
    renderOffers(fakeApi());
    const sheet = await openNew();
    const name = within(sheet).getByLabelText('Name');
    fireEvent.paste(name, {
      clipboardData: { getData: () => 'Pizzatag mit sehr langem Namen (erfunden) und mehr' },
    });
    const cut = 'Der eingefügte Text war länger als 40 Zeichen und ist gekürzt.';
    expect(describedTexts(name)).toContain(cut);
    await waitFor(() => expect(sheetSaid()).toBe(cut));
    fireEvent.change(name, { target: { value: 'Pizzatag (erfunden)' } });
    expect(describedTexts(name)).not.toContain(cut);
  });
});

describe('OwnerOffers: Fehler über „Speichern“', () => {
  it('verschwindet, sobald der Inhaber etwas korrigiert', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'invalid', paths: [] });
    renderOffers(api);
    const sheet = await openEdit('Pizzatag (erfunden)');
    type(sheet, PRICE, '5,50');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'So lässt sich das nicht speichern. Bitte die Angaben prüfen.',
      ),
    );
    press(sheet, 'Dienstag');
    expect(formErrorOf(sheet)).toBe('');
  });
});

describe('OwnerOffers: Grenze der Einträge', () => {
  it('erkennt mehr als 200 Gerichte selbst und sagt es verständlich', async () => {
    const many: OwnerOffer = {
      ...SCHNITZELTAG_OFFER,
      entries: Array.from({ length: 201 }, (_, index) =>
        include(String(1000 + index), String(1000 + index), `Gericht ${1000 + index} (erfunden)`),
      ),
    };
    const api = fakeApi(readOf(READ.offers.map((o) => (o.id === SCHNITZELTAG ? many : o))));
    renderOffers(api);
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    press(sheet, 'Dienstag');
    press(sheet, 'Speichern');
    const message =
      'Höchstens 200 Gerichte und Größen je Angebot. Bitte einige entfernen oder ein zweites Angebot anlegen.';
    await waitFor(() => expect(text(sheet)).toContain(message));
    expect(api.update).not.toHaveBeenCalled();
  });
});

describe('OwnerOffers: älterer Bestand mit Überschneidung', () => {
  // Nr. 61 steht mit „jede Größe“ und zusätzlich mit „klein“ im Angebot.
  const OVERLAP: OwnerOffer = {
    ...SCHNITZELTAG_OFFER,
    entries: [
      include('61', '61', 'Schnitzel Wiener Art'),
      include('61', '61', 'Schnitzel Wiener Art', 'klein'),
      include('64', null, 'Kinderschnitzel'),
    ],
  };
  const overlapApi = () =>
    fakeApi(readOf(READ.offers.map((o) => (o.id === SCHNITZELTAG ? OVERLAP : o))));

  it('fasst das Gericht zu „Jede Größe“ zusammen und zählt das nicht als Änderung', async () => {
    renderOffers(overlapApi());
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    const sizes = await waitFor(() => group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art'));
    expect(
      within(sizes).getByRole('button', { name: 'Jede Größe' }).getAttribute('aria-pressed'),
    ).toBe('true');
    expect(
      within(sheet)
        .getByRole('button', { name: /^Speichern/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('nimmt beim Herausnehmen alle Einträge des Gerichts heraus', async () => {
    const api = overlapApi();
    renderOffers(api);
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    press(sheet, 'Entfernen: Nr. 61 · Schnitzel Wiener Art');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]?.[1]).toEqual({
      remove_items: [
        { item_id: dish('61'), size_id: null },
        { item_id: dish('61'), size_id: SMALL },
      ],
      idempotency_key: KEY,
    });
  });

  it('nimmt beim Wechsel auf eine bestimmte Größe nur „jede Größe“ heraus', async () => {
    const api = overlapApi();
    renderOffers(api);
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    const sizes = await waitFor(() => group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art'));
    press(sizes, 'klein');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    expect(api.update.mock.calls[0]?.[1]).toEqual({
      remove_items: [{ item_id: dish('61'), size_id: null }],
      idempotency_key: KEY,
    });
  });
});

it('schickt den Wechsel von „Jede Größe“ zu einer bestimmten Größe als Zugang und Abgang', async () => {
  const api = fakeApi();
  renderOffers(api);
  const sheet = await openEdit('Schnitzeltag (erfunden)');
  const sizes = await waitFor(() => group(sheet, 'Größen für Kinderschnitzel'));
  press(sizes, 'klein');
  press(sheet, 'Speichern');
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
  expect(api.update.mock.calls[0]).toEqual([
    SCHNITZELTAG,
    {
      add_items: [{ item_id: dish('64'), size_id: SMALL }],
      remove_items: [{ item_id: dish('64'), size_id: null }],
      idempotency_key: KEY,
    },
  ]);
});
