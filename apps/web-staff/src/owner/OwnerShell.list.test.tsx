import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { pathForOwnerView } from '../view-url';
import { OwnerShell } from './OwnerShell';

// Kopf, Suche und Liste der Seite „Speisekarte“: Zurück-Link, Zähler, Suchfeld, das beim Filtern dasselbe bleibt,
// Fokus nach dem Schließen eines Blatts. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const DRINKS = '0a0a0a0a-0a0a-4a0a-8a0a-000000000002';
const FUNGHI = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const COLA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const FUNGHI_NAME = 'Pizza Funghi (erfunden)';
const COLA_NAME = 'Cola (erfunden)';

function menuOf(): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA,
        name: 'Pizza',
        items: [
          {
            id: FUNGHI,
            name: FUNGHI_NAME,
            item_number: '23',
            available: false,
            variants: [
              { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000001', name: 'Standard', price_cents: 850 },
            ],
            options: [],
            ingredients: [],
          },
        ],
      },
      {
        id: DRINKS,
        name: 'Getränke',
        items: [
          {
            id: COLA,
            name: COLA_NAME,
            item_number: null,
            available: true,
            variants: [
              { id: '0c0c0c0c-0c0c-4c0c-8c0c-000000000002', name: 'Standard', price_cents: 250 },
            ],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

function fakeApi(menu: () => GetMenuResult | Promise<GetMenuResult>) {
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => Promise.resolve(menu()),
    getMaintenance: () =>
      Promise.resolve({
        status: 'ok',
        maintenance: {
          categories: [
            { id: PIZZA, name: 'Pizza' },
            { id: DRINKS, name: 'Getränke' },
          ],
          archived: [],
          items: [],
        },
      }),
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
  };
  return { api };
}

function renderPage(
  fake: ReturnType<typeof fakeApi>,
  options: { readonly onShowOverview?: () => void; readonly connection?: ConnectionStatus } = {},
) {
  return render(
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={options.connection ?? 'online'}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
        {...(options.onShowOverview === undefined
          ? {}
          : { onShowOverview: options.onShowOverview })}
      />
    </WorkHoldsProvider>,
  );
}

function title(): HTMLElement {
  const found = document.querySelector<HTMLElement>('main > .page__title');
  if (found === null) throw new Error('kein Titel');
  return found;
}

describe('Speisekarte: Kopf der Seite', () => {
  it('führt mit dem Link „Übersicht“ ohne Neuladen zurück, wenn die Seite ihn anbietet', async () => {
    const onShowOverview = vi.fn();
    renderPage(
      fakeApi(() => ({ status: 'ok', menu: menuOf() })),
      { onShowOverview },
    );
    await screen.findByText(FUNGHI_NAME);
    const back = within(title()).getByRole('link', { name: 'Übersicht' });
    expect(back.getAttribute('href')).toBe(pathForOwnerView('overview'));
    expect(back.className).toBe('btn page__back');
    expect(back.querySelector('svg')).not.toBeNull();
    expect(title().firstElementChild).toBe(back);
    const click = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    back.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(onShowOverview).toHaveBeenCalledTimes(1);
  });

  it('zeigt ohne Rückweg nur Überschrift und Zähler', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText(FUNGHI_NAME);
    expect(within(title()).queryByRole('link')).toBeNull();
    const heading = within(title()).getByRole('heading', { level: 1, name: 'Speisekarte' });
    expect(heading.getAttribute('tabindex')).toBe('-1');
    expect(title().children).toHaveLength(2);
    const count = title().lastElementChild;
    expect(count?.className).toBe('page__sub');
    expect(count?.textContent).toBe('2 Artikel · 1 momentan aus');
  });

  it('zeigt keinen Zähler, solange die Karte lädt', () => {
    renderPage(fakeApi(() => new Promise<GetMenuResult>(() => undefined)));
    expect(title().children).toHaveLength(1);
    expect(document.querySelector('.page__sub')).toBeNull();
  });

  it('zeigt keinen Zähler bei leerer Karte, dafür die Knöpfe unter „Noch keine Artikel“', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: { categories: [], incomplete: [] } })));
    const empty = await screen.findByRole('region', { name: 'Noch keine Artikel' });
    expect(document.querySelector('.page__sub')).toBeNull();
    const acts = empty.nextElementSibling;
    if (!(acts instanceof HTMLElement)) throw new Error('no element after the empty-menu region');
    expect(acts.className).toBe('panel__acts');
    expect(
      within(acts)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Kategorien', 'Neuer Artikel']);
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

describe('Speisekarte: Suchen und filtern', () => {
  it('behält Suchfeld, Fokus und Begriff, auch wenn nichts passt und danach wieder etwas', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText(FUNGHI_NAME);
    const search = screen.getByRole('searchbox', { name: 'Artikel suchen' });
    search.focus();
    fireEvent.change(search, { target: { value: 'gibt es nicht' } });
    const nothing = screen.getByText('Nichts gefunden.');
    expect(nothing.getAttribute('role')).toBe('status');
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('searchbox', { name: 'Artikel suchen' })).toBe(search);

    fireEvent.change(search, { target: { value: 'cola' } });
    expect(screen.getByText(COLA_NAME)).toBeTruthy();
    expect(screen.queryByText('Nichts gefunden.')).toBeNull();
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('searchbox', { name: 'Artikel suchen' })).toBe(search);
    expect(search).toHaveProperty('value', 'cola');
  });

  it('behält das Suchfeld und seinen Begriff beim Wechsel der Kategorie', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText(FUNGHI_NAME);
    const search = screen.getByRole('searchbox', { name: 'Artikel suchen' });
    fireEvent.change(search, { target: { value: 'pizza' } });
    const group = screen.getByRole('group', { name: 'Kategorie' });
    const drinks = within(group).getByRole('button', { name: 'Getränke' });
    fireEvent.click(drinks);
    expect(screen.getByText('Nichts gefunden.')).toBeTruthy();
    expect(within(group).getByRole('button', { name: 'Getränke' })).toBe(drinks);
    expect(drinks.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(within(group).getByRole('button', { name: 'Alle' }));
    expect(screen.getByText(FUNGHI_NAME)).toBeTruthy();
    expect(screen.getByRole('searchbox', { name: 'Artikel suchen' })).toBe(search);
    expect(search).toHaveProperty('value', 'pizza');
  });

  it('ordnet Suche, Knöpfe, Chips und Liste in fester Reihenfolge', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText(FUNGHI_NAME);
    const panel = screen.getByRole('region', { name: 'Suchen und filtern' });
    const head = panel.firstElementChild;
    expect(head?.className).toBe('panel__head');
    expect(head?.firstElementChild?.className).toBe('search card-search');
    expect(head?.lastElementChild?.className).toBe('panel__acts');
    expect(head?.nextElementSibling?.getAttribute('aria-label')).toBe('Kategorie');
    expect(panel.nextElementSibling?.className).toBe('page__lanes');
    const chips = within(screen.getByRole('group', { name: 'Kategorie' }))
      .getAllByRole('button')
      .map((chip) => [chip.textContent, chip.getAttribute('aria-pressed')]);
    expect(chips).toEqual([
      ['Alle', 'true'],
      ['Pizza', 'false'],
      ['Getränke', 'false'],
    ]);
  });
});

describe('Speisekarte: Zeilen der Liste', () => {
  it('nennt je Zeile Nummer, Name, Zustand und Preis und bietet Umschalten und Bearbeiten', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    const pizza = await screen.findByRole('region', { name: 'Pizza' });
    expect(pizza.className).toBe('lane');
    const row = within(pizza).getByRole('listitem');
    expect(row.className).toBe('item item--off');
    expect(row.querySelector('.item__no')?.textContent).toBe('23');
    expect(row.querySelector('.item__state')?.textContent).toBe('momentan aus');
    const acts = within(row).getAllByRole('button');
    expect(acts.map((b) => b.textContent)).toEqual([
      'Wieder an: Pizza Funghi (erfunden)',
      `Bearbeiten: ${FUNGHI_NAME}`,
    ]);
    expect(acts[1]?.getAttribute('aria-haspopup')).toBe('dialog');

    const drinks = screen.getByRole('region', { name: 'Getränke' });
    const cola = within(drinks).getByRole('listitem');
    expect(cola.className).toBe('item');
    expect(cola.querySelector('.item__no')?.textContent).toBe('–');
    expect(cola.querySelector('.item__state')).toBeNull();
  });
});

describe('Speisekarte: Fokus nach den Blättern der Kopfknöpfe', () => {
  it('bringt den Fokus nach „Zurück“ aus „Neuer Artikel“ auf dessen Knopf', async () => {
    renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText(FUNGHI_NAME);
    fireEvent.click(screen.getByRole('button', { name: 'Neuer Artikel' }));
    const sheet = await screen.findByRole('dialog', { name: 'Neuer Artikel' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Zurück' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Neuer Artikel' })),
    );
  });
});
