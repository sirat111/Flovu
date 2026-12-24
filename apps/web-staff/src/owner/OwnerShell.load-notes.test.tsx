import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { OwnerMenuApi } from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Was über der Karte steht, solange sie lädt, nicht kam oder ohne Verbindung nur der letzte Stand ist: Text, Rolle,
// Aussehen und Platz direkt unter der Überschrift. Ein Server im Speicher, erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const MARGHERITA = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const STANDARD = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';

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
            item_number: null,
            available: true,
            variants: [{ id: STANDARD, name: 'Standard', price_cents: 850 }],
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
  const calls = { menu: 0, maintenance: 0 };
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => {
      calls.menu += 1;
      return Promise.resolve(menu());
    },
    getMaintenance: () => {
      calls.maintenance += 1;
      return Promise.resolve({ status: 'failed' });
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
  return { api, calls };
}

function renderPage(fake: ReturnType<typeof fakeApi>, connection: ConnectionStatus = 'online') {
  const page = (status: ConnectionStatus) => (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={status}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={vi.fn()}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
  const { rerender } = render(page(connection));
  return { setConnection: (status: ConnectionStatus) => rerender(page(status)) };
}

// Das Element direkt unter dem Titel der Seite.
function belowTitle(): Element {
  const next = document.querySelector('main > .page__title')?.nextElementSibling;
  if (next === null || next === undefined) throw new Error('nichts unter dem Titel');
  return next;
}

describe('Speisekarte: Hinweise zum Stand der Karte', () => {
  it('zeigt „Einen Moment…“ als Status unter dem Titel, solange die Karte lädt', async () => {
    let answer: (result: GetMenuResult) => void = () => undefined;
    const pending = new Promise<GetMenuResult>((resolve) => {
      answer = resolve;
    });
    renderPage(fakeApi(() => pending));
    const hint = await screen.findByText('Einen Moment…');
    expect(hint.tagName).toBe('P');
    expect(hint.className).toBe('panel__hint');
    expect(hint.getAttribute('role')).toBe('status');
    expect(belowTitle().tagName).toBe('SECTION');
    expect(belowTitle().className).toBe('panel');
    expect(belowTitle().children).toHaveLength(1);
    answer({ status: 'ok', menu: menuOf() });
    await waitFor(() => expect(screen.queryByText('Einen Moment…')).toBeNull());
  });

  it('zeigt ohne Verbindung den Stand mit Uhrzeit als Status mit Symbol', async () => {
    const page = renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText('Pizza Margherita (erfunden)');
    expect(document.querySelector('.note')).toBeNull();
    page.setConnection('offline');
    await screen.findByText('Keine Verbindung');
    const note = belowTitle();
    expect(note.className).toBe('note note--error');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(note.querySelector('b')?.textContent).toBe('Keine Verbindung');
    expect(note.querySelector('span')?.textContent).toBe(
      'Angezeigt ist der Stand von 19:38. Ändern geht erst wieder mit Verbindung.',
    );
    expect(note.nextElementSibling?.getAttribute('aria-label')).toBe('Suchen und filtern');
  });

  it('nennt bei gestörtem Server dessen Grund im selben Hinweis', async () => {
    const page = renderPage(fakeApi(() => ({ status: 'ok', menu: menuOf() })));
    await screen.findByText('Pizza Margherita (erfunden)');
    page.setConnection('degraded');
    await screen.findByText('Server gestört');
    const note = belowTitle();
    expect(note.className).toBe('note note--error');
    expect(note.querySelector('span')?.textContent).toBe(
      'Angezeigt ist der Stand von 19:38. Ändern geht erst wieder, wenn der Server antwortet.',
    );
  });

  it('bietet nach einem Ladefehler „Erneut versuchen“, das Karte und Pflege neu liest', async () => {
    let failing = true;
    const fake = fakeApi(() => (failing ? { status: 'error' } : { status: 'ok', menu: menuOf() }));
    renderPage(fake);
    const text = await screen.findByText('Die Karte lädt gerade nicht.');
    expect(text.getAttribute('role')).toBe('status');
    expect(belowTitle().className).toBe('panel');
    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retry.className).toBe('btn btn--primary');
    expect(retry.getAttribute('type')).toBe('button');
    await waitFor(() => expect(fake.calls.maintenance).toBe(1));
    const before = { ...fake.calls };
    failing = false;
    fireEvent.click(retry);
    await screen.findByText('Pizza Margherita (erfunden)');
    expect(fake.calls).toEqual({ menu: before.menu + 1, maintenance: before.maintenance + 1 });
    expect(screen.queryByText('Die Karte lädt gerade nicht.')).toBeNull();
  });

  it('zeigt bei gestörtem Server statt „Erneut versuchen“ den Hinweis, dass die Karte von selbst kommt', async () => {
    renderPage(
      fakeApi(() => ({ status: 'error' })),
      'degraded',
    );
    const text = await screen.findByText(
      'Die Karte lädt gerade nicht: Der Server ist gestört. Sie kommt, sobald er wieder antwortet.',
    );
    expect(screen.queryByText(/ohne Verbindung/)).toBeNull();
    const note = belowTitle();
    expect(note.contains(text)).toBe(true);
    expect(note.className).toBe('note note--error');
    expect(note.getAttribute('role')).toBe('status');
    expect(note.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.queryByText('Server gestört')).toBeNull();
  });

  it('lässt Fokus und Begriff im Suchfeld stehen, während der Hinweis kommt und wieder geht', async () => {
    const fake = fakeApi(() => ({ status: 'ok', menu: menuOf() }));
    const page = renderPage(fake);
    await screen.findByText('Pizza Margherita (erfunden)');
    const search = screen.getByRole('searchbox', { name: 'Artikel suchen' });
    search.focus();
    fireEvent.change(search, { target: { value: 'pizza' } });
    expect(document.activeElement).toBe(search);

    page.setConnection('offline');
    await screen.findByText('Keine Verbindung');
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('searchbox', { name: 'Artikel suchen' })).toBe(search);

    const menuReads = fake.calls.menu;
    page.setConnection('online');
    await waitFor(() => expect(screen.queryByText('Keine Verbindung')).toBeNull());
    // Bei der Rückkehr liest die Seite neu; auch danach ist es dasselbe Feld.
    await waitFor(() => expect(fake.calls.menu).toBe(menuReads + 1));
    await screen.findByText('Pizza Margherita (erfunden)');
    expect(document.activeElement).toBe(search);
    expect(screen.getByRole('searchbox', { name: 'Artikel suchen' })).toBe(search);
    expect(search).toHaveProperty('value', 'pizza');
  });
});
