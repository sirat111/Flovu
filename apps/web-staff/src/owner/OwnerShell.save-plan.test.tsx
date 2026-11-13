import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  type Allergen,
  type ChangeMenuItemDetailsBody,
  type ChangeMenuItemLegalBody,
  type MenuMaintenance,
  type OrderingMenu,
  type TaxRate,
} from '@fluvo/schemas';
import type { ItemCommandOutcome, OwnerMenuApi } from '../api/owner-menu';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Speichern im Blatt eines Gerichts (FA-12): Was vor einer Ablehnung ankam, steht sofort in der Liste, auch wenn die
// neue Lesung ausbleibt; was abgelehnt oder unklar ist, nicht. Dazu Ansage und Fokus nach Erfolg, nach Rückkehr aus
// der Warnung und wenn das Gericht verschwunden ist. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const COLA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000004';

const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const COLA_NAME = 'Cola (erfunden)';
const COLA_ZERO = 'Cola Zero (erfunden)';
const DRINKS_NAME = 'Getränke (erfunden)';
const WITHOUT = 'Ohne Allergen-Angabe';
const GONE = 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
const UNCLEAR =
  'Keine sichere Antwort vom Server. Der Stand wird neu geladen. Noch einmal speichern schadet nicht.';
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
  { id: DRINKS, name: DRINKS_NAME },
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
}

// `reads.down`: Ab jetzt scheitert jede Lesung; die Liste zeigt dann nur, was die Seite selbst übernommen hat.
function fakeApi(options: FakeOptions = {}) {
  let dishes = [...START];
  const reads = { down: false };
  const change = (id: string, f: (d: Dish) => Dish) => {
    dishes = dishes.map((d) => (d.id === id ? f(d) : d));
  };
  const calls = {
    details: [] as { id: string; body: ChangeMenuItemDetailsBody }[],
    legal: [] as { id: string; body: ChangeMenuItemLegalBody }[],
  };
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () =>
      Promise.resolve(reads.down ? { status: 'error' } : { status: 'ok', menu: menuOf(dishes) }),
    getMaintenance: () =>
      Promise.resolve(
        reads.down ? { status: 'failed' } : { status: 'ok', maintenance: maintenanceOf(dishes) },
      ),
    createIngredient: unclear,
    updateIngredient: unclear,
    archiveIngredient: unclear,
    createOption: unclear,
    changeOptionPrices: unclear,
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
    createItem: unclear,
    changePrices: unclear,
    setAvailability: unclear,
    archiveItem: unclear,
    restoreItem: unclear,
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
  return { api, calls, reads };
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

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function editButton(name: string): HTMLElement {
  return screen.getByRole('button', { name: `Bearbeiten: ${name}` });
}

// Die Zeile über ihren Knopf: Der Name steht bei offenem Blatt auch in dessen Überschrift.
function rowOf(name: string): HTMLElement {
  const found = editButton(name).closest('li');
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

async function confirmWarning(): Promise<HTMLElement> {
  const ask = await screen.findByRole('dialog', { name: 'Rechtliche Angaben ändern?' });
  fireEvent.click(within(ask).getByRole('button', { name: 'Änderung bestätigen' }));
  return ask;
}

function said(text: string): boolean {
  return screen.queryAllByText(text).length > 0;
}

function pageTitle(): HTMLElement {
  return screen.getByRole('heading', { name: 'Speisekarte', level: 1 });
}

describe('Speisekarte: Speichern ohne Änderung', () => {
  it('schickt nichts, schließt das Blatt, sagt es an und fokussiert „Bearbeiten“', async () => {
    const fake = renderPage();
    await openEdit(FUNGHI_NAME);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said(`${FUNGHI_NAME} ist unverändert.`)).toBe(true);
    expect(fake.calls.details).toEqual([]);
    expect(fake.calls.legal).toEqual([]);
    await waitFor(() => expect(document.activeElement).toBe(editButton(FUNGHI_NAME)));
  });
});

describe('Speisekarte: Was angekommen ist, steht sofort da', () => {
  it('übernimmt Name und Allergene in die Liste, auch wenn die neue Lesung ausbleibt', async () => {
    const fake = renderPage();
    await openEdit(COLA_NAME);
    await waitFor(() => expect(within(rowOf(COLA_NAME)).getByText(WITHOUT)).toBeTruthy());
    type('Name des Gerichts', COLA_ZERO);
    fireEvent.click(chip('Allergene', 'Sellerie'));
    save();
    fake.reads.down = true;
    await confirmWarning();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said(`${COLA_ZERO} gespeichert und protokolliert.`)).toBe(true);
    expect(within(rowOf(COLA_ZERO)).queryByText(WITHOUT)).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(editButton(COLA_ZERO)));
  });

  it('übernimmt nach einer späteren Ablehnung nur den angekommenen Teil und fokussiert „Speichern“', async () => {
    const fake = renderPage(fakeApi({ legal: () => ({ status: 'confirmation_stale' }) }));
    await openEdit(COLA_NAME);
    await waitFor(() => expect(within(rowOf(COLA_NAME)).getByText(WITHOUT)).toBeTruthy());
    type('Name des Gerichts', COLA_ZERO);
    fireEvent.click(chip('Allergene', 'Sellerie'));
    save();
    fake.reads.down = true;
    await confirmWarning();
    expect(await screen.findByRole('dialog', { name: COLA_ZERO })).toBeTruthy();
    expect(within(sheet()).getByText(STALE)).toBeTruthy();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(sheet()).getByRole('button', { name: 'Speichern' }),
      ),
    );
    // Der Name kam an, die Allergene nicht.
    expect(fake.calls.details).toEqual([{ id: COLA, body: { name: COLA_ZERO } }]);
    expect(within(rowOf(COLA_ZERO)).getByText(WITHOUT)).toBeTruthy();
  });

  it('übernimmt bei unklarem Ausgang nichts und lässt das Blatt mit dem Hinweis offen', async () => {
    const fake = renderPage(fakeApi({ details: () => ({ status: 'unclear' }) }));
    await openEdit(COLA_NAME);
    type('Name des Gerichts', COLA_ZERO);
    fake.reads.down = true;
    save();
    expect(await within(sheet()).findByText(UNCLEAR)).toBeTruthy();
    expect(screen.getByRole('dialog', { name: COLA_NAME })).toBeTruthy();
    expect(rowOf(COLA_NAME)).toBeTruthy();
    expect(screen.queryByRole('button', { name: `Bearbeiten: ${COLA_ZERO}` })).toBeNull();
  });
});

describe('Speisekarte: Wechsel der Kategorie vor einer späteren Ablehnung', () => {
  it('nennt den angekommenen Wechsel vor dem unklaren Ausgang in der Warnung', async () => {
    renderPage(fakeApi({ legal: () => ({ status: 'unclear' }) }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Kategorie', DRINKS_NAME));
    fireEvent.click(chip('Allergene', 'Senf'));
    save();
    const ask = await confirmWarning();
    expect(
      await within(ask).findByText(`${FUNGHI_NAME} ist jetzt in ${DRINKS_NAME}. ${UNCLEAR}`),
    ).toBeTruthy();
    expect(screen.getByRole('dialog', { name: 'Rechtliche Angaben ändern?' })).toBe(ask);
  });

  it('schließt das Blatt, wenn das Gericht danach verschwunden ist, und nennt beides', async () => {
    renderPage(fakeApi({ legal: () => ({ status: 'not_found' }) }));
    await openEdit(FUNGHI_NAME);
    fireEvent.click(chip('Kategorie', DRINKS_NAME));
    fireEvent.click(chip('Allergene', 'Senf'));
    save();
    await confirmWarning();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said(`${FUNGHI_NAME} ist jetzt in ${DRINKS_NAME}. ${GONE}`)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(pageTitle()));
  });
});

describe('Speisekarte: Gericht beim Speichern verschwunden', () => {
  it('schließt das Blatt, sagt es an und fokussiert die Überschrift', async () => {
    renderPage(fakeApi({ details: () => ({ status: 'not_found' }) }));
    await openEdit(COLA_NAME);
    type('Name des Gerichts', COLA_ZERO);
    save();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(said(GONE)).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(pageTitle()));
  });

  it('übergibt eine abgelaufene Sitzung an die Anmeldung, ohne etwas anzusagen', async () => {
    const page = renderPage(fakeApi({ details: () => ({ status: 'session_expired' }) }));
    await openEdit(COLA_NAME);
    type('Name des Gerichts', COLA_ZERO);
    save();
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalledTimes(1));
    expect(said(GONE)).toBe(false);
    expect(said(UNCLEAR)).toBe(false);
  });
});
