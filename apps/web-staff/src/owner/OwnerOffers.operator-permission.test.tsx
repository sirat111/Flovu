import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OperatorPermission } from '@fluvo/schemas';
import {
  comboRead,
  FAMILIENKOMBI,
  FAMILIENKOMBI_COMBO,
  fillCombo,
  NEW_COMBO,
  openComboEdit,
  openNewCombo,
  PIZZA_TOPPINGS,
} from './owner-combos.test-support';
import {
  card,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  formErrorOf,
  openEdit,
  openNew,
  pick,
  PIZZATAG,
  PIZZATAG_OFFER,
  press,
  readOf,
  renderOffers,
  said,
  sheetSaid,
  type,
  type Api,
} from './owner-offers.test-support';
import {
  allPermissionsBut,
  expectLockedWithReason,
  expectOpen,
  expectReadOnly,
  expectReasonOnlyUnderTitle,
  expectReferencesResolve,
  LOCK_REASON,
  LockedAccess,
  visibleReasonCount,
} from './operator-access.test-support';

// Angebote und Kombis im Betreiber-Zugriff mit der Befugnis `offers` (ADR 0075): schalten, anlegen, ändern und entfernen
// wie der Inhaber, je Handlung eine Anfrage und ein Neuladen. Die Feiertage daneben bleiben gesperrt und nennen den
// Grund in ihrem Abschnitt. Ohne die Befugnis bleibt alles zu. APIs hereingereicht, Uhr fest, erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const NAME = PIZZATAG_OFFER.name;
const COMBO_NAME = FAMILIENKOMBI_COMBO.name;
const UNREADABLE = '44444444-4444-4444-8444-0000000000ff';
const HOLIDAY = {
  id: '55555555-5555-4555-8555-000000000001',
  holiday_date: '2026-12-25',
  label: 'Weihnachten (erfunden)',
};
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

function offersApi(): Api {
  const api = fakeApi(
    readOf([PIZZATAG_OFFER], [{ offer_id: UNREADABLE, problem: 'invalid_offer' }], [HOLIDAY]),
  );
  api.getCombos.mockImplementation(() => Promise.resolve(comboRead([FAMILIENKOMBI_COMBO])));
  return api;
}

async function shownInAccess(
  api: Api,
  permissions: readonly OperatorPermission[] = ['offers'],
  options: { readonly connection?: 'offline' } = {},
) {
  const view = renderOffers(api, {
    ...options,
    menuApi: fakeMenuApi(),
    frame: (page) => <LockedAccess permissions={permissions}>{page}</LockedAccess>,
  });
  await card(NAME);
  await card(COMBO_NAME);
  return view;
}

const holidays = () => screen.getByRole('region', { name: /^Feiertage/ });
const named = (prefix: string, rest = '') =>
  screen.getByRole('button', { name: (name) => name.startsWith(prefix) && name.includes(rest) });

// Genau diese eine Anfrage, keine andere.
function expectOnlyWrite(api: Api, name: (typeof WRITES)[number]): void {
  for (const write of WRITES) expect(api[write]).toHaveBeenCalledTimes(write === name ? 1 : 0);
}

describe('Angebote mit der Befugnis', () => {
  it('trägt keinen Sperrgrund unter dem Titel; die Knöpfe sind frei und kündigen ihr Blatt an', async () => {
    await shownInAccess(offersApi());

    expect(document.querySelector('.page__access')).toBeNull();
    for (const button of [
      named('Neues Angebot'),
      named('Ausschalten: ', NAME),
      named('Bearbeiten: ', NAME),
      named('Kombi anlegen'),
      named('Ausschalten: ', COMBO_NAME),
      named('Bearbeiten: ', COMBO_NAME),
      named('Entfernen: ', 'nicht lesbares Angebot'),
    ]) {
      expect(button.getAttribute('aria-disabled')).toBeNull();
      expect(button.textContent).not.toContain('Gesperrt');
    }
    expect(named('Bearbeiten: ', NAME).getAttribute('aria-haspopup')).toBe('dialog');
    expectReferencesResolve();
  });

  it('schaltet ein Angebot mit einer Anfrage und lädt die Liste einmal neu', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const reads = api.getOffers.mock.calls.length;

    fireEvent.click(named('Ausschalten: ', NAME));

    await waitFor(() => expect(api.getOffers).toHaveBeenCalledTimes(reads + 1));
    expect(api.setActive).toHaveBeenCalledWith(PIZZATAG, false);
    expectOnlyWrite(api, 'setActive');
  });

  it('schaltet eine Kombi mit einer Anfrage und lädt die Kombis einmal neu', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const reads = api.getCombos.mock.calls.length;

    fireEvent.click(named('Ausschalten: ', COMBO_NAME));

    await waitFor(() => expect(api.getCombos).toHaveBeenCalledTimes(reads + 1));
    expect(api.setActive).toHaveBeenCalledWith(FAMILIENKOMBI, false);
    expectOnlyWrite(api, 'setActive');
  });

  it('ändert den Preis in einem Blatt ohne Sperrgrund', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const sheet = await openEdit(NAME);
    expectOpen(sheet);
    const reads = api.getOffers.mock.calls.length;

    type(sheet, 'Preis je Gericht in €', '6,50');
    press(sheet, 'Speichern');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.update.mock.calls[0]?.[1]).toMatchObject({ price_cents: 650 });
    expectOnlyWrite(api, 'update');
    expect(api.getOffers).toHaveBeenCalledTimes(reads + 1);
  });

  it('legt ein Angebot an', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const sheet = await openNew();
    expectOpen(sheet);

    fillBasics(sheet, 'Neuer Pizzatag (erfunden)');
    fireEvent.click(await within(sheet).findByRole('radio', { name: /Ganze Kategorie/ }));
    pick(sheet, 'Pizza');
    pick(sheet, '28 cm');
    press(sheet, /^Anlegen/);

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectOnlyWrite(api, 'create');
  });

  it('entfernt ein Angebot nach der Rückfrage', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const sheet = await openEdit(NAME);
    press(sheet, /^Angebot entfernen/);
    const ask = screen.getByRole('dialog');
    expectOpen(ask);

    press(ask, 'Angebot entfernen');

    await waitFor(() => expect(api.archive).toHaveBeenCalledTimes(1));
    expectOnlyWrite(api, 'archive');
  });

  it('entfernt ein nicht lesbares Angebot nach der Rückfrage', async () => {
    const api = offersApi();
    await shownInAccess(api);
    fireEvent.click(named('Entfernen: ', 'nicht lesbares Angebot'));
    const ask = screen.getByRole('dialog');
    expectOpen(ask);

    press(ask, 'Angebot entfernen');

    await waitFor(() => expect(api.archive).toHaveBeenCalledTimes(1));
    expectOnlyWrite(api, 'archive');
  });

  it('legt eine Kombi an', async () => {
    const api = offersApi();
    // Beläge zur Auswahl und die neue Kombi in der nächsten Lesung kommen vom Server.
    api.comboToppings.mockImplementation(() =>
      Promise.resolve({ status: 'ok', toppings: PIZZA_TOPPINGS }),
    );
    api.createCombo.mockImplementation(() => {
      const created = { ...FAMILIENKOMBI_COMBO, id: NEW_COMBO, name: 'Neue Kombi (erfunden)' };
      api.getCombos.mockResolvedValue(comboRead([FAMILIENKOMBI_COMBO, created]));
      return Promise.resolve({ status: 'ok', offerId: NEW_COMBO });
    });
    await shownInAccess(api);
    const sheet = await openNewCombo();
    expectOpen(sheet);

    await fillCombo(sheet, 'Neue Kombi (erfunden)');
    press(sheet, 'Anlegen');

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expectOnlyWrite(api, 'createCombo');
  });

  it('ändert eine Kombi in einem Blatt ohne Sperrgrund', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const sheet = await openComboEdit(COMBO_NAME);
    expectOpen(sheet);

    type(sheet, 'Kombipreis in €', '26,90');
    press(sheet, 'Speichern');

    await waitFor(() => expect(api.updateCombo).toHaveBeenCalledTimes(1));
    expectOnlyWrite(api, 'updateCombo');
  });
});

describe('Feiertage neben offenen Angeboten', () => {
  it('sind gesperrt; der Grund steht einmal im Abschnitt, jedes Element verweist darauf', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const section = holidays();

    expect(visibleReasonCount()).toBe(1);
    const reason = within(section).getByText(LOCK_REASON);
    expect(reason.className).toBe('blocked blocked--info');
    const locked = [
      within(section).getByRole('button', { name: /^Entfernen: / }),
      within(section).getByRole('button', { name: /^Feiertag eintragen/ }),
      within(section).getByLabelText('Datum'),
      within(section).getByLabelText(/^Bezeichnung/),
    ];
    for (const element of locked) {
      expect((element.getAttribute('aria-describedby') ?? '').split(' ')).toContain(reason.id);
    }
    expectReferencesResolve();
  });

  it('nehmen nichts an und schicken nichts, auch nicht mit Enter; der Tipp sagt den Grund an', async () => {
    const api = offersApi();
    await shownInAccess(api);
    const section = holidays();
    const date = within(section).getByLabelText('Datum');
    expectReadOnly(date);
    expectReadOnly(within(section).getByLabelText(/^Bezeichnung/));

    for (const name of [/^Entfernen: /, /^Feiertag eintragen/]) {
      const button = within(section).getByRole('button', { name });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      fireEvent.click(button);
      expect(said()).toBe(LOCK_REASON);
    }
    fireEvent.keyDown(date, { key: 'Enter' });
    const form = section.querySelector('form');
    if (form === null) throw new Error('Formular fehlt');
    fireEvent.submit(form);

    expect(within(section).queryByText(/entfernen\?$/)).toBeNull();
    for (const write of WRITES) expect(api[write]).not.toHaveBeenCalled();
  });
});

describe('Angebote ohne die Befugnis', () => {
  it('bleiben ganz gesperrt, auch wenn alle anderen Befugnisse da sind', async () => {
    const api = offersApi();
    await shownInAccess(api, allPermissionsBut('offers'));

    expectReasonOnlyUnderTitle();
    for (const button of [
      named('Neues Angebot'),
      named('Ausschalten: ', NAME),
      named('Bearbeiten: ', NAME),
      named('Kombi anlegen'),
      named('Ausschalten: ', COMBO_NAME),
      named('Bearbeiten: ', COMBO_NAME),
      named('Entfernen: ', 'nicht lesbares Angebot'),
      named('Entfernen: ', '25.12.2026'),
      named('Feiertag eintragen'),
    ]) {
      expectLockedWithReason(button);
      fireEvent.click(button);
      expect(screen.queryByRole('dialog')).toBeNull();
    }
    for (const write of WRITES) expect(api[write]).not.toHaveBeenCalled();
  });
});

describe('Angebote mit der Befugnis: Abbruch mitten in der Eingabe', () => {
  it('zeigt eine Ablehnung des Servers im Blatt und sagt sie an; die Eingabe bleibt stehen', async () => {
    const api = offersApi();
    api.update.mockImplementation(() => Promise.resolve({ status: 'forbidden' }));
    await shownInAccess(api);
    const sheet = await openEdit(NAME);
    type(sheet, 'Preis je Gericht in €', '6,50');

    press(sheet, 'Speichern');

    await waitFor(() => expect(formErrorOf(sheet)).toBe('Das darfst du nicht.'));
    expect(within(sheet).getByDisplayValue('6,50')).toBeDefined();
    const spoken = document.activeElement?.textContent === formErrorOf(sheet);
    expect(spoken || sheetSaid() === formErrorOf(sheet)).toBe(true);
    expect(api.update).toHaveBeenCalledTimes(1);
  });

  it('zeigt eine Ablehnung beim Schalten an der Karte und sagt sie an', async () => {
    const api = offersApi();
    api.setActive.mockImplementation(() => Promise.resolve({ status: 'forbidden' }));
    await shownInAccess(api);

    fireEvent.click(named('Ausschalten: ', NAME));

    const scope = await card(NAME);
    await waitFor(() =>
      expect(scope.querySelector('.note--error')?.textContent).toBe('Das darfst du nicht.'),
    );
    expect(said()).toBe('Das darfst du nicht.');
  });

  it('meldet das Ende des Zugriffs und schickt danach nichts mehr', async () => {
    const api = offersApi();
    api.update.mockImplementation(() => Promise.resolve({ status: 'session_expired' }));
    const { onSessionExpired } = await shownInAccess(api);
    const sheet = await openEdit(NAME);
    const reads = api.getOffers.mock.calls.length;
    type(sheet, 'Preis je Gericht in €', '6,50');

    press(sheet, 'Speichern');

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
    expect(api.getOffers).toHaveBeenCalledTimes(reads);
    expectOnlyWrite(api, 'update');
  });
});
