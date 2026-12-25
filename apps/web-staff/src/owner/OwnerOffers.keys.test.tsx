import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import {
  fakeApi,
  formErrorOf,
  NEW_OFFER,
  noticeOf,
  openEdit,
  openNew,
  PASTA,
  pick,
  PIZZATAG,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  ref,
  renderOffers,
  toastText,
  type,
} from './owner-offers.test-support';
import { answer } from './unsaved-question.test-support';

// Ein Idempotenz-Schlüssel gilt nur für dieselbe Absicht. Der Server beantwortet eine Wiederholung unter altem
// Schlüssel mit Erfolg, ohne zu schreiben; deshalb meldet das Blatt Erfolg erst, wenn die neu geladene Liste ihn zeigt,
// und gibt Schlüssel frei, sobald eine neue Absicht möglich ist. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const PRICE = 'Preis je Gericht in €';
const PASTATAG = 'Pastatag (erfunden)';
const CHANGED_AFTER_UNCLEAR =
  'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob das Angebot schon da ist. Dann noch einmal „Anlegen“.';

// Das Angebot, wie der Server es nach dem Anlegen speichert.
const CREATED: OwnerOffer = {
  id: NEW_OFFER,
  name: PASTATAG,
  price_cents: 600,
  weekdays: [1],
  holidays: false,
  order_types: ['delivery', 'pickup', 'takeaway'],
  active: true,
  selection: { mode: 'category', category: ref(PASTA, 'Pasta'), size: null },
  entries: [],
  matched_item_count: 4,
  not_cheaper_items: [],
  applies_today: true,
};

async function fillPastatag(sheet: HTMLElement, name = PASTATAG) {
  await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
  type(sheet, 'Name', name);
  type(sheet, PRICE, '6,00');
  press(sheet, 'Montag');
  pick(sheet, /^Ganze Kategorie/);
  pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
}

const keyOf = (api: ReturnType<typeof fakeApi>, kind: 'create' | 'update', call: number) =>
  kind === 'create'
    ? api.create.mock.calls[call]?.[0].idempotency_key
    : api.update.mock.calls[call]?.[1].idempotency_key;

describe('OwnerOffers: Erfolg erst, wenn die Liste ihn zeigt', () => {
  it('meldet „angelegt“ nicht, wenn das zurückgegebene Angebot nicht in der Liste steht', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    // Der Server antwortet mit einem Angebot, das es nicht mehr gibt.
    api.getOffers.mockResolvedValue({ status: 'ok', offers: READ });
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Das Angebot steht nicht in der Liste. Bitte noch einmal speichern.',
      ),
    );
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(toastText()).toBe('');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(keyOf(api, 'create', 1)).not.toBe(keyOf(api, 'create', 0));
  });

  it('meldet „gespeichert“ nicht, wenn die Liste den gesendeten Wert nicht zeigt', async () => {
    const api = fakeApi();
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_OFFER.name);
    type(sheet, PRICE, '5,50');
    api.getOffers.mockResolvedValue({ status: 'ok', offers: READ });
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(noticeOf(sheet)).toBe(
        'Die Änderung steht nicht in der neu geladenen Liste. Bitte prüfen und noch einmal speichern.',
      ),
    );
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(toastText()).toBe('');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1].price_cents).toBe(550);
    expect(keyOf(api, 'update', 1)).not.toBe(keyOf(api, 'update', 0));
  });
});

describe('OwnerOffers: Schlüssel gezielt freigeben', () => {
  it('warnt nach unklarem Anlegen und Entfernen des Angebots vor gleicher Eingabe und nimmt einen neuen Schlüssel', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, readOf([...READ.offers, CREATED]), {
      status: 'ok',
      offers: READ,
    });
    api.create.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const created = await openEdit(PASTATAG);
    press(created, 'Angebot entfernen');
    press(created, 'Angebot entfernen');
    await waitFor(() => expect(api.archive).toHaveBeenCalledWith(NEW_OFFER));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openNew();
    await fillPastatag(again);
    press(again, 'Anlegen');
    await waitFor(() => expect(noticeOf(again)).toBe(CHANGED_AFTER_UNCLEAR));
    expect(api.create).toHaveBeenCalledTimes(1);
    press(again, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(keyOf(api, 'create', 1)).not.toBe(keyOf(api, 'create', 0));
  });

  it('nimmt nach unklarem Ändern und Schließen des Blatts für dieselbe Änderung einen neuen Schlüssel', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      { status: 'failed' },
      { status: 'ok', offers: READ },
    );
    api.update.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_OFFER.name);
    type(sheet, PRICE, '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openEdit(PIZZATAG_OFFER.name);
    type(again, PRICE, '5,50');
    press(again, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[0]).toBe(PIZZATAG);
    expect(keyOf(api, 'update', 1)).not.toBe(keyOf(api, 'update', 0));
  });

  it('behält die Warnung nach unklarem Anlegen, wenn nur eine andere Eingabe eine sichere Antwort bekam', async () => {
    const api = fakeApi();
    api.create
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'rate_limited', retryAfterSeconds: 20 });
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    type(sheet, 'Name', 'Nudeltag neu (erfunden)');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(noticeOf(sheet)).toBe(CHANGED_AFTER_UNCLEAR));
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Gerade zu viele Änderungen. In 20 Sekunden noch einmal speichern.',
      ),
    );
    type(sheet, 'Name', PASTATAG);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(noticeOf(sheet)).toBe(CHANGED_AFTER_UNCLEAR));
    expect(api.create).toHaveBeenCalledTimes(2);
  });
});

describe('OwnerOffers: Antworten, die nichts über den Ausgang sagen', () => {
  it('wiederholt ein unklares Anlegen nach 429 unter demselben Schlüssel', async () => {
    const api = fakeApi();
    api.create
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'rate_limited', retryAfterSeconds: 20 });
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Gerade zu viele Änderungen. In 20 Sekunden noch einmal speichern.',
      ),
    );
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(3));
    expect(noticeOf(sheet)).toBe('');
    expect(keyOf(api, 'create', 2)).toBe(keyOf(api, 'create', 0));
  });

  it('warnt nach unklarem Anlegen und 429 auf dieselbe Eingabe weiter vor einer geänderten Eingabe', async () => {
    const api = fakeApi();
    api.create
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'rate_limited', retryAfterSeconds: 20 });
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Gerade zu viele Änderungen. In 20 Sekunden noch einmal speichern.',
      ),
    );
    type(sheet, 'Name', 'Nudeltag neu (erfunden)');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(noticeOf(sheet)).toBe(CHANGED_AFTER_UNCLEAR));
    expect(api.create).toHaveBeenCalledTimes(2);
  });

  it('wiederholt ein unklares Ändern nach 429 unter demselben Schlüssel', async () => {
    const api = fakeApi();
    api.update
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'rate_limited', retryAfterSeconds: 20 });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_OFFER.name);
    type(sheet, PRICE, '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).not.toBe(''));
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Gerade zu viele Änderungen. In 20 Sekunden noch einmal speichern.',
      ),
    );
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(3));
    expect(keyOf(api, 'update', 2)).toBe(keyOf(api, 'update', 0));
  });
});

describe('OwnerOffers: getrennte Schlüssel für Anlegen und Ändern', () => {
  it('wiederholt ein unklares Anlegen nach einem Ändern anderswo unter dem alten Schlüssel', async () => {
    const api = fakeApi();
    api.create.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openNew();
    await fillPastatag(sheet);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const edit = await openEdit(PIZZATAG_OFFER.name);
    type(edit, PRICE, '5,50');
    press(edit, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openNew();
    await fillPastatag(again);
    press(again, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(keyOf(api, 'create', 1)).toBe(keyOf(api, 'create', 0));
  });
});

it('meldet nach einer Erfolgsantwort „gibt es nicht mehr“, wenn das Angebot in der Liste fehlt', async () => {
  const api = fakeApi(
    { status: 'ok', offers: READ },
    readOf(READ.offers.filter((offer) => offer.id !== PIZZATAG)),
  );
  renderOffers(api);
  const sheet = await openEdit(PIZZATAG_OFFER.name);
  type(sheet, PRICE, '5,50');
  press(sheet, 'Speichern');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    await screen.findByText('Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.', {
      selector: '.note span',
    }),
  ).toBeTruthy();
  expect(toastText()).toBe('');
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
  );
});
