import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { goBack, historySettled } from '../../test/history-settle';
import { openCategories, openItem, openSection, settle } from './owner-menu-access.test-support';
import {
  DESSERT,
  DESSERT_NAME,
  FUNGHI,
  FUNGHI_NAME,
  MUSHROOMS_NAME,
} from './owner-menu-data.test-support';
import { menuServer } from './owner-menu-server.test-support';
import {
  ownerApis,
  PERSON_NAME,
  pressEscape,
  renderOwnerArea,
  tapBeside,
} from './owner-area.test-support';
import { answer, question } from './unsaved-question.test-support';

// Formulare innerhalb eines Blatts (Zutat, Extra, Wahlgruppe, Name einer Kategorie): Escape, Zurück-Taste und
// „Abbrechen“ gelten zuerst ihnen und fragen nach, wenn darin etwas geändert ist. Ein Tipp daneben gilt dem ganzen Blatt.

function fieldOf(sheet: HTMLElement, label: string): HTMLInputElement {
  const input = within(sheet).getByLabelText(label);
  if (!(input instanceof HTMLInputElement)) throw new Error('kein Feld');
  return input;
}

function press(sheet: HTMLElement, name: string | RegExp): void {
  fireEvent.click(within(sheet).getByRole('button', { name }));
}

interface InnerForm {
  readonly name: string;
  readonly open: () => Promise<HTMLElement>;
  readonly label: string;
  // Wohin der Fokus geht, wenn das Formular zu ist.
  readonly opener: string | RegExp;
}

const inItem = (section: RegExp, button: string) => async () => {
  const sheet = await openItem(FUNGHI_NAME);
  await openSection(section);
  press(sheet, button);
  return sheet;
};

const FORMS: readonly InnerForm[] = [
  {
    name: 'Zutat anlegen',
    open: inItem(/^Zutaten/, 'Zutat anlegen'),
    label: 'Name',
    opener: 'Zutat anlegen',
  },
  {
    name: 'Zutat ändern',
    open: inItem(/^Zutaten/, `Ändern: ${MUSHROOMS_NAME}`),
    label: 'Name',
    opener: `Ändern: ${MUSHROOMS_NAME}`,
  },
  {
    name: 'Extra anlegen',
    open: inItem(/^Extras und Aufpreise/, 'Extra anlegen'),
    label: 'Name des Extras',
    opener: 'Extra anlegen',
  },
  {
    name: 'Wahlgruppe anlegen',
    open: inItem(/^Pflicht-Auswahl/, 'Wahlgruppe anlegen'),
    label: 'Name der Wahlgruppe',
    opener: 'Wahlgruppe anlegen',
  },
  {
    name: 'Kategorie umbenennen',
    open: async () => {
      const sheet = await openCategories();
      press(sheet, `Umbenennen: ${DESSERT_NAME}`);
      return sheet;
    },
    label: 'Name',
    opener: `Umbenennen: ${DESSERT_NAME}`,
  },
];

const STEPS = [
  { step: 'Escape', leave: () => Promise.resolve(pressEscape()) },
  { step: 'Zurück-Taste', leave: () => goBack() },
  {
    step: '„Abbrechen“',
    leave: (sheet: HTMLElement) => Promise.resolve(press(sheet, 'Abbrechen')),
  },
];

const VALUE = 'Geändert (erfunden)';

describe.each(FORMS)('$name', ({ open, label, opener }) => {
  it.each(STEPS)('$step schließt ohne Änderung nur das Formular', async ({ leave }) => {
    renderOwnerArea('menu');
    const sheet = await open();
    await historySettled();
    const input = fieldOf(sheet, label);
    await leave(sheet);
    expect(question()).toBeNull();
    expect(input.isConnected).toBe(false);
    expect(sheet.isConnected).toBe(true);
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: opener })),
    );
  });

  it.each(STEPS)('$step fragt nach einer Änderung', async ({ leave }) => {
    renderOwnerArea('menu');
    const sheet = await open();
    await historySettled();
    const input = fieldOf(sheet, label);
    input.focus();
    fireEvent.change(input, { target: { value: VALUE } });

    await leave(sheet);
    expect(question()).not.toBeNull();
    answer('Weiter bearbeiten');
    expect(input.isConnected && input.value).toBe(VALUE);

    await leave(sheet);
    answer('Verwerfen');
    expect(input.isConnected).toBe(false);
    expect(sheet.isConnected).toBe(true);
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('button', { name: opener })),
    );
    await historySettled();
  });

  it('fragt bei einem Tipp daneben für das ganze Blatt', async () => {
    renderOwnerArea('menu');
    const sheet = await open();
    await historySettled();
    fireEvent.change(fieldOf(sheet, label), { target: { value: VALUE } });
    tapBeside();
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await historySettled();
  });
});

// Ein zweites Gerät benennt um, was hier gerade offen ist, und die Karte lädt neu: Hier hat niemand etwas geändert.
describe('Änderung an einem anderen Gerät', () => {
  const RENAMED = 'Umbenannt (erfunden)';

  async function reloaded(
    server: ReturnType<typeof menuServer>,
    reconnect: () => void,
  ): Promise<void> {
    const before = server.reads.menu;
    reconnect();
    await waitFor(() => expect(server.reads.menu).toBeGreaterThan(before));
    await settle();
  }

  it('löst im unberührten Blatt eines Gerichts keine Rückfrage aus', async () => {
    const server = menuServer();
    const { reconnect } = renderOwnerArea('menu', ownerApis({ api: server.api }));
    const sheet = await openItem(FUNGHI_NAME);
    await historySettled();
    await server.api.changeDetails(FUNGHI, { name: RENAMED });
    await reloaded(server, reconnect);
    expect(within(sheet).getByRole('heading', { level: 2 }).textContent).toContain(RENAMED);

    pressEscape();

    expect(question()).toBeNull();
    await waitFor(() => expect(sheet.isConnected).toBe(false));
    await historySettled();
  });

  it('lässt im Blatt eines Gerichts Getipptes nicht ohne Frage verschwinden', async () => {
    const server = menuServer();
    const { reconnect } = renderOwnerArea('menu', ownerApis({ api: server.api }));
    const sheet = await openItem(FUNGHI_NAME);
    await historySettled();
    await openSection(/^Name, Nummer und Kategorie/);
    fireEvent.change(fieldOf(sheet, 'Name des Gerichts'), { target: { value: VALUE } });
    await server.api.changeDetails(FUNGHI, { name: RENAMED });
    await reloaded(server, reconnect);

    pressEscape();
    answer('Weiter bearbeiten');

    expect(fieldOf(sheet, 'Name des Gerichts').value).toBe(VALUE);
  });

  it('löst beim unberührten Umbenennen einer Kategorie keine Rückfrage aus', async () => {
    const server = menuServer();
    const { reconnect } = renderOwnerArea('menu', ownerApis({ api: server.api }));
    const sheet = await openCategories();
    press(sheet, `Umbenennen: ${DESSERT_NAME}`);
    await historySettled();
    const input = fieldOf(sheet, 'Name');
    await server.api.renameCategory(DESSERT, RENAMED);
    await reloaded(server, reconnect);

    pressEscape();

    expect(question()).toBeNull();
    expect(input.isConnected).toBe(false);
    expect(within(sheet).getByRole('button', { name: `Umbenennen: ${RENAMED}` })).toBeTruthy();
    await historySettled();
  });
});

describe('Neue PIN', () => {
  it('nimmt keine Tastatur an, solange die Rückfrage offen ist', async () => {
    const setPin = vi.fn(() => Promise.resolve({ status: 'unclear' as const }));
    const apis = ownerApis();
    renderOwnerArea('staff', { ...apis, staffApi: { ...apis.staffApi, setPin } });
    const name = await screen.findByText(PERSON_NAME);
    const row = name.closest('li');
    if (row === null) throw new Error('keine Zeile');
    press(row, /^PIN neu/);
    const sheet = await screen.findByRole('dialog', { name: /PIN/ });
    await historySettled();
    const digits = () =>
      within(sheet)
        .getByRole('img', { name: /Ziffern$/ })
        .getAttribute('aria-label');
    for (const key of ['1', '3', '5', '7']) fireEvent.keyDown(document.body, { key });
    expect(digits()).toBe('4 von höchstens 6 Ziffern');

    pressEscape();
    expect(question()).not.toBeNull();
    fireEvent.keyDown(document.body, { key: '9' });
    fireEvent.keyDown(document.body, { key: 'Enter' });
    await act(async () => {
      await Promise.resolve();
    });
    expect(setPin).not.toHaveBeenCalled();
    answer('Weiter bearbeiten');
    expect(digits()).toBe('4 von höchstens 6 Ziffern');
    pressEscape();
    answer('Verwerfen');
    await historySettled();
  });
});
