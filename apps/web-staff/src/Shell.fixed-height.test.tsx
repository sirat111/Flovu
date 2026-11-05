import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderingMenuSchema, type SessionInfo } from '@fluvo/schemas';
import type { NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore } from './new-order/use-drafts-store';

// Feste Tablet-Höhe: Nur die Seite „Neue Bestellung“ füllt im Querformat genau die sichtbare Höhe
// (Kopf, Suchfeld, Kategorien und Leiste stehen, Treffer und Zettel scrollen in sich). Die Hülle trägt
// dafür die Klasse `app-shell--fixed-height` — auf `/neu`, nicht auf der Übersicht und nicht auf
// „Heute“, und sie fällt weg, sobald die Seite verlassen wird. Wie das Layout damit aussieht, prüft
// e2e/hoehe-tablet.spec.ts im echten Browser. Erfundene Testdaten.

const FIXED_HEIGHT = 'app-shell--fixed-height';

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Höhe (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0d1d0d1d-0d1d-4d1d-8d1d-000000002302', name: 'groß', price_cents: 1150 },
          ],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const ordersApi: OrdersApi = {
  async listOrders(view): Promise<ListOrdersResult> {
    return view === 'open'
      ? {
          status: 'ok',
          view,
          list: {
            orders: [],
            incomplete: [],
            server_time: '2026-10-06T10:05:00.000Z',
            preorder_highlight_minutes: 30,
            truncated: false,
          },
        }
      : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
  },
  async advanceOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async cancelOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
  async acknowledgeOrder(): Promise<OrderCommandResult> {
    return { status: 'error' };
  },
  async getOrderDetail(): Promise<GetOrderDetailResult> {
    return { status: 'not_found' };
  },
};

const dayOrdersApi: DayOrdersApi = {
  async listDayOrders() {
    return { status: 'error' };
  },
};

const newOrderApi: NewOrderApi = {
  async getMenu() {
    return { status: 'ok', menu: MENU };
  },
  async getDeliveryPlaces() {
    return { status: 'ok', places: [], incompleteCount: 0 };
  },
  async searchMenu() {
    return { status: 'ok', suggestions: [] };
  },
  async searchStreets() {
    return { status: 'ok', suggestions: [] };
  },
  async previewOrder() {
    // Nie beantwortet: hier zählt nur die Hülle.
    return new Promise(() => undefined);
  },
  async createOrder() {
    return { status: 'unclear' };
  },
  async getOrderDetail() {
    return { status: 'not_found' };
  },
};

// Gibt das äußerste Element der Hülle zurück (`.app-shell`).
function renderShell(): HTMLElement {
  const { container } = render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={ordersApi}
      dayOrdersApi={dayOrdersApi}
      newOrderApi={newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  const shell = container.firstElementChild;
  if (!(shell instanceof HTMLElement)) throw new Error('Hülle nicht gerendert');
  return shell;
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

async function newOrderReady(): Promise<void> {
  await screen.findByRole('heading', { level: 1, name: 'Neue Bestellung' });
  await screen.findByRole('group', { name: 'Kategorie' });
}

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Shell: feste Höhe nur auf „Neue Bestellung“', () => {
  it('trägt die Klasse beim direkten Öffnen von /neu', async () => {
    window.history.replaceState(null, '', '/neu');
    const shell = renderShell();
    await newOrderReady();

    expect(shell.classList.contains('app-shell')).toBe(true);
    expect(shell.classList.contains(FIXED_HEIGHT)).toBe(true);
  });

  it('trägt die Klasse nicht auf der Übersicht', async () => {
    const shell = renderShell();
    await overviewReady();

    expect(shell.classList.contains('app-shell')).toBe(true);
    expect(shell.classList.contains(FIXED_HEIGHT)).toBe(false);
  });

  it('trägt die Klasse nicht auf „Heute“', async () => {
    window.history.replaceState(null, '', '/heute');
    const shell = renderShell();
    await screen.findByRole('heading', { level: 1, name: 'Bestellungen heute' });

    expect(shell.classList.contains(FIXED_HEIGHT)).toBe(false);
  });

  it('setzt die Klasse beim Wechsel in die Seite und nimmt sie beim Verlassen wieder weg', async () => {
    const shell = renderShell();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    await newOrderReady();
    expect(shell.classList.contains(FIXED_HEIGHT)).toBe(true);

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await overviewReady();
    expect(shell.classList.contains(FIXED_HEIGHT)).toBe(false);
  });
});
