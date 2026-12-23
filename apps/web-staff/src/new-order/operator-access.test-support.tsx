import { act, render, screen, within, type RenderResult } from '@testing-library/react';
import { useRef, useState } from 'react';
import { vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type OperatorPermission,
  type OrderPreviewBody,
} from '@fluvo/schemas';
import type {
  CreateOrderOutcome,
  NewOrderApi,
  PreviewOrderResult,
  SearchRememberedCustomerResult,
} from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { WriteLockProvider } from '../operator/write-lock';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  createDraft,
  setAddressField,
  setCustomerField,
  setPlace,
  setRemember,
  setStep,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// „Neue Bestellung“ im Betreiber-Zugriff (ADR 0075) und zum Vergleich ohne ihn: ein Server im Speicher, der festhält, was
// hinausging, und die Seite mit gehaltener Eingabe. Erfundene Testdaten.

export const DELAY_MS = 400;
export const FUNGHI = 'Pizza Funghi (erfunden)';
export const PHONE = '+49 30 23125 245';
export const DELIVERY_TOTAL = 2650;
export const MINIMUM = 2000;
const NAME = 'Testkundin Zugriff (erfunden)';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f2';

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000001',
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: FUNGHI,
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
  ],
  incomplete: [],
});

export interface PreviewOptions {
  readonly belowMinimum?: boolean;
  // Geschlossen laut Server; `null`: ohne genannte Öffnung.
  readonly closedUntil?: string | null;
}

export function previewOf(
  draft: OrderPreviewBody,
  options: PreviewOptions = {},
): PreviewOrderResult {
  const closed = 'closedUntil' in options;
  const delivery = draft.order_type === 'delivery';
  const below = options.belowMinimum === true;
  const subtotal = DELIVERY_TOTAL - 350;
  const goods = {
    ok: true,
    lines: draft.items.map((item) => ({
      item_name: FUNGHI,
      item_number: '23',
      variant_name: 'groß',
      quantity: item.quantity,
      unit_price_cents: 1150,
      tax_rate: 'reduced',
      piece_total_cents: 1150,
      line_total_cents: 1150 * item.quantity,
      tax_cents: 0,
      options_snapshot: [],
      ...LINE_WITHOUT_REMOVALS,
    })),
    item_totals: itemTotalsFor(draft.items, (item) => 1150 * item.quantity),
    subtotal_cents: subtotal,
    tax_cents: 0,
  };
  const preview = OrderPreviewResponseSchema.parse({
    // Geschlossen hat eine Lieferung keinen Lieferteil und keine Summe.
    quote: closed
      ? {
          open: false,
          reopens_at: options.closedUntil ?? null,
          order_type: draft.order_type,
          goods,
          charge: delivery
            ? null
            : { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
        }
      : {
          open: true,
          order_type: draft.order_type,
          ...(delivery
            ? {
                delivery: {
                  ok: true,
                  terms: {
                    zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-000000000001',
                    zone_name: 'Zone Nord (erfunden)',
                    delivery_fee_cents: 350,
                    min_order_cents: MINIMUM,
                    delivery_time_minutes: 40,
                  },
                },
              }
            : {}),
          goods,
          charge: delivery
            ? {
                kind: 'delivery',
                computed_total_cents: DELIVERY_TOTAL,
                exceeds_limits: false,
                minimum_order_shortfall_cents: below ? 500 : 0,
              }
            : { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
        },
    verdict: closed
      ? { ok: false, error: 'closed' }
      : below
        ? { ok: false, error: 'below_minimum_order' }
        : { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: closed ? { open: false, reopens_at: options.closedUntil ?? null } : { open: true },
      raster_minutes: [],
      preselected_minutes: null,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

export interface FakeOrdering {
  readonly api: NewOrderApi;
  readonly previews: OrderPreviewBody[];
  readonly created: CreateOrderBody[];
  readonly customerSearches: string[];
}

export function fakeOrdering(
  options: {
    readonly preview?: (draft: OrderPreviewBody, call: number) => PreviewOrderResult;
    readonly create?: () => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    readonly loads?: 'ok' | 'error';
  } = {},
): FakeOrdering {
  const previews: OrderPreviewBody[] = [];
  const created: CreateOrderBody[] = [];
  const customerSearches: string[] = [];
  const loads = options.loads ?? 'ok';
  const api: NewOrderApi = {
    getMenu: async () => (loads === 'ok' ? { status: 'ok', menu: MENU } : { status: 'error' }),
    getDeliveryPlaces: async () =>
      loads === 'ok'
        ? { status: 'ok', places: PLACES.places, incompleteCount: 0 }
        : { status: 'error' },
    searchMenu: async () => ({ status: 'ok', suggestions: [] }),
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    previewOrder: async (draft) => {
      previews.push(draft);
      return options.preview?.(draft, previews.length) ?? previewOf(draft);
    },
    createOrder: async (body) => {
      created.push(body);
      return options.create?.() ?? { status: 'created', orderId: ORDER_ID, orderNumber: '0245' };
    },
    getOrderDetail: async () => ({ status: 'not_found' }),
    searchRememberedCustomer: async (phone): Promise<SearchRememberedCustomerResult> => {
      customerSearches.push(phone);
      return { status: 'ok', customer: null };
    },
  };
  return { api, previews, created, customerSearches };
}

export function edited(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Lieferung mit allem, was zum Anlegen gehört, im Schritt „Kunde“; einzelne Felder lassen sich leer lassen.
export function deliveryDraft(
  leave: { readonly street?: string; readonly houseNumber?: string } = {},
): OrderDraft {
  const place = PLACES.places[0];
  if (place === undefined) throw new Error('test setup: place');
  let draft = edited(
    addItem(
      createDraft('0e5e0e5e-0e5e-4e5e-8e5e-0000000000f1', 'delivery'),
      FUNGHI_ID,
      FUNGHI_LARGE,
    ),
  );
  draft = edited(setPlace(draft, place));
  const street = leave.street ?? 'Linienweg (erfunden)';
  if (street !== '') {
    draft = edited(setAddressField(draft, 'street', street));
    draft = edited(setRemember(draft, 'no'));
  }
  draft = edited(setAddressField(draft, 'houseNumber', leave.houseNumber ?? '7a'));
  draft = edited(setCustomerField(draft, 'name', NAME));
  draft = edited(setCustomerField(draft, 'phone', PHONE));
  return setStep(draft, 'customer');
}

export interface PageOptions {
  readonly draft?: OrderDraft;
  readonly connection?: ConnectionStatus;
  readonly openDuringOutage?: boolean;
  // `null`: ohne Zugriff, wie beim Personal.
  readonly permissions?: readonly OperatorPermission[] | null;
  readonly now?: () => number;
  readonly onDiscard?: () => void;
}

export interface Page extends RenderResult {
  readonly held: () => OrderDraft;
  readonly setConnection: (connection: ConnectionStatus) => Promise<void>;
}

export async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// Zeichnet die Seite; die Vorschau steht danach (Fake-Timer).
export async function renderPage(fake: FakeOrdering, options: PageOptions = {}): Promise<Page> {
  let current = options.draft ?? deliveryDraft();
  function Holder({ connection }: { readonly connection: ConnectionStatus }) {
    const [draft, setDraft] = useState(current);
    const ref = useRef(draft);
    const commit = (next: OrderDraft) => {
      ref.current = next;
      current = next;
      setDraft(next);
    };
    return (
      <NewOrderPage
        timezone="Europe/Berlin"
        api={fake.api}
        draft={draft}
        connection={connection}
        openDuringOutage={options.openDuringOutage ?? false}
        onDraftChange={(expected, next) => {
          if (ref.current !== expected) return false;
          commit(next);
          return true;
        }}
        onDraftUpdate={(_id, update) => commit(update(ref.current))}
        onBeginSend={(_id, expected, sending) => {
          if (ref.current !== expected) return false;
          commit(sending);
          return true;
        }}
        previewDelayMs={DELAY_MS}
        customerSearchDelayMs={DELAY_MS}
        onSessionExpired={() => undefined}
        onNewOrder={() => undefined}
        onShowOverview={() => undefined}
        onDiscard={options.onDiscard ?? (() => undefined)}
        {...(options.now === undefined ? {} : { now: options.now })}
      />
    );
  }
  const permissions = options.permissions === undefined ? ['orders' as const] : options.permissions;
  const ui = (connection: ConnectionStatus) => (
    <WriteLockProvider locked={permissions !== null} permissions={permissions ?? []}>
      <Holder connection={connection} />
    </WriteLockProvider>
  );
  const view = render(ui(options.connection ?? 'online'));
  await advance();
  await advance(DELAY_MS);
  return {
    ...view,
    held: () => current,
    setConnection: async (connection) => {
      view.rerender(ui(connection));
      await advance();
      await advance(DELAY_MS);
    },
  };
}

export function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

export function createButton(): HTMLElement {
  return within(ticket()).getByRole('button', { name: 'Bestellung anlegen' });
}

// Was Vorleser gerade gesagt bekommen: der Inhalt aller Status-Regionen.
export function saidTexts(): readonly string[] {
  return screen.getAllByRole('status').map((region) => region.textContent.trim());
}
