import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OwnerOffer } from '@fluvo/schemas';
import {
  dish,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  formErrorOf,
  group,
  include,
  MENU,
  noticeOf,
  NUDELTAG,
  NUDELTAG_OFFER,
  openEdit,
  openNew,
  pick,
  PIZZATAG,
  PIZZATAG_OFFER,
  press,
  READ,
  readOf,
  renderOffers,
  search,
  text,
  toastText,
  type,
  asInput,
} from './owner-offers.test-support';
import { answer } from './unsaved-question.test-support';

// Ein veralteter Stand oder ein unklarer Ausgang beim Speichern: Das Blatt lädt die Liste neu, richtet den Vergleich
// am neuen Stand aus und behält die Eingaben als gewünschten Zielstand. Was schon gespeichert ist, geht nicht noch
// einmal hinaus; ein anderer Inhalt geht mit neuem Schlüssel. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const NUDELTAG_NAME = 'Nudeltag (erfunden)';
const PIZZATAG_NAME = 'Pizzatag (erfunden)';
const KEY = expect.stringMatching(/^[0-9a-f-]{36}$/);
const CHANGED_AFTER_UNCLEAR =
  'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob das Angebot schon da ist. Dann noch einmal „Anlegen“.';
const REALIGNED =
  'Das Angebot wurde inzwischen anders gespeichert. Bitte prüfen und erneut speichern.';

// Der Nudeltag, wie ihn ein anderes Gerät schon gespeichert hat: ohne Nr. 133.
const NUDELTAG_WITHOUT_133: OwnerOffer = {
  ...NUDELTAG_OFFER,
  entries: NUDELTAG_OFFER.entries.filter((entry) => entry.item.id !== dish('133')),
};

function listWith(offer: OwnerOffer) {
  return readOf(READ.offers.map((o) => (o.id === offer.id ? offer : o)));
}

async function removePenne(sheet: HTMLElement) {
  const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 4' });
  press(chosen, 'Entfernen: Nr. 133 · Penne Arrabbiata');
}

describe('OwnerOffers: 404 beim Ändern, Angebot steht noch in der Liste', () => {
  it('bleibt offen, richtet den Stand neu aus, behält die Eingaben und schickt danach nur den Rest', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(NUDELTAG_WITHOUT_133));
    api.update
      .mockResolvedValueOnce({ status: 'not_found' })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    renderOffers(api);
    const sheet = await openEdit(NUDELTAG_NAME);
    await removePenne(sheet);
    type(sheet, 'Preis je Gericht in €', '9,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).toBe(REALIGNED));
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(asInput(within(sheet).getByLabelText('Preis je Gericht in €')).value).toBe('9,50');
    expect(within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 3' })).toBeTruthy();
    expect(
      screen.queryByText('Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.'),
    ).toBeNull();
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]).toEqual([
      NUDELTAG,
      { price_cents: 950, idempotency_key: KEY },
    ]);
    expect(api.update.mock.calls[1]?.[1].idempotency_key).not.toBe(
      api.update.mock.calls[0]?.[1].idempotency_key,
    );
  });

  it('schließt mit „schon so gespeichert“, wenn der neue Stand das Gewünschte schon enthält', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(NUDELTAG_WITHOUT_133));
    api.update.mockResolvedValue({ status: 'not_found' });
    renderOffers(api);
    const sheet = await openEdit(NUDELTAG_NAME);
    await removePenne(sheet);
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(`${NUDELTAG_NAME} ist schon so gespeichert.`);
    expect(api.update).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${NUDELTAG_NAME}` }),
      ),
    );
  });

  it('richtet auch nach „steht schon im Angebot“ neu aus, statt „doppelt“ zu sagen', async () => {
    const withSchnitzel: OwnerOffer = {
      ...NUDELTAG_OFFER,
      entries: [...NUDELTAG_OFFER.entries, include('61', '61', 'Schnitzel Wiener Art', 'klein')],
    };
    const api = fakeApi({ status: 'ok', offers: READ }, listWith(withSchnitzel));
    api.update
      .mockResolvedValueOnce({ status: 'conflict', error: 'item_duplicate', itemIds: [dish('61')] })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    renderOffers(api);
    const sheet = await openEdit(NUDELTAG_NAME);
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    press(group(sheet, 'Größen für Nr. 61 · Schnitzel Wiener Art'), 'klein');
    type(sheet, 'Preis je Gericht in €', '9,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(noticeOf(sheet)).toBe(REALIGNED));
    expect(
      within(sheet).queryByText('Steht doppelt im Angebot. Bitte einmal entfernen.'),
    ).toBeNull();
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]).toEqual([
      NUDELTAG,
      { price_cents: 950, idempotency_key: KEY },
    ]);
  });
});

describe('OwnerOffers: unklarer Ausgang beim Ändern', () => {
  it('behandelt es als gespeichert, wenn der neu geladene Stand das Gewünschte schon enthält', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      listWith({ ...PIZZATAG_OFFER, price_cents: 550 }),
    );
    api.update.mockResolvedValue({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toastText()).toBe(
      `${PIZZATAG_NAME} gespeichert. Gilt ab der nächsten Bestellung. Angenommene Bestellungen behalten ihren Preis.`,
    );
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('schickt nach einer Änderung an einem anderen Gerät den neu gerechneten Rest mit neuem Schlüssel', async () => {
    const api = fakeApi(
      { status: 'ok', offers: READ },
      listWith({ ...PIZZATAG_OFFER, weekdays: [1, 2] }),
    );
    api.update
      .mockResolvedValueOnce({ status: 'unclear' })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Dienstag');
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(noticeOf(sheet)).toBe(
        'Keine sichere Antwort vom Server. Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.',
      ),
    );
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[0]?.[1]).toEqual({
      price_cents: 550,
      weekdays: [1, 2],
      idempotency_key: KEY,
    });
    expect(api.update.mock.calls[1]?.[1]).toEqual({ price_cents: 550, idempotency_key: KEY });
    expect(api.update.mock.calls[1]?.[1].idempotency_key).not.toBe(
      api.update.mock.calls[0]?.[1].idempotency_key,
    );
  });

  it('lässt alles stehen und nennt die Verbindung, wenn auch das Neuladen scheitert', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, { status: 'failed' });
    api.update.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(noticeOf(sheet)).toBe(
        'Keine sichere Antwort vom Server, und die Liste ließ sich nicht neu laden. Bitte die Verbindung prüfen und noch einmal speichern.',
      ),
    );
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]).toEqual(api.update.mock.calls[0]);
    expect(api.update.mock.calls[0]?.[0]).toBe(PIZZATAG);
  });
});

describe('OwnerOffers: unklarer Ausgang beim Anlegen', () => {
  async function createUnclear() {
    const api = fakeApi();
    api.create.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(1));
    return { api, sheet };
  }

  it('sagt ehrlich, dass nur unverändert noch einmal anlegen gefahrlos ist, und lädt die Liste im Hintergrund', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Keine sichere Antwort vom Server. Unverändert noch einmal anlegen ist gefahrlos. Vor einer Änderung bitte in der Liste prüfen, ob das Angebot schon angelegt ist.',
      ),
    );
    expect(screen.getByRole('dialog')).toBe(sheet);
    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(2));
  });

  it('zeigt nach einer geänderten Eingabe zuerst einen bleibenden Hinweis und legt erst danach mit neuem Schlüssel an', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    type(sheet, 'Name', 'Pastatag (erfunden)');
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(noticeOf(sheet)).toBe(
        'Die Eingabe ist geändert, nachdem das Anlegen keine sichere Antwort bekam. Bitte erst in der Liste prüfen, ob das Angebot schon da ist. Dann noch einmal „Anlegen“.',
      ),
    );
    expect(api.create).toHaveBeenCalledTimes(1);
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[1]?.[0].name).toBe('Pastatag (erfunden)');
    expect(api.create.mock.calls[1]?.[0].idempotency_key).not.toBe(
      api.create.mock.calls[0]?.[0].idempotency_key,
    );
  });

  it('warnt auch nach Schließen und neuem Öffnen einmal vor einer geänderten Eingabe', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openNew();
    await within(again).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(again, 'Pastatag (erfunden)');
    pick(again, /^Ganze Kategorie/);
    pick(within(again).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(again, 'Anlegen');
    await waitFor(() => expect(noticeOf(again)).toBe(CHANGED_AFTER_UNCLEAR));
    expect(api.create).toHaveBeenCalledTimes(1);
    press(again, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[1]?.[0].idempotency_key).not.toBe(
      api.create.mock.calls[0]?.[0].idempotency_key,
    );
  });

  it('wiederholt gleiche Eingabe nach einem Ändern anderswo ohne Hinweis unter demselben Schlüssel', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const edit = await openEdit(PIZZATAG_NAME);
    type(edit, 'Preis je Gericht in €', '5,50');
    press(edit, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openNew();
    await within(again).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(again);
    pick(again, /^Ganze Kategorie/);
    pick(within(again).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(again, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(noticeOf(again)).toBe('');
    expect(api.create.mock.calls[1]?.[0].idempotency_key).toBe(
      api.create.mock.calls[0]?.[0].idempotency_key,
    );
  });

  it('warnt nach einer sicheren Antwort nicht mehr', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Anlegen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const again = await openNew();
    await within(again).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(again, 'Pastatag (erfunden)');
    pick(again, /^Ganze Kategorie/);
    pick(within(again).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(again, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(3));
    expect(api.create.mock.calls[2]?.[0].name).toBe('Pastatag (erfunden)');
  });

  it('wiederholt unverändert ohne Hinweis mit demselben Schlüssel', async () => {
    const { api, sheet } = await createUnclear();
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(noticeOf(sheet)).toBe('');
    expect(api.create.mock.calls[1]?.[0]).toEqual(api.create.mock.calls[0]?.[0]);
  });
});

it('schließt bei 404 beim Ändern, wenn das Angebot auch in der neuen Liste fehlt', async () => {
  const api = fakeApi(
    { status: 'ok', offers: READ },
    readOf(READ.offers.filter((offer) => offer.id !== PIZZATAG)),
  );
  api.update.mockResolvedValue({ status: 'not_found' });
  renderOffers(api);
  const sheet = await openEdit(PIZZATAG_NAME);
  type(sheet, 'Preis je Gericht in €', '5,50');
  press(sheet, 'Speichern');
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(
    await screen.findByText('Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.', {
      selector: '.note span',
    }),
  ).toBeTruthy();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
  );
});

describe('OwnerOffers: 404 beim Ändern, Angebot steht unverändert in der Liste', () => {
  const MENU_WITHOUT_61 = {
    ...MENU,
    categories: MENU.categories.map((category) => ({
      ...category,
      items: category.items.filter((item) => item.id !== dish('61')),
    })),
  };

  async function addSchnitzelAndSave(menuAfter: typeof MENU) {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'not_found' });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openEdit(NUDELTAG_NAME);
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    menuApi.getMenu.mockResolvedValue({ status: 'ok', menu: menuAfter });
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(1));
    return { api, sheet };
  }

  it('lädt die Karte neu und zeigt am Gericht, dass es nicht mehr auf der Karte steht', async () => {
    const { api, sheet } = await addSchnitzelAndSave(MENU_WITHOUT_61);
    const remove = await within(sheet).findByRole('button', {
      name: 'Entfernen: Nr. 61 · Schnitzel Wiener Art',
    });
    await waitFor(() =>
      expect(text(remove.closest('li'))).toContain(
        'Steht nicht mehr auf der Karte. Bitte entfernen.',
      ),
    );
    expect(noticeOf(sheet)).toBe('');
    press(sheet, 'Speichern');
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('sagt ehrlich, dass sich der Grund nicht finden lässt, statt „inzwischen anders gespeichert“', async () => {
    const { sheet } = await addSchnitzelAndSave(MENU);
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Das ließ sich nicht speichern, obwohl das Angebot unverändert ist. Vielleicht steht ein neu gewähltes Gericht oder eine Größe nicht mehr auf der Karte. Bitte prüfen.',
      ),
    );
    expect(noticeOf(sheet)).toBe('');
  });
});
