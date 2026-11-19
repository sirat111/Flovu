import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type DeliveryPlace,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderQuoteDraft,
  type OrderType,
} from '@fluvo/schemas';
import { recordLiveTexts } from '../../test/live-regions';
import type { NewOrderApi, PreviewOrderResult, SearchMenuResult } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage, SEARCH_OFFLINE_TEXT, type NewOrderPageProps } from './NewOrderPage';
import { SEARCH_INVALID_TEXT, SEARCH_LIMITED_TEXT } from './ItemSearch';
import {
  addItem,
  chooseWhen,
  createDraft,
  setAddressField,
  setCustomerField,
  setPlace,
  setPreorderField,
  setStep,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Die drei Live-Regionen am Ende der Seite und wann welche spricht: die erste für Handgriffe und
// Wechsel (geschlossen, Zone, Suche, Zonenliste), die zweite für den Stand der Karte, die dritte für
// den Stand der Summe. Eine gleiche Ansage zweimal hintereinander ist ein neuer Knoten. Die Uhr ist
// gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const SEARCH_DELAY_MS = 300;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000a1';
const DRAFT_B = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000a2';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const ZONE_ID = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const FUNGHI = 'Pizza Funghi (erfunden)';
const NAME = 'Testkundin Ansage (erfunden)';
const PHONE = '+49 30 23125 377';

// Dienstag 2026-11-03, 11:00 in Berlin (UTC+1). Geschlossen öffnet das Restaurant um 17:00.
const NOW = '2026-11-03T10:00:00.000Z';
const TODAY = '2026-11-03';
const OPENS_17 = '2026-11-03T16:00:00.000Z';
const BLOCK_TODAY_TEXT = 'Geschlossen: das Restaurant öffnet heute um 17:00.';
const PLACE_CHECK_TEXT = 'Liefergebiet wird geprüft …';
const PLACES_FAILED_SAID = 'Zonen nicht geladen. Erneut laden oder auf Papier aufnehmen.';
const SEARCH_LABEL = /^Artikel · Nummer oder Name/;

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

const HIT_FUNGHI: MenuItemSuggestion = {
  item_id: FUNGHI_ID,
  name: FUNGHI,
  item_number: '23',
  available: true,
};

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

// Wie der Server: geschlossen hat eine Lieferung keinen Lieferteil und keine Summe.
function closedAnswer(draft: OrderQuoteDraft): PreviewOrderResult {
  const collect = draft.order_type !== 'delivery';
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: false,
      reopens_at: OPENS_17,
      order_type: draft.order_type,
      goods: priced(draft),
      charge: collect ? COLLECT_CHARGE : null,
    },
    verdict: { ok: false, error: 'closed' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: {
      now: { open: false, reopens_at: OPENS_17 },
      raster_minutes: [],
      preselected_minutes: null,
      requested: null,
    },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

const OPEN_TIME = {
  now: { open: true },
  raster_minutes: [],
  preselected_minutes: null,
  requested: null,
};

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
      time: OPEN_TIME,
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
          time: OPEN_TIME,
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
          time: OPEN_TIME,
          manual_total: null,
        },
  );
  return { status: 'ok', preview };
}

interface FakeOptions {
  readonly preview?: (
    draft: OrderQuoteDraft,
    call: number,
  ) => PreviewOrderResult | Promise<PreviewOrderResult>;
  readonly search?: (query: string) => SearchMenuResult;
  readonly placesFail?: boolean;
}

function fakeApi(opts: FakeOptions = {}): NewOrderApi {
  let previewCalls = 0;
  return {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      return opts.placesFail === true
        ? { status: 'error' }
        : { status: 'ok', places: PLACES.places, incompleteCount: 0 };
    },
    async searchMenu(query) {
      return opts.search === undefined
        ? { status: 'ok', suggestions: [HIT_FUNGHI] }
        : opts.search(query);
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
    async previewOrder(draft) {
      previewCalls += 1;
      return opts.preview === undefined ? openAnswer(draft) : opts.preview(draft, previewCalls);
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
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
      searchDelayMs={SEARCH_DELAY_MS}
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
  api: NewOrderApi,
  draft: OrderDraft,
  connection: ConnectionStatus = 'online',
) {
  const view = render(<DraftHolder api={api} initialDraft={draft} connection={connection} />);
  await advance();
  await advance(DELAY_MS);
  return {
    async setConnection(next: ConnectionStatus) {
      view.rerender(<DraftHolder api={api} initialDraft={draft} connection={next} />);
      await advance();
    },
  };
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Mit gewählter Dauer: geschlossen wählte die Seite sonst selbst die Vorbestellung.
function draftOf(type: OrderType, step: 'items' | 'customer' = 'items'): OrderDraft {
  let draft = ok(addItem(createDraft(DRAFT_ID, type), FUNGHI_ID, FUNGHI_LARGE));
  draft = ok(setCustomerField(draft, 'name', NAME));
  draft = ok(setCustomerField(draft, 'phone', PHONE));
  draft = ok(chooseWhen(draft, 'minutes', TODAY));
  return step === 'items' ? draft : setStep(draft, step);
}

function deliveryWithPlace(): OrderDraft {
  let draft = draftOf('delivery');
  draft = ok(setPlace(draft, altdorf()));
  draft = ok(setAddressField(draft, 'street', 'Linienweg (erfunden)'));
  draft = ok(setAddressField(draft, 'houseNumber', '7a'));
  return setStep(draft, 'customer');
}

// Die drei Regionen der Seite in ihrer Reihenfolge: Handgriffe, Karte, Summe.
function pageRegions(): {
  readonly said: HTMLElement;
  readonly menu: HTMLElement;
  readonly sum: HTMLElement;
} {
  const regions = [
    ...document.querySelectorAll<HTMLElement>(
      '.new-order__page > span[role="status"].visually-hidden',
    ),
  ];
  const [said, menu, sum] = regions;
  if (regions.length !== 3 || said === undefined || menu === undefined || sum === undefined) {
    throw new Error(`test setup: ${regions.length} Regionen statt 3`);
  }
  return { said, menu, sum };
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function moreFunghi(): void {
  fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
}

function searchBox(): HTMLElement {
  return screen.getByRole('searchbox', { name: SEARCH_LABEL });
}

async function typeQuery(text: string): Promise<void> {
  fireEvent.change(searchBox(), { target: { value: text } });
  await advance(SEARCH_DELAY_MS);
}

function zone(): HTMLElement {
  return screen.getByRole('combobox', { name: 'Zone' });
}

function pageProps(api: NewOrderApi, draft: OrderDraft): NewOrderPageProps {
  return {
    api,
    timezone: 'Europe/Berlin',
    draft,
    onDraftChange: () => true,
    onBeginSend: () => true,
    onDraftUpdate: () => undefined,
    onSessionExpired: () => undefined,
    onNewOrder: () => undefined,
    onShowOverview: () => undefined,
    onDiscard: () => undefined,
    previewDelayMs: 0,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false, now: new Date(NOW) });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('NewOrderPage Ansagen: welche Region spricht', () => {
  it('der Stand der Karte steht in der zweiten Region, die anderen schweigen', () => {
    render(<DraftHolder api={fakeApi()} initialDraft={draftOf('pickup')} connection="online" />);

    const { said, menu, sum } = pageRegions();
    expect(menu.textContent).toBe('Karte wird geladen…');
    expect(said.textContent).toBe('');
    expect(sum.textContent).toBe('');
  });

  it('der Stand der Summe steht in der dritten Region', async () => {
    const api = fakeApi({
      preview: (draft, call) => (call === 1 ? openAnswer(draft) : { status: 'error' }),
    });
    await renderPage(api, draftOf('pickup'));

    moreFunghi();
    await advance(DELAY_MS);

    const { menu, sum } = pageRegions();
    expect(sum.textContent).not.toBe('');
    expect(sum.textContent).toContain('Summe');
    expect(menu.textContent).toBe('');
  });

  it('ein Handgriff steht in der ersten Region', async () => {
    await renderPage(fakeApi(), draftOf('pickup'));

    moreFunghi();

    const { said, menu, sum } = pageRegions();
    expect(said.textContent).toBe(`23 ${FUNGHI}, groß: 2`);
    expect(menu.textContent).toBe('');
    expect(sum.textContent).toBe('');
  });

  it('eine gleiche Ansage zweimal hintereinander steht als neuer Knoten da', async () => {
    await renderPage(fakeApi(), draftOf('pickup'));

    await typeQuery('fun');
    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    const first = pageRegions().said.firstElementChild;
    await typeQuery('fun');
    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    const second = pageRegions().said.firstElementChild;

    expect(first?.textContent).toBe('Suche geleert');
    expect(second?.textContent).toBe('Suche geleert');
    expect(second).not.toBe(first);
  });

  it('dieselbe Ansage direkt zweimal nacheinander wird zweimal angesagt, jedes Mal als neuer Knoten', async () => {
    await renderPage(
      fakeApi({ search: () => ({ status: 'ok', suggestions: [] }) }),
      draftOf('pickup'),
    );
    await typeQuery('fun');
    await advance();
    const said = recordLiveTexts();

    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    const first = pageRegions().said.firstElementChild;
    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    const second = pageRegions().said.firstElementChild;

    expect(first?.textContent).toBe('Kein wählbarer Treffer.');
    expect(second?.textContent).toBe('Kein wählbarer Treffer.');
    expect(second).not.toBe(first);
    expect(said()).toEqual(['Kein wählbarer Treffer.', 'Kein wählbarer Treffer.']);
  });
});

describe('NewOrderPage Ansagen: geschlossen', () => {
  it('sagt „geschlossen“ einmal an, wenn schon die erste Antwort geschlossen ist', async () => {
    const said = recordLiveTexts();
    await renderPage(fakeApi({ preview: (draft) => closedAnswer(draft) }), draftOf('pickup'));

    expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([BLOCK_TODAY_TEXT]);
    expect(pageRegions().said.textContent).toBe(BLOCK_TODAY_TEXT);
  });

  it('sagt beim Zurückschalten auf eine Eingabe mit gemerkter geschlossener Vorschau nichts an', async () => {
    const api = fakeApi({ preview: (draft) => closedAnswer(draft) });
    const a = draftOf('pickup');
    const view = render(<NewOrderPage {...pageProps(api, a)} />);
    await advance();
    await advance();
    expect(pageRegions().said.textContent).toBe(BLOCK_TODAY_TEXT);
    view.rerender(<NewOrderPage {...pageProps(api, createDraft(DRAFT_B, 'pickup'))} />);
    await advance();

    view.rerender(<NewOrderPage {...pageProps(api, a)} />);
    await advance();

    expect(document.querySelector('.notes')?.textContent).toContain('17:00');
    expect(pageRegions().said.textContent).toBe('');
  });

  it('hält „geschlossen“ zurück, solange die Verbindung geprüft wird, und sagt es danach einmal an', async () => {
    const view = await renderPage(
      fakeApi({ preview: (draft, call) => (call > 1 ? closedAnswer(draft) : openAnswer(draft)) }),
      draftOf('pickup'),
    );
    await view.setConnection('checking');
    const said = recordLiveTexts();

    moreFunghi();
    await advance(DELAY_MS);
    expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([]);

    await view.setConnection('online');
    expect(said().filter((text) => text.includes('Geschlossen'))).toEqual([BLOCK_TODAY_TEXT]);
  });
});

describe('NewOrderPage Ansagen: Zone', () => {
  it('„Keine Zone gewählt.“ steht in der ersten Region, wenn die Zone geleert wird', async () => {
    await renderPage(fakeApi(), deliveryWithPlace());

    fireEvent.change(zone(), { target: { value: '' } });

    expect(pageRegions().said.textContent).toBe('Keine Zone gewählt.');
  });

  it('eine neue Zonenwahl leert die erste Region sofort; „wird geprüft“ kommt mit der Anfrage', async () => {
    // Die Antwort zur neuen Zone bleibt aus, damit die Ansage nicht im selben Zeichnen ersetzt wird.
    let answering = true;
    const api = fakeApi({
      preview: (draft) =>
        answering ? openAnswer(draft) : new Promise<PreviewOrderResult>(() => undefined),
    });
    await renderPage(api, deliveryWithPlace());
    fireEvent.change(zone(), { target: { value: '' } });
    await advance(DELAY_MS);
    answering = false;
    const said = recordLiveTexts();

    fireEvent.change(zone(), { target: { value: altdorf().zone_id } });
    expect(pageRegions().said.textContent).toBe('');
    expect(said()).not.toContain(PLACE_CHECK_TEXT);

    await advance(DELAY_MS);
    expect(said()).toContain(PLACE_CHECK_TEXT);
  });

  it('sagt „wird geprüft“ auch bei geschlossenem Restaurant an, wenn eine Vorbestellung gewählt ist', async () => {
    let draft = deliveryWithPlace();
    draft = ok(chooseWhen(draft, 'preorder', TODAY));
    draft = ok(setPreorderField(draft, 'clock', '18:00'));
    await renderPage(fakeApi({ preview: (body) => closedAnswer(body) }), draft);
    fireEvent.change(zone(), { target: { value: '' } });
    await advance(DELAY_MS);
    const said = recordLiveTexts();

    fireEvent.change(zone(), { target: { value: altdorf().zone_id } });
    await advance(DELAY_MS);

    expect(said().filter((text) => text === PLACE_CHECK_TEXT)).toHaveLength(1);
  });
});

describe('NewOrderPage Ansagen: Artikelsuche', () => {
  it('ein unzulässiger Begriff wird in der ersten Region angesagt', async () => {
    await renderPage(fakeApi({ search: () => ({ status: 'bad_request' }) }), draftOf('pickup'));

    await typeQuery('fun');
    await advance();

    expect(pageRegions().said.textContent).toBe(SEARCH_INVALID_TEXT);
  });

  it('eine gebremste Suche wird nur einmal angesagt, auch wenn die Seite neu zeichnet', async () => {
    await renderPage(
      fakeApi({ search: () => ({ status: 'rate_limited', retryAfterSeconds: 60 }) }),
      draftOf('pickup'),
    );
    const said = recordLiveTexts();

    await typeQuery('fun');
    await advance();
    expect(said().filter((text) => text === SEARCH_LIMITED_TEXT)).toHaveLength(1);

    moreFunghi();
    await advance(DELAY_MS);
    moreFunghi();
    await advance(DELAY_MS);
    expect(said().filter((text) => text === SEARCH_LIMITED_TEXT)).toHaveLength(1);
  });

  it('offline: Tippen sagt einmal, warum es keine Treffer gibt', async () => {
    await renderPage(fakeApi(), draftOf('pickup'), 'offline');
    const said = recordLiveTexts();

    await typeQuery('fun');
    expect(pageRegions().said.textContent).toBe(SEARCH_OFFLINE_TEXT);
    await typeQuery('funghi');

    expect(said().filter((text) => text === SEARCH_OFFLINE_TEXT)).toHaveLength(1);
  });

  it('der Wechsel der Verbindung mit stehendem Begriff ist still; erst ein neuer Begriff offline sagt den Grund', async () => {
    const view = await renderPage(fakeApi(), draftOf('pickup'));
    await typeQuery('fun');
    await advance();
    expect(pageRegions().said.textContent).toBe('1 Treffer');
    const said = recordLiveTexts();

    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(SEARCH_DELAY_MS);
    await view.setConnection('offline');
    expect(
      said().filter((text) => text.includes('Treffer') || text === SEARCH_OFFLINE_TEXT),
    ).toEqual([]);

    await typeQuery('funghi');
    expect(said().filter((text) => text === SEARCH_OFFLINE_TEXT)).toHaveLength(1);
  });
});

describe('NewOrderPage Ansagen: Zonenliste nicht geladen', () => {
  it('sagt das Scheitern im Schritt „Kunde und Adresse“ einmal an, nicht bei jedem Zeichnen', async () => {
    const said = recordLiveTexts();
    await renderPage(fakeApi({ placesFail: true }), draftOf('delivery', 'customer'));

    fireEvent.change(screen.getByRole('textbox', { name: /Name/ }), {
      target: { value: 'Andere Testkundin (erfunden)' },
    });
    await advance(DELAY_MS);

    expect(said().filter((text) => text === PLACES_FAILED_SAID)).toHaveLength(1);
  });

  it('sagt nichts, wenn die Liste im Schritt „Artikel“ scheitert, auch nicht beim Wechsel in den Schritt danach', async () => {
    const said = recordLiveTexts();
    await renderPage(fakeApi({ placesFail: true }), draftOf('delivery'));

    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde und Adresse$/ }));
    await advance(DELAY_MS);

    expect(screen.getByRole('heading', { name: /Kunde/ })).toBeTruthy();
    expect(said().filter((text) => text.includes('Zonen'))).toEqual([]);
  });

  it('sagt bei Abholung nichts, wenn die Liste scheitert', async () => {
    const said = recordLiveTexts();
    await renderPage(fakeApi({ placesFail: true }), draftOf('pickup', 'customer'));

    expect(said().filter((text) => text.includes('Zonen'))).toEqual([]);
  });
});
