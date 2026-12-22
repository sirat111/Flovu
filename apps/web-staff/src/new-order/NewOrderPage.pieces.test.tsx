import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ORDER_POSITIONS,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { historySettled } from '../../test/history-settle';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  changeQuantity,
  createDraft,
  setManualTotal,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { withExtra, withNote } from './draft-lines.test-support';
import { showExtras } from './extras-list.test-support';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Stücke im Positionsblatt (Prototyp annahme-bestellung, `lineSheet`): Das Blatt zieht alle Positionen
// desselben Gerichts als einzelne Stücke zusammen. Größe, Extras und Notiz wirken auf das gewählte Stück
// oder auf alle. Beträge kommen nur aus der Antwort des Servers; ohne aktuelle Antwort steht kein
// Stückpreis und kein Teil-Betrag da. Der Zettel steht hinter dem Blatt immer schon so da wie nach dem
// Schließen: gleiche Stücke sind gebündelt, und Öffnen und Schließen ohne Änderung ändern nichts am Zettel
// und fragen nicht neu. Die Uhr ist gefälscht (Fake-Timer), die Tipp-Pause hereingereicht. Erfundene
// Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d3';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000001';
const ONION = '0b8b0b8b-0b8b-4b8b-8b8b-000000000002';
const TRUFFLE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000003';

const FUNGHI = 'Pizza Funghi (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';
const CHEESE_NAME = 'Extra Käse (erfunden)';
const ONION_NAME = 'Zwiebeln (erfunden)';
const TRUFFLE_NAME = 'Trüffel (erfunden)';
const NOTE = 'halb Salami, geheimer Text (erfunden)';

const FUNGHI_ITEM = {
  id: FUNGHI_ID,
  name: FUNGHI,
  item_number: '23',
  available: true,
  variants: [
    { id: FUNGHI_SMALL, name: 'klein', price_cents: 850 },
    { id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 },
  ],
  options: [
    {
      id: CHEESE,
      name: CHEESE_NAME,
      surcharges: [
        { variant_id: FUNGHI_SMALL, surcharge_cents: 100 },
        { variant_id: FUNGHI_LARGE, surcharge_cents: 150 },
      ],
    },
    {
      id: ONION,
      name: ONION_NAME,
      surcharges: [
        { variant_id: FUNGHI_SMALL, surcharge_cents: 50 },
        { variant_id: FUNGHI_LARGE, surcharge_cents: 80 },
      ],
    },
    // Nur für „groß“ gepflegt: mit „klein“ fällt es weg.
    {
      id: TRUFFLE,
      name: TRUFFLE_NAME,
      surcharges: [{ variant_id: FUNGHI_LARGE, surcharge_cents: 400 }],
    },
  ],
  ingredients: [],
};

function menuWith(available: boolean): OrderingMenu {
  return OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA_ID,
        name: 'Pizza',
        items: [
          { ...FUNGHI_ITEM, available },
          {
            id: COLA_ID,
            name: COLA,
            item_number: null,
            available: true,
            variants: [{ id: COLA_ONLY, name: '0,33 l', price_cents: 250 }],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });
}

// Krumme Beträge, die sich aus der Karte nicht ergeben: angezeigt werden darf nur, was der Server sagt.
const UNIT: Readonly<Record<string, number>> = {
  [FUNGHI_LARGE]: 1321,
  [FUNGHI_SMALL]: 987,
  [COLA_ONLY]: 333,
};
const SURCHARGE: Readonly<Record<string, number>> = { [CHEESE]: 111, [ONION]: 57, [TRUFFLE]: 413 };

function byKarte(quote: OrderQuoteDraft): PreviewOrderResult {
  const lines = quote.items.map((item) => {
    const unit = UNIT[item.variant_id] ?? 0;
    const options = (item.option_ids ?? []).map((id) => ({
      name: `Extra ${id}`,
      surcharge_cents: SURCHARGE[id] ?? 0,
    }));
    const each = options.reduce((sum, option) => sum + option.surcharge_cents, unit);
    return {
      item_name: item.item_id === COLA_ID ? COLA : FUNGHI,
      item_number: item.item_id === COLA_ID ? null : '23',
      variant_name: item.variant_id === FUNGHI_SMALL ? 'klein' : 'groß',
      quantity: item.quantity,
      unit_price_cents: unit,
      tax_rate: 'reduced',
      piece_total_cents: each,
      line_total_cents: each * item.quantity,
      tax_cents: 0,
      options_snapshot: options,
      ...LINE_WITHOUT_REMOVALS,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  return {
    status: 'ok',
    preview: OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines,
          item_totals: itemTotalsFor(
            quote.items,
            (_, index) => lines[index]?.line_total_cents ?? 0,
          ),
          subtotal_cents: subtotal,
          tax_cents: 0,
        },
        charge: { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
      },
      verdict: { ok: true },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    }),
  };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previews: OrderQuoteDraft[];
}

function fakeApi(
  opts: {
    readonly menu?: OrderingMenu;
    readonly preview?: (draft: OrderQuoteDraft) => PreviewOrderResult | Promise<PreviewOrderResult>;
  } = {},
): FakeApi {
  const previews: OrderQuoteDraft[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: opts.menu ?? menuWith(true) };
    },
    async previewOrder(draft) {
      previews.push(draft);
      return (opts.preview ?? byKarte)(draft);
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
  onChange,
  mounted = true,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly onChange?: (next: OrderDraft) => void;
  readonly mounted?: boolean;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  if (!mounted) return null;
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        draftRef.current = next;
        setDraft(next);
        onChange?.(next);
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

function large(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
}

function largeTimes(quantity: number): OrderDraft {
  let draft = large();
  for (let n = 1; n < quantity; n += 1) draft = ok(changeQuantity(draft, 'p1', 1));
  return draft;
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel', hidden: true });
}

function ticketLines(): string[] {
  return Array.from(ticket().querySelectorAll('.cart__line')).map((row) =>
    (row.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
}

function positionButtons(): HTMLElement[] {
  return within(ticket()).queryAllByRole('button', { name: /: Extras und Notiz$/, hidden: true });
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function button(name: string | RegExp): HTMLElement {
  return within(sheet()).getByRole('button', { name });
}

function pieceButton(n: number): HTMLElement {
  return button(new RegExp(`^Stück ${n}:`));
}

function allButton(): HTMLElement {
  return button(/^Alle alle \d+ gleich ändern$/);
}

function pieceRows(): string[] {
  return Array.from(sheet().querySelectorAll('.piece-row .piece')).map((piece) =>
    (piece.textContent ?? '').replace(/\s+/g, ' ').trim(),
  );
}

function forText(): string {
  return sheet().querySelector('.pos__for')?.textContent ?? '';
}

function priceText(): string {
  return (sheet().querySelector('.pos__price')?.textContent ?? '').replace(/\s/g, ' ');
}

function sizeChip(name: string): HTMLElement {
  return within(within(sheet()).getByRole('group', { name: 'Größe' })).getByRole('button', {
    name: new RegExp(`^${name}\\s`),
  });
}

function noteBox(): HTMLTextAreaElement {
  const box = within(sheet()).getByRole('textbox', { name: /^Notiz/ });
  if (!(box instanceof HTMLTextAreaElement)) throw new Error('kein Textfeld');
  return box;
}

const EXTRA_NAMES: Readonly<Record<string, string>> = {
  [CHEESE]: CHEESE_NAME,
  [ONION]: ONION_NAME,
  [TRUFFLE]: TRUFFLE_NAME,
};

// Die Kästchen stehen erst in der aufgeklappten Liste; nach einem Stückwechsel ist sie wieder zu.
function extraBox(name: string): HTMLElement {
  showExtras(sheet());
  return within(sheet()).getByRole('checkbox', { name: new RegExp(`^${escape(name)}`) });
}

// Ein Tipp auf das Kästchen des Extras: hakt an, was nicht angehakt ist, und umgekehrt.
function chooseExtra(optionId: string): void {
  const name = EXTRA_NAMES[optionId];
  if (name === undefined) throw new Error('test setup: unbekanntes Extra');
  fireEvent.click(extraBox(name));
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function said(): string {
  return screen
    .getAllByRole('status', { hidden: true })
    .map((el) => el.textContent ?? '')
    .join(' | ');
}

// Rendert die Seite, wartet die erste Antwort ab und öffnet die Position an Stelle `index`.
async function openAt(
  fake: FakeApi,
  draft: OrderDraft,
  index = 0,
  onChange?: (next: OrderDraft) => void,
): Promise<void> {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={draft}
      {...(onChange === undefined ? {} : { onChange })}
    />,
  );
  await advance(DELAY_MS);
  const opener = positionButtons()[index];
  if (opener === undefined) throw new Error('test setup: keine Position');
  fireEvent.click(opener);
  await advance();
}

async function done(): Promise<void> {
  fireEvent.click(button('Fertig'));
  await advance();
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

describe('NewOrderPage: Stücke im Blatt', () => {
  it('nennt bei zwei Stück „Stücke (2)“, „Alle“ und je Stück Nummer, Beschreibung und Preis', async () => {
    await openAt(fakeApi(), largeTimes(2));

    expect(within(sheet()).getByRole('heading', { name: 'Stücke (2)' })).toBeDefined();
    expect(allButton().getAttribute('aria-pressed')).toBe('false');
    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: groß · normal 13,21 €',
    ]);
    expect(button('Stück 1 entfernen')).toBeDefined();
    expect(button('Stück 2 entfernen')).toBeDefined();
    expect(button('Noch ein Stück')).toBeDefined();
  });

  it('steht über der Größe; „Änderungen gelten …“ steht dazwischen', async () => {
    await openAt(fakeApi(), largeTimes(2));

    const order = Array.from(sheet().querySelectorAll('h3, .pos__for')).map((el) =>
      (el.textContent ?? '').trim(),
    );

    expect(order.slice(0, 3)).toEqual(['Stücke (2)', 'Änderungen gelten für Stück 1.', 'Größe']);
  });

  it('wählt beim Öffnen das Stück der angetippten Position und setzt den Fokus darauf', async () => {
    await openAt(fakeApi(), largeTimes(2));

    const first = sheet().querySelector('.piece-row .piece');
    expect(first?.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(first);
    expect(allButton().getAttribute('aria-pressed')).toBe('false');
    expect(forText()).toBe('Änderungen gelten für Stück 1.');
  });

  it('zeigt bei einem Stück weder „Alle“ noch „Stück entfernen“, unten „Position entfernen“', async () => {
    await openAt(fakeApi(), large());

    expect(within(sheet()).getByRole('heading', { name: 'Stücke (1)' })).toBeDefined();
    expect(within(sheet()).queryByRole('button', { name: /^Alle/ })).toBeNull();
    expect(within(sheet()).queryByRole('button', { name: /^Stück \d+ entfernen$/ })).toBeNull();
    expect(button('Position entfernen')).toBeDefined();
    expect(forText()).toBe('Änderungen gelten für Stück 1.');
  });

  it('zieht alle Positionen desselben Gerichts zusammen und wählt das angetippte Stück', async () => {
    const two = ok(addItem(large(), COLA_ID, COLA_ONLY));
    const draft = ok(addItem(two, FUNGHI_ID, FUNGHI_SMALL));

    await openAt(fakeApi(), draft, 2);

    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: klein · normal 9,87 €',
    ]);
    expect(forText()).toBe('Änderungen gelten für Stück 2.');
    expect(sizeChip('klein').getAttribute('aria-pressed')).toBe('true');
  });

  it('nennt im Knopf „Alle N entfernen“ die Zahl der Stücke', async () => {
    await openAt(fakeApi(), largeTimes(3));

    expect(button('Alle 3 entfernen')).toBeDefined();
    expect(within(sheet()).queryByRole('button', { name: 'Position entfernen' })).toBeNull();
  });
});

describe('NewOrderPage: Beschreibung eines Stücks', () => {
  it('nennt Größe und Extras, sonst „normal“, und bei einer Notiz nur „mit Notiz“', async () => {
    await openAt(fakeApi(), largeTimes(2));

    chooseExtra(CHEESE);
    chooseExtra(ONION);
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await advance();

    const rows = sheet().querySelector('.pieces')?.textContent ?? '';
    expect(rows).toContain(`groß · + ${CHEESE_NAME}, + ${ONION_NAME} · mit Notiz`);
    expect(rows).toContain('groß · normal');
    expect(rows).not.toContain(NOTE);
  });

  it('nennt bei einem Gericht mit nur einer Größe keine Größe', async () => {
    await openAt(fakeApi(), ok(addItem(createDraft(DRAFT_ID, 'pickup'), COLA_ID, COLA_ONLY)));

    expect(pieceRows()).toEqual(['Stück 1: normal 3,33 €']);
  });
});

describe('NewOrderPage: Stück wählen und „Alle“', () => {
  it('„Alle“ sagt „Änderungen gelten für alle 2 Stück.“ und ändert nichts', async () => {
    const fake = fakeApi();
    await openAt(fake, largeTimes(2));
    const asked = fake.previews.length;

    fireEvent.click(allButton());
    await advance(DELAY_MS);

    expect(allButton().getAttribute('aria-pressed')).toBe('true');
    expect(forText()).toBe('Änderungen gelten für alle 2 Stück.');
    expect(said()).toContain('Änderungen gelten für alle 2 Stück.');
    expect(fake.previews).toHaveLength(asked);
  });

  it('nennt den Zusatz, wenn die Stücke verschieden sind', async () => {
    await openAt(fakeApi(), ok(addItem(large(), FUNGHI_ID, FUNGHI_SMALL)));

    fireEvent.click(allButton());
    await advance();

    const sentence = 'Änderungen gelten für alle 2 Stück, auch wenn sie bisher verschieden sind.';
    expect(forText()).toBe(sentence);
    expect(said()).toContain(sentence);
  });

  it('vergleicht beim Zusatz mit `sameLine`: Rand-Leerraum in der Notiz ist kein Unterschied', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    fireEvent.click(pieceButton(2));
    fireEvent.change(noteBox(), { target: { value: ` ${NOTE} ` } });
    fireEvent.click(allButton());
    await advance();

    expect(forText()).toBe('Änderungen gelten für alle 2 Stück.');
  });

  it('wählt ein Stück: Satz, Größe, Notiz und Ansage folgen, der Fokus steht auf dem Knopf', async () => {
    await openAt(fakeApi(), ok(addItem(large(), FUNGHI_ID, FUNGHI_SMALL)));

    const second = pieceButton(2);
    fireEvent.click(second);
    await advance();

    expect(second.getAttribute('aria-pressed')).toBe('true');
    expect(forText()).toBe('Änderungen gelten für Stück 2.');
    expect(sizeChip('klein').getAttribute('aria-pressed')).toBe('true');
    expect(said()).toContain('Änderungen gelten für Stück 2.');
    expect(document.activeElement).toBe(second);
  });

  it('zeigt in der Notiz den Text des gewählten Stücks', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.change(noteBox(), { target: { value: NOTE } });

    fireEvent.click(pieceButton(2));
    await advance();
    expect(noteBox().value).toBe('');

    fireEvent.click(pieceButton(1));
    await advance();
    expect(noteBox().value).toBe(NOTE);
  });

  it('nimmt beim Stückwechsel den Satz über entfernte Extras weg', async () => {
    await openAt(fakeApi(), largeTimes(2));
    chooseExtra(TRUFFLE);
    await advance();
    fireEvent.click(sizeChip('klein'));
    await advance();
    const sentence = `Größe klein. Entfernt: ${TRUFFLE_NAME}.`;
    expect(within(sheet()).getByText(sentence)).toBeDefined();

    fireEvent.click(pieceButton(2));
    await advance();

    expect(within(sheet()).queryByText(sentence)).toBeNull();
  });
});

describe('NewOrderPage: Änderungen an einem Stück oder an allen', () => {
  it('ändert die Größe nur am gewählten Stück; die Nummern bleiben, der Zettel teilt sich', async () => {
    const fake = fakeApi();
    await openAt(fake, largeTimes(3));
    fireEvent.click(pieceButton(2));
    fireEvent.click(sizeChip('klein'));
    await advance(DELAY_MS);

    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: klein · normal 9,87 €',
      'Stück 3: groß · normal 13,21 €',
    ]);
    expect(forText()).toBe('Änderungen gelten für Stück 2.');
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2 },
      { item_id: FUNGHI_ID, variant_id: FUNGHI_SMALL, quantity: 1 },
    ]);
  });

  it('ändert bei „Alle“ die Größe jedes Stücks, auch wenn das gezeigte sie schon hat', async () => {
    const fake = fakeApi();
    await openAt(fake, ok(addItem(large(), FUNGHI_ID, FUNGHI_SMALL)));
    fireEvent.click(allButton());
    await advance();
    expect(sizeChip('groß').getAttribute('aria-pressed')).toBe('true');

    fireEvent.click(sizeChip('groß'));
    await advance(DELAY_MS);

    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: groß · normal 13,21 €',
    ]);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2 },
    ]);
    expect(said()).toContain('Größe groß.');
  });

  it('nennt bei „Alle“ jedes weggefallene Extra einmal', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.click(allButton());
    chooseExtra(TRUFFLE);
    await advance();

    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(within(sheet()).getByText(`Größe klein. Entfernt: ${TRUFFLE_NAME}.`)).toBeDefined();
  });

  it('nimmt ein Extra bei „Alle“ überall auf und entfernt es überall', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.click(allButton());

    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    expect(pieceRows()).toEqual([
      `Stück 1: groß · + ${CHEESE_NAME} 14,32 €`,
      `Stück 2: groß · + ${CHEESE_NAME} 14,32 €`,
    ]);

    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: groß · normal 13,21 €',
    ]);
  });

  it('schreibt die Notiz bei „Alle“ in jedes Stück, ohne neue Vorschau', async () => {
    const fake = fakeApi();
    const changes: OrderDraft[] = [];
    await openAt(fake, largeTimes(2), 0, (next) => changes.push(next));
    fireEvent.click(allButton());
    const asked = fake.previews.length;

    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(changes.at(-1)?.lines.map((line) => line.note)).toEqual([NOTE]);
    expect(sheet().querySelector('.pieces')?.textContent).toContain('groß · normal · mit Notiz');
  });
});

describe('NewOrderPage: „Alle“ mit Extra an der Grenze', () => {
  // Zwei Stücke, das zweite schon mit der Höchstzahl an Extras.
  function secondFull(): OrderDraft {
    let draft = ok(addItem(large(), FUNGHI_ID, FUNGHI_LARGE));
    draft = ok(changeQuantity(draft, 'p1', -1));
    draft = ok(addItem(withNote(draft, 'p1', NOTE), FUNGHI_ID, FUNGHI_LARGE));
    for (let n = 0; n < MAX_POSITION_OPTIONS; n += 1) {
      draft = withExtra(
        draft,
        'p2',
        `0b8b0b8b-0b8b-4b8b-8b8b-${String(100 + n).padStart(12, '0')}`,
      );
    }
    return draft;
  }

  it('ändert gar nichts, sagt und zeigt, welches Stück die Grenze erreicht hat', async () => {
    const fake = fakeApi();
    const changes: OrderDraft[] = [];
    await openAt(fake, secondFull(), 0, (next) => changes.push(next));
    fireEvent.click(allButton());
    await advance(DELAY_MS);
    const asked = fake.previews.length;
    const before = pieceRows();
    // Gesperrt, weil ein Ziel-Stück voll ist: sichtbar mit Grund, antippbar.
    const cheese = extraBox(CHEESE_NAME);
    expect(cheese.getAttribute('aria-disabled')).toBe('true');
    expect(cheese.hasAttribute('disabled')).toBe(false);
    expect(
      document.getElementById(cheese.getAttribute('aria-describedby') ?? '')?.textContent,
    ).toBe(`Höchstens ${MAX_POSITION_OPTIONS} Extras je Position.`);

    chooseExtra(CHEESE);
    await advance(DELAY_MS);

    const text = `Stück 2 hat schon ${MAX_POSITION_OPTIONS} Extras. Nichts geändert.`;
    expect(within(sheet()).getByText(text)).toBeDefined();
    expect(said()).toContain(text);
    expect(said()).not.toContain(`${CHEESE_NAME} dazu`);
    expect(changes).toEqual([]);
    expect(fake.previews).toHaveLength(asked);
    expect(pieceRows()).toEqual(before);
    expect(allButton().getAttribute('aria-pressed')).toBe('true');
    // Der Fokus bleibt auf dem Kästchen: Das Blatt springt nicht.
    expect(extraBox(CHEESE_NAME).getAttribute('aria-checked')).not.toBe('true');
    expect(document.activeElement).toBe(extraBox(CHEESE_NAME));
  });
});

describe('NewOrderPage: Stand der Extras bei „Alle“', () => {
  const GHOST = '0b8b0b8b-0b8b-4b8b-8b8b-0000000000ff';

  // Zwei Stücke desselben Gerichts: das erste mit `optionId`, das zweite ohne.
  function firstWith(optionId: string): OrderDraft {
    return ok(addItem(withExtra(large(), 'p1', optionId), FUNGHI_ID, FUNGHI_LARGE));
  }

  it('zeigt ein Extra, das nur ein Teil der Stücke hat, als gemischt mit „bei 1 von 2 Stücken“', async () => {
    await openAt(fakeApi(), firstWith(CHEESE));
    fireEvent.click(allButton());
    await advance();

    const cheese = extraBox(CHEESE_NAME);
    expect(cheese.getAttribute('aria-checked')).toBe('mixed');
    expect(cheese.textContent ?? '').toContain('bei 1 von 2 Stücken');
    expect(cheese.querySelector('.check__box svg')).not.toBeNull();
    expect(extraBox(ONION_NAME).getAttribute('aria-checked')).toBe('false');
  });

  it('zeigt bei einem gewählten Stück nur dessen Stand, nie gemischt', async () => {
    await openAt(fakeApi(), firstWith(CHEESE));

    expect(extraBox(CHEESE_NAME).getAttribute('aria-checked')).toBe('true');
    fireEvent.click(pieceButton(2));
    await advance();
    expect(extraBox(CHEESE_NAME).getAttribute('aria-checked')).toBe('false');
    expect(extraBox(CHEESE_NAME).textContent ?? '').not.toContain('von 2 Stücken');
  });

  it('hakt ein gemischtes Extra mit einem Tipp bei allen Stücken an', async () => {
    const fake = fakeApi();
    await openAt(fake, firstWith(CHEESE));
    fireEvent.click(allButton());
    await advance();

    chooseExtra(CHEESE);
    await advance(DELAY_MS);

    expect(extraBox(CHEESE_NAME).getAttribute('aria-checked')).toBe('true');
    expect(extraBox(CHEESE_NAME).textContent ?? '').not.toContain('von 2 Stücken');
    expect(pieceRows()).toEqual([
      `Stück 1: groß · + ${CHEESE_NAME} 14,32 €`,
      `Stück 2: groß · + ${CHEESE_NAME} 14,32 €`,
    ]);
    expect(said()).toContain(`${CHEESE_NAME} dazu`);
    expect(document.activeElement).toBe(extraBox(CHEESE_NAME));
  });

  it('nimmt ein gemischtes Extra, das nicht mehr auf der Karte steht, mit einem Tipp überall heraus', async () => {
    await openAt(fakeApi(), firstWith(GHOST));
    fireEvent.click(allButton());
    await advance();
    const ghost = extraBox('Extra nicht mehr auf der Karte');
    expect(ghost.getAttribute('aria-checked')).toBe('mixed');
    expect(ghost.textContent ?? '').toContain('bei 1 von 2 Stücken');

    fireEvent.click(ghost);
    await advance(DELAY_MS);

    expect(
      within(sheet()).queryByRole('checkbox', { name: /nicht mehr auf der Karte/ }),
    ).toBeNull();
    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: groß · normal 13,21 €',
    ]);
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { name: 'Extras' }));
  });

  it('zeigt bei „Alle“ auch ein Extra, das nur ein späteres Stück hat, wenn die Karte für das Gericht keine Extras nennt', async () => {
    const cola = ok(addItem(createDraft(DRAFT_ID, 'pickup'), COLA_ID, COLA_ONLY));
    const both = ok(addItem(withExtra(cola, 'p1', GHOST), COLA_ID, COLA_ONLY));
    const [withGhost, plain] = both.lines;
    if (withGhost === undefined || plain === undefined) throw new Error('test setup: zwei Zeilen');
    // Das Stück ohne Extra zuerst: „Alle“ zeigt dessen Werte.
    await openAt(fakeApi(), { ...both, lines: [plain, withGhost] });
    expect(within(sheet()).queryByRole('heading', { name: 'Extras' })).toBeNull();

    fireEvent.click(allButton());
    await advance();

    const ghost = extraBox('Extra nicht mehr auf der Karte');
    expect(ghost.getAttribute('aria-checked')).toBe('mixed');
  });
});

describe('NewOrderPage: abgelehnter Entwurf im Blatt', () => {
  const STALE = 'Die Eingabe hat sich gerade geändert. Bitte noch einmal versuchen.';

  function renderRefusing(fake: FakeApi, draft: OrderDraft) {
    return render(
      <NewOrderPage
        timezone="Europe/Berlin"
        api={fake.api}
        draft={draft}
        onDraftChange={() => false}
        previewDelayMs={DELAY_MS}
        connection="online"
        onSessionExpired={() => undefined}
        onDraftUpdate={() => undefined}
        onBeginSend={() => false}
        onNewOrder={() => undefined}
        onShowOverview={() => undefined}
        onDiscard={() => undefined}
      />,
    );
  }

  async function openRefusing(): Promise<void> {
    renderRefusing(fakeApi(), largeTimes(2));
    await advance(DELAY_MS);
    const opener = positionButtons()[0];
    if (opener === undefined) throw new Error('test setup: keine Position');
    fireEvent.click(opener);
    await advance();
  }

  function expectRefused(): void {
    expect(within(sheet()).getByText(STALE)).toBeDefined();
    expect(said()).toContain(STALE);
    expect(pieceRows()).toEqual([
      'Stück 1: groß · normal 13,21 €',
      'Stück 2: groß · normal 13,21 €',
    ]);
  }

  it('nennt es bei einem Extra sichtbar und hörbar; die Stücke bleiben', async () => {
    await openRefusing();

    chooseExtra(CHEESE);
    await advance();

    expectRefused();
    expect(said()).not.toContain(`${CHEESE_NAME} dazu`);
  });

  it('nennt es bei „Noch ein Stück“ und „Stück entfernen“', async () => {
    await openRefusing();

    fireEvent.click(button('Noch ein Stück'));
    await advance();
    expectRefused();
    expect(said()).not.toContain('Stück 3 dazu');

    fireEvent.click(button('Stück 2 entfernen'));
    await advance();
    expectRefused();
    expect(said()).not.toContain('Stück entfernt');
  });

  it('nennt es bei „Alle N entfernen“; das Blatt bleibt offen', async () => {
    await openRefusing();

    fireEvent.click(button('Alle 2 entfernen'));
    await advance();

    expectRefused();
    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('schließt bei „Fertig“ trotzdem still: Das Bündeln beim Schließen ist nur Ordnung', async () => {
    renderRefusing(
      fakeApi(),
      withExtra(
        ok(addItem(withExtra(large(), 'p1', CHEESE), FUNGHI_ID, FUNGHI_LARGE)),
        'p2',
        CHEESE,
      ),
    );
    await advance(DELAY_MS);
    const opener = positionButtons()[0];
    if (opener === undefined) throw new Error('test setup: keine Position');
    fireEvent.click(opener);
    await advance();

    await done();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(said()).not.toContain(STALE);
  });
});

describe('NewOrderPage: Namen und Beschreibung der Knöpfe', () => {
  it('nennt den Stück-Knopf „Stück n: …“; sichtbar steht die Zahl', async () => {
    await openAt(fakeApi(), largeTimes(2));

    const piece = button(/^Stück 2: groß · normal 13,21\s€$/);

    expect(piece.querySelector('b')?.textContent).toBe('2');
    expect(piece.querySelector('.visually-hidden')?.textContent).toContain('Stück');
  });

  it('verbindet das gesperrte „Noch ein Stück“ mit dem Grund an der Grenze', async () => {
    await openAt(fakeApi(), largeTimes(MAX_POSITION_QUANTITY));

    const add = button('Noch ein Stück');

    const hint = document.getElementById(add.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(`Höchstens ${MAX_POSITION_QUANTITY} Stück.`);
  });

  it('verbindet das gesperrte „Noch ein Stück“ mit dem Grund „momentan aus“', async () => {
    await openAt(fakeApi({ menu: menuWith(false) }), large());

    const add = button('Noch ein Stück');

    const hint = document.getElementById(add.getAttribute('aria-describedby') ?? '');
    expect(hint?.textContent).toBe(`${FUNGHI} ist momentan aus. Eine Alternative anbieten.`);
  });

  it('beschreibt ein freies „Noch ein Stück“ nicht', async () => {
    await openAt(fakeApi(), large());

    expect(button('Noch ein Stück').hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('NewOrderPage: Beträge der Stücke', () => {
  it('nennt je Stück den eigenen Preis mit Aufpreis und unten die Summe aller Stücke', async () => {
    await openAt(fakeApi(), largeTimes(2));

    chooseExtra(CHEESE);
    await advance(DELAY_MS);

    expect(pieceRows()).toEqual([
      `Stück 1: groß · + ${CHEESE_NAME} 14,32 €`,
      'Stück 2: groß · normal 13,21 €',
    ]);
    expect(priceText()).toBe('2 Stück27,53 €');
  });

  it('nennt ohne aktuelle Antwort keinen Stückpreis und keinen Teil-Betrag, nur den Stand', async () => {
    await openAt(fakeApi(), largeTimes(2));
    expect(priceText()).toBe('2 Stück26,42 €');

    chooseExtra(CHEESE);
    await advance();

    expect(priceText()).toBe('2 StückPreis wird berechnet …');
    expect(sheet().querySelector('.pieces')?.textContent ?? '').not.toMatch(/€/);
  });

  it('nennt nach einer gescheiterten Vorschau nirgends in der Stückliste einen Betrag', async () => {
    await openAt(fakeApi({ preview: () => ({ status: 'network' }) }), largeTimes(2));

    expect(priceText()).toBe('2 StückPreis nicht verfügbar. Keinen Betrag nennen.');
    expect(sheet().querySelector('.pieces')?.textContent ?? '').not.toMatch(/€/);
  });

  it('nennt bei einer abgelehnten Position keinen Betrag, weder je Stück noch als Summe', async () => {
    const rejected = (): PreviewOrderResult => ({
      status: 'ok',
      preview: OrderPreviewResponseSchema.parse({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'item_unavailable', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'item_unavailable' },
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
    });
    await openAt(fakeApi({ preview: rejected }), largeTimes(2));

    expect(priceText()).toBe('2 StückPreis nicht verfügbar. Keinen Betrag nennen.');
    expect(sheet().querySelector('.pieces')?.textContent ?? '').not.toMatch(/€/);
  });

  it('zählt ein anderes Gericht nicht mit und addiert getrennt stehende Positionen', async () => {
    const two = ok(addItem(large(), COLA_ID, COLA_ONLY));

    await openAt(fakeApi(), ok(addItem(two, FUNGHI_ID, FUNGHI_SMALL)));

    expect(priceText()).toBe('2 Stück23,08 €');
  });

  it('sagt keinen Betrag an, gleich welche Aktion', async () => {
    await openAt(fakeApi(), largeTimes(2));
    const seen: string[] = [];
    const note = () => seen.push(said());

    fireEvent.click(allButton());
    await advance(DELAY_MS);
    note();
    fireEvent.click(pieceButton(2));
    await advance(DELAY_MS);
    note();
    fireEvent.click(sizeChip('klein'));
    await advance(DELAY_MS);
    note();
    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    note();
    fireEvent.click(button('Noch ein Stück'));
    await advance(DELAY_MS);
    note();
    fireEvent.click(button('Stück 1 entfernen'));
    await advance(DELAY_MS);
    note();
    fireEvent.click(button(/^Alle \d+ entfernen$/));
    await advance(DELAY_MS);
    note();

    expect(seen.join(' | ')).not.toMatch(/€/);
  });
});

describe('NewOrderPage: Noch ein Stück', () => {
  it('legt ein Stück wie das gezeigte an, ohne Extras und Notiz, wählt es und setzt den Fokus', async () => {
    await openAt(fakeApi(), large());
    chooseExtra(CHEESE);
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await advance(DELAY_MS);

    fireEvent.click(button('Noch ein Stück'));
    await advance(DELAY_MS);

    expect(within(sheet()).getByRole('heading', { name: 'Stücke (2)' })).toBeDefined();
    expect(pieceRows().at(1)).toBe('Stück 2: groß · normal 13,21 €');
    expect(noteBox().value).toBe('');
    expect(forText()).toBe('Änderungen gelten für Stück 2.');
    expect(said()).toContain('Stück 2 dazu');
    const rows = sheet().querySelectorAll('.piece-row .piece');
    expect(document.activeElement).toBe(rows[1]);
  });

  it(`nennt bei ${MAX_POSITION_QUANTITY} Stück die Grenze, nichts kommt dazu`, async () => {
    const fake = fakeApi();
    await openAt(fake, largeTimes(MAX_POSITION_QUANTITY));
    const asked = fake.previews.length;
    const add = button('Noch ein Stück');
    const text = `Höchstens ${MAX_POSITION_QUANTITY} Stück.`;

    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(add.hasAttribute('disabled')).toBe(false);
    expect(within(sheet()).getByText(text)).toBeDefined();

    fireEvent.click(add);
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(said()).toContain(text);
    expect(within(sheet()).getByRole('heading', { name: `Stücke (${MAX_POSITION_QUANTITY})` }));
  });

  it('nimmt bei einem Artikel „momentan aus“ nichts auf und nennt den Grund', async () => {
    const fake = fakeApi({ menu: menuWith(false) });
    await openAt(fake, large());
    const asked = fake.previews.length;
    const add = button('Noch ein Stück');
    const hint = `${FUNGHI} ist momentan aus. Eine Alternative anbieten.`;

    expect(add.getAttribute('aria-disabled')).toBe('true');
    expect(within(sheet()).getByText(hint)).toBeDefined();

    fireEvent.click(add);
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(said()).toContain(hint);
    expect(within(sheet()).getByRole('heading', { name: 'Stücke (1)' })).toBeDefined();
  });
});

describe('NewOrderPage: Stück entfernen', () => {
  it('entfernt das Stück, nummeriert neu und setzt den Fokus auf das nun gewählte', async () => {
    await openAt(fakeApi(), largeTimes(3));
    fireEvent.click(pieceButton(2));

    fireEvent.click(button('Stück 2 entfernen'));
    await advance(DELAY_MS);

    expect(within(sheet()).getByRole('heading', { name: 'Stücke (2)' })).toBeDefined();
    expect(forText()).toBe('Änderungen gelten für Stück 1.');
    expect(said()).toContain('Stück entfernt');
    expect(document.activeElement).toBe(sheet().querySelector('.piece-row .piece'));
    expect(ticketLines()).toEqual([expect.stringContaining('26,42 €')]);
  });

  it('lässt „Alle“ gewählt und setzt den Fokus darauf', async () => {
    await openAt(fakeApi(), largeTimes(3));
    fireEvent.click(allButton());

    fireEvent.click(button('Stück 3 entfernen'));
    await advance();

    expect(allButton().getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(allButton());
  });

  it('wählt bei einem letzten verbleibenden Stück dieses, „Alle“ fällt weg', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.click(allButton());

    fireEvent.click(button('Stück 2 entfernen'));
    await advance();

    expect(within(sheet()).queryByRole('button', { name: /^Alle/ })).toBeNull();
    expect(forText()).toBe('Änderungen gelten für Stück 1.');
    expect(button('Position entfernen')).toBeDefined();
  });

  it('„Alle N entfernen“ nimmt alle Positionen des Gerichts vom Zettel und schließt', async () => {
    const two = ok(addItem(largeTimes(2), COLA_ID, COLA_ONLY));
    await openAt(fakeApi(), ok(addItem(two, FUNGHI_ID, FUNGHI_SMALL)));

    fireEvent.click(button('Alle 3 entfernen'));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(positionButtons()).toHaveLength(1);
    expect(said()).toContain(`3 × 23 ${FUNGHI} entfernt`);
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { name: 'Bestellzettel' }),
    );
  });
});

describe('NewOrderPage: Öffnen und Schließen ohne Änderung', () => {
  const ways: readonly (readonly [string, () => Promise<void>])[] = [
    ['Fertig', done],
    [
      'Schleier',
      async () => {
        const scrim = document.querySelector('.scrim');
        if (scrim === null) throw new Error('kein Schleier');
        fireEvent.pointerDown(sheet());
        fireEvent.click(scrim, { detail: 1 });
        await advance();
      },
    ],
    [
      'Escape',
      async () => {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
        await advance();
      },
    ],
    [
      'Zurück-Taste',
      async () => {
        act(() => {
          window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
        });
        await advance();
      },
    ],
  ];

  for (const [way, close] of ways) {
    it(`${way}: keine Änderung am Zettel, keine Anfrage, die Summe steht durchgehend`, async () => {
      const fake = fakeApi();
      const changes: OrderDraft[] = [];
      const two = ok(addItem(largeTimes(2), COLA_ID, COLA_ONLY));
      const draft = ok(addItem(two, FUNGHI_ID, FUNGHI_SMALL));
      await openAt(fake, draft, 0, (next) => changes.push(next));
      const asked = fake.previews.length;
      const before = ticketLines();
      const sum = ticket().querySelector('.ticket__foot')?.textContent ?? '';
      expect(sum).toMatch(/€/);

      // Schon direkt nach dem Öffnen, vor der Tipp-Pause.
      expect(ticketLines()).toEqual(before);
      expect(ticket().querySelector('.ticket__foot')?.textContent).toBe(sum);

      await close();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(ticketLines()).toEqual(before);
      expect(ticket().querySelector('.ticket__foot')?.textContent).toBe(sum);

      await advance(DELAY_MS * 2);

      expect(fake.previews).toHaveLength(asked);
      expect(changes).toEqual([]);
      expect(ticketLines()).toEqual(before);
    });
  }

  it('wählt man Stücke und „Alle“, ändert das nichts am Zettel und fragt nicht neu', async () => {
    const fake = fakeApi();
    const changes: OrderDraft[] = [];
    await openAt(fake, largeTimes(2), 0, (next) => changes.push(next));
    const asked = fake.previews.length;

    fireEvent.click(pieceButton(2));
    fireEvent.click(allButton());
    await advance(DELAY_MS);
    await done();
    await advance(DELAY_MS);

    expect(changes).toEqual([]);
    expect(fake.previews).toHaveLength(asked);
  });
});

describe('NewOrderPage: Zettel hinter dem Blatt und Bündeln beim Schließen', () => {
  async function twoDifferentThenSame(close: () => Promise<void>): Promise<void> {
    const fake = fakeApi();
    await openAt(fake, largeTimes(2));
    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    expect(positionButtons()).toHaveLength(2);

    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    await close();
    await advance(DELAY_MS);

    expect(positionButtons()).toHaveLength(1);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2 },
    ]);
    expect(document.activeElement).toBe(positionButtons()[0]);
  }

  it('Fertig bündelt gleiche Stücke zu einer Position und setzt den Fokus darauf', async () => {
    await twoDifferentThenSame(done);
  });

  it('Escape bündelt genauso', async () => {
    await twoDifferentThenSame(async () => {
      fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
      await advance();
    });
  });

  it('die Zurück-Taste bündelt genauso', async () => {
    await twoDifferentThenSame(async () => {
      act(() => {
        window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
      });
      await advance();
    });
  });

  it('der Zettel zeigt hinter dem Blatt dieselbe Fassung wie das Blatt: Zeilen und Summe gehören zusammen', async () => {
    await openAt(fakeApi(), largeTimes(2));
    chooseExtra(CHEESE);
    await advance(DELAY_MS);

    expect(priceText()).toBe('2 Stück27,53 €');
    expect(ticketLines()).toEqual([
      expect.stringContaining('14,32 €'),
      expect.stringContaining('13,21 €'),
    ]);
    expect(
      (ticket().querySelector('.ticket__foot')?.textContent ?? '').replace(/\s/g, ' '),
    ).toContain('27,53 €');
  });

  it('Schließen fragt nach einer Änderung nicht noch einmal: der Zettel stand schon gebündelt', async () => {
    const fake = fakeApi();
    await openAt(fake, largeTimes(2));
    chooseExtra(CHEESE);
    await advance(DELAY_MS);
    const asked = fake.previews.length;
    const before = ticketLines();

    await done();
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(ticketLines()).toEqual(before);
  });

  it('lässt nach dem Aushängen mit offenem Blatt einen gültigen, gebündelten Zettel zurück', async () => {
    const fake = fakeApi();
    const changes: OrderDraft[] = [];
    const draft = largeTimes(3);
    const view = render(
      <DraftHolder api={fake.api} initialDraft={draft} onChange={(next) => changes.push(next)} />,
    );
    await advance(DELAY_MS);
    const opener = positionButtons()[0];
    if (opener === undefined) throw new Error('test setup: keine Position');
    fireEvent.click(opener);
    await advance();
    chooseExtra(CHEESE);
    await advance();

    view.rerender(
      <DraftHolder
        api={fake.api}
        initialDraft={draft}
        onChange={(next) => changes.push(next)}
        mounted={false}
      />,
    );

    expect(changes.at(-1)?.lines.map((line) => line.quantity)).toEqual([1, 2]);
    // Das ausgehängte Blatt nimmt seinen Eintrag im Verlauf zurück; der Schritt kommt erst danach an.
    await historySettled();
  });

  it(`hält ${MAX_ORDER_POSITIONS} Positionen ein und sagt es im Blatt`, async () => {
    let draft = largeTimes(2);
    for (let n = 1; n < MAX_ORDER_POSITIONS; n += 1) {
      draft = ok(addItem(draft, COLA_ID, `0a7a0a7a-0a7a-4a7a-8a7a-${String(n).padStart(12, '0')}`));
    }
    await openAt(fakeApi(), draft);

    chooseExtra(CHEESE);
    await advance();

    const text = `Höchstens ${MAX_ORDER_POSITIONS} Positionen je Bestellung.`;
    expect(within(sheet()).getByText(text)).toBeDefined();
    expect(said()).toContain(text);
    expect(pieceRows().at(0)).toContain('groß · normal');

    fireEvent.click(pieceButton(2));
    await advance();
    expect(within(sheet()).queryByText(text)).toBeNull();
  });

  it('nimmt einen Hinweis aus dem Blatt beim Schließen auch vom Zettel', async () => {
    let draft = largeTimes(2);
    for (let n = 1; n < MAX_ORDER_POSITIONS; n += 1) {
      draft = ok(addItem(draft, COLA_ID, `0a7a0a7a-0a7a-4a7a-8a7a-${String(n).padStart(12, '0')}`));
    }
    await openAt(fakeApi(), draft);
    chooseExtra(CHEESE);
    await advance();

    await done();

    const text = `Höchstens ${MAX_ORDER_POSITIONS} Positionen je Bestellung.`;
    expect(within(ticket()).queryByText(text)).toBeNull();
  });

  it('lässt einen gesetzten Gesamtpreis stehen', async () => {
    const fake = fakeApi();
    await openAt(fake, ok(setManualTotal(largeTimes(2), 2000)));

    chooseExtra(CHEESE);
    await advance(DELAY_MS);

    expect(fake.previews.at(-1)?.manual_total_cents).toBe(2000);
  });

  it('erledigt die Ablehnung einer Position mit der Änderung am Stück', async () => {
    const start = withExtra(largeTimes(2), 'p1', ONION);
    const sent = submitDraft(start, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const draft = applySendOutcome(sent.draft, sent.body, {
      status: 'rejected',
      error: 'item_unavailable',
      paths: [],
    });
    const changes: OrderDraft[] = [];
    await openAt(fakeApi(), draft, 0, (next) => changes.push(next));

    chooseExtra(CHEESE);
    await advance();

    expect(changes.at(-1)?.submission).toMatchObject({ kind: 'editing', rejection: null });
  });
});

describe('NewOrderPage: stabiles Blatt', () => {
  it('hängt beim Stückwechsel, bei „Alle“, „Noch ein Stück“ und „Stück entfernen“ nicht neu ein', async () => {
    await openAt(fakeApi(), largeTimes(2));
    const dialog = sheet();
    const note = noteBox();

    fireEvent.click(pieceButton(2));
    await advance();
    fireEvent.click(allButton());
    await advance();
    fireEvent.click(button('Noch ein Stück'));
    await advance();
    fireEvent.click(button('Stück 1 entfernen'));
    await advance();
    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(sheet()).toBe(dialog);
    expect(noteBox()).toBe(note);
  });

  it('behält den Tipp-Schutz über den Stückwechsel: eine Berührung gilt weiter', async () => {
    await openAt(fakeApi(), largeTimes(2));
    fireEvent.pointerDown(sheet(), { pointerId: 1, pointerType: 'touch' });

    fireEvent.click(pieceButton(2), { detail: 1 });
    await advance();
    fireEvent.click(allButton(), { detail: 1 });
    await advance();

    expect(allButton().getAttribute('aria-pressed')).toBe('true');
  });

  it('lässt beim Tippen dasselbe Feld mit dem Fokus und dem Cursor stehen, auch bei „mit Notiz“', async () => {
    await openAt(fakeApi(), largeTimes(2));
    const box = noteBox();
    box.focus();
    expect(sheet().querySelector('.pieces')?.textContent).not.toContain('mit Notiz');

    box.setRangeText('Hallo', 0, 0, 'end');
    fireEvent.change(box, { target: { value: box.value } });
    await advance();

    expect(noteBox()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.selectionStart).toBe(5);
    expect(sheet().querySelector('.pieces')?.textContent).toContain('mit Notiz');
  });
});

describe('NewOrderPage: Verlauf bei den Stücken', () => {
  it('legt pro offenem Blatt genau einen Eintrag an; die Stücke lösen weder pushState noch back aus', async () => {
    const push = vi.spyOn(window.history, 'pushState');
    const back = vi.spyOn(window.history, 'back');
    await openAt(fakeApi(), largeTimes(3));
    expect(push).toHaveBeenCalledTimes(1);

    fireEvent.click(pieceButton(2));
    await advance();
    fireEvent.click(allButton());
    await advance();
    fireEvent.click(button('Noch ein Stück'));
    await advance();
    fireEvent.click(button('Stück 1 entfernen'));
    await advance();
    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(push).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();

    await done();
    expect(back).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(1);
  });
});
