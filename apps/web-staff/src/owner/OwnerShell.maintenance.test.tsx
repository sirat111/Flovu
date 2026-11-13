import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type MenuMaintenance, type OrderingMenu } from '@fluvo/schemas';
import type {
  CategoryCommandOutcome,
  CreateCategoryOutcome,
  CreateSizeOutcome,
  OwnerMenuApi,
  SizeCommandOutcome,
} from '../api/owner-menu';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Was die Seite nach einem Befehl im Blatt „Kategorien“ oder „Größen“ tut: was sie ansagt, wann sie schweigt, weil das
// Blatt die Ablehnung selbst zeigt, dass sie danach neu liest, eine veraltete Lesung verwirft und eine abgelaufene
// Sitzung meldet. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const PASTA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
const NEW_CATEGORY = '0a0a0a0a-0a0a-4a0a-8a0a-000000000099';
const MARGHERITA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const SPAGHETTI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const STANDARD = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const SIZE_SMALL = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SIZE_LARGE = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const SIZE_NEW = '0d0d0d0d-0d0d-4d0d-8d0d-000000000099';

const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';

function menuOf(): OrderingMenu {
  const item = (id: string, name: string) => ({
    id,
    name,
    item_number: null,
    available: true,
    variants: [{ id: STANDARD, name: 'Standard', price_cents: 850 }],
    options: [],
    ingredients: [],
  });
  return OrderingMenuSchema.parse({
    categories: [
      { id: PIZZA, name: 'Pizza', items: [item(MARGHERITA, 'Pizza Margherita (erfunden)')] },
      { id: PASTA, name: 'Pasta', items: [item(SPAGHETTI, 'Spaghetti (erfunden)')] },
    ],
    incomplete: [],
  });
}

interface Category {
  readonly id: string;
  readonly name: string;
}

interface Size {
  readonly id: string;
  readonly name: string;
  readonly priced_items: number;
  readonly sole_items: number;
}

interface FakeOptions {
  // Antworten der Befehle; ohne Angabe wie der Server.
  readonly create?: () => CreateCategoryOutcome | undefined;
  readonly rename?: () => CategoryCommandOutcome | undefined;
  readonly remove?: () => CategoryCommandOutcome | undefined;
  readonly createSize?: () => CreateSizeOutcome | undefined;
  readonly renameSize?: () => SizeCommandOutcome | undefined;
  readonly moveSize?: () => SizeCommandOutcome | undefined;
  readonly removeSize?: () => SizeCommandOutcome | undefined;
  // Gesetzt: Das Anlegen einer Größe antwortet erst danach.
  readonly createSizeWait?: Promise<void>;
}

function fakeApi(options: FakeOptions = {}) {
  let categories: Category[] = [
    { id: PIZZA, name: 'Pizza' },
    { id: PASTA, name: 'Pasta' },
    { id: DRINKS, name: 'Getränke' },
  ];
  let sizes: Size[] = [
    { id: SIZE_SMALL, name: 'klein', priced_items: 1, sole_items: 0 },
    { id: SIZE_LARGE, name: 'groß', priced_items: 0, sole_items: 0 },
  ];
  // Pasta zählt in der Pflege als leer und lässt sich entfernen; Pizza hat ein Gericht.
  const counts: Record<string, number> = { [PIZZA]: 1 };
  // Der Stand im Moment der Anfrage: Eine Lesung, die länger braucht, bringt ihn erst später.
  const snapshot = (): MenuMaintenance => ({
    categories: categories.map((c) => ({
      ...c,
      item_count: counts[c.id] ?? 0,
      sizes: c.id === PIZZA ? sizes : [],
    })),
    archived: [],
    items: [],
  });
  const calls = { menu: 0, maintenance: 0, maintenanceAnswered: 0 };
  // Gesetzt: Die nächste Pflege-Lesung antwortet erst, wenn `release` gerufen wird.
  let holdNext = false;
  let release: () => void = () => undefined;
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => {
      calls.menu += 1;
      return Promise.resolve({ status: 'ok', menu: menuOf() });
    },
    getMaintenance: async () => {
      calls.maintenance += 1;
      const answer = snapshot();
      if (holdNext) {
        holdNext = false;
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      }
      calls.maintenanceAnswered += 1;
      return { status: 'ok', maintenance: answer };
    },
    createItem: unclear,
    changePrices: unclear,
    changeDetails: unclear,
    changeLegal: unclear,
    setAvailability: unclear,
    archiveItem: unclear,
    restoreItem: unclear,
    createIngredient: unclear,
    updateIngredient: unclear,
    archiveIngredient: unclear,
    createOption: unclear,
    changeOptionPrices: unclear,
    archiveOption: unclear,
    restoreOption: unclear,
    createCategory: (body) => {
      const special = options.create?.();
      if (special !== undefined) return Promise.resolve(special);
      categories = [...categories, { id: NEW_CATEGORY, name: body.name.trim() }];
      return Promise.resolve({ status: 'ok', categoryId: NEW_CATEGORY });
    },
    renameCategory: (id, name) => {
      const special = options.rename?.();
      if (special !== undefined) return Promise.resolve(special);
      categories = categories.map((c) => (c.id === id ? { ...c, name } : c));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    moveCategory: (id, position) => {
      const moving = categories.find((c) => c.id === id);
      if (moving === undefined) return Promise.resolve({ status: 'not_found' });
      const rest = categories.filter((c) => c.id !== id);
      rest.splice(position, 0, moving);
      categories = rest;
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeCategory: (id) => {
      const special = options.remove?.();
      if (special !== undefined) return Promise.resolve(special);
      categories = categories.filter((c) => c.id !== id);
      return Promise.resolve({ status: 'ok', changed: true });
    },
    createSize: async (_categoryId, body) => {
      await options.createSizeWait;
      const special = options.createSize?.();
      if (special !== undefined) return special;
      sizes = [...sizes, { id: SIZE_NEW, name: body.name, priced_items: 0, sole_items: 0 }];
      return { status: 'ok', sizeId: SIZE_NEW };
    },
    renameSize: (id, name) => {
      const special = options.renameSize?.();
      if (special !== undefined) return Promise.resolve(special);
      sizes = sizes.map((z) => (z.id === id ? { ...z, name } : z));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    moveSize: (id, position) => {
      const special = options.moveSize?.();
      if (special !== undefined) return Promise.resolve(special);
      const moving = sizes.find((z) => z.id === id);
      if (moving === undefined) return Promise.resolve({ status: 'not_found' });
      const rest = sizes.filter((z) => z.id !== id);
      rest.splice(position, 0, moving);
      sizes = rest;
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeSize: (id) => {
      const special = options.removeSize?.();
      if (special !== undefined) return Promise.resolve(special);
      sizes = sizes.filter((z) => z.id !== id);
      return Promise.resolve({ status: 'ok', changed: true });
    },
    setSizePrice: unclear,
    removeSizePrice: unclear,
    createChoiceGroup: unclear,
    renameChoiceGroup: unclear,
    removeChoiceGroup: unclear,
    createChoice: unclear,
    updateChoice: unclear,
    removeChoice: unclear,
    copyChoiceGroups: unclear,
    assignPriceSize: unclear,
    setSinglePrice: unclear,
  };
  return {
    api,
    calls,
    holdNextMaintenance: () => {
      holdNext = true;
    },
    releaseMaintenance: () => release(),
  };
}

function renderPage(fake = fakeApi()) {
  const onSessionExpired = vi.fn();
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={onSessionExpired}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return { ...fake, onSessionExpired };
}

function sizesSheet(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Größen: Pizza' });
}

function rowsOf(dialog: HTMLElement): readonly string[] {
  return within(within(dialog).getByRole('list'))
    .getAllByRole('listitem')
    .map((li) => li.querySelector('b')?.textContent ?? '');
}

function statusOf(dialog: HTMLElement): string {
  return within(dialog).getByRole('status').textContent ?? '';
}

function press(dialog: HTMLElement, name: string | RegExp): void {
  fireEvent.click(within(dialog).getByRole('button', { name }));
}

async function openCategories(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Kategorien' }));
  const dialog = await screen.findByRole('dialog', { name: 'Kategorien' });
  await waitFor(() => expect(rowsOf(dialog)).toEqual(['Pizza', 'Pasta', 'Getränke']));
  return dialog;
}

async function openSizes(): Promise<HTMLElement> {
  press(await openCategories(), 'Größen (2): Pizza');
  const dialog = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
  expect(rowsOf(dialog)).toEqual(['klein', 'groß']);
  return dialog;
}

function rename(dialog: HTMLElement, from: string, to: string): void {
  press(dialog, `Umbenennen: ${from}`);
  fireEvent.change(within(dialog).getByLabelText('Name'), { target: { value: to } });
  press(dialog, 'Speichern');
}

function chip(name: string): HTMLElement {
  return within(screen.getByRole('group', { name: 'Kategorie' })).getByRole('button', { name });
}

describe('Speisekarte: Ansagen und Nachladen nach Pflegebefehlen', () => {
  describe('Kategorien', () => {
    it('sagt das Anlegen mit dem ganzen Satz an und liest danach Karte und Pflege neu', async () => {
      const fake = renderPage();
      const dialog = await openCategories();
      const before = { ...fake.calls };
      fireEvent.change(within(dialog).getByLabelText('Neue Kategorie'), {
        target: { value: 'Dessert' },
      });
      press(dialog, 'Anlegen');
      await waitFor(() =>
        expect(statusOf(dialog)).toBe('Dessert angelegt. Neue Artikel können jetzt hinein.'),
      );
      await waitFor(() => expect(fake.calls.maintenance).toBe(before.maintenance + 1));
      expect(fake.calls.menu).toBe(before.menu + 1);
    });

    it('sagt das Umbenennen an', async () => {
      renderPage();
      const dialog = await openCategories();
      rename(dialog, 'Pasta', 'Nudeln');
      await waitFor(() => expect(statusOf(dialog)).toBe('Kategorie heißt jetzt Nudeln.'));
      expect(rowsOf(dialog)).toEqual(['Pizza', 'Nudeln', 'Getränke']);
    });

    it('sagt das Entfernen an und liest danach neu', async () => {
      const fake = renderPage();
      const dialog = await openCategories();
      const before = fake.calls.maintenance;
      press(dialog, 'Entfernen: Pasta');
      press(dialog, /^Entfernen$/);
      await waitFor(() => expect(statusOf(dialog)).toBe('Pasta entfernt.'));
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
    });

    it('hebt den Filter auf die entfernte Kategorie auf', async () => {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Pasta' }));
      expect(chip('Pasta').getAttribute('aria-pressed')).toBe('true');
      const dialog = await openCategories();
      press(dialog, 'Entfernen: Pasta');
      press(dialog, /^Entfernen$/);
      await waitFor(() => expect(statusOf(dialog)).toBe('Pasta entfernt.'));
      press(dialog, 'Zurück');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(chip('Alle').getAttribute('aria-pressed')).toBe('true');
    });

    it('lässt einen Filter auf eine andere Kategorie stehen', async () => {
      renderPage();
      fireEvent.click(await screen.findByRole('button', { name: 'Pizza' }));
      const dialog = await openCategories();
      press(dialog, 'Entfernen: Pasta');
      press(dialog, /^Entfernen$/);
      await waitFor(() => expect(statusOf(dialog)).toBe('Pasta entfernt.'));
      press(dialog, 'Zurück');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(chip('Pizza').getAttribute('aria-pressed')).toBe('true');
      expect(chip('Alle').getAttribute('aria-pressed')).toBe('false');
    });

    it('sagt eine Ablehnung nicht an, solange das Blatt sie selbst zeigt, und liest trotzdem neu', async () => {
      const fake = renderPage(fakeApi({ rename: () => ({ status: 'name_taken' }) }));
      const dialog = await openCategories();
      const before = fake.calls.maintenance;
      rename(dialog, 'Pasta', 'Nudeln');
      expect(await within(dialog).findByText('Nudeln gibt es schon.')).toBeTruthy();
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
      expect(statusOf(dialog)).toBe('');
    });

    it('sagt „gibt es nicht mehr“ beim Entfernen auch mit offenem Blatt an', async () => {
      renderPage(fakeApi({ remove: () => ({ status: 'not_found' }) }));
      const dialog = await openCategories();
      press(dialog, 'Entfernen: Pasta');
      press(dialog, /^Entfernen$/);
      await waitFor(() => expect(statusOf(dialog)).toBe(GONE));
    });

    it('meldet eine abgelaufene Sitzung genau einmal, sagt nichts an und liest neu', async () => {
      const fake = renderPage(fakeApi({ create: () => ({ status: 'session_expired' }) }));
      const dialog = await openCategories();
      const before = fake.calls.maintenance;
      fireEvent.change(within(dialog).getByLabelText('Neue Kategorie'), {
        target: { value: 'Dessert' },
      });
      press(dialog, 'Anlegen');
      await waitFor(() => expect(fake.onSessionExpired).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
      expect(statusOf(dialog)).toBe('');
      expect(rowsOf(dialog)).toEqual(['Pizza', 'Pasta', 'Getränke']);
    });

    it('verwirft eine Lesung, die nach einer neueren ankommt', async () => {
      const fake = renderPage();
      const dialog = await openCategories();
      // Die Lesung nach dem Umbenennen hängt; die nach dem Verschieben kommt vorher an.
      fake.holdNextMaintenance();
      rename(dialog, 'Pasta', 'Nudeln');
      await waitFor(() => expect(statusOf(dialog)).toBe('Kategorie heißt jetzt Nudeln.'));
      press(dialog, 'Getränke nach oben');
      await waitFor(() => expect(rowsOf(dialog)).toEqual(['Pizza', 'Getränke', 'Nudeln']));
      await waitFor(() => expect(fake.calls.maintenanceAnswered).toBe(fake.calls.maintenance - 1));
      fake.releaseMaintenance();
      await waitFor(() => expect(fake.calls.maintenanceAnswered).toBe(fake.calls.maintenance));
      expect(rowsOf(dialog)).toEqual(['Pizza', 'Getränke', 'Nudeln']);
    });
  });

  describe('Größen', () => {
    it('sagt das Umbenennen an', async () => {
      renderPage();
      const dialog = await openSizes();
      rename(dialog, 'groß', 'Familie');
      await waitFor(() => expect(statusOf(dialog)).toBe('Größe heißt jetzt Familie.'));
      expect(rowsOf(dialog)).toEqual(['klein', 'Familie']);
    });

    it('sagt den neuen Platz nach dem Verschieben an', async () => {
      renderPage();
      const dialog = await openSizes();
      press(dialog, 'groß nach oben');
      await waitFor(() =>
        expect(statusOf(dialog)).toBe(
          'groß steht jetzt an Platz 1. Gilt ab sofort für Karte und Annahme.',
        ),
      );
    });

    it('sagt das Entfernen an und liest danach Karte und Pflege neu', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      const before = { ...fake.calls };
      press(dialog, 'Entfernen: groß');
      press(dialog, /^Entfernen$/);
      await waitFor(() =>
        expect(statusOf(dialog)).toBe(
          'groß entfernt. Aufgenommene Bestellungen bleiben, wie sie sind.',
        ),
      );
      await waitFor(() => expect(fake.calls.maintenance).toBe(before.maintenance + 1));
      expect(fake.calls.menu).toBe(before.menu + 1);
    });

    it('sagt „gibt es nicht mehr“ an, wenn die Größe weg ist, die Kategorie aber noch da', async () => {
      renderPage(fakeApi({ renameSize: () => ({ status: 'not_found' }) }));
      const dialog = await openSizes();
      rename(dialog, 'groß', 'Familie');
      await waitFor(() => expect(statusOf(dialog)).toBe(GONE));
      expect(sizesSheet()).toBe(dialog);
    });

    it('sagt eine Ablehnung nicht an, solange das Blatt der Größen sie zeigt', async () => {
      const fake = renderPage(fakeApi({ createSize: () => ({ status: 'name_taken' }) }));
      const dialog = await openSizes();
      const before = fake.calls.maintenance;
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), {
        target: { value: 'Party' },
      });
      press(dialog, 'Anlegen');
      expect(await within(dialog).findByText('Party gibt es in Pizza schon.')).toBeTruthy();
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
      expect(statusOf(dialog)).toBe('');
    });

    it('sagt einen unklaren Ausgang nicht an, das Blatt zeigt ihn, und liest neu', async () => {
      const fake = renderPage(fakeApi({ moveSize: () => ({ status: 'unclear' }) }));
      const dialog = await openSizes();
      const before = fake.calls.maintenance;
      press(dialog, 'groß nach oben');
      expect(await within(dialog).findByText(/^Keine sichere Antwort vom Server/)).toBeTruthy();
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
      expect(statusOf(dialog)).toBe('');
    });

    it('meldet eine abgelaufene Sitzung genau einmal und sagt nichts an', async () => {
      const fake = renderPage(fakeApi({ removeSize: () => ({ status: 'session_expired' }) }));
      const dialog = await openSizes();
      const before = fake.calls.maintenance;
      press(dialog, 'Entfernen: groß');
      press(dialog, /^Entfernen$/);
      await waitFor(() => expect(fake.onSessionExpired).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(fake.calls.maintenance).toBe(before + 1));
      expect(statusOf(dialog)).toBe('');
      // Nichts ist lokal entfernt; die Zeile „groß“ steht noch mit ihrer Rückfrage da.
      expect(rowsOf(dialog)).toHaveLength(2);
      expect(rowsOf(dialog)[0]).toBe('klein');
    });

    it('sagt eine Ablehnung an, die erst nach dem Schließen beider Blätter kommt', async () => {
      let answer: () => void = () => undefined;
      const wait = new Promise<void>((resolve) => {
        answer = resolve;
      });
      renderPage(
        fakeApi({
          createSizeWait: wait,
          createSize: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }),
        }),
      );
      const dialog = await openSizes();
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), {
        target: { value: 'Party' },
      });
      press(dialog, 'Anlegen');
      press(dialog, 'Zurück');
      press(await screen.findByRole('dialog', { name: 'Kategorien' }), 'Zurück');
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      answer();
      await waitFor(() =>
        expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(
          'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
        ),
      );
    });
  });
});
