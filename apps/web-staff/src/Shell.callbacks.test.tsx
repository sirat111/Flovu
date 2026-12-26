import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  CallbackTicketList,
  OpenOrderListItem,
  OrderListView,
  OrderingMenu,
  SessionInfo,
} from '@fluvo/schemas';
import type { GetDeliveryPlacesResult, NewOrderApi } from './api/new-order';
import type { DayOrdersApi, OrdersApi } from './api/orders';
import type { ConnectionStatus } from './connectivity/connectivity';
import {
  CHECKED_AT,
  ITEM_ID,
  ORDER_ID,
  VARIANT_ID,
  fakeCallbacksApi,
  listOf,
  ticket,
  ticketId,
} from './callbacks/callback.test-support';
import { CALLBACK_UNDO_MS } from './callbacks/CallbackUndo';
import { CALLBACKS_POLL_MS } from './callbacks/use-callback-tickets';
import { OrderPagesContext, orderPages } from './late/use-order-pages';
import { newDraftId } from './new-order/order-draft';
import { TAP_CLICK_GRACE_MS } from './new-order/use-box-tap';
import { useDraftsStore } from './new-order/use-drafts-store';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { Shell, type ShellProps } from './Shell';
import { heldOrderPages } from '../test/late-pages-double';
import { fingerTap } from '../test/finger-tap';
import { recordLiveTexts } from '../test/live-regions';

// Rückruf-Zettel in der Übersicht (ADR 0074, Prototyp annahme-uebersicht `?state=rueckruf`): Abschnitt „Zurückrufen“
// mit den offenen Zetteln, Einzelheiten im Seitenblatt, „Erledigt“ mit Frist zum Zurücknehmen und die Übernahme in eine
// neue Eingabe. Angesagt wird nie Nummer, Name oder Adresse. Die Uhr ist gefälscht. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';

const SESSION: SessionInfo = {
  user: {
    user_id: '11111111-1111-4111-8111-111111111111',
    display_name: 'Aushilfe Alex (erfunden)',
    role: 'annahme',
  },
  signed_in_at: '2026-10-06T10:00:00.000Z',
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a092',
  restaurant: { name: 'Pizzeria Vorführung (erfunden)' },
  timezone: 'Europe/Berlin',
  business_day: BUSINESS_DAY,
  server_time: CHECKED_AT,
};

const ORDER: OpenOrderListItem = {
  id: '0f0f0f0f-0f0f-4f0f-8f0f-000000000884',
  order_number: '0884',
  order_type: 'pickup',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  business_date: BUSINESS_DAY,
  received_at: '2026-10-06T16:30:00.000Z',
  due_at: null,
  contact_name: 'Max Muster (erfunden)',
  total_cents: 1250,
  manual_total: false,
  delivery_address_pending: false,
  delivery_address: null,
};

function ordersApiWith(orders: readonly OpenOrderListItem[]) {
  const details: string[] = [];
  const api: OrdersApi = {
    listOrders: (view: OrderListView) =>
      Promise.resolve(
        view === 'open'
          ? {
              status: 'ok',
              view,
              list: {
                orders: [...orders],
                incomplete: [],
                server_time: CHECKED_AT,
                preorder_highlight_minutes: 30,
                truncated: false,
              },
            }
          : { status: 'ok', view: 'done', list: { orders: [], incomplete: [], truncated: false } },
      ),
    advanceOrder: () => Promise.resolve({ status: 'error' }),
    cancelOrder: () => Promise.resolve({ status: 'error' }),
    acknowledgeOrder: () => Promise.resolve({ status: 'error' }),
    completeDeliveryAddress: () => Promise.resolve({ status: 'error' }),
    getOrderDetail(id) {
      details.push(id);
      return Promise.resolve({ status: 'not_found' });
    },
  };
  return { api, details };
}

const dayOrdersApi: DayOrdersApi = {
  listDayOrders: () =>
    Promise.resolve({
      status: 'ok',
      list: { orders: [], incomplete: [], truncated: false, business_date: BUSINESS_DAY },
    }),
};

const MENU: OrderingMenu = {
  incomplete: [],
  categories: [
    {
      id: '0a0a0a0a-0a0a-4a0a-8a0a-0000000000c1',
      name: 'Pizza',
      items: [
        {
          id: ITEM_ID,
          item_number: '23',
          name: 'Pizza Margherita',
          available: true,
          variants: [{ id: VARIANT_ID, name: 'groß', price_cents: 1250 }],
          options: [],
          choice_groups: [],
          ingredients: [],
        },
      ],
    },
  ],
};

const newOrderApi: NewOrderApi = {
  getMenu: () => Promise.resolve({ status: 'ok', menu: MENU }),
  getDeliveryPlaces: () =>
    Promise.resolve({
      status: 'ok',
      places: [
        {
          zone_id: '0d0d0d0d-0d0d-4d0d-8d0d-000000000001',
          name: 'Teststadt',
          postal_code: '99902',
        },
      ],
      incompleteCount: 0,
    }),
  searchMenu: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  searchStreets: () => Promise.resolve({ status: 'ok', suggestions: [] }),
  previewOrder: () => Promise.resolve({ status: 'network' }),
  createOrder: () => Promise.resolve({ status: 'unclear' }),
  getOrderDetail: () => Promise.resolve({ status: 'not_found' }),
};

const DRAFT = {
  order_type: 'delivery' as const,
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2 }],
  contact_name: 'Testkundin Beispiel',
  delivery_address: {
    street: 'Probeweg',
    house_number: '12',
    postal_code: '99902',
    city_district: 'Teststadt',
  },
};
const DRAFT_TICKET = ticket(1, { reason: 'area_exception', draft: DRAFT });
const ORDER_TICKET = ticket(2, {
  reason: 'complaint',
  created_at: '2026-10-06T17:31:00.000Z',
  order: { order_id: ORDER_ID, order_number: '0415' },
});
const BARE_TICKET = ticket(4, { callback_phone: null, created_at: '2026-10-06T17:40:00.000Z' });
const NEW_TICKET = ticket(3, { reason: 'complaint', created_at: '2026-10-06T17:42:00.000Z' });

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

async function settle(ms = 20): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderShell(
  fake: ReturnType<typeof fakeCallbacksApi>,
  orders: readonly OpenOrderListItem[] = [ORDER],
  pages = orderPages,
) {
  const overview = ordersApiWith(orders);
  const props = {
    session: SESSION,
    ordersApi: overview.api,
    dayOrdersApi,
    newOrderApi,
    callbackTicketsApi: fake.api,
    onSwitchPerson: () => undefined,
    onSessionExpired: () => undefined,
  };
  const view = render(<ShellWithDrafts {...props} />, {
    wrapper: ({ children }) => <OrderPagesContext value={pages}>{children}</OrderPagesContext>,
  });
  await settle();
  return {
    details: overview.details,
    async setConnection(connection: ConnectionStatus) {
      view.rerender(<ShellWithDrafts {...props} connection={connection} />);
      await settle();
    },
  };
}

const start = (...lists: CallbackTicketList[]) => fakeCallbacksApi(lists);

const section = () => screen.getByRole('region', { name: 'Zurückrufen' });
const rowButtons = () =>
  within(section()).getAllByRole('button', { name: /^Ansehen: Rückruf von/ });
const sheet = () => screen.getByRole('dialog', { name: /^Rückruf von/ });
const inSheet = (name: string) => within(sheet()).getByRole('button', { name });
const undoButton = () => screen.getByRole('button', { name: /^Rückgängig/ });

async function click(element: HTMLElement): Promise<void> {
  fireEvent.click(element);
  await settle();
}

// Ein Tipp mit dem Finger, immer an derselben Stelle, wenn nichts anderes dasteht; seine Zeit ist die gefälschte Uhr.
const HERE = { x: 700, y: 700 };
async function tap(element: Element | null | undefined, detail: number, at = HERE): Promise<void> {
  if (element === null || element === undefined) throw new Error('nichts zum Antippen');
  fingerTap(element, { detail, ...at, atMs: Date.now() });
  await settle();
}

async function openRow(index: number): Promise<HTMLElement> {
  const button = rowButtons()[index];
  if (button === undefined) throw new Error(`keine Zeile ${index}`);
  button.focus();
  await click(button);
  return button;
}

async function goBack(): Promise<void> {
  act(() => window.history.back());
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

describe('Abschnitt „Zurückrufen“', () => {
  it('zeigt je Zettel Nummer, Name, Grund, Wartezeit und einen Knopf', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, ORDER_TICKET, BARE_TICKET])));

    expect(within(section()).getByText('3 offene Rückrufe')).toBeDefined();
    const rows = within(section()).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.textContent).toContain('030 23125 001');
    expect(rows[0]?.textContent).toContain('Testkundin Beispiel');
    expect(rows[0]?.textContent).toContain('Adresse außerhalb des Liefergebiets · seit 18 Min');
    expect(rows[1]?.textContent).toContain('Beschwerde · seit 11 Min · Bestellung 0415');
    expect(rows[2]?.textContent).toContain('Keine Nummer');
    expect(rowButtons()[0]?.textContent).toBe(
      'Ansehen: Rückruf von 19:24, 030 23125 001, Adresse außerhalb des Liefergebiets',
    );
  });

  it('steht nur da, wenn ein Rückruf offen ist, und nennt die erledigten am Fuß', async () => {
    const resolved = ticket(8, { reason: 'allergy', resolved_at: '2026-10-06T16:52:00.000Z' });
    await renderShell(start(listOf([], { resolved: [resolved] })));
    expect(screen.queryByRole('region', { name: 'Zurückrufen' })).toBeNull();
    expect(screen.getByText('Erledigte Rückrufe der letzten 7 Tage: 1')).toBeDefined();
    expect(
      screen.getByText('030 23125 008 · Frage zu Allergenen · erledigt heute 18:52'),
    ).toBeDefined();
  });

  it('nennt ältere, die nicht in der Liste stehen', async () => {
    await renderShell(start(listOf([BARE_TICKET], { open_more: 12 })));
    expect(
      within(section()).getByText('Dazu 12 ältere offene Rückrufe, hier nicht gezeigt.'),
    ).toBeDefined();
    expect(within(section()).getByText('13 offene Rückrufe')).toBeDefined();
  });

  it('behauptet ohne Bestellungen nicht „Alles im Fluss“, solange jemand wartet', async () => {
    await renderShell(start(listOf([BARE_TICKET])), []);
    expect(section()).toBeDefined();
    expect(screen.getByRole('heading', { name: 'Noch keine Bestellung heute.' })).toBeDefined();
    expect(screen.queryByText(/Alles im Fluss/)).toBeNull();
  });

  it('sagt einen neuen Zettel an und lässt den Fokus, wo er ist', async () => {
    await renderShell(start(listOf([DRAFT_TICKET]), listOf([DRAFT_TICKET, NEW_TICKET])));
    const first = rowButtons()[0];
    first?.focus();
    const said = recordLiveTexts();
    await settle(CALLBACKS_POLL_MS);
    expect(said()).toContain('Neuer Rückruf: Beschwerde. 2 offene Rückrufe.');
    expect(said().join(' ')).not.toMatch(/23125|Testkundin|Probeweg/);
    expect(document.activeElement).toBe(first);
    const second = within(section()).getAllByRole('listitem')[1];
    expect(second?.textContent).toContain('neu · Beschwerde · seit eben');
  });

  it('gibt den Fokus weiter, wenn die Zeile verschwindet, weil jemand anders schneller war', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET]), listOf([BARE_TICKET])));
    rowButtons()[0]?.focus();
    await settle(CALLBACKS_POLL_MS);
    expect(rowButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(rowButtons()[0]);
  });

  // Mit der Tastatur muss der neue Platz ins Bild rollen; wer tippt, dem springt die Seite nicht weg.
  it.each([
    { by: 'mit der Tastatur', visible: true, options: { preventScroll: false } },
    { by: 'mit dem Finger', visible: false, options: { preventScroll: true } },
  ])('rollt dabei nur mit, wenn der Fokus $by dort stand', async ({ visible, options }) => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET]), listOf([BARE_TICKET])));
    const gone = rowButtons()[0];
    if (gone === undefined) throw new Error('keine Zeile');
    gone.focus();
    vi.spyOn(gone, 'matches').mockImplementation(
      (selector) => selector === ':focus-visible' && visible,
    );
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await settle(CALLBACKS_POLL_MS);
    expect(document.activeElement).toBe(rowButtons()[0]);
    expect(focus).toHaveBeenLastCalledWith(options);
  });

  it('sagt einen neuen Zettel erst an, wenn das offene Blatt zu ist, und dann einmal', async () => {
    await renderShell(start(listOf([DRAFT_TICKET]), listOf([DRAFT_TICKET, NEW_TICKET])));
    await openRow(0);
    const said = recordLiveTexts();
    await settle(CALLBACKS_POLL_MS);
    expect(said().join(' ')).not.toContain('Neuer Rückruf');
    await click(inSheet('Schließen'));
    await openRow(0);
    await click(inSheet('Schließen'));
    expect(said().filter((text) => text.startsWith('Neuer Rückruf'))).toHaveLength(1);
  });

  it('sagt, wenn die Rückrufe nicht mehr abrufbar sind, auch ohne offenen Zettel', async () => {
    const { setConnection } = await renderShell(
      fakeCallbacksApi([listOf([]), { status: 'error' }]),
    );
    expect(screen.queryByText('Rückrufe nicht aktuell.')).toBeNull();
    await settle(2 * CALLBACKS_POLL_MS + 1000);
    expect(screen.getByText('Rückrufe nicht aktuell.')).toBeDefined();
    // Ohne Verbindung steht oben schon die Papier-Meldung; ein zweiter Kasten sagte dasselbe.
    await setConnection('offline');
    expect(screen.queryByText('Rückrufe nicht aktuell.')).toBeNull();
  });
});

describe('Blatt eines Zettels', () => {
  it('zeigt mit Entwurf die Nummer zum Wählen, Gerichte mit Namen, Name und Adresse', async () => {
    await renderShell(start(listOf([DRAFT_TICKET])));
    await openRow(0);

    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { level: 2 }));
    const dial = within(sheet()).getByRole('link', { name: 'Anrufen: 030 23125 001' });
    expect(dial.getAttribute('href')).toBe('tel:+493023125001');
    const text = sheet().textContent;
    expect(text).toContain('Bisher aufgenommen · Lieferung');
    expect(text).toMatch(/2×.*Pizza Margherita, groß/);
    expect(text).toContain('Testkundin Beispiel');
    expect(text).toContain('Probeweg 12, 99902 Teststadt');
    expect(text).toContain('Sonderwünsche sind nicht übernommen – bitte nachfragen.');
    expect(text).not.toContain('Gemerkte Adresse');
    expect(inSheet('In Annahme übernehmen')).toBeDefined();
    expect(inSheet('Erledigt')).toBeDefined();
  });

  it('sagt bei einer gemerkten Adresse, dass der Anrufer sie nicht genannt hat', async () => {
    const draft = { ...DRAFT, delivery_address_remembered: true as const };
    await renderShell(start(listOf([{ ...DRAFT_TICKET, draft }])));
    await openRow(0);
    expect(sheet().textContent).toContain(
      'Gemerkte Adresse, vom Anrufer nicht genannt: abfragen, nicht vorlesen.',
    );
  });

  it('sagt ohne Nummer, dass ein Rückruf nicht geht, mit „Erledigt“ als Haupthandlung', async () => {
    await renderShell(start(listOf([{ ...BARE_TICKET, incomplete: true }])));
    await openRow(0);
    expect(within(sheet()).queryByRole('link')).toBeNull();
    expect(sheet().textContent).toContain('Ein Rückruf ist nicht möglich.');
    expect(sheet().textContent).toContain('Angaben unvollständig');
    expect(sheet().textContent).toContain('Das Gespräch endete, bevor etwas aufgenommen war.');
    expect(inSheet('Erledigt').className).toContain('btn--primary');
  });

  it('führt mit Bestellung in deren Blatt und danach zurück in die Übersicht', async () => {
    const { details } = await renderShell(start(listOf([ORDER_TICKET])));
    const row = await openRow(0);
    await click(inSheet('Bestellung 0415 ansehen'));
    expect(details).toEqual([ORDER_ID]);
    expect(window.location.search).toBe(`?order=${ORDER_ID}`);
    const detail = screen.getByRole('dialog', { name: 'Bestellung 0415' });
    await click(within(detail).getByRole('button', { name: 'Schließen' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it('schließt mit Escape und mit der Zurück-Taste und gibt den Fokus an die Zeile zurück', async () => {
    await renderShell(start(listOf([DRAFT_TICKET])));
    const row = await openRow(0);
    fireEvent.keyDown(document, { key: 'Escape' });
    await settle();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row);

    await openRow(0);
    await goBack();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(row);
    expect(window.location.pathname).toBe('/');
  });

  it('bleibt offen und sagt es, wenn ihn jemand anders erledigt', async () => {
    await renderShell(
      start(
        listOf([DRAFT_TICKET]),
        listOf([], { resolved: [{ ...DRAFT_TICKET, resolved_at: CHECKED_AT }] }),
      ),
    );
    await openRow(0);
    const said = recordLiveTexts();
    await settle(CALLBACKS_POLL_MS);
    const gone = 'Inzwischen an anderer Stelle erledigt oder gelöscht.';
    expect(sheet().textContent).toContain(gone);
    expect(said()).toContain(gone);
    expect(within(sheet()).queryByRole('button', { name: 'Erledigt' })).toBeNull();
    expect(within(sheet()).queryByRole('button', { name: 'In Annahme übernehmen' })).toBeNull();
    await click(inSheet('Schließen'));
    expect(document.activeElement).not.toBe(document.body);
  });

  it('sperrt ohne Verbindung Übernehmen und Erledigen mit Grund, die Nummer bleibt', async () => {
    const fake = start(listOf([DRAFT_TICKET]));
    const { setConnection } = await renderShell(fake);
    await openRow(0);
    const why =
      'Keine Verbindung: Übernehmen und Erledigen gehen erst wieder mit Internet. Zurückrufen geht.';
    const saidAtOnce = recordLiveTexts();
    await setConnection('offline');
    expect(saidAtOnce()).toContain(why);
    expect(within(sheet()).getAllByText(why).length).toBeGreaterThan(0);
    const said = recordLiveTexts();
    for (const name of ['Erledigt', 'In Annahme übernehmen']) {
      expect(inSheet(name).getAttribute('aria-disabled')).toBe('true');
      await click(inSheet(name));
    }
    expect(said().filter((text) => text === why)).toHaveLength(2);
    expect(within(sheet()).getByRole('link', { name: /^Anrufen/ })).toBeDefined();
    await settle(CALLBACK_UNDO_MS + 100);
    expect(fake.resolved).toEqual([]);
  });
});

describe('„Erledigt“', () => {
  it('nimmt den Zettel weg, bietet „Rückgängig“ an und schickt es erst nach der Frist', async () => {
    const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]), listOf([BARE_TICKET]));
    await renderShell(fake);
    await openRow(0);
    const said = recordLiveTexts();
    await click(inSheet('Erledigt'));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(rowButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(undoButton());
    expect(said()).toContain('Rückruf erledigt. Rückgängig möglich.');
    expect(fake.resolved).toEqual([]);

    undoButton().blur();
    await settle(CALLBACK_UNDO_MS);
    expect(fake.resolved).toEqual([ticketId(1)]);
    expect(screen.queryByRole('button', { name: /^Rückgängig/ })).toBeNull();
  });

  it('holt ihn mit „Rückgängig“ zurück, mit dem Fokus auf seiner Zeile', async () => {
    const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]));
    await renderShell(fake);
    await openRow(0);
    await click(inSheet('Erledigt'));
    await click(undoButton());
    expect(rowButtons()).toHaveLength(2);
    expect(document.activeElement).toBe(rowButtons()[0]);
    await settle(2 * CALLBACK_UNDO_MS);
    expect(fake.resolved).toEqual([]);
  });

  it('gibt den Fokus nach der Frist an den nächsten Rückruf', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET]), listOf([BARE_TICKET])));
    await openRow(0);
    await click(inSheet('Erledigt'));
    // Nach einem Tipp mit dem Finger ist der Fokus nicht sichtbar und hält die Frist nicht an.
    vi.spyOn(undoButton(), 'matches').mockReturnValue(false);
    await settle(CALLBACK_UNDO_MS);
    expect(document.activeElement).toBe(rowButtons()[0]);
  });

  it('wartet mit der Frist, solange der Tastatur-Fokus auf „Rückgängig“ steht', async () => {
    const fake = start(listOf([DRAFT_TICKET]));
    await renderShell(fake);
    await openRow(0);
    await click(inSheet('Erledigt'));
    const button = undoButton();
    vi.spyOn(button, 'matches').mockReturnValue(true);
    await settle(3 * CALLBACK_UNDO_MS);
    expect(fake.resolved).toEqual([]);
    button.blur();
    await settle(1500);
    expect(fake.resolved).toEqual([ticketId(1)]);
  });

  it('zeigt ihn nach einem Fehler wieder und sagt, dass er nicht erledigt ist', async () => {
    await renderShell(fakeCallbacksApi([listOf([DRAFT_TICKET])], () => ({ status: 'rejected' })));
    await openRow(0);
    await click(inSheet('Erledigt'));
    undoButton().blur();
    const said = recordLiveTexts();
    await settle(CALLBACK_UNDO_MS + 20);
    expect(rowButtons()).toHaveLength(1);
    expect(within(section()).getByText('Rückruf nicht erledigt.')).toBeDefined();
    expect(within(section()).getAllByRole('listitem')[0]?.textContent).toContain(
      'nicht erledigt · Adresse außerhalb',
    );
    expect(rowButtons()[0]?.textContent).toContain('nicht erledigt');
    expect(said()).toContain('Der Rückruf ist nicht erledigt und steht wieder in der Liste.');
  });

  it('rollt die Seite nach der Frist nicht weg', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET]), listOf([BARE_TICKET])));
    await openRow(0);
    await click(inSheet('Erledigt'));
    vi.spyOn(undoButton(), 'matches').mockReturnValue(false);
    const focus = vi.spyOn(HTMLElement.prototype, 'focus');
    await settle(CALLBACK_UNDO_MS);
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
  });

  it('gilt, sobald das nächste Blatt aufgeht', async () => {
    const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]));
    await renderShell(fake);
    await openRow(0);
    await click(inSheet('Erledigt'));
    await openRow(0);
    expect(fake.resolved).toEqual([ticketId(1)]);
    expect(screen.queryByRole('button', { name: /^Rückgängig/ })).toBeNull();
    expect(sheet().contains(document.activeElement)).toBe(true);
  });

  it('geht beim Wechsel der Ansicht nicht verloren', async () => {
    const fake = start(listOf([DRAFT_TICKET]));
    await renderShell(fake);
    await openRow(0);
    await click(inSheet('Erledigt'));
    const nav = screen.getByRole('navigation', { name: 'Ansichten' });
    await click(within(nav).getByRole('link', { name: 'Heute' }));
    expect(fake.resolved).toEqual([ticketId(1)]);
  });

  it('löst mit gehaltener Enter-Taste nicht gleich „Rückgängig“ aus', async () => {
    await renderShell(start(listOf([DRAFT_TICKET])));
    await openRow(0);
    await click(inSheet('Erledigt'));
    expect(fireEvent.keyDown(undoButton(), { key: 'Enter', repeat: true })).toBe(false);
    expect(fireEvent.keyDown(undoButton(), { key: 'Enter' })).toBe(true);
  });

  // Der zweite Tipp eines Doppeltipps trifft, was unter dem Blatt lag: je nach Fenster und Rollstand die Zeile des
  // nächsten Rückrufs, eine Bestellung oder „Rückgängig“ selbst.
  describe('Doppeltipp', () => {
    it('öffnet mit dem zweiten Tipp nicht den nächsten Rückruf', async () => {
      const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]));
      await renderShell(fake);
      await openRow(0);
      await tap(inSheet('Erledigt'), 1);
      await tap(rowButtons()[0], 2);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(undoButton());
      expect(fake.resolved).toEqual([]);

      // Auch ein Tipp knapp daneben, den der Browser nicht als zweiten zählt …
      await tap(rowButtons()[0], 1, { x: 725, y: 725 });
      expect(screen.queryByRole('dialog')).toBeNull();
      // … und ein gezählter zweiter, der weiter weg landet.
      await tap(rowButtons()[0], 2, { x: 700, y: 770 });
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(undoButton());
      expect(fake.resolved).toEqual([]);
    });

    it('nimmt „Erledigt“ mit dem zweiten Tipp nicht gleich wieder zurück', async () => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await tap(inSheet('Erledigt'), 1);
      await tap(undoButton(), 2);
      expect(undoButton()).toBeDefined();
      expect(rowButtons()).toHaveLength(1);
    });

    it('öffnet mit dem zweiten Tipp auf „Rückgängig“ nicht, was unter der Meldung lag', async () => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await click(inSheet('Erledigt'));
      await tap(undoButton(), 1);
      await tap(rowButtons()[1], 2);
      expect(rowButtons()).toHaveLength(2);
      expect(screen.queryByRole('dialog')).toBeNull();
    });

    // Eine Menge wird schnell hochgetippt: Was von selbst verschwindet, darf davon keinen Tipp nehmen.
    it('hält nichts auf, wenn „Rückgängig“ von selbst verschwindet', async () => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await click(inSheet('Erledigt'));
      vi.spyOn(undoButton(), 'matches').mockReturnValue(false);
      await settle(CALLBACK_UNDO_MS - 100);
      await tap(document.body, 1);
      await settle(200);
      expect(screen.queryByRole('button', { name: /^Rückgängig/ })).toBeNull();
      await tap(rowButtons()[0], 2);
      expect(sheet()).toBeDefined();
    });

    it('nimmt kurz danach wieder jeden Tipp an', async () => {
      const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]));
      await renderShell(fake);
      await openRow(0);
      await tap(inSheet('Erledigt'), 1);
      await settle(TAP_CLICK_GRACE_MS);
      await tap(rowButtons()[0], 1);
      expect(sheet()).toBeDefined();
      expect(fake.resolved).toEqual([ticketId(1)]);
    });

    it('nimmt einen Tipp an anderer Stelle sofort an', async () => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await tap(inSheet('Erledigt'), 1);
      await tap(undoButton(), 1, { x: 700, y: 760 });
      expect(rowButtons()).toHaveLength(2);

      // Damit ist der Doppeltipp vorbei: Auch die alte Stelle zählt wieder.
      await tap(rowButtons()[0], 1);
      expect(sheet()).toBeDefined();
    });

    it('hält nichts auf, wenn „Erledigt“ über die Tastatur kam', async () => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await tap(inSheet('Erledigt'), 0);
      await tap(undoButton(), 1);
      expect(rowButtons()).toHaveLength(2);
    });

    // Tastatur: `detail` 0. Bedienhilfe ohne Antippen: `pointerId` −1.
    it.each([
      { by: 'die Tastatur', init: { detail: 0 } },
      { by: 'eine Bedienhilfe', init: { detail: 1, pointerId: -1 } },
    ])('lässt $by sofort weiterarbeiten', async ({ init }) => {
      await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
      await openRow(0);
      await tap(inSheet('Erledigt'), 1);
      fireEvent(
        undoButton(),
        new PointerEvent('click', { bubbles: true, cancelable: true, ...init }),
      );
      await settle();
      expect(rowButtons()).toHaveLength(2);
    });
  });
});

// Das Blatt geht unter dem Finger auf: Der zweite Tipp eines Doppeltipps träfe „Erledigt“, „Schließen“, die Nummer oder
// den Schleier, ohne dass jemand das Blatt gesehen hat.
describe('Doppeltipp auf „Ansehen“', () => {
  const scrim = () => document.querySelector('.scrim');
  const dial = () => sheet().querySelector('a.call__dial');

  it('löst mit dem zweiten Tipp im Blatt nichts aus', async () => {
    const fake = start(listOf([DRAFT_TICKET, BARE_TICKET]));
    await renderShell(fake);
    const targets = [
      () => inSheet('Erledigt'),
      () => inSheet('In Annahme übernehmen'),
      () => inSheet('Schließen'),
      scrim,
    ];
    for (const target of targets) {
      await tap(rowButtons()[0], 1);
      const heading = document.activeElement;
      expect(heading).toBe(within(sheet()).getByRole('heading', { level: 2 }));
      await tap(target(), 2);
      // Knapp daneben zählt der Browser nicht immer als zweiten Tipp.
      await tap(target(), 1, { x: 725, y: 725 });
      expect(document.activeElement).toBe(heading);
      expect(window.location.pathname).toBe('/');
      await click(inSheet('Schließen'));
      await settle(TAP_CLICK_GRACE_MS);
    }
    expect(rowButtons()).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /^Rückgängig/ })).toBeNull();
    expect(fake.resolved).toEqual([]);
  });

  it('wählt mit dem zweiten Tipp nicht die Nummer', async () => {
    await renderShell(start(listOf([DRAFT_TICKET])));
    await tap(rowButtons()[0], 1);
    const link = dial();
    if (link === null) throw new Error('keine Nummer');
    // Ob der Browser dem Link folgen würde; jsdom kann es nicht.
    const follows = (detail: number) => {
      let follow = false;
      const heard = (event: Event) => {
        follow = !event.defaultPrevented;
        event.preventDefault();
      };
      window.addEventListener('click', heard);
      fingerTap(link, { detail, ...HERE, atMs: Date.now() });
      window.removeEventListener('click', heard);
      return follow;
    };
    expect(follows(2)).toBe(false);
    await settle(TAP_CLICK_GRACE_MS);
    expect(follows(1)).toBe(true);
  });

  it('nimmt einen Tipp an anderer Stelle sofort und kurz danach jeden an', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
    await tap(rowButtons()[0], 1);
    await tap(inSheet('Schließen'), 1, { x: 1200, y: 40 });
    expect(screen.queryByRole('dialog')).toBeNull();

    await tap(rowButtons()[0], 1);
    await settle(TAP_CLICK_GRACE_MS);
    await tap(inSheet('Erledigt'), 1);
    expect(undoButton()).toBeDefined();
  });

  // Tastatur: `detail` 0. Bedienhilfe ohne Antippen: `pointerId` −1.
  it.each([
    { by: 'die Tastatur', init: { detail: 0 } },
    { by: 'eine Bedienhilfe', init: { detail: 1, pointerId: -1 } },
  ])('lässt $by im Blatt sofort weiterarbeiten', async ({ init }) => {
    await renderShell(start(listOf([DRAFT_TICKET, BARE_TICKET])));
    await tap(rowButtons()[0], 1);
    fireEvent(
      inSheet('Erledigt'),
      new PointerEvent('click', { bubbles: true, cancelable: true, ...init }),
    );
    await settle();
    expect(undoButton()).toBeDefined();
  });
});

describe('„In Annahme übernehmen“', () => {
  const phoneField = () => screen.getByLabelText<HTMLInputElement>(/Rufnummer/);

  it('übernimmt erst, wenn die Seite der Eingabe da ist, und sagt es im Blatt', async () => {
    const pages = heldOrderPages();
    await renderShell(start(listOf([DRAFT_TICKET])), [ORDER], pages.late);
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));

    expect(sheet().textContent).toContain(
      '„Neue Bestellung“ lädt noch. Bitte gleich noch einmal tippen.',
    );
    expect(window.location.pathname).toBe('/');
    expect(screen.queryByRole('button', { name: /offene Eingabe/i })).toBeNull();

    await pages.fail();
    await click(inSheet('In Annahme übernehmen'));
    expect(sheet().textContent).toContain('hat nicht geladen und wird neu geholt');
    // Der Ausweg steht dabei: Dort gibt es „Neu laden“ und den Weg auf Papier.
    expect(sheet().textContent).toContain('dieses Blatt schließen und „Neue Bestellung“ öffnen');

    await pages.arrive();
    await click(inSheet('In Annahme übernehmen'));
    expect(phoneField().value).toContain('30 23125 001');
  });

  it('öffnet eine neue Eingabe mit Nummer und Gerichten; der Zettel bleibt offen', async () => {
    const fake = start(listOf([DRAFT_TICKET]));
    await renderShell(fake);
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));

    expect(window.location.pathname).toBe('/neu');
    expect(phoneField().value).toBe('+49 30 23125 001');
    expect(screen.getAllByText(/Pizza Margherita/).length).toBeGreaterThan(0);
    expect(screen.getByText(/^Rückruf übernommen\. Sonderwünsche nachfragen\./)).toBeDefined();
    expect(fake.resolved).toEqual([]);
    // Weder Adresse noch Verlauf tragen etwas vom Zettel.
    expect(window.location.search).toBe('');
    expect(JSON.stringify(window.history.state)).not.toMatch(/23125|Testkundin/);
    expect(document.activeElement).not.toBe(document.body);
  });

  it('führt beim zweiten Mal zu derselben Eingabe statt zu einer doppelten', async () => {
    await renderShell(start(listOf([DRAFT_TICKET])));
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));
    fireEvent.change(phoneField(), { target: { value: '+49 30 23125 099' } });
    await settle();
    await goBack();
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));
    expect(window.location.pathname).toBe('/neu');
    expect(phoneField().value).toBe('+49 30 23125 099');
  });

  it('wartet auf die Orte; reißt die Verbindung dabei ab, wird nichts übernommen', async () => {
    let answer: (result: GetDeliveryPlacesResult) => void = () => undefined;
    const slow = new Promise<GetDeliveryPlacesResult>((resolve) => {
      answer = resolve;
    });
    vi.spyOn(newOrderApi, 'getDeliveryPlaces').mockReturnValue(slow);
    const { setConnection } = await renderShell(start(listOf([DRAFT_TICKET])));
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));
    expect(inSheet('Wird übernommen …')).toBeDefined();
    await setConnection('offline');
    answer({ status: 'network' });
    await settle();
    expect(window.location.pathname).toBe('/');
    expect(inSheet('In Annahme übernehmen')).toBeDefined();
  });

  it('übernimmt nicht mehr, wenn der Zettel inzwischen eine Bestellung hat', async () => {
    let answer: (result: GetDeliveryPlacesResult) => void = () => undefined;
    const slow = new Promise<GetDeliveryPlacesResult>((resolve) => {
      answer = resolve;
    });
    vi.spyOn(newOrderApi, 'getDeliveryPlaces').mockReturnValue(slow);
    const ordered = { ...DRAFT_TICKET, draft: null, order: ORDER_TICKET.order };
    await renderShell(start(listOf([DRAFT_TICKET]), listOf([ordered])));
    await openRow(0);
    await click(inSheet('In Annahme übernehmen'));
    await settle(CALLBACKS_POLL_MS);
    expect(inSheet('Bestellung 0415 ansehen').getAttribute('aria-busy')).toBeNull();
    answer({ status: 'network' });
    await settle();
    expect(window.location.pathname).toBe('/');
  });

  it('wartet nach einem Ausfall auf die nachgeladenen Orte', async () => {
    let fail: (result: GetDeliveryPlacesResult) => void = () => undefined;
    const first = new Promise<GetDeliveryPlacesResult>((resolve) => {
      fail = resolve;
    });
    vi.spyOn(newOrderApi, 'getDeliveryPlaces').mockReturnValueOnce(first);
    const { setConnection } = await renderShell(start(listOf([DRAFT_TICKET])));
    await openRow(0);
    await setConnection('offline');
    await setConnection('online');
    await click(inSheet('In Annahme übernehmen'));
    fail({ status: 'network' });
    await settle();
    expect(window.location.pathname).toBe('/neu');
    expect(screen.getByText(/^Rückruf übernommen/).textContent).not.toContain('Orte');
  });

  it('nimmt die Meldung weg, sobald eine andere Eingabe zu sehen ist', async () => {
    await renderShell(start(listOf([DRAFT_TICKET, ticket(5, { draft: DRAFT })])));
    for (const index of [0, 1]) {
      await openRow(index);
      await click(inSheet('In Annahme übernehmen'));
      expect(screen.getByText(/^Rückruf übernommen/)).toBeDefined();
      if (index === 0) await goBack();
    }
    const drafts = within(screen.getByRole('group', { name: 'Offene Eingaben' }));
    const [first] = drafts.getAllByRole('button');
    if (first === undefined) throw new Error('keine offene Eingabe');
    await click(first);
    expect(phoneField().value).toBe('+49 30 23125 001');
    expect(screen.queryByText(/^Rückruf übernommen/)).toBeNull();
  });

  it('sagt bei vollem Tablet, warum es nicht geht, und bleibt in der Übersicht', async () => {
    const tickets = [1, 2, 3, 5].map((n) => ticket(n, { draft: DRAFT }));
    await renderShell(start(listOf(tickets)));
    for (const index of [0, 1, 2]) {
      await openRow(index);
      await click(inSheet('In Annahme übernehmen'));
      await goBack();
    }
    await openRow(3);
    await click(inSheet('In Annahme übernehmen'));
    expect(window.location.pathname).toBe('/');
    expect(screen.getByText(/^3 Eingaben offen/)).toBeDefined();
  });
});
