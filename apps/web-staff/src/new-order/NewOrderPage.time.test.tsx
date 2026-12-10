import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CreateOrderBodySchema,
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type DeliveryPlace,
  type OrderDetail,
  type OrderingMenu,
  type OrderQuoteDraft,
  type OrderTimeChoice,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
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

// Zeit in der Bestellung von Hand (Prototyp annahme-bestellung, `timeBox`; FA-05 Schritt 5, 1c, T7, T11, T18). Das
// Raster und die Vorauswahl kommen vom Server, die Annahme wählt nur. Frei tippen lässt sich keine Dauer. Die Uhr
// ist gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000e1';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000e2';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ZONE_ID = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const FUNGHI = 'Pizza Funghi (erfunden)';
const NAME = 'Testkundin Zeit (erfunden)';
const PHONE = '+49 30 23125 321';

// Mittwoch 2026-11-04, 19:42 in Berlin (UTC+1).
const NOW = '2026-11-04T18:42:00.000Z';
const TODAY = '2026-11-04';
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

function priced(draft: OrderQuoteDraft) {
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

const DELIVERY_RASTER = [15, 30, 45, 60, 75, 90, 105, 120];
const PICKUP_RASTER = [10, 20, 30, 40, 50, 60];
const HOURS = [{ open: '17:00', close: '22:00' }];
const OPEN_NOW = { open: true } as const;
const CLOSED_NOW = { open: false, reopens_at: '2026-11-04T16:00:00.000Z' } as const;

// Wie der Server: Die Wunschzeit entscheidet die Oeffnung der Rechnung; die Oeffnung jetzt steht daneben.
function requestedStateOf(draft: OrderQuoteDraft): OrderTimeChoice['requested'] {
  const requested = draft.requested_time;
  if (requested === undefined) return null;
  if (requested.date < TODAY) return { state: 'past', field: 'date', server_time: NOW };
  if (requested.date === '2026-11-09') return { state: 'rest_day', reason: 'ruhetag' };
  if (requested.time === null) return { state: 'time_missing', hours: HOURS };
  if (requested.date === TODAY && requested.time <= '19:42') {
    return { state: 'past', field: 'time', server_time: NOW };
  }
  if (requested.time < '17:00' || requested.time >= '22:00') {
    return { state: 'closed', hours: HOURS };
  }
  const hour = Number(requested.time.slice(0, 2)) - 1;
  return {
    state: 'ok',
    window: HOURS[0] ?? { open: '', close: '' },
    due_at: `${requested.date}T${String(hour).padStart(2, '0')}:${requested.time.slice(3)}:00.000Z`,
    business_date: requested.date,
  };
}

function answer(
  draft: OrderQuoteDraft,
  now: OrderTimeChoice['now'] = OPEN_NOW,
  zoneMinutes: number | null = 30,
  pickupMinutes: number | null = 20,
): PreviewOrderResult {
  const delivery = draft.order_type === 'delivery';
  const known = delivery && draft.delivery_address !== undefined;
  const requested = requestedStateOf(draft);
  const closedQuote =
    requested === null ? !now.open : requested.state === 'closed' || requested.state === 'rest_day';
  const verdict = closedQuote
    ? { ok: false, error: 'closed' }
    : requested?.state === 'past'
      ? { ok: false, error: 'requested_time_past' }
      : known || !delivery
        ? requested?.state === 'time_missing'
          ? { ok: false, incomplete: 'requested_time_missing' }
          : { ok: true }
        : { ok: false, incomplete: 'delivery_place_missing' };
  const open = closedQuote
    ? { open: false, reopens_at: now.open ? null : now.reopens_at }
    : { open: true };
  const quote = !delivery
    ? {
        ...open,
        order_type: draft.order_type,
        goods: priced(draft),
        charge: { kind: 'collect', computed_total_cents: AMOUNT, exceeds_limits: false },
      }
    : closedQuote
      ? { ...open, order_type: 'delivery', goods: priced(draft), charge: null }
      : !known
        ? {
            ...open,
            order_type: 'delivery',
            delivery: { awaiting_place: true },
            goods: priced(draft),
            charge: null,
          }
        : {
            ...open,
            order_type: 'delivery',
            delivery: {
              ok: true,
              terms: {
                zone_id: ZONE_ID,
                zone_name: 'Zone Nord (erfunden)',
                delivery_fee_cents: 350,
                min_order_cents: 1000,
                delivery_time_minutes: zoneMinutes,
              },
            },
            goods: priced(draft),
            charge: {
              kind: 'delivery',
              computed_total_cents: AMOUNT + 350,
              exceeds_limits: false,
              minimum_order_shortfall_cents: 0,
            },
          };
  return {
    status: 'ok',
    preview: OrderPreviewResponseSchema.parse({
      quote,
      verdict,
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      manual_total: null,
      time: {
        now,
        raster_minutes: delivery ? DELIVERY_RASTER : PICKUP_RASTER,
        preselected_minutes: !delivery
          ? pickupMinutes
          : known && !closedQuote && zoneMinutes !== null && DELIVERY_RASTER.includes(zoneMinutes)
            ? zoneMinutes
            : null,
        requested,
      },
    }),
  };
}

function detail(extra: Partial<OrderDetail>): OrderDetail {
  return {
    id: ORDER_ID,
    order_number: '0042',
    order_type: 'pickup',
    status: 'received',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: false,
    confirmed_minutes: null,
    quoted_minutes: null,
    current_revision: 1,
    business_date: TODAY,
    received_at: NOW,
    due_at: null,
    subtotal_cents: AMOUNT,
    total_cents: AMOUNT,
    manual_total: null,
    combo_groups: [],
    positions: [],
    customer: null,
    delivery: null,
    delivery_address_pending: false,
    ended_at: null,
    reason_code: null,
    ...extra,
  };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
}

function fakeApi(
  opts: {
    readonly preview?: (draft: OrderQuoteDraft) => PreviewOrderResult;
    readonly create?: () => CreateOrderOutcome;
    readonly order?: OrderDetail;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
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
      previewCalls.push(draft);
      return opts.preview === undefined ? answer(draft) : opts.preview(draft);
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined
        ? { status: 'created', orderId: ORDER_ID, orderNumber: '0042' }
        : opts.create();
    },
    async getOrderDetail() {
      return opts.order === undefined
        ? { status: 'not_found' }
        : { status: 'ok', order: opts.order };
    },
  };
  return { api, previewCalls, createCalls };
}

function DraftHolder({
  api,
  initialDraft,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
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

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function customerDraft(type: OrderDraft['orderType'], place = false): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, type), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  if (type !== 'takeaway') draft = ok(setCustomerField(draft, 'phone', PHONE));
  if (type === 'delivery') {
    draft = ok(setAddressField(draft, 'street', 'Teststraße'));
    draft = ok(setAddressField(draft, 'houseNumber', '7'));
    // Mit Straße gehört die Antwort auf „Adresse merken?“ dazu (FA-05 T3).
    draft = ok(setRemember(draft, 'no'));
    if (place) draft = ok(setPlace(draft, altdorf()));
  }
  return setStep(draft, 'customer');
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
}

function timeGroup(): HTMLElement {
  const heading = screen.getByRole('heading', {
    name: /^(Lieferzeit|Abholzeit|Fertig in|Fertig um)$/,
  });
  const section = heading.closest('section');
  if (section === null) throw new Error('test setup: Zeit-Abschnitt');
  return section;
}

function pressed(name: string | RegExp): HTMLElement {
  return within(timeGroup()).getByRole('button', { name, pressed: true });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

async function tap(name: string | RegExp): Promise<void> {
  fireEvent.click(within(timeGroup()).getByRole('button', { name }));
  await act(async () => {});
}

describe('NewOrderPage — time', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  async function open(type: OrderDraft['orderType'], api: NewOrderApi, place = false) {
    render(<DraftHolder api={api} initialDraft={customerDraft(type, place)} />);
    await settle();
  }

  describe('a duration from the raster', () => {
    it('shows the raster of the server and preselects the value of the zone (FA-05-T18)', async () => {
      await open('delivery', fakeApi().api, true);
      expect(screen.getByRole('heading', { name: 'Lieferzeit' })).toBeTruthy();
      expect(pressed(/^Dauer/)).toBeTruthy();
      expect(pressed('30 Min')).toBeTruthy();
      for (const label of ['15 Min', '45 Min', '1 Std', '1:15', '1:30', '1:45', '2 Std']) {
        expect(
          within(timeGroup()).getByRole('button', { name: label, pressed: false }),
        ).toBeTruthy();
      }
      expect(within(timeGroup()).getByText(/Vorausgewählt: 30 Min aus Zone Nord/)).toBeTruthy();
      expect(within(ticket()).getByText('Lieferzeit 30 Min')).toBeTruthy();
    });

    it('offers no free text: there is no field to type a duration into (FA-05-T11)', async () => {
      await open('delivery', fakeApi().api, true);
      expect(within(timeGroup()).queryByRole('textbox')).toBeNull();
      expect(within(timeGroup()).queryByRole('spinbutton')).toBeNull();
    });

    it('waits for the place: the value of the zone comes with it', async () => {
      await open('delivery', fakeApi().api);
      expect(within(timeGroup()).getByText('Der Wert kommt mit der Zone.')).toBeTruthy();
      expect(
        within(timeGroup()).queryByRole('button', { name: /Min|Std/, pressed: true }),
      ).toBeNull();
    });

    it('sends the preselected value when nothing else is chosen', async () => {
      const fake = fakeApi();
      await open('delivery', fake.api, true);
      fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
      await settle();
      expect(fake.createCalls[0]).toMatchObject({ confirmed_minutes: 30 });
      expect(CreateOrderBodySchema.safeParse(fake.createCalls[0]).success).toBe(true);
    });

    it('sends the value the staff switched to and shows it on the ticket', async () => {
      const fake = fakeApi();
      await open('delivery', fake.api, true);
      await tap('45 Min');
      expect(pressed('45 Min')).toBeTruthy();
      expect(within(ticket()).getByText('Lieferzeit 45 Min')).toBeTruthy();
      fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
      await settle();
      expect(fake.createCalls[0]).toMatchObject({ confirmed_minutes: 45 });
    });

    it('a new draft preselects the zone again: an earlier switch does not stick', async () => {
      const first = render(
        <DraftHolder api={fakeApi().api} initialDraft={customerDraft('delivery', true)} />,
      );
      await settle();
      await tap('45 Min');
      first.unmount();
      await open('delivery', fakeApi().api, true);
      expect(pressed('30 Min')).toBeTruthy();
    });

    it('does not guess when the zone has no value on the raster', async () => {
      const fake = fakeApi({ preview: (draft) => answer(draft, OPEN_NOW, 40) });
      await open('delivery', fake.api, true);
      expect(
        within(timeGroup()).queryByRole('button', { name: /Min|Std/, pressed: true }),
      ).toBeNull();
      expect(within(timeGroup()).getByText('Zeit wählen.')).toBeTruthy();
      fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
      await settle();
      expect(fake.createCalls[0]).not.toHaveProperty('confirmed_minutes');
    });

    it('pickup offers the pickup raster under its own title and preselects the value of the restaurant', async () => {
      const fake = fakeApi();
      await open('pickup', fake.api);
      expect(screen.getByRole('heading', { name: 'Abholzeit' })).toBeTruthy();
      expect(pressed('20 Min')).toBeTruthy();
      expect(within(timeGroup()).getByText('Vorausgewählt: 20 Min.')).toBeTruthy();
      expect(within(timeGroup()).queryByRole('button', { name: '15 Min' })).toBeNull();
      expect(within(ticket()).getByText('Abholung in 20 Min')).toBeTruthy();
      fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
      await settle();
      expect(fake.createCalls[0]).toMatchObject({ confirmed_minutes: 20 });
    });

    it('asks for a choice when the pickup value is not on the raster', async () => {
      await open('pickup', fakeApi({ preview: (draft) => answer(draft, OPEN_NOW, 30, null) }).api);
      expect(
        within(timeGroup()).queryByRole('button', { name: /Min|Std/, pressed: true }),
      ).toBeNull();
      expect(within(timeGroup()).getByText('Zeit wählen.')).toBeTruthy();
    });

    it('takeaway says „Fertig in“ and preselects the same value (FA-05 Schritt 5)', async () => {
      await open('takeaway', fakeApi().api);
      expect(screen.getByRole('heading', { name: 'Fertig in' })).toBeTruthy();
      expect(pressed('20 Min')).toBeTruthy();
      await tap('10 Min');
      expect(within(ticket()).getByText('Fertig in 10 Min')).toBeTruthy();
    });
  });

  describe('a pre-order', () => {
    async function preorder(
      fake: FakeApi,
      type: OrderDraft['orderType'] = 'pickup',
      place = false,
    ) {
      await open(type, fake.api, place);
      await tap(/Vorbestellung/);
      await settle();
    }

    function clockField(): HTMLElement {
      return within(timeGroup()).getByLabelText('Uhrzeit');
    }

    function dateField(): HTMLElement {
      return within(timeGroup()).getByLabelText('Datum');
    }

    async function setClock(value: string): Promise<void> {
      fireEvent.change(clockField(), { target: { value } });
      await settle();
    }

    async function setDate(value: string): Promise<void> {
      fireEvent.change(dateField(), { target: { value } });
      await settle();
    }

    function createButton(): HTMLElement {
      return within(ticket()).getByRole('button', { name: /Bestellung anlegen/ });
    }

    it('shows two fields, the date on today and the time empty, without any time buttons', async () => {
      const fake = fakeApi();
      await preorder(fake);
      expect(dateField()).toHaveProperty('type', 'date');
      expect(dateField()).toHaveProperty('value', TODAY);
      expect(clockField()).toHaveProperty('type', 'time');
      expect(clockField()).toHaveProperty('value', '');
      expect(within(timeGroup()).queryByRole('button', { name: /Min|Std/ })).toBeNull();
      expect(fake.previewCalls.at(-1)).toMatchObject({
        requested_time: { date: TODAY, time: null },
      });
    });

    it('names the hours and blocks creating with a reason until the time is there', async () => {
      await preorder(fakeApi());
      expect(within(timeGroup()).getByText(/Geöffnet von 17:00 bis 22:00/)).toBeTruthy();
      const button = createButton();
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(within(ticket()).getByText('Erst die Uhrzeit wählen.')).toBeTruthy();
      expect(
        within(ticket()).getByText(/Vorbestellung: Heute, Mi 4\.11\. · Uhrzeit fehlt/),
      ).toBeTruthy();
    });

    it('a tap on the blocked button leads to the time field and sends nothing', async () => {
      const fake = fakeApi();
      await preorder(fake);
      fireEvent.click(createButton());
      await settle();
      expect(fake.createCalls).toEqual([]);
      expect(document.activeElement).toBe(clockField());
    });

    it('says when the restaurant is closed at that time, with the hours (FA-05 1c)', async () => {
      const fake = fakeApi();
      await preorder(fake);
      await setClock('23:00');
      expect(within(timeGroup()).getByText('Um 23:00 geschlossen')).toBeTruthy();
      expect(clockField().getAttribute('aria-invalid')).toBe('true');
      expect(createButton().getAttribute('aria-disabled')).toBe('true');
      expect(
        within(ticket()).getByText('Um 23:00 geschlossen. Geöffnet von 17:00 bis 22:00.'),
      ).toBeTruthy();
      fireEvent.click(createButton());
      await settle();
      expect(fake.createCalls).toEqual([]);
    });

    it('says a time is over and names the clock of the server', async () => {
      await preorder(fakeApi());
      await setClock('19:00');
      expect(within(timeGroup()).getByText('19:00 ist schon vorbei')).toBeTruthy();
      expect(within(timeGroup()).getByText('Jetzt ist es 19:42.')).toBeTruthy();
    });

    it('names a day without hours', async () => {
      await preorder(fakeApi());
      await setDate('2026-11-09');
      expect(within(timeGroup()).getByText('Mo 9.11.: Ruhetag')).toBeTruthy();
      expect(dateField().getAttribute('aria-invalid')).toBe('true');
    });

    it('creates with date and time and marks the fine state', async () => {
      const fake = fakeApi({
        order: detail({ is_preorder: true, due_at: '2026-11-05T18:00:00.000Z' }),
      });
      await preorder(fake);
      await setDate('2026-11-05');
      await setClock('19:00');
      expect(within(timeGroup()).getByText('Morgen, Do 5.11. · 19:00')).toBeTruthy();
      expect(within(timeGroup()).getByText('Geöffnet von 17:00 bis 22:00')).toBeTruthy();
      expect(createButton().getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(createButton());
      await settle();
      expect(fake.createCalls[0]).toMatchObject({
        requested_time: { date: '2026-11-05', time: '19:00' },
      });
      expect(fake.createCalls[0]).not.toHaveProperty('confirmed_minutes');
      expect(CreateOrderBodySchema.safeParse(fake.createCalls[0]).success).toBe(true);
      // Die Bestätigung nennt den Tag und die Marke aus der gelesenen Bestellung.
      expect(screen.getByText('Morgen, Do 5.11. · 19:00')).toBeTruthy();
      expect(screen.getByText('Vorbestellung')).toBeTruthy();
    });

    it('a rejection by the server stands beside the fields until they change', async () => {
      const fake = fakeApi({
        create: () => ({ status: 'rejected', error: 'requested_time_past', paths: [] }),
      });
      await preorder(fake);
      await setClock('20:00');
      fireEvent.click(createButton());
      await settle();
      expect(screen.getByText(/Nicht angelegt: die Wunschzeit ist schon vorbei/)).toBeTruthy();
      await setClock('21:00');
      expect(screen.queryByText(/Nicht angelegt/)).toBeNull();
    });

    it('a requested time in a closed day says to change the date or the time (Q50)', async () => {
      const fake = fakeApi({
        create: () => ({ status: 'rejected', error: 'day_closed', paths: [] }),
      });
      await preorder(fake);
      await setClock('20:00');
      fireEvent.click(createButton());
      await settle();
      expect(
        screen.getByText(
          /Nicht angelegt: der Tag der Wunschzeit ist schon abgeschlossen\. Datum oder Uhrzeit ändern, dann erneut anlegen\./,
        ),
      ).toBeTruthy();
    });

    it('takeaway says „Fertig um“', async () => {
      await preorder(fakeApi(), 'takeaway');
      expect(screen.getByRole('heading', { name: 'Fertig um' })).toBeTruthy();
    });
  });

  describe('while the restaurant is closed right now', () => {
    const closed = () => fakeApi({ preview: (draft) => answer(draft, CLOSED_NOW) });

    it('preselects the pre-order and still names when it opens', async () => {
      const fake = closed();
      await open('pickup', fake.api);
      expect(pressed(/Vorbestellung/)).toBeTruthy();
      expect(screen.getByText(/Bis dahin geht nur eine Vorbestellung/)).toBeTruthy();
      expect(fake.previewCalls.at(-1)).toMatchObject({
        requested_time: { date: TODAY, time: null },
      });
    });

    it('creates a pre-order within the opening hours', async () => {
      const fake = closed();
      await open('pickup', fake.api);
      fireEvent.change(within(timeGroup()).getByLabelText('Uhrzeit'), {
        target: { value: '20:00' },
      });
      await settle();
      const button = within(ticket()).getByRole('button', { name: /Bestellung anlegen/ });
      expect(button.getAttribute('aria-disabled')).toBeNull();
      fireEvent.click(button);
      await settle();
      expect(fake.createCalls[0]).toMatchObject({ requested_time: { date: TODAY, time: '20:00' } });
    });

    it('does not create an immediate order: back on duration it says closed', async () => {
      const fake = closed();
      await open('pickup', fake.api);
      await tap(/^Dauer/);
      await settle();
      expect(within(timeGroup()).getByText('Jetzt geschlossen')).toBeTruthy();
      expect(within(timeGroup()).queryByRole('button', { name: /Min|Std/ })).toBeNull();
      const button = within(ticket()).getByRole('button', { name: /Bestellung anlegen/ });
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(
        within(ticket()).getByText(/Geschlossen: das Restaurant öffnet heute um 17:00\./),
      ).toBeTruthy();
      fireEvent.click(button);
      await settle();
      expect(fake.createCalls).toEqual([]);
    });

    it('keeps the fee of a delivery on a pre-order', async () => {
      const fake = closed();
      await open('delivery', fake.api, true);
      fireEvent.change(within(timeGroup()).getByLabelText('Uhrzeit'), {
        target: { value: '20:00' },
      });
      await settle();
      expect(within(ticket()).getByText(/Liefergebühr Zone Nord/)).toBeTruthy();
    });
  });

  describe('after creating', () => {
    it('reads the duration back from the order', async () => {
      const fake = fakeApi({
        order: detail({ confirmed_minutes: 20, due_at: '2026-11-04T19:02:00.000Z' }),
      });
      await open('pickup', fake.api);
      await tap('20 Min');
      fireEvent.click(within(ticket()).getByRole('button', { name: /Bestellung anlegen/ }));
      await settle();
      expect(screen.getByText(/Abholung in 20 Min/)).toBeTruthy();
    });
  });
});
