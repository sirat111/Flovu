import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { UpdateOfferOutcome } from '../api/owner-offers';
import {
  dish,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  formErrorOf,
  group,
  noticeOf,
  openEdit,
  openNew,
  pick,
  PIZZATAG,
  press,
  READ,
  readOf,
  renderOffers,
  search,
  sheetSaid,
  text,
  type,
  asInput,
} from './owner-offers.test-support';

// Was das Blatt aus den Antworten des Servers macht: Ablehnungen stehen am Feld bzw. an den betroffenen Gerichten,
// ein laufender gleicher Auftrag wird nach der genannten Wartezeit mit demselben Schlüssel wiederholt, ein unklarer
// Ausgang behält Eingaben und Schlüssel. Pflege nur online. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const PIZZATAG_NAME = 'Pizzatag (erfunden)';

// Ändert den Preis und speichert: die einfachste Änderung, an der jede Antwort geprüft wird.
async function saveNewPrice(answer: UpdateOfferOutcome) {
  const api = fakeApi();
  api.update.mockResolvedValue(answer);
  const view = renderOffers(api);
  const sheet = await openEdit(PIZZATAG_NAME);
  type(sheet, 'Preis je Gericht in €', '5,50');
  press(sheet, 'Speichern');
  await waitFor(() => expect(api.update).toHaveBeenCalled());
  return { api, sheet, ...view };
}

const formError = formErrorOf;

describe('OwnerOffers: Ablehnungen am Feld', () => {
  it.each([
    ['name', 'Name', 'Dieser Name lässt sich so nicht speichern. Bitte prüfen.'],
    [
      'price_cents',
      'Preis je Gericht in €',
      'Dieser Preis lässt sich so nicht speichern. Bitte prüfen.',
    ],
  ])('zeigt 400 mit Pfad %s am Feld und setzt den Fokus dorthin', async (path, label, message) => {
    const { sheet } = await saveNewPrice({ status: 'invalid', paths: [path] });
    const field = within(sheet).getByLabelText(label);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(within(sheet).getByText(message, { selector: '.field__error' })).toBeTruthy();
  });

  it('zeigt 400 mit Pfad zu den Tagen im Namen der Gruppe', async () => {
    const { sheet } = await saveNewPrice({ status: 'invalid', paths: ['weekdays'] });
    expect(
      within(sheet).getByRole('group', {
        name: 'Gilt an Diese Tage lassen sich so nicht speichern. Bitte prüfen.',
      }),
    ).toBeTruthy();
  });

  it('zeigt 400 ohne zuordenbaren Pfad oben am Speichern', async () => {
    const { sheet } = await saveNewPrice({ status: 'invalid', paths: [] });
    await waitFor(() =>
      expect(formError(sheet)).toBe('So lässt sich das nicht speichern. Bitte die Angaben prüfen.'),
    );
    expect(document.activeElement).toBe(sheet.querySelector('[data-focus-key="offer-form-error"]'));
  });

  it('behält bei jeder Ablehnung die Eingaben', async () => {
    const { sheet } = await saveNewPrice({ status: 'invalid', paths: [] });
    await waitFor(() => expect(formError(sheet)).not.toBe(''));
    expect(asInput(within(sheet).getByLabelText('Preis je Gericht in €')).value).toBe('5,50');
  });
});

describe('OwnerOffers: fachliche Ablehnungen (409)', () => {
  async function createWithItems(
    answer: Awaited<ReturnType<ReturnType<typeof fakeApi>['create']>>,
  ) {
    const api = fakeApi();
    api.create.mockResolvedValue(answer);
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '61');
    press(sheet, 'Hinzufügen: Nr. 61 · Schnitzel Wiener Art');
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    return { api, sheet };
  }

  it.each([
    ['size_not_priced', 'Für diese Größe hat das Gericht keinen Preis. Bitte die Größen prüfen.'],
    [
      'size_not_in_category',
      'Diese Größe gehört nicht zur Kategorie des Gerichts. Bitte die Größen prüfen.',
    ],
    [
      'overlapping_sizes',
      '„Jede Größe“ und eine bestimmte Größe überschneiden sich. Bitte eins wählen.',
    ],
  ] as const)(
    'zeigt %s am betroffenen Gericht und setzt den Fokus auf seine Größen, nicht auf „Entfernen“',
    async (error, message) => {
      const { sheet } = await createWithItems({ status: 'conflict', error, itemIds: [dish('61')] });
      const sizes = group(sheet, `Größen für Nr. 61 · Schnitzel Wiener Art ${message}`);
      await waitFor(() =>
        expect(document.activeElement).toBe(
          within(sizes).getByRole('button', { name: 'Jede Größe' }),
        ),
      );
      const chosen = within(sheet).getByRole('list', { name: /^Gewählte Gerichte/ });
      const other = within(chosen)
        .getByRole('button', { name: 'Entfernen: Nr. 125 · Spaghetti Napoli' })
        .closest('li');
      expect(other?.textContent).not.toContain(message);
      await waitFor(() => expect(sheetSaid()).toBe(`Nr. 61 · Schnitzel Wiener Art: ${message}`));
    },
  );

  it('zeigt „steht doppelt“ beim Anlegen am Gericht und setzt den Fokus auf die Zeile', async () => {
    const message = 'Steht doppelt im Angebot. Bitte einmal entfernen.';
    const { sheet } = await createWithItems({
      status: 'conflict',
      error: 'item_duplicate',
      itemIds: [dish('61')],
    });
    const chosen = within(sheet).getByRole('list', { name: /^Gewählte Gerichte/ });
    const remove = within(chosen).getByRole('button', {
      name: 'Entfernen: Nr. 61 · Schnitzel Wiener Art',
    });
    await waitFor(() => expect(document.activeElement).toBe(remove));
    const described = (remove.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => text(document.getElementById(id)));
    expect(described).toContain(message);
  });

  it('zeigt „keine Gerichte“ an der Auswahl', async () => {
    const { sheet } = await createWithItems({ status: 'conflict', error: 'no_items', itemIds: [] });
    const message = 'Bitte mindestens ein Gericht wählen.';
    await waitFor(() =>
      expect(within(sheet).getByText(message, { selector: '.field__error' })).toBeTruthy(),
    );
    // Die Ansage bleibt stehen: Die Trefferzahl der Suche von vorhin verdrängt sie nicht.
    expect(sheetSaid()).toBe(message);
  });

  it('zeigt eine Ausnahme außerhalb der Kategorie an der Ausnahme', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({
      status: 'conflict',
      error: 'exclude_outside_category',
      itemIds: [dish('23')],
    });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    await within(sheet).findByRole('list', { name: 'Gerichte der Kategorie' });
    press(sheet, 'Ausnehmen: Nr. 23 · Pizza Funghi');
    press(sheet, 'Speichern');
    // Während gesendet wird, trägt der Knopf den Sperrgrund im Namen; danach steht er wieder ohne da.
    const button = await within(sheet).findByRole('button', {
      name: 'Wieder aufnehmen: Nr. 23 · Pizza Funghi',
    });
    await waitFor(() => expect(document.activeElement).toBe(button));
    expect(
      within(button.closest('li') ?? sheet).getByText(
        'Gehört nicht mehr zur Kategorie. Bitte wieder aufnehmen.',
      ),
    ).toBeTruthy();
  });

  it('zeigt eine Größe außerhalb der Kategorie beim Anlegen an der Größe', async () => {
    const api = fakeApi();
    api.create.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_in_category',
      itemIds: [],
    });
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    pick(within(sheet).getByRole('radiogroup', { name: 'Größe' }), '28 cm');
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(
        within(sheet).getByRole('radiogroup', {
          name: 'Größe Diese Größe gehört nicht mehr zur Kategorie. Die Karte wird neu geladen; bitte neu wählen.',
        }),
      ).toBeTruthy(),
    );
  });

  it('nimmt nach „Schlüssel schon benutzt“ ehrlich einen neuen Schlüssel', async () => {
    const { api, sheet } = await saveNewPrice({ status: 'key_reused' });
    await waitFor(() =>
      expect(formError(sheet)).toBe(
        'Diese Anfrage wurde schon mit anderem Inhalt gesendet — bitte erneut speichern.',
      ),
    );
    api.update.mockResolvedValue({ status: 'ok', changed: true });
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]?.[1].idempotency_key).not.toBe(
      api.update.mock.calls[0]?.[1].idempotency_key,
    );
  });
});

describe('OwnerOffers: laufender gleicher Auftrag (409 request_in_progress)', () => {
  it('wiederholt nach der genannten Wartezeit mit demselben Schlüssel und endet gut', async () => {
    const api = fakeApi();
    api.update
      .mockResolvedValueOnce({ status: 'in_progress', retryAfterSeconds: 2 })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    const { wait } = renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.update).toHaveBeenCalledTimes(2);
    expect(wait).toHaveBeenCalledWith(2000, expect.any(AbortSignal));
    expect(api.update.mock.calls[1]?.[1]).toEqual(api.update.mock.calls[0]?.[1]);
  });

  it('wartet höchstens 5 Sekunden je Versuch, auch wenn der Server länger nennt', async () => {
    const api = fakeApi();
    api.update
      .mockResolvedValueOnce({ status: 'in_progress', retryAfterSeconds: 300 })
      .mockResolvedValueOnce({ status: 'ok', changed: true });
    const { wait } = renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(wait).toHaveBeenCalledTimes(1);
    expect(wait).toHaveBeenCalledWith(5000, expect.any(AbortSignal));
  });

  it('gibt nach begrenzt vielen Versuchen ehrlich auf und behält den Schlüssel', async () => {
    const { api, sheet, wait } = await saveNewPrice({
      status: 'in_progress',
      retryAfterSeconds: 1,
    });
    await waitFor(() =>
      expect(formError(sheet)).toBe('Speichern dauert — bitte gleich noch einmal.'),
    );
    expect(api.update).toHaveBeenCalledTimes(4);
    expect(wait).toHaveBeenCalledTimes(3);
    api.update.mockResolvedValue({ status: 'ok', changed: true });
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(5));
    expect(api.update.mock.calls[4]?.[1].idempotency_key).toBe(
      api.update.mock.calls[0]?.[1].idempotency_key,
    );
  });
});

describe('OwnerOffers: weitere Antworten', () => {
  it('lädt bei 404 beim Anlegen die Karte neu und sagt es', async () => {
    const api = fakeApi();
    api.create.mockResolvedValue({ status: 'not_found' });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    const calls = menuApi.getMenu.mock.calls.length;
    press(sheet, 'Anlegen');
    await waitFor(() =>
      expect(formError(sheet)).toBe(
        'Kategorie oder Gericht gibt es nicht mehr — die Karte wird neu geladen.',
      ),
    );
    await waitFor(() => expect(menuApi.getMenu.mock.calls.length).toBeGreaterThan(calls));
    expect(screen.getByRole('dialog')).toBe(sheet);
  });

  it('führt bei abgelaufener Sitzung zur Anmeldung', async () => {
    const { onSessionExpired } = await saveNewPrice({ status: 'session_expired' });
    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('nennt bei der Drossel die Wartezeit', async () => {
    const { sheet } = await saveNewPrice({ status: 'rate_limited', retryAfterSeconds: 20 });
    await waitFor(() =>
      expect(formError(sheet)).toBe(
        'Gerade zu viele Änderungen. In 20 Sekunden noch einmal speichern.',
      ),
    );
  });

  it('sagt, dass nur der Inhaber das darf', async () => {
    const { sheet } = await saveNewPrice({ status: 'forbidden' });
    await waitFor(() => expect(formError(sheet)).toBe('Das darf nur der Inhaber.'));
  });

  it('behält bei unklarem Ausgang Eingaben und Schlüssel, lädt neu und wiederholt gefahrlos', async () => {
    const { api, sheet } = await saveNewPrice({ status: 'unclear' });
    await waitFor(() =>
      expect(noticeOf(sheet)).toBe(
        'Keine sichere Antwort vom Server. Der Stand ist neu geladen, die Änderung steht noch nicht darin. Bitte prüfen und noch einmal speichern.',
      ),
    );
    expect(api.getOffers).toHaveBeenCalledTimes(2);
    expect(asInput(within(sheet).getByLabelText('Preis je Gericht in €')).value).toBe('5,50');
    api.update.mockResolvedValue({ status: 'ok', changed: true });
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalledTimes(2));
    expect(api.update.mock.calls[1]).toEqual(api.update.mock.calls[0]);
  });

  it('behält auch beim Anlegen nach unklarem Ausgang den Schlüssel', async () => {
    const api = fakeApi();
    api.create.mockResolvedValueOnce({ status: 'unclear' });
    renderOffers(api);
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formError(sheet)).not.toBe(''));
    press(sheet, 'Anlegen');
    await waitFor(() => expect(api.create).toHaveBeenCalledTimes(2));
    expect(api.create.mock.calls[1]?.[0]).toEqual(api.create.mock.calls[0]?.[0]);
  });

  it('sendet nichts, während gespeichert wird, und nennt den Grund', async () => {
    const api = fakeApi();
    let settle: (value: UpdateOfferOutcome) => void = () => undefined;
    api.update.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    const busy = await within(sheet).findByRole('button', { name: /^Wird gespeichert/ });
    press(sheet, /^Wird gespeichert/);
    await waitFor(() => expect(sheetSaid()).toBe('Wird gerade gespeichert.'));
    expect(api.update).toHaveBeenCalledTimes(1);
    expect(busy.getAttribute('aria-busy')).toBe('true');
    settle({ status: 'ok', changed: true });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('OwnerOffers: Pflege nur online', () => {
  it('sperrt „Neues Angebot“ ohne Verbindung mit Grund, „Bearbeiten“ öffnet weiter', async () => {
    const api = fakeApi();
    const { setConnection } = renderOffers(api);
    await screen.findByRole('button', { name: 'Neues Angebot' });
    setConnection('offline');
    const create = screen.getByRole('button', { name: /^Neues Angebot/ });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(text(create)).toContain('Gesperrt. Keine Verbindung');
    await openEdit(PIZZATAG_NAME);
  });

  it('sperrt Speichern im Blatt mit Grund und behält die Eingaben', async () => {
    const api = fakeApi();
    const { setConnection } = renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    setConnection('offline');
    const save = within(sheet).getByRole('button', { name: /^Speichern/ });
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(
      within(sheet).getByText('Keine Verbindung: Ändern geht erst wieder mit Verbindung.', {
        selector: 'p',
      }),
    ).toBeTruthy();
    press(sheet, /^Speichern/);
    await waitFor(() =>
      expect(sheetSaid()).toBe('Keine Verbindung: Ändern geht erst wieder mit Verbindung.'),
    );
    expect(api.update).not.toHaveBeenCalled();
    expect(asInput(within(sheet).getByLabelText('Preis je Gericht in €')).value).toBe('5,50');
    expect(
      within(sheet)
        .getByRole('button', { name: /^Ausschalten/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });
});

describe('OwnerOffers: Fokus nach dem Speichern ohne Listeneintrag', () => {
  it('sagt „gibt es nicht mehr“ und setzt den Fokus auf den Seitentitel, wenn das Angebot nach dem Neuladen nicht dasteht', async () => {
    const api = fakeApi({ status: 'ok', offers: READ }, readOf([]));
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })),
    );
    expect(
      screen.getByText('Das Angebot gibt es nicht mehr. Die Liste ist neu geladen.', {
        selector: '.note span',
      }),
    ).toBeTruthy();
    expect(api.update).toHaveBeenCalledWith(PIZZATAG, expect.anything());
  });
});
