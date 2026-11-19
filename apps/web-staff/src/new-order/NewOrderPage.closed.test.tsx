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
  type OrderType,
} from '@fluvo/schemas';
import { recordLiveTexts } from '../../test/live-regions';
import type { CreateOrderOutcome, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  chooseWhen,
  createDraft,
  setAddressField,
  setCustomerField,
  setManualTotal,
  setPlace,
  setRemember,
  setStep,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// „Neue Bestellung“ außerhalb der Öffnungszeit (ADR 0040, Nachtrag 2026-11-03; Prototyp annahme-bestellung,
// `notes` und `blockReason`): Oben steht der Hinweis mit der Uhrzeit des Servers in der Zeitzone des
// Restaurants, „Bestellung anlegen“ ist mit Grund gesperrt, und jeder Betrag, den der Server rechnet, bleibt
// sichtbar. Geschlossen ist kein Fehler des Ortes. Beim Wechsel nach geschlossen wird einmal angesagt, nie
// mit Betrag. Offline ist nichts bekannt (ADR 0013). Die Uhr ist gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d1';
const ORDER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d2';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ZONE_ID = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const FUNGHI = 'Pizza Funghi (erfunden)';
const NAME = 'Testkundin Zu (erfunden)';
const PHONE = '+49 30 23125 312';

// Dienstag 2026-11-03, 11:00 in Berlin (UTC+1). Das Restaurant öffnet um 17:00.
const NOW = '2026-11-03T10:00:00.000Z';
const OPENS_17 = '2026-11-03T16:00:00.000Z';
const OPENS_TODAY_TEXT =
  'Das Restaurant öffnet heute um 17:00. Bis dahin geht nur eine Vorbestellung.';
const BLOCK_TODAY_TEXT = 'Geschlossen: das Restaurant öffnet heute um 17:00.';

const AMOUNT = 1400;
const AMOUNT_TEXT = /14,00\s*€/;
const EURO_AMOUNT = /\d+,\d{2}\s*€/;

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

const COLLECT_CHARGE = { kind: 'collect', computed_total_cents: AMOUNT, exceeds_limits: false };
const REJECTED_GOODS = { ok: false, error: 'item_unavailable', item_index: 0 };

// Wie der Server: Geschlossen hat eine Lieferung keinen Lieferteil und keine Summe, Abholung und
// Mitnehmen behalten ihre.
function closedAnswer(
  draft: OrderQuoteDraft,
  reopensAt: string | null = OPENS_17,
  rejected = false,
): PreviewOrderResult {
  const collect = draft.order_type !== 'delivery';
  const goods = rejected ? REJECTED_GOODS : priced(draft);
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: false,
      reopens_at: reopensAt,
      order_type: draft.order_type,
      goods,
      charge: collect && !rejected ? COLLECT_CHARGE : null,
    },
    verdict: { ok: false, error: 'closed' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: false, reopens_at: reopensAt },
      raster_minutes: [],
      preselected_minutes: null,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function openAnswer(draft: OrderQuoteDraft): PreviewOrderResult {
  if (draft.order_type !== 'delivery') {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: draft.order_type,
        goods: priced(draft),
        charge: COLLECT_CHARGE,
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
  const preview = OrderPreviewResponseSchema.parse(
    draft.delivery_address === undefined
      ? {
          quote: {
            open: true,
            order_type: 'delivery',
            delivery: { awaiting_place: true },
            goods: priced(draft),
            charge: null,
          },
          verdict: { ok: false, incomplete: 'delivery_place_missing' },
          contact_name_expected: true,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: {
            now: { open: true },
            raster_minutes: [],
            preselected_minutes: null,
            requested: null,
          },
          manual_total: null,
        }
      : {
          quote: {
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
            goods: priced(draft),
            charge: {
              kind: 'delivery',
              computed_total_cents: AMOUNT + 350,
              exceeds_limits: false,
              minimum_order_shortfall_cents: 0,
            },
          },
          verdict: { ok: true },
          contact_name_expected: true,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: {
            now: { open: true },
            raster_minutes: [],
            preselected_minutes: null,
            requested: null,
          },
          manual_total: null,
        },
  );
  return { status: 'ok', preview };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
}

function fakeApi(
  opts: {
    readonly preview?: (draft: OrderQuoteDraft, call: number) => PreviewOrderResult;
    readonly create?: () => CreateOrderOutcome;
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
      return opts.preview === undefined
        ? closedAnswer(draft)
        : opts.preview(draft, previewCalls.length);
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined
        ? { status: 'created', orderId: ORDER_ID, orderNumber: '0042' }
        : opts.create();
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return { api, previewCalls, createCalls };
}

function DraftHolder({
  api,
  initialDraft,
  connection,
  timezone,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection: ConnectionStatus;
  readonly timezone: string;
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
      timezone={timezone}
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

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function renderPage(
  fake: FakeApi,
  draft: OrderDraft,
  opts: { readonly connection?: ConnectionStatus; readonly timezone?: string } = {},
) {
  const timezone = opts.timezone ?? 'Europe/Berlin';
  // Diese Datei prüft die sofortige Bestellung bei geschlossenem Restaurant, also die gewählte Dauer. Die
  // Vorbestellung steht in NewOrderPage.time.test.tsx.
  const onDuration = chooseWhen(draft, 'minutes', '2026-11-03');
  if (!onDuration.ok) throw new Error('test setup: Dauer');
  const view = render(
    <DraftHolder
      api={fake.api}
      initialDraft={onDuration.draft}
      connection={opts.connection ?? 'online'}
      timezone={timezone}
    />,
  );
  await advance();
  return {
    async setConnection(next: ConnectionStatus) {
      view.rerender(
        <DraftHolder
          api={fake.api}
          initialDraft={onDuration.draft}
          connection={next}
          timezone={timezone}
        />,
      );
      await advance();
    },
  };
}

async function readyPage(
  fake: FakeApi,
  draft: OrderDraft,
  opts: { readonly connection?: ConnectionStatus; readonly timezone?: string } = {},
) {
  const view = await renderPage(fake, draft, opts);
  await advance(DELAY_MS);
  return view;
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function draftOf(type: OrderType, step: 'items' | 'customer' = 'items'): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, type), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  return step === 'items' ? draft : setStep(draft, step);
}

function deliveryWithPlace(step: 'items' | 'customer' = 'customer'): OrderDraft {
  let draft = draftOf('delivery');
  draft = ok(setPlace(draft, altdorf()));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  // Mit Straße gehört die Antwort auf „Adresse merken?“ dazu (FA-05 T3).
  draft = ok(setRemember(draft, 'no'));
  return step === 'items' ? draft : setStep(draft, step);
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function sumOfTicket(): HTMLElement {
  const sum = ticket().querySelector<HTMLElement>('.sum');
  if (sum === null) throw new Error('test: no sum on the ticket');
  return sum;
}

function closedNote(): HTMLElement | null {
  const title = screen.queryByText('Geschlossen');
  return title === null ? null : (title.closest('.note') as HTMLElement | null);
}

function createButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function funghiButton(): HTMLElement {
  return screen.getByRole('button', { name: /groß/ });
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW) });
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('NewOrderPage geschlossen: Hinweis oben', () => {
  it.each(['pickup', 'takeaway', 'delivery'] as const)(
    'nennt bei %s die Öffnung im Baustein für Fehler, in beiden Schritten',
    async (type) => {
      await readyPage(fakeApi(), draftOf(type));

      const note = closedNote();
      expect(note).not.toBeNull();
      expect(note?.classList.contains('note--error')).toBe(true);
      expect(note?.textContent).toContain(OPENS_TODAY_TEXT);
      expect(note?.querySelector('svg')).not.toBeNull();

      fireEvent.click(screen.getByRole('tab', { name: /Kunde/ }));
      await advance();
      expect(closedNote()?.textContent).toContain(OPENS_TODAY_TEXT);
    },
  );

  it('nennt morgen und einen späteren Tag', async () => {
    const tomorrow = fakeApi({ preview: (d) => closedAnswer(d, '2026-11-04T10:00:00.000Z') });
    const first = render(
      <DraftHolder
        api={tomorrow.api}
        initialDraft={draftOf('pickup')}
        connection="online"
        timezone="Europe/Berlin"
      />,
    );
    await advance(DELAY_MS);
    expect(closedNote()?.textContent).toContain('öffnet morgen um 11:00');
    first.unmount();

    await readyPage(
      fakeApi({ preview: (d) => closedAnswer(d, '2026-11-10T10:00:00.000Z') }),
      draftOf('pickup'),
    );
    expect(closedNote()?.textContent).toContain('öffnet am Di., 10.11. um 11:00');
  });

  it('zeigt die Uhrzeit in der Zeitzone des Restaurants', async () => {
    await readyPage(fakeApi(), draftOf('pickup'), { timezone: 'America/New_York' });
    expect(closedNote()?.textContent).toContain('öffnet heute um 11:00');
  });

  it('rät nichts, wenn der Server keine Öffnung nennt', async () => {
    await readyPage(
      fakeApi({ preview: (d) => closedAnswer(d, null) }),
      draftOf('pickup', 'customer'),
    );
    expect(closedNote()?.textContent).toContain(
      'Das Restaurant hat gerade geschlossen. In den nächsten 14 Tagen ist keine Öffnung eingetragen.',
    );
    expect(descriptionOf(createButton())).toBe(
      'Geschlossen: in den nächsten 14 Tagen keine Öffnung eingetragen.',
    );
  });

  it('zeigt keinen Hinweis, solange offen ist', async () => {
    await readyPage(fakeApi({ preview: (d) => openAnswer(d) }), draftOf('pickup'));
    expect(closedNote()).toBeNull();
  });

  it('bleibt stehen, während neu gerechnet wird: kein Flackern beim Antippen', async () => {
    await readyPage(fakeApi(), draftOf('pickup', 'customer'));
    expect(closedNote()).not.toBeNull();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance();
    expect(ticket().textContent).toContain('Summe wird berechnet');
    expect(closedNote()?.textContent).toContain(OPENS_TODAY_TEXT);
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(createButton())).toBe(BLOCK_TODAY_TEXT);
  });
});

describe('NewOrderPage geschlossen: Anlegen gesperrt mit Grund', () => {
  it.each(['pickup', 'takeaway'] as const)(
    'nennt bei %s den Grund am Knopf; der Tipp sagt ihn an und sendet nichts',
    async (type) => {
      const fake = fakeApi();
      await readyPage(fake, draftOf(type, 'customer'));
      const said = recordLiveTexts();

      const button = createButton();
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      expect(descriptionOf(button)).toBe(BLOCK_TODAY_TEXT);
      expect(ticket().querySelector('.ticket__foot > .blocked')?.textContent).toBe(
        BLOCK_TODAY_TEXT,
      );

      button.focus();
      fireEvent.click(button);
      await advance();

      expect(fake.createCalls).toHaveLength(0);
      expect(said()).toContain(BLOCK_TODAY_TEXT);
      expect(document.activeElement).toBe(createButton());
    },
  );

  it('sperrt auch eine Lieferung mit Grund und führt nicht zu einem Feld', async () => {
    const fake = fakeApi();
    await readyPage(fake, draftOf('delivery', 'customer'));

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    // Geschlossen geht vor der fehlenden Adresse: Eine vollständige Adresse hülfe nicht.
    expect(descriptionOf(button)).toBe(BLOCK_TODAY_TEXT);

    button.focus();
    fireEvent.click(button);
    await advance();
    expect(fake.createCalls).toHaveLength(0);
    expect(document.activeElement).toBe(createButton());
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('NewOrderPage geschlossen: Beträge am Zettel', () => {
  it.each(['pickup', 'takeaway'] as const)(
    'zeigt bei %s die fette Summe, nicht antippbar, den Grund kurz daneben',
    async (type) => {
      await readyPage(fakeApi(), draftOf(type));

      const sum = sumOfTicket();
      const totals = within(sum).getAllByText(
        (_text, el) => el?.classList.contains('total') === true,
      );
      expect(totals.map((el) => el.textContent)).toEqual([
        'Summe',
        expect.stringMatching(AMOUNT_TEXT),
      ]);
      expect(sum.querySelector('button')).toBeNull();
      expect(screen.queryByRole('button', { name: /Gesamtpreis ändern$/ })).toBeNull();
      expect(sum.querySelector('.blocked')?.textContent).toBe('Geschlossen.');
    },
  );

  it('zeigt bei Lieferung den fetten Warenwert, keine Gebühr und keine Zone', async () => {
    await readyPage(fakeApi(), deliveryWithPlace('items'));

    const sum = sumOfTicket();
    const totals = within(sum).getAllByText(
      (_text, el) => el?.classList.contains('total') === true,
    );
    expect(totals.map((el) => el.textContent)).toEqual([
      'Warenwert',
      expect.stringMatching(AMOUNT_TEXT),
    ]);
    expect(sum.textContent).not.toContain('Liefergebühr');
    expect(sum.querySelector('.blocked')?.textContent).toBe('Geschlossen.');
  });

  it.each([
    ['pickup', () => draftOf('pickup', 'customer')],
    ['delivery', () => deliveryWithPlace()],
  ] as const)(
    'nennt den Grund bei %s im Schritt „Kunde“ nur am Knopf, nicht doppelt im Zettel',
    async (_type, build) => {
      await readyPage(fakeApi(), build());

      expect(sumOfTicket().querySelector('.blocked')).toBeNull();
      expect(sumOfTicket().textContent).toMatch(AMOUNT_TEXT);
      const reasons = [...ticket().querySelectorAll('.blocked')].map((el) => el.textContent);
      expect(reasons).toEqual([BLOCK_TODAY_TEXT]);
    },
  );

  it('zeigt bei einer abgelehnten Position keine Summe, sondern den Grund der Position', async () => {
    await readyPage(
      fakeApi({ preview: (d) => closedAnswer(d, OPENS_17, true) }),
      draftOf('pickup'),
    );

    const sum = sumOfTicket();
    expect(sum.textContent).not.toMatch(EURO_AMOUNT);
    expect(sum.textContent).toContain('Keine Summe: eine Position ist momentan aus.');
    expect(ticket().textContent).toContain('momentan aus');
    expect(closedNote()?.textContent).toContain(OPENS_TODAY_TEXT);
  });

  it('nennt mit gesetztem Preis „Berechnet“ ohne fette Zahl und das Merkmal mit Zurücknehmen', async () => {
    await readyPage(fakeApi(), ok(setManualTotal(draftOf('pickup'), 900)));

    const sum = sumOfTicket();
    expect(sum.querySelector('.total')).toBeNull();
    expect(sum.textContent).toContain('Berechnet');
    expect(sum.textContent).toMatch(AMOUNT_TEXT);
    expect(ticket().textContent).toContain('Gesamtpreis von Hand gesetzt');
    expect(screen.getByRole('button', { name: 'Zurücknehmen: Gesamtpreis von Hand' })).toBeTruthy();
  });
});

describe('NewOrderPage geschlossen: Ort und Zonenbox', () => {
  it('lässt den Ort unmarkiert und wählbar, die Zonenbox sagt nichts Falsches', async () => {
    await readyPage(fakeApi(), deliveryWithPlace());

    const place = screen.getByRole('combobox', { name: 'Zone' });
    expect(place.getAttribute('aria-invalid')).toBeNull();
    expect(place.hasAttribute('disabled')).toBe(false);
    expect(document.querySelector('.zone--out:not(.timebox *)')).toBeNull();
    expect(document.querySelector('.zone')?.textContent).toBe(
      'Geschlossen: Liefergebiet und Liefergebühr stehen fest, sobald geöffnet ist.',
    );
    expect(screen.queryByText(/Außerhalb des Liefergebiets/)).toBeNull();

    fireEvent.change(place, { target: { value: '' } });
    await advance(DELAY_MS);
    expect(screen.getByRole<HTMLSelectElement>('combobox', { name: 'Zone' }).value).toBe('');
  });

  it('sagt „wird geprüft“ nicht an, wenn geschlossen schon bekannt ist', async () => {
    const fake = fakeApi();
    await readyPage(fake, deliveryWithPlace());
    const said = recordLiveTexts();
    const place = screen.getByRole('combobox', { name: 'Zone' });
    fireEvent.change(place, { target: { value: '' } });
    await advance(DELAY_MS);
    fireEvent.change(place, { target: { value: altdorf().zone_id } });
    await advance(DELAY_MS);
    expect(said().join(' ')).not.toContain('wird geprüft');
    expect(document.querySelector('.zone')?.textContent).toContain('Geschlossen');
  });
});

describe('NewOrderPage geschlossen: Ansage', () => {
  // Die Antwort des Servers wechselt mit einem zweiten Artikel; der erste kommt beim Einhängen.
  function switching(isClosed: (call: number) => boolean) {
    return fakeApi({
      preview: (draft, call) => (isClosed(call) ? closedAnswer(draft) : openAnswer(draft)),
    });
  }

  it.each(['pickup', 'takeaway', 'delivery'] as const)(
    'sagt bei %s den Wechsel nach geschlossen einmal an, ohne Betrag',
    async (type) => {
      await readyPage(
        switching((call) => call > 1),
        draftOf(type),
      );
      const said = recordLiveTexts();

      fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
      await advance(DELAY_MS);
      expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([BLOCK_TODAY_TEXT]);
      expect(said().join(' ')).not.toMatch(EURO_AMOUNT);

      fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
      await advance(DELAY_MS);
      expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([BLOCK_TODAY_TEXT]);
    },
  );

  it('sagt nichts beim Tippen in Kundenfeldern', async () => {
    await readyPage(
      switching((call) => call > 1),
      draftOf('pickup', 'customer'),
    );
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    const said = recordLiveTexts();

    fireEvent.change(screen.getByRole('textbox', { name: /Name/ }), {
      target: { value: 'Andere Testkundin (erfunden)' },
    });
    await advance(DELAY_MS);
    expect(said()).toEqual([]);
  });

  it('wiederholt sich nicht beim Wechsel der Bestellart', async () => {
    await readyPage(
      switching((call) => call > 1),
      draftOf('pickup'),
    );
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    const said = recordLiveTexts();

    fireEvent.click(screen.getByRole('button', { name: 'Lieferung' }));
    await advance(DELAY_MS);
    fireEvent.click(screen.getByRole('button', { name: 'Mitnehmen' }));
    await advance(DELAY_MS);

    expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([]);
    expect(closedNote()).not.toBeNull();
  });

  it('sagt die Rückkehr nach offen genau einmal an, ohne Betrag', async () => {
    await readyPage(
      switching((call) => call === 2),
      draftOf('pickup'),
    );
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    expect(closedNote()).not.toBeNull();
    const said = recordLiveTexts();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    expect(closedNote()).toBeNull();
    expect(said()).toEqual(expect.arrayContaining(['Summe steht wieder da.']));
    expect(said().filter((text) => text === 'Summe steht wieder da.')).toHaveLength(1);
    expect(said().join(' ')).not.toMatch(EURO_AMOUNT);
  });

  it('sagt bei Lieferung die Rückkehr mit dem einen Satz zum Stand an', async () => {
    await readyPage(
      switching((call) => call === 2),
      deliveryWithPlace(),
    );
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);
    const said = recordLiveTexts();

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance(DELAY_MS);

    expect(said().filter((text) => text.includes('Mindestbestellwert erreicht'))).toHaveLength(1);
  });
});

describe('NewOrderPage geschlossen: Offline und leerer Zettel', () => {
  it('zeigt offline keinen Hinweis, keine Annahme und keinen Betrag', async () => {
    const view = await readyPage(fakeApi(), draftOf('pickup', 'customer'));
    expect(closedNote()).not.toBeNull();

    await view.setConnection('offline');

    expect(closedNote()).toBeNull();
    expect(ticket().textContent).not.toMatch(EURO_AMOUNT);
    expect(screen.getByText('Keine Verbindung.')).toBeTruthy();
    expect(descriptionOf(createButton())).toContain('Offline');
  });

  it('kennt auf einem leeren Zettel nichts: Es geht keine Vorschau hinaus', async () => {
    const fake = fakeApi();
    await readyPage(fake, createDraft(DRAFT_ID, 'pickup'));
    expect(fake.previewCalls).toHaveLength(0);
    expect(closedNote()).toBeNull();

    fireEvent.click(funghiButton());
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(1);
    expect(closedNote()?.textContent).toContain(OPENS_TODAY_TEXT);
  });

  it('nennt nach dem Entfernen der letzten Position wieder nichts', async () => {
    await readyPage(fakeApi(), draftOf('pickup'));
    expect(closedNote()).not.toBeNull();
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Entfernen' }));
    await advance();
    expect(closedNote()).toBeNull();
  });
});

describe('NewOrderPage geschlossen: Antwort beim Anlegen', () => {
  it.each([
    ['pickup', () => draftOf('pickup', 'customer')],
    ['takeaway', () => draftOf('takeaway', 'customer')],
    ['delivery', () => deliveryWithPlace()],
  ] as const)(
    'meldet bei %s die Ablehnung passend, fragt neu und zeigt danach den Hinweis',
    async (_type, build) => {
      const fake = fakeApi({
        preview: (draft, call) => (call === 1 ? openAnswer(draft) : closedAnswer(draft)),
        create: () => ({ status: 'rejected', error: 'closed', paths: [] }),
      });
      await readyPage(fake, build());
      expect(closedNote()).toBeNull();

      fireEvent.click(createButton());
      await advance();

      expect(fake.createCalls).toHaveLength(1);
      expect(ticket().querySelector('.ticket__notice')?.textContent).toBe(
        'Nicht angelegt: das Restaurant hat gerade geschlossen. Auf Papier aufnehmen oder später erneut anlegen.',
      );
      // Geschlossen hängt nicht am Ort: kein Feld ist markiert.
      expect(document.querySelector('[aria-invalid="true"]')).toBeNull();

      await advance(DELAY_MS);
      expect(fake.previewCalls).toHaveLength(2);
      expect(closedNote()?.textContent).toContain(OPENS_TODAY_TEXT);
      expect(descriptionOf(createButton())).toBe(BLOCK_TODAY_TEXT);
      expect(document.activeElement).toBe(createButton());
    },
  );
});

describe('NewOrderPage geschlossen: Die Öffnungszeit kommt', () => {
  it('fragt zur genannten Öffnung neu; danach ist der Hinweis weg und Anlegen frei', async () => {
    const soon = new Date(Date.parse(NOW) + 60_000).toISOString();
    const fake = fakeApi({
      preview: (draft, call) => (call === 1 ? closedAnswer(draft, soon) : openAnswer(draft)),
    });
    await readyPage(fake, draftOf('pickup', 'customer'));
    expect(closedNote()).not.toBeNull();
    expect(fake.previewCalls).toHaveLength(1);

    await advance(62_000);

    expect(fake.previewCalls).toHaveLength(2);
    expect(closedNote()).toBeNull();
    expect(createButton().getAttribute('aria-disabled')).toBeNull();
  });

  it('fragt spätestens nach 15 Minuten neu, auch ohne genannte Öffnung', async () => {
    const fake = fakeApi({ preview: (draft) => closedAnswer(draft, null) });
    await readyPage(fake, draftOf('pickup'));
    expect(fake.previewCalls).toHaveLength(1);

    await advance(15 * 60_000);
    expect(fake.previewCalls).toHaveLength(2);
    expect(closedNote()).not.toBeNull();

    await advance(15 * 60_000);
    expect(fake.previewCalls).toHaveLength(3);
  });
});
