import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type ChangeMenuItemDetailsBody,
  type MenuMaintenance,
  type OrderingMenu,
  type SetMenuItemSinglePriceBody,
  type SetMenuItemSizePriceBody,
} from '@fluvo/schemas';
import type { ItemCommandOutcome, OwnerMenuApi, SetSizePriceOutcome } from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { renderForPendingEffects } from '../../test/pending-effects';
import { OwnerShell } from './OwnerShell';

// Umhängen mit Rückfrage, Einheitspreis für eine Größe und ein abgenommenes Gericht bepreisen (Prototyp
// inhaber-speisekarte, ADR 0054 Nachtrag): Was beim Wechsel der Kategorie wegfiele, nennt der Server; die Seite fragt
// genau das nach und gleicht keine Namen selbst ab. Während des Sendens ist das Gesendete gesperrt; eine Antwort gilt
// für genau das, was gesendet wurde. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const PASTA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000003';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const TONNO = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const SPINACI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000003';
const WATER = '0b0b0b0b-0b0b-4b0b-8b0b-000000000004';
const SMALL = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const LARGE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000002';
const TONNO_PRICE = '0c0c0c0c-0c0c-4c0c-8c0c-000000000003';
const SIZE_SMALL = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const SIZE_LARGE = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const PASTA_SMALL = '0d0d0d0d-0d0d-4d0d-8d0d-000000000003';
const CHEESE = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001';
const SPINACI_CHEESE = '0e0e0e0e-0e0e-4e0e-8e0e-000000000002';

const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const TONNO_NAME = 'Pizza Tonno (erfunden)';
const SPINACI_NAME = 'Pizza Spinaci (erfunden)';
const WATER_NAME = 'Wasser (erfunden)';
const PIZZA_NAME = 'Pizza (erfunden)';
const PASTA_NAME = 'Pasta (erfunden)';
const DRINKS_NAME = 'Getränke (erfunden)';

interface Variant {
  readonly id: string;
  // `null`: Einheitspreis.
  readonly size: string | null;
  readonly price_cents: number;
}

interface Dish {
  readonly id: string;
  readonly name: string;
  readonly category: string;
  readonly archived: boolean;
  readonly variants: readonly Variant[];
  readonly options: readonly {
    readonly id: string;
    readonly name: string;
    readonly surcharges: readonly {
      readonly variant_id: string;
      readonly surcharge_cents: number;
    }[];
  }[];
}

const SIZES: Readonly<Record<string, readonly { readonly id: string; readonly name: string }[]>> = {
  [PIZZA]: [
    { id: SIZE_SMALL, name: 'klein' },
    { id: SIZE_LARGE, name: 'groß' },
  ],
  [PASTA]: [{ id: PASTA_SMALL, name: 'KLEIN' }],
  [DRINKS]: [],
};
const CATEGORY_NAMES: Readonly<Record<string, string>> = {
  [PIZZA]: PIZZA_NAME,
  [PASTA]: PASTA_NAME,
  [DRINKS]: DRINKS_NAME,
};
const CATEGORY_IDS = [PIZZA, PASTA, DRINKS];

const START: readonly Dish[] = [
  {
    id: FUNGHI,
    name: FUNGHI_NAME,
    category: PIZZA,
    archived: false,
    variants: [
      { id: SMALL, size: SIZE_SMALL, price_cents: 850 },
      { id: LARGE, size: SIZE_LARGE, price_cents: 1150 },
    ],
    options: [
      {
        id: CHEESE,
        name: 'Extra Käse (erfunden)',
        surcharges: [
          { variant_id: SMALL, surcharge_cents: 100 },
          { variant_id: LARGE, surcharge_cents: 150 },
        ],
      },
    ],
  },
  {
    id: TONNO,
    name: TONNO_NAME,
    category: PIZZA,
    archived: false,
    variants: [{ id: TONNO_PRICE, size: null, price_cents: 990 }],
    options: [],
  },
  {
    id: SPINACI,
    name: SPINACI_NAME,
    category: PIZZA,
    archived: true,
    variants: [],
    options: [{ id: SPINACI_CHEESE, name: 'Extra Käse (erfunden)', surcharges: [] }],
  },
  {
    id: WATER,
    name: WATER_NAME,
    category: DRINKS,
    archived: true,
    variants: [],
    options: [],
  },
];

function sizeName(dish: Dish, variant: Variant): string {
  if (variant.size === null) return 'Standard';
  return SIZES[dish.category]?.find((s) => s.id === variant.size)?.name ?? '?';
}

function variantsOf(dish: Dish) {
  return dish.variants.map((v) => ({
    id: v.id,
    name: sizeName(dish, v),
    price_cents: v.price_cents,
  }));
}

function menuOf(dishes: readonly Dish[], ids: readonly string[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: ids
      .map((id) => ({
        id,
        name: CATEGORY_NAMES[id],
        items: dishes
          .filter((d) => d.category === id && !d.archived)
          .map((d) => ({
            id: d.id,
            name: d.name,
            item_number: null,
            available: true,
            variants: variantsOf(d),
            options: d.options.map((o) => ({
              id: o.id,
              name: o.name,
              // Aufpreise eines weggefallenen Preises bleiben gespeichert, die Karte zeigt sie nicht.
              surcharges: o.surcharges.filter((x) => d.variants.some((v) => v.id === x.variant_id)),
            })),
            ingredients: [],
          })),
      }))
      .filter((c) => c.items.length > 0),
    incomplete: [],
  });
}

function maintenanceOf(dishes: readonly Dish[], ids: readonly string[]): MenuMaintenance {
  return {
    categories: ids.map((id) => ({
      id,
      name: CATEGORY_NAMES[id] ?? '',
      sizes: SIZES[id] ?? [],
    })),
    archived: dishes
      .filter((d) => d.archived)
      .map((d) => ({
        id: d.id,
        name: d.name,
        item_number: null,
        category_id: d.category,
        archived_at: '2026-11-01T10:00:00.000Z',
        variants: variantsOf(d),
        options: d.options.map((o) => ({ id: o.id, name: o.name })),
      })),
    items: dishes
      .filter((d) => !d.archived)
      .map((d) => ({
        id: d.id,
        tax_rate: 'reduced',
        allergens: [],
        removed_options: [],
        sizes: d.variants.flatMap((v) =>
          v.size === null ? [] : [{ variant_id: v.id, size_id: v.size }],
        ),
      })),
  };
}

type Wait = () => Promise<void>;

interface FakeOptions {
  readonly details?: () => ItemCommandOutcome | undefined;
  readonly sizePrice?: (sizeId: string) => SetSizePriceOutcome | undefined;
  readonly restore?: () => ItemCommandOutcome | undefined;
  // Gesetzt: Die Antwort kommt erst, wenn das Versprechen erfüllt ist.
  readonly waitDetails?: Wait;
  readonly waitSizePrice?: Wait;
  readonly restoreWait?: Wait;
}

function fakeApi(options: FakeOptions = {}) {
  let dishes = [...START];
  let next = 100;
  const newId = () => `0f0f0f0f-0f0f-4f0f-8f0f-000000000${String(next++)}`;
  const change = (id: string, f: (d: Dish) => Dish) => {
    dishes = dishes.map((d) => (d.id === id ? f(d) : d));
  };
  const calls = {
    details: [] as { id: string; body: ChangeMenuItemDetailsBody }[],
    assign: [] as { id: string; sizeId: string }[],
    sizePrice: [] as { id: string; body: SetMenuItemSizePriceBody }[],
    singlePrice: [] as { id: string; body: SetMenuItemSinglePriceBody }[],
    restore: [] as string[],
    prices: [] as { id: string; body: unknown }[],
    optionPrices: [] as { id: string; body: unknown }[],
  };
  // Kategorien, die der Server kennt; ein Test kann eine verschwinden lassen.
  let categoryIds: readonly string[] = CATEGORY_IDS;
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: menuOf(dishes, categoryIds) }),
    getMaintenance: () =>
      Promise.resolve({ status: 'ok', maintenance: maintenanceOf(dishes, categoryIds) }),
    createItem: unclear,
    changePrices: (id, body) => {
      calls.prices.push({ id, body });
      return Promise.resolve({ status: 'ok', changed: true });
    },
    changeLegal: unclear,
    setAvailability: unclear,
    archiveItem: unclear,
    createIngredient: unclear,
    updateIngredient: unclear,
    archiveIngredient: unclear,
    createOption: unclear,
    changeOptionPrices: (id, body) => {
      calls.optionPrices.push({ id, body });
      return Promise.resolve({ status: 'ok', changed: true });
    },
    archiveOption: unclear,
    restoreOption: unclear,
    createCategory: unclear,
    renameCategory: unclear,
    moveCategory: unclear,
    removeCategory: unclear,
    createSize: unclear,
    renameSize: unclear,
    moveSize: unclear,
    removeSize: unclear,
    removeSizePrice: unclear,
    createChoiceGroup: unclear,
    renameChoiceGroup: unclear,
    removeChoiceGroup: unclear,
    createChoice: unclear,
    updateChoice: unclear,
    removeChoice: unclear,
    copyChoiceGroups: unclear,
    // Wie der Kern: gleichnamige Größen (ohne Groß/klein) gehen mit, der Rest nur mit Bestätigung.
    changeDetails: async (id, body) => {
      calls.details.push({ id, body });
      await options.waitDetails?.();
      const special = options.details?.();
      if (special !== undefined) return special;
      const dish = dishes.find((d) => d.id === id);
      const target = body.category_id;
      if (dish === undefined || target === undefined) return { status: 'ok', changed: true };
      const sized = dish.variants.filter((v) => v.size !== null);
      const to = SIZES[target] ?? [];
      if (sized.length > 0 && to.length === 0) return { status: 'sizes_differ' };
      const moves = sized.map((v) => ({
        variant: v,
        to: to.find((s) => s.name.toLowerCase() === sizeName(dish, v).toLowerCase()),
      }));
      const dropped = moves.filter((m) => m.to === undefined).map((m) => m.variant.id);
      const confirmed = [...(body.dropped_variant_ids ?? [])].sort();
      if (confirmed.join() !== [...dropped].sort().join()) {
        return { status: 'confirmation_stale', droppedVariantIds: dropped };
      }
      if (sized.length > 0 && dropped.length === sized.length) return { status: 'last_price' };
      change(id, (d) => ({
        ...d,
        category: target,
        variants: d.variants.flatMap((v) => {
          if (v.size === null) return [v];
          const m = moves.find((x) => x.variant.id === v.id);
          return m?.to === undefined ? [] : [{ ...v, size: m.to.id }];
        }),
      }));
      return { status: 'ok', changed: true };
    },
    assignPriceSize: (id, sizeId) => {
      calls.assign.push({ id, sizeId });
      change(id, (d) => ({ ...d, variants: d.variants.map((v) => ({ ...v, size: sizeId })) }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    setSizePrice: async (id, body) => {
      calls.sizePrice.push({ id, body });
      await options.waitSizePrice?.();
      const special = options.sizePrice?.(body.size_id);
      if (special !== undefined) return special;
      const variantId = newId();
      change(id, (d) => ({
        ...d,
        variants: [
          ...d.variants,
          { id: variantId, size: body.size_id, price_cents: body.price_cents },
        ],
      }));
      return { status: 'ok', changed: true, variantId };
    },
    setSinglePrice: (id, body) => {
      calls.singlePrice.push({ id, body });
      const variantId = newId();
      change(id, (d) => ({
        ...d,
        variants: [{ id: variantId, size: null, price_cents: body.price_cents }],
      }));
      return Promise.resolve({ status: 'ok', changed: true, variantId });
    },
    restoreItem: async (id) => {
      calls.restore.push(id);
      await options.restoreWait?.();
      const special = options.restore?.();
      if (special !== undefined) return special;
      const dish = dishes.find((d) => d.id === id);
      if (dish === undefined || dish.variants.length === 0) return { status: 'price_missing' };
      change(id, (d) => ({ ...d, archived: false }));
      return { status: 'ok', changed: true };
    },
  };
  return {
    api,
    calls,
    // Von woanders geändert, etwa auf einem zweiten Tablet.
    elsewhere: (id: string, f: (d: Dish) => Dish) => change(id, f),
    categoriesNow: (ids: readonly string[]) => {
      categoryIds = ids;
    },
  };
}

function page(fake: ReturnType<typeof fakeApi>, connection: ConnectionStatus) {
  return (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={connection}
        timezone="Europe/Berlin"
        now={() => new Date('2026-11-11T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
}

function renderPage(fake = fakeApi()) {
  const view = render(page(fake, 'online'));
  // Wie nach einem Ausfall: offline, dann wieder online lädt Karte und Pflege neu.
  const reconnect = () => {
    view.rerender(page(fake, 'offline'));
    view.rerender(page(fake, 'online'));
  };
  return { ...fake, reconnect };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait: () => wait, open };
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function said(text: string): boolean {
  return screen.queryAllByText(text).length > 0;
}

async function openEdit(name: string): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: `Bearbeiten: ${name}` }));
  await screen.findByRole('dialog', { name });
}

function pickCategory(name: string): void {
  const details = within(sheet()).getByText('Name, Nummer und Kategorie').closest('details');
  if (details !== null && !details.open) {
    fireEvent.click(within(sheet()).getByText('Name, Nummer und Kategorie'));
  }
  // Ein gesperrter Chip nennt dahinter seinen Grund.
  fireEvent.click(
    within(within(sheet()).getByRole('group', { name: 'Kategorie' })).getByRole('button', {
      name: (accessible) => accessible.startsWith(name),
    }),
  );
}

function save(): void {
  fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
}

function input(label: string): HTMLInputElement {
  const found = within(sheet()).getByLabelText(label);
  if (!(found instanceof HTMLInputElement)) throw new Error('kein Feld');
  return found;
}

async function openArchive(): Promise<void> {
  fireEvent.click(await screen.findByRole('button', { name: /^Ansehen \(/ }));
}

describe('Speisekarte: Einheitspreis für eine Größe', () => {
  it('bietet bei einem Einheitspreis in einer Kategorie mit Größen die Wahl der Größe an', async () => {
    const fake = renderPage();
    await openEdit(TONNO_NAME);
    const group = within(sheet()).getByRole('group', { name: 'Preis gilt für' });
    expect(
      within(group).getByRole('button', { name: 'Alle Größen' }).getAttribute('aria-pressed'),
    ).toBe('true');
    fireEvent.click(within(group).getByRole('button', { name: 'groß' }));
    expect(within(sheet()).getByText(/Gilt dann nur für groß/)).toBeTruthy();
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.assign).toEqual([{ id: TONNO, sizeId: SIZE_LARGE }]);
    await waitFor(() =>
      expect(
        said(`${TONNO_NAME}: Der Preis gilt jetzt für groß. Gilt ab dem nächsten Anruf.`),
      ).toBe(true),
    );
  });

  it('fragt nicht nach der Größe, wenn die Kategorie keine hat oder der Preis bleibt', async () => {
    const fake = renderPage();
    await openEdit(TONNO_NAME);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.assign).toEqual([]);
  });
});

describe('Speisekarte: Kategorie wechseln mit Rückfrage', () => {
  it('sperrt die Preise beim Wechsel und fragt nach, was der Server als wegfallend nennt', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    expect(input('Klein in €').getAttribute('aria-readonly')).toBe('true');
    expect(input('Groß in €').readOnly).toBe(true);
    expect(
      within(sheet()).getByText(`Die Preise ändern sich erst nach dem Wechsel nach ${PASTA_NAME}.`),
    ).toBeTruthy();
    save();
    const question = await within(sheet()).findByRole('group', {
      name: `Nach ${PASTA_NAME} wechseln?`,
    });
    expect(fake.calls.details).toEqual([
      { id: FUNGHI, body: { category_id: PASTA, dropped_variant_ids: [] } },
    ]);
    expect(within(question).getByText('Geht mit: klein, 8,50 €')).toBeTruthy();
    expect(within(question).getByText('Fällt weg: groß, 11,50 €')).toBeTruthy();
    expect(within(sheet()).queryByRole('button', { name: 'Speichern' })).toBeNull();
    const confirm = within(question).getByRole('button', { name: 'Wechseln, Preis entfernen' });
    await waitFor(() => expect(document.activeElement).toBe(confirm));

    fireEvent.click(confirm);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.details[1]).toEqual({
      id: FUNGHI,
      body: { category_id: PASTA, dropped_variant_ids: [LARGE] },
    });
    await waitFor(() =>
      expect(
        said(
          `${FUNGHI_NAME} ist jetzt in ${PASTA_NAME}; groß entfernt. Gilt ab dem nächsten Anruf.`,
        ),
      ).toBe(true),
    );
  });

  it('nimmt mit „Abbrechen“ die Kategorie zurück und gibt die Preise frei', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    const question = await within(sheet()).findByRole('group', {
      name: `Nach ${PASTA_NAME} wechseln?`,
    });
    fireEvent.click(within(question).getByRole('button', { name: 'Abbrechen' }));
    await waitFor(() =>
      expect(
        within(sheet()).queryByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` }),
      ).toBeNull(),
    );
    const pizza = within(within(sheet()).getByRole('group', { name: 'Kategorie' })).getByRole(
      'button',
      { name: PIZZA_NAME },
    );
    expect(pizza.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(pizza));
    expect(input('Klein in €').readOnly).toBe(false);
    expect(fake.calls.details).toHaveLength(1);
  });

  it('sperrt Rückfrage und Abbrechen, solange die Bestätigung unterwegs ist', async () => {
    const hold = gate();
    let first = true;
    const fake = renderPage(
      fakeApi({
        waitDetails: () => {
          if (first) {
            first = false;
            return Promise.resolve();
          }
          return hold.wait();
        },
      }),
    );
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    const question = await within(sheet()).findByRole('group', {
      name: `Nach ${PASTA_NAME} wechseln?`,
    });
    fireEvent.click(within(question).getByRole('button', { name: 'Wechseln, Preis entfernen' }));
    const cancel = within(question).getByRole('button', { name: /^Abbrechen/ });
    await waitFor(() => expect(cancel.getAttribute('aria-disabled')).toBe('true'));
    fireEvent.click(cancel);
    expect(
      within(sheet()).getByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` }),
    ).toBeTruthy();
    await act(async () => {
      hold.open();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.details).toHaveLength(2);
  });

  it('nennt eine Kategorie ohne Größen, statt das Gericht „in seiner Kategorie“ zu halten', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(DRINKS_NAME);
    save();
    expect(
      await within(sheet()).findByText(
        `${DRINKS_NAME} hat keine Größen. Ein Gericht mit Preisen je Größe kann dort nicht hin.`,
      ),
    ).toBeTruthy();
    expect(within(sheet()).queryByText(/bleibt in seiner Kategorie/)).toBeNull();
  });

  it('nennt last_price beim Wechsel als fehlendes Gegenstück', async () => {
    renderPage(fakeApi({ details: () => ({ status: 'last_price' }) }));
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    expect(
      await within(sheet()).findByText(
        `${PASTA_NAME} hat keine dieser Größen; ${FUNGHI_NAME} stünde ohne Preis auf der Karte.`,
      ),
    ).toBeTruthy();
  });
});

describe('Speisekarte: Preis eintragen und zurückholen', () => {
  it('bietet bei einem abgenommenen Gericht ohne Preis „Preis eintragen“ statt „Wiederherstellen“', async () => {
    renderPage();
    await openArchive();
    const row = screen.getByText(SPINACI_NAME).closest('li');
    if (row === null) throw new Error('keine Zeile');
    expect(
      within(row).getByText('Ohne Preis: Erst einen eintragen, dann kommt es zurück.'),
    ).toBeTruthy();
    expect(within(row).queryByRole('button', { name: /Wiederherstellen/ })).toBeNull();
    expect(
      within(row).getByRole('button', { name: `Preis eintragen: ${SPINACI_NAME}` }),
    ).toBeTruthy();
  });

  it('trägt einen Preis je Größe mit den Aufpreisen der Extras ein und holt das Gericht zurück', async () => {
    const fake = renderPage();
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${SPINACI_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${SPINACI_NAME}` });
    fireEvent.change(input('Klein in €'), { target: { value: '8,50' } });
    const extras = within(sheet()).getByRole('group', { name: 'Aufpreise klein' });
    fireEvent.change(within(extras).getByLabelText('Extra Käse (erfunden) in €'), {
      target: { value: '1,00' },
    });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.sizePrice).toEqual([
      {
        id: SPINACI,
        body: {
          size_id: SIZE_SMALL,
          price_cents: 850,
          surcharges: [{ option_id: SPINACI_CHEESE, surcharge_cents: 100 }],
        },
      },
    ]);
    expect(fake.calls.restore).toEqual([SPINACI]);
    await waitFor(() =>
      expect(said(`${SPINACI_NAME} hat einen Preis und ist wieder auf der Karte.`)).toBe(true),
    );
    await screen.findByRole('button', { name: `Bearbeiten: ${SPINACI_NAME}` });
  });

  it('nimmt in einer Kategorie ohne Größen einen Preis', async () => {
    const fake = renderPage();
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${WATER_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${WATER_NAME}` });
    fireEvent.change(input('Preis in €'), { target: { value: '2,00' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.singlePrice).toEqual([
      { id: WATER, body: { price_cents: 200, surcharges: [] } },
    ]);
    expect(fake.calls.restore).toEqual([WATER]);
  });

  it('sagt ehrlich, wenn der Preis steht, das Zurückholen aber abgelehnt wurde', async () => {
    renderPage(fakeApi({ restore: () => ({ status: 'forbidden' }) }));
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${WATER_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${WATER_NAME}` });
    fireEvent.change(input('Preis in €'), { target: { value: '2,00' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(
        said(
          `Der Preis von ${WATER_NAME} ist gespeichert, zurück auf der Karte ist es noch nicht. Unten „Wiederherstellen“ noch einmal versuchen.`,
        ),
      ).toBe(true),
    );
    await screen.findByRole('button', { name: `Wiederherstellen: ${WATER_NAME}` });
  });

  it('lässt das Blatt bei einer Ablehnung des Preises offen und holt nichts zurück', async () => {
    const fake = renderPage(fakeApi({ sizePrice: () => ({ status: 'price_missing' }) }));
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${SPINACI_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${SPINACI_NAME}` });
    fireEvent.change(input('Groß in €'), { target: { value: '11,00' } });
    fireEvent.change(input('Extra Käse (erfunden) in €'), { target: { value: '1,50' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    expect(
      await within(sheet()).findByText(
        'Für ein Extra fehlt der Aufpreis. Die Liste ist neu geladen, bitte prüfen.',
      ),
    ).toBeTruthy();
    expect(fake.calls.restore).toEqual([]);
  });

  it('sperrt Felder und „Zurück“, solange gesendet wird', async () => {
    const hold = gate();
    renderPage(fakeApi({ waitSizePrice: hold.wait }));
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${SPINACI_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${SPINACI_NAME}` });
    fireEvent.change(input('Klein in €'), { target: { value: '8,50' } });
    fireEvent.change(input('Extra Käse (erfunden) in €'), { target: { value: '1,00' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    await waitFor(() => expect(input('Klein in €').readOnly).toBe(true));
    expect(input('Klein in €').getAttribute('aria-readonly')).toBe('true');
    const back = within(sheet()).getByRole('button', { name: /^Zurück/ });
    expect(back.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(back);
    expect(screen.getByRole('dialog', { name: `Preis für ${SPINACI_NAME}` })).toBeTruthy();
    await act(async () => {
      hold.open();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('schließt das Blatt mit Ansage, wenn das Gericht nach einem Neuladen schon zurück ist', async () => {
    const fake = renderPage();
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${WATER_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${WATER_NAME}` });
    fake.elsewhere(WATER, (d) => ({
      ...d,
      archived: false,
      variants: [{ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000999', size: null, price_cents: 200 }],
    }));
    fake.reconnect();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(said(`${WATER_NAME} ist nicht mehr unter „Von der Karte genommen“.`)).toBe(true),
    );
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-focus-key')).toBe('archtoggle'),
    );
    expect(fake.calls.singlePrice).toEqual([]);
  });
});

describe('Speisekarte: Wechsel der Kategorie und Preise nicht gleichzeitig', () => {
  it('sperrt den Wechsel der Kategorie, solange ein getippter Preis nicht gespeichert ist', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.change(input('Klein in €'), { target: { value: '9,00' } });
    pickCategory(PASTA_NAME);
    const chips = within(within(sheet()).getByRole('group', { name: 'Kategorie' }));
    const pasta = chips.getByRole('button', { name: /^Pasta \(erfunden\)/ });
    expect(pasta.getAttribute('aria-disabled')).toBe('true');
    expect(pasta.getAttribute('aria-pressed')).toBe('false');
    await waitFor(() =>
      expect(said('Erst die geänderten Preise speichern oder zurücksetzen.')).toBe(true),
    );
    expect(input('Klein in €').readOnly).toBe(false);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.details).toEqual([]);
    expect(fake.calls.prices).toEqual([
      { id: FUNGHI, body: { variant_prices: [{ variant_id: SMALL, price_cents: 900 }] } },
    ]);
  });

  it('sperrt den Wechsel auch, solange „Preis gilt für“ oder ein Aufpreis geändert ist', async () => {
    renderPage();
    await openEdit(TONNO_NAME);
    fireEvent.click(
      within(within(sheet()).getByRole('group', { name: 'Preis gilt für' })).getByRole('button', {
        name: 'groß',
      }),
    );
    pickCategory(DRINKS_NAME);
    expect(
      within(within(sheet()).getByRole('group', { name: 'Kategorie' }))
        .getByRole('button', { name: /^Pizza \(erfunden\)/ })
        .getAttribute('aria-pressed'),
    ).toBe('true');

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Zurück' }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(within(sheet()).getByText(/Extras und Aufpreise/));
    const surcharge = document.querySelector<HTMLInputElement>(`[id$="-x-${CHEESE}-${LARGE}"]`);
    if (surcharge === null) throw new Error('kein Aufpreisfeld');
    fireEvent.change(surcharge, { target: { value: '2,00' } });
    pickCategory(PASTA_NAME);
    expect(
      within(within(sheet()).getByRole('group', { name: 'Kategorie' }))
        .getByRole('button', { name: /^Pasta \(erfunden\)/ })
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });

  it('sperrt die Aufpreise der Extras, solange ein Wechsel gewählt ist', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    fireEvent.click(within(sheet()).getByText(/Extras und Aufpreise/));
    const surcharge = document.querySelector<HTMLInputElement>(`[id$="-x-${CHEESE}-${LARGE}"]`);
    expect(surcharge?.readOnly).toBe(true);
    expect(surcharge?.getAttribute('aria-readonly')).toBe('true');
  });

  it('sperrt die Kategorien, solange die Rückfrage offen ist', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    await within(sheet()).findByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` });
    const drinks = within(within(sheet()).getByRole('group', { name: 'Kategorie' })).getByRole(
      'button',
      { name: /^Getränke \(erfunden\)/ },
    );
    expect(drinks.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(drinks);
    expect(
      within(sheet()).getByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` }),
    ).toBeTruthy();
    await waitFor(() => expect(said('Erst die Rückfrage beantworten.')).toBe(true));
  });

  it('sagt an, wenn nach der Bestätigung inzwischen mehr wegfiele', async () => {
    let n = 0;
    const fake = renderPage(
      fakeApi({
        details: () => {
          n += 1;
          return n === 2
            ? { status: 'confirmation_stale', droppedVariantIds: [SMALL, LARGE] }
            : undefined;
        },
      }),
    );
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    const question = await within(sheet()).findByRole('group', {
      name: `Nach ${PASTA_NAME} wechseln?`,
    });
    fireEvent.click(within(question).getByRole('button', { name: 'Wechseln, Preis entfernen' }));
    await waitFor(() => expect(fake.calls.details).toHaveLength(2));
    const again = await within(sheet()).findByRole('group', {
      name: `Nach ${PASTA_NAME} wechseln?`,
    });
    expect(within(again).getByRole('alert').textContent).toBe(
      'Inzwischen fällt mehr weg. Bitte prüfen.',
    );
    expect(within(again).getByText('Fällt weg: klein, 8,50 €')).toBeTruthy();
    expect(within(again).getByRole('button', { name: 'Wechseln, Preise entfernen' })).toBeTruthy();
  });

  it('nimmt eine verschwundene Zielkategorie zurück, mit Ansage und Fokus auf die alte', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    await within(sheet()).findByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` });
    fake.categoriesNow([PIZZA, DRINKS]);
    fake.reconnect();
    await waitFor(() =>
      expect(
        within(sheet()).queryByRole('group', { name: `Nach ${PASTA_NAME} wechseln?` }),
      ).toBeNull(),
    );
    await waitFor(() => expect(said(`${PASTA_NAME} gibt es nicht mehr.`)).toBe(true));
    const pizza = within(within(sheet()).getByRole('group', { name: 'Kategorie' })).getByRole(
      'button',
      { name: PIZZA_NAME },
    );
    expect(pizza.getAttribute('aria-pressed')).toBe('true');
    await waitFor(() => expect(document.activeElement).toBe(pizza));
    expect(input('Klein in €').readOnly).toBe(false);
  });

  it('zeigt not_found beim Wechsel am Blatt, statt es zu schließen', async () => {
    renderPage(fakeApi({ details: () => ({ status: 'not_found' }) }));
    await openEdit(FUNGHI_NAME);
    pickCategory(PASTA_NAME);
    save();
    expect(
      await within(sheet()).findByText(
        `${PASTA_NAME} gibt es nicht mehr. Die Liste ist neu geladen.`,
      ),
    ).toBeTruthy();
  });

  it('sagt einen Wechsel ohne wegfallende Preise als Wechsel an', async () => {
    renderPage();
    await openEdit(TONNO_NAME);
    pickCategory(DRINKS_NAME);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(said(`${TONNO_NAME} ist jetzt in ${DRINKS_NAME}. Gilt ab dem nächsten Anruf.`)).toBe(
        true,
      ),
    );
  });

  it('lässt „Preis gilt für“ während des Sendens stehen', async () => {
    const hold = gate();
    const fake = renderPage(fakeApi({ waitDetails: hold.wait }));
    await openEdit(TONNO_NAME);
    const group = within(sheet()).getByRole('group', { name: 'Preis gilt für' });
    fireEvent.click(within(group).getByRole('button', { name: 'groß' }));
    fireEvent.click(within(sheet()).getByText('Name, Nummer und Kategorie'));
    fireEvent.change(input('Name des Gerichts'), { target: { value: 'Tonno neu (erfunden)' } });
    save();
    await waitFor(() => expect(fake.calls.details).toHaveLength(1));
    fireEvent.click(within(group).getByRole('button', { name: /^klein/ }));
    expect(within(group).getByRole('button', { name: /^groß/ }).getAttribute('aria-pressed')).toBe(
      'true',
    );
    await act(async () => {
      hold.open();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.assign).toEqual([{ id: TONNO, sizeId: SIZE_LARGE }]);
  });
});

describe('Speisekarte: Preis eintragen, ehrlich bei Teilerfolg', () => {
  it('nennt, welcher Preis schon steht, wenn ein späterer abgelehnt wird', async () => {
    const fake = renderPage(
      fakeApi({
        sizePrice: (sizeId) => (sizeId === SIZE_LARGE ? { status: 'price_missing' } : undefined),
      }),
    );
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${SPINACI_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${SPINACI_NAME}` });
    fireEvent.change(input('Klein in €'), { target: { value: '8,50' } });
    fireEvent.change(input('Groß in €'), { target: { value: '11,00' } });
    for (const field of within(sheet()).getAllByLabelText('Extra Käse (erfunden) in €')) {
      fireEvent.change(field, { target: { value: '1,00' } });
    }
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    expect(
      await within(sheet()).findByText(
        'Gespeichert ist schon: klein. Für ein Extra fehlt der Aufpreis. Die Liste ist neu geladen, bitte prüfen.',
      ),
    ).toBeTruthy();
    expect(fake.calls.restore).toEqual([]);
  });

  it('sagt bei unklarem Zurückholen, dass es unklar ist', async () => {
    renderPage(fakeApi({ restore: () => ({ status: 'unclear' }) }));
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${WATER_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${WATER_NAME}` });
    fireEvent.change(input('Preis in €'), { target: { value: '2,00' } });
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern und zurückholen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(
        said(
          `Der Preis von ${WATER_NAME} ist gespeichert; ob es zurück auf der Karte ist, ist unklar. Die Liste ist neu geladen.`,
        ),
      ).toBe(true),
    );
    await waitFor(() =>
      expect(document.activeElement?.getAttribute('data-focus-key')).toBe('archtoggle'),
    );
  });

  it('schließt das Blatt mit Ansage, wenn das Gericht anderswo einen Preis bekam', async () => {
    const fake = renderPage();
    await openArchive();
    fireEvent.click(screen.getByRole('button', { name: `Preis eintragen: ${WATER_NAME}` }));
    await screen.findByRole('dialog', { name: `Preis für ${WATER_NAME}` });
    fake.elsewhere(WATER, (d) => ({
      ...d,
      variants: [{ id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000998', size: null, price_cents: 200 }],
    }));
    fake.reconnect();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() =>
      expect(said(`${WATER_NAME} hat inzwischen einen Preis. Zurückholen geht unten.`)).toBe(true),
    );
    await screen.findByRole('button', { name: `Wiederherstellen: ${WATER_NAME}` });
  });
});

// Ein Tipp oder eine Antwort, bevor die Effekte des letzten Zeichnens gelaufen sind.
function setupPending(fake: ReturnType<typeof fakeApi>) {
  const holds = createWorkHolds();
  return renderForPendingEffects(() => (
    <WorkHoldsProvider value={holds}>
      <OwnerShell
        api={fake.api}
        connection="online"
        timezone="Europe/Berlin"
        now={() => new Date('2026-11-11T17:38:00.000Z')}
        onSessionExpired={() => undefined}
        onSheetChange={() => undefined}
      />
    </WorkHoldsProvider>
  ));
}

describe('Blatt des Gerichts: Fokus mit ausstehenden Effekten', () => {
  it('geht beim Speichern ohne Namen in das Namensfeld, auch wenn sein Abschnitt zu ist', async () => {
    const { tapBeforeEffects } = setupPending(fakeApi());
    await openEdit(FUNGHI_NAME);
    const section = within(sheet()).getByText('Name, Nummer und Kategorie');
    fireEvent.click(section);
    const name = input('Name des Gerichts');
    fireEvent.change(name, { target: { value: '' } });
    fireEvent.click(section);
    await waitFor(() => expect(section.closest('details')?.open).toBe(false));

    await tapBeforeEffects(() =>
      within(sheet()).getByRole('button', { name: 'Speichern' }).click(),
    );

    expect(section.closest('details')?.open).toBe(true);
    expect(document.activeElement).toBe(name);
  });
});
