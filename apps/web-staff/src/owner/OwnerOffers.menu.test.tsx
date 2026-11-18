import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { GetMenuResult } from '../api/new-order';
import {
  deferred,
  dish,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  formErrorOf,
  MAINTENANCE,
  MENU,
  openEdit,
  openNew,
  PASTA,
  pick,
  press,
  renderOffers,
  search,
  sheetSaid,
  text,
} from './owner-offers.test-support';

// Die Karte für die Auswahl fehlt oder hat sich geändert: Bearbeiten zeigt die Gerichte aus dem Angebot und sperrt nur
// die Auswahl mit Grund, Anlegen wartet auf die Karte, und was nicht mehr auf der Karte steht, erkennt die Prüfung vor
// dem Senden. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const NO_MENU: GetMenuResult = { status: 'network' };
const MENU_FAILED =
  'Die Karte lädt gerade nicht. Gerichte lassen sich erst wählen, wenn sie da ist.';

const MENU_WITHOUT_PASTA = {
  ...MENU,
  categories: MENU.categories.filter((category) => category.id !== PASTA),
};
const MAINTENANCE_WITHOUT_PASTA = {
  ...MAINTENANCE,
  categories: MAINTENANCE.categories.filter((category) => category.id !== PASTA),
};
const MENU_WITHOUT_125 = {
  ...MENU,
  categories: MENU.categories.map((category) => ({
    ...category,
    items: category.items.filter((item) => item.id !== dish('125')),
  })),
};

describe('OwnerOffers: Bearbeiten ohne geladene Karte', () => {
  it('zeigt die Gerichte mit Nummer, Name und Größen aus dem Angebot statt „nicht auf der Karte“', async () => {
    renderOffers(fakeApi(), { menuApi: fakeMenuApi(NO_MENU) });
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    await within(sheet).findByText(MENU_FAILED);
    const chosen = within(sheet).getByRole('list', { name: 'Gewählte Gerichte · 2' });
    expect(text(chosen)).not.toContain('nicht auf der Karte');
    const rows = within(chosen)
      .getAllByRole('listitem')
      .map((row) => text(row));
    expect(rows[0]).toContain('Kinderschnitzel');
    expect(rows[0]).toContain('Jede Größe');
    expect(rows[1]).toContain('Nr. 61 · Schnitzel Wiener Art');
    expect(rows[1]).toContain('klein, groß');
    expect(text(chosen)).toContain('Größen lassen sich erst mit der Karte ändern.');
    expect(within(sheet).getByRole('button', { name: 'Karte erneut laden' })).toBeTruthy();
  });

  it('unterscheidet davon ein Gericht, das nicht mehr auf der Karte steht', async () => {
    renderOffers(fakeApi(), {
      menuApi: fakeMenuApi({ status: 'ok', menu: MENU_WITHOUT_125 }),
    });
    const sheet = await openEdit('Nudeltag (erfunden)');
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    const row = within(sheet)
      .getByRole('button', { name: 'Entfernen: Nr. 125 · Spaghetti Napoli' })
      .closest('li');
    expect(text(row)).toContain('steht nicht mehr auf der Karte');
  });
});

describe('OwnerOffers: Karte aus mehreren Ladungen', () => {
  it('behält eine gelungene ältere Ladung, wenn die neuere scheitert und noch keine Karte da ist', async () => {
    const menuApi = fakeMenuApi();
    const older = deferred<GetMenuResult>();
    const newer = deferred<GetMenuResult>();
    menuApi.getMenu.mockReturnValueOnce(older.promise).mockReturnValueOnce(newer.promise);
    renderOffers(fakeApi(), { menuApi });
    const first = await openNew();
    press(first, 'Zurück');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const sheet = await openNew();
    await waitFor(() => expect(menuApi.getMenu).toHaveBeenCalledTimes(2));
    await act(async () => {
      older.settle({ status: 'ok', menu: MENU });
      await older.promise;
    });
    await act(async () => {
      newer.settle(NO_MENU);
      await newer.promise;
    });
    expect(await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' })).toBeTruthy();
    expect(within(sheet).queryByText(MENU_FAILED)).toBeNull();
  });
});

describe('OwnerOffers: Anlegen ohne Karte', () => {
  it('sperrt „Anlegen“ mit Grund, solange die Karte fehlt', async () => {
    const api = fakeApi();
    renderOffers(api, { menuApi: fakeMenuApi(NO_MENU) });
    const sheet = await openNew();
    await within(sheet).findByText(MENU_FAILED);
    const save = within(sheet).getByRole('button', { name: /^Anlegen/ });
    expect(save.getAttribute('aria-disabled')).toBe('true');
    expect(text(save)).toContain('Die Karte ist noch nicht da: Anlegen geht erst mit der Karte.');
    press(sheet, /^Anlegen/);
    await waitFor(() =>
      expect(sheetSaid()).toBe('Die Karte ist noch nicht da: Anlegen geht erst mit der Karte.'),
    );
    expect(api.create).not.toHaveBeenCalled();
  });

  it('„Karte erneut laden“ bleibt stehen, zeigt „Wird geladen…“, sagt den Fehler an und setzt nach Erfolg den Fokus auf die erste Auswahl', async () => {
    const menuApi = fakeMenuApi(NO_MENU);
    renderOffers(fakeApi(), { menuApi });
    const sheet = await openNew();
    await within(sheet).findByText(MENU_FAILED);
    const reload = within(sheet).getByRole('button', { name: 'Karte erneut laden' });
    reload.focus();
    const later = deferred<GetMenuResult>();
    menuApi.getMenu.mockReturnValueOnce(later.promise);
    press(sheet, 'Karte erneut laden');
    await waitFor(() => expect(text(reload)).toContain('Wird geladen…'));
    expect(document.activeElement).toBe(reload);
    later.settle(NO_MENU);
    await waitFor(() => expect(sheetSaid()).toBe(MENU_FAILED));
    expect(document.activeElement).toBe(reload);
    menuApi.getMenu.mockResolvedValue({ status: 'ok', menu: MENU });
    press(sheet, 'Karte erneut laden');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('radio', { name: /^Ganze Kategorie/ }),
      ),
    );
  });
});

describe('OwnerOffers: nach „gibt es nicht mehr“ beim Anlegen', () => {
  it('erkennt eine Kategorie, die nach dem Neuladen fehlt, und schickt nicht noch einmal', async () => {
    const api = fakeApi();
    api.create.mockResolvedValue({ status: 'not_found' });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pasta');
    menuApi.getMenu.mockResolvedValue({ status: 'ok', menu: MENU_WITHOUT_PASTA });
    menuApi.getMaintenance.mockResolvedValue({
      status: 'ok',
      maintenance: MAINTENANCE_WITHOUT_PASTA,
    });
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    await waitFor(() => expect(within(sheet).queryByRole('radio', { name: 'Pasta' })).toBeNull());
    press(sheet, 'Anlegen');
    const categories = await within(sheet).findByRole('radiogroup', {
      name: 'Kategorie Diese Kategorie steht nicht mehr auf der Karte. Bitte neu wählen.',
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(within(categories).getByRole('radio', { name: 'Pizza' })),
    );
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('erkennt ein Gericht, das nach dem Neuladen fehlt, an seiner Zeile', async () => {
    const api = fakeApi();
    api.create.mockResolvedValue({ status: 'not_found' });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openNew();
    await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
    fillBasics(sheet);
    pick(sheet, /^Einzelne Gerichte/);
    search(sheet, '125');
    press(sheet, 'Hinzufügen: Nr. 125 · Spaghetti Napoli');
    menuApi.getMenu.mockResolvedValue({ status: 'ok', menu: MENU_WITHOUT_125 });
    press(sheet, 'Anlegen');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    await waitFor(() => expect(text(sheet)).toContain('steht nicht mehr auf der Karte'));
    press(sheet, 'Anlegen');
    const remove = within(sheet).getByRole('button', {
      name: 'Entfernen: Nr. 125 · Spaghetti Napoli',
    });
    await waitFor(() => expect(document.activeElement).toBe(remove));
    expect(text(remove.closest('li'))).toContain(
      'Steht nicht mehr auf der Karte. Bitte entfernen.',
    );
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it('lädt die Karte auch bei einer Größen-Ablehnung beim Ändern neu', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_priced',
      itemIds: [dish('61')],
    });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    const calls = menuApi.getMenu.mock.calls.length;
    press(sheet, 'Dienstag');
    press(sheet, 'Speichern');
    await waitFor(() => expect(api.update).toHaveBeenCalled());
    await waitFor(() => expect(menuApi.getMenu.mock.calls.length).toBeGreaterThan(calls));
    expect(screen.getByRole('dialog')).toBe(sheet);
  });
});
