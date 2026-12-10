import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type OrderDetail,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { GetOrderDetailResult } from '../api/orders';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  chooseWhen,
  createDraft,
  setCustomerField,
  setPreorderField,
  setStep,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import {
  itemTotalsFor,
  LINE_WITHOUT_REMOVALS,
  POSITION_WITHOUT_REMOVALS,
} from './preview-fixtures.test-support';

// Seite „Neue Bestellung“: was beim Senden geschieht — welche Ansage auf „Bestellung anlegen“,
// „Trotzdem anlegen“ und „Erneut versuchen“ folgt, wohin der Fokus geht, welcher Schlüssel hinausgeht
// (je Entwurf und Versuch: derselbe nach unklarem Ausgang, ein neuer nach Ablehnung oder neuem Entwurf),
// dass ein Doppeltipp im selben Takt genau eine Anfrage auslöst und was ein Tipp auf den gesperrten Knopf
// je Grund ansagt und wohin er führt. Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000005a1';
const NEXT_DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000005a2';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000005f1';

const PIZZA_CAT = '0f6f0f6f-0f6f-4f6f-8f6f-0000000005c1';
const PASTA_CAT = '0f6f0f6f-0f6f-4f6f-8f6f-0000000005c2';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000005d1';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-0000000005e1';
const PASTA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000005d2';
const PASTA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-0000000005e2';
const NOODLE = '0c9c0c9c-0c9c-4c9c-8c9c-0000000005b1';

const FUNGHI = 'Pizza Funghi Sendetest (erfunden)';
const PASTA = 'Pasta Sendetest (erfunden)';
const NAME = 'Testkundin Senden (erfunden)';
const PHONE = '+49 30 23125 551';

const CREATING_TEXT = 'Bestellung wird angelegt …';
const CREATING_AGAIN_TEXT = 'Bestellung wird erneut angelegt …';
const STALE_TEXT = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal „Bestellung anlegen“.';
const NO_ITEMS_TEXT = 'Noch kein Artikel auf dem Zettel.';
const DATE_BLOCK_TEXT = 'Erst das Datum wählen.';
const CLOCK_BLOCK_TEXT = 'Erst die Uhrzeit wählen.';
const CHOICE_BLOCK_TEXT = `Erst wählen: Nudelsorte bei ${PASTA}.`;

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_CAT,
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
    {
      id: PASTA_CAT,
      name: 'Pasta',
      items: [
        {
          id: PASTA_ID,
          name: PASTA,
          item_number: '9',
          available: true,
          variants: [{ id: PASTA_ONLY, name: 'Standard', price_cents: 990 }],
          options: [],
          ingredients: [],
          choice_groups: [
            {
              id: NOODLE,
              name: 'Nudelsorte',
              choices: [
                {
                  id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000005a1',
                  name: 'Spaghetti',
                  surcharge_cents: 0,
                },
              ],
            },
          ],
        },
      ],
    },
  ],
  incomplete: [],
});

// Angenommene Rechnung zum gefragten Zettel; die Zahlen sind frei gewählt.
function acceptedPreview(draft: OrderQuoteDraft): PreviewOrderResult {
  const orderType = draft.order_type === 'takeaway' ? 'takeaway' : 'pickup';
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: orderType,
      goods: {
        ok: true,
        lines: draft.items.map((item, index) => ({
          item_name: `Position ${index + 1} (erfunden)`,
          item_number: null,
          variant_name: null,
          quantity: item.quantity,
          unit_price_cents: 100,
          tax_rate: 'reduced',
          piece_total_cents: 100,
          line_total_cents: 100 * item.quantity,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
        subtotal_cents: 1400,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: 1400, exceeds_limits: false },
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

function detail(): OrderDetail {
  return OrderDetailSchema.parse({
    id: ORDER_ID,
    order_number: '0551',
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
    subtotal_cents: 1400,
    total_cents: 1400,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '23',
        item_name: FUNGHI,
        variant_name: 'groß',
        unit_price_cents: 1400,
        line_total_cents: 1400,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: null,
    delivery: null,
    ended_at: null,
    reason_code: null,
  });
}

const CREATED: CreateOrderOutcome = { status: 'created', orderId: ORDER_ID, orderNumber: '0551' };

interface FakeApi {
  readonly api: NewOrderApi;
  readonly createCalls: CreateOrderBody[];
}

function fakeApi(
  create: (
    body: CreateOrderBody,
    call: number,
  ) => CreateOrderOutcome | Promise<CreateOrderOutcome> = () => CREATED,
): FakeApi {
  const createCalls: CreateOrderBody[] = [];
  const api: NewOrderApi = {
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
    async previewOrder(draft) {
      return acceptedPreview(draft);
    },
    async createOrder(body) {
      createCalls.push(body);
      return create(body, createCalls.length);
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'ok', order: detail() };
    },
  };
  return { api, createCalls };
}

function deferred<T>(): { readonly promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

// Hält den Entwurf wie die Hülle; „Nächste Bestellung“ beginnt einen neuen Entwurf mit eigener ID.
function DraftHolder({
  api,
  initialDraft,
  refuseBeginSend,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly refuseBeginSend: boolean;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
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
        if (refuseBeginSend) return false;
        if (draftRef.current.id !== id || draftRef.current !== expected) return false;
        commit(sending);
        return true;
      }}
      previewDelayMs={DELAY_MS}
      onSessionExpired={vi.fn()}
      onNewOrder={() => commit(createDraft(NEXT_DRAFT_ID, 'pickup'))}
      onShowOverview={vi.fn()}
      onDiscard={vi.fn()}
    />
  );
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`Entwurf nicht änderbar: ${edit.reason}`);
  return edit.draft;
}

// Abholung mit Funghi im Schritt „Kunde“; Name und Rufnummer nach Wunsch.
function pickupDraft(opts: { readonly name?: string; readonly id?: string } = {}): OrderDraft {
  let draft = ok(addItem(createDraft(opts.id ?? DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  if (opts.name !== '') draft = ok(setCustomerField(draft, 'name', opts.name ?? NAME));
  return setStep(draft, 'customer');
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderView(
  fake: FakeApi,
  initialDraft: OrderDraft,
  opts: { readonly refuseBeginSend?: boolean } = {},
): Promise<void> {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={initialDraft}
      refuseBeginSend={opts.refuseBeginSend ?? false}
    />,
  );
  await advance();
  await advance(DELAY_MS);
}

function createButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function retryButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Erneut versuchen' });
}

function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

// Was die Status-Regionen gerade ansagen.
function announced(): string[] {
  return screen.getAllByRole('status').map((region) => region.textContent ?? '');
}

function keysOf(calls: readonly CreateOrderBody[]): string[] {
  return calls.map((body) => body.idempotency_key);
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('NewOrderPage senden: Ansage, Fokus und Schlüssel', () => {
  it('sagt nach „Bestellung anlegen“ „Bestellung wird angelegt …“ an und schickt den Schlüssel aus Entwurf und Versuch', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi(() => pending.promise);
    await renderView(fake, pickupDraft());

    fireEvent.click(createButton());
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]?.idempotency_key).toBe(`${DRAFT_ID}.1`);
    expect(fake.createCalls[0]).toEqual({
      idempotency_key: `${DRAFT_ID}.1`,
      items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
      order_type: 'pickup',
    });
    expect(announced()).toContain(CREATING_TEXT);
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('schließt nach „Trotzdem anlegen“ das Blatt, sagt „Bestellung wird angelegt …“ an und setzt den Fokus auf „Bestellung anlegen“', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi(() => pending.promise);
    await renderView(fake, pickupDraft({ name: '' }));

    fireEvent.click(createButton());
    await advance();
    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(fake.createCalls).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
    expect(fake.createCalls[0]).not.toHaveProperty('contact_name');
    expect(fake.createCalls[0]).not.toHaveProperty('waive_minimum_order');
    expect(announced()).toContain(CREATING_TEXT);
    expect(document.activeElement).toBe(createButton());
  });

  it('sagt nach „Erneut versuchen“ „Bestellung wird erneut angelegt …“ an, Fokus auf „Bestellung anlegen“, derselbe Body mit demselben Schlüssel', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi((_body, call) => (call === 1 ? { status: 'unclear' } : pending.promise));
    await renderView(fake, pickupDraft());

    fireEvent.click(createButton());
    await advance();
    expect(document.activeElement).toBe(retryButton());

    fireEvent.click(retryButton());
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toEqual(fake.createCalls[0]);
    expect(keysOf(fake.createCalls)).toEqual([`${DRAFT_ID}.1`, `${DRAFT_ID}.1`]);
    expect(announced()).toContain(CREATING_AGAIN_TEXT);
    expect(document.activeElement).toBe(createButton());
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('schickt nach einer sicheren Ablehnung einen neuen Schlüssel, danach bei unklarem Ausgang wieder denselben', async () => {
    const fake = fakeApi((_body, call) =>
      call === 1
        ? { status: 'rejected', error: 'unknown', paths: [] }
        : call === 2
          ? { status: 'unclear' }
          : CREATED,
    );
    await renderView(fake, pickupDraft());

    fireEvent.click(createButton());
    await advance();
    fireEvent.click(createButton());
    await advance();
    fireEvent.click(retryButton());
    await advance();

    expect(keysOf(fake.createCalls)).toEqual([`${DRAFT_ID}.1`, `${DRAFT_ID}.2`, `${DRAFT_ID}.2`]);
    expect(fake.createCalls[2]).toEqual(fake.createCalls[1]);
  });

  it('schickt nach „Nächste Bestellung“ mit dem neuen Entwurf einen neuen Schlüssel', async () => {
    const fake = fakeApi();
    await renderView(fake, pickupDraft());

    fireEvent.click(createButton());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Nächste Bestellung' }));
    await advance();
    const funghi = new RegExp(`^23 ${FUNGHI.replace(/[()]/g, '\\$&')}, groß `);
    fireEvent.click(screen.getByRole('button', { name: funghi }));
    await advance(DELAY_MS);
    fireEvent.change(screen.getByRole('textbox', { name: /^Rufnummer/ }), {
      target: { value: PHONE },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    fireEvent.change(screen.getByRole('textbox', { name: /^Name/ }), { target: { value: NAME } });
    await advance();
    fireEvent.click(createButton());
    await advance();

    expect(keysOf(fake.createCalls)).toEqual([`${DRAFT_ID}.1`, `${NEXT_DRAFT_ID}.1`]);
  });

  it('zeigt und sagt an, wenn das Senden nicht beginnen darf, weil sich die Eingabe geändert hat; nichts geht hinaus', async () => {
    const fake = fakeApi();
    await renderView(fake, pickupDraft(), { refuseBeginSend: true });

    fireEvent.click(createButton());
    await advance();

    expect(fake.createCalls).toHaveLength(0);
    expect(screen.getAllByText(STALE_TEXT).length).toBeGreaterThan(0);
    expect(announced()).toContain(STALE_TEXT);
  });
});

describe('NewOrderPage senden: Doppeltipp', () => {
  it('zwei Tipps im selben Takt auf „Bestellung anlegen“: genau eine Anfrage, kein Hinweis auf eine geänderte Eingabe', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi(() => pending.promise);
    await renderView(fake, pickupDraft());

    const create = createButton();
    act(() => {
      fireEvent.click(create);
      fireEvent.click(create);
    });
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(screen.queryAllByText(STALE_TEXT)).toHaveLength(0);
    expect(announced()).toContain(CREATING_TEXT);
  });

  it('zwei Tipps im selben Takt auf „Erneut versuchen“: genau eine weitere Anfrage', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi((_body, call) => (call === 1 ? { status: 'unclear' } : pending.promise));
    await renderView(fake, pickupDraft());
    fireEvent.click(createButton());
    await advance();

    const retry = retryButton();
    act(() => {
      fireEvent.click(retry);
      fireEvent.click(retry);
    });
    await advance();

    expect(fake.createCalls).toHaveLength(2);
    expect(screen.queryAllByText(STALE_TEXT)).toHaveLength(0);
  });

  it('zwei Tipps im selben Takt auf „Trotzdem anlegen“: genau eine Anfrage', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi(() => pending.promise);
    await renderView(fake, pickupDraft({ name: '' }));
    fireEvent.click(createButton());
    await advance();

    const confirm = screen.getByRole('button', { name: 'Trotzdem anlegen' });
    act(() => {
      fireEvent.click(confirm);
      fireEvent.click(confirm);
    });
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryAllByText(STALE_TEXT)).toHaveLength(0);
  });

  it('ein Tipp während des Sendens öffnet kein Blatt und schickt nichts, auch wenn der Name fehlt', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi(() => pending.promise);
    await renderView(fake, pickupDraft({ name: '' }));
    fireEvent.click(createButton());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Trotzdem anlegen' }));
    await advance();

    fireEvent.click(createButton());
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(1);
  });
});

describe('NewOrderPage senden: Tipp auf den gesperrten Knopf', () => {
  it('ohne Artikel: Grund am Knopf, die Ansage nennt ihn, der Fokus bleibt, nichts geht hinaus', async () => {
    const fake = fakeApi();
    let draft = ok(setCustomerField(createDraft(DRAFT_ID, 'pickup'), 'name', NAME));
    draft = setStep(draft, 'customer');
    await renderView(fake, draft);

    const create = createButton();
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(create)).toBe(NO_ITEMS_TEXT);
    create.focus();
    fireEvent.click(create);
    await advance();

    expect(announced()).toContain(NO_ITEMS_TEXT);
    expect(document.activeElement).toBe(create);
    expect(fake.createCalls).toHaveLength(0);
  });

  it('offene Wahl: Grund am Knopf, die Ansage nennt ihn, nichts geht hinaus', async () => {
    const fake = fakeApi();
    let draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), PASTA_ID, PASTA_ONLY, true));
    draft = ok(setCustomerField(draft, 'name', NAME));
    draft = setStep(draft, 'customer');
    await renderView(fake, draft);

    const create = createButton();
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(create)).toBe(CHOICE_BLOCK_TEXT);
    fireEvent.click(create);
    await advance();

    expect(announced()).toContain(CHOICE_BLOCK_TEXT);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fake.createCalls).toHaveLength(0);
  });

  it('Vorbestellung ohne Datum: Grund am Knopf, die Ansage nennt ihn, der Fokus geht ins Datum', async () => {
    const fake = fakeApi();
    let draft = ok(chooseWhen(pickupDraft(), 'preorder', '2026-10-06'));
    draft = ok(setPreorderField(draft, 'date', ''));
    await renderView(fake, draft);

    const create = createButton();
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(create)).toBe(DATE_BLOCK_TEXT);
    fireEvent.click(create);
    await advance();

    expect(announced()).toContain(DATE_BLOCK_TEXT);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Datum/));
    expect(fake.createCalls).toHaveLength(0);
  });

  it('Vorbestellung ohne Uhrzeit: Grund am Knopf, die Ansage nennt ihn, der Fokus geht in die Uhrzeit', async () => {
    const fake = fakeApi();
    const draft = ok(chooseWhen(pickupDraft(), 'preorder', '2026-10-06'));
    await renderView(fake, draft);

    const create = createButton();
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(create)).toBe(CLOCK_BLOCK_TEXT);
    fireEvent.click(create);
    await advance();

    expect(announced()).toContain(CLOCK_BLOCK_TEXT);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Uhrzeit/));
    expect(fake.createCalls).toHaveLength(0);
  });
});
