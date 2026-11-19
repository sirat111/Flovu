import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type OrderingMenu,
  type OrderQuoteDraft,
  type OrderTimeChoice,
} from '@fluvo/schemas';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  setCustomerField,
  setStep,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Wohin der Fokus nach einer Handlung geht, und dass die Ansage zur selben Handlung dabei in ihrer
// Region steht: nach einer Ablehnung der Wunschzeit, nach „geschlossen“ und „Tag abgeschlossen“ zur
// Wunschzeit, nach einem Tipp auf das wegen des Datums gesperrte Anlegen, nach einem unklaren Ausgang,
// nach „Zurück“ in der Rückfrage zum Verwerfen einer gesperrten Eingabe, nach dem Entfernen der letzten
// Position und beim Öffnen über „… öffnen“ der Hülle (`focusNotice`). Die Uhr ist gefälscht. Erfundene
// Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f1';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000f2';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const FUNGHI = 'Pizza Funghi (erfunden)';
const NAME = 'Testkundin Fokus (erfunden)';
const PHONE = '+49 30 23125 341';

// Mittwoch 2026-11-04, 19:42 in Berlin (UTC+1).
const NOW = '2026-11-04T18:42:00.000Z';
const TODAY = '2026-11-04';
const AMOUNT = 1400;
const HOURS = [{ open: '17:00', close: '22:00' }];

const UNCLEAR_TITLE = 'Unklar, ob die Bestellung angelegt ist';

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

// Wie der Server: ein Datum vor heute ist vorbei, eine Uhrzeit ohne Wert fehlt, sonst gilt sie.
function requestedStateOf(draft: OrderQuoteDraft): OrderTimeChoice['requested'] {
  const requested = draft.requested_time;
  if (requested === undefined) return null;
  if (requested.date < TODAY) return { state: 'past', field: 'date', server_time: NOW };
  if (requested.time === null) return { state: 'time_missing', hours: HOURS };
  const hour = Number(requested.time.slice(0, 2)) - 1;
  return {
    state: 'ok',
    window: HOURS[0] ?? { open: '', close: '' },
    due_at: `${requested.date}T${String(hour).padStart(2, '0')}:${requested.time.slice(3)}:00.000Z`,
    business_date: requested.date,
  };
}

// Angenommene Abholung; bei einer Vorbestellung mit dem Urteil zur Wunschzeit.
function answer(draft: OrderQuoteDraft): PreviewOrderResult {
  const requested = requestedStateOf(draft);
  const verdict =
    requested?.state === 'past'
      ? { ok: false, error: 'requested_time_past' }
      : requested?.state === 'time_missing'
        ? { ok: false, incomplete: 'requested_time_missing' }
        : { ok: true };
  return {
    status: 'ok',
    preview: OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: draft.order_type,
        goods: {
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
        },
        charge: { kind: 'collect', computed_total_cents: AMOUNT, exceeds_limits: false },
      },
      verdict,
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      manual_total: null,
      time: {
        now: { open: true },
        raster_minutes: [10, 20, 30],
        preselected_minutes: 20,
        requested,
      },
    }),
  };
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
      return { status: 'ok', places: [], incompleteCount: 0 };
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
  focusNotice = false,
  onNoticeFocused,
  onDiscard = () => undefined,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly focusNotice?: boolean;
  readonly onNoticeFocused?: () => void;
  readonly onDiscard?: () => void;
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
      onDiscard={onDiscard}
      focusNotice={focusNotice}
      {...(onNoticeFocused === undefined ? {} : { onNoticeFocused })}
    />
  );
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function customerDraft(): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  return setStep(draft, 'customer');
}

function rejectedDraft(): OrderDraft {
  const sent = submitDraft(customerDraft(), null);
  if (!sent.ok) throw new Error(`test setup: ${sent.reason}`);
  return applySendOutcome(sent.draft, sent.body, {
    status: 'rejected',
    error: 'manual_total_exceeds_limit',
    paths: [],
  });
}

async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(DELAY_MS + 1);
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function timeGroup(): HTMLElement {
  const heading = screen.getByRole('heading', { name: 'Abholzeit' });
  const section = heading.closest('section');
  if (section === null) throw new Error('test setup: Zeit-Abschnitt');
  return section;
}

function clockField(): HTMLElement {
  return within(timeGroup()).getByLabelText('Uhrzeit');
}

function dateField(): HTMLElement {
  return within(timeGroup()).getByLabelText('Datum');
}

function createButton(): HTMLElement {
  return within(ticket()).getByRole('button', { name: /Bestellung anlegen/ });
}

function retryButton(): HTMLElement {
  return within(ticket()).getByRole('button', { name: 'Erneut versuchen' });
}

// Die höfliche Region am Zettel, in der eine sichere Ablehnung steht.
function rejectionRegion(): HTMLElement {
  const region = ticket().querySelector<HTMLElement>('.ticket__notice');
  if (region === null) throw new Error('test setup: Region der Ablehnung');
  return region;
}

// Was in den Status-Regionen der Seite steht (ohne die der Ablehnung am Zettel).
function statusTexts(): string[] {
  return screen
    .getAllByRole('status')
    .filter((region) => !region.classList.contains('ticket__notice'))
    .map((region) => region.textContent ?? '');
}

async function open(fake: FakeApi, draft: OrderDraft = customerDraft()): Promise<void> {
  render(<DraftHolder api={fake.api} initialDraft={draft} />);
  await settle();
}

async function preorderAt(fake: FakeApi, clock: string): Promise<void> {
  await open(fake);
  fireEvent.click(within(timeGroup()).getByRole('button', { name: /Vorbestellung/ }));
  await settle();
  fireEvent.change(clockField(), { target: { value: clock } });
  await settle();
}

describe('NewOrderPage: Fokus und Ansage nach einer Ablehnung zur Wunschzeit', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('„Wunschzeit vorbei“: der Grund steht in der Status-Region, der Fokus in der Uhrzeit', async () => {
    const fake = fakeApi(() => ({ status: 'rejected', error: 'requested_time_past', paths: [] }));
    await preorderAt(fake, '20:00');

    fireEvent.click(createButton());
    await settle();

    expect(fake.createCalls).toHaveLength(1);
    expect(rejectionRegion().getAttribute('role')).toBe('status');
    expect(rejectionRegion().textContent).toContain(
      'Nicht angelegt: die Wunschzeit ist schon vorbei.',
    );
    expect(document.activeElement).toBe(clockField());
  });

  it('„geschlossen“ zur Wunschzeit: der Fokus steht in der Uhrzeit', async () => {
    const fake = fakeApi(() => ({ status: 'rejected', error: 'closed', paths: [] }));
    await preorderAt(fake, '20:00');

    fireEvent.click(createButton());
    await settle();

    expect(rejectionRegion().textContent).toContain(
      'Nicht angelegt: zur Wunschzeit hat das Restaurant geschlossen.',
    );
    expect(document.activeElement).toBe(clockField());
  });

  it('„Tag abgeschlossen“ zur Wunschzeit: der Fokus steht auf „Bestellung anlegen“, nicht in der Uhrzeit', async () => {
    const fake = fakeApi(() => ({ status: 'rejected', error: 'day_closed', paths: [] }));
    await preorderAt(fake, '20:00');

    fireEvent.click(createButton());
    await settle();

    expect(rejectionRegion().textContent).toContain(
      'Nicht angelegt: der Tag der Wunschzeit ist schon abgeschlossen.',
    );
    expect(document.activeElement).toBe(createButton());
  });

  it('ein Tipp auf das wegen eines vergangenen Datums gesperrte Anlegen führt ins Datum', async () => {
    const fake = fakeApi();
    await preorderAt(fake, '20:00');
    fireEvent.change(dateField(), { target: { value: '2026-11-03' } });
    await settle();

    fireEvent.click(createButton());
    await settle();

    expect(fake.createCalls).toHaveLength(0);
    expect(document.activeElement).toBe(dateField());
  });
});

describe('NewOrderPage: Fokus und Ansage nach einem unklaren Ausgang', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('der Titel steht in der Alarm-Region, der Fokus auf „Erneut versuchen“ darin', async () => {
    const fake = fakeApi(() => ({ status: 'unclear' }));
    await open(fake);

    fireEvent.click(createButton());
    await settle();

    const alert = within(ticket()).getByRole('alert');
    expect(alert.textContent).toContain(UNCLEAR_TITLE);
    expect(document.activeElement).toBe(retryButton());
    expect(alert.contains(document.activeElement)).toBe(true);
  });

  it('„Zurück“ in der Rückfrage zum Verwerfen führt zurück auf „Erneut versuchen“', async () => {
    const discarded = vi.fn();
    const fake = fakeApi(() => ({ status: 'unclear' }));
    render(<DraftHolder api={fake.api} initialDraft={customerDraft()} onDiscard={discarded} />);
    await settle();
    fireEvent.click(createButton());
    await settle();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eingabe verwerfen' }));
    await settle();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zurück' }));
    await settle();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(discarded).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(retryButton());
  });
});

describe('NewOrderPage: Fokus und Ansage nach dem Entfernen', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('die letzte Position: „… entfernt“ steht in der Status-Region, der Fokus auf der Überschrift des Zettels', async () => {
    await open(fakeApi());

    const quantity = within(ticket()).getByRole('group', { name: /^Menge .*Pizza Funghi/ });
    fireEvent.click(within(quantity).getByRole('button', { name: 'Entfernen' }));
    await settle();

    expect(statusTexts().some((text) => /Pizza Funghi \(erfunden\).* entfernt$/.test(text))).toBe(
      true,
    );
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { level: 2, name: 'Bestellzettel' }),
    );
  });
});

describe('NewOrderPage: Fokus beim Öffnen über die Hülle', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('mit einer sicheren Ablehnung: auf ihren Grund in der Status-Region, einmal gemeldet', async () => {
    const focused = vi.fn();
    render(
      <DraftHolder
        api={fakeApi().api}
        initialDraft={rejectedDraft()}
        focusNotice
        onNoticeFocused={focused}
      />,
    );
    await settle();

    expect(rejectionRegion().contains(document.activeElement)).toBe(true);
    expect(document.activeElement?.textContent).toContain('Nicht angelegt: der Gesamtpreis');
    expect(focused).toHaveBeenCalledTimes(1);
  });

  it('ohne Hinweis: auf „Bestellung anlegen“, einmal gemeldet', async () => {
    const focused = vi.fn();
    render(
      <DraftHolder
        api={fakeApi().api}
        initialDraft={customerDraft()}
        focusNotice
        onNoticeFocused={focused}
      />,
    );
    await settle();

    expect(document.activeElement).toBe(createButton());
    expect(focused).toHaveBeenCalledTimes(1);
  });
});
