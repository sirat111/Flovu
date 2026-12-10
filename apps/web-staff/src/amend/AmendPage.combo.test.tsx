import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  OrderPreviewResponseSchema,
  OrderingMenuSchema,
  type AmendOrderBody,
  type OrderDetail,
  type OrderPreviewBody,
  type OrderingMenu,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { AmendOrderOutcome } from '../api/orders';
import { historySettled } from '../../test/history-settle';
import { stageTicketArea, stubResizeObserver } from '../new-order/combo-reveal.test-support';
import { expandExtras } from '../new-order/extras-list.test-support';
import { LINE_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';
import { focused, listenToStatus, renderPage, saveButton } from './amend-page.test-support';

// Eine gespeicherte Kombi beim Ändern (ADR 0065, Nachtrag 2026-11-19; Prototyp annahme-bestellung, Zustände
// kombiaendern und kombiaufgeloest): Die Gruppe steht als Block mit „übernommen, Preise wie bestellt“ und geht als
// Ganzes per Verweis mit. Berührt die Annahme ein Teil, löst sich die Kombi sichtbar auf, und alle Teile gehen neu
// hinaus; gilt die Kombi noch, schlägt der Server sie wieder vor. Eine Teilübernahme geht nie hinaus, weder in der
// Vorschau noch beim Speichern. Alle Beträge kommen vom Server: Die Karte des Tablets kennt andere. Erfundene
// Testdaten.

const ORDER_ID = '0e0e0e0e-0e0e-4e0e-8e0e-000000001840';
const CATEGORY = '0f7f0f7f-0f7f-4f7f-8f7f-000000001840';
const SALAMI = '0f7f0f7f-0f7f-4f7f-8f7f-000000001841';
const COLA = '0f7f0f7f-0f7f-4f7f-8f7f-000000001842';
const MARGHERITA = '0f7f0f7f-0f7f-4f7f-8f7f-000000001843';
const SALAMI_L = '0a8a0a8a-0a8a-4a8a-8a8a-000000001841';
const COLA_ONLY = '0a8a0a8a-0a8a-4a8a-8a8a-000000001842';
const MARGHERITA_L = '0a8a0a8a-0a8a-4a8a-8a8a-000000001843';
const CHAMPIGNONS = '0b9b0b9b-0b9b-4b9b-8b9b-000000001841';
const DUO = '0c9c0c9c-0c9c-4c9c-8c9c-000000001841';
const DUO_NAME = 'Duo (erfunden)';

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: CATEGORY,
      name: 'Pizza',
      items: [
        {
          id: SALAMI,
          name: 'Salami (erfunden)',
          item_number: '22',
          available: true,
          variants: [{ id: SALAMI_L, name: 'groß', price_cents: 990 }],
          options: [
            {
              id: CHAMPIGNONS,
              name: 'Champignons (erfunden)',
              surcharges: [{ variant_id: SALAMI_L, surcharge_cents: 90 }],
            },
          ],
          ingredients: [],
        },
        {
          id: MARGHERITA,
          name: 'Margherita (erfunden)',
          item_number: '21',
          available: true,
          variants: [{ id: MARGHERITA_L, name: 'groß', price_cents: 890 }],
          options: [],
          ingredients: [],
        },
        {
          id: COLA,
          name: 'Cola (erfunden)',
          item_number: '90',
          available: true,
          variants: [{ id: COLA_ONLY, name: 'Standard', price_cents: 190 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

// Was der Server rechnet.
const SERVER: Readonly<
  Record<string, { name: string; no: string; variant: string; list: number }>
> = {
  [SALAMI_L]: { name: 'Salami (erfunden)', no: '22', variant: 'groß', list: 1100 },
  [COLA_ONLY]: { name: 'Cola (erfunden)', no: '90', variant: 'Standard', list: 300 },
  [MARGHERITA_L]: { name: 'Margherita (erfunden)', no: '21', variant: 'groß', list: 1000 },
};
const COMBO_PRICE = 1150;
// Die eingefrorenen Anteile der gespeicherten Gruppe.
const FROZEN_SHARE: Readonly<Record<number, number>> = { 1: 904, 2: 246 };

function position(no: number, variantId: string, unit: number) {
  const server = SERVER[variantId];
  if (server === undefined) throw new Error('test setup');
  return {
    position_no: no,
    quantity: 1,
    item_number: server.no,
    item_name: server.name,
    variant_name: server.variant,
    unit_price_cents: unit,
    line_total_cents: unit,
    choices: [],
    options: [],
    removals: [],
    credit_cents: 0,
    note: null,
    offer: null,
  };
}

// Salami und Cola als Duo (Gruppe 1), dazu eine freie Margherita; Abholung.
const ORDER = OrderDetailSchema.parse({
  id: ORDER_ID,
  order_number: '1840',
  order_type: 'pickup',
  status: 'received',
  channel: 'manual',
  acknowledged: true,
  is_preorder: false,
  is_test: true,
  confirmed_minutes: null,
  quoted_minutes: null,
  current_revision: 2,
  business_date: '2026-10-22',
  received_at: '2026-10-22T10:00:00.000Z',
  due_at: null,
  subtotal_cents: 2150,
  total_cents: 2150,
  manual_total: null,
  combo_groups: [
    {
      group_no: 1,
      offer_id: DUO,
      name: DUO_NAME,
      combo_price_cents: COMBO_PRICE,
      list_price_sum_cents: 1400,
      positions: [
        { position_no: 1, share_cents: 904, list_price_cents: 1100, on_top_cents: 0 },
        { position_no: 2, share_cents: 246, list_price_cents: 300, on_top_cents: 0 },
      ],
    },
  ],
  positions: [
    position(1, SALAMI_L, 904),
    position(2, COLA_ONLY, 246),
    position(3, MARGHERITA_L, 1000),
  ],
  customer: null,
  delivery: null,
  delivery_address_pending: false,
  ended_at: null,
  reason_code: null,
});

// Die Salami mit Pflicht-Wahl „Boden“; die Bestellung trägt „Dünn“. Lädt die Karte neu ohne „Dünn“, fällt die Wahl am
// Teil weg: Es ist berührt.
const BASE = '0d9d0d9d-0d9d-4d9d-8d9d-000000001841';
const THIN = '0d9d0d9d-0d9d-4d9d-8d9d-000000001842';
const THICK = '0d9d0d9d-0d9d-4d9d-8d9d-000000001843';
function menuWithBase(choices: readonly { id: string; name: string }[]): OrderingMenu {
  return OrderingMenuSchema.parse({
    ...MENU,
    categories: MENU.categories.map((category) => ({
      ...category,
      items: category.items.map((item) =>
        item.id === SALAMI
          ? {
              ...item,
              choice_groups: [
                {
                  id: BASE,
                  name: 'Boden',
                  choices: choices.map((choice) => ({ ...choice, surcharge_cents: 0 })),
                },
              ],
            }
          : item,
      ),
    })),
  });
}
const MENU_WITH_BASE = menuWithBase([
  { id: THIN, name: 'Dünn' },
  { id: THICK, name: 'Dick' },
]);
const MENU_WITHOUT_THIN = menuWithBase([{ id: THICK, name: 'Dick' }]);
const ORDER_WITH_BASE = OrderDetailSchema.parse({
  ...ORDER,
  positions: ORDER.positions.map((line) =>
    line.position_no === 1
      ? { ...line, choices: [{ group: 'Boden', name: 'Dünn', surcharge_cents: 0 }] }
      : line,
  ),
});
// Die Cola steht nicht mehr auf der Karte.
const MENU_WITHOUT_COLA = OrderingMenuSchema.parse({
  ...MENU,
  categories: MENU.categories.map((category) => ({
    ...category,
    items: category.items.filter((item) => item.id !== COLA),
  })),
});

// Die Teilübernahmen, die je hinausgingen: Verweise auf einen Teil der Gruppe, aber nicht auf alle.
function partialCarry(fromPositions: readonly number[]): boolean {
  const group = [1, 2].filter((no) => fromPositions.includes(no));
  return group.length === 1;
}

interface Preview {
  readonly api: NewOrderApi;
  readonly bodies: OrderPreviewBody[];
}

// Der Server: Ist die Gruppe ganz übernommen, kopiert er sie eingefroren als Gruppe 1; neue Wahl dahinter. Eine
// Teilübernahme lehnte er ab — hier zählt sie, damit der Test sie ausschließen kann. Vorgeschlagen wird das Duo aus
// neuen, freien Positionen (eine Salami und eine Cola).
// `rejectNew`: Der Server lehnt jede neue Wahl ab (die Kombi gilt an diesem Tag nicht); die übernommene Gruppe rechnet
// er weiter eingefroren.
function previewOf(body: OrderPreviewBody, rejectNew = false): PreviewOrderResult {
  const rejected = rejectNew && (body.combos ?? []).length > 0;
  const carried = new Map(
    (body.amend?.carried ?? []).map((line) => [line.item_index, line.from_position_no]),
  );
  if (partialCarry([...carried.values()])) return { status: 'error' };
  const shares = new Map<number, number>();
  const groups: object[] = [];
  const carriedGroup = [...carried].filter(([, no]) => FROZEN_SHARE[no] !== undefined);
  if (carriedGroup.length === 2) {
    const pieces = carriedGroup
      .map(([index, no]) => ({ index, no }))
      .sort((a, b) => a.index - b.index);
    for (const { index, no } of pieces) shares.set(index, FROZEN_SHARE[no] ?? 0);
    groups.push({ offer_id: DUO, name: DUO_NAME, indexes: pieces.map((piece) => piece.index) });
  }
  for (const combo of rejected ? [] : (body.combos ?? [])) {
    const lists = combo.item_indexes.map(
      (index) => SERVER[body.items[index]?.variant_id ?? '']?.list ?? 0,
    );
    const sum = lists.reduce((total, list) => total + list, 0);
    const parts = lists.map((list) => Math.floor((COMBO_PRICE * list) / sum));
    parts[0] = (parts[0] ?? 0) + COMBO_PRICE - parts.reduce((total, part) => total + part, 0);
    combo.item_indexes.forEach((index, k) => shares.set(index, parts[k] ?? 0));
    groups.push({ offer_id: DUO, name: DUO_NAME, indexes: combo.item_indexes });
  }
  const lines = body.items.map((item, index) => {
    const server = SERVER[item.variant_id];
    if (server === undefined) throw new Error('test: unbekannte Größe');
    const unit = shares.get(index) ?? server.list;
    const options = (item.option_ids ?? []).map(() => ({
      name: 'Champignons (erfunden)',
      surcharge_cents: 150,
    }));
    const piece = unit + options.reduce((total, option) => total + option.surcharge_cents, 0);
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
  const subtotal = lines.reduce((total, line) => total + line.line_total_cents, 0);
  const bound = new Set([...shares.keys()]);
  const freeAt = (variantId: string) =>
    body.items.findIndex(
      (item, index) => item.variant_id === variantId && !carried.has(index) && !bound.has(index),
    );
  const salami = freeAt(SALAMI_L);
  const cola = freeAt(COLA_ONLY);
  const suggestions =
    salami >= 0 && cola >= 0
      ? [
          {
            offer_id: DUO,
            name: DUO_NAME,
            item_indexes: [salami, cola].sort((a, b) => a - b),
            needs_split: false,
            combo_total_cents: COMBO_PRICE,
            regular_total_cents: 1400,
            saving_cents: 250,
          },
        ]
      : [];
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: body.order_type,
      goods: {
        ok: true,
        lines,
        item_totals: body.items.map((item, index) => ({
          item_id: item.item_id,
          total_cents: lines[index]?.line_total_cents ?? 0,
        })),
        subtotal_cents: subtotal,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: subtotal, exceeds_limits: false },
    },
    verdict: rejected ? { ok: false, error: 'combo_not_valid_today' } : { ok: true },
    contact_name_expected: false,
    combo_suggestions: suggestions,
    chosen_combos: rejected
      ? { ok: false, error: 'combo_not_valid_today', combo_index: 0, item_index: null }
      : {
          ok: true,
          groups: groups.map((group, at) => {
            const { offer_id, name, indexes } = group as {
              offer_id: string;
              name: string;
              indexes: readonly number[];
            };
            return {
              group_no: at + 1,
              offer_id,
              name,
              combo_price_cents: COMBO_PRICE,
              list_price_sum_cents: indexes.reduce(
                (total, index) => total + (SERVER[body.items[index]?.variant_id ?? '']?.list ?? 0),
                0,
              ),
              pieces: indexes.map((index) => ({
                item_index: index,
                list_price_cents: SERVER[body.items[index]?.variant_id ?? '']?.list ?? 0,
                share_cents: shares.get(index) ?? 0,
                on_top_cents: (lines[index]?.line_total_cents ?? 0) - (shares.get(index) ?? 0),
              })),
            };
          }),
        },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

interface Scenario {
  readonly menu?: OrderingMenu;
  readonly rejectNew?: boolean;
}

function fakeApi(scenario: Scenario = {}): Preview {
  const bodies: OrderPreviewBody[] = [];
  return {
    bodies,
    api: {
      getMenu: async () => ({ status: 'ok', menu: scenario.menu ?? MENU }),
      getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
      previewOrder: async (body) => {
        bodies.push(body);
        return previewOf(body, scenario.rejectNew);
      },
      searchMenu: async () => ({ status: 'ok', suggestions: [] }),
      searchStreets: async () => ({ status: 'ok', suggestions: [] }),
      createOrder: async () => ({ status: 'unclear' }),
      getOrderDetail: async () => ({ status: 'ok', order: ORDER }),
    },
  };
}

function shown(
  answers?: readonly AmendOrderOutcome[],
  scenario: Scenario = {},
  order: OrderDetail = ORDER,
) {
  const preview = fakeApi(scenario);
  const page = renderPage({
    order,
    props: { api: preview.api },
    ...(answers === undefined ? {} : { answers }),
  });
  return { ...page, previewBodies: preview.bodies };
}

// Der Zettel steht, die Summe des Servers ist da.
async function opened(): Promise<HTMLElement> {
  await screen.findByText('Neue Summe');
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ');
}

function group(ticket: HTMLElement): HTMLElement {
  return within(ticket).getByRole('group', { name: `Kombi ${DUO_NAME}` });
}

function salamiPart(ticket: HTMLElement): HTMLElement {
  return within(ticket).getByRole('button', {
    name: /^22 Salami \(erfunden\).*: Extras und Notiz$/,
  });
}

function carriedOf(body: AmendOrderBody | undefined): readonly (number | null)[] {
  return (body?.items ?? []).map((item) =>
    'from_position_no' in item ? item.from_position_no : null,
  );
}

const EMPTY_BODY: OrderPreviewBody = { order_type: 'pickup', items: [] };

function previewCarried(body: OrderPreviewBody): readonly number[] {
  return (body.amend?.carried ?? []).map((line) => line.from_position_no);
}

async function save(sent: readonly AmendOrderBody[]): Promise<AmendOrderBody> {
  const page = screen.getByRole('heading', { name: 'Bestellung 1840 ändern' }).closest('section');
  if (page === null) throw new Error('test: Ansicht fehlt');
  await waitFor(() => expect(saveButton(page).getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(saveButton(page));
  await waitFor(() => expect(sent).toHaveLength(1));
  const body = sent[0];
  if (body === undefined) throw new Error('test: nichts gesendet');
  return body;
}

// Notiz an der Salami der Kombi und „Fertig“.
async function noteOnSalami(ticket: HTMLElement): Promise<void> {
  fireEvent.click(salamiPart(ticket));
  const sheet = await screen.findByRole('dialog');
  fireEvent.change(within(sheet).getByRole('textbox', { name: /^Notiz/ }), {
    target: { value: 'gut durch' },
  });
  fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
}

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  cleanup();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('Bestellung ändern: übernommene Kombi', () => {
  it('steht als Block mit „Übernommen, Preise wie bestellt“ und dem Kombipreis vom Server', async () => {
    shown();
    const ticket = await opened();

    const block = group(ticket);
    expect(readable(block.textContent)).toContain('Übernommen, Preise wie bestellt');
    expect(readable(block.textContent)).toContain('11,50 €');
    expect(within(block).getAllByRole('button', { name: /: Extras und Notiz$/ })).toHaveLength(2);
  });

  it('geht bei einem Wechsel der Bestellart als Ganzes per Verweis mit, ohne neue Wahl', async () => {
    const { sent } = shown();
    await opened();

    fireEvent.click(screen.getByRole('button', { name: 'Mitnehmen' }));
    const body = await save(sent);

    expect(body).toMatchObject({ order_type: 'takeaway' });
    expect(carriedOf(body)).toEqual([1, 2, 3]);
    expect(body.items?.slice(0, 2)).toEqual([
      { from_position_no: 1, quantity: 1 },
      { from_position_no: 2, quantity: 1 },
    ]);
    expect('combos' in body).toBe(false);
  });

  it('sagt im Blatt eines Teils, dass eine Änderung die Kombi auflöst', async () => {
    shown();
    const ticket = await opened();

    fireEvent.click(salamiPart(ticket));
    const sheet = await screen.findByRole('dialog');

    expect(readable(sheet.textContent)).toContain(`Teil der Kombi ${DUO_NAME}`);
    expect(readable(sheet.textContent)).toContain(
      'Eine Änderung hier löst die Kombi auf; die Preise gelten dann nach Karte.',
    );
  });
});

describe('Bestellung ändern: berührtes Teil löst die Kombi auf', () => {
  it('zeigt den Hinweis, sagt an, setzt den Fokus auf die Position und nimmt die Gruppe vom Zettel', async () => {
    shown();
    const ticket = await opened();
    const status = listenToStatus();

    await noteOnSalami(ticket);

    await waitFor(() =>
      expect(within(ticket).queryByRole('group', { name: `Kombi ${DUO_NAME}` })).toBeNull(),
    );
    expect(readable(ticket.textContent)).toContain(
      `Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`,
    );
    expect(seenText(droppedNotice(ticket))).toBe(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`);
    expect(readable(droppedNotice(ticket).textContent)).toContain(
      'Eine Position der Kombi wurde geändert.',
    );
    expect(status.heard()).toContain(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte.`);
    expect(focused()).toBe(salamiPart(ticket));
    status.stop();
  });

  it('sendet alle Positionen der Gruppe neu, nie eine Teilübernahme', async () => {
    const { sent, previewBodies } = shown();
    const ticket = await opened();

    await noteOnSalami(ticket);
    const body = await save(sent);

    expect(carriedOf(body)).toEqual([null, null, 3]);
    expect(body.items?.[0]).toEqual({
      item_id: SALAMI,
      variant_id: SALAMI_L,
      quantity: 1,
      note: 'gut durch',
    });
    expect(body.items?.[1]).toEqual({ item_id: COLA, variant_id: COLA_ONLY, quantity: 1 });
    expect('combos' in body).toBe(false);
    // Die Vorschau fragt neu, sobald die Gruppe nicht mehr per Verweis geht, auch wenn sich nur die Notiz geändert hat.
    expect(previewCarried(previewBodies[previewBodies.length - 1] ?? EMPTY_BODY)).toEqual([3]);
    expect(previewBodies.filter((preview) => partialCarry(previewCarried(preview)))).toEqual([]);
  });

  it('ein Extra an einem Teil löst ebenso auf', async () => {
    const { sent } = shown();
    const ticket = await opened();

    fireEvent.click(salamiPart(ticket));
    const sheet = await screen.findByRole('dialog');
    expandExtras(sheet);
    fireEvent.click(within(sheet).getByRole('checkbox', { name: /^Champignons \(erfunden\)/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Fertig' }));
    const body = await save(sent);

    expect(carriedOf(body)).toEqual([null, null, 3]);
    expect(body.items?.[0]).toMatchObject({ item_id: SALAMI, option_ids: [CHAMPIGNONS] });
  });

  it('gilt die Kombi noch, steht sie wieder als Vorschlag da und lässt sich neu wählen', async () => {
    const { sent } = shown();
    const ticket = await opened();

    await noteOnSalami(ticket);
    const pick = await within(ticket).findByRole('button', { name: `Wählen: Kombi ${DUO_NAME}` });
    expect(
      readable(within(ticket).getByRole('group', { name: 'Kombi-Vorschläge' }).textContent),
    ).toContain('Nach dem Auflösen: hier neu wählen.');
    expect(seenText(within(ticket).getByRole('group', { name: 'Kombi-Vorschläge' }))).not.toContain(
      'Nach dem Auflösen',
    );
    fireEvent.click(pick);
    const chosen = await within(ticket).findByRole('group', { name: `Kombi ${DUO_NAME}` });
    expect(readable(chosen.textContent)).not.toContain('Übernommen');
    const body = await save(sent);

    expect(carriedOf(body)).toEqual([null, null, 3]);
    expect(body.combos).toEqual([{ offer_id: DUO, item_indexes: [0, 1] }]);
  });
});

describe('Bestellung ändern: „Kombi lösen“ an der übernommenen Gruppe', () => {
  it('löst auf wie eine Änderung: Hinweis, und alle Positionen der Gruppe gehen neu', async () => {
    const { sent, previewBodies } = shown();
    const ticket = await opened();

    fireEvent.click(within(ticket).getByRole('button', { name: `Kombi lösen: ${DUO_NAME}` }));

    await waitFor(() =>
      expect(readable(ticket.textContent)).toContain(
        `Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`,
      ),
    );
    const body = await save(sent);
    expect(carriedOf(body)).toEqual([null, null, 3]);
    expect('combos' in body).toBe(false);
    expect(previewBodies.filter((preview) => partialCarry(previewCarried(preview)))).toEqual([]);
  });
});

describe('Bestellung ändern: neue Wahl', () => {
  it('wählt eine Kombi auf neuen Positionen; die übernommene Gruppe bleibt Verweis', async () => {
    const { sent } = shown();
    const ticket = await opened();

    fireEvent.click(screen.getByRole('button', { name: /^22 Salami \(erfunden\).*aufnehmen$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^90 Cola \(erfunden\).*aufnehmen$/ }));
    const pick = await within(ticket).findByRole('button', { name: `Wählen: Kombi ${DUO_NAME}` });
    fireEvent.click(pick);
    await waitFor(() =>
      expect(within(ticket).getAllByRole('group', { name: `Kombi ${DUO_NAME}` })).toHaveLength(2),
    );
    const body = await save(sent);

    expect(carriedOf(body)).toEqual([1, 2, 3, null, null]);
    expect(body.combos).toEqual([{ offer_id: DUO, item_indexes: [3, 4] }]);
  });
});

describe('Bestellung ändern: Ablehnung einer Kombi beim Speichern', () => {
  it.each([
    [
      'combo_partially_carried',
      'Eine übernommene Kombi ging nicht als Ganzes mit. Kombi lösen oder ihre Teile unverändert lassen, dann erneut speichern.',
    ],
    [
      'combo_mismatch',
      'Die neu gewählte Kombi passt so nicht. An der Kombi anpassen oder „Kombi lösen“, dann erneut speichern.',
    ],
  ] as const)('nennt %s verständlich', async (error, text) => {
    const { sent } = shown([{ status: 'rejected', error, paths: [] }]);
    const ticket = await opened();

    fireEvent.click(screen.getByRole('button', { name: 'Mitnehmen' }));
    await save(sent);

    await within(ticket).findByText(`Nicht gespeichert: ${text}`);
  });
});

describe('Bestellung ändern: übernommene Kombi, weitere Fälle', () => {
  it('sagt die neue Summe an, auch wenn sich nur die Notiz eines Teils geändert hat', async () => {
    shown();
    const ticket = await opened();
    const status = listenToStatus();

    await noteOnSalami(ticket);

    await waitFor(() => expect(status.heard()).toContain('Neue Summe berechnet.'));
    status.stop();
  });

  it('lehnt der Server die neue Wahl ab, bleibt die übernommene Gruppe „übernommen“, nicht „gilt nicht“', async () => {
    shown(undefined, { rejectNew: true });
    const ticket = await opened();

    fireEvent.click(screen.getByRole('button', { name: /^22 Salami \(erfunden\).*aufnehmen$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^90 Cola \(erfunden\).*aufnehmen$/ }));
    fireEvent.click(
      await within(ticket).findByRole('button', { name: `Wählen: Kombi ${DUO_NAME}` }),
    );
    await within(ticket).findByText(/Gilt nicht am/);

    const [carried] = within(ticket).getAllByRole('group', { name: `Kombi ${DUO_NAME}` });
    if (carried === undefined) throw new Error('test: keine Gruppe');
    const text = readable(carried.textContent);
    expect(text).toContain('Übernommen, Preise wie bestellt');
    expect(text).not.toContain('gilt nicht');
    expect(text).not.toContain('Gerade nach Karte gerechnet');
    expect(carried.className).not.toContain('combo--off');
  });

  it('zeigt eine Gruppe, die wegen einer gestrichenen Position nicht mitgeht, beim Öffnen als aufgelöst', async () => {
    shown(undefined, { menu: MENU_WITHOUT_COLA });
    await screen.findByText('Neue Summe');
    const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });

    expect(readable(ticket.textContent)).toContain(
      `Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`,
    );
    expect(readable(ticket.textContent)).toContain(
      'Eine Position der Kombi steht nicht mehr auf der Karte.',
    );
    expect(within(ticket).queryByRole('group', { name: `Kombi ${DUO_NAME}` })).toBeNull();
  });

  it('löst die Kombi auf, wenn die Karte neu lädt und die Wahl eines Teils wegfällt: Ansage, Fokus auf das Teil', async () => {
    const page = shown(undefined, { menu: MENU_WITH_BASE }, ORDER_WITH_BASE);
    const ticket = await opened();
    expect(group(ticket)).toBeDefined();
    const status = listenToStatus();

    page.rerender({ api: fakeApi({ menu: MENU_WITHOUT_THIN }).api });

    await waitFor(() =>
      expect(status.heard()).toContain(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte.`),
    );
    expect(within(ticket).queryByRole('group', { name: `Kombi ${DUO_NAME}` })).toBeNull();
    expect(focused()).toBe(salamiPart(ticket));
    status.stop();
  });

  it('schließt das Blatt eines Teils, wenn die Karte neu lädt und die Kombi sich dadurch auflöst', async () => {
    const page = shown(undefined, { menu: MENU_WITH_BASE }, ORDER_WITH_BASE);
    const ticket = await opened();
    fireEvent.click(salamiPart(ticket));
    await screen.findByRole('dialog');

    page.rerender({ api: fakeApi({ menu: MENU_WITHOUT_THIN }).api });

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(focused()).toBe(salamiPart(ticket));
  });
});

describe('Bestellung ändern: gewählte Kombi im Bild', () => {
  it('rollt nach „Wählen“ den neuen Block mit Kopf und „Kombi lösen“ ganz in den Positionsbereich', async () => {
    shown();
    const ticket = await opened();
    fireEvent.click(screen.getByRole('button', { name: /^22 Salami \(erfunden\).*aufnehmen$/ }));
    fireEvent.click(screen.getByRole('button', { name: /^90 Cola \(erfunden\).*aufnehmen$/ }));
    const pick = await within(ticket).findByRole('button', { name: `Wählen: Kombi ${DUO_NAME}` });
    const area = ticket.querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    const { inView } = stageTicketArea(area);

    fireEvent.click(pick);

    await waitFor(() =>
      expect(within(ticket).getAllByRole('group', { name: `Kombi ${DUO_NAME}` })).toHaveLength(2),
    );
    const releases = within(ticket).getAllByRole('button', { name: `Kombi lösen: ${DUO_NAME}` });
    const fresh = releases[1];
    if (fresh === undefined) throw new Error('test: kein neuer Block');
    await waitFor(() => expect(document.activeElement).toBe(fresh));
    const block = fresh.closest('.cart__combo');
    if (block === null) throw new Error('test: kein Block');
    expect(inView(block)).toBe(true);
    expect(inView(fresh)).toBe(true);
  });
});

describe('Bestellung ändern: nach dem Auflösen', () => {
  it('steht der Hinweis „aufgelöst“ als Erstes im Positionsbereich', async () => {
    shown();
    const ticket = await opened();

    await noteOnSalami(ticket);

    await within(ticket).findByText(`Kombi ${DUO_NAME} aufgelöst, Preise nach Karte`);
    const area = ticket.querySelector('.ticket__rest');
    expect(area?.firstElementChild).toBe(droppedNotice(ticket));
  });

  it('rollt die Position mit dem Fokus ganz ins Bild; der mitrollende Hinweis darf dabei hinaus', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.classList.contains('combo-notice') ? 100 : 0;
    });
    shown();
    const ticket = await opened();
    const area = ticket.querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    // Die Salami steht schon ganz oben im sichtbaren Ausschnitt.
    const stage = stageTicketArea(area, { '[data-edit-line-id="p1"]': [320, 89] });
    area.scrollTop = 200;

    await noteOnSalami(ticket);
    await waitFor(() => expect(focused()).toBe(salamiPart(ticket)));

    expect(area.style.scrollPaddingTop).toBe('');
    expect(stage.inView(salamiPart(ticket))).toBe(true);
    expect(stage.scrollTop()).toBe(200);
  });

  it('hält die Position mit dem Fokus im Bild, auch wenn sich danach der Zettel in der Höhe ändert', async () => {
    const observer = stubResizeObserver();
    shown();
    const ticket = await opened();
    const area = ticket.querySelector<HTMLElement>('.ticket__rest');
    if (area === null) throw new Error('test: kein Positionsbereich');
    const stage = stageTicketArea(area, { '[data-edit-line-id="p1"]': [380, 89] });

    await noteOnSalami(ticket);
    await waitFor(() => expect(focused()).toBe(salamiPart(ticket)));
    stage.shift(120);
    observer.resize();

    expect(stage.inView(salamiPart(ticket))).toBe(true);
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
