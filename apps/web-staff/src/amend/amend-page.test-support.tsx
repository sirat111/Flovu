import { render, screen, within } from '@testing-library/react';
import { vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  OrderPreviewResponseSchema,
  OrderingMenuSchema,
  type AmendOrderBody,
  type MenuItemSuggestion,
  type OperatorPermission,
  type OrderDetail,
  type OrderPreviewBody,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult, SearchMenuResult } from '../api/new-order';
import type { AmendOrderOutcome, GetOrderDetailResult } from '../api/orders';
import { formatCents } from '../orders/format';
import { LINE_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { WriteLockProvider } from '../operator/write-lock';
import { AmendPage, type AmendPageProps } from './AmendPage';

// Die Ansicht „Bestellung ändern“ ohne Übersicht darum: Karte, Orte, Vorschau, Suche und das Lesen des Stands
// sind Attrappen, die Befehle der Übersicht (`onSend`, `onLeave`, …) Spione. Erfundene Testdaten.

export const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000000915';
export const NUMBER = '0915';
const NAME = 'Erika Beispiel (erfunden)';
const PHONE = '+49 30 23125 915';
const STREET = 'Probeweg (erfunden)';

const PIZZA_CAT = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';
const DESSERT_CAT = '0a7a0a7a-0a7a-4a7a-8a7a-000000009002';
export const FUNGHI = '0a7a0a7a-0a7a-4a7a-8a7a-000000009100';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000009101';
export const DAILY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009200';
const DAILY_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000009201';
const PASTA = '0a7a0a7a-0a7a-4a7a-8a7a-000000009300';
const PASTA_STD = '0a7a0a7a-0a7a-4a7a-8a7a-000000009301';
const NOODLE = '0a7a0a7a-0a7a-4a7a-8a7a-000000009310';
export const TIRAMISU = '0a7a0a7a-0a7a-4a7a-8a7a-000000009400';
const TIRAMISU_STD = '0a7a0a7a-0a7a-4a7a-8a7a-000000009401';
const ZONE = '0d1d0d1d-0d1d-4d1d-8d1d-000000009001';
const PLACE_NORTH = '0d2d0d2d-0d2d-4d2d-8d2d-000000009001';

export const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_CAT,
      name: 'Pizza',
      items: [
        {
          id: FUNGHI,
          name: 'Pizza Funghi',
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1100 }],
          options: [],
          ingredients: [],
        },
        {
          id: DAILY,
          name: 'Pizza Tagesangebot',
          item_number: '24',
          available: false,
          variants: [{ id: DAILY_SMALL, name: 'klein', price_cents: 900 }],
          options: [],
          ingredients: [],
        },
        {
          id: PASTA,
          name: 'Pasta della Casa',
          item_number: '9',
          available: true,
          variants: [{ id: PASTA_STD, name: 'Standard', price_cents: 990 }],
          options: [],
          ingredients: [],
          choice_groups: [
            {
              id: NOODLE,
              name: 'Nudelsorte',
              choices: [
                {
                  id: '0a7a0a7a-0a7a-4a7a-8a7a-000000009311',
                  name: 'Spaghetti',
                  surcharge_cents: 0,
                },
                {
                  id: '0a7a0a7a-0a7a-4a7a-8a7a-000000009312',
                  name: 'Rigatoni',
                  surcharge_cents: 0,
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: DESSERT_CAT,
      name: 'Dessert',
      items: [
        {
          id: TIRAMISU,
          name: 'Tiramisu',
          item_number: '41',
          available: true,
          variants: [{ id: TIRAMISU_STD, name: 'Standard', price_cents: 500 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

export const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [{ zone_id: PLACE_NORTH, name: 'Nordviertel (erfunden)', postal_code: '99901' }],
  incomplete: [],
});

export function detail(overrides: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: NUMBER,
    order_type: 'delivery',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T16:05:00.000Z',
    due_at: null,
    subtotal_cents: 2200,
    total_cents: 2450,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 2,
        item_number: '23',
        item_name: 'Pizza Funghi',
        variant_name: 'groß',
        unit_price_cents: 1100,
        line_total_cents: 2200,
        choices: [],
        options: [],
        removals: [],
        credit_cents: 0,
        note: null,
        offer: null,
      },
    ],
    customer: {
      contact_name: NAME,
      contact_phone: PHONE,
      note: null,
      address: {
        street: STREET,
        house_number: '7R',
        postal_code: '99901',
        city_district: 'Nordviertel (erfunden)',
        floor: null,
      },
    },
    delivery: { zone_name: 'Nordviertel (erfunden)', fee_cents: 250 },
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
    ...overrides,
  };
}

// Die Summe steht fest und ist nicht aus dem Zettel gerechnet: Sie kann nur vom Server stammen.
export const SERVER_TOTAL = 3961;

// Die Suche nach Text sieht Leerraum vereinheitlicht, also auch das feste Leerzeichen vor dem Euro.
export function euro(cents: number): string {
  return formatCents(cents).replace(/\s/g, ' ');
}

// Eine Zeile der Vorschau, wie der Test sie verändern darf (etwa mit Angebot oder einer anderen Menge).
export type PreviewLine = ReturnType<typeof linesFor>[number];

function linesFor(draft: OrderPreviewBody) {
  return draft.items.map((item) => ({
    item_number: '23',
    item_name: 'Pizza Funghi',
    variant_name: 'groß',
    quantity: item.quantity,
    unit_price_cents: 1100,
    piece_total_cents: 1100,
    line_total_cents: 1100 * item.quantity,
    tax_cents: 0,
    tax_rate: 'reduced',
    options_snapshot: [],
    ...LINE_WITHOUT_REMOVALS,
  }));
}

function accepted(
  draft: OrderPreviewBody,
  lineOf: (line: PreviewLine, index: number) => object = (line) => line,
): PreviewOrderResult {
  const delivery = draft.order_type === 'delivery';
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: draft.order_type,
      ...(delivery
        ? {
            delivery: {
              ok: true,
              terms: {
                zone_id: ZONE,
                zone_name: 'Zone Nord',
                delivery_fee_cents: 250,
                min_order_cents: 1500,
                delivery_time_minutes: 40,
              },
            },
          }
        : {}),
      goods: {
        ok: true,
        lines: linesFor(draft).map(lineOf),
        item_totals: draft.items.map((item) => ({ item_id: item.item_id, total_cents: 1 })),
        subtotal_cents: SERVER_TOTAL - 250,
        tax_cents: 0,
      },
      charge: delivery
        ? {
            kind: 'delivery',
            computed_total_cents: SERVER_TOTAL,
            exceeds_limits: false,
            minimum_order_shortfall_cents: 0,
          }
        : { kind: 'collect', computed_total_cents: SERVER_TOTAL, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

export const HIT_FUNGHI: MenuItemSuggestion = {
  item_id: FUNGHI,
  name: 'Pizza Funghi',
  item_number: '23',
  available: true,
};
export const HIT_DAILY: MenuItemSuggestion = {
  item_id: DAILY,
  name: 'Pizza Tagesangebot',
  item_number: '24',
  available: false,
};

function serverHits(query: string): SearchMenuResult {
  if (query === '23') return { status: 'ok', suggestions: [HIT_FUNGHI] };
  if (query === '24') return { status: 'ok', suggestions: [HIT_DAILY] };
  if (query === '2') return { status: 'ok', suggestions: [HIT_FUNGHI, HIT_DAILY] };
  return { status: 'ok', suggestions: [] };
}

export interface PageOptions {
  readonly order?: OrderDetail;
  // Was das Lesen des Stands liefert, der Reihe nach; das letzte gilt danach weiter.
  readonly reads?: readonly GetOrderDetailResult[];
  // Hält das n-te Lesen (ab 1) zurück, bis das gelieferte Versprechen erfüllt ist.
  readonly holdRead?: (count: number) => Promise<void> | undefined;
  // Antworten auf das Speichern, der Reihe nach; das letzte gilt danach weiter.
  readonly answers?: readonly (AmendOrderOutcome | null)[];
  readonly search?: (query: string) => SearchMenuResult | Promise<SearchMenuResult>;
  readonly onSend?: (body: AmendOrderBody) => Promise<AmendOrderOutcome | null>;
  readonly props?: Partial<AmendPageProps>;
  // Verändert je Zeile die angenommene Vorschau; ohne Angabe bleibt sie, wie sie ist.
  readonly previewLine?: (line: PreviewLine, index: number) => object;
  // Beantwortet die n-te Vorschau (ab 1) selbst; ohne Angabe oder mit `undefined` nimmt der Server sie an.
  readonly preview?: (count: number) => Promise<PreviewOrderResult> | undefined;
  // Im Betreiber-Zugriff mit diesen Befugnissen; ohne Angabe wie beim Personal.
  readonly permissions?: readonly OperatorPermission[];
}

export function renderPage(options: PageOptions = {}) {
  const order = options.order ?? detail();
  const sent: AmendOrderBody[] = [];
  const searches: string[] = [];
  let previews = 0;
  let reads = 0;
  const readQueue = [...(options.reads ?? [{ status: 'ok', order }])];
  const answerQueue = [
    ...(options.answers ?? [{ status: 'ok', revision: 2, changed: true, warnings: [] }]),
  ];
  const next = <T,>(queue: T[]): T | undefined => (queue.length > 1 ? queue.shift() : queue[0]);
  const api: NewOrderApi = {
    getMenu: async () => ({ status: 'ok', menu: MENU }),
    getDeliveryPlaces: async () => ({ status: 'ok', places: PLACES.places, incompleteCount: 0 }),
    previewOrder: async (draft) => {
      previews += 1;
      return (await options.preview?.(previews)) ?? accepted(draft, options.previewLine);
    },
    searchMenu: async (query) => {
      searches.push(query);
      return (options.search ?? serverHits)(query);
    },
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    createOrder: async () => ({ status: 'unclear' }),
    getOrderDetail: async () => {
      reads += 1;
      await options.holdRead?.(reads);
      return next(readQueue) ?? { status: 'not_found' };
    },
  };
  const onSend = vi.fn(
    options.onSend ??
      (async (body: AmendOrderBody) => {
        sent.push(body);
        const answer = next(answerQueue);
        return answer === undefined ? { status: 'unclear' as const } : answer;
      }),
  );
  const spies = {
    onSend,
    onLeave: vi.fn(),
    onDone: vi.fn(),
    onShowAreaChoice: vi.fn(),
    onSessionExpired: vi.fn(),
  };
  const props: AmendPageProps = {
    api,
    order,
    timezone: 'Europe/Berlin',
    connection: 'online',
    blockedSaid: null,
    previewDelayMs: 0,
    searchDelayMs: 0,
    ...spies,
    ...options.props,
  };
  const permissions = options.permissions ?? null;
  const ui = (changed: Partial<AmendPageProps>) => (
    <WriteLockProvider locked={permissions !== null} permissions={permissions ?? []}>
      <AmendPage {...props} {...changed} />
    </WriteLockProvider>
  );
  const view = render(ui({}));
  return {
    ...spies,
    sent,
    searches,
    previews: () => previews,
    reads: () => reads,
    rerender: (changed: Partial<AmendPageProps>) => view.rerender(ui(changed)),
  };
}

// Wartet, bis der Zettel steht und die Summe vom Server da ist.
export async function opened(): Promise<HTMLElement> {
  const heading = await screen.findByRole('heading', { name: `Bestellung ${NUMBER} ändern` });
  const page = heading.closest('section');
  if (page === null) throw new Error('Ansicht fehlt');
  await within(page).findByRole('list', { name: 'Positionen' });
  await within(page).findByText(euro(SERVER_TOTAL));
  return page;
}

export function saveButton(page: HTMLElement): HTMLElement {
  return within(page).getByRole('button', { name: 'Änderung speichern' });
}

export function moreOf(page: HTMLElement, index = 0): HTMLElement {
  const button = within(page).getAllByRole('button', { name: 'Eins mehr' })[index];
  if (button === undefined) throw new Error('Knopf „Eins mehr“ fehlt');
  return button;
}

// Was ein Vorleser hört: jeder neue Inhalt einer Status-Region, in der Reihenfolge des Einfügens. Ein neuer
// Schlüssel derselben Ansage zählt als neue Ansage, ein bloßes Neuzeichnen nicht.
export function listenToStatus(): {
  readonly heard: () => readonly string[];
  readonly stop: () => void;
} {
  const heard: string[] = [];
  const note = (records: readonly MutationRecord[]) => {
    for (const record of records) {
      if (!(record.target instanceof Element) || !record.target.matches('[role="status"]'))
        continue;
      for (const node of record.addedNodes) heard.push(node.textContent ?? '');
    }
  };
  const observer = new MutationObserver(note);
  observer.observe(document.body, { childList: true, subtree: true });
  return {
    heard: () => {
      note(observer.takeRecords());
      return [...heard];
    },
    stop: () => observer.disconnect(),
  };
}

export function focused(): Element | null {
  return document.activeElement;
}
