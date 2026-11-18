import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import {
  dish,
  fakeApi,
  group,
  include,
  noticeOf,
  NUDELTAG,
  NUDELTAG_OFFER,
  openEdit,
  PIZZATAG,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  renderOffers,
  SCHNITZELTAG_OFFER,
  text,
  toastText,
  type,
  asInput,
} from './owner-offers.test-support';

// Ein anderes Gerät hat das Angebot geändert, während das Blatt offen war: Nach dem Neuladen geht nur hinaus, was der
// Inhaber selbst geändert hat und was noch nicht so gespeichert ist. Was er nicht angefasst hat, übernimmt das Blatt
// vom neuen Stand und dreht es nie zurück. Hat er dasselbe Feld anders geändert, gilt seine Eingabe, und am Feld steht
// der inzwischen gespeicherte Wert. Das zweite Speichern wird hier abgelehnt („nur der Inhaber“), damit das Blatt nach
// dem gesendeten Körper noch dasteht. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const PRICE = 'Preis je Gericht in €';
const SAVED_RULE =
  'Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.';
const OPEN_TAIL = 'Deine Änderungen sind noch nicht gespeichert — bitte prüfen und speichern.';

function listWith(offer: OwnerOffer) {
  return readOf(READ.offers.map((o) => (o.id === offer.id ? offer : o)));
}

// Der Name beim Öffnen: aus dem ersten Stand der Liste.
function openedName(offer: OwnerOffer): string {
  return READ.offers.find((o) => o.id === offer.id)?.name ?? offer.name;
}

function valueOfField(sheet: HTMLElement, label: string): string {
  return asInput(within(sheet).getByLabelText(label)).value;
}

// Was am Feld hängt: Hinweis, Fehler, Sperrgrund.
function describedBy(field: HTMLElement): string[] {
  return (field.getAttribute('aria-describedby') ?? '')
    .split(' ')
    .map((id) => text(document.getElementById(id)));
}

function pressed(scope: HTMLElement, name: string): string | null {
  return within(scope).getByRole('button', { name }).getAttribute('aria-pressed');
}

// Öffnet das Angebot, ändert etwas, bekommt `first` und danach die Liste mit `other`; speichert noch einmal.
async function saveTwice(
  other: OwnerOffer,
  first: 'not_found' | 'unclear',
  change: (sheet: HTMLElement) => void,
) {
  const api = fakeApi({ status: 'ok', offers: READ }, listWith(other));
  api.update
    .mockResolvedValueOnce({ status: first })
    .mockResolvedValueOnce({ status: 'forbidden' });
  renderOffers(api);
  const sheet = await openEdit(openedName(other));
  await within(sheet).findByRole('searchbox');
  change(sheet);
  press(sheet, 'Speichern');
  await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
  // Der Hinweis steht bis zum nächsten Speichern.
  const notice = noticeOf(sheet);
  press(sheet, 'Speichern');
  await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
  return { api, sheet, notice, body: api.update.mock.calls[1]?.[1] };
}

const tuesday = (sheet: HTMLElement) => {
  press(sheet, 'Dienstag');
};

describe('OwnerOffers: unklarer Ausgang, ein anderes Gerät hat ein Gericht hinzugefügt', () => {
  // Gespeichert hat der Server Abgang und Preis; das andere Gerät hat das Kinderschnitzel hinzugefügt.
  const SAVED_WITH_Y: OwnerOffer = {
    ...NUDELTAG_OFFER,
    price_cents: 950,
    entries: [
      ...NUDELTAG_OFFER.entries.filter((entry) => entry.item.id !== dish('133')),
      include('64', null, 'Kinderschnitzel'),
    ],
  };
  const removePenneAndPrice = (sheet: HTMLElement) => {
    press(sheet, 'Entfernen: Nr. 133 · Penne Arrabbiata');
    type(sheet, PRICE, '9,50');
  };

  it('schließt als gespeichert, wenn der eigene Teil darin steht', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(SAVED_WITH_Y));
    api.update.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openEdit(NUDELTAG_OFFER.name);
    removePenneAndPrice(sheet);
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(`${NUDELTAG_OFFER.name} gespeichert. ${SAVED_RULE}`);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('schickt danach nur den offenen Rest, ohne Abgang des neuen Gerichts, und zeigt es im Blatt', async () => {
    const { sheet, notice, body } = await saveTwice(SAVED_WITH_Y, 'unclear', (s) => {
      removePenneAndPrice(s);
      press(s, 'Mittwoch');
    });
    expect(body).toEqual({ weekdays: [2, 3], idempotency_key: KEY });
    const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 4' });
    expect(text(chosen)).toContain('Kinderschnitzel');
    expect(notice).toBe(
      `Keine sichere Antwort vom Server. Inzwischen geändert: 1 Gericht hinzugefügt. ${OPEN_TAIL}`,
    );
  });
});

describe('OwnerOffers: 404 beim Ändern, ein anderes Gerät hat Nicht-Angefasstes geändert', () => {
  it('schickt den Preis nicht zurück und zeigt den neuen', async () => {
    const other = { ...PIZZATAG_OFFER, price_cents: 750 };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', tuesday);
    expect(body).toEqual({ weekdays: [1, 2], idempotency_key: KEY });
    expect(valueOfField(sheet, PRICE)).toBe('7,50');
    expect(notice).toBe(`Inzwischen geändert: Preis. ${OPEN_TAIL}`);
  });

  it('schickt den Namen nicht zurück und zeigt den neuen', async () => {
    const other = { ...PIZZATAG_OFFER, name: 'Pizzatag neu (erfunden)' };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', tuesday);
    expect(body).toEqual({ weekdays: [1, 2], idempotency_key: KEY });
    expect(valueOfField(sheet, 'Name')).toBe('Pizzatag neu (erfunden)');
    expect(notice).toBe(`Inzwischen geändert: Name. ${OPEN_TAIL}`);
  });

  it('schickt die Bestellarten nicht zurück und zeigt die neuen', async () => {
    const other: OwnerOffer = { ...PIZZATAG_OFFER, order_types: ['delivery'] };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', tuesday);
    expect(body).toEqual({ weekdays: [1, 2], idempotency_key: KEY });
    const types = group(sheet, 'Bestellarten');
    expect(pressed(types, 'Lieferung')).toBe('true');
    expect(pressed(types, 'Abholung')).toBe('false');
    expect(notice).toBe(`Inzwischen geändert: Bestellarten. ${OPEN_TAIL}`);
  });

  it('schickt eine neue Ausnahme nicht als Abgang und zeigt sie', async () => {
    const other: OwnerOffer = {
      ...PIZZATAG_OFFER,
      entries: [
        ...PIZZATAG_OFFER.entries,
        {
          item: { id: dish('23'), name: 'Pizza Funghi', item_number: '23', archived: false },
          size: null,
          role: 'exclude',
        },
      ],
    };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', tuesday);
    expect(body).toEqual({ weekdays: [1, 2], idempotency_key: KEY });
    expect(within(sheet).getByRole('list', { name: 'Ausnahmen · 3' })).toBeTruthy();
    expect(notice).toBe(`Inzwischen geändert: 1 Ausnahme hinzugefügt. ${OPEN_TAIL}`);
  });

  it('schickt geänderte Größen eines Gerichts nicht zurück und zeigt die neuen', async () => {
    const other: OwnerOffer = {
      ...SCHNITZELTAG_OFFER,
      entries: SCHNITZELTAG_OFFER.entries.filter((entry) => entry.size?.name !== 'groß'),
    };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', tuesday);
    expect(body).toEqual({ weekdays: [1, 2, 3, 5], idempotency_key: KEY });
    const sizes = group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art');
    expect(pressed(sizes, 'klein')).toBe('true');
    expect(pressed(sizes, 'groß')).toBe('false');
    expect(notice).toBe(`Inzwischen geändert: Größen bei 1 Gericht. ${OPEN_TAIL}`);
  });
});

describe('OwnerOffers: dasselbe Feld an zwei Stellen geändert', () => {
  it('schickt die eigene Eingabe und nennt am Feld den inzwischen gespeicherten Wert', async () => {
    const other = { ...PIZZATAG_OFFER, price_cents: 890 };
    const { sheet, notice, body } = await saveTwice(other, 'not_found', (s) => {
      type(s, PRICE, '5,50');
    });
    expect(body).toEqual({ price_cents: 550, idempotency_key: KEY });
    const price = within(sheet).getByLabelText(PRICE);
    expect(asInput(price).value).toBe('5,50');
    expect(describedBy(price)).toContain(
      'Inzwischen gespeichert: 8,90 €. Beim Speichern gilt deine Eingabe.',
    );
    expect(notice).toBe(`Inzwischen geändert: Preis. ${OPEN_TAIL}`);
  });
});

describe('OwnerOffers: unklarer Ausgang, ein anderes Gerät hat den Namen geändert', () => {
  const RENAMED = 'Pizzatag neu (erfunden)';

  it('behandelt es als gespeichert, wenn der eigene Preis schon darin steht', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      listWith({ ...PIZZATAG_OFFER, name: RENAMED, price_cents: 550 }),
    );
    api.update.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_OFFER.name);
    type(sheet, PRICE, '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(`${RENAMED} gespeichert. ${SAVED_RULE}`);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('wiederholt denselben offenen Rest mit demselben Schlüssel und ohne den alten Namen', async () => {
    const other = { ...PIZZATAG_OFFER, name: RENAMED };
    const { api, notice, body } = await saveTwice(other, 'unclear', (s) => {
      type(s, PRICE, '5,50');
    });
    expect(body).toEqual({ price_cents: 550, idempotency_key: KEY });
    expect(api.update.mock.calls[1]?.[0]).toBe(PIZZATAG);
    expect(body?.idempotency_key).toBe(api.update.mock.calls[0]?.[1].idempotency_key);
    expect(notice).toBe(
      `Keine sichere Antwort vom Server. Inzwischen geändert: Name. ${OPEN_TAIL}`,
    );
  });
});

it('schickt bei geändertem Rest einen neuen Schlüssel', async () => {
  const other = { ...NUDELTAG_OFFER, weekdays: [2, 3] };
  const { api, body } = await saveTwice(other, 'unclear', (s) => {
    press(s, 'Mittwoch');
    type(s, PRICE, '9,50');
  });
  expect(api.update.mock.calls[0]?.[1]).toEqual({
    price_cents: 950,
    weekdays: [2, 3],
    idempotency_key: KEY,
  });
  expect(body).toEqual({ price_cents: 950, idempotency_key: KEY });
  expect(body?.idempotency_key).not.toBe(api.update.mock.calls[0]?.[1].idempotency_key);
  expect(api.update.mock.calls[1]?.[0]).toBe(NUDELTAG);
});
