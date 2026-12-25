import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MenuMaintenance, OrderingMenu } from '@fluvo/schemas';
import { recordLiveEntries } from '../../test/live-regions';
import type { GetMenuResult } from '../api/new-order';
import {
  deferred,
  dish,
  fakeApi,
  fakeMenuApi,
  fillBasics,
  formErrorOf,
  group,
  MAINTENANCE,
  MENU,
  openEdit,
  openNew,
  pick,
  PIZZA,
  press,
  renderOffers,
  said,
  search,
  sheetSaid,
  SIZE_32,
  text,
  type,
} from './owner-offers.test-support';
import { answer } from './unsaved-question.test-support';

// Wohin der Fokus nach einer Handlung im Blatt geht (nie ins Leere, nie auf einen löschenden Knopf nach einer
// Ablehnung), was angesagt wird (nichts doppelt, nichts nach dem Schließen noch einmal) und der Kategorie-Filter als
// Einfachwahl. Erfundene Testdaten.

afterEach(() => {
  vi.restoreAllMocks();
});

const PIZZATAG_NAME = 'Pizzatag (erfunden)';
const SOUP = '0a0a0a0a-0a0a-4a0a-8a0a-000000000009';
const SOUP_NUMBERS = Array.from({ length: 32 }, (_, index) => String(301 + index));

// Eine Kategorie mit mehr Gerichten, als die Trefferliste zeigt.
const BIG_MENU: OrderingMenu = {
  ...MENU,
  categories: [
    ...MENU.categories,
    {
      id: SOUP,
      name: 'Suppe',
      items: SOUP_NUMBERS.map((number) => ({
        id: dish(number),
        name: `Suppe ${number} (erfunden)`,
        item_number: number,
        available: true,
        variants: [
          { id: `0d0d0d0d-0d0d-4d0d-8d0d-${number.padStart(12, '0')}`, name: '', price_cents: 500 },
        ],
        options: [],
        ingredients: [],
        choice_groups: [],
      })),
    },
  ],
};
const BIG_MAINTENANCE: MenuMaintenance = {
  ...MAINTENANCE,
  categories: [...MAINTENANCE.categories, { id: SOUP, name: 'Suppe', sizes: [] }],
};

async function openNewWithMenu(menuApi = fakeMenuApi()) {
  const api = fakeApi();
  renderOffers(api, { menuApi });
  const sheet = await openNew();
  await within(sheet).findByRole('radiogroup', { name: 'Was gehört dazu' });
  return { api, sheet };
}

describe('OwnerOffers: Fokus nach einer Ablehnung am Gericht', () => {
  it('nennt ein betroffenes Gericht, das das Blatt nicht zeigt, mit Nummer und Name', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_priced',
      itemIds: [dish('23')],
    });
    renderOffers(api);
    const sheet = await openEdit('Nudeltag (erfunden)');
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    press(sheet, 'Mittwoch');
    press(sheet, 'Speichern');
    await waitFor(() =>
      expect(formErrorOf(sheet)).toBe(
        'Nr. 23 · Pizza Funghi: Für diese Größe hat das Gericht keinen Preis. Bitte die Größen prüfen.',
      ),
    );
  });

  it('setzt den Fokus auf eine vorhandene Größe, wenn die abgelehnte nach dem Neuladen fehlt', async () => {
    const menuApi = fakeMenuApi();
    const { api, sheet } = await openNewWithMenu(menuApi);
    api.create.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_in_category',
      itemIds: [],
    });
    fillBasics(sheet);
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Pizza');
    pick(within(sheet).getByRole('radiogroup', { name: 'Größe' }), '28 cm');
    menuApi.getMaintenance.mockResolvedValue({
      status: 'ok',
      maintenance: {
        ...MAINTENANCE,
        categories: MAINTENANCE.categories.map((category) =>
          category.id === PIZZA
            ? { ...category, sizes: [{ id: SIZE_32, name: '32 cm' }] }
            : category,
        ),
      },
    });
    press(sheet, 'Anlegen');
    await waitFor(() => expect(within(sheet).queryByRole('radio', { name: '28 cm' })).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(within(sheet).getByRole('radio', { name: '32 cm' })),
    );
  });
});

describe('OwnerOffers: Fokus nach dem Neuladen der Karte', () => {
  const SCHNITZELTAG_NAME = 'Schnitzeltag (erfunden)';

  // Eine Größen-Ablehnung lädt die Karte neu; die Antwort darauf lässt der Test warten.
  async function rejectSizeWithSlowMenu() {
    const api = fakeApi();
    api.update.mockResolvedValue({
      status: 'conflict',
      error: 'size_not_priced',
      itemIds: [dish('61')],
    });
    const menuApi = fakeMenuApi();
    renderOffers(api, { menuApi });
    const sheet = await openEdit(SCHNITZELTAG_NAME);
    await within(sheet).findByRole('searchbox', { name: 'Gericht hinzufügen' });
    const later = deferred<GetMenuResult>();
    menuApi.getMenu.mockReturnValueOnce(later.promise);
    press(sheet, 'Dienstag');
    press(sheet, 'Speichern');
    const sizes = group(sheet, /^Größen für Nr\. 61 · Schnitzel Wiener Art/);
    await waitFor(() => expect(sizes.contains(document.activeElement)).toBe(true));
    return { sheet, later };
  }

  async function settle(later: {
    settle: (value: GetMenuResult) => void;
    promise: Promise<GetMenuResult>;
  }) {
    await act(async () => {
      later.settle({ status: 'ok', menu: MENU });
      await later.promise;
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  it('nimmt dem Inhaber den Fokus nicht, wenn er inzwischen woanders tippt', async () => {
    const { sheet, later } = await rejectSizeWithSlowMenu();
    const name = within(sheet).getByLabelText('Name');
    name.focus();
    await settle(later);
    expect(document.activeElement).toBe(name);
  });

  it('springt nicht in ein anderes Blatt, das inzwischen offen ist', async () => {
    const { sheet, later } = await rejectSizeWithSlowMenu();
    press(sheet, 'Zurück');
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const other = await openEdit(PIZZATAG_NAME);
    await waitFor(() => expect(other.contains(document.activeElement)).toBe(true));
    const focused = document.activeElement;
    await settle(later);
    expect(document.activeElement).toBe(focused);
  });
});

describe('OwnerOffers: Fokus nach Handlungen an Gerichten', () => {
  it('geht nach „Hinzufügen“ am letzten angezeigten Treffer ins Suchfeld, nicht auf einen nicht gezeigten', async () => {
    const { sheet } = await openNewWithMenu(
      fakeMenuApi({ status: 'ok', menu: BIG_MENU }, { status: 'ok', maintenance: BIG_MAINTENANCE }),
    );
    pick(sheet, /^Einzelne Gerichte/);
    pick(group(sheet, 'Nur in Kategorie'), 'Suppe');
    expect(within(sheet).getByText('30 von 32 Treffern. Bitte genauer suchen.')).toBeTruthy();
    press(sheet, 'Hinzufügen: Nr. 330 · Suppe 330 (erfunden)');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('searchbox', { name: 'Gericht hinzufügen' }),
      ),
    );
  });

  it('geht nach „Ausnehmen“ am letzten angezeigten Treffer ins Suchfeld', async () => {
    const { sheet } = await openNewWithMenu(
      fakeMenuApi({ status: 'ok', menu: BIG_MENU }, { status: 'ok', maintenance: BIG_MAINTENANCE }),
    );
    pick(sheet, /^Ganze Kategorie/);
    pick(within(sheet).getByRole('radiogroup', { name: 'Kategorie' }), 'Suppe');
    press(sheet, 'Ausnehmen: Nr. 330 · Suppe 330 (erfunden)');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('searchbox', { name: 'Gericht ausnehmen' }),
      ),
    );
  });

  it('geht nach „Wieder aufnehmen“ auch ohne Karte auf die nächste Ausnahme, zuletzt auf die Überschrift', async () => {
    renderOffers(fakeApi(), { menuApi: fakeMenuApi({ status: 'network' }) });
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Wieder aufnehmen: Nr. 10 · Pizza Rustica');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Wieder aufnehmen: Nr. 21 · Pizza Tonno' }),
      ),
    );
    press(sheet, 'Wieder aufnehmen: Nr. 21 · Pizza Tonno');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('heading', { name: 'Ausnahmen · 0' }),
      ),
    );
  });

  it('geht nach „Entfernen“ eines Gerichts auch ohne Karte auf das nächste Gericht', async () => {
    renderOffers(fakeApi(), { menuApi: fakeMenuApi({ status: 'network' }) });
    const sheet = await openEdit('Schnitzeltag (erfunden)');
    press(sheet, 'Entfernen: Kinderschnitzel');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet).getByRole('button', { name: 'Entfernen: Nr. 61 · Schnitzel Wiener Art' }),
      ),
    );
  });

  it('geht nach „Stattdessen ausschalten“ auch bei einer Ablehnung auf „Bearbeiten“ des Angebots', async () => {
    const api = fakeApi();
    api.setActive.mockResolvedValue({ status: 'forbidden' });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Angebot entfernen');
    press(sheet, 'Stattdessen ausschalten');
    await waitFor(() => expect(api.setActive).toHaveBeenCalled());
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${PIZZATAG_NAME}` }),
      ),
    );
  });
});

describe('OwnerOffers: Ansagen im Blatt', () => {
  it('liest beim Schließen die letzte Ansage des Blatts nicht noch einmal vor', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, /^Speichern/);
    await waitFor(() => expect(sheetSaid()).toBe('Noch nichts geändert.'));
    press(sheet, 'Zurück');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said()).toBe('');
  });

  it('liest den Fehler über „Speichern“ nur über den Fokus, nicht zusätzlich als Alarm', async () => {
    const api = fakeApi();
    api.update.mockResolvedValue({ status: 'invalid', paths: [] });
    renderOffers(api);
    const sheet = await openEdit(PIZZATAG_NAME);
    type(sheet, 'Preis je Gericht in €', '5,50');
    const live = recordLiveEntries();
    press(sheet, 'Speichern');
    await waitFor(() => expect(formErrorOf(sheet)).not.toBe(''));
    const error = sheet.querySelector('[data-focus-key="offer-form-error"]');
    await waitFor(() => expect(document.activeElement).toBe(error));
    expect(error?.closest('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    expect(
      live().filter((entry) => entry.text.includes('So lässt sich das nicht speichern')),
    ).toEqual([]);
  });

  it('liest in der Rückfrage die Folgen mit', async () => {
    renderOffers(fakeApi());
    const sheet = await openEdit(PIZZATAG_NAME);
    press(sheet, 'Angebot entfernen');
    const described = (sheet.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => text(document.getElementById(id)))
      .join(' ');
    expect(described).toContain('Gilt ab der nächsten Bestellung nicht mehr.');
    expect(described).toContain('Ein entferntes Angebot kommt nicht zurück.');
  });

  it('sagt nach dem Wechsel des Kategorie-Filters die Trefferzahl an', async () => {
    const { sheet } = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    pick(group(sheet, 'Nur in Kategorie'), 'Schnitzel');
    await waitFor(() => expect(sheetSaid()).toBe('2 Treffer'));
    search(sheet, 'Kinder');
    pick(group(sheet, 'Nur in Kategorie'), 'Pasta');
    await waitFor(() => expect(sheetSaid()).toBe('Kein Treffer'));
  });
});

describe('OwnerOffers: Kategorie-Filter als Einfachwahl', () => {
  it('ist eine Radiogruppe mit sichtbarer Beschriftung, „Alle“ zuerst gewählt', async () => {
    const { sheet } = await openNewWithMenu();
    pick(sheet, /^Einzelne Gerichte/);
    const filter = within(sheet).getByRole('radiogroup', { name: 'Nur in Kategorie' });
    const labelId = filter.getAttribute('aria-labelledby') ?? '';
    expect(document.getElementById(labelId)?.classList.contains('visually-hidden')).toBe(false);
    expect(
      within(filter)
        .getAllByRole('radio')
        .map((radio) => [text(radio), radio.getAttribute('aria-checked')]),
    ).toEqual([
      ['Alle', 'true'],
      ['Pizza', 'false'],
      ['Pasta', 'false'],
      ['Schnitzel', 'false'],
    ]);
  });
});
