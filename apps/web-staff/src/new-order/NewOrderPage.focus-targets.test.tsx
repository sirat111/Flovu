import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type DeliveryPlace,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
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

// Fokusziele, die sonst kein Test erreicht: das Stockwerk nach einer Ablehnung an diesem Feld, und
// die Überschrift des Zettels, wenn das Blatt „Gesamtpreis ändern“ schließt, während der Summen-Knopf
// fehlt (offline). Die Uhr ist gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000b1';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000b2';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ZONE_ID = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const FUNGHI = 'Pizza Funghi (erfunden)';
const NAME = 'Testkundin Ziel (erfunden)';
const PHONE = '+49 30 23125 388';

// Mittwoch 2026-11-04, 19:42 in Berlin (UTC+1).
const NOW = '2026-11-04T18:42:00.000Z';
const AMOUNT = 1400;

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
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

function altdorf(): DeliveryPlace {
  const place = PLACES.places[0];
  if (place === undefined) throw new Error('test setup: place');
  return place;
}

const TIME = {
  now: { open: true },
  raster_minutes: [],
  preselected_minutes: null,
  requested: null,
};

function goods(draft: OrderQuoteDraft) {
  return {
    ok: true,
    lines: draft.items.map((item) => ({
      item_name: FUNGHI,
      item_number: '23',
      variant_name: 'groß',
      quantity: item.quantity,
      unit_price_cents: AMOUNT,
      tax_rate: 'standard',
      piece_total_cents: AMOUNT,
      line_total_cents: AMOUNT * item.quantity,
      tax_cents: 0,
      options_snapshot: [],
      ...LINE_WITHOUT_REMOVALS,
    })),
    item_totals: itemTotalsFor(draft.items, (item) => AMOUNT * item.quantity),
    subtotal_cents: AMOUNT,
    tax_cents: 0,
  };
}

// Angenommen: Abholung mit Summe, Lieferung mit Zone und erreichtem Mindestwert.
function answer(draft: OrderQuoteDraft): PreviewOrderResult {
  const quote =
    draft.order_type === 'delivery'
      ? {
          open: true,
          order_type: 'delivery',
          delivery: {
            ok: true,
            terms: {
              zone_id: ZONE_ID,
              zone_name: 'Zone Nord (erfunden)',
              delivery_fee_cents: 350,
              min_order_cents: 1000,
              delivery_time_minutes: 40,
            },
          },
          goods: goods(draft),
          charge: {
            kind: 'delivery',
            computed_total_cents: AMOUNT + 350,
            exceeds_limits: false,
            minimum_order_shortfall_cents: 0,
          },
        }
      : {
          open: true,
          order_type: draft.order_type,
          goods: goods(draft),
          charge: { kind: 'collect', computed_total_cents: AMOUNT, exceeds_limits: false },
        };
  const preview = OrderPreviewResponseSchema.parse({
    quote,
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    manual_total: null,
    time: TIME,
  });
  return { status: 'ok', preview };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly createCalls: CreateOrderBody[];
}

function fakeApi(create?: () => CreateOrderOutcome): FakeApi {
  const createCalls: CreateOrderBody[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: PLACES.places, incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(draft) {
      return answer(draft);
    },
    async createOrder(body) {
      createCalls.push(body);
      return create === undefined
        ? { status: 'created', orderId: ORDER_ID, orderNumber: '0042' }
        : create();
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return { api, createCalls };
}

function DraftHolder({
  api,
  initialDraft,
  connection,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection: ConnectionStatus;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  return (
    <NewOrderPage
      api={api}
      draft={draft}
      connection={connection}
      timezone="Europe/Berlin"
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        commit(next);
        return true;
      }}
      onDraftUpdate={(id, update) => {
        const current = draftRef.current;
        if (current.id !== id) return;
        const next = update(current);
        if (next !== current) commit(next);
      }}
      onBeginSend={(id, expected, sending) => {
        if (draftRef.current.id !== id || draftRef.current !== expected) return false;
        commit(sending);
        return true;
      }}
      previewDelayMs={DELAY_MS}
      onSessionExpired={() => undefined}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
}

async function open(fake: FakeApi, draft: OrderDraft) {
  const view = render(<DraftHolder api={fake.api} initialDraft={draft} connection="online" />);
  await settle();
  return {
    async setConnection(next: ConnectionStatus) {
      view.rerender(<DraftHolder api={fake.api} initialDraft={draft} connection={next} />);
      await settle();
    },
  };
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function pickupDraft(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  return draft;
}

function deliveryDraft(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  draft = ok(setPlace(draft, altdorf()));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  draft = ok(setAddressField(draft, 'floor', '2'));
  // Mit Straße gehört die Antwort auf „Adresse merken?“ dazu (FA-05 T3).
  draft = ok(setRemember(draft, 'no'));
  return setStep(draft, 'customer');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function ticketHeading(): HTMLElement {
  return within(ticket()).getByRole('heading', { level: 2, name: 'Bestellzettel' });
}

describe('NewOrderPage: Fokusziele ohne anderen Weg dorthin', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('eine Ablehnung am Stockwerk führt den Fokus ins Stockwerk', async () => {
    const fake = fakeApi(() => ({
      status: 'rejected',
      error: 'invalid_input',
      paths: ['delivery_address.floor'],
    }));
    await open(fake, deliveryDraft());

    fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
    await settle();

    expect(fake.createCalls).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /^Stockwerk/ }));
  });

  it('schließt „Gesamtpreis ändern“ offline ohne Summen-Knopf, steht der Fokus auf der Überschrift des Zettels', async () => {
    const view = await open(fakeApi(), pickupDraft());
    fireEvent.click(within(ticket()).getByRole('button', { name: /Gesamtpreis ändern$/ }));
    await settle();
    expect(screen.getByRole('dialog')).toBeTruthy();

    await view.setConnection('offline');
    expect(within(ticket()).queryByRole('button', { name: /Gesamtpreis ändern$/ })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(ticketHeading());
  });
});
