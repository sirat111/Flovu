import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  changeQuantity,
  createDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { expandExtras } from './extras-list.test-support';

// Baustein „Ohne“ im Positionsblatt (Prototyp annahme-bestellung, ADR 0049): Zutaten als Auswahlliste zwischen
// Extras und Notiz, Gewähltes darunter zum Zurücknehmen. Am Zettel steht „− Champignons, + Zwiebeln“. Beträge
// kommen aus der Antwort des Servers: Der Ausgleich der Zeile und der abgezogene Betrag sind hier bewusst krumm,
// damit jede eigene Rechnung auffiele. Fake-Timer, erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c7';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const PLAIN_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000030';
const SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const PLAIN_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000003001';
const ONION = '0b8b0b8b-0b8b-4b8b-8b8b-000000000002';
const SAUCE = '0d9d0d9d-0d9d-4d9d-8d9d-000000000001';
const MUSHROOMS = '0d9d0d9d-0d9d-4d9d-8d9d-000000000002';
const CORN = '0d9d0d9d-0d9d-4d9d-8d9d-000000000003';

const FUNGHI = 'Pizza Funghi (erfunden)';
const SAUCE_NAME = 'Tomatensoße (erfunden)';
const MUSHROOMS_NAME = 'Champignons (erfunden)';
const CORN_NAME = 'Mais (erfunden)';
const ONION_NAME = 'Zwiebeln (erfunden)';
const LABEL = `23 ${FUNGHI}, klein`;

function menuWith(ingredients: readonly unknown[]): OrderingMenu {
  return OrderingMenuSchema.parse({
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
            variants: [{ id: SMALL, name: 'klein', price_cents: 850 }],
            options: [
              {
                id: ONION,
                name: ONION_NAME,
                surcharges: [{ variant_id: SMALL, surcharge_cents: 50 }],
              },
            ],
            ingredients,
          },
          {
            id: PLAIN_ID,
            name: 'Pizza Pur (erfunden)',
            item_number: '30',
            available: true,
            variants: [{ id: PLAIN_ONLY, name: 'normal', price_cents: 800 }],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

const INGREDIENTS = [
  { id: SAUCE, name: SAUCE_NAME, credit_cents: 0 },
  { id: MUSHROOMS, name: MUSHROOMS_NAME, credit_cents: 53 },
  { id: CORN, name: CORN_NAME, credit_cents: 60 },
];

// Krumm und ohne Bezug zur Karte: nur der Server nennt, was abgezogen wird.
const SERVER_CREDIT = 37;
const SERVER_SURCHARGE = 47;
const SERVER_REMOVAL_VALUE = 41;

function answerFor(draft: OrderQuoteDraft): PreviewOrderResult {
  const total = 1234;
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines: draft.items.map((item) => {
          const removed = item.removed_ingredient_ids ?? [];
          return {
            item_name: FUNGHI,
            item_number: '23',
            variant_name: 'klein',
            quantity: item.quantity,
            unit_price_cents: total,
            tax_rate: 'reduced',
            piece_total_cents: total,
            line_total_cents: total,
            tax_cents: 0,
            choices_snapshot: [],
            options_snapshot: (item.option_ids ?? []).map(() => ({
              name: ONION_NAME,
              surcharge_cents: SERVER_SURCHARGE,
            })),
            removals_snapshot: removed.map((id) =>
              id === MUSHROOMS
                ? { name: MUSHROOMS_NAME, credit_cents: SERVER_REMOVAL_VALUE }
                : { name: id === SAUCE ? SAUCE_NAME : CORN_NAME, credit_cents: 0 },
            ),
            credit_cents: removed.includes(MUSHROOMS) && item.option_ids ? SERVER_CREDIT : 0,
            offer: null,
          };
        }),
        item_totals: itemTotalsFor(draft.items, () => total),
        subtotal_cents: total,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: total, exceeds_limits: false },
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

function fakeApi(
  opts: {
    readonly menu?: OrderingMenu;
    readonly preview?: (draft: OrderQuoteDraft) => PreviewOrderResult | Promise<PreviewOrderResult>;
  } = {},
) {
  const previews: OrderQuoteDraft[] = [];
  const menuResult = (): GetMenuResult => ({
    status: 'ok',
    menu: opts.menu ?? menuWith(INGREDIENTS),
  });
  const api: NewOrderApi = {
    async getMenu() {
      return menuResult();
    },
    async previewOrder(draft) {
      previews.push(draft);
      return opts.preview === undefined ? answerFor(draft) : opts.preview(draft);
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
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
  };
  return { api, previews };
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
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        draftRef.current = next;
        setDraft(next);
        return true;
      }}
      previewDelayMs={DELAY_MS}
      connection="online"
      onSessionExpired={() => undefined}
      onDraftUpdate={() => undefined}
      onBeginSend={() => false}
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

function funghi(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, SMALL));
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function positionButton(): HTMLElement {
  return within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ });
}

async function openSheet(): Promise<void> {
  fireEvent.click(positionButton());
  await advance();
}

// Der Betrag trägt ein geschütztes Leerzeichen vor dem Euro-Zeichen.
function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ').trim();
}

function withoutSelect(): HTMLSelectElement {
  const select = within(sheet()).getByRole('combobox', { name: 'Ohne' });
  if (!(select instanceof HTMLSelectElement)) throw new Error('keine Auswahlliste');
  return select;
}

function offered(): string[] {
  return Array.from(withoutSelect().options).map((option) => readable(option.textContent));
}

async function chooseWithout(id: string): Promise<void> {
  fireEvent.change(withoutSelect(), { target: { value: id } });
  await advance();
  await advance(DELAY_MS);
}

function removedList(): HTMLElement {
  return within(sheet()).getByRole('list', { name: 'Weggelassen' });
}

function statusText(): string {
  return screen
    .getAllByRole('status')
    .map((node) => node.textContent ?? '')
    .join(' ');
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('Positionsblatt: Baustein „Ohne“', () => {
  it('steht zwischen Extras und Notiz', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await openSheet();

    const titles = within(sheet())
      .getAllByRole('heading', { level: 3 })
      .map((title) => title.textContent);
    expect(titles.slice(-2)).toEqual(['Extras', 'Ohne']);
    const withoutTitle = within(sheet()).getByRole('heading', { name: 'Ohne' });
    const note = within(sheet()).getByRole('textbox', { name: /^Notiz/ });
    expect(
      withoutTitle.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('fehlt bei einem Gericht ohne Zutaten', async () => {
    const draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), PLAIN_ID, PLAIN_ONLY));
    render(<DraftHolder api={fakeApi().api} initialDraft={draft} />);
    await advance();
    await openSheet();

    expect(within(sheet()).queryByRole('heading', { name: 'Ohne' })).toBeNull();
    expect(within(sheet()).queryByRole('combobox', { name: 'Ohne' })).toBeNull();
  });

  it('bietet die Zutaten in der Reihenfolge der Karte an, mit dem Wert nur als Anzeige', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await openSheet();

    expect(offered()).toEqual([
      '− Zutat weglassen',
      `− ${SAUCE_NAME}`,
      `− ${MUSHROOMS_NAME} · Ausgleich bis 0,53 €`,
      `− ${CORN_NAME} · Ausgleich bis 0,60 €`,
    ]);
  });

  it('nennt ohne Weggelassenes, dass Weglassen allein nicht billiger macht', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await openSheet();

    expect(
      within(sheet()).getByText(
        'Weglassen allein macht nicht billiger; es gleicht nur Extras aus (z. B. ohne Champignons, dafür Zwiebeln).',
      ),
    ).toBeDefined();
  });

  it('nimmt eine gewählte Zutat auf, fragt neu und sendet nur die Auswahl', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={funghi()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    const before = fake.previews.length;

    await chooseWithout(MUSHROOMS);

    expect(fake.previews.length).toBe(before + 1);
    expect(fake.previews.at(-1)?.items[0]).toEqual({
      item_id: FUNGHI_ID,
      variant_id: SMALL,
      quantity: 1,
      removed_ingredient_ids: [MUSHROOMS],
    });
    expect(within(removedList()).getByText(`− ${MUSHROOMS_NAME}`)).toBeDefined();
    expect(offered()).not.toContain(`− ${MUSHROOMS_NAME} · Ausgleich bis 0,53 €`);
    expect(statusText()).toContain(`ohne ${MUSHROOMS_NAME}`);
  });

  it('zeigt an der Zeile den Ausgleich laut Server, nicht den Wert der Karte', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    await chooseWithout(MUSHROOMS);

    const row = within(removedList()).getByRole('listitem');
    expect(readable(row.textContent)).toContain('Ausgleich bis 0,41 €');
    expect(row.textContent).not.toContain('0,53');
  });

  it('nennt eine Zutat ohne Wert „ohne Ausgleich“', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    await chooseWithout(SAUCE);

    expect(within(removedList()).getByRole('listitem').textContent).toContain('ohne Ausgleich');
  });

  it('nennt keinen Betrag an der Zeile, solange die Antwort des Servers fehlt', async () => {
    const pending = new Promise<PreviewOrderResult>(() => undefined);
    const fake = fakeApi({ preview: () => pending });
    render(<DraftHolder api={fake.api} initialDraft={funghi()} />);
    await advance();
    await openSheet();
    await chooseWithout(MUSHROOMS);

    const row = within(removedList()).getByRole('listitem');
    expect(row.textContent).not.toMatch(/€/);
    expect(row.textContent).not.toContain('ohne Ausgleich');
    expect(within(sheet()).queryByText(/^Ausgleich: −/)).toBeNull();
  });

  it('nennt den abgezogenen Ausgleich nur aus der Antwort des Servers', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    expandExtras(sheet());
    fireEvent.click(
      within(sheet()).getByRole('checkbox', { name: new RegExp(`^${escape(ONION_NAME)}`) }),
    );
    await advance();
    await advance(DELAY_MS);
    await chooseWithout(MUSHROOMS);

    expect(
      within(sheet()).getByText(
        'Ausgleich: −0,37 €. Weggelassenes gleicht hinzugefügte Extras aus.',
      ),
    ).toBeDefined();
  });

  it('nimmt eine Weglassung zurück und führt den Fokus zur nächsten', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={funghi()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    await chooseWithout(SAUCE);
    await chooseWithout(MUSHROOMS);

    fireEvent.click(
      within(sheet()).getByRole('button', { name: `ohne ${SAUCE_NAME} zurücknehmen` }),
    );
    await advance();
    await advance(DELAY_MS);

    expect(within(removedList()).queryByText(`− ${SAUCE_NAME}`)).toBeNull();
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('button', { name: `ohne ${MUSHROOMS_NAME} zurücknehmen` }),
    );
    expect(fake.previews.at(-1)?.items[0]?.removed_ingredient_ids).toEqual([MUSHROOMS]);
    expect(statusText()).toContain(`${SAUCE_NAME} wieder dabei`);
  });

  it('führt den Fokus nach der letzten Rücknahme auf die Auswahl', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await openSheet();
    await chooseWithout(SAUCE);

    fireEvent.click(
      within(sheet()).getByRole('button', { name: `ohne ${SAUCE_NAME} zurücknehmen` }),
    );
    await advance();

    expect(document.activeElement).toBe(withoutSelect());
    expect(listNames()).not.toContain('Weggelassen');
  });

  it('führt den Fokus auf den Knopf der Zeile, wenn nichts mehr zu wählen ist', async () => {
    const menu = menuWith([{ id: MUSHROOMS, name: MUSHROOMS_NAME, credit_cents: 53 }]);
    render(<DraftHolder api={fakeApi({ menu }).api} initialDraft={funghi()} />);
    await advance();
    await openSheet();
    await chooseWithout(MUSHROOMS);

    expect(within(sheet()).queryByRole('combobox', { name: 'Ohne' })).toBeNull();
    expect(document.activeElement).toBe(
      within(sheet()).getByRole('button', { name: `ohne ${MUSHROOMS_NAME} zurücknehmen` }),
    );
  });

  it('blättert mit den Pfeiltasten, ohne zu wählen, und nimmt mit Enter auf', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={funghi()} />);
    await advance();
    await openSheet();

    const select = withoutSelect();
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: SAUCE } });
    await advance();
    expect(within(sheet()).queryByRole('list', { name: 'Weggelassen' })).toBeNull();

    fireEvent.keyDown(withoutSelect(), { key: 'Enter' });
    await advance();
    expect(within(removedList()).getByText(`− ${SAUCE_NAME}`)).toBeDefined();
  });

  it('nennt Vorlesern die Bedienung der Liste', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={funghi()} />);
    await advance();
    await openSheet();

    const hint = document.getElementById(withoutSelect().getAttribute('aria-describedby') ?? '');
    expect(hint?.querySelector('.visually-hidden')?.textContent).toContain(
      'Mit den Pfeiltasten wählen, mit Enter aufnehmen.',
    );
  });

  it('führt den Fokus auf die Überschrift, wenn mit der letzten Zutat der Baustein verschwindet', async () => {
    const start = funghi();
    const line = start.lines[0];
    if (line === undefined) throw new Error('test setup');
    const gone = '0d9d0d9d-0d9d-4d9d-8d9d-000000000099';
    const draft = { ...start, lines: [{ ...line, removedIngredientIds: [gone] }] };
    render(<DraftHolder api={fakeApi({ menu: menuWith([]) }).api} initialDraft={draft} />);
    await advance();
    await openSheet();

    fireEvent.click(
      within(sheet()).getByRole('button', { name: 'Zutat nicht mehr auf der Karte entfernen' }),
    );
    await advance();

    expect(within(sheet()).queryByRole('heading', { name: 'Ohne' })).toBeNull();
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { level: 2 }));
  });

  it('wirkt bei „Alle“ auf jedes Stück', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={ok(changeQuantity(funghi(), 'p1', 1))} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Alle alle/ }));
    await advance();

    await chooseWithout(MUSHROOMS);

    expect(fake.previews.at(-1)?.items).toEqual([
      {
        item_id: FUNGHI_ID,
        variant_id: SMALL,
        quantity: 2,
        removed_ingredient_ids: [MUSHROOMS],
      },
    ]);
  });

  it('wirkt ohne „Alle“ nur auf das gewählte Stück und nennt es in dessen Beschreibung', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={ok(changeQuantity(funghi(), 'p1', 1))} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();

    await chooseWithout(MUSHROOMS);

    expect(fake.previews.at(-1)?.items.map((item) => item.removed_ingredient_ids)).toEqual([
      [MUSHROOMS],
      undefined,
    ]);
    const pieces = within(sheet()).getByRole('button', { name: /^Stück 1:/ });
    expect(pieces.textContent).toContain(`− ${MUSHROOMS_NAME}`);
    expect(within(sheet()).getByRole('button', { name: /^Stück 2:/ }).textContent).not.toContain(
      MUSHROOMS_NAME,
    );
  });

  it('bietet für ein anderes Stück wieder dieselbe Auswahl an', async () => {
    render(
      <DraftHolder api={fakeApi().api} initialDraft={ok(changeQuantity(funghi(), 'p1', 1))} />,
    );
    await advance();
    await openSheet();
    await chooseWithout(MUSHROOMS);

    fireEvent.click(within(sheet()).getByRole('button', { name: /^Stück 2:/ }));
    await advance();

    expect(within(sheet()).queryByRole('list', { name: 'Weggelassen' })).toBeNull();
    expect(offered()).toContain(`− ${MUSHROOMS_NAME} · Ausgleich bis 0,53 €`);
  });

  it('markiert eine Zutat, die nicht mehr auf der Karte steht, und lässt sie entfernen', async () => {
    const start = funghi();
    const line = start.lines[0];
    if (line === undefined) throw new Error('test setup');
    const gone = '0d9d0d9d-0d9d-4d9d-8d9d-000000000099';
    const draft = { ...start, lines: [{ ...line, removedIngredientIds: [gone] }] };
    render(<DraftHolder api={fakeApi().api} initialDraft={draft} />);
    await advance();
    await openSheet();

    const row = within(removedList()).getByRole('listitem');
    expect(row.textContent).toContain('Zutat nicht mehr auf der Karte');
    fireEvent.click(
      within(row).getByRole('button', { name: 'Zutat nicht mehr auf der Karte entfernen' }),
    );
    await advance();
    expect(within(sheet()).queryByRole('list', { name: 'Weggelassen' })).toBeNull();
  });
});

describe('Bestellzettel: Weggelassenes', () => {
  it('steht vor den Extras, als „− Champignons, + Zwiebeln“', async () => {
    const start = funghi();
    const line = start.lines[0];
    if (line === undefined) throw new Error('test setup');
    const draft = {
      ...start,
      lines: [{ ...line, optionIds: [ONION], removedIngredientIds: [MUSHROOMS] }],
    };
    render(<DraftHolder api={fakeApi().api} initialDraft={draft} />);
    await advance();

    expect(
      within(positionButton()).getByText(`− ${MUSHROOMS_NAME}, + ${ONION_NAME}`),
    ).toBeDefined();
    expect(positionButton().textContent).toContain(LABEL);
  });

  it('nennt einen gewählten Eintrag auch ohne geladene Karte, nie still nichts', async () => {
    const start = funghi();
    const line = start.lines[0];
    if (line === undefined) throw new Error('test setup');
    const draft = { ...start, lines: [{ ...line, removedIngredientIds: [MUSHROOMS] }] };
    const fake = fakeApi();
    const api: NewOrderApi = {
      ...fake.api,
      getMenu: async () => ({ status: 'network' }),
    };
    render(<DraftHolder api={api} initialDraft={draft} />);
    await advance();
    await advance(DELAY_MS);

    // Die Rechnung nennt, was weggelassen ist.
    expect(ticket().textContent).toContain(`− ${MUSHROOMS_NAME}`);
  });
});

// Der Inhaber entfernt eine Zutat, während ein Entwurf sie noch weglässt: Die geladene Karte kennt sie noch, der
// Server lehnt die Position ab (ADR 0049 Punkt 4).
describe('Zutat, die der Inhaber inzwischen entfernt hat', () => {
  function rejectedPreview(): PreviewOrderResult {
    return {
      status: 'ok',
      preview: OrderPreviewResponseSchema.parse({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'not_found', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'not_found' },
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
      }),
    };
  }

  function draftWithout(): OrderDraft {
    const start = funghi();
    const line = start.lines[0];
    if (line === undefined) throw new Error('test setup');
    return { ...start, lines: [{ ...line, removedIngredientIds: [MUSHROOMS] }] };
  }

  it('zeigt an der Position einen Satz statt eines allgemeinen Fehlers', async () => {
    const fake = fakeApi({ preview: rejectedPreview });
    render(<DraftHolder api={fake.api} initialDraft={draftWithout()} />);
    await advance();
    await advance(DELAY_MS);

    expect(ticket().textContent).toContain('nicht mehr auf der Karte');
    expect(ticket().textContent).toContain(`− ${MUSHROOMS_NAME}`);
  });

  it('wird wieder rechenbar, sobald die Zutat aus der Position genommen ist', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        (draft.items[0]?.removed_ingredient_ids ?? []).length > 0
          ? rejectedPreview()
          : answerFor(draft),
    });
    render(<DraftHolder api={fake.api} initialDraft={draftWithout()} />);
    await advance();
    await advance(DELAY_MS);
    await openSheet();

    fireEvent.click(
      within(sheet()).getByRole('button', { name: `ohne ${MUSHROOMS_NAME} zurücknehmen` }),
    );
    await advance();
    await advance(DELAY_MS);

    expect(ticket().textContent).not.toContain('nicht mehr auf der Karte');
  });
});

describe('Positionsblatt: Stückwechsel mit Extras und „Ohne“', () => {
  // Extras und „Ohne“ stehen beide im Blatt und hängen sich beim Stückwechsel neu ein. Beide dürfen danach
  // nur je einmal da stehen; sonst griffe ein Tipp ins Leere (zwei gleiche Kästchen).
  it('zeigt die Extras nach dem Wechsel auf ein anderes Stück nur einmal', async () => {
    const twoPieces = ok(changeQuantity(funghi(), 'p1', 1));
    render(<DraftHolder api={fakeApi().api} initialDraft={twoPieces} />);
    await advance();
    await openSheet();
    expandExtras(sheet());

    fireEvent.click(
      within(sheet()).getByRole('checkbox', { name: new RegExp(`^${escape(ONION_NAME)}`) }),
    );
    await advance();
    fireEvent.click(within(sheet()).getByRole('button', { name: /^Stück 2:/ }));
    await advance();

    expect(within(sheet()).getAllByRole('region', { name: 'Extras' })).toHaveLength(1);
    expect(within(sheet()).getAllByRole('region', { name: 'Ohne' })).toHaveLength(1);
  });
});

function listNames(): string[] {
  return within(sheet())
    .queryAllByRole('list')
    .map((list) => list.getAttribute('aria-label') ?? '');
}
