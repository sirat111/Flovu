import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { OrderingMenuSchema, type OrderType, type SessionInfo } from '@fluvo/schemas';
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

// Testhilfe: die Hülle mit eigenem Entwurfsspeicher, wie ihn in der App die App hält.
function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

// Seite „Neue Bestellung“ in der angemeldeten Hülle (ADR 0034: kein Router). Die Kopfknöpfe Lieferung,
// Abholung und Mitnehmen öffnen sie unter `/neu` ohne Neuladen, mit der gewählten Bestellart; die
// Adresse trägt weder Bestellart noch Entwurf. Nach dem Wechsel steht der Fokus auf der Hauptüberschrift
// „Neue Bestellung“; der Titel des Tabs nennt die Seite; die Zurück-Taste führt zur Übersicht. Auf der
// Seite lädt die Hülle die Listen der Übersicht nicht. Direkt geöffnet ist Lieferung vorgewählt. Ist
// schon ein Entwurf offen, wechselt ein Kopfknopf nur dessen Bestellart — es geht nichts verloren, ein
// zweiter Entwurf entsteht nicht. Erfundene Testdaten.

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000001',
      name: 'Pizza',
      items: [
        {
          id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000023',
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: '0b8b0b8b-0b8b-4b8b-8b8b-000000002302', name: 'groß', price_cents: 1150 },
          ],
          options: [],
        },
      ],
    },
  ],
  incomplete: [],
});

function makeApis(): {
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  readonly newOrderApi: NewOrderApi;
  readonly listCalls: () => number;
  readonly menuCalls: () => number;
} {
  let listCount = 0;
  let menuCount = 0;
  const ordersApi: OrdersApi = {
    async listOrders(view): Promise<ListOrdersResult> {
      listCount += 1;
      return view === 'open'
        ? { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } }
        : { status: 'ok', view, list: { orders: [], incomplete: [], truncated: false } };
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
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
      menuCount += 1;
      return { status: 'ok', menu: MENU };
    },
    async previewOrder() {
      // Nie beantwortet: dieser Test prüft die Hülle, nicht die Vorschau.
      return new Promise(() => undefined);
    },
    // Diese Tests legen nichts an.
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return {
    ordersApi,
    dayOrdersApi,
    newOrderApi,
    listCalls: () => listCount,
    menuCalls: () => menuCount,
  };
}

function renderShell() {
  const apis = makeApis();
  render(
    <ShellWithDrafts
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      newOrderApi={apis.newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
    />,
  );
  return apis;
}

const TYPE_LABEL: Readonly<Record<OrderType, string>> = {
  delivery: 'Lieferung',
  pickup: 'Abholung',
  takeaway: 'Mitnehmen',
};

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

async function overviewReady(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Lieferungen/ });
}

async function newOrderReady(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { level: 1, name: 'Neue Bestellung' });
  await screen.findByRole('group', { name: 'Kategorie' });
  return heading;
}

function pressedType(): string | undefined {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  return within(group)
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

// Texte der Positionen auf dem Bestellzettel; ohne Position eine leere Liste.
function positionTexts(): string[] {
  const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });
  const list = within(ticket).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('Shell: Kopfknöpfe öffnen „Neue Bestellung“', () => {
  for (const type of ['delivery', 'pickup', 'takeaway'] as const) {
    it(`öffnet über „${TYPE_LABEL[type]}“ die Seite unter /neu mit dieser Bestellart, ohne Neuladen`, async () => {
      renderShell();
      await overviewReady();

      fireEvent.click(headButton(TYPE_LABEL[type]));
      await newOrderReady();

      expect(window.location.pathname).toBe('/neu');
      expect(window.location.search).toBe('');
      expect(window.location.hash).toBe('');
      expect(pressedType()).toBe(TYPE_LABEL[type]);
    });
  }

  it('setzt nach dem Wechsel den Fokus auf die Hauptüberschrift „Neue Bestellung“', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    const heading = await newOrderReady();

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('zeigt auf der Seite genau eine Hauptüberschrift und nicht die Spalten der Übersicht', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    await newOrderReady();

    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual([
      'Neue Bestellung',
    ]);
    expect(screen.queryByRole('heading', { level: 2, name: /^Lieferungen/ })).toBeNull();
    expect(screen.getAllByRole('main')).toHaveLength(1);
  });

  it('lädt die Karte für die Seite und auf der Seite keine Listen der Übersicht', async () => {
    const apis = renderShell();
    await overviewReady();
    await act(async () => {
      await Promise.resolve();
    });
    const listsBefore = apis.listCalls();

    fireEvent.click(headButton('Mitnehmen'));
    await newOrderReady();

    expect(apis.menuCalls()).toBe(1);
    expect(apis.listCalls()).toBe(listsBefore);
  });

  it('nennt die Seite im Titel des Tabs', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    await newOrderReady();

    expect(document.title).toBe('Neue Bestellung · fluvo');
  });

  it('folgt der Zurück-Taste (popstate) von /neu zur Übersicht', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await newOrderReady();

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });

    await overviewReady();
    expect(screen.queryByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeNull();
  });

  it('zeigt beim Öffnen von /neu direkt die Seite „Neue Bestellung“ mit Lieferung vorgewählt', async () => {
    window.history.replaceState(null, '', '/neu');
    renderShell();

    await newOrderReady();
    expect(window.location.pathname).toBe('/neu');
    expect(pressedType()).toBe('Lieferung');
  });

  it('wechselt über einen Kopfknopf bei offenem Entwurf nur dessen Bestellart; die Zeilen bleiben', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await newOrderReady();
    fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }));
    expect(positionTexts()).toHaveLength(1);

    fireEvent.click(headButton('Mitnehmen'));

    expect(pressedType()).toBe('Mitnehmen');
    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toMatch(/Pizza Funghi \(erfunden\), groß/);
  });

  it('kehrt über einen Kopfknopf aus der Übersicht zum offenen Entwurf zurück, ohne Zeilen zu verlieren', async () => {
    renderShell();
    await overviewReady();
    fireEvent.click(headButton('Abholung'));
    await newOrderReady();
    fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }));

    act(() => {
      window.history.replaceState(null, '', '/');
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    await overviewReady();
    fireEvent.click(headButton('Mitnehmen'));
    await newOrderReady();

    expect(window.location.pathname).toBe('/neu');
    expect(pressedType()).toBe('Mitnehmen');
    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toMatch(/Pizza Funghi \(erfunden\), groß/);
  });

  it('behält Kopf und Navigationsleiste auf der Seite', async () => {
    renderShell();
    await overviewReady();

    fireEvent.click(headButton('Abholung'));
    await newOrderReady();

    expect(screen.getByRole('banner').textContent ?? '').toContain(
      'Pizzeria Vorführung (erfunden)',
    );
    expect(screen.getByRole('navigation', { name: 'Ansichten' })).toBeDefined();
  });
});

describe('Shell: Entwurf ohne sicheren Kontext', () => {
  it('öffnet die Seite auch, wenn crypto.randomUUID fehlt (Tablet über einfaches HTTP)', async () => {
    Object.defineProperty(globalThis.crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
    });
    try {
      renderShell();
      await overviewReady();

      fireEvent.click(headButton('Abholung'));

      await newOrderReady();
      expect(pressedType()).toBe('Abholung');
    } finally {
      Reflect.deleteProperty(globalThis.crypto, 'randomUUID');
    }
  });
});
