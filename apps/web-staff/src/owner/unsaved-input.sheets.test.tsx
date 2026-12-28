import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { goBack, historySettled } from '../../test/history-settle';
import type { OwnerView } from '../view-url';
import {
  openCategories,
  openItem,
  openNewItem,
  openPriceSheet,
  openSizes,
} from './owner-menu-access.test-support';
import { FUNGHI_NAME, SPINACI_NAME } from './owner-menu-data.test-support';
import { openComboEdit, openNewCombo } from './owner-combos.test-support';
import { openEdit, openNew } from './owner-offers.test-support';
import {
  CLOSING,
  ownerApis,
  PERSON_NAME,
  pressEscape,
  renderOwnerArea,
  type OwnerAreaApis,
  tapBeside,
  ZONE_NAME,
} from './owner-area.test-support';
import { answer, question } from './unsaved-question.test-support';

// Getipptes geht nicht verloren: Jedes Eingabe-Blatt im Inhaber-Bereich fragt nach, bevor es eine geänderte Eingabe
// verwirft — bei einem Tipp daneben, bei Escape, beim Knopf „Zurück“ und bei der Zurück-Taste. Ohne Änderung schließt es
// sofort. Die Zurück-Taste schließt immer zuerst das Blatt, nie die Seite.

interface InputSheet {
  readonly name: string;
  readonly view: OwnerView;
  readonly open: () => Promise<HTMLElement>;
  // Wenn das Blatt einen anderen Stand braucht als den üblichen.
  readonly apis?: () => OwnerAreaApis;
  // Etwas ändern; liefert, woran man nach „Weiter bearbeiten“ erkennt, dass es noch dasteht.
  readonly change: (sheet: HTMLElement) => () => string | null;
}

function field(sheet: HTMLElement, label: string | RegExp): HTMLInputElement {
  const found = within(sheet).getAllByLabelText(label)[0];
  if (!(found instanceof HTMLInputElement)) throw new Error(`kein Feld ${String(label)}`);
  return found;
}

function typed(label: string | RegExp, value: string) {
  return (sheet: HTMLElement) => {
    const input = field(sheet, label);
    input.focus();
    fireEvent.change(input, { target: { value } });
    return () => (input.isConnected ? input.value : null);
  };
}

function pressed(name: string | RegExp) {
  return (sheet: HTMLElement) => {
    const chip = within(sheet).getByRole('button', { name });
    chip.focus();
    fireEvent.click(chip);
    return () => (chip.isConnected ? chip.getAttribute('aria-pressed') : null);
  };
}

async function tap(name: string | RegExp): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name }));
}

async function openByButton(button: string | RegExp, title: string | RegExp): Promise<HTMLElement> {
  await tap(button);
  return screen.findByRole('dialog', { name: title });
}

const SHEETS: readonly InputSheet[] = [
  {
    name: 'neuer Artikel',
    view: 'menu',
    open: openNewItem,
    change: typed('Name', 'Fanta (erfunden)'),
  },
  {
    name: 'neuer Artikel, nur eine Auswahl',
    view: 'menu',
    open: openNewItem,
    change: pressed('19 %'),
  },
  {
    name: 'Artikel bearbeiten: Nummer',
    view: 'menu',
    open: () => openItem(FUNGHI_NAME),
    change: typed('Nummer · freiwillig', '26'),
  },
  {
    name: 'Artikel bearbeiten: Preis',
    view: 'menu',
    open: () => openItem(FUNGHI_NAME),
    change: typed('Groß in €', '12,90'),
  },
  {
    name: 'Artikel bearbeiten: rechtliche Angabe',
    view: 'menu',
    open: () => openItem(FUNGHI_NAME),
    change: pressed(/^19 %/),
  },
  {
    name: 'Kategorien',
    view: 'menu',
    open: openCategories,
    change: typed('Neue Kategorie', 'Salate (erfunden)'),
  },
  {
    name: 'Preis zum Zurückholen',
    view: 'menu',
    open: () => openPriceSheet(SPINACI_NAME),
    change: typed('Klein in €', '8,50'),
  },
  {
    name: 'neue Zone',
    view: 'zones',
    open: () => openByButton('Neue Zone', 'Neue Zone'),
    change: typed('Name', 'Altdorf (erfunden)'),
  },
  {
    name: 'Zone bearbeiten',
    view: 'zones',
    open: () => openByButton(`Bearbeiten: ${ZONE_NAME}`, ZONE_NAME),
    change: typed('PLZ', '99902'),
  },
  {
    name: 'Zeiten eines Tages',
    view: 'hours',
    open: () => openByButton(/^Dienstag/, 'Dienstag'),
    change: typed(/^Von/, '11:00'),
  },
  {
    name: 'Urlaub eintragen',
    view: 'hours',
    open: () => openByButton('Eintragen', 'Urlaub oder einzelner Tag'),
    change: typed('Von', '2026-12-31'),
  },
  {
    name: 'neues Angebot',
    view: 'offers',
    open: openNew,
    change: typed('Name', 'Nudeltag (erfunden)'),
  },
  {
    name: 'Angebot bearbeiten',
    view: 'offers',
    open: () => openEdit('Pizzatag (erfunden)'),
    change: typed('Preis je Gericht in €', '7,50'),
  },
  {
    name: 'neue Kombi',
    view: 'offers',
    open: openNewCombo,
    change: typed('Name', 'Familienkombi neu (erfunden)'),
  },
  {
    name: 'Kombi bearbeiten',
    view: 'offers',
    open: () => openComboEdit('Familienkombi (erfunden)'),
    change: typed('Kombipreis in €', '19,90'),
  },
  {
    name: 'Person anlegen',
    view: 'staff',
    open: () => openByButton('Person anlegen', 'Person anlegen'),
    change: typed('Name', 'Mehmet (erfunden)'),
  },
  {
    name: 'neue PIN',
    view: 'staff',
    open: () =>
      openByButton(new RegExp(`^PIN neu: ${PERSON_NAME.replace(/[()]/g, '\\$&')}`), /PIN/),
    change: (sheet) => {
      const digit = within(sheet).getByRole('button', { name: '1' });
      digit.focus();
      fireEvent.click(digit);
      return () =>
        within(sheet)
          .queryByRole('img', { name: /Ziffern$/ })
          ?.getAttribute('aria-label') ?? null;
    },
  },
  {
    name: 'Gerät einrichten',
    view: 'staff',
    open: () => openByButton('Gerät einrichten', 'Gerät einrichten'),
    change: typed(/Name des Geräts/, 'Theke (erfunden)'),
  },
  {
    name: 'Löschfrist',
    view: 'customers',
    open: () => openByButton(/Frist Kundeneintrag/, 'Frist für den Kundeneintrag'),
    change: typed('Monate', '12'),
  },
  {
    name: 'Grund beim Stornieren',
    view: 'closing',
    open: async () => {
      await tap('Beenden: Bestellung 0417');
      await tap('Storniert');
      return screen.findByRole('dialog', { name: 'Bestellung 0417 stornieren' });
    },
    change: (sheet) => {
      fireEvent.click(within(sheet).getByRole('button', { name: 'Sonstiges' }));
      const note = within(sheet).getByRole('textbox');
      note.focus();
      fireEvent.change(note, { target: { value: 'Ofen kaputt (erfunden)' } });
      return () => (note instanceof HTMLTextAreaElement && note.isConnected ? note.value : null);
    },
  },
  {
    name: 'Grund beim Wieder-Öffnen des Tages',
    view: 'closing',
    apis: () => {
      const closing = {
        ...CLOSING,
        open_orders: [],
        counts: { ...CLOSING.counts, open: 0 },
        closed: {
          closing_id: 'cccccccc-cccc-4ccc-8ccc-ccccccccc061',
          closed_at: '2026-10-06T19:41:00.000Z',
          closed_by_name: 'Inhaber Test (erfunden)',
        },
      };
      const apis = ownerApis();
      return {
        ...apis,
        closingApi: {
          ...apis.closingApi,
          getClosing: () => Promise.resolve({ status: 'ok', closing }),
        },
      };
    },
    open: () => openByButton('Tag wieder öffnen', /wieder öffnen\?$/),
    change: pressed('Aus Versehen abgeschlossen'),
  },
];

const WAYS = [
  { way: 'Tipp daneben', leave: () => Promise.resolve(tapBeside()) },
  { way: 'Escape', leave: () => Promise.resolve(pressEscape()) },
  { way: 'Zurück-Taste', leave: goBack },
  {
    way: 'Knopf „Zurück“',
    leave: () => {
      const sheets = screen.getAllByRole('dialog');
      const top = sheets[sheets.length - 1];
      if (top === undefined) throw new Error('kein Blatt offen');
      const close = within(top).getByRole('button', { name: 'Zurück' });
      close.focus();
      fireEvent.click(close, { detail: 0 });
      return Promise.resolve();
    },
  },
] as const;

// Was sich neben dem offenen Dialog noch bedienen ließe. Ein Seitenwechsel dort verwürfe die Eingabe ohne Frage.
function reachableBeside(dialog: HTMLElement | null): readonly (string | null)[] {
  return [...document.querySelectorAll('a[href], button, input, select, textarea')]
    .filter((element) => dialog?.contains(element) !== true && element.closest('[inert]') === null)
    .map((element) => element.textContent);
}

// Je Blatt nur zwei Aufbauten des ganzen Bereichs: Die vier Wege laufen darin nacheinander.
describe.each(SHEETS)('$name', ({ view, open, change, apis }) => {
  it('schließt ohne Änderung auf jedem Weg sofort', async () => {
    const { onLeave, path } = renderOwnerArea(view, apis?.());
    for (const { way, leave } of WAYS) {
      const sheet = await open();
      await historySettled();

      await leave();

      await waitFor(() => expect(sheet.isConnected, way).toBe(false));
      expect(question(), way).toBeNull();
      await historySettled();
      expect(window.location.pathname, way).toBe(path);
    }
    expect(onLeave).not.toHaveBeenCalled();
  });

  it('fragt nach einer Änderung auf jedem Weg, behält sie und schließt nach „Verwerfen“', async () => {
    const { onLeave, path } = renderOwnerArea(view, apis?.());
    expect(reachableBeside(null)).toContain('Übersicht');
    const sheet = await open();
    await historySettled();
    const kept = change(sheet);
    const before = kept();
    expect(before).not.toBeNull();
    expect(reachableBeside(sheet)).toEqual([]);
    for (const { way, leave } of WAYS) {
      const focused = document.activeElement;

      await leave();

      expect(question(), way).not.toBeNull();
      expect(sheet.closest('[inert]'), way).not.toBeNull();
      expect(reachableBeside(question()), way).toEqual([]);
      answer('Weiter bearbeiten');
      expect(question(), way).toBeNull();
      expect(sheet.isConnected, way).toBe(true);
      expect(sheet.closest('[inert]'), way).toBeNull();
      expect(kept(), way).toBe(before);
      // Der Fokus steht wieder im Blatt: in der Eingabe oder auf dem Knopf, mit dem man es verlassen wollte.
      expect(sheet.contains(document.activeElement), way).toBe(true);
      if (document.activeElement !== focused) {
        expect(document.activeElement?.textContent, way).toBe('Zurück');
      }
      await historySettled();
      expect(window.location.pathname, way).toBe(path);
    }

    await goBack();
    answer('Verwerfen');

    await waitFor(() => expect(sheet.isConnected).toBe(false));
    expect(question()).toBeNull();
    await historySettled();
    expect(window.location.pathname).toBe(path);
    expect(onLeave).not.toHaveBeenCalled();
  });
});

describe('Größen einer Kategorie', () => {
  it('führt ohne Änderung mit der Zurück-Taste zu den Kategorien', async () => {
    renderOwnerArea('menu');
    const sizes = await openSizes();
    await historySettled();
    await goBack();
    await waitFor(() => expect(sizes.isConnected).toBe(false));
    expect(screen.getByRole('dialog', { name: 'Kategorien' })).toBeTruthy();
  });

  it('fragt nach einer getippten neuen Größe', async () => {
    renderOwnerArea('menu');
    const sizes = await openSizes();
    await historySettled();
    const kept = typed('Neue Größe', 'Mini (erfunden)')(sizes);
    await goBack();
    answer('Weiter bearbeiten');
    expect(kept()).toBe('Mini (erfunden)');
    pressEscape();
    answer('Verwerfen');
    await waitFor(() => expect(sizes.isConnected).toBe(false));
    expect(screen.getByRole('dialog', { name: 'Kategorien' })).toBeTruthy();
  });

  it('fragt auch, wenn „Größen“ einen getippten Kategorie-Namen verwerfen würde', async () => {
    renderOwnerArea('menu');
    const categories = await openCategories();
    const kept = typed('Neue Kategorie', 'Salate (erfunden)')(categories);
    fireEvent.click(within(categories).getByRole('button', { name: /^Größen \(3\): Pizza/ }));
    answer('Weiter bearbeiten');
    expect(kept()).toBe('Salate (erfunden)');
    fireEvent.click(within(categories).getByRole('button', { name: /^Größen \(3\): Pizza/ }));
    answer('Verwerfen');
    expect(await screen.findByRole('dialog', { name: /^Größen: Pizza/ })).toBeTruthy();
  });
});
