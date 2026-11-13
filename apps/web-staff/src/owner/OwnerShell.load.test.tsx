import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult } from '../api/new-order';
import type { MaintenanceResult, OwnerMenuApi } from '../api/owner-menu';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { createWorkHolds, WorkHoldsProvider } from '../pwa/work-holds';
import { OwnerShell } from './OwnerShell';

// Laden von Karte und Pflege-Lesung: beim Öffnen, bei der Rückkehr der Verbindung, der neueste Abruf gewinnt, ein
// Fehler lässt den letzten Stand stehen. Ein Server im Speicher, dessen Antworten einzeln zurückgehalten werden
// können; erfundene Testdaten.

const PIZZA = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const FIRST = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const SECOND = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const STANDARD = '0c0c0c0c-0c0c-4c0c-8c0c-000000000001';
const OLD_NAME = 'Pizza Alt (erfunden)';
const NEW_NAME = 'Pizza Neu (erfunden)';

function menuNamed(name: string): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA,
        name: 'Pizza',
        items: [
          {
            id: FIRST,
            name,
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

function maintenanceWith(archivedCount: number): MaintenanceResult {
  const archived = [FIRST, SECOND].slice(0, archivedCount).map((id, index) => ({
    id,
    name: `Abgenommen ${index + 1} (erfunden)`,
    item_number: null,
    category_id: PIZZA,
    archived_at: '2026-10-01T10:00:00.000Z',
    variants: [{ id: STANDARD, name: 'Standard', price_cents: 900 }],
  }));
  return {
    status: 'ok',
    maintenance: { categories: [{ id: PIZZA, name: 'Pizza' }], archived, items: [] },
  };
}

type Answer<T> = T | Promise<T>;

// Je Abruf die nächste Antwort aus der Liste; ist sie leer, die letzte Vorgabe.
function fakeApi(
  menus: Answer<GetMenuResult>[],
  maintenances: Answer<MaintenanceResult>[] = [maintenanceWith(0)],
) {
  const calls = { menu: 0, maintenance: 0 };
  const fallbackMenu = menus[menus.length - 1];
  const fallbackMaintenance = maintenances[maintenances.length - 1];
  const unclear = () => Promise.resolve({ status: 'unclear' } as const);
  const api: OwnerMenuApi = {
    getMenu: () => {
      calls.menu += 1;
      const next = menus.length > 1 ? menus.shift() : fallbackMenu;
      if (next === undefined) throw new Error('keine Karte vorgegeben');
      return Promise.resolve(next);
    },
    getMaintenance: () => {
      calls.maintenance += 1;
      const next = maintenances.length > 1 ? maintenances.shift() : fallbackMaintenance;
      if (next === undefined) throw new Error('keine Pflege-Lesung vorgegeben');
      return Promise.resolve(next);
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

function held<T>() {
  let release: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

function renderPage(fake: ReturnType<typeof fakeApi>, connection: ConnectionStatus = 'online') {
  const onSessionExpired = vi.fn();
  const page = (status: ConnectionStatus) => (
    <WorkHoldsProvider value={createWorkHolds()}>
      <OwnerShell
        api={fake.api}
        connection={status}
        timezone="Europe/Berlin"
        now={() => new Date('2026-10-16T17:38:00.000Z')}
        onSessionExpired={onSessionExpired}
        onSheetChange={vi.fn()}
      />
    </WorkHoldsProvider>
  );
  const { rerender } = render(page(connection));
  return {
    onSessionExpired,
    setConnection: (status: ConnectionStatus) => rerender(page(status)),
  };
}

// Offline und zurück: Die Seite liest bei der Rückkehr Karte und Pflege neu.
function reconnect(page: ReturnType<typeof renderPage>): void {
  page.setConnection('offline');
  page.setConnection('online');
}

describe('Speisekarte: Laden von Karte und Pflege-Lesung', () => {
  it('liest beim Öffnen Karte und Pflege je einmal, mit dem Fokus auf der Überschrift', async () => {
    const fake = fakeApi([{ status: 'ok', menu: menuNamed(NEW_NAME) }], [maintenanceWith(1)]);
    renderPage(fake);
    const heading = screen.getByRole('heading', { name: 'Speisekarte', level: 1 });
    expect(document.activeElement).toBe(heading);
    await screen.findByText(NEW_NAME);
    await screen.findByRole('button', { name: 'Ansehen (1)' });
    expect(fake.calls).toEqual({ menu: 1, maintenance: 1 });
    expect(document.activeElement).toBe(heading);
  });

  it('verwirft eine Karte, die nach einer neueren ankommt', async () => {
    const first = held<GetMenuResult>();
    const fake = fakeApi([first.promise, { status: 'ok', menu: menuNamed(NEW_NAME) }]);
    const page = renderPage(fake);
    reconnect(page);
    await screen.findByText(NEW_NAME);
    expect(fake.calls.menu).toBe(2);
    await act(async () => {
      first.release({ status: 'ok', menu: menuNamed(OLD_NAME) });
      await first.promise;
    });
    expect(screen.getByText(NEW_NAME)).toBeTruthy();
    expect(screen.queryByText(OLD_NAME)).toBeNull();
  });

  it('verwirft eine Pflege-Lesung, die nach einer neueren ankommt', async () => {
    const first = held<MaintenanceResult>();
    const fake = fakeApi(
      [{ status: 'ok', menu: menuNamed(NEW_NAME) }],
      [first.promise, maintenanceWith(2)],
    );
    const page = renderPage(fake);
    await screen.findByText(NEW_NAME);
    reconnect(page);
    await screen.findByRole('button', { name: 'Ansehen (2)' });
    expect(fake.calls.maintenance).toBe(2);
    await act(async () => {
      first.release(maintenanceWith(1));
      await first.promise;
    });
    expect(screen.getByRole('button', { name: 'Ansehen (2)' })).toBeTruthy();
  });

  it('lässt die Karte stehen, wenn ein späteres Laden scheitert', async () => {
    const fake = fakeApi([{ status: 'ok', menu: menuNamed(NEW_NAME) }, { status: 'error' }]);
    const page = renderPage(fake);
    await screen.findByText(NEW_NAME);
    reconnect(page);
    await waitFor(() => expect(fake.calls.menu).toBe(2));
    await waitFor(() => expect(fake.calls.maintenance).toBe(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByText(NEW_NAME)).toBeTruthy();
    expect(screen.queryByText('Die Karte lädt gerade nicht.')).toBeNull();
  });

  it('lässt das Abgenommene stehen, wenn eine spätere Pflege-Lesung scheitert', async () => {
    const fake = fakeApi(
      [{ status: 'ok', menu: menuNamed(NEW_NAME) }],
      [maintenanceWith(1), { status: 'failed' }],
    );
    const page = renderPage(fake);
    await screen.findByRole('button', { name: 'Ansehen (1)' });
    reconnect(page);
    await waitFor(() => expect(fake.calls.maintenance).toBe(2));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByRole('button', { name: 'Ansehen (1)' })).toBeTruthy();
    expect(
      screen.queryByText(
        'Die Liste lädt gerade nicht. Sie kommt mit dem nächsten Laden der Karte.',
      ),
    ).toBeNull();
  });

  it('zeigt, dass das Abgenommene nicht lädt, wenn die erste Pflege-Lesung scheitert', async () => {
    const fake = fakeApi([{ status: 'ok', menu: menuNamed(NEW_NAME) }], [{ status: 'failed' }]);
    renderPage(fake);
    expect(
      await screen.findByText(
        'Die Liste lädt gerade nicht. Sie kommt mit dem nächsten Laden der Karte.',
      ),
    ).toBeTruthy();
    expect(screen.getByText(NEW_NAME)).toBeTruthy();
  });

  it('übergibt eine abgelaufene Sitzung aus der Pflege-Lesung an die Anmeldung', async () => {
    const fake = fakeApi(
      [{ status: 'ok', menu: menuNamed(NEW_NAME) }],
      [{ status: 'session_expired' }],
    );
    const page = renderPage(fake);
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalledTimes(1));
    expect(screen.getByText(NEW_NAME)).toBeTruthy();
  });

  it('zeigt nach einer abgelaufenen Sitzung beim Laden keinen Ladefehler, sondern weiter „Einen Moment…“', async () => {
    const fake = fakeApi([{ status: 'session_expired' }]);
    const page = renderPage(fake);
    await waitFor(() => expect(page.onSessionExpired).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(fake.calls.maintenance).toBe(1));
    expect(screen.getByText('Einen Moment…')).toBeTruthy();
    expect(screen.queryByText('Die Karte lädt gerade nicht.')).toBeNull();
  });

  it('liest mit „Erneut versuchen“ Karte und Pflege neu und zeigt danach die Karte', async () => {
    const fake = fakeApi([{ status: 'error' }, { status: 'ok', menu: menuNamed(NEW_NAME) }]);
    renderPage(fake);
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    await screen.findByText(NEW_NAME);
    expect(fake.calls).toEqual({ menu: 2, maintenance: 2 });
  });
});
