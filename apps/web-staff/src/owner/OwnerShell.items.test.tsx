import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_MENU_ITEM_SIZES,
  OrderingMenuSchema,
  type CreateMenuItemBody,
  type MenuMaintenance,
  type OrderingMenu,
} from '@fluvo/schemas';
import type {
  CreateItemOutcome,
  ItemCommandOutcome,
  MaintenanceResult,
  SetSizePriceOutcome,
  OwnerMenuApi,
} from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';
import { answer } from './unsaved-question.test-support';

// Speisekarte im Inhaberbereich (Prototyp inhaber-speisekarte, FA-12): „momentan aus“ je Zeile, Preis je Größe im
// Blatt des Gerichts, neues Gericht, von der Karte nehmen und wiederherstellen. Die Euro-Eingabe wird nur zum
// Senden in Cent gewandelt; was danach dasteht, kommt vom Server. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const COLA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000004';
const HAWAII = '0b0b0b0b-0b0b-4b0b-8b0b-000000000005';
const NEW_ITEM = '0b0b0b0b-0b0b-4b0b-8b0b-000000000099';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const COLA_SIZE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000005';
const HAWAII_SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000006';
const HAWAII_LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000007';
// Größen der Kategorie Pizza (ADR 0054); „Party“ hat noch bei keinem Gericht einen Preis.
const SIZE_SMALL = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SIZE_LARGE = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const SIZE_PARTY = '0d0d0d0d-0d0d-4d0d-8d0d-000000000003';
const PARTY_VARIANT = '0c0c0c0c-0c0c-4c0c-8c0c-000000000009';

const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const COLA_NAME = 'Cola (erfunden)';
const HAWAII_NAME = 'Pizza Hawaii (erfunden)';
const OFFLINE_WHY = 'Keine Verbindung: Ändern geht erst wieder mit Verbindung.';
const PRICE_MISSING = 'Artikel konnte nicht angelegt werden, weil der Preis fehlt.';
const AMOUNT_ERROR = 'Bitte einen Betrag eingeben, zum Beispiel 10,50.';
const PRICE_NEEDED = 'Bitte einen Preis eingeben.';
const KEY_REUSED = 'Das ließ sich nicht eindeutig zuordnen. Bitte noch einmal anlegen.';

interface Dish {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
  readonly category: string;
  readonly available: boolean;
  readonly archived: boolean;
  readonly variants: readonly { id: string; name: string; price_cents: number }[];
}

const START: readonly Dish[] = [
  {
    id: FUNGHI,
    name: FUNGHI_NAME,
    item_number: '23',
    category: PIZZA,
    available: true,
    archived: false,
    variants: [
      { id: SMALL, name: 'klein', price_cents: 850 },
      { id: LARGE, name: 'groß', price_cents: 1150 },
    ],
  },
  {
    id: COLA,
    name: COLA_NAME,
    item_number: null,
    category: DRINKS,
    available: true,
    archived: false,
    variants: [{ id: COLA_SIZE, name: 'Standard', price_cents: 250 }],
  },
  {
    id: HAWAII,
    name: HAWAII_NAME,
    item_number: '31',
    category: PIZZA,
    available: true,
    archived: true,
    variants: [
      { id: HAWAII_SMALL, name: 'klein', price_cents: 800 },
      { id: HAWAII_LARGE, name: 'groß', price_cents: 1100 },
    ],
  },
];

const PIZZA_SIZES = [
  { id: SIZE_SMALL, name: 'klein' },
  { id: SIZE_LARGE, name: 'groß' },
  { id: SIZE_PARTY, name: 'Party' },
];

const CATEGORIES = [
  { id: PIZZA, name: 'Pizza (erfunden)', sizes: PIZZA_SIZES },
  { id: DRINKS, name: 'Getränke (erfunden)', sizes: [] },
];

function menuOf(dishes: readonly Dish[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: CATEGORIES.map((c) => ({
      id: c.id,
      name: c.name,
      items: dishes
        .filter((d) => d.category === c.id && !d.archived)
        .map((d) => ({
          id: d.id,
          name: d.name,
          item_number: d.item_number,
          available: d.available,
          variants: d.variants,
          options: [],
          ingredients: [],
        })),
    })).filter((c) => c.items.length > 0),
    incomplete: [],
  });
}

function maintenanceOf(dishes: readonly Dish[]): MenuMaintenance {
  return {
    categories: CATEGORIES,
    archived: dishes
      .filter((d) => d.archived)
      .map((d) => ({
        id: d.id,
        name: d.name,
        item_number: d.item_number,
        category_id: d.category,
        archived_at: '2026-10-15T16:00:00.000Z',
        variants: d.variants,
      })),
    items: [],
  };
}

type Special<T> = () => T | undefined;

interface FakeOptions {
  readonly create?: Special<CreateItemOutcome>;
  readonly prices?: Special<ItemCommandOutcome>;
  readonly availability?: Special<ItemCommandOutcome>;
  readonly maintenance?: () => MaintenanceResult;
  readonly sizePrice?: Special<SetSizePriceOutcome>;
  readonly removeSizePrice?: Special<ItemCommandOutcome>;
  readonly details?: Special<ItemCommandOutcome>;
  // Gesetzt: Die Pflege-Lesung antwortet erst, wenn das Versprechen erfüllt ist.
  readonly maintenanceWait?: () => Promise<void> | undefined;
  // Größen der Pizza-Kategorie in der Pflege-Lesung; ohne Angabe alle drei.
  readonly pizzaSizes?: () => typeof PIZZA_SIZES;
}

function fakeApi(options: FakeOptions = {}) {
  let dishes = [...START];
  const change = (id: string, f: (d: Dish) => Dish) => {
    dishes = dishes.map((d) => (d.id === id ? f(d) : d));
  };
  const calls = {
    create: [] as CreateMenuItemBody[],
    prices: [] as { id: string; body: unknown }[],
    availability: [] as { id: string; available: boolean }[],
    archive: [] as string[],
    restore: [] as string[],
    sizePrice: [] as { id: string; body: unknown }[],
    removeSizePrice: [] as { id: string; sizeId: string }[],
  };
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: menuOf(dishes) }),
    getMaintenance: async () => {
      await options.maintenanceWait?.();
      const sizes = options.pizzaSizes?.();
      const read = maintenanceOf(dishes);
      return (
        options.maintenance?.() ?? {
          status: 'ok',
          maintenance:
            sizes === undefined
              ? read
              : {
                  ...read,
                  categories: read.categories.map((c) => (c.id === PIZZA ? { ...c, sizes } : c)),
                },
        }
      );
    },
    createIngredient: () => Promise.resolve({ status: 'unclear' }),
    updateIngredient: () => Promise.resolve({ status: 'unclear' }),
    archiveIngredient: () => Promise.resolve({ status: 'unclear' }),
    createOption: () => Promise.resolve({ status: 'unclear' }),
    changeOptionPrices: () => Promise.resolve({ status: 'unclear' }),
    archiveOption: () => Promise.resolve({ status: 'unclear' }),
    restoreOption: () => Promise.resolve({ status: 'unclear' }),
    createCategory: () => Promise.resolve({ status: 'unclear' }),
    renameCategory: () => Promise.resolve({ status: 'unclear' }),
    moveCategory: () => Promise.resolve({ status: 'unclear' }),
    removeCategory: () => Promise.resolve({ status: 'unclear' }),
    createSize: () => Promise.resolve({ status: 'unclear' }),
    renameSize: () => Promise.resolve({ status: 'unclear' }),
    moveSize: () => Promise.resolve({ status: 'unclear' }),
    removeSize: () => Promise.resolve({ status: 'unclear' }),
    setSizePrice: (id, body) => {
      calls.sizePrice.push({ id, body });
      const special = options.sizePrice?.();
      if (special !== undefined) return Promise.resolve(special);
      const size = PIZZA_SIZES.find((z) => z.id === body.size_id);
      change(id, (d) => ({
        ...d,
        variants: [
          ...d.variants,
          { id: PARTY_VARIANT, name: size?.name ?? '?', price_cents: body.price_cents },
        ],
      }));
      return Promise.resolve({ status: 'ok', changed: true, variantId: PARTY_VARIANT });
    },
    createChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    renameChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    removeChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    createChoice: () => Promise.resolve({ status: 'unclear' }),
    updateChoice: () => Promise.resolve({ status: 'unclear' }),
    removeChoice: () => Promise.resolve({ status: 'unclear' }),
    copyChoiceGroups: () => Promise.resolve({ status: 'unclear' }),
    assignPriceSize: () => Promise.resolve({ status: 'unclear' }),
    setSinglePrice: () => Promise.resolve({ status: 'unclear' }),
    removeSizePrice: (id, sizeId) => {
      calls.removeSizePrice.push({ id, sizeId });
      const special = options.removeSizePrice?.();
      if (special !== undefined) return Promise.resolve(special);
      const size = PIZZA_SIZES.find((z) => z.id === sizeId);
      change(id, (d) => ({ ...d, variants: d.variants.filter((v) => v.name !== size?.name) }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    createItem: (body) => {
      calls.create.push(body);
      const special = options.create?.();
      if (special !== undefined) return Promise.resolve(special);
      const prices = body.prices ?? [];
      const variants =
        prices.length > 0
          ? prices.map((v, n) => ({
              id: `0c0c0c0c-0c0c-4c0c-8c0c-00000000010${n}`,
              name: PIZZA_SIZES.find((z) => z.id === v.size_id)?.name ?? '?',
              price_cents: v.price_cents,
            }))
          : [
              {
                id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000100',
                name: 'Standard',
                price_cents: body.default_price_cents ?? 0,
              },
            ];
      dishes.push({
        id: NEW_ITEM,
        name: body.name,
        item_number: body.item_number ?? null,
        category: body.category_id,
        available: true,
        archived: false,
        variants,
      });
      return Promise.resolve({ status: 'ok', itemId: NEW_ITEM });
    },
    changePrices: (id, body) => {
      calls.prices.push({ id, body });
      const special = options.prices?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (d) => ({
        ...d,
        variants: d.variants.map((v) => ({
          ...v,
          price_cents:
            body.variant_prices.find((p) => p.variant_id === v.id)?.price_cents ?? v.price_cents,
        })),
      }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    setAvailability: (id, available) => {
      calls.availability.push({ id, available });
      const special = options.availability?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (d) => ({ ...d, available }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    archiveItem: (id) => {
      calls.archive.push(id);
      change(id, (d) => ({ ...d, archived: true }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    restoreItem: (id) => {
      calls.restore.push(id);
      change(id, (d) => ({ ...d, archived: false }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    changeDetails: () => Promise.resolve(options.details?.() ?? { status: 'unclear' }),
    changeLegal: () => Promise.resolve({ status: 'unclear' }),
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

function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ');
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function rowOf(name: string): HTMLElement {
  const found = screen.getByText(name).closest('li');
  if (found === null) throw new Error('keine Zeile');
  return found;
}

async function openEdit(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${name}` }));
  await screen.findByRole('dialog');
}

async function openNew(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: 'Neuer Artikel' }));
  await screen.findByRole('dialog', { name: 'Neuer Artikel' });
}

// Wie ein Finger am Tablet: erst eine Berührung im Blatt, dann ein einfacher Klick.
function tap(element: HTMLElement): void {
  const dialog = element.closest<HTMLElement>('[role="dialog"]');
  if (dialog !== null) fireEvent.pointerDown(dialog);
  fireEvent.click(element, { detail: 1 });
}

function type(label: string, value: string): void {
  fireEvent.change(within(sheet()).getByLabelText(label), { target: { value } });
}

describe('Speisekarte: momentan aus', () => {
  it('schaltet ein Gericht aus und wieder an, und die Liste zeigt den Stand des Servers', async () => {
    const fake = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: `Momentan aus: ${FUNGHI_NAME}` }));
    await waitFor(() => expect(within(rowOf(FUNGHI_NAME)).getByText('momentan aus')).toBeTruthy());
    expect(fake.calls.availability).toEqual([{ id: FUNGHI, available: false }]);
    expect(readable(screen.getByText(/1 momentan aus/).textContent)).toContain('2 Artikel');
    expect(
      screen.getAllByText(
        `${FUNGHI_NAME} ist momentan aus. Das bleibt so, bis jemand es wieder einschaltet.`,
      ).length,
    ).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('button', { name: `Wieder an: ${FUNGHI_NAME}` }));
    await waitFor(() => expect(within(rowOf(FUNGHI_NAME)).queryByText('momentan aus')).toBeNull());
    expect(fake.calls.availability).toEqual([
      { id: FUNGHI, available: false },
      { id: FUNGHI, available: true },
    ]);
  });

  it('sperrt ohne Verbindung sichtbar und schickt nichts', async () => {
    const fake = renderPage(fakeApi(), 'offline');
    const toggle = await screen.findByRole('button', {
      name: (accessible) => accessible.startsWith(`Momentan aus: ${FUNGHI_NAME}`),
    });
    expect(toggle.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(toggle);
    expect(fake.calls.availability).toEqual([]);
    expect(screen.getAllByText(OFFLINE_WHY).length).toBeGreaterThan(0);
  });

  it('meldet eine Ablehnung, ohne den Stand zu verfälschen', async () => {
    const fake = renderPage(fakeApi({ availability: () => ({ status: 'forbidden' }) }));
    fireEvent.click(await screen.findByRole('button', { name: `Momentan aus: ${FUNGHI_NAME}` }));
    await waitFor(() =>
      expect(screen.getAllByText('Das darfst du nicht.').length).toBeGreaterThan(0),
    );
    expect(within(rowOf(FUNGHI_NAME)).queryByText('momentan aus')).toBeNull();
    expect(fake.calls.availability).toHaveLength(1);
  });
});

describe('Speisekarte: Preis je Größe', () => {
  it('zeigt je Größe ein Feld mit dem Preis vom Server und lässt die Zutaten erreichbar', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    expect(within(sheet()).getByRole('heading', { name: 'Preis je Größe' })).toBeTruthy();
    expect((within(sheet()).getByLabelText('Klein in €') as HTMLInputElement).value).toBe('8,50');
    expect((within(sheet()).getByLabelText('Groß in €') as HTMLInputElement).value).toBe('11,50');
    const ingredients = within(sheet())
      .getByText(/Zutaten \(0\)/)
      .closest('details');
    expect(ingredients?.open).toBe(false);
  });

  it('nennt bei einem Gericht ohne Größen nur „Preis“', async () => {
    renderPage();
    await openEdit(COLA_NAME);
    expect(within(sheet()).getByRole('heading', { name: 'Preis' })).toBeTruthy();
    expect((within(sheet()).getByLabelText('Preis in €') as HTMLInputElement).value).toBe('2,50');
  });

  it('schickt nur die geänderte Größe in Cent, schließt das Blatt und zeigt den neuen Preis', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '12,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.prices).toEqual([
      { id: FUNGHI, body: { variant_prices: [{ variant_id: LARGE, price_cents: 1290 }] } },
    ]);
    await waitFor(() =>
      expect(readable(within(rowOf(FUNGHI_NAME)).getByText(/groß/).textContent)).toContain('12,90'),
    );
    expect(
      screen.getAllByText(`${FUNGHI_NAME} gespeichert. Gilt ab dem nächsten Anruf.`).length,
    ).toBeGreaterThan(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }),
      ),
    );
  });

  it('lehnt einen Betrag, der keiner ist, am Feld ab und schickt nichts', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Klein in €', '8,5x');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(within(sheet()).getByText(AMOUNT_ERROR)).toBeTruthy();
    expect(within(sheet()).getByLabelText('Klein in €').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(within(sheet()).getByLabelText('Klein in €'));
    expect(fake.calls.prices).toEqual([]);
  });

  it('lässt das Blatt bei unklarem Ausgang offen und sagt, dass Wiederholen nicht schadet', async () => {
    renderPage(fakeApi({ prices: () => ({ status: 'unclear' }) }));
    await openEdit(FUNGHI_NAME);
    type('Klein in €', '9,00');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(await within(sheet()).findByText(/Noch einmal speichern schadet nicht/)).toBeTruthy();
  });
});

describe('Speisekarte: Preis je Größe der Kategorie', () => {
  it('zeigt jede Größe der Kategorie, eine ohne Preis leer', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    expect((within(sheet()).getByLabelText('Party in €') as HTMLInputElement).value).toBe('');
    expect(within(sheet()).getByText(/Leer heißt: in dieser Größe nicht bestellbar/)).toBeTruthy();
  });

  it('setzt einen Preis in einer neuen Größe', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Party in €', '18,90');
    tap(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.sizePrice).toEqual([
      { id: FUNGHI, body: { size_id: SIZE_PARTY, price_cents: 1890, surcharges: [] } },
    ]);
    await waitFor(() =>
      expect(readable(within(rowOf(FUNGHI_NAME)).getByText(/Party/).textContent)).toContain(
        '18,90',
      ),
    );
  });

  it('nimmt einen Preis weg, wenn das Feld leer wird', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '');
    tap(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.removeSizePrice).toEqual([{ id: FUNGHI, sizeId: SIZE_LARGE }]);
    expect(fake.calls.prices).toEqual([]);
  });

  it('nimmt keinen Preis weg, wenn die Größen erst nach dem Öffnen des Blatts ankommen', async () => {
    let arrive: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const fake = renderPage(fakeApi({ maintenanceWait: () => wait }));
    // Die Karte ist da, die Pflege-Lesung mit den Größen der Kategorie noch nicht.
    await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` });
    fireEvent.click(screen.getByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` }));
    await screen.findByRole('dialog');
    arrive();
    await waitFor(() => expect(within(sheet()).getByLabelText('Party in €')).toBeTruthy());
    type('Groß in €', '12,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.removeSizePrice).toEqual([]);
    expect(fake.calls.prices).toEqual([
      { id: FUNGHI, body: { variant_prices: [{ variant_id: LARGE, price_cents: 1290 }] } },
    ]);
  });

  it('lässt nicht alle Preise weg und schickt dann nichts', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Klein in €', '');
    type('Groß in €', '');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expectLastPriceAtPrices();
    expect(fake.calls.removeSizePrice).toEqual([]);
    expect(fake.calls.sizePrice).toEqual([]);
  });

  it('nimmt auch mit gemerktem Entwurf keinen Preis weg, wenn die Größen erst danach ankommen', async () => {
    let arrive: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const fake = renderPage(fakeApi({ maintenanceWait: () => wait }));
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '12,90');
    // Der Entwurf wird gemerkt, solange die Rückfrage offen ist.
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Von der Karte nehmen' }));
    const ask = await screen.findByRole('dialog', { name: `${FUNGHI_NAME} von der Karte nehmen?` });
    arrive();
    fireEvent.click(within(ask).getByRole('button', { name: 'Zurück' }));
    await screen.findByRole('dialog', { name: FUNGHI_NAME });
    await waitFor(() => expect(within(sheet()).getByLabelText('Party in €')).toBeTruthy());
    expect((within(sheet()).getByLabelText('Groß in €') as HTMLInputElement).value).toBe('12,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.removeSizePrice).toEqual([]);
    expect(fake.calls.prices).toEqual([
      { id: FUNGHI, body: { variant_prices: [{ variant_id: LARGE, price_cents: 1290 }] } },
    ]);
  });

  it('zeigt last_price des Servers an der Preisgruppe', async () => {
    renderPage(fakeApi({ removeSizePrice: () => ({ status: 'last_price' }) }));
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expectLastPriceAtPrices());
  });

  it('nennt price_missing des Servers beim Preis einer neuen Größe und lässt das Blatt offen', async () => {
    renderPage(fakeApi({ sizePrice: () => ({ status: 'price_missing' }) }));
    await openEdit(FUNGHI_NAME);
    type('Party in €', '18,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(sheet()).findByText(
        'Für eine neue Größe fehlt ein Aufpreis. Bitte alle Aufpreise eintragen, auch 0,00.',
      ),
    ).toBeTruthy();
  });

  it('nennt sizes_differ des Servers beim Wechsel der Kategorie', async () => {
    renderPage(fakeApi({ details: () => ({ status: 'sizes_differ' }) }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(within(sheet()).getByText('Name, Nummer und Kategorie'));
    fireEvent.click(
      within(within(sheet()).getByRole('group', { name: 'Kategorie' })).getByRole('button', {
        name: 'Getränke (erfunden)',
      }),
    );
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(sheet()).findByText(
        'Getränke (erfunden) hat keine Größen. Ein Gericht mit Preisen je Größe kann dort nicht hin.',
      ),
    ).toBeTruthy();
  });

  it('schickt nach einem Teilerfolg nur noch, was nicht angekommen ist', async () => {
    let answer: SetSizePriceOutcome | undefined = { status: 'price_missing' };
    const fake = renderPage(fakeApi({ sizePrice: () => answer }));
    await openEdit(FUNGHI_NAME);
    type('Klein in €', '9,50');
    type('Party in €', '18,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await within(sheet()).findByText(/Für eine neue Größe fehlt ein Aufpreis/);
    expect(fake.calls.prices).toHaveLength(1);
    answer = undefined;
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.prices).toHaveLength(1);
    expect(fake.calls.sizePrice).toHaveLength(2);
  });

  it('meldet eine verschwundene Größe beim Entfernen eines Preises nicht als verschwundenes Gericht', async () => {
    renderPage(fakeApi({ removeSizePrice: () => ({ status: 'not_found' }) }));
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '');
    tap(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(sheet()).findByText(
        'Diese Größe oder ein Extra gibt es nicht mehr. Die Preise sind neu geladen, bitte prüfen.',
      ),
    ).toBeTruthy();
  });

  it('ordnet Preise nur über die Größen der Pflege-Lesung zu, nicht über gleiche Namen', async () => {
    renderPage(
      fakeApi({
        maintenance: () => ({
          status: 'ok',
          maintenance: {
            ...maintenanceOf(START),
            items: [
              { id: FUNGHI, tax_rate: 'reduced', allergens: [], removed_options: [], sizes: [] },
            ],
          },
        }),
      }),
    );
    await openEdit(FUNGHI_NAME);
    const old = await within(sheet()).findByLabelText<HTMLInputElement>(
      'Klein (nicht mehr in der Kategorie) in €',
    );
    expect(old.value).toBe('8,50');
    expect(within(sheet()).getByLabelText<HTMLInputElement>('Klein in €').value).toBe('');
  });

  it('meldet eine verschwundene Größe beim neuen Preis nicht als verschwundenes Gericht', async () => {
    renderPage(fakeApi({ sizePrice: () => ({ status: 'not_found' }) }));
    await openEdit(FUNGHI_NAME);
    type('Party in €', '18,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    expect(
      await within(sheet()).findByText(
        'Diese Größe oder ein Extra gibt es nicht mehr. Die Preise sind neu geladen, bitte prüfen.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('zeigt einen Preis ohne Größe der Kategorie weiter an und lässt ihn entfernen', async () => {
    const SIZE_OLD = '0d0d0d0d-0d0d-4d0d-8d0d-000000000077';
    const fake = renderPage(
      fakeApi({
        maintenance: () => ({
          status: 'ok',
          maintenance: {
            ...maintenanceOf(START),
            items: [
              {
                id: FUNGHI,
                tax_rate: 'reduced',
                allergens: [],
                removed_options: [],
                sizes: [
                  { variant_id: SMALL, size_id: SIZE_SMALL },
                  { variant_id: LARGE, size_id: SIZE_OLD },
                ],
              },
            ],
          },
        }),
      }),
    );
    await openEdit(FUNGHI_NAME);
    const old = await within(sheet()).findByLabelText<HTMLInputElement>(
      'Groß (nicht mehr in der Kategorie) in €',
    );
    expect(old.value).toBe('11,50');
    fireEvent.change(old, { target: { value: '' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.removeSizePrice).toEqual([{ id: FUNGHI, sizeId: SIZE_OLD }]);
  });
});

// „Mindestens ein Preis“ steht in der Preisgruppe und ist mit dem ersten Preisfeld verbunden.
function expectLastPriceAtPrices(): void {
  const text = within(sheet()).getByText(
    'Mindestens ein Preis muss bleiben. Zum Ausblenden „Von der Karte nehmen“.',
  );
  const group = text.closest('.sheet__group');
  expect(group?.querySelector('h3')?.textContent).toBe('Preis je Größe');
  const first = within(sheet()).getByLabelText('Klein in €');
  expect(first.getAttribute('aria-invalid')).toBe('true');
  expect(first.getAttribute('aria-describedby')?.split(' ')).toContain(text.id);
}

describe('Speisekarte: neues Gericht', () => {
  it('lädt die Größen beim Öffnen und mit „Neu laden“ nach, wenn die Pflege-Lesung scheiterte', async () => {
    let ok = false;
    renderPage(
      fakeApi({
        maintenance: () =>
          ok ? { status: 'ok', maintenance: maintenanceOf(START) } : { status: 'failed' },
      }),
    );
    await openNew();
    expect(
      await within(sheet()).findByText('Die Größen der Kategorie lassen sich gerade nicht laden.'),
    ).toBeTruthy();
    ok = true;
    tap(within(sheet()).getByRole('button', { name: 'Neu laden' }));
    expect(await within(sheet()).findByLabelText('Klein in €')).toBeTruthy();
  });

  it('fragt beim Öffnen von selbst noch einmal nach den Größen', async () => {
    let reads = 0;
    renderPage(
      fakeApi({
        maintenance: () => {
          reads += 1;
          return reads > 1
            ? { status: 'ok', maintenance: maintenanceOf(START) }
            : { status: 'failed' };
        },
      }),
    );
    await screen.findByRole('button', { name: 'Neuer Artikel' });
    await waitFor(() => expect(reads).toBe(1));
    await openNew();
    expect(await within(sheet()).findByLabelText('Klein in €')).toBeTruthy();
  });

  it('meldet eine inzwischen entfernte Größe und schickt ihren Preis nicht mehr', async () => {
    let sizes = PIZZA_SIZES;
    let answer: CreateItemOutcome | undefined = { status: 'not_found' };
    const fake = renderPage(
      fakeApi({
        pizzaSizes: () => sizes,
        create: () => {
          const once = answer;
          answer = undefined;
          if (once !== undefined) sizes = PIZZA_SIZES.filter((z) => z.id !== SIZE_PARTY);
          return once;
        },
      }),
    );
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Klein in €', '8');
    type('Party in €', '19,5');
    tap(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    expect(
      await within(sheet()).findByText('Eine Größe gibt es nicht mehr. Bitte die Preise prüfen.'),
    ).toBeTruthy();
    await waitFor(() => expect(within(sheet()).queryByLabelText('Party in €')).toBeNull());
    tap(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(fake.calls.create).toHaveLength(2));
    expect(fake.calls.create[1]?.prices).toEqual([{ size_id: SIZE_SMALL, price_cents: 800 }]);
  });

  it('zeigt vor der Pflege-Lesung kein Preisfeld für alle Größen, sondern dass die Größen laden', async () => {
    let arrive: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    const fake = renderPage(fakeApi({ maintenanceWait: () => wait }));
    await openNew();
    expect(within(sheet()).queryByLabelText('Preis in €')).toBeNull();
    expect(within(sheet()).getByText('Die Größen der Kategorie werden geladen…')).toBeTruthy();
    type('Name', 'Pizza Diavolo (erfunden)');
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Anlegen/ }));
    expect(fake.calls.create).toEqual([]);
    arrive();
    expect(await within(sheet()).findByLabelText('Klein in €')).toBeTruthy();
  });

  it('verlangt vor dem Senden einen Preis am Feld, speichert nichts', async () => {
    const fake = renderPage();
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    const price = within(sheet()).getByLabelText('Klein in €');
    expect(document.activeElement).toBe(price);
    expect(price.getAttribute('aria-invalid')).toBe('true');
    const describedBy = price.getAttribute('aria-describedby') ?? '';
    expect(document.getElementById(describedBy)?.textContent).toBe(PRICE_NEEDED);
    expect(within(sheet()).queryByText(PRICE_MISSING)).toBeNull();
    expect(fake.calls.create).toEqual([]);
  });

  it('nimmt nach einem schon vergebenen Schlüssel beim nächsten Anlegen einen neuen', async () => {
    let first = true;
    const fake = renderPage(
      fakeApi({
        create: () => {
          if (!first) return undefined;
          first = false;
          return { status: 'idempotency_key_reused' };
        },
      }),
    );
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Klein in €', '9,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    expect(await within(sheet()).findByText(KEY_REUSED)).toBeTruthy();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(fake.calls.create).toHaveLength(2));
    expect(fake.calls.create[1]?.idempotency_key).not.toBe(fake.calls.create[0]?.idempotency_key);
  });

  it('bietet die Größen der Kategorie an, ohne eigene Größen hinzuzufügen', async () => {
    renderPage();
    await openNew();
    for (const label of ['Klein in €', 'Groß in €', 'Party in €']) {
      expect(within(sheet()).getByLabelText(label)).toBeTruthy();
    }
    expect(within(sheet()).queryByRole('button', { name: /Größe hinzufügen/ })).toBeNull();
    expect(within(sheet()).queryByLabelText('Größe')).toBeNull();
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Getränke (erfunden)' }));
    expect(within(sheet()).getByLabelText('Preis in €')).toBeTruthy();
    expect(within(sheet()).queryByLabelText('Klein in €')).toBeNull();
  });

  it('zeigt dieselbe Meldung, wenn der Server den Preis vermisst', async () => {
    renderPage(fakeApi({ create: () => ({ status: 'price_missing' }) }));
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Klein in €', '9,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    expect(await within(sheet()).findByText(PRICE_MISSING)).toBeTruthy();
  });

  it('verlangt einen Namen', async () => {
    const fake = renderPage();
    await openNew();
    type('Klein in €', '9,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    expect(within(sheet()).getByText('Bitte einen Namen eingeben.')).toBeTruthy();
    expect(fake.calls.create).toEqual([]);
  });

  it('legt ein Gericht mit einem Preis in der gewählten Kategorie an, ohne Größennamen', async () => {
    const fake = renderPage();
    await openNew();
    type('Name', 'Fanta (erfunden)');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Getränke (erfunden)' }));
    fireEvent.click(within(sheet()).getByRole('button', { name: '19 %' }));
    type('Preis in €', '2,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.create).toHaveLength(1);
    const sent = fake.calls.create[0];
    expect(sent).toMatchObject({
      category_id: DRINKS,
      name: 'Fanta (erfunden)',
      tax_rate: 'standard',
      default_price_cents: 250,
    });
    expect(sent?.idempotency_key).toMatch(/^[0-9a-f-]{36}$/);
    expect(sent).not.toHaveProperty('item_number');
    expect(await screen.findByText('Fanta (erfunden)')).toBeTruthy();
    expect(
      screen.getAllByText('Fanta (erfunden) angelegt. Gilt ab dem nächsten Anruf.').length,
    ).toBeGreaterThan(0);
  });

  it('legt ein Gericht mit Preisen in zwei Größen der Kategorie und Nummer an', async () => {
    const fake = renderPage();
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Nummer · freiwillig', '45');
    type('Klein in €', '8');
    type('Party in €', '19,5');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(fake.calls.create).toHaveLength(1));
    expect(fake.calls.create[0]).toMatchObject({
      category_id: PIZZA,
      tax_rate: 'reduced',
      item_number: '45',
      prices: [
        { size_id: SIZE_SMALL, price_cents: 800 },
        { size_id: SIZE_PARTY, price_cents: 1950 },
      ],
    });
    expect(fake.calls.create[0]).not.toHaveProperty('default_price_cents');
  });

  it('lehnt einen Betrag, der keiner ist, am Feld seiner Größe ab', async () => {
    const fake = renderPage();
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Klein in €', '8');
    type('Groß in €', '9,x');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    const large = within(sheet()).getByLabelText('Groß in €');
    expect(large.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(large);
    expect(fake.calls.create).toEqual([]);
  });

  it('nennt eine vergebene Nummer am Feld', async () => {
    renderPage(fakeApi({ create: () => ({ status: 'item_number_taken' }) }));
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Nummer · freiwillig', '23');
    type('Klein in €', '9,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    expect(await within(sheet()).findByText('Nummer 23 gibt es schon.')).toBeTruthy();
  });

  it('schickt nach unklarem Ausgang denselben Schlüssel noch einmal', async () => {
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
    await openNew();
    type('Name', 'Pizza Spezial (erfunden)');
    type('Klein in €', '9,50');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await within(sheet()).findByText(/Noch einmal speichern schadet nicht/);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(fake.calls.create).toHaveLength(2));
    expect(fake.calls.create[1]?.idempotency_key).toBe(fake.calls.create[0]?.idempotency_key);
  });

  it('sperrt „Neuer Artikel“ ohne Verbindung sichtbar', async () => {
    renderPage(fakeApi(), 'offline');
    const button = await screen.findByRole('button', { name: /^Neuer Artikel/ });
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Speisekarte: von der Karte nehmen und wiederherstellen', () => {
  it('fragt nach, nimmt das Gericht von der Karte und zeigt es unter „Von der Karte genommen“', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Von der Karte nehmen' }));
    const ask = await screen.findByRole('dialog', { name: `${FUNGHI_NAME} von der Karte nehmen?` });
    expect(within(ask).getByText('Größen und Preise bleiben gespeichert.')).toBeTruthy();
    fireEvent.click(within(ask).getByRole('button', { name: 'Von der Karte nehmen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.archive).toEqual([FUNGHI]);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` })).toBeNull(),
    );
    const archive = screen.getByRole('region', { name: 'Von der Karte genommen' });
    expect(within(archive).getByText(`23 · ${FUNGHI_NAME}`)).toBeTruthy();
    expect(
      screen.getAllByText(`${FUNGHI_NAME} ist von der Karte. Wiederherstellen geht unten.`).length,
    ).toBeGreaterThan(0);
  });

  it('kehrt aus der Rückfrage ohne Änderung zum Gericht zurück, die Preiseingabe bleibt', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '12,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Von der Karte nehmen' }));
    const ask = await screen.findByRole('dialog', { name: `${FUNGHI_NAME} von der Karte nehmen?` });
    fireEvent.click(within(ask).getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByRole('dialog', { name: FUNGHI_NAME })).toBeTruthy();
    expect((within(sheet()).getByLabelText('Groß in €') as HTMLInputElement).value).toBe('12,90');
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('button', { name: 'Von der Karte nehmen' }),
    );
    expect(fake.calls.archive).toEqual([]);
  });

  it('beginnt nach dem Schließen des Blatts wieder mit den Preisen vom Server', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    type('Groß in €', '12,90');
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    answer('Verwerfen');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openEdit(FUNGHI_NAME);
    expect((within(sheet()).getByLabelText('Groß in €') as HTMLInputElement).value).toBe('11,50');
  });

  it('listet Abgenommenes mit Preisen und stellt es mit einem Tipp wieder her', async () => {
    const fake = renderPage();
    const archive = await screen.findByRole('region', { name: 'Von der Karte genommen' });
    fireEvent.click(within(archive).getByRole('button', { name: 'Ansehen (1)' }));
    expect(within(archive).getByText(`31 · ${HAWAII_NAME}`)).toBeTruthy();
    expect(readable(within(archive).getByText(/klein 8,00/).textContent)).toContain('groß 11,00');
    expect(within(archive).getByText('Preise und Größen bleiben gespeichert.')).toBeTruthy();
    fireEvent.click(
      within(archive).getByRole('button', { name: `Wiederherstellen: ${HAWAII_NAME}` }),
    );
    await waitFor(() => expect(fake.calls.restore).toEqual([HAWAII]));
    expect(await screen.findByRole('button', { name: `Bearbeiten: ${HAWAII_NAME}` })).toBeTruthy();
    expect(
      screen.getAllByText(`${HAWAII_NAME} ist wieder auf der Karte, mit den alten Preisen.`).length,
    ).toBeGreaterThan(0);
    expect(within(archive).getByText('Nichts von der Karte genommen.')).toBeTruthy();
  });

  it('zeigt die Karte auch dann, wenn die Liste des Abgenommenen nicht lädt', async () => {
    renderPage(fakeApi({ maintenance: () => ({ status: 'failed' }) }));
    expect(await screen.findByRole('button', { name: `Bearbeiten: ${FUNGHI_NAME}` })).toBeTruthy();
    const archive = screen.getByRole('region', { name: 'Von der Karte genommen' });
    expect(within(archive).getByText(/lädt gerade nicht/)).toBeTruthy();
  });
});
