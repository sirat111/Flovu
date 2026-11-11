import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type Allergen,
  type ChangeMenuItemDetailsBody,
  type ChangeMenuItemLegalBody,
  type CreateMenuItemBody,
  type MenuMaintenance,
  type OrderingMenu,
  type TaxRate,
} from '@fluvo/schemas';
import type { ItemCommandOutcome, MaintenanceResult, OwnerMenuApi } from '../api/owner-menu';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Speisekarte im Inhaberbereich (Prototyp inhaber-speisekarte, FA-12): Name, Nummer und Kategorie eines Gerichts,
// Allergene und Steuersatz nur nach der Warnung „Rechtliche Angaben ändern?“, „Ohne Allergen-Angabe“ in der Liste,
// Allergene beim neuen Artikel. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const COLA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000004';
const NEW_ITEM = '0b0b0b0b-0b0b-4b0b-8b0b-000000000099';

const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const COLA_NAME = 'Cola (erfunden)';
const WITHOUT = 'Ohne Allergen-Angabe';
const STALE =
  'Allergene oder Steuersatz hat inzwischen jemand geändert. Bitte prüfen und noch einmal speichern.';

interface Dish {
  readonly id: string;
  readonly name: string;
  readonly item_number: string | null;
  readonly category: string;
  readonly tax_rate: TaxRate;
  readonly allergens: readonly Allergen[];
  readonly variants: readonly { id: string; name: string; price_cents: number }[];
}

const START: readonly Dish[] = [
  {
    id: FUNGHI,
    name: FUNGHI_NAME,
    item_number: '23',
    category: PIZZA,
    tax_rate: 'reduced',
    allergens: ['gluten', 'milk'],
    variants: [{ id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000001', name: 'klein', price_cents: 850 }],
  },
  {
    id: COLA,
    name: COLA_NAME,
    item_number: null,
    category: DRINKS,
    tax_rate: 'standard',
    allergens: [],
    variants: [{ id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000005', name: 'Standard', price_cents: 250 }],
  },
];

const CATEGORIES = [
  { id: PIZZA, name: 'Pizza (erfunden)' },
  { id: DRINKS, name: 'Getränke (erfunden)' },
];

function menuOf(dishes: readonly Dish[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: CATEGORIES.map((c) => ({
      ...c,
      items: dishes
        .filter((d) => d.category === c.id)
        .map((d) => ({
          id: d.id,
          name: d.name,
          item_number: d.item_number,
          available: true,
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
    archived: [],
    items: dishes.map((d) => ({
      id: d.id,
      tax_rate: d.tax_rate,
      allergens: [...d.allergens],
      removed_options: [],
    })),
  };
}

interface FakeOptions {
  readonly details?: () => ItemCommandOutcome | undefined;
  readonly legal?: () => ItemCommandOutcome | undefined;
  readonly maintenance?: () => MaintenanceResult;
}

function fakeApi(options: FakeOptions = {}) {
  let dishes = [...START];
  const change = (id: string, f: (d: Dish) => Dish) => {
    dishes = dishes.map((d) => (d.id === id ? f(d) : d));
  };
  const calls = {
    details: [] as { id: string; body: ChangeMenuItemDetailsBody }[],
    legal: [] as { id: string; body: ChangeMenuItemLegalBody }[],
    prices: [] as { id: string; body: unknown }[],
    create: [] as CreateMenuItemBody[],
  };
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve({ status: 'ok', menu: menuOf(dishes) }),
    getMaintenance: () =>
      Promise.resolve(
        options.maintenance?.() ?? { status: 'ok', maintenance: maintenanceOf(dishes) },
      ),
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
    setSizePrice: () => Promise.resolve({ status: 'unclear' }),
    removeSizePrice: () => Promise.resolve({ status: 'unclear' }),
    createChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    renameChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    removeChoiceGroup: () => Promise.resolve({ status: 'unclear' }),
    createChoice: () => Promise.resolve({ status: 'unclear' }),
    updateChoice: () => Promise.resolve({ status: 'unclear' }),
    removeChoice: () => Promise.resolve({ status: 'unclear' }),
    copyChoiceGroups: () => Promise.resolve({ status: 'unclear' }),
    assignPriceSize: () => Promise.resolve({ status: 'unclear' }),
    setSinglePrice: () => Promise.resolve({ status: 'unclear' }),
    createItem: (body) => {
      calls.create.push(body);
      dishes.push({
        id: NEW_ITEM,
        name: body.name,
        item_number: body.item_number ?? null,
        category: body.category_id,
        tax_rate: body.tax_rate,
        allergens: body.allergens ?? [],
        variants: [
          {
            id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000100',
            name: 'Standard',
            price_cents: body.default_price_cents ?? 0,
          },
        ],
      });
      return Promise.resolve({ status: 'ok', itemId: NEW_ITEM });
    },
    changePrices: (id, body) => {
      calls.prices.push({ id, body });
      return Promise.resolve({ status: 'ok', changed: true });
    },
    setAvailability: () => Promise.resolve({ status: 'ok', changed: true }),
    archiveItem: () => Promise.resolve({ status: 'ok', changed: true }),
    restoreItem: () => Promise.resolve({ status: 'ok', changed: true }),
    changeDetails: (id, body) => {
      calls.details.push({ id, body });
      const special = options.details?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (d) => ({
        ...d,
        name: body.name ?? d.name,
        item_number: body.item_number === undefined ? d.item_number : body.item_number,
        category: body.category_id ?? d.category,
      }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
    changeLegal: (id, body) => {
      calls.legal.push({ id, body });
      const special = options.legal?.();
      if (special !== undefined) return Promise.resolve(special);
      change(id, (d) => ({
        ...d,
        tax_rate: body.tax_rate ?? d.tax_rate,
        allergens: body.allergens ?? d.allergens,
      }));
      return Promise.resolve({ status: 'ok', changed: true });
    },
  };
  return { api, calls };
}

function renderPage(fake = fakeApi()) {
  render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection="online"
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

function type(label: string, value: string): void {
  fireEvent.change(within(sheet()).getByLabelText(label), { target: { value } });
}

function chip(group: string, label: string): HTMLElement {
  return within(within(sheet()).getByRole('group', { name: group })).getByRole('button', {
    name: label,
  });
}

function save(): void {
  fireEvent.click(within(sheet()).getByRole('button', { name: 'Speichern' }));
}

describe('Speisekarte: Ohne Allergen-Angabe', () => {
  it('nennt in der Liste die Gerichte ohne Allergen-Angabe als Wort', async () => {
    renderPage();
    await screen.findByRole('button', { name: `Bearbeiten: ${COLA_NAME}` });
    await waitFor(() => expect(within(rowOf(COLA_NAME)).getByText(WITHOUT)).toBeTruthy());
    expect(within(rowOf(FUNGHI_NAME)).queryByText(WITHOUT)).toBeNull();
  });

  it('behauptet nichts, solange Allergene und Steuersatz nicht geladen sind', async () => {
    renderPage(fakeApi({ maintenance: () => ({ status: 'failed' }) }));
    await screen.findByRole('button', { name: `Bearbeiten: ${COLA_NAME}` });
    expect(screen.queryByText(WITHOUT)).toBeNull();
    await openEdit(COLA_NAME);
    expect(within(sheet()).getByText('Allergene und Steuersatz laden gerade nicht.')).toBeTruthy();
    expect(within(sheet()).queryByRole('group', { name: 'Allergene' })).toBeNull();
  });
});

describe('Speisekarte: Name, Nummer und Kategorie', () => {
  it('zeigt den Stand des Servers im Blatt', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    expect((within(sheet()).getByLabelText('Name des Gerichts') as HTMLInputElement).value).toBe(
      FUNGHI_NAME,
    );
    expect((within(sheet()).getByLabelText('Nummer · freiwillig') as HTMLInputElement).value).toBe(
      '23',
    );
    expect(chip('Kategorie', 'Pizza (erfunden)').getAttribute('aria-pressed')).toBe('true');
  });

  it('schickt nur, was sich geändert hat, ohne Warnung, und zeigt danach den neuen Stand', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Name des Gerichts', '  Pizza Pilz (erfunden) ');
    fireEvent.click(chip('Kategorie', 'Getränke (erfunden)'));
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.details).toEqual([
      // Ein Wechsel der Kategorie bestätigt zunächst, dass kein Preis wegfällt (ADR 0054 Nachtrag).
      {
        id: FUNGHI,
        body: { name: 'Pizza Pilz (erfunden)', category_id: DRINKS, dropped_variant_ids: [] },
      },
    ]);
    expect(fake.calls.legal).toEqual([]);
    expect(fake.calls.prices).toEqual([]);
    expect(
      await screen.findByRole('button', { name: 'Bearbeiten: Pizza Pilz (erfunden)' }),
    ).toBeTruthy();
    expect(
      // Ein Wechsel der Kategorie wird als Wechsel angesagt (ADR 0054 Nachtrag).
      screen.getAllByText(
        'Pizza Pilz (erfunden) ist jetzt in Getränke (erfunden). Gilt ab dem nächsten Anruf.',
      ).length,
    ).toBeGreaterThan(0);
  });

  it('nimmt eine gelöschte Nummer als „keine Nummer“', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Nummer · freiwillig', '  ');
    save();
    await waitFor(() => expect(fake.calls.details).toHaveLength(1));
    expect(fake.calls.details[0]?.body).toEqual({ item_number: null });
  });

  it('verlangt einen Namen und schickt sonst nichts', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    type('Name des Gerichts', ' ');
    save();
    expect(within(sheet()).getByText('Bitte einen Namen eingeben.')).toBeTruthy();
    expect(document.activeElement).toBe(within(sheet()).getByLabelText('Name des Gerichts'));
    expect(fake.calls.details).toEqual([]);
  });

  it('nennt eine vergebene Nummer am Feld und lässt das Blatt offen', async () => {
    renderPage(fakeApi({ details: () => ({ status: 'item_number_taken' }) }));
    await openEdit(COLA_NAME);
    type('Nummer · freiwillig', '23');
    save();
    expect(await within(sheet()).findByText('Nummer 23 gibt es schon.')).toBeTruthy();
    const field = within(sheet()).getByLabelText('Nummer · freiwillig');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect((field as HTMLInputElement).value).toBe('23');
  });
});

describe('Speisekarte: Allergene und Steuersatz nur mit Warnung', () => {
  it('zeigt die Allergene und den Steuersatz vom Server', async () => {
    renderPage();
    await openEdit(FUNGHI_NAME);
    expect(chip('Allergene', 'Glutenhaltiges Getreide').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Allergene', 'Milch').getAttribute('aria-pressed')).toBe('true');
    expect(chip('Allergene', 'Senf').getAttribute('aria-pressed')).toBe('false');
    expect(chip('Steuersatz', '7 %').getAttribute('aria-pressed')).toBe('true');
  });

  it('fragt vor dem Senden nach, nennt die Änderung und schickt sie erst nach der Bestätigung', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Allergene', 'Senf'));
    fireEvent.click(chip('Allergene', 'Milch'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    expect(within(ask).getByText('Du bist für diese Angaben verantwortlich')).toBeTruthy();
    expect(within(ask).getByText('Allergene ergänzt: Senf')).toBeTruthy();
    expect(within(ask).getByText('Allergene entfernt: Milch')).toBeTruthy();
    // Die konkreten Änderungen gehören zur Beschreibung des Dialogs: Sie werden beim Öffnen vorgelesen.
    const description = (ask.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
    expect(description).toContain('Du bist für diese Angaben verantwortlich');
    expect(description).toContain('Allergene ergänzt: Senf');
    expect(description).toContain('Allergene entfernt: Milch');
    expect(fake.calls.legal).toEqual([]);

    fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.legal).toEqual([
      {
        id: FUNGHI,
        body: {
          allergens: ['gluten', 'mustard'],
          warning: { confirmed: true, allergens_before: ['gluten', 'milk'] },
        },
      },
    ]);
    expect(
      screen.getAllByText(`${FUNGHI_NAME} gespeichert und protokolliert.`).length,
    ).toBeGreaterThan(0);
  });

  it('nennt einen neuen Steuersatz und schickt nur ihn mit dem alten Stand', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Steuersatz', '19 %'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    expect(within(ask).getByText('Steuersatz 7 % auf 19 %')).toBeTruthy();
    fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
    await waitFor(() => expect(fake.calls.legal).toHaveLength(1));
    expect(fake.calls.legal[0]?.body).toEqual({
      tax_rate: 'standard',
      warning: { confirmed: true, tax_rate_before: 'reduced' },
    });
  });

  it('kehrt aus der Warnung ohne Änderung zum Gericht zurück, die Auswahl bleibt', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Allergene', 'Senf'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Zurück' }));
    expect(await screen.findByRole('dialog', { name: FUNGHI_NAME })).toBeTruthy();
    expect(chip('Allergene', 'Senf').getAttribute('aria-pressed')).toBe('true');
    expect(fake.calls.legal).toEqual([]);
  });

  it('fragt nicht, wenn die Auswahl wieder dem Stand entspricht', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Allergene', 'Senf'));
    fireEvent.click(chip('Allergene', 'Senf'));
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.calls.legal).toEqual([]);
  });

  it('schickt Name und Allergene zusammen erst nach der Bestätigung', async () => {
    const fake = renderPage();
    await openEdit(COLA_NAME);
    type('Name des Gerichts', 'Cola Zero (erfunden)');
    fireEvent.click(chip('Allergene', 'Sellerie'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    expect(fake.calls.details).toEqual([]);
    fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
    await waitFor(() => expect(fake.calls.legal).toHaveLength(1));
    expect(fake.calls.details).toEqual([{ id: COLA, body: { name: 'Cola Zero (erfunden)' } }]);
    await waitFor(() =>
      expect(within(rowOf('Cola Zero (erfunden)')).queryByText(WITHOUT)).toBeNull(),
    );
  });

  it('bringt bei inzwischen geändertem Stand zurück zum Gericht und sagt, was zu tun ist', async () => {
    renderPage(fakeApi({ legal: () => ({ status: 'confirmation_stale' }) }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Allergene', 'Senf'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
    expect(await screen.findByRole('dialog', { name: FUNGHI_NAME })).toBeTruthy();
    expect(within(sheet()).getByText(STALE)).toBeTruthy();
  });

  it('bleibt bei unklarem Ausgang in der Warnung und sagt, dass Wiederholen nicht schadet', async () => {
    renderPage(fakeApi({ legal: () => ({ status: 'unclear' }) }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Steuersatz', '19 %'));
    save();
    const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
    fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
    expect(await within(ask).findByText(/Noch einmal speichern schadet nicht/)).toBeTruthy();
  });
});

describe('Speisekarte: Allergene beim neuen Artikel', () => {
  it('schickt die gewählten Allergene mit', async () => {
    const fake = renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Neuer Artikel' }));
    await screen.findByRole('dialog', { name: 'Neuer Artikel' });
    type('Name', 'Pizza Spezial (erfunden)');
    type('Preis in €', '9,50');
    expect(within(sheet()).getByText('Du bist für diese Angaben verantwortlich.')).toBeTruthy();
    fireEvent.click(chip('Allergene', 'Glutenhaltiges Getreide'));
    fireEvent.click(chip('Allergene', 'Milch'));
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Anlegen' }));
    await waitFor(() => expect(fake.calls.create).toHaveLength(1));
    expect(fake.calls.create[0]?.allergens).toEqual(['gluten', 'milk']);
  });
});
