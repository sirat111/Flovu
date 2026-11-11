import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type CreateMenuCategoryBody,
  type MenuMaintenance,
  type OrderingMenu,
} from '@fluvo/schemas';
import type {
  CategoryCommandOutcome,
  CreateCategoryOutcome,
  CreateSizeOutcome,
  OwnerMenuApi,
  SizeCommandOutcome,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Kategorien pflegen (Prototyp inhaber-speisekarte, Blatt „Kategorien“, FA-12): anlegen, umbenennen, mit Pfeilen oder
// Ziehen verschieben, leer entfernen. Was danach dasteht, kommt vom Server; eine Kategorie mit Gerichten lässt sich
// nicht entfernen und sagt warum. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const PASTA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
const NEW_CATEGORY = '0a0a0a0a-0a0a-4a0a-8a0a-000000000099';
const MARGHERITA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const LIMO = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';

const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const SIZE_SMALL = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SIZE_LARGE = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const SIZE_NEW = '0d0d0d0d-0d0d-4d0d-8d0d-000000000099';

interface Size {
  readonly id: string;
  readonly name: string;
  readonly priced_items: number;
  readonly sole_items: number;
}

interface Category {
  readonly id: string;
  readonly name: string;
}

function menuOf(): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA,
        name: 'Pizza',
        items: [
          {
            id: MARGHERITA,
            name: 'Pizza Margherita (erfunden)',
            item_number: '23',
            available: true,
            variants: [{ id: SMALL, name: 'Standard', price_cents: 850 }],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

interface FakeOptions {
  readonly create?: () => CreateCategoryOutcome | undefined;
  readonly rename?: () => CategoryCommandOutcome | undefined;
  readonly remove?: () => CategoryCommandOutcome | undefined;
  readonly move?: () => CategoryCommandOutcome | undefined;
  // `false`: Die Pflege-Lesung scheitert.
  readonly maintenanceOk?: () => boolean;
  // Gesetzt: Die Pflege-Lesung antwortet erst, wenn das Versprechen erfüllt ist.
  readonly maintenanceWait?: () => Promise<void> | undefined;
  // Gesetzt: Das Anlegen antwortet erst danach.
  readonly createWait?: Promise<void>;
  // Der Server führt aus, die Antwort geht aber verloren (`unclear`), beim ersten Mal.
  readonly createLostOnce?: boolean;
  readonly removeLostOnce?: boolean;
  readonly initial?: readonly Category[];
  // Antworten der Größen-Befehle; ohne Angabe wie der Server.
  readonly createSize?: () => CreateSizeOutcome | undefined;
  readonly renameSize?: () => SizeCommandOutcome | undefined;
  readonly removeSize?: (id: string) => SizeCommandOutcome | undefined;
  // Gesetzt: Das Anlegen einer Größe antwortet erst danach.
  readonly createSizeWait?: Promise<void>;
  // `true`: Die Pflege-Lesung kennt die Größen der Kategorien (noch) nicht.
  readonly withoutSizes?: () => boolean;
  // `true`: Pizza ist inzwischen entfernt (ab der nächsten Lesung).
  readonly pizzaGone?: () => boolean;
}

function fakeApi(options: FakeOptions = {}) {
  let categories: Category[] = [
    ...(options.initial ?? [
      { id: PIZZA, name: 'Pizza' },
      { id: PASTA, name: 'Pasta' },
      { id: DRINKS, name: 'Getränke' },
    ]),
  ];
  // Wie der Server: Derselbe Schlüssel liefert dieselbe Kategorie.
  const byKey = new Map<string, string>();
  let createLost = options.createLostOnce === true;
  let removeLost = options.removeLostOnce === true;
  // Pizza hat ein Gericht auf der Karte, Getränke nur ein von der Karte genommenes, Pasta keins.
  const counts: Record<string, number> = { [PIZZA]: 1, [DRINKS]: 1 };
  // Pizza hat Größen (ADR 0054): „klein“ ist für Margherita der einzige Preis, „groß“ hat noch keinen.
  let sizes: Size[] = [
    { id: SIZE_SMALL, name: 'klein', priced_items: 1, sole_items: 1 },
    { id: SIZE_LARGE, name: 'groß', priced_items: 0, sole_items: 0 },
  ];
  const maintenance = (): MenuMaintenance => ({
    categories: categories
      .filter((c) => !(c.id === PIZZA && options.pizzaGone?.() === true))
      .map((c) => ({
        ...c,
        item_count: counts[c.id] ?? 0,
        ...(options.withoutSizes?.() === true ? {} : { sizes: c.id === PIZZA ? sizes : [] }),
      })),
    archived: [
      {
        id: LIMO,
        name: 'Alte Limo (erfunden)',
        item_number: null,
        category_id: DRINKS,
        archived_at: '2026-10-01T00:00:00.000Z',
        variants: [{ id: SMALL, name: 'Standard', price_cents: 300 }],
      },
    ],
    items: [{ id: MARGHERITA, tax_rate: 'reduced', allergens: ['gluten'], removed_options: [] }],
  });
  const calls = {
    create: [] as CreateMenuCategoryBody[],
    rename: [] as { id: string; name: string }[],
    move: [] as { id: string; position: number }[],
    remove: [] as string[],
    createSize: [] as { categoryId: string; name: string }[],
    removeSize: [] as string[],
    renameSize: [] as { id: string; name: string }[],
    moveSize: [] as { id: string; position: number }[],
    maintenance: 0,
  };
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: menuOf() }),
    getMaintenance: async () => {
      calls.maintenance += 1;
      await options.maintenanceWait?.();
      return options.maintenanceOk?.() === false
        ? { status: 'failed' }
        : { status: 'ok', maintenance: maintenance() };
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
    createCategory: async (body) => {
      calls.create.push(body);
      await options.createWait;
      const special = options.create?.();
      if (special !== undefined) return special;
      const earlier = byKey.get(body.idempotency_key);
      if (earlier !== undefined) return { status: 'ok', categoryId: earlier };
      categories = [...categories, { id: NEW_CATEGORY, name: body.name.trim() }];
      byKey.set(body.idempotency_key, NEW_CATEGORY);
      if (createLost) {
        createLost = false;
        return { status: 'unclear' };
      }
      return { status: 'ok', categoryId: NEW_CATEGORY };
    },
    renameCategory: (id, name) => {
      calls.rename.push({ id, name });
      const special = options.rename?.();
      if (special !== undefined) return Promise.resolve(special);
      categories = categories.map((c) => (c.id === id ? { ...c, name } : c));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    moveCategory: (id, position) => {
      calls.move.push({ id, position });
      const special = options.move?.();
      if (special !== undefined) return Promise.resolve(special);
      const moving = categories.find((c) => c.id === id);
      if (moving === undefined) return Promise.resolve({ status: 'not_found' });
      const rest = categories.filter((c) => c.id !== id);
      rest.splice(position, 0, moving);
      categories = rest;
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeCategory: (id) => {
      calls.remove.push(id);
      const special = options.remove?.();
      if (special !== undefined) return Promise.resolve(special);
      categories = categories.filter((c) => c.id !== id);
      if (removeLost) {
        removeLost = false;
        return Promise.resolve({ status: 'unclear' });
      }
      return Promise.resolve({ status: 'ok', changed: true });
    },
    createSize: async (categoryId, body) => {
      calls.createSize.push({ categoryId, name: body.name });
      await options.createSizeWait;
      const special = options.createSize?.();
      if (special !== undefined) return special;
      sizes = [...sizes, { id: SIZE_NEW, name: body.name, priced_items: 0, sole_items: 0 }];
      return { status: 'ok', sizeId: SIZE_NEW };
    },
    renameSize: (id, name) => {
      calls.renameSize.push({ id, name });
      const special = options.renameSize?.();
      if (special !== undefined) return Promise.resolve(special);
      sizes = sizes.map((z) => (z.id === id ? { ...z, name } : z));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    moveSize: (id, position) => {
      calls.moveSize.push({ id, position });
      const moving = sizes.find((z) => z.id === id);
      if (moving === undefined) return Promise.resolve({ status: 'not_found' });
      const rest = sizes.filter((z) => z.id !== id);
      rest.splice(position, 0, moving);
      sizes = rest;
      return Promise.resolve({ status: 'ok', changed: true });
    },
    removeSize: (id) => {
      calls.removeSize.push(id);
      const special = options.removeSize?.(id);
      if (special !== undefined) return Promise.resolve(special);
      if (id === SIZE_SMALL) {
        return Promise.resolve({
          status: 'would_leave_item_without_price',
          itemIds: [MARGHERITA],
        });
      }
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
  return { api, calls };
}

function renderPage(fake = fakeApi(), connection: ConnectionStatus = 'online') {
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={connection}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>,
  );
  return fake;
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog', { name: 'Kategorien' });
}

async function openCategories(): Promise<HTMLElement> {
  fireEvent.click(await screen.findByRole('button', { name: 'Kategorien' }));
  return screen.findByRole('dialog', { name: 'Kategorien' });
}

function rows(): readonly string[] {
  return within(within(sheet()).getByRole('list'))
    .getAllByRole('listitem')
    .map((li) => {
      const name = li.querySelector('b')?.textContent;
      return name ?? '';
    });
}

// Wie ein Finger am Tablet: erst eine Berührung im Blatt, dann ein einfacher Klick. Ein frisch eingehängtes Blatt
// zählt einen Klick erst nach einer Berührung in ihm.
function tap(element: HTMLElement): void {
  const dialog = element.closest<HTMLElement>('[role="dialog"]');
  if (dialog !== null) fireEvent.pointerDown(dialog);
  fireEvent.click(element, { detail: 1 });
}

function press(name: string | RegExp): void {
  fireEvent.click(within(sheet()).getByRole('button', { name }));
}

function field(label: string): HTMLInputElement {
  const input = within(sheet()).getByLabelText(label);
  if (!(input instanceof HTMLInputElement)) throw new Error('kein Eingabefeld');
  return input;
}

describe('Speisekarte: Kategorien', () => {
  it('zeigt die Kategorien in der Reihenfolge der Karte mit der Zahl ihrer Gerichte', async () => {
    renderPage();
    const dialog = await openCategories();
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Pasta', 'Getränke']));
    expect(within(dialog).getByText('1 Artikel')).toBeTruthy();
    expect(within(dialog).getByText('Leer')).toBeTruthy();
    expect(within(dialog).getByText('1 von der Karte genommen')).toBeTruthy();
    expect(
      within(dialog).getByText(
        /In dieser Reihenfolge erscheinen sie auf der Karte und in der Annahme/,
      ),
    ).toBeTruthy();
  });

  it('legt eine Kategorie mit Schlüssel an, und neue Artikel können hinein', async () => {
    const fake = renderPage();
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: '  Dessert ' } });
    press('Anlegen');
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Pasta', 'Getränke', 'Dessert']));
    expect(fake.calls.create).toEqual([{ name: 'Dessert', idempotency_key: expect.any(String) }]);
    expect(field('Neue Kategorie').value).toBe('');
    await waitFor(() =>
      expect(within(sheet()).getByRole('status').textContent).toContain('Dessert angelegt.'),
    );

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Neuer Artikel' }));
    const newSheet = await screen.findByRole('dialog', { name: 'Neuer Artikel' });
    expect(within(newSheet).getByRole('button', { name: 'Dessert' })).toBeTruthy();
  });

  it('prüft den Namen vorher: leer oder schon vergeben geht nicht hinaus', async () => {
    const fake = renderPage();
    await openCategories();
    press('Anlegen');
    expect(await within(sheet()).findByText('Bitte einen Namen eingeben.')).toBeTruthy();
    fireEvent.change(field('Neue Kategorie'), { target: { value: ' pizza ' } });
    press('Anlegen');
    expect(await within(sheet()).findByText('Pizza gibt es schon.')).toBeTruthy();
    expect(field('Neue Kategorie').getAttribute('aria-invalid')).toBe('true');
    expect(fake.calls.create).toEqual([]);
  });

  it('zeigt name_taken des Servers am Feld', async () => {
    const fake = renderPage(fakeApi({ create: () => ({ status: 'name_taken' }) }));
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Salate' } });
    press('Anlegen');
    expect(await within(sheet()).findByText('Salate gibt es schon.')).toBeTruthy();
    expect(fake.calls.create).toHaveLength(1);
  });

  it('verschiebt mit den Pfeilen und lässt den Fokus auf dem Pfeil der Kategorie', async () => {
    const fake = renderPage();
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press('Getränke nach oben');
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Getränke', 'Pasta']));
    expect(fake.calls.move).toEqual([{ id: DRINKS, position: 1 }]);
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('Getränke nach oben'),
    );
    press('Getränke nach oben');
    await waitFor(() => expect(rows()).toEqual(['Getränke', 'Pizza', 'Pasta']));
    // Ganz oben angekommen: Der Fokus wechselt auf den anderen Pfeil, der Pfeil nach oben ist gesperrt.
    await waitFor(() =>
      expect(document.activeElement?.textContent).toContain('Getränke nach unten'),
    );
    const up = within(sheet()).getByRole('button', { name: /Getränke nach oben/ });
    expect(up.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(up);
    expect(fake.calls.move).toHaveLength(2);
    press(/Pasta nach unten/);
    expect(fake.calls.move).toHaveLength(2);
  });

  it('verschiebt auch per Ziehen an den Platz der Zeile, auf der losgelassen wird', async () => {
    const fake = renderPage();
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    const items = within(within(sheet()).getByRole('list')).getAllByRole('listitem');
    const [first, , last] = items;
    if (first === undefined || last === undefined) throw new Error('Zeilen fehlen');
    const dataTransfer = { effectAllowed: '', dropEffect: '', setData: vi.fn(), getData: vi.fn() };
    fireEvent.dragStart(last, { dataTransfer });
    fireEvent.dragOver(first, { dataTransfer });
    fireEvent.drop(first, { dataTransfer });
    await waitFor(() => expect(rows()).toEqual(['Getränke', 'Pizza', 'Pasta']));
    expect(fake.calls.move).toEqual([{ id: DRINKS, position: 0 }]);
  });

  it('benennt um und zeigt einen vergebenen Namen am Feld', async () => {
    const fake = renderPage();
    await openCategories();
    press('Umbenennen: Pasta');
    const name = field('Name');
    expect(name.value).toBe('Pasta');
    fireEvent.change(name, { target: { value: 'Getränke' } });
    press('Speichern');
    expect(await within(sheet()).findByText('Getränke gibt es schon.')).toBeTruthy();
    expect(fake.calls.rename).toEqual([]);
    fireEvent.change(field('Name'), { target: { value: 'Nudeln' } });
    press('Speichern');
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Nudeln', 'Getränke']));
    expect(fake.calls.rename).toEqual([{ id: PASTA, name: 'Nudeln' }]);
  });

  it('bricht das Umbenennen mit Escape ab, ohne das Blatt zu schließen', async () => {
    const fake = renderPage();
    await openCategories();
    press('Umbenennen: Pasta');
    fireEvent.keyDown(field('Name'), { key: 'Escape' });
    await waitFor(() => expect(within(sheet()).queryByLabelText('Name')).toBeNull());
    expect(screen.getByRole('dialog', { name: 'Kategorien' })).toBeTruthy();
    expect(fake.calls.rename).toEqual([]);
  });

  it('entfernt eine leere Kategorie erst nach Rückfrage', async () => {
    const fake = renderPage();
    await openCategories();
    press('Entfernen: Pasta');
    expect(within(sheet()).getByText('Pasta entfernen?')).toBeTruthy();
    expect(fake.calls.remove).toEqual([]);
    press(/^Entfernen$/);
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Getränke']));
    expect(fake.calls.remove).toEqual([PASTA]);
  });

  it('sperrt Entfernen bei einer Kategorie mit Artikeln, auch nur von der Karte genommenen, und sagt warum', async () => {
    const fake = renderPage();
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    for (const name of ['Pizza', 'Getränke']) {
      const button = within(sheet()).getByRole('button', {
        name: new RegExp(`^Entfernen: ${name}`),
      });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.textContent).toContain(
        `${name} hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.`,
      );
      fireEvent.click(button);
    }
    expect(fake.calls.remove).toEqual([]);
  });

  it('zeigt category_not_empty des Servers verständlich', async () => {
    const fake = renderPage(fakeApi({ remove: () => ({ status: 'category_not_empty' }) }));
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    expect(
      await within(sheet()).findByText(
        'Pasta hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.',
      ),
    ).toBeTruthy();
    expect(fake.calls.remove).toEqual([PASTA]);
  });

  it('sperrt jede Änderung ohne Verbindung und nennt den Grund', async () => {
    const fake = renderPage(fakeApi(), 'offline');
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    expect(within(sheet()).getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    press(/^Anlegen/);
    press(/^Pasta nach oben/);
    expect(fake.calls.create).toEqual([]);
    expect(fake.calls.move).toEqual([]);
  });

  it('schließt mit Escape und gibt den Fokus an „Kategorien“ zurück', async () => {
    renderPage();
    await openCategories();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Kategorien' })),
    );
  });

  it('sagt den neuen Platz nach dem Verschieben an', async () => {
    renderPage();
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press('Pizza nach unten');
    await waitFor(() =>
      expect(within(sheet()).getByRole('status').textContent).toBe(
        'Pizza steht jetzt an Platz 2. Gilt ab sofort für Karte und Annahme.',
      ),
    );
  });

  it('lässt den Fokus beim Verschieben nach unten auf dem Pfeil, am Ende auf dem anderen', async () => {
    renderPage();
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press('Pizza nach unten');
    await waitFor(() => expect(rows()).toEqual(['Pasta', 'Pizza', 'Getränke']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pizza nach unten'));
    press('Pizza nach unten');
    await waitFor(() => expect(rows()).toEqual(['Pasta', 'Getränke', 'Pizza']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Pizza nach oben'));
  });

  it('legt nach unklarem Ausgang mit demselben Namen und demselben Schlüssel noch einmal an', async () => {
    let first = true;
    const fake = renderPage(
      fakeApi({
        create: () => {
          if (!first) return undefined;
          first = false;
          return { status: 'unclear' };
        },
      }),
    );
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    press('Anlegen');
    const message = await within(sheet()).findByText(/^Keine sichere Antwort vom Server/);
    // Keine Frage des Namens: Das Feld bleibt unmarkiert, die Meldung steht für das Formular da.
    expect(message.getAttribute('role')).toBe('alert');
    expect(field('Neue Kategorie').getAttribute('aria-invalid')).toBeNull();
    press('Anlegen');
    await waitFor(() => expect(rows()).toContain('Dessert'));
    expect(fake.calls.create).toHaveLength(2);
    expect(fake.calls.create[1]?.idempotency_key).toBe(fake.calls.create[0]?.idempotency_key);
  });

  it('zeigt eine Drossel als Meldung des Formulars, ohne das Feld zu markieren', async () => {
    renderPage(fakeApi({ create: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }) }));
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    press('Anlegen');
    expect(
      await within(sheet()).findByText(
        'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
      ),
    ).toBeTruthy();
    expect(field('Neue Kategorie').getAttribute('aria-invalid')).toBeNull();
  });

  it('nennt einen unklaren Ausgang beim Verschieben an der Zeile, ohne Betrag', async () => {
    renderPage(fakeApi({ move: () => ({ status: 'unclear' }) }));
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press('Pasta nach oben');
    const message = await within(sheet()).findByText(/^Keine sichere Antwort vom Server/);
    expect(message.textContent).not.toContain('Betrag');
  });

  it('setzt den Fokus nach dem Entfernen auf die nachrückende Zeile, ohne Liste ins Feld', async () => {
    renderPage();
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Getränke']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Getränke'));
  });

  it('setzt den Fokus nach „Abbrechen“ zurück auf den Knopf der Zeile', async () => {
    renderPage();
    await openCategories();
    press('Umbenennen: Pasta');
    await waitFor(() => expect(document.activeElement).toBe(field('Name')));
    press('Abbrechen');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Pasta'));
    press('Entfernen: Pasta');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Abbrechen'));
    press('Abbrechen');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Entfernen: Pasta'));
  });

  it('setzt den Fokus ins Feld, wenn der Server den neuen Namen beim Umbenennen ablehnt', async () => {
    renderPage(fakeApi({ rename: () => ({ status: 'name_taken' }) }));
    await openCategories();
    press('Umbenennen: Pasta');
    fireEvent.change(field('Name'), { target: { value: 'Nudeln' } });
    // Wie mit dem Finger: Der Fokus liegt auf „Speichern“, nicht mehr im Feld.
    within(sheet()).getByRole('button', { name: 'Speichern' }).focus();
    press('Speichern');
    expect(await within(sheet()).findByText('Nudeln gibt es schon.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Name')));
    expect(field('Name').getAttribute('aria-invalid')).toBe('true');
  });

  it('sagt ohne Verbindung beim Antippen an, warum es nicht geht', async () => {
    renderPage(fakeApi(), 'offline');
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press(/^Pasta nach oben/);
    await waitFor(() => expect(within(sheet()).getByRole('status').textContent).toBe(OFFLINE_WHY));
  });

  it('zeigt einen Ladefehler mit „Neu laden“ und sperrt bis dahin das Anlegen', async () => {
    let ok = false;
    const fake = renderPage(fakeApi({ maintenanceOk: () => ok }));
    await openCategories();
    expect(
      await within(sheet()).findByText('Kategorien lassen sich gerade nicht laden.', {
        selector: 'b',
      }),
    ).toBeTruthy();
    expect(within(sheet()).queryByText('Einen Moment…')).toBeNull();
    const create = within(sheet()).getByRole('button', { name: /^Anlegen/ });
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(create.textContent).toContain('Die Kategorien sind nicht geladen. Erst neu laden.');
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    fireEvent.click(create);
    expect(fake.calls.create).toEqual([]);

    ok = true;
    const before = fake.calls.maintenance;
    press('Neu laden');
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Pasta', 'Getränke']));
    expect(fake.calls.maintenance).toBeGreaterThan(before);
  });

  it('zeigt beim Neuladen „Einen Moment…“ und setzt danach den Fokus auf die erste Zeile', async () => {
    let ok = false;
    let finish: () => void = () => undefined;
    let wait: Promise<void> | undefined;
    renderPage(fakeApi({ maintenanceOk: () => ok, maintenanceWait: () => wait }));
    await openCategories();
    await within(sheet()).findByText('Kategorien lassen sich gerade nicht laden.', {
      selector: 'b',
    });
    ok = true;
    wait = new Promise<void>((resolve) => {
      finish = resolve;
    });
    press('Neu laden');
    expect(await within(sheet()).findByText('Einen Moment…')).toBeTruthy();
    expect(
      within(sheet()).queryByText('Kategorien lassen sich gerade nicht laden.', { selector: 'b' }),
    ).toBeNull();
    finish();
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Pasta', 'Getränke']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Pizza'));
  });

  it('sagt an, wenn auch das Neuladen scheitert, und lässt den Fokus auf „Neu laden“', async () => {
    const fake = renderPage(fakeApi({ maintenanceOk: () => false }));
    await openCategories();
    await within(sheet()).findByText('Kategorien lassen sich gerade nicht laden.', {
      selector: 'b',
    });
    const before = fake.calls.maintenance;
    press('Neu laden');
    await waitFor(() =>
      expect(within(sheet()).getByRole('status').textContent).toBe(
        'Kategorien lassen sich weiterhin nicht laden.',
      ),
    );
    expect(fake.calls.maintenance).toBe(before + 1);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Neu laden'));
  });

  it('weicht mit dem Fokus auf die Nachbarzeile aus, wenn es die Kategorie beim Umbenennen nicht mehr gibt', async () => {
    renderPage(fakeApi({ rename: () => ({ status: 'not_found' }) }));
    await openCategories();
    press('Umbenennen: Pasta');
    fireEvent.change(field('Name'), { target: { value: 'Nudeln' } });
    press('Speichern');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Getränke'));
    expect(within(sheet()).getByRole('status').textContent).toBe(
      'Das gibt es nicht mehr. Die Liste ist neu geladen.',
    );
  });

  it('weicht mit dem Fokus aus, wenn es die Kategorie beim Verschieben nicht mehr gibt', async () => {
    renderPage(fakeApi({ move: () => ({ status: 'not_found' }) }));
    await openCategories();
    await waitFor(() => expect(rows()).toHaveLength(3));
    press('Pasta nach oben');
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Getränke'));
  });

  it('erkennt ein Entfernen mit verlorener Antwort an der neuen Lesung und sagt es an', async () => {
    renderPage(fakeApi({ removeLostOnce: true }));
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    await waitFor(() => expect(rows()).toEqual(['Pizza', 'Getränke']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Getränke'));
    expect(within(sheet()).getByRole('status').textContent).toBe('Pasta entfernt.');
  });

  it('behandelt ein Anlegen mit verlorener Antwort beim zweiten Versuch als angelegt', async () => {
    const fake = renderPage(fakeApi({ createLostOnce: true }));
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    press('Anlegen');
    await within(sheet()).findByText(/^Keine sichere Antwort vom Server/);
    // Die neue Lesung kennt „Dessert“ schon; das ist dieselbe Anlage, kein doppelter Name.
    await waitFor(() => expect(rows()).toContain('Dessert'));
    press('Anlegen');
    await waitFor(() => expect(field('Neue Kategorie').value).toBe(''));
    expect(within(sheet()).queryByText('Dessert gibt es schon.')).toBeNull();
    expect(fake.calls.create).toHaveLength(2);
    expect(fake.calls.create[1]?.idempotency_key).toBe(fake.calls.create[0]?.idempotency_key);
    expect(rows().filter((name) => name === 'Dessert')).toHaveLength(1);
    expect(within(sheet()).getByRole('status').textContent).toContain('Dessert angelegt.');
  });

  it('sagt eine Ablehnung an, die erst nach dem Schließen des Blatts kommt', async () => {
    let answer: () => void = () => undefined;
    const createWait = new Promise<void>((resolve) => {
      answer = resolve;
    });
    renderPage(
      fakeApi({ createWait, create: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }) }),
    );
    await openCategories();
    fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
    press('Anlegen');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    answer();
    await waitFor(() =>
      expect(screen.getAllByRole('status').map((s) => s.textContent)).toContain(
        'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
      ),
    );
  });

  it('setzt den Fokus nach dem Entfernen der letzten Zeile auf die davor', async () => {
    renderPage(
      fakeApi({
        initial: [
          { id: PIZZA, name: 'Pizza' },
          { id: PASTA, name: 'Pasta' },
        ],
      }),
    );
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    await waitFor(() => expect(rows()).toEqual(['Pizza']));
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: Pizza'));
  });

  it('setzt den Fokus nach dem Entfernen der einzigen Kategorie ins Feld', async () => {
    renderPage(fakeApi({ initial: [{ id: PASTA, name: 'Pasta' }] }));
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    await waitFor(() => expect(within(sheet()).getByText('Noch keine Kategorie.')).toBeTruthy());
    await waitFor(() => expect(document.activeElement).toBe(field('Neue Kategorie')));
  });

  it('stellt category_not_empty an die Zeile und lässt die Reihenfolge stehen', async () => {
    renderPage(fakeApi({ remove: () => ({ status: 'category_not_empty' }) }));
    await openCategories();
    press('Entfernen: Pasta');
    press(/^Entfernen$/);
    const pasta = await waitFor(() => {
      const item = within(within(sheet()).getByRole('list'))
        .getAllByRole('listitem')
        .find((li) => li.querySelector('b')?.textContent === 'Pasta');
      if (item === undefined) throw new Error('Zeile Pasta fehlt');
      return item;
    });
    await waitFor(() =>
      expect(within(pasta).getByRole('alert').textContent).toBe(
        'Pasta hat noch Artikel. Erst die Artikel in eine andere Kategorie verschieben, dann entfernen.',
      ),
    );
    expect(rows()).toEqual(['Pizza', 'Pasta', 'Getränke']);
  });

  describe('Größen einer Kategorie', () => {
    async function openSizes(): Promise<HTMLElement> {
      await openCategories();
      fireEvent.click(within(sheet()).getByRole('button', { name: 'Größen (2): Pizza' }));
      return screen.findByRole('dialog', { name: 'Größen: Pizza' });
    }

    function sizeRows(dialog: HTMLElement): readonly string[] {
      return within(within(dialog).getByRole('list'))
        .getAllByRole('listitem')
        .map((li) => li.querySelector('b')?.textContent ?? '');
    }

    it('öffnet die Größen auch mit einem echten Tipp ins Blatt', async () => {
      renderPage();
      const dialog = await openCategories();
      // Wie am Tablet: erst eine Berührung im Blatt, dann ein einfacher Klick.
      fireEvent.pointerDown(dialog);
      fireEvent.click(within(dialog).getByRole('button', { name: 'Größen (2): Pizza' }), {
        detail: 1,
      });
      expect(await screen.findByRole('dialog', { name: 'Größen: Pizza' })).toBeTruthy();
    });

    it('zeigt die Größen der Kategorie mit der Zahl der Gerichte mit Preis', async () => {
      renderPage();
      const dialog = await openSizes();
      expect(sizeRows(dialog)).toEqual(['klein', 'groß']);
      expect(within(dialog).getByText('1 Gericht mit Preis')).toBeTruthy();
      expect(within(dialog).getByText('Noch kein Preis, nicht bestellbar')).toBeTruthy();
    });

    it('legt eine Größe an, die erst mit einem Preis bestellbar wird', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), { target: { value: 'Party' } });
      tap(within(dialog).getByRole('button', { name: 'Anlegen' }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['klein', 'groß', 'Party']));
      expect(fake.calls.createSize).toEqual([{ categoryId: PIZZA, name: 'Party' }]);
      await waitFor(() =>
        expect(within(dialog).getByRole('status').textContent).toContain(
          'Party angelegt. Bestellbar, sobald ein Gericht dafür einen Preis hat.',
        ),
      );
    });

    it('sperrt Entfernen, wenn ein Gericht sonst keinen Preis hätte, und nennt das Gericht', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      const remove = within(dialog).getByRole('button', { name: /^Entfernen: klein/ });
      expect(remove.getAttribute('aria-disabled')).toBe('true');
      expect(remove.textContent).toContain(
        'Ein Gericht auf der Karte hätte dann keinen Preis mehr.',
      );
      fireEvent.click(remove);
      expect(fake.calls.removeSize).toEqual([]);
    });

    it('entfernt eine Größe ohne Preis nach Rückfrage', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      tap(within(dialog).getByRole('button', { name: 'Entfernen: groß' }));
      expect(
        within(dialog).getByText('Kein Gericht hat einen Preis für diese Größe.', { exact: false }),
      ).toBeTruthy();
      tap(within(dialog).getByRole('button', { name: /^Entfernen$/ }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['klein']));
      expect(fake.calls.removeSize).toEqual([SIZE_LARGE]);
    });

    it('verschiebt eine Größe mit den Pfeilen', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      fireEvent.click(within(dialog).getByRole('button', { name: 'groß nach oben' }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['groß', 'klein']));
      expect(fake.calls.moveSize).toEqual([{ id: SIZE_LARGE, position: 0 }]);
    });

    it('nennt das Gericht aus der Antwort des Servers, das ohne die Größe keinen Preis hätte', async () => {
      renderPage(
        fakeApi({
          removeSize: (id) =>
            id === SIZE_LARGE
              ? { status: 'would_leave_item_without_price', itemIds: [MARGHERITA] }
              : undefined,
        }),
      );
      const dialog = await openSizes();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Entfernen: groß' }));
      fireEvent.click(within(dialog).getByRole('button', { name: /^Entfernen$/ }));
      expect(
        await within(dialog).findByText(
          'Pizza Margherita (erfunden) hätte dann keinen Preis mehr. Erst dort einen anderen Preis eintragen oder das Gericht von der Karte nehmen.',
        ),
      ).toBeTruthy();
      expect(sizeRows(dialog)).toEqual(['klein', 'groß']);
    });

    it('setzt den Fokus nach dem Entfernen einer Größe auf die Zeile davor', async () => {
      renderPage();
      const dialog = await openSizes();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Entfernen: groß' }));
      fireEvent.click(within(dialog).getByRole('button', { name: /^Entfernen$/ }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['klein']));
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Umbenennen: klein'));
    });

    it('benennt eine Größe um, prüft den Namen vorher und zeigt eine Ablehnung am Feld', async () => {
      let answer: SizeCommandOutcome | undefined = { status: 'name_taken' };
      const fake = renderPage(fakeApi({ renameSize: () => answer }));
      const dialog = await openSizes();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Umbenennen: klein' }));
      const name = () => within(dialog).getByLabelText('Name');
      fireEvent.change(name(), { target: { value: 'Groß' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
      expect(await within(dialog).findByText('groß gibt es in Pizza schon.')).toBeTruthy();
      expect(fake.calls.renameSize).toEqual([]);
      fireEvent.change(name(), { target: { value: 'Mittel' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
      expect(await within(dialog).findByText('Mittel gibt es in Pizza schon.')).toBeTruthy();
      expect(name().getAttribute('aria-invalid')).toBe('true');
      answer = undefined;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Speichern' }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['Mittel', 'groß']));
      expect(fake.calls.renameSize).toEqual([
        { id: SIZE_SMALL, name: 'Mittel' },
        { id: SIZE_SMALL, name: 'Mittel' },
      ]);
    });

    it('zeigt die Größen auch ohne Verbindung und sperrt nur das Ändern', async () => {
      const fake = renderPage(fakeApi(), 'offline');
      await openCategories();
      const sizesButton = await within(sheet()).findByRole('button', { name: 'Größen (2): Pizza' });
      expect(sizesButton.getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(sizesButton);
      const dialog = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
      expect(sizeRows(dialog)).toEqual(['klein', 'groß']);
      const create = within(dialog).getByRole('button', { name: /^Anlegen/ });
      expect(create.getAttribute('aria-disabled')).toBe('true');
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), {
        target: { value: 'Party' },
      });
      fireEvent.click(create);
      fireEvent.click(within(dialog).getByRole('button', { name: /^groß nach oben/ }));
      expect(fake.calls.createSize).toEqual([]);
      expect(fake.calls.moveSize).toEqual([]);
      expect(within(dialog).getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
    });

    it('zeigt „lässt sich nicht laden“ mit „Neu laden“, wenn die Größen fehlen und die Lesung scheitert', async () => {
      let sizesKnown = false;
      let ok = true;
      const fake = renderPage(
        fakeApi({ withoutSizes: () => !sizesKnown, maintenanceOk: () => ok }),
      );
      await openCategories();
      const button = await within(sheet()).findByRole('button', { name: 'Größen: Pizza' });
      ok = false;
      fireEvent.click(button);
      const dialog = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
      expect(
        await within(dialog).findByText('Größen lassen sich gerade nicht laden.', {
          selector: 'b',
        }),
      ).toBeTruthy();
      ok = true;
      sizesKnown = true;
      const before = fake.calls.maintenance;
      fireEvent.click(within(dialog).getByRole('button', { name: 'Neu laden' }));
      await waitFor(() => expect(sizeRows(dialog)).toEqual(['klein', 'groß']));
      expect(fake.calls.maintenance).toBeGreaterThan(before);
    });

    it('schließt das Blatt, wenn die Kategorie verschwindet, setzt den Fokus auf „Kategorien“ und sagt es an', async () => {
      let gone = false;
      renderPage(
        fakeApi({
          pizzaGone: () => gone,
          createSize: () => {
            gone = true;
            return { status: 'not_found' };
          },
        }),
      );
      const dialog = await openSizes();
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), { target: { value: 'Party' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Anlegen' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Kategorien'));
      await waitFor(() =>
        expect(screen.getAllByRole('status').map((st) => st.textContent)).toContain(
          'Pizza gibt es nicht mehr.',
        ),
      );
    });

    it('sagt eine Ablehnung an, die erst nach dem Schließen der Größen kommt', async () => {
      let answer: () => void = () => undefined;
      const createSizeWait = new Promise<void>((resolve) => {
        answer = resolve;
      });
      renderPage(
        fakeApi({
          createSizeWait,
          createSize: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }),
        }),
      );
      const dialog = await openSizes();
      fireEvent.change(within(dialog).getByLabelText('Neue Größe'), { target: { value: 'Party' } });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Anlegen' }));
      fireEvent.click(within(dialog).getByRole('button', { name: 'Zurück' }));
      const categoriesSheet = await screen.findByRole('dialog', { name: 'Kategorien' });
      answer();
      await waitFor(() =>
        expect(within(categoriesSheet).getByRole('status').textContent).toBe(
          'Gerade zu viele Änderungen. In 30 Sekunden noch einmal versuchen.',
        ),
      );
    });

    it('führt mit „Zurück“ zu den Kategorien, Fokus auf deren Knopf „Größen“', async () => {
      renderPage();
      const dialog = await openSizes();
      tap(within(dialog).getByRole('button', { name: 'Zurück' }));
      const again = await screen.findByRole('dialog', { name: 'Kategorien' });
      await waitFor(() => expect(document.activeElement?.textContent).toBe('Größen (2): Pizza'));
      // Das wieder eingehängte Blatt nimmt den nächsten echten Tipp an.
      tap(within(again).getByRole('button', { name: 'Größen (2): Pizza' }));
      expect(await screen.findByRole('dialog', { name: 'Größen: Pizza' })).toBeTruthy();
    });

    it('lässt den zweiten Tipp eines Doppeltipps auf „Größen“ im neuen Blatt nichts auslösen', async () => {
      renderPage();
      const dialog = await openCategories();
      tap(within(dialog).getByRole('button', { name: 'Größen (2): Pizza' }));
      const sizes = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
      // Der zweite Tipp landet an derselben Stelle, jetzt im Blatt der Größen.
      fireEvent.pointerDown(sizes);
      fireEvent.click(within(sizes).getByRole('button', { name: 'Zurück' }), { detail: 2 });
      expect(screen.getByRole('dialog', { name: 'Größen: Pizza' })).toBeTruthy();
    });

    it('sagt eine Ablehnung der Kategorien an, die erst nach dem Wechsel zu den Größen kommt', async () => {
      let answer: () => void = () => undefined;
      const createWait = new Promise<void>((resolve) => {
        answer = resolve;
      });
      renderPage(fakeApi({ createWait, create: () => ({ status: 'name_taken' }) }));
      const dialog = await openCategories();
      fireEvent.change(field('Neue Kategorie'), { target: { value: 'Dessert' } });
      tap(within(dialog).getByRole('button', { name: 'Anlegen' }));
      tap(within(dialog).getByRole('button', { name: 'Größen (2): Pizza' }));
      const sizes = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
      // Solange die Kategorie gespeichert wird, wartet auch das Anlegen einer Größe.
      expect(
        within(sizes)
          .getByRole('button', { name: /^Anlegen/ })
          .getAttribute('aria-disabled'),
      ).toBe('true');
      answer();
      await waitFor(() =>
        expect(within(sizes).getByRole('status').textContent).toBe('Dessert gibt es schon.'),
      );
    });

    it('prüft vorher „Standard“ und einen schon vergebenen Namen und nennt die Kategorie', async () => {
      const fake = renderPage();
      const dialog = await openSizes();
      const name = within(dialog).getByLabelText('Neue Größe');
      fireEvent.change(name, { target: { value: ' standard ' } });
      tap(within(dialog).getByRole('button', { name: 'Anlegen' }));
      expect(
        await within(dialog).findByText(
          '„Standard“ ist der Preis ohne Größen. Bitte einen anderen Namen wählen.',
        ),
      ).toBeTruthy();
      fireEvent.change(name, { target: { value: 'KLEIN' } });
      tap(within(dialog).getByRole('button', { name: 'Anlegen' }));
      expect(await within(dialog).findByText('klein gibt es in Pizza schon.')).toBeTruthy();
      expect(name.getAttribute('aria-invalid')).toBe('true');
      expect(fake.calls.createSize).toEqual([]);
    });

    it('nennt die Größen ohne Zahl, wenn die Lesung sie nicht kennt, und sagt es beim Öffnen an', async () => {
      renderPage(fakeApi({ withoutSizes: () => true }));
      await openCategories();
      const button = await within(sheet()).findByRole('button', { name: 'Größen: Pizza' });
      tap(button);
      const dialog = await screen.findByRole('dialog', { name: 'Größen: Pizza' });
      expect(
        await within(dialog).findByText('Größen lassen sich gerade nicht laden.', {
          selector: 'b',
        }),
      ).toBeTruthy();
      await waitFor(() =>
        expect(within(dialog).getByRole('status').textContent).toBe(
          'Größen lassen sich gerade nicht laden.',
        ),
      );
      expect(within(dialog).queryByText('Einen Moment…')).toBeNull();
    });
  });
});
