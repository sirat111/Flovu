import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type ComboChoiceError,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  changeQuantity,
  chooseComboSuggestion,
  createDraft,
  quoteKeyOf,
  removeLine,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { stageTicketArea, stubResizeObserver } from './combo-reveal.test-support';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Kombi auf dem Bestellzettel (ADR 0065 Punkt 6, Nachtrag 2026-11-19; Prototyp annahme-bestellung, Zustände kombi bis
// kombiweg): Der Vorschlag ist eine ruhige Zeile über der Summe, „Wählen“ bindet die Positionen (Menge über 1 wird
// aufgeteilt), die gewählte Kombi steht als Block mit Kombipreis und Teilen da, „Kombi lösen“ nimmt sie zurück.
// Ablehnungen stehen an der Gruppe und sperren das Anlegen. Alle Beträge kommen aus der Antwort des Servers: Die
// Karte des Tablets kennt bewusst andere Preise. Fake-Timer, erfundene Testdaten.

const DELAY_MS = 400;
// Donnerstag, 22.10.2026, 12:00 in Berlin.
const NOW = Date.parse('2026-10-22T10:00:00.000Z');
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000002a0';
const CATEGORY = '0f6f0f6f-0f6f-4f6f-8f6f-0000000002a0';
const MARGHERITA = '0f6f0f6f-0f6f-4f6f-8f6f-0000000002a1';
const SALAMI = '0f6f0f6f-0f6f-4f6f-8f6f-0000000002a2';
const SALAD = '0f6f0f6f-0f6f-4f6f-8f6f-0000000002a3';
const COLA = '0f6f0f6f-0f6f-4f6f-8f6f-0000000002a4';
const MARGHERITA_L = '0a7a0a7a-0a7a-4a7a-8a7a-0000000002a1';
const SALAMI_L = '0a7a0a7a-0a7a-4a7a-8a7a-0000000002a2';
const SALAD_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-0000000002a3';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-0000000002a4';
const CHAMPIGNONS = '0b8b0b8b-0b8b-4b8b-8b8b-0000000002a1';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-0000000002a2';
const DUO = '0c8c0c8c-0c8c-4c8c-8c8c-0000000002a1';
const FAMILY = '0c8c0c8c-0c8c-4c8c-8c8c-0000000002a2';

const DUO_NAME = 'Duo (erfunden)';
const FAMILY_NAME = 'Familienabend (erfunden)';
const OFFER_NAME: Readonly<Record<string, string>> = { [DUO]: DUO_NAME, [FAMILY]: FAMILY_NAME };

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: CATEGORY,
      name: 'Pizza',
      items: [
        {
          id: MARGHERITA,
          name: 'Margherita (erfunden)',
          item_number: '21',
          available: true,
          variants: [{ id: MARGHERITA_L, name: 'groß', price_cents: 950 }],
          options: [],
          ingredients: [],
        },
        {
          id: SALAMI,
          name: 'Salami (erfunden)',
          item_number: '22',
          available: true,
          variants: [{ id: SALAMI_L, name: 'groß', price_cents: 1050 }],
          options: [
            {
              id: CHAMPIGNONS,
              name: 'Champignons (erfunden)',
              surcharges: [{ variant_id: SALAMI_L, surcharge_cents: 100 }],
            },
            {
              id: CHEESE,
              name: 'Extra Käse (erfunden)',
              surcharges: [{ variant_id: SALAMI_L, surcharge_cents: 100 }],
            },
          ],
          ingredients: [],
        },
        {
          id: SALAD,
          name: 'Salat (erfunden)',
          item_number: '41',
          available: true,
          variants: [{ id: SALAD_ONLY, name: 'Standard', price_cents: 550 }],
          options: [],
          ingredients: [],
        },
        {
          id: COLA,
          name: 'Cola (erfunden)',
          item_number: '90',
          available: true,
          variants: [{ id: COLA_ONLY, name: 'Standard', price_cents: 250 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

// Was der Server rechnet; die Karte des Tablets kennt andere Beträge.
const SERVER: Readonly<
  Record<string, { name: string; no: string; variant: string; list: number }>
> = {
  [MARGHERITA_L]: { name: 'Margherita (erfunden)', no: '21', variant: 'groß', list: 1000 },
  [SALAMI_L]: { name: 'Salami (erfunden)', no: '22', variant: 'groß', list: 1100 },
  [SALAD_ONLY]: { name: 'Salat (erfunden)', no: '41', variant: 'Standard', list: 600 },
  [COLA_ONLY]: { name: 'Cola (erfunden)', no: '90', variant: 'Standard', list: 300 },
};
const OPTION: Readonly<Record<string, { name: string; surcharge: number }>> = {
  [CHAMPIGNONS]: { name: 'Champignons (erfunden)', surcharge: 150 },
  [CHEESE]: { name: 'Extra Käse (erfunden)', surcharge: 200 },
};
const COMBO_PRICE: Readonly<Record<string, number>> = { [DUO]: 1150, [FAMILY]: 2050 };

type QuoteItem = OrderQuoteDraft['items'][number];

interface Suggested {
  readonly offer_id: string;
  readonly item_indexes: readonly number[];
  readonly saving: number;
}

interface Rejected {
  readonly error: ComboChoiceError;
  readonly combo_index: number;
  readonly item_index: number | null;
}

interface Scenario {
  readonly suggest?: (draft: OrderQuoteDraft) => readonly Suggested[];
  readonly reject?: (draft: OrderQuoteDraft) => Rejected | null;
  // Stelle einer Position, die der Server als „aus“ ablehnt.
  readonly unavailableAt?: number;
}

function serverOf(item: QuoteItem) {
  const server = SERVER[item.variant_id];
  if (server === undefined) throw new Error('test: unbekannte Größe');
  return server;
}

// Duo = eine Pizza und eine Cola, aus den freien Stücken in Reihenfolge der Positionen, je Vorschlag 1,50 € Ersparnis.
function duoSuggestions(draft: OrderQuoteDraft): readonly Suggested[] {
  const free = draft.items.map((item) => item.quantity);
  for (const combo of draft.combos ?? []) {
    for (const index of combo.item_indexes) free[index] = (free[index] ?? 0) - 1;
  }
  const take = (ids: readonly string[]): number => {
    const at = draft.items.findIndex(
      (item, index) => ids.includes(item.item_id) && (free[index] ?? 0) > 0,
    );
    if (at >= 0) free[at] = (free[at] ?? 0) - 1;
    return at;
  };
  const out: Suggested[] = [];
  for (;;) {
    const pizza = take([MARGHERITA, SALAMI]);
    const cola = take([COLA]);
    if (pizza < 0 || cola < 0) return out;
    out.push({ offer_id: DUO, item_indexes: [pizza, cola].sort((a, b) => a - b), saving: 150 });
  }
}

function answerFor(draft: OrderQuoteDraft, scenario: Scenario): PreviewOrderResult {
  const rejected = draft.combos === undefined ? null : (scenario.reject?.(draft) ?? null);
  const accepted = rejected === null ? (draft.combos ?? []) : [];
  const shares = new Map<number, number>();
  const groups = accepted.map((combo, at) => {
    const lists = combo.item_indexes.map((index) => {
      const item = draft.items[index];
      if (item === undefined) throw new Error('test: Stelle ohne Position');
      return serverOf(item).list;
    });
    const listSum = lists.reduce((sum, list) => sum + list, 0);
    const price = COMBO_PRICE[combo.offer_id] ?? 1;
    const parts = lists.map((list) => Math.floor((price * list) / listSum));
    parts[0] = (parts[0] ?? 0) + price - parts.reduce((sum, part) => sum + part, 0);
    combo.item_indexes.forEach((index, k) => shares.set(index, parts[k] ?? 0));
    return {
      group_no: at + 1,
      offer_id: combo.offer_id,
      name: OFFER_NAME[combo.offer_id] ?? 'Kombi (erfunden)',
      combo_price_cents: price,
      list_price_sum_cents: listSum,
      pieces: combo.item_indexes.map((index, k) => ({
        item_index: index,
        list_price_cents: lists[k] ?? 0,
        share_cents: parts[k] ?? 0,
      })),
    };
  });
  const lines = draft.items.map((item, index) => {
    const server = serverOf(item);
    const share = shares.get(index);
    const unit = share ?? server.list;
    // In der Kombi sind Champignons inklusive (zu 0 €), andere Extras kosten weiter.
    const options = (item.option_ids ?? []).map((id) => {
      const option = OPTION[id];
      if (option === undefined) throw new Error('test: unbekanntes Extra');
      return share !== undefined && id === CHAMPIGNONS
        ? { name: option.name, surcharge_cents: 0, included: true as const }
        : { name: option.name, surcharge_cents: option.surcharge };
    });
    const piece = unit + options.reduce((sum, option) => sum + option.surcharge_cents, 0);
    return {
      item_name: server.name,
      item_number: server.no,
      variant_name: server.variant,
      quantity: item.quantity,
      unit_price_cents: unit,
      tax_rate: 'reduced',
      piece_total_cents: piece,
      line_total_cents: piece * item.quantity,
      tax_cents: 0,
      ...LINE_WITHOUT_REMOVALS,
      options_snapshot: options,
    };
  });
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
  const suggestions = rejected === null ? (scenario.suggest?.(draft) ?? []) : [];
  const unavailable = scenario.unavailableAt;
  if (unavailable !== undefined) return unavailableAnswer(unavailable);
  // Was die Zeile über den Anteil hinaus kostet, nennt der Server je Stück.
  const priced = groups.map((group) => ({
    ...group,
    pieces: group.pieces.map((piece) => ({
      ...piece,
      on_top_cents: (lines[piece.item_index]?.line_total_cents ?? 0) - piece.share_cents,
    })),
  }));
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines,
        item_totals: itemTotalsFor(
          draft.items,
          (_item, index) => lines[index]?.line_total_cents ?? 0,
        ),
        subtotal_cents: subtotal,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
    },
    verdict: rejected === null ? { ok: true } : { ok: false, error: rejected.error },
    contact_name_expected: false,
    combo_suggestions: suggestions.map((s) => ({
      offer_id: s.offer_id,
      name: OFFER_NAME[s.offer_id],
      item_indexes: s.item_indexes,
      needs_split: s.item_indexes.some((index) => draft.items[index]?.quantity !== 1),
      combo_total_cents: 2000,
      regular_total_cents: 2000 + s.saving,
      saving_cents: s.saving,
    })),
    chosen_combos: rejected === null ? { ok: true, groups: priced } : { ok: false, ...rejected },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// Eine Position ist aus: keine Waren, keine Gruppe, kein Vorschlag.
function unavailableAnswer(itemIndex: number): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'item_unavailable', item_index: itemIndex },
      charge: null,
    },
    verdict: { ok: false, error: 'item_unavailable' },
    contact_name_expected: false,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

interface Fake {
  readonly api: NewOrderApi;
  readonly bodies: OrderQuoteDraft[];
  // Ab jetzt wartet jede Vorschau, bis `release` sie mit dem Ergebnis freigibt (`null`: wie der Server rechnet).
  readonly hold: () => void;
  readonly release: (result?: PreviewOrderResult | null) => Promise<void>;
  // Die nächsten Antworten sind ein Serverfehler.
  readonly fail: (failing: boolean) => void;
}

function fakeApi(scenario: Scenario): Fake {
  const bodies: OrderQuoteDraft[] = [];
  let holding = false;
  let failing = false;
  let waiting: { body: OrderQuoteDraft; resolve: (result: PreviewOrderResult) => void } | null =
    null;
  return {
    bodies,
    hold: () => {
      holding = true;
    },
    release: async (result = null) => {
      holding = false;
      const held = waiting;
      waiting = null;
      if (held === null) throw new Error('test: keine Vorschau angehalten');
      await act(async () => {
        held.resolve(result ?? answerFor(held.body, scenario));
        await vi.advanceTimersByTimeAsync(0);
      });
    },
    fail: (next) => {
      failing = next;
    },
    api: {
      getMenu: async () => ({ status: 'ok', menu: MENU }),
      previewOrder: async (body) => {
        bodies.push(body);
        if (failing) return { status: 'error' };
        if (!holding) return answerFor(body, scenario);
        return new Promise<PreviewOrderResult>((resolve) => {
          waiting = { body, resolve };
        });
      },
      createOrder: async () => ({ status: 'unclear' }),
      getOrderDetail: async () => ({ status: 'not_found' }),
      getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
      searchMenu: async () => ({ status: 'ok', suggestions: [] }),
      searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    },
  };
}

function DraftHolder({
  api,
  initialDraft,
  connection = 'online',
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection?: 'online' | 'offline';
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      now={() => NOW}
      api={api}
      draft={draft}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        draftRef.current = next;
        setDraft(next);
        return true;
      }}
      previewDelayMs={DELAY_MS}
      connection={connection}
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

function add(draft: OrderDraft, itemId: string, variantId: string, quantity = 1): OrderDraft {
  let next = ok(addItem(draft, itemId, variantId));
  const line = next.lines[next.lines.length - 1];
  if (line === undefined) throw new Error('test setup: keine Zeile');
  for (let n = 1; n < quantity; n += 1) next = ok(changeQuantity(next, line.lineId, 1));
  return next;
}

// Margherita und Cola, je einmal.
function margheritaAndCola(): OrderDraft {
  return add(add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L), COLA, COLA_ONLY);
}

// Salami mit Champignons und Extra Käse, dazu eine Cola.
function salamiAndCola(): OrderDraft {
  const start = add(createDraft(DRAFT_ID, 'pickup'), SALAMI, SALAMI_L);
  const salami: OrderDraft = {
    ...start,
    lines: start.lines.map((line) => ({ ...line, optionIds: [CHAMPIGNONS, CHEESE] })),
  };
  return add(salami, COLA, COLA_ONLY);
}

// Der Entwurf mit gewähltem Duo über alle Positionen, gewählt wie im Zettel gegen den stehenden Stand.
function withDuo(draft: OrderDraft, indexes: readonly number[]): OrderDraft {
  const pick = chooseComboSuggestion(
    draft,
    { offer_id: DUO, item_indexes: indexes, name: DUO_NAME },
    quoteKeyOf(draft),
  );
  if (!pick.ok) throw new Error(`test setup: ${pick.reason}`);
  return pick.draft;
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function shown(scenario: Scenario, draft: OrderDraft): Promise<Fake> {
  const fake = fakeApi(scenario);
  render(<DraftHolder api={fake.api} initialDraft={draft} />);
  await advance();
  await advance(DELAY_MS);
  return fake;
}

// Nach einer Änderung: Tipp-Pause und Antwort.
async function answered(): Promise<void> {
  await advance();
  await advance(DELAY_MS);
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function hint(): HTMLElement {
  return within(ticket()).getByRole('group', { name: 'Kombi-Vorschläge' });
}

function group(name: string): HTMLElement {
  return within(ticket()).getByRole('group', { name: `Kombi ${name}` });
}

function pick(name: string): HTMLElement {
  return within(ticket()).getByRole('button', { name: `Wählen: Kombi ${name}` });
}

function release(name: string): HTMLElement {
  return within(ticket()).getByRole('button', { name: `Kombi lösen: ${name}` });
}

function lastBody(fake: Fake): OrderQuoteDraft {
  const body = fake.bodies[fake.bodies.length - 1];
  if (body === undefined) throw new Error('test: keine Vorschau');
  return body;
}

// Der Betrag trägt ein geschütztes Leerzeichen vor dem Euro-Zeichen.
function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ');
}

// Beschreibung über aria-describedby (ohne jest-dom).
function descriptionOf(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function said(): string {
  return screen
    .getAllByRole('status', { hidden: true })
    .map((el) => el.textContent ?? '')
    .join(' | ');
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

describe('Bestellzettel: Kombi-Vorschlag', () => {
  it('steht als ruhige Zeile über der Summe, mit Name und Ersparnis vom Server', async () => {
    await shown({ suggest: duoSuggestions }, margheritaAndCola());

    expect(readable(hint().textContent)).toContain(`Kombi ${DUO_NAME} passt · spart 1,50 €`);
    const sum = within(ticket()).getByText('Summe');
    // Vor der Summe im Fuß des Zettels.
    expect(hint().compareDocumentPosition(sum) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pick(DUO_NAME).isConnected).toBe(true);
  });

  it('steht nicht da, solange der Server keinen Vorschlag nennt', async () => {
    await shown({}, margheritaAndCola());

    expect(within(ticket()).queryByRole('group', { name: 'Kombi-Vorschläge' })).toBeNull();
  });

  it('zeigt den größten Vorschlag oben, weitere aufklappbar', async () => {
    const draft = add(add(margheritaAndCola(), SALAMI, SALAMI_L), SALAD, SALAD_ONLY);
    await shown(
      {
        suggest: () => [
          { offer_id: DUO, item_indexes: [0, 1], saving: 150 },
          { offer_id: FAMILY, item_indexes: [2, 3], saving: 350 },
        ],
      },
      draft,
    );

    const rows = within(hint()).getAllByRole('button', { name: /^Wählen: / });
    expect(rows[0]).toBe(pick(FAMILY_NAME));
    const more = within(hint()).getByRole('button', { name: '1 weitere Kombi passt' });
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(within(hint()).queryByRole('button', { name: `Wählen: Kombi ${DUO_NAME}` })).toBeNull();

    fireEvent.click(more);

    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(pick(DUO_NAME).isConnected).toBe(true);
  });

  it('nennt dieselbe Kombi ein zweites Mal als „passt noch einmal“', async () => {
    const draft = add(
      add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L, 2),
      COLA,
      COLA_ONLY,
      2,
    );
    await shown({ suggest: duoSuggestions }, draft);
    fireEvent.click(within(hint()).getByRole('button', { name: '1 weitere Kombi passt' }));

    expect(readable(hint().textContent)).toContain(`Kombi ${DUO_NAME} passt noch einmal`);
    expect(pick(`${DUO_NAME} noch einmal`).isConnected).toBe(true);
  });

  it('nennt bei einer Position mit mehr Stücken, wie aufgeteilt wird', async () => {
    const draft = add(
      add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L, 4),
      COLA,
      COLA_ONLY,
    );
    await shown({ suggest: () => [{ offer_id: DUO, item_indexes: [0, 1], saving: 150 }] }, draft);

    expect(readable(hint().textContent)).toContain(
      'Teilt auf: 1 von 4 Margherita (erfunden) in der Kombi',
    );
  });
});

describe('Bestellzettel: Kombi wählen', () => {
  it('schickt mit der nächsten Vorschau Angebot und Stellen, nie einen Betrag', async () => {
    const fake = await shown({ suggest: duoSuggestions }, margheritaAndCola());

    fireEvent.click(pick(DUO_NAME));
    await answered();

    expect(lastBody(fake).combos).toEqual([{ offer_id: DUO, item_indexes: [0, 1] }]);
  });

  it('teilt eine Position mit Menge über 1 auf und sagt es an', async () => {
    const draft = add(
      add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L, 4),
      COLA,
      COLA_ONLY,
    );
    const fake = await shown(
      { suggest: () => [{ offer_id: DUO, item_indexes: [0, 1], saving: 150 }] },
      draft,
    );

    fireEvent.click(pick(DUO_NAME));

    expect(said()).toContain(
      `Kombi ${DUO_NAME} gewählt. 1 von 4 Margherita (erfunden) in der Kombi.`,
    );
    await answered();
    expect(lastBody(fake).items.map((item) => item.quantity)).toEqual([3, 1, 1]);
    expect(lastBody(fake).combos).toEqual([{ offer_id: DUO, item_indexes: [1, 2] }]);
  });

  it('setzt den Fokus auf „Kombi lösen“ und sagt ohne Betrag an', async () => {
    await shown({ suggest: duoSuggestions }, margheritaAndCola());

    fireEvent.click(pick(DUO_NAME));
    await advance();

    expect(document.activeElement).toBe(release(DUO_NAME));
    expect(said()).toContain(`Kombi ${DUO_NAME} gewählt.`);
    expect(said()).not.toMatch(/€/);
  });

  it('nimmt kurz nach „Wählen“ keinen zweiten Tipp an', async () => {
    const draft = add(
      add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L, 2),
      COLA,
      COLA_ONLY,
      2,
    );
    const fake = await shown({ suggest: duoSuggestions }, draft);

    fireEvent.click(pick(DUO_NAME));
    await advance();
    const second = pick(DUO_NAME);
    expect(second.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(second);
    await answered();

    expect(lastBody(fake).combos).toHaveLength(1);
    // Die neue Antwort kommt innerhalb der Sperre; ihr Vorschlag rückt unter den Finger und nimmt den Tipp nicht an.
    const moved = pick(DUO_NAME);
    expect(moved.getAttribute('aria-disabled')).toBe('true');
    expect(hint().getAttribute('aria-busy')).toBe('true');
    fireEvent.click(moved);
    await answered();
    expect(lastBody(fake).combos).toHaveLength(1);
    await advance(700);
    expect(pick(DUO_NAME).getAttribute('aria-disabled')).toBeNull();
  });
});

describe('Bestellzettel: gewählte Kombi', () => {
  it('steht als Block mit Kombipreis vom Server, ohne Mengenwahl an den Teilen', async () => {
    await shown({ suggest: duoSuggestions }, withDuo(margheritaAndCola(), [0, 1]));

    const block = group(DUO_NAME);
    expect(readable(block.textContent)).toContain('11,50 €');
    expect(within(block).getAllByRole('button', { name: /: Extras und Notiz$/ })).toHaveLength(2);
    expect(
      within(block).queryByRole('button', { name: /Eins mehr|Entfernen|Eins weniger/ }),
    ).toBeNull();
    // Teile ohne Aufpreis: für Vorleser „im Kombipreis“, kein Betrag je Teil.
    expect(within(block).getAllByText('im Kombipreis')).toHaveLength(2);
    expect(readable(block.textContent)).not.toMatch(/8,85|2,65/);
  });

  it('nennt inklusive Beläge als „(inkl.)“ und bezahlte mit ihrem Aufpreis vom Server', async () => {
    await shown({}, withDuo(salamiAndCola(), [0, 1]));

    const block = group(DUO_NAME);
    const text = readable(block.textContent);
    expect(text).toContain('+ Champignons (erfunden)');
    expect(within(block).getByText('(inkl.)').getAttribute('aria-hidden')).toBe('true');
    expect(within(block).getByText('(inklusive)').classList.contains('visually-hidden')).toBe(true);
    expect(text).toContain('+ Extra Käse (erfunden)');
    expect(text).not.toContain('(+2,00 €)');
    const [salami] = within(block).getAllByRole('listitem');
    expect(readable(salami?.querySelector('.cart__sum')?.textContent ?? null)).toBe('+2,00 €');
  });

  it('öffnet ein Teil nur für Extras und Notiz: ohne Stückzahl und Entfernen', async () => {
    await shown({}, withDuo(margheritaAndCola(), [0, 1]));

    const [first] = within(group(DUO_NAME)).getAllByRole('button', { name: /: Extras und Notiz$/ });
    if (first === undefined) throw new Error('test: kein Teil');
    fireEvent.click(first);
    await advance();

    const sheet = screen.getByRole('dialog');
    expect(readable(sheet.textContent)).toContain(`Teil der Kombi ${DUO_NAME}`);
    expect(within(sheet).queryByRole('button', { name: /Noch ein Stück/ })).toBeNull();
    expect(within(sheet).queryByRole('button', { name: /entfernen/i })).toBeNull();
  });

  it('löst die Kombi: Preise nach Karte, Ansage, danach Fokus auf „Wählen“ derselben Kombi', async () => {
    const fake = await shown({ suggest: duoSuggestions }, withDuo(margheritaAndCola(), [0, 1]));

    fireEvent.click(release(DUO_NAME));
    await advance();

    expect(said()).toContain(`Kombi ${DUO_NAME} gelöst. Preise nach Karte.`);
    expect(within(ticket()).queryByRole('group', { name: `Kombi ${DUO_NAME}` })).toBeNull();
    await answered();
    expect('combos' in lastBody(fake)).toBe(false);
    expect(document.activeElement).toBe(pick(DUO_NAME));
  });
});

describe('Bestellzettel: abgelehnte Kombi', () => {
  const rejecting =
    (error: ComboChoiceError, itemIndex: number | null = null): NonNullable<Scenario['reject']> =>
    () => ({ error, combo_index: 0, item_index: itemIndex });

  it('nennt den Grund an der Gruppe und rechnet ohne Kombi', async () => {
    await shown(
      { reject: rejecting('combo_wrong_order_type') },
      withDuo(margheritaAndCola(), [0, 1]),
    );

    const block = group(DUO_NAME);
    expect(readable(block.textContent)).toContain('gilt nicht');
    expect(readable(block.textContent)).toContain(
      'Gilt nicht für Abholung. Bestellart ändern oder Kombi lösen.',
    );
    expect(descriptionOf(release(DUO_NAME))).toBe(
      'Gilt nicht für Abholung. Bestellart ändern oder Kombi lösen.',
    );
    // Der Grund hängt nur am Knopf, nicht noch einmal an der Gruppe.
    expect(block.getAttribute('aria-describedby')).toBeNull();
    // Die Summe steht ohne Kombi da, ohne zweiten Satz dazu.
    expect(readable(ticket().textContent)).toContain('13,00 €');
    expect(ticket().textContent).not.toContain('Die gewählte Kombi passt so nicht.');
  });

  it('sagt nur den Kern an', async () => {
    await shown(
      { reject: rejecting('combo_wrong_order_type') },
      withDuo(margheritaAndCola(), [0, 1]),
    );

    expect(said()).toContain(`Kombi ${DUO_NAME} gilt nicht für Abholung.`);
    expect(said()).not.toContain('Bestellart ändern');
  });

  it.each<[ComboChoiceError, string]>([
    [
      'combo_not_found',
      'Diese Kombi gibt es nicht mehr (ausgeschaltet oder entfernt). Kombi lösen, dann gelten die Kartenpreise.',
    ],
    ['combo_not_valid_today', 'Gilt nicht am Do 22.10. Anderen Tag wählen oder Kombi lösen.'],
    [
      'combo_mismatch',
      'Die Teile passen nicht mehr zur Kombi, etwa nach einer anderen Größe. Zurückändern oder Kombi lösen.',
    ],
    [
      'combo_not_cheaper',
      'Der Kombipreis liegt nicht unter dem Kartenpreis der Teile. Kombi lösen; der Inhaber prüft die Kombi.',
    ],
    [
      'combo_position_not_single',
      'Eine Position hat mehr als ein Stück. Kombi lösen und neu wählen, dann wird aufgeteilt.',
    ],
    ['combo_over_limit', 'Die Teile sind zusammen zu teuer für eine Bestellung. Kombi lösen.'],
    [
      'combo_position_conflict',
      'Die Kombi lässt sich so nicht wählen. Kombi lösen und neu wählen.',
    ],
  ])('nennt zu %s den passenden Text', async (error, text) => {
    await shown({ reject: rejecting(error) }, withDuo(margheritaAndCola(), [0, 1]));

    expect(readable(group(DUO_NAME).textContent)).toContain(text);
  });

  it('markiert die Position, an der es scheitert', async () => {
    await shown({ reject: rejecting('combo_mismatch', 1) }, withDuo(margheritaAndCola(), [0, 1]));

    const parts = within(group(DUO_NAME)).getAllByRole('button', { name: /: Extras und Notiz$/ });
    expect(parts[1]?.textContent).toContain('passt so nicht in die Kombi');
    expect(parts[0]?.textContent).not.toContain('passt so nicht in die Kombi');
  });

  it('sperrt „Bestellung anlegen“ mit Grund; der Tipp führt zu „Kombi lösen“', async () => {
    await shown(
      { reject: rejecting('combo_wrong_order_type') },
      withDuo(margheritaAndCola(), [0, 1]),
    );
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    await advance();

    const create = screen.getByRole('button', { name: 'Bestellung anlegen' });
    const reason = `Kombi ${DUO_NAME} gilt so nicht: anpassen oder „Kombi lösen“.`;
    expect(create.getAttribute('aria-disabled')).toBe('true');
    expect(descriptionOf(create)).toBe(reason);

    fireEvent.click(create);
    await advance();

    expect(document.activeElement).toBe(release(DUO_NAME));
    expect(said()).toContain(reason);
  });
});

describe('Bestellzettel: weggefallene Kombi', () => {
  function dropped(): OrderDraft {
    // Zwei Margherita und eine Cola; das Duo nimmt eine Margherita und die Cola, dann fällt die gebundene Margherita
    // weg. Die freie Margherita und die Cola passen danach wieder.
    const start = add(
      add(createDraft(DRAFT_ID, 'pickup'), MARGHERITA, MARGHERITA_L, 2),
      COLA,
      COLA_ONLY,
    );
    const draft = withDuo(start, [0, 1]);
    const bound = draft.lines.find(
      (line) =>
        line.itemId === MARGHERITA && draft.combos[0]?.lineIds.includes(line.lineId) === true,
    );
    if (bound === undefined) throw new Error('test setup: keine gebundene Margherita');
    return ok(removeLine(draft, bound.lineId));
  }

  it('nennt sie in einer Zeile als aufgelöst, den Grund nur für Vorleser, „neu wählen“ an der Vorschlagszeile', async () => {
    await shown({ suggest: duoSuggestions }, dropped());

    const notice = droppedNotice(ticket());
    expect(seenText(notice)).toBe(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`);
    expect(readable(notice.textContent)).toContain('Eine Position der Kombi wurde entfernt.');
    expect(readable(hint().textContent)).toContain('Nach dem Auflösen: hier neu wählen.');
    expect(seenText(hint())).not.toContain('Nach dem Auflösen');
  });

  it('nennt nur für Vorleser, dass Neuwählen erst wieder geht, wenn die Teile passen', async () => {
    await shown({}, dropped());

    const notice = droppedNotice(ticket());
    expect(seenText(notice)).toBe(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`);
    expect(readable(notice.textContent)).toContain(
      'Neu wählen geht, sobald die Teile wieder passen.',
    );
  });
});

describe('Bestellzettel: Kombi, während neu gerechnet wird', () => {
  it('lässt die Vorschlagszeile gesperrt stehen, bis die Antwort da ist', async () => {
    const draft = add(margheritaAndCola(), SALAD, SALAD_ONLY);
    const fake = await shown({ suggest: duoSuggestions }, draft);
    fake.hold();

    fireEvent.click(
      within(ticket()).getAllByRole('button', { name: 'Eins mehr' })[2] as HTMLElement,
    );
    await answered();

    expect(pick(DUO_NAME).getAttribute('aria-disabled')).toBe('true');
    expect(hint().getAttribute('aria-busy')).toBe('true');
    await fake.release();
    expect(pick(DUO_NAME).getAttribute('aria-disabled')).toBeNull();
  });

  it('baut die Zeile ab, wenn die Vorschau scheitert; der Fokus bleibt auf dem Zettel', async () => {
    const draft = add(margheritaAndCola(), SALAD, SALAD_ONLY);
    const fake = await shown({ suggest: duoSuggestions }, draft);
    fake.hold();
    pick(DUO_NAME).focus();
    fireEvent.click(
      within(ticket()).getAllByRole('button', { name: 'Eins mehr' })[2] as HTMLElement,
    );
    await answered();
    pick(DUO_NAME).focus();

    await fake.release({ status: 'error' });

    expect(within(ticket()).queryByRole('group', { name: 'Kombi-Vorschläge' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Bestellzettel' }));
  });

  it('zeigt offline keine Zeile und keinen Kombipreis; „Kombi lösen“ geht', async () => {
    const fake = fakeApi({ suggest: duoSuggestions });
    const draft = withDuo(margheritaAndCola(), [0, 1]);
    render(<DraftHolder api={fake.api} initialDraft={draft} connection="offline" />);
    await answered();

    expect(within(ticket()).queryByRole('group', { name: 'Kombi-Vorschläge' })).toBeNull();
    expect(readable(group(DUO_NAME).textContent)).not.toMatch(/€/);
    fireEvent.click(release(DUO_NAME));
    await advance();
    expect(within(ticket()).queryByRole('group', { name: `Kombi ${DUO_NAME}` })).toBeNull();
  });

  it('setzt nach „Kombi lösen“ den Fokus auf „Wählen“, auch wenn der Vorschlag unter „weitere“ liegt', async () => {
    const draft = add(add(margheritaAndCola(), SALAMI, SALAMI_L), SALAD, SALAD_ONLY);
    // Familienabend spart mehr und steht oben; das Duo liegt danach unter „weitere“.
    const suggest = (quote: OrderQuoteDraft): readonly Suggested[] =>
      quote.combos === undefined
        ? [
            { offer_id: DUO, item_indexes: [0, 1], saving: 150 },
            { offer_id: FAMILY, item_indexes: [2, 3], saving: 350 },
          ]
        : [{ offer_id: FAMILY, item_indexes: [2, 3], saving: 350 }];
    await shown({ suggest }, withDuo(draft, [0, 1]));

    fireEvent.click(release(DUO_NAME));
    await answered();

    expect(document.activeElement).toBe(pick(DUO_NAME));
    expect(
      within(hint())
        .getByRole('button', { name: '1 weitere Kombi passt' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
  });

  it('sagt nach einem Fehler nur die Ablehnung der Kombi an, nicht zusätzlich „Summe steht wieder da“', async () => {
    const fake = fakeApi({
      reject: () => ({ error: 'combo_mismatch', combo_index: 0, item_index: null }),
    });
    fake.fail(true);
    render(<DraftHolder api={fake.api} initialDraft={withDuo(margheritaAndCola(), [0, 1])} />);
    await answered();
    fake.fail(false);

    fireEvent.click(screen.getByRole('button', { name: 'Summe erneut berechnen' }));
    await answered();

    expect(said()).toContain(`Kombi ${DUO_NAME} passt nicht mehr zu den Teilen.`);
    expect(said()).not.toContain('Summe steht wieder da.');
  });

  it('sagt „gilt nicht am …“ mit ausgeschriebenem Wochentag und Datum an', async () => {
    await shown(
      { reject: () => ({ error: 'combo_not_valid_today', combo_index: 0, item_index: null }) },
      withDuo(margheritaAndCola(), [0, 1]),
    );

    expect(said()).toContain(`Kombi ${DUO_NAME} gilt nicht am Donnerstag, 22. Oktober.`);
  });
});

describe('Bestellzettel: Fokus auf ein Teil einer Kombi', () => {
  it('führt „Bestellung anlegen“ bei einem Teil, das aus ist, auf dieses Teil', async () => {
    const draft = withDuo(margheritaAndCola(), [0, 1]);
    await shown({ unavailableAt: 1 }, draft);
    fireEvent.click(screen.getByRole('button', { name: /^Weiter: Kunde$/ }));
    await advance();

    fireEvent.click(screen.getByRole('button', { name: 'Bestellung anlegen' }));
    await advance();

    const parts = within(group(DUO_NAME)).getAllByRole('button', { name: /: Extras und Notiz$/ });
    expect(document.activeElement).toBe(parts[1]);
  });
});

describe('Bestellzettel: gewählte Kombi im Bild', () => {
  it('rollt nach „Wählen“ den Block mit Kopf, Kombipreis und „Kombi lösen“ ganz in den Positionsbereich', async () => {
    await shown({ suggest: duoSuggestions }, margheritaAndCola());
    const area = ticket().querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    const { inView } = stageTicketArea(area);

    fireEvent.click(pick(DUO_NAME));
    await advance();

    const block = group(DUO_NAME).closest('.cart__combo');
    if (block === null) throw new Error('test: kein Block');
    expect(document.activeElement).toBe(release(DUO_NAME));
    expect(inView(block)).toBe(true);
    expect(inView(release(DUO_NAME))).toBe(true);
  });
});

describe('Bestellzettel: gewählte Kombi bleibt im Bild, bis die Annahme selbst rollt', () => {
  it('rollt den Block erneut ins Bild, wenn sich danach der Zettel in der Höhe ändert', async () => {
    const observer = stubResizeObserver();
    await shown({ suggest: duoSuggestions }, margheritaAndCola());
    const area = ticket().querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    const stage = stageTicketArea(area);
    fireEvent.click(pick(DUO_NAME));
    await advance();

    // Die Vorschlagszeile verschwindet, der Kombipreis kommt: Der Block rückt nach unten.
    stage.shift(120);
    observer.resize();

    const block = group(DUO_NAME).closest('.cart__combo');
    if (block === null) throw new Error('test: kein Block');
    expect(stage.inView(block)).toBe(true);
    expect(stage.inView(release(DUO_NAME))).toBe(true);
  });

  it('rollt nicht mehr nach, sobald die Annahme selbst im Zettel rollt', async () => {
    const observer = stubResizeObserver();
    await shown({ suggest: duoSuggestions }, margheritaAndCola());
    const area = ticket().querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    const stage = stageTicketArea(area);
    fireEvent.click(pick(DUO_NAME));
    await advance();
    const before = stage.scrollTop();

    fireEvent.wheel(area);
    stage.shift(120);
    observer.resize();

    expect(stage.scrollTop()).toBe(before);
  });
});

// Was sehend zu lesen ist: ohne Vorlesetexte (`.visually-hidden`).
function seenText(element: Element): string {
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return '';
  for (const hidden of copy.querySelectorAll('.visually-hidden')) hidden.remove();
  return (copy.textContent ?? '').replace(/\u00a0/g, ' ').trim();
}

// Der Hinweis auf eine aufgelöste Kombi über den Positionen.
function droppedNotice(scope: HTMLElement): HTMLElement {
  const notice = scope.querySelector<HTMLElement>('.combo-notice');
  if (notice === null) throw new Error('test: kein Hinweis');
  return notice;
}
