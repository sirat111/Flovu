import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type SessionInfo,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi } from './api/new-order';
import type {
  DayOrdersApi,
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from './api/orders';
import { Shell, type ShellProps } from './Shell';
import { newDraftId } from './new-order/order-draft';
import { useDraftsStore, type DraftsStore } from './new-order/use-drafts-store';
import { LINE_WITHOUT_REMOVALS } from './new-order/preview-fixtures.test-support';

// Nach dem Anlegen in der Hülle: Die Bestätigung bietet „Nächste Bestellung“ und „Zur Übersicht“. Beide
// schließen den angelegten Entwurf — danach steht ein leerer Zettel ohne Kundenangaben bereit, auch wenn
// man über den Kopfknopf zurückkommt. „Zur Übersicht“ führt nach `/`. Die angelegte Bestellung erscheint
// nicht noch einmal als offene Eingabe. Erfundene Testdaten.

function ShellWithDrafts(props: Omit<ShellProps, 'drafts'>) {
  const drafts = useDraftsStore(newDraftId);
  return <Shell {...props} drafts={drafts} />;
}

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
  business_day: '2026-10-06',
  server_time: '2026-10-06T10:05:00.000Z',
};

const ORDER_ID = '0b8b0b8b-0b8b-4b8b-8b8b-0000000000aa';
const NAME = 'Testkunde Hülle (erfunden)';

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
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const PREVIEW = OrderPreviewResponseSchema.parse({
  quote: {
    open: true,
    order_type: 'pickup',
    goods: {
      ok: true,
      lines: [
        {
          item_name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          variant_name: 'groß',
          quantity: 1,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 1150,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        },
      ],
      item_totals: [{ item_id: '0b8b0b8b-0b8b-4b8b-8b8b-000000000023', total_cents: 1150 }],
      subtotal_cents: 1150,
      tax_cents: 0,
    },
    charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
  },
  verdict: { ok: true },
  contact_name_expected: true,
  combo_suggestions: [],
  chosen_combos: { ok: true, groups: [] },
  time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
  manual_total: null,
});

const DETAIL = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '0077',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: false,
  confirmed_minutes: null,
  quoted_minutes: null,
  delivery_address_pending: false,
  current_revision: 1,
  business_date: '2026-10-06',
  received_at: '2026-10-06T10:05:00.000Z',
  due_at: null,
  subtotal_cents: 1150,
  total_cents: 1150,
  manual_total: null,
  combo_groups: [],
  positions: [],
  customer: null,
  delivery: null,
  ended_at: null,
  reason_code: null,
});

function makeApis(
  create: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome> = () => ({
    status: 'created',
    orderId: ORDER_ID,
    orderNumber: '0077',
  }),
): {
  readonly ordersApi: OrdersApi;
  readonly dayOrdersApi: DayOrdersApi;
  readonly newOrderApi: NewOrderApi;
  readonly createCalls: CreateOrderBody[];
} {
  const createCalls: CreateOrderBody[] = [];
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
      return { status: 'ok', preview: PREVIEW };
    },
    async createOrder(body): Promise<CreateOrderOutcome> {
      createCalls.push(body);
      return create(createCalls.length);
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'ok', order: DETAIL };
    },
  };
  return { ordersApi, dayOrdersApi, newOrderApi, createCalls };
}

function renderShell(create?: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>) {
  const apis = makeApis(create);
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

function headButton(label: string): HTMLElement {
  const group = within(screen.getByRole('banner')).getByRole('group', { name: 'Neue Bestellung' });
  return within(group).getByRole('button', { name: new RegExp(label) });
}

function positionTexts(): string[] {
  const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });
  const list = within(ticket).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

function valueOf(el: HTMLElement): string {
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value;
  throw new Error('kein Eingabefeld');
}

// Abholung mit Artikel 23 und Namen anlegen, bis die Bestätigung dasteht.
async function createPickup(): Promise<HTMLElement> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
  fireEvent.click(headButton('Abholung'));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  typePhone();
  fireEvent.change(nameBox(), { target: { value: NAME } });
  // Die Vorschau muss stehen, damit die Seite weiß, ob ein Name erwartet wird.
  await waitFor(() =>
    expect(screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '').toMatch(
      /\d+,\d{2}\s*€/,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
  return screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });
}

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

// Bei Abholung gehört die Rufnummer dazu (sonst fragt das Blatt nach); bei Mitnehmen gibt es kein Feld.
function typePhone(): void {
  const phone = screen.queryByRole('textbox', { name: /^Rufnummer/ });
  if (phone !== null) fireEvent.change(phone, { target: { value: '+49 30 23125 501' } });
}

// Name gibt es erst im Schritt „Kunde“: dorthin, falls „Weiter: Kunde“ da ist.
function nameBox(): HTMLElement {
  const next = screen.queryByRole('button', { name: /^Weiter: Kunde$/ });
  if (screen.queryByRole('textbox', { name: /^Name/ }) === null && next !== null) {
    fireEvent.click(next);
  }
  return screen.getByRole('textbox', { name: /^Name/ });
}

async function findNameBox(): Promise<HTMLElement> {
  await waitFor(() =>
    expect(
      screen.queryByRole('textbox', { name: /^Name/ }) ??
        screen.queryByRole('button', { name: /^Weiter: Kunde$/ }),
    ).not.toBeNull(),
  );
  return nameBox();
}

describe('Shell: nach dem Anlegen', () => {
  it('führt über „Zur Übersicht“ nach / und schließt den angelegten Entwurf', async () => {
    const apis = renderShell();
    const done = await createPickup();

    fireEvent.click(within(done).getByRole('button', { name: 'Zur Übersicht' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
    expect(window.location.pathname).toBe('/');

    fireEvent.click(headButton('Abholung'));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
    expect(positionTexts()).toEqual([]);
    expect(valueOf(nameBox())).toBe('');
    expect(apis.createCalls).toHaveLength(1);
  });

  it('öffnet über „Nächste Bestellung“ einen leeren Zettel auf derselben Seite', async () => {
    renderShell();
    const done = await createPickup();

    fireEvent.click(within(done).getByRole('button', { name: /Nächste Bestellung/ }));

    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(window.location.pathname).toBe('/neu');
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
    expect(positionTexts()).toEqual([]);
    expect(valueOf(nameBox())).toBe('');
  });

  it('gibt dem neuen Entwurf einen anderen Schlüssel als dem angelegten', async () => {
    const apis = renderShell();
    const done = await createPickup();
    fireEvent.click(within(done).getByRole('button', { name: /Nächste Bestellung/ }));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Abholung',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }));
    typePhone();
    fireEvent.change(nameBox(), { target: { value: NAME } });
    await waitFor(() =>
      expect(
        screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '',
      ).toMatch(/\d+,\d{2}\s*€/),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await waitFor(() => expect(apis.createCalls).toHaveLength(2));

    expect(apis.createCalls[1]?.idempotency_key).not.toBe(apis.createCalls[0]?.idempotency_key);
  });
});

// Bestellart wählen, Artikel 23 und Namen eintragen, warten, bis die Summe dasteht, und anlegen.
async function submitOrder(typeLabel: 'Abholung' | 'Mitnehmen'): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
  fireEvent.click(headButton(typeLabel));
  fireEvent.click(
    await screen.findByRole('button', { name: /^23 Pizza Funghi \(erfunden\), groß / }),
  );
  typePhone();
  fireEvent.change(nameBox(), { target: { value: NAME } });
  await waitFor(() =>
    expect(screen.getByRole('complementary', { name: 'Bestellzettel' }).textContent ?? '').toMatch(
      /\d+,\d{2}\s*€/,
    ),
  );
  fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
}

function pressedType(): string | undefined {
  const group = within(screen.getByRole('main')).getByRole('group', { name: 'Bestellart' });
  return within(group)
    .getAllByRole('button')
    .find((button) => button.getAttribute('aria-pressed') === 'true')
    ?.textContent?.trim();
}

describe('Shell: Kopfknöpfe bei abgeschickter oder angelegter Eingabe', () => {
  it('schließt die Bestätigung über „Übersicht“; der Kopfknopf nutzt dann die leere Eingabe mit seiner Bestellart', async () => {
    renderShell();
    await createPickup();

    fireEvent.click(within(screen.getByRole('banner')).getByRole('button', { name: 'Übersicht' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
    fireEvent.click(headButton('Mitnehmen'));

    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
    expect(pressedType()).toBe('Mitnehmen');
    expect(positionTexts()).toEqual([]);
  });
});

describe('Shell: „Nächste Bestellung“ übernimmt die Bestellart', () => {
  it('öffnet nach einer angelegten Mitnahme wieder Mitnehmen', async () => {
    renderShell();
    await submitOrder('Mitnehmen');
    const done = await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' });

    fireEvent.click(within(done).getByRole('button', { name: /Nächste Bestellung/ }));

    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(pressedType()).toBe('Mitnehmen');
  });

  it('nimmt keine Ansage der vorigen Eingabe in die neue mit', async () => {
    renderShell();
    const done = await createPickup();
    fireEvent.click(within(done).getByRole('button', { name: /Nächste Bestellung/ }));
    await screen.findByRole('complementary', { name: 'Bestellzettel' });

    const said = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said.some((text) => /aufgenommen|angelegt/.test(text))).toBe(false);
  });
});

describe('Shell: Eingabe verwerfen', () => {
  it('schließt nach Rückfrage die gesperrte Eingabe; war es die letzte, geht es zur Übersicht', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );

    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
    expect(window.location.pathname).toBe('/');
    // Zurück auf /neu steht eine leere Eingabe bereit.
    fireEvent.click(headButton('Abholung'));
    await waitFor(() => expect(positionTexts()).toEqual([]));
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(valueOf(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe('');
  });

  it('lässt die gesperrte Eingabe stehen, wenn „Übersicht öffnen“ gewählt wird', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
    expect(window.location.pathname).toBe('/');

    // Ein Kopfknopf öffnete eine neue Eingabe; der Hinweis „… öffnen“ führt zur gesperrten zurück.
    fireEvent.click(openButton(/^1 Bestellung ungeklärt — öffnen$/));
    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(positionTexts()).toHaveLength(1);
  });
});

describe('Shell: Warnung beim Verlassen', () => {
  it('warnt auch in der Übersicht, solange eine Eingabe gesperrt ist', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
  });

  it('warnt nicht, solange keine Eingabe abgeschickt ist', async () => {
    renderShell();
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    const event = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

const FULL_TEXT = '3 Eingaben offen — erst eine abschließen oder auf Papier aufnehmen.';

// Drei offene Eingaben mit Inhalt, die aktive ungeklärt, dann zurück in die Übersicht: ein Kopfknopf hat
// keinen Platz (eine leere Eingabe würde er weiterverwenden).
async function threeOpenWithLockedActive(): Promise<void> {
  await submitOrder('Abholung');
  await screen.findByRole('button', { name: 'Erneut versuchen' });
  const banner = () => screen.getByRole('banner');
  const funghi = /^23 Pizza Funghi \(erfunden\), groß /;
  fireEvent.click(within(banner()).getByRole('button', { name: 'Neue Bestellung' }));
  fireEvent.click(await screen.findByRole('button', { name: funghi }));
  fireEvent.click(within(banner()).getByRole('button', { name: 'Neue Bestellung' }));
  fireEvent.click(await screen.findByRole('button', { name: funghi }));
  fireEvent.click(within(banner()).getByRole('button', { name: /^Abholung · ungeklärt/ }));
  fireEvent.click(within(banner()).getByRole('button', { name: 'Übersicht' }));
  await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
}

// Dauerhafte Hinweis-Region der Hülle (außerhalb des Ansichtswechsels).
function notesLandmark(): HTMLElement {
  return screen.getByRole('region', { name: 'Hinweise zur Annahme' });
}

// Gesprochene Meldungen der Hülle.
function notesRegion(): HTMLElement {
  return within(notesLandmark()).getByRole('status');
}

// Der Knopf „… öffnen“ der Hülle (außerhalb der Live-Region).
function openButton(name: RegExp): HTMLElement {
  return within(notesLandmark()).getByRole('button', { name });
}

function navButton(label: 'Bestellungen' | 'Heute'): HTMLElement {
  return within(screen.getByRole('navigation', { name: 'Ansichten' })).getByRole('link', {
    name: new RegExp(label),
  });
}

describe('Shell: offene Anlage überall sichtbar', () => {
  it('hat die Hinweis-Region von Anfang an, leer', async () => {
    renderShell();
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    expect(notesRegion().textContent ?? '').toBe('');
  });

  it('zeigt in der Übersicht „1 Bestellung ungeklärt — öffnen“ für eine unklare Eingabe; der Hinweis führt zu ihr', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    const open = openButton(/1 Bestellung ungeklärt — öffnen/);
    fireEvent.click(open);

    expect(await screen.findByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(window.location.pathname).toBe('/neu');
  });

  it('zeigt auf „Heute“ „Bestellung wird angelegt …“, solange die Anfrage läuft', async () => {
    renderShell(() => new Promise<CreateOrderOutcome>(() => undefined));
    await submitOrder('Abholung');
    fireEvent.click(navButton('Heute'));

    await waitFor(() => expect(openButton(/^Bestellung wird angelegt — öffnen$/)).toBeDefined());
  });

  it('zeigt eine abgelehnte, noch offene Eingabe in der Übersicht an', async () => {
    renderShell(() => ({ status: 'rejected', error: 'closed', paths: [] }));
    await submitOrder('Abholung');
    await screen.findByText(/Nicht angelegt/);
    fireEvent.click(navButton('Bestellungen'));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    expect(openButton(/1 Bestellung nicht angelegt — öffnen/)).toBeDefined();
  });

  it('sagt den Kopfknopf-Hinweis an der Grenze bei jedem Tipp neu an', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await threeOpenWithLockedActive();

    fireEvent.click(headButton('Mitnehmen'));
    const first = await within(notesRegion()).findByText(FULL_TEXT);
    // Bei vollem Tablet bleibt die Übersicht stehen; der zweite Tipp kommt von dort.
    expect(window.location.pathname).toBe('/');
    fireEvent.click(headButton('Mitnehmen'));
    const second = await within(notesRegion()).findByText(FULL_TEXT);

    expect(second).not.toBe(first);
  });

  it('sagt „Eingabe verworfen.“ an, nachdem eine gesperrte Eingabe verworfen wurde', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );

    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('Eingabe verworfen.'));
  });
});

describe('Shell: Bestätigung ist mit dem Verlassen erledigt', () => {
  it('schließt die angelegte Eingabe, wenn man die Bestätigung über die Leiste verlässt', async () => {
    renderShell();
    await createPickup();

    fireEvent.click(navButton('Bestellungen'));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });
    fireEvent.click(headButton('Abholung'));

    await screen.findByRole('complementary', { name: 'Bestellzettel' });
    expect(screen.queryByRole('region', { name: /angelegt$/ })).toBeNull();
    expect(positionTexts()).toEqual([]);
  });
});

// Testhilfe: die Hülle mit Zugriff auf den Speicher, um ihn von außen zu ändern.
function ShellWithStore(
  props: Omit<ShellProps, 'drafts'> & { readonly onStore: (store: DraftsStore) => void },
) {
  const { onStore, ...rest } = props;
  const drafts = useDraftsStore(newDraftId);
  useEffect(() => onStore(drafts));
  return <Shell {...rest} drafts={drafts} />;
}

function renderShellWithStore(
  create: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>,
): { current: DraftsStore | null } {
  const apis = makeApis(create);
  const holder: { current: DraftsStore | null } = { current: null };
  render(
    <ShellWithStore
      session={SESSION}
      ordersApi={apis.ordersApi}
      dayOrdersApi={apis.dayOrdersApi}
      newOrderApi={apis.newOrderApi}
      onSwitchPerson={() => undefined}
      onSessionExpired={() => undefined}
      onStore={(store) => {
        holder.current = store;
      }}
    />,
  );
  return holder;
}

describe('Shell: Hinweise in zwei Bereichen', () => {
  it('legt Status und Knopf getrennt in eine benannte Landmarke; der Knopf liegt nicht in der Live-Region', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    const button = openButton(/ungeklärt — öffnen/);
    expect(notesRegion().contains(button)).toBe(false);
    expect(notesRegion().closest('[inert]')).toBeNull();
  });

  it('blendet den Knopf der Hülle auf /neu aus, solange dort die offene Eingabe zu sehen ist', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    await screen.findByRole('button', { name: 'Erneut versuchen' });

    expect(within(notesLandmark()).queryByRole('button')).toBeNull();
  });

  it('nennt eine nach 401 gesperrte Eingabe „nicht angelegt“', async () => {
    renderShell(() => ({ status: 'session_expired' }));
    await submitOrder('Abholung');
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    fireEvent.click(navButton('Bestellungen'));

    expect(openButton(/^1 Bestellung nicht angelegt — öffnen$/)).toBeDefined();
  });
});

describe('Shell: Kopfknopf-Hinweis an der Grenze', () => {
  it('löscht den Hinweis, sobald wieder Platz für eine Eingabe ist', async () => {
    const holder = renderShellWithStore(() => ({ status: 'unclear' }));
    await threeOpenWithLockedActive();
    fireEvent.click(headButton('Mitnehmen'));
    await within(notesRegion()).findByText(FULL_TEXT);

    act(() => {
      const store = holder.current;
      if (store !== null) store.close(store.active.id);
    });

    await waitFor(() => expect(notesRegion().textContent ?? '').toBe(''));
  });
});

describe('Shell: Erfolg außerhalb von /neu', () => {
  it('meldet „Bestellung N angelegt — öffnen“ und führt zur Bestätigung; erst danach ist sie erledigt', async () => {
    let finish: (outcome: CreateOrderOutcome) => void = () => undefined;
    renderShell(
      () =>
        new Promise<CreateOrderOutcome>((resolve) => {
          finish = resolve;
        }),
    );
    await submitOrder('Abholung');
    await screen.findByText(/Wird angelegt/);
    fireEvent.click(navButton('Heute'));
    await act(async () => {
      finish({ status: 'created', orderId: ORDER_ID, orderNumber: '0077' });
    });

    const open = await waitFor(() => openButton(/^Bestellung 0077 angelegt — öffnen$/));
    expect(notesRegion().textContent ?? '').toMatch(/Bestellung 0077 angelegt/);
    // Ein weiterer Wechsel zwischen anderen Ansichten schließt die ungesehene Bestätigung nicht.
    fireEvent.click(navButton('Bestellungen'));
    fireEvent.click(openButton(/^Bestellung 0077 angelegt — öffnen$/));

    expect(await screen.findByRole('region', { name: 'Bestellung 0077 angelegt' })).toBeDefined();
    expect(open).toBeDefined();
  });
});

describe('Shell: Fokus nach „öffnen“', () => {
  it('setzt den Fokus auf den Titel des Sperrhinweises im Zettel, nicht auf die Hauptüberschrift', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    await screen.findByRole('heading', { level: 2, name: /^Alles im Fluss/ });

    fireEvent.click(openButton(/ungeklärt — öffnen/));

    // Der Titel nennt den Grund, den „Erneut versuchen“ allein nicht sagt.
    await screen.findByRole('button', { name: 'Erneut versuchen' });
    const title = screen.getByText('Unklar, ob die Bestellung angelegt ist');
    await waitFor(() => expect(document.activeElement).toBe(title));
  });

  it('setzt den Fokus auf die Hauptüberschrift, wenn der fokussierte Knopf der Hülle verschwindet', async () => {
    const holder = renderShellWithStore(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Übersicht öffnen' }));
    const heading = await screen.findByRole('heading', { level: 1, name: 'Offene Bestellungen' });
    const button = openButton(/ungeklärt — öffnen/);
    button.focus();

    act(() => {
      const store = holder.current;
      if (store !== null) store.close(store.active.id);
    });

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

describe('Shell: Meldungen verschwinden beim Ansichtswechsel', () => {
  it('nimmt „Eingabe verworfen.“ beim nächsten Wechsel der Ansicht weg', async () => {
    renderShell(() => ({ status: 'unclear' }));
    await submitOrder('Abholung');
    fireEvent.click(await screen.findByRole('button', { name: 'Eingabe verwerfen' }));
    fireEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Eingabe verwerfen' }),
    );
    await waitFor(() => expect(notesRegion().textContent ?? '').toContain('Eingabe verworfen.'));

    fireEvent.click(navButton('Heute'));

    await waitFor(() => expect(notesRegion().textContent ?? '').toBe(''));
  });
});
