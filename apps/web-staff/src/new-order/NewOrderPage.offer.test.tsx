import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OfferSnapshot,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import { addItem, createDraft, type DraftEdit, type OrderDraft } from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Tagespreis am Bestellzettel (ADR 0065 Punkt 4): Nennt die Rechnung des Servers an einer Position ein Angebot, steht
// darunter „Angebot <Name> · je <Angebotspreis> statt <Kartenpreis>“, beides Stückpreise, als Text und im Namen der
// Position. Die Beträge kommen nur aus der Antwort: Der Kartenpreis der Antwort weicht bewusst von dem der geladenen
// Karte ab. Passt die Rechnung nicht zum Zettel, steht kein Angebot da. Während neu gerechnet wird, bleibt an einer
// inhaltlich unveränderten Position nur der Name stehen, ohne Betrag, damit der Zettel nicht springt. Fake-Timer,
// erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000001a0';
const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000001a0';
const TONNO_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000001a1';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-0000000001a2';
const SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-0000000001a1';
const LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-0000000001a2';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-0000000001a3';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-0000000001a1';
const OFFER_ID = '0c8c0c8c-0c8c-4c8c-8c8c-0000000001a0';

const TONNO = 'Pizza Tonno (erfunden)';
const OFFER_NAME = 'Pizzatag (erfunden)';
const OFFER_TEXT = `Angebot ${OFFER_NAME} · je 7,00 € statt 9,50 €`;

const MENU = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
      name: 'Pizza',
      items: [
        {
          id: TONNO_ID,
          name: TONNO,
          item_number: '24',
          available: true,
          // Die Karte des Tablets kennt einen anderen Preis als die Rechnung: Gezeigt wird nur die Rechnung.
          variants: [
            { id: SMALL, name: 'klein', price_cents: 850 },
            { id: LARGE, name: 'groß', price_cents: 1200 },
          ],
          options: [
            {
              id: CHEESE,
              name: 'Extra Käse (erfunden)',
              surcharges: [
                { variant_id: SMALL, surcharge_cents: 100 },
                { variant_id: LARGE, surcharge_cents: 150 },
              ],
            },
          ],
          ingredients: [],
        },
        {
          id: COLA_ID,
          name: 'Cola (erfunden)',
          item_number: '90',
          available: true,
          variants: [{ id: COLA_ONLY, name: 'Standard', price_cents: 300 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

type OrderQuoteItem = OrderQuoteDraft['items'][number];

const PIZZA_DAY: OfferSnapshot = { offer_id: OFFER_ID, name: OFFER_NAME, list_price_cents: 950 };

// Das Angebot gilt nur für die kleine Tonno; der Aufpreis des Servers (3,00 €) weicht bewusst von der Karte ab.
const offerOf = (item: OrderQuoteItem): OfferSnapshot | null =>
  item.variant_id === SMALL ? PIZZA_DAY : null;

const SERVER_SURCHARGE = 300;

function lineFor(item: OrderQuoteItem, offer: OfferSnapshot | null, quantityShift: number) {
  const cola = item.item_id === COLA_ID;
  const unit = cola ? 300 : item.variant_id === SMALL ? 700 : 1200;
  const extras = (item.option_ids ?? []).length * SERVER_SURCHARGE;
  return {
    item_name: cola ? 'Cola (erfunden)' : TONNO,
    item_number: cola ? '90' : '24',
    variant_name: cola ? 'Standard' : item.variant_id === SMALL ? 'klein' : 'groß',
    quantity: item.quantity + quantityShift,
    unit_price_cents: unit,
    tax_rate: 'reduced',
    piece_total_cents: unit + extras,
    line_total_cents: (unit + extras) * item.quantity,
    tax_cents: 0,
    options_snapshot: (item.option_ids ?? []).map(() => ({
      name: 'Extra Käse (erfunden)',
      surcharge_cents: SERVER_SURCHARGE,
    })),
    ...LINE_WITHOUT_REMOVALS,
    offer,
  };
}

function answerFor(
  draft: OrderQuoteDraft,
  offer: (item: OrderQuoteItem) => OfferSnapshot | null = offerOf,
  quantityShift = 0,
): PreviewOrderResult {
  const lines = draft.items.map((item) => lineFor(item, offer(item), quantityShift));
  const subtotal = lines.reduce((sum, line) => sum + line.line_total_cents, 0);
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
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

type Preview = (draft: OrderQuoteDraft) => PreviewOrderResult | Promise<PreviewOrderResult>;

function fakeApi(preview: Preview): NewOrderApi {
  return {
    getMenu: async () => ({ status: 'ok', menu: MENU }),
    previewOrder: async (draft) => preview(draft),
    createOrder: async () => ({ status: 'unclear' }),
    getOrderDetail: async () => ({ status: 'not_found' }),
    getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
    searchMenu: async () => ({ status: 'ok', suggestions: [] }),
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
  };
}

// Die erste Antwort kommt sofort; jede weitere wartet, bis der Test sie mit `answer` freigibt.
function heldAfterFirst() {
  let calls = 0;
  let release: (result: PreviewOrderResult) => void = () => undefined;
  let held: OrderQuoteDraft | null = null;
  const preview: Preview = (draft) => {
    calls += 1;
    if (calls === 1) return answerFor(draft);
    held = draft;
    return new Promise<PreviewOrderResult>((resolve) => {
      release = resolve;
    });
  };
  return {
    preview,
    answer: async (make: (draft: OrderQuoteDraft) => PreviewOrderResult) => {
      if (held === null) throw new Error('test: keine Vorschau angehalten');
      const draft = held;
      await act(async () => {
        release(make(draft));
        await vi.advanceTimersByTimeAsync(0);
      });
    },
  };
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

function tonno(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), TONNO_ID, SMALL));
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function positionButtons(): HTMLElement[] {
  return within(ticket()).getAllByRole('button', { name: /: Extras und Notiz$/ });
}

function positionButton(): HTMLElement {
  const [first] = positionButtons();
  if (first === undefined) throw new Error('test: keine Position');
  return first;
}

// Der Betrag trägt ein geschütztes Leerzeichen vor dem Euro-Zeichen.
function readable(text: string | null): string {
  return (text ?? '').replace(/ /g, ' ');
}

// Die Nebenzeile des Angebots an einer Position; `null`, wenn keine dasteht.
function offerLine(scope: HTMLElement = positionButton()): string | null {
  const found = within(scope).queryByText(/^Angebot /);
  return found === null ? null : readable(found.textContent);
}

async function shown(preview: Preview, draft: OrderDraft = tonno()): Promise<void> {
  render(<DraftHolder api={fakeApi(preview)} initialDraft={draft} />);
  await advance();
  await advance(DELAY_MS);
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

describe('Bestellzettel: Angebot an der Position', () => {
  it('nennt Angebot, Angebotspreis und Kartenpreis je Stück aus der Rechnung des Servers', async () => {
    await shown((draft) => answerFor(draft));

    expect(offerLine()).toBe(OFFER_TEXT);
    // Die Karte des Tablets kennt 8,50 €; die Rechnung des Servers 9,50 €.
    expect(readable(ticket().textContent)).not.toContain('8,50');
  });

  it('rechnet keine Ersparnis vor', async () => {
    await shown((draft) => answerFor(draft));

    expect(readable(ticket().textContent)).not.toContain('2,50');
  });

  it('steht im Namen der Position, den ein Vorleser hört', async () => {
    await shown((draft) => answerFor(draft));

    const named = within(ticket()).getByRole('button', {
      name: /Angebot Pizzatag \(erfunden\) · je 7,00\s€ statt 9,50\s€/,
    });
    expect(named).toBe(positionButton());
  });

  it('nennt bei zwei Stück mit Extra die Stückpreise, nicht Stück- oder Zeilenbetrag mit Extra', async () => {
    const start = tonno();
    const draft: OrderDraft = {
      ...start,
      lines: start.lines.map((line) => ({ ...line, quantity: 2, optionIds: [CHEESE] })),
    };
    await shown((quote) => answerFor(quote), draft);

    expect(offerLine()).toBe(OFFER_TEXT);
    expect(offerLine()).not.toMatch(/10,00|20,00/);
  });

  it('nennt das Angebot nur an der Position, für die es gilt', async () => {
    const draft = ok(addItem(tonno(), COLA_ID, COLA_ONLY));
    await shown((quote) => answerFor(quote), draft);

    const [pizza, cola] = positionButtons();
    if (pizza === undefined || cola === undefined) throw new Error('test: zwei Positionen');
    expect(offerLine(pizza)).toBe(OFFER_TEXT);
    expect(offerLine(cola)).toBeNull();
  });

  it('nennt ohne Angebot nichts davon', async () => {
    await shown((draft) => answerFor(draft, () => null));

    expect(ticket().textContent).not.toContain('Angebot');
    expect(ticket().textContent).not.toContain('statt');
  });

  it('nennt kein Angebot, solange die Rechnung nicht zum Zettel passt', async () => {
    await shown((draft) => answerFor(draft, offerOf, 1));

    expect(ticket().textContent).not.toContain('Angebot');
    expect(ticket().textContent).not.toContain(OFFER_NAME);
  });
});

describe('Bestellzettel: Angebot, während neu gerechnet wird', () => {
  it('lässt nach „Eins mehr“ den Namen ohne Betrag stehen und zeigt mit der Antwort wieder den vollen Text', async () => {
    const held = heldAfterFirst();
    await shown(held.preview);

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance();
    await advance(DELAY_MS);

    const waiting = offerLine();
    expect(waiting).toContain(`Angebot ${OFFER_NAME}`);
    expect(waiting).not.toMatch(/€|\d,\d\d/);

    await held.answer((draft) => answerFor(draft));

    expect(offerLine()).toBe(OFFER_TEXT);
  });

  it('nimmt die Zeile weg, wenn die neue Antwort kein Angebot mehr nennt', async () => {
    const held = heldAfterFirst();
    await shown(held.preview);
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance();
    await advance(DELAY_MS);

    await held.answer((draft) => answerFor(draft, () => null));

    expect(offerLine()).toBeNull();
  });

  it('nennt nichts, wenn die Vorschau scheitert', async () => {
    const held = heldAfterFirst();
    await shown(held.preview);
    fireEvent.click(within(ticket()).getByRole('button', { name: 'Eins mehr' }));
    await advance();
    await advance(DELAY_MS);

    await held.answer(() => ({ status: 'error' }));

    expect(ticket().textContent).not.toContain('Angebot');
  });

  it('nennt nichts, während eine inhaltlich geänderte Position (andere Größe) gerechnet wird', async () => {
    const held = heldAfterFirst();
    await shown(held.preview);

    fireEvent.click(positionButton());
    await advance();
    const sizes = within(screen.getByRole('dialog')).getByRole('group', { name: 'Größe' });
    fireEvent.click(within(sizes).getByRole('button', { name: /^groß\s/ }));
    await advance();
    await advance(DELAY_MS);

    expect(ticket().textContent).not.toContain('Angebot');
  });
});
