import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_POSITION_NOTE_LENGTH,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage, type NewOrderPageProps } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { withExtra, withNote } from './draft-lines.test-support';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Positionsblatt der Seite „Neue Bestellung“ (Prototyp annahme-bestellung, `lineSheet`): eine Position
// im Zettel antippen („Position antippen für Extras und Notiz.“) öffnet ein modales Blatt mit dem
// Artikel als Überschrift, den Extras der gewählten Größe — angeboten mit ihrem Aufpreis aus der Karte,
// nur zur Anzeige — und der Positionsnotiz. Grenzen aus dem Schema: höchstens 10 Extras, Notiz höchstens
// 140 Zeichen. Gewählte Extras stehen darunter mit Aufpreis und „… entfernen“. Die Summe bleibt Sache des
// Servers: nach einem Extra oder einer anderen Größe fragt die Seite die Vorschau neu und zeigt nur deren
// Zahlen; das Blatt rechnet keinen Positionspreis, es nennt nur Beträge aus den Zeilen des Servers. „Fertig“
// und Escape schließen; gleiche Stücke (gleiche Größe, gleiche Extras, gleiche Notiz) sind eine Position, das
// steht hinter dem Blatt schon so da. Der Fokus geht beim Öffnen auf das gewählte Stück, beim Schließen auf
// die Position. Eine gesperrte Eingabe hat kein Blatt. Die Stücke selbst prüft
// `NewOrderPage.pieces.test.tsx`. Die Uhr ist gefälscht (Fake-Timer), die Tipp-Pause hereingereicht. Erfundene
// Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c3';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const MIXED_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000030';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const MIXED_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000003001';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000001';
const ONION = '0b8b0b8b-0b8b-4b8b-8b8b-000000000002';
const TRUFFLE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000003';

const FUNGHI = 'Pizza Funghi (erfunden)';
const MIXED = 'Pizza Vielfalt (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';
const CHEESE_NAME = 'Extra Käse (erfunden)';
const ONION_NAME = 'Zwiebeln (erfunden)';
const TRUFFLE_NAME = 'Trüffel (erfunden)';
const NOTE = 'ohne Pilze am Rand (erfunden)';

function mixedOptionId(n: number): string {
  return `0b8b0b8b-0b8b-4b8b-8b8b-${String(100 + n).padStart(12, '0')}`;
}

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
            // Nur für „groß“ gepflegt: bei „klein“ nicht wählbar.
            {
              id: TRUFFLE,
              name: TRUFFLE_NAME,
              surcharges: [{ variant_id: FUNGHI_LARGE, surcharge_cents: 400 }],
            },
          ],
          ingredients: [],
        },
        {
          id: MIXED_ID,
          name: MIXED,
          item_number: '30',
          available: true,
          variants: [{ id: MIXED_ONLY, name: 'normal', price_cents: 1300 }],
          options: Array.from({ length: 11 }, (_, n) => ({
            id: mixedOptionId(n),
            name: `Belag ${n + 1} (erfunden)`,
            surcharges: [{ variant_id: MIXED_ONLY, surcharge_cents: 30 }],
          })),
          ingredients: [],
        },
      ],
    },
    {
      id: DRINKS_ID,
      name: 'Getränke',
      items: [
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
  incomplete: [{ item_id: FUNGHI_ID, option_id: TRUFFLE, problem: 'surcharge_missing' }],
});

// --- Antworten des Servers -------------------------------------------------------------------------

// Absichtlich „krumme“ Summen, die keine Rechnung aus Kartenpreis und Aufpreis ergibt: angezeigt werden
// darf nur, was der Server sagt.
const TOTAL_PLAIN = 1234;
const TOTAL_WITH_CHEESE = 1777;

function collect(draft: OrderQuoteDraft, totalCents: number): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines: draft.items.map((item) => ({
          item_name: FUNGHI,
          item_number: '23',
          variant_name: 'groß',
          quantity: item.quantity,
          unit_price_cents: totalCents,
          tax_rate: 'reduced',
          piece_total_cents: totalCents,
          line_total_cents: totalCents,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, () => totalCents),
        subtotal_cents: totalCents,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: totalCents, exceeds_limits: false },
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

function answerFor(draft: OrderQuoteDraft): PreviewOrderResult {
  const withCheese = draft.items.some((item) => (item.option_ids ?? []).includes(CHEESE));
  return collect(draft, withCheese ? TOTAL_WITH_CHEESE : TOTAL_PLAIN);
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previews: OrderQuoteDraft[];
  readonly menuCalls: () => number;
}

function fakeApi(
  opts: {
    readonly menu?: () => GetMenuResult | Promise<GetMenuResult>;
    readonly preview?: (draft: OrderQuoteDraft) => PreviewOrderResult | Promise<PreviewOrderResult>;
  } = {},
): FakeApi {
  const previews: OrderQuoteDraft[] = [];
  let menuCalls = 0;
  const api: NewOrderApi = {
    async getMenu() {
      menuCalls += 1;
      return opts.menu === undefined ? { status: 'ok', menu: MENU } : opts.menu();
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
  return { api, previews, menuCalls: () => menuCalls };
}

function DraftHolder({
  api,
  initialDraft,
  connection = 'online',
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection?: ConnectionStatus;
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

function draftWith(itemId: string, variantId: string): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), itemId, variantId));
}

function renderView(fake: FakeApi, draft: OrderDraft): { readonly unmount: () => void } {
  return render(<DraftHolder api={fake.api} initialDraft={draft} />);
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function positionButtons(): HTMLElement[] {
  return within(ticket()).queryAllByRole('button', { name: /: Extras und Notiz$/ });
}

function positionButton(label: string): HTMLElement {
  return within(ticket()).getByRole('button', {
    name: new RegExp(`^${escape(label)}.*: Extras und Notiz$`),
  });
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

function extraSelect(): HTMLSelectElement {
  const select = within(sheet()).getByRole('combobox', { name: 'Extras' });
  if (!(select instanceof HTMLSelectElement)) throw new Error('keine Auswahlliste');
  return select;
}

function offeredExtras(): string[] {
  return Array.from(extraSelect().options)
    .filter((option) => option.value !== '')
    .map((option) => option.textContent?.trim() ?? '');
}

function chooseExtra(optionId: string): void {
  fireEvent.change(extraSelect(), { target: { value: optionId } });
}

function noteBox(): HTMLTextAreaElement {
  const box = within(sheet()).getByRole('textbox', { name: /^Notiz/ });
  if (!(box instanceof HTMLTextAreaElement)) throw new Error('kein Textfeld');
  return box;
}

async function openSheet(label: string): Promise<void> {
  fireEvent.click(positionButton(label));
  await advance();
}

async function closeWithDone(): Promise<void> {
  fireEvent.click(within(sheet()).getByRole('button', { name: 'Fertig' }));
  await advance();
}

const FUNGHI_LARGE_LABEL = `23 ${FUNGHI}, groß`;
const EURO = /\d+,\d{2}\s*€/g;

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// --- Öffnen -----------------------------------------------------------------------------------------

describe('NewOrderPage: Position antippen', () => {
  it('nennt unter den Positionen „Position antippen für Extras und Notiz.“', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    expect(within(ticket()).getByText('Position antippen für Extras und Notiz.')).toBeDefined();
  });

  it('macht jede Position zu einem Knopf „…: Extras und Notiz“', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    expect(positionButtons()).toHaveLength(1);
    expect(positionButton(FUNGHI_LARGE_LABEL)).toBeDefined();
  });

  it('öffnet ein modales Blatt mit dem Artikel als Überschrift und dem Fokus auf dem Stück', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    await openSheet(FUNGHI_LARGE_LABEL);

    const dialog = screen.getByRole('dialog', { name: `23 ${FUNGHI}` });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(within(dialog).getByRole('heading', { name: `23 ${FUNGHI}` })).toBeDefined();
    expect(document.activeElement).toBe(dialog.querySelector('.piece-row .piece'));
  });

  it('macht hinter dem Blatt die Seite inert', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(
      within(ticket())
        .getByRole('heading', { name: 'Bestellzettel', hidden: true })
        .closest('[inert]'),
    ).not.toBeNull();
  });

  it('bietet in einer gesperrten Eingabe kein Blatt an', async () => {
    const draft = draftWith(FUNGHI_ID, FUNGHI_LARGE);
    const editing = renderView(fakeApi(), draft);
    await advance();
    expect(positionButtons()).toHaveLength(1);
    editing.unmount();

    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });
    renderView(fakeApi(), locked);
    await advance();

    expect(positionButtons()).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

// --- Extras je Größe --------------------------------------------------------------------------------

describe('NewOrderPage: Extras der gewählten Größe', () => {
  it('bietet die Extras der Größe „groß“ mit deren Aufpreis aus der Karte an', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    expect(within(sheet()).getByRole('heading', { name: 'Extras' })).toBeDefined();
    expect(offeredExtras().map((text) => text.replace(/\s/g, ' '))).toEqual([
      `${CHEESE_NAME} · 1,50 €`,
      `${ONION_NAME} · 0,80 €`,
      `${TRUFFLE_NAME} · 4,00 €`,
    ]);
    expect(within(sheet()).getByText('Aufpreis für „groß“.')).toBeDefined();
  });

  it('bietet bei „klein“ nur Extras mit Aufpreis für „klein“ an', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_SMALL));
    await advance();
    await openSheet(`23 ${FUNGHI}, klein`);

    expect(offeredExtras().map((text) => text.replace(/\s/g, ' '))).toEqual([
      `${CHEESE_NAME} · 1,00 €`,
      `${ONION_NAME} · 0,50 €`,
    ]);
    expect(within(sheet()).getByText('Aufpreis für „klein“.')).toBeDefined();
  });

  it('zeigt ein gewähltes Extra mit Aufpreis und „entfernen“; die Auswahl bietet es nicht mehr an', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    chooseExtra(CHEESE);
    await advance();

    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    expect((chosen.textContent ?? '').replace(/\s/g, ' ')).toContain(`+ ${CHEESE_NAME}`);
    expect((chosen.textContent ?? '').replace(/\s/g, ' ')).toContain('1,50 €');
    expect(within(chosen).getByRole('button', { name: `${CHEESE_NAME} entfernen` })).toBeDefined();
    expect(offeredExtras().some((text) => text.includes(CHEESE_NAME))).toBe(false);
  });

  it('nimmt ein Extra über „entfernen“ wieder heraus', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(CHEESE);
    await advance();

    fireEvent.click(within(sheet()).getByRole('button', { name: `${CHEESE_NAME} entfernen` }));
    await advance();

    expect(within(sheet()).queryByRole('list', { name: 'Gewählte Extras' })).toBeNull();
    expect(offeredExtras().some((text) => text.includes(CHEESE_NAME))).toBe(true);
  });

  it('nennt die Grenze von 10 Extras und bietet danach keins mehr an', async () => {
    let draft = draftWith(MIXED_ID, MIXED_ONLY);
    for (let n = 0; n < 10; n += 1) draft = withExtra(draft, 'p1', mixedOptionId(n));
    renderView(fakeApi(), draft);
    await advance();

    await openSheet(`30 ${MIXED}, normal`);

    expect(within(sheet()).queryByRole('combobox', { name: 'Extras' })).toBeNull();
    expect(within(sheet()).getByText('Höchstens 10 Extras je Position.')).toBeDefined();
  });

  it('sagt „Alle Extras gewählt.“, wenn nichts mehr übrig ist', async () => {
    const draft = withExtra(
      withExtra(draftWith(FUNGHI_ID, FUNGHI_SMALL), 'p1', CHEESE),
      'p1',
      ONION,
    );
    renderView(fakeApi(), draft);
    await advance();

    await openSheet(`23 ${FUNGHI}, klein`);

    expect(within(sheet()).queryByRole('combobox', { name: 'Extras' })).toBeNull();
    expect(within(sheet()).getByText('Alle Extras gewählt.')).toBeDefined();
  });

  it('zeigt ohne Extras auf der Karte keinen Abschnitt „Extras“', async () => {
    renderView(fakeApi(), draftWith(COLA_ID, COLA_ONLY));
    await advance();

    await openSheet(`${COLA}, 0,33 l`);

    expect(within(sheet()).queryByRole('heading', { name: 'Extras' })).toBeNull();
    expect(noteBox()).toBeDefined();
  });

  it('rechnet im Blatt nichts: ohne Antwort des Servers stehen nur Preise und Aufpreise aus der Karte', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(CHEESE);
    await advance();

    const amounts = (sheet().textContent ?? '').replace(/\s/g, ' ').match(EURO) ?? [];
    const allowed = new Set(['8,50 €', '11,50 €', '1,50 €', '0,80 €', '4,00 €']);
    expect(amounts.map((amount) => amount.replace(/\s/g, ' '))).not.toEqual([]);
    for (const amount of amounts) expect(allowed.has(amount.replace(/\s/g, ' '))).toBe(true);
  });
});

// --- Summe vom Server -------------------------------------------------------------------------------

describe('NewOrderPage: Summe nach einem Extra', () => {
  it('fragt die Vorschau mit den gewählten Extras neu und zeigt nur die Summe des Servers', async () => {
    const fake = fakeApi();
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    expect(ticket().textContent ?? '').toMatch(/12,34\s*€/);

    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(CHEESE);
    await advance();
    // Bis zur neuen Antwort steht die alte Summe nicht mehr da.
    expect(ticket().textContent ?? '').not.toMatch(/12,34\s*€/);
    await advance(DELAY_MS);

    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1, option_ids: [CHEESE] },
    ]);
    expect(ticket().textContent ?? '').toMatch(/17,77\s*€/);
  });

  it('schickt der Vorschau nie die Positionsnotiz', async () => {
    const fake = fakeApi();
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(ONION);
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await closeWithDone();
    await advance(DELAY_MS);

    expect(fake.previews.length).toBeGreaterThan(1);
    for (const body of fake.previews) expect(JSON.stringify(body)).not.toContain(NOTE);
  });
});

// --- Notiz ------------------------------------------------------------------------------------------

describe('NewOrderPage: Positionsnotiz', () => {
  it('hat ein Feld „Notiz (freiwillig)“ mit der Grenze aus dem Schema und einem Zähler', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    const box = noteBox();
    expect(box.maxLength).toBe(MAX_POSITION_NOTE_LENGTH);
    expect(within(sheet()).getByText(/Notiz/).textContent ?? '').toContain('(freiwillig)');

    fireEvent.change(box, { target: { value: NOTE } });
    await advance();

    expect(within(sheet()).getByText(`${NOTE.length} von 140 Zeichen`)).toBeDefined();
    expect(box.getAttribute('aria-describedby') ?? '').not.toBe('');
  });

  it('behält beim Tippen der Notiz dasselbe Feld mit dem Fokus', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const box = noteBox();
    box.focus();

    fireEvent.change(box, { target: { value: 'o' } });
    await advance();
    fireEvent.change(box, { target: { value: 'oh' } });
    await advance();

    expect(noteBox()).toBe(box);
    expect(document.activeElement).toBe(box);
  });

  it('zeigt Extras und Notiz nach „Fertig“ an der Position im Zettel', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(CHEESE);
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await closeWithDone();

    const text = (ticket().textContent ?? '').replace(/\s/g, ' ');
    expect(text).toContain(`+ ${CHEESE_NAME}`);
    expect(text).toContain(`Notiz: ${NOTE}`);
  });

  it('zeigt eine gemerkte Notiz beim erneuten Öffnen wieder an', async () => {
    renderView(fakeApi(), withNote(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', NOTE));
    await advance();

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(noteBox().value).toBe(NOTE);
  });
});

// --- Schließen und Fokus ----------------------------------------------------------------------------

describe('NewOrderPage: Blatt schließen', () => {
  it('„Fertig“ schließt und setzt den Fokus auf die Position', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    await closeWithDone();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(positionButton(FUNGHI_LARGE_LABEL));
  });

  it('Escape schließt wie „Fertig“ und behält die Änderungen', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    chooseExtra(ONION);
    await advance();

    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(positionButton(FUNGHI_LARGE_LABEL));
    expect((ticket().textContent ?? '').replace(/\s/g, ' ')).toContain(`+ ${ONION_NAME}`);
  });

  it('„Position entfernen“ nimmt die Position vom Zettel, schließt und setzt den Fokus auf den Zettel', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Position entfernen' }));
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(positionButtons()).toEqual([]);
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { name: 'Bestellzettel' }),
    );
  });
});

describe('NewOrderPage: Reihenfolge der Extras', () => {
  it('ordnet gewählte Extras nach der Karte, nicht nach der Reihenfolge des Wählens', async () => {
    const fake = fakeApi();
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);

    chooseExtra(TRUFFLE);
    chooseExtra(CHEESE);
    chooseExtra(ONION);
    await advance(DELAY_MS);

    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    const names = within(chosen)
      .getAllByRole('listitem')
      .map((item) => item.textContent ?? '');
    expect(
      names.map((text) => [CHEESE_NAME, ONION_NAME, TRUFFLE_NAME].find((n) => text.includes(n))),
    ).toEqual([CHEESE_NAME, ONION_NAME, TRUFFLE_NAME]);
    expect(fake.previews.at(-1)?.items[0]?.option_ids).toEqual([CHEESE, ONION, TRUFFLE]);
  });
});

// --- Gleiche Positionen -----------------------------------------------------------------------------

describe('NewOrderPage: gleiche Positionen zusammenfassen', () => {
  // „23 groß“ mit extra Käse und darunter „23 groß“ ohne Extras.
  function twoLines(): OrderDraft {
    const first = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    return ok(addItem(first, FUNGHI_ID, FUNGHI_LARGE));
  }

  it('fasst eine Position nach „Fertig“ mit einer gleichen zusammen und setzt den Fokus darauf', async () => {
    const fake = fakeApi();
    renderView(fake, twoLines());
    await advance(DELAY_MS);
    expect(positionButtons()).toHaveLength(2);
    const plain = positionButtons()[1];
    if (plain === undefined) throw new Error('test setup: zweite Position');

    fireEvent.click(plain);
    await advance();
    chooseExtra(CHEESE);
    await closeWithDone();
    await advance(DELAY_MS);

    expect(positionButtons()).toHaveLength(1);
    expect(
      within(ticket()).getByRole('group', {
        name: new RegExp(`^Menge ${escape(FUNGHI_LARGE_LABEL)}`),
      }).textContent,
    ).toContain('2');
    expect(document.activeElement).toBe(positionButtons()[0]);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2, option_ids: [CHEESE] },
    ]);
  });

  it('lässt Positionen mit verschiedener Notiz getrennt', async () => {
    renderView(fakeApi(), twoLines());
    await advance(DELAY_MS);
    const plain = positionButtons()[1];
    if (plain === undefined) throw new Error('test setup: zweite Position');

    fireEvent.click(plain);
    await advance();
    chooseExtra(CHEESE);
    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await closeWithDone();

    expect(positionButtons()).toHaveLength(2);
  });

  it('der Zettel steht hinter dem Blatt schon gebündelt, die Stücke behalten im Blatt Nummer und Platz', async () => {
    renderView(fakeApi(), twoLines());
    await advance(DELAY_MS);
    const plain = positionButtons()[1];
    if (plain === undefined) throw new Error('test setup: zweite Position');

    fireEvent.click(plain);
    await advance();
    chooseExtra(CHEESE);
    await advance();

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(
      within(ticket()).queryAllByRole('button', { name: /: Extras und Notiz$/, hidden: true }),
    ).toHaveLength(1);
    expect(sheet().querySelectorAll('.piece-row')).toHaveLength(2);
    expect(within(sheet()).getByText('Änderungen gelten für Stück 2.')).toBeDefined();
  });
});

// --- Fokus und Ansagen im Blatt ---------------------------------------------------------------------

function said(): string {
  return screen
    .getAllByRole('status', { hidden: true })
    .map((el) => el.textContent ?? '')
    .join(' | ');
}

function removeButton(name: string): HTMLElement {
  return within(sheet()).getByRole('button', { name: `${name} entfernen` });
}

const FUNGHI_ORDER: readonly string[] = [CHEESE, ONION, TRUFFLE];

describe('NewOrderPage: Fokus nach der Wahl eines Extras', () => {
  it('setzt nach dem letzten wählbaren Extra den Fokus auf dessen Entfernen-Knopf und sagt „Alle Extras gewählt.“', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_SMALL), 'p1', CHEESE);
    renderView(fakeApi(), draft);
    await advance();
    await openSheet(`23 ${FUNGHI}, klein`);

    chooseExtra(ONION);
    await advance();

    expect(document.activeElement).toBe(removeButton(ONION_NAME));
    expect(said()).toContain(`${ONION_NAME} dazu`);
    expect(said()).toContain('Alle Extras gewählt.');
  });

  it('setzt an der Grenze von 10 den Fokus auf das eben gewählte Extra und sagt die Grenze an', async () => {
    let draft = draftWith(MIXED_ID, MIXED_ONLY);
    for (let n = 0; n < 9; n += 1) draft = withExtra(draft, 'p1', mixedOptionId(n));
    renderView(fakeApi(), draft);
    await advance();
    await openSheet(`30 ${MIXED}, normal`);

    chooseExtra(mixedOptionId(9));
    await advance();

    expect(document.activeElement).toBe(removeButton('Belag 10 (erfunden)'));
    expect(said()).toContain('Höchstens 10 Extras je Position.');
  });
});

describe('NewOrderPage: Fokus nach dem Entfernen eines Extras', () => {
  it('geht auf den nächsten Entfernen-Knopf, sonst den vorigen, sonst die Auswahl', async () => {
    let draft = draftWith(FUNGHI_ID, FUNGHI_LARGE);
    for (const id of FUNGHI_ORDER) draft = withExtra(draft, 'p1', id);
    renderView(fakeApi(), draft);
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(removeButton(ONION_NAME));
    await advance();
    expect(document.activeElement).toBe(removeButton(TRUFFLE_NAME));

    fireEvent.click(removeButton(TRUFFLE_NAME));
    await advance();
    expect(document.activeElement).toBe(removeButton(CHEESE_NAME));

    fireEvent.click(removeButton(CHEESE_NAME));
    await advance();
    expect(document.activeElement).toBe(extraSelect());
  });
});

describe('NewOrderPage: Notiz an der Grenze', () => {
  it('sagt einmal an, wenn die Notiz 140 Zeichen erreicht', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.change(noteBox(), { target: { value: 'x'.repeat(139) } });
    await advance();
    expect(said()).not.toContain('Notiz: höchstens 140 Zeichen erreicht.');

    fireEvent.change(noteBox(), { target: { value: 'x'.repeat(140) } });
    await advance();
    expect(said()).toContain('Notiz: höchstens 140 Zeichen erreicht.');
  });

  it('nennt im Feld einen Platzhalter je Kategorie wie im Prototyp', async () => {
    const pizza = renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    expect(noteBox().placeholder).toBe('z. B. halb Salami, halb Funghi');
    pizza.unmount();

    renderView(fakeApi(), draftWith(COLA_ID, COLA_ONLY));
    await advance();
    await openSheet(`${COLA}, 0,33 l`);
    expect(noteBox().placeholder).toBe('z. B. extra scharf');
  });
});

describe('NewOrderPage: Escape und Zurück-Geste im Blatt', () => {
  it('lässt Escape während einer Eingabe mit Kompositionshilfe dem Feld', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.keyDown(noteBox(), { key: 'Escape', isComposing: true });
    await advance();

    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('schließt nicht, wenn ein Feld Escape schon selbst behandelt hat', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const box = noteBox();
    box.addEventListener('keydown', (event) => event.preventDefault());

    fireEvent.keyDown(box, { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).not.toBeNull();
  });

  it('schließt mit der Zurück-Geste zuerst das Blatt und setzt den Fokus auf die Position', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    expect(window.location.pathname).toBe('/neu');

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(positionButton(FUNGHI_LARGE_LABEL));
  });

  it('legt beim Öffnen einen Eintrag im Verlauf an, ohne die Adresse zu ändern', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    const before = window.history.length;

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(window.history.length).toBe(before + 1);
    expect(window.location.pathname).toBe('/neu');
    expect(window.location.search).toBe('');
  });
});

// --- Extras ohne Karte, verschwundene Extras, fehlender Aufpreis --------------------------------------

const GHOST = '0b8b0b8b-0b8b-4b8b-8b8b-0000000000ff';

describe('NewOrderPage: Extras ohne geladene Karte', () => {
  it('nimmt die Extras aus der Rechnung des Servers, wenn die Karte fehlt', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    const preview = (quote: OrderQuoteDraft): PreviewOrderResult => {
      const answer = collect(quote, TOTAL_WITH_CHEESE);
      if (answer.status !== 'ok' || !answer.preview.quote.goods.ok) return answer;
      const parsed = OrderPreviewResponseSchema.parse({
        ...answer.preview,
        quote: {
          ...answer.preview.quote,
          goods: {
            ...answer.preview.quote.goods,
            lines: answer.preview.quote.goods.lines.map((line) => ({
              ...line,
              options_snapshot: [{ name: CHEESE_NAME, surcharge_cents: 150 }],
            })),
          },
        },
      });
      return { status: 'ok', preview: parsed };
    };
    renderView(fakeApi({ menu: () => ({ status: 'network' }), preview }), draft);
    await advance(DELAY_MS);

    expect((ticket().textContent ?? '').replace(/\s/g, ' ')).toContain(`+ ${CHEESE_NAME}`);
  });

  it('sagt „Extras gewählt, Karte nicht geladen“, solange auch die Rechnung fehlt', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    renderView(
      fakeApi({
        menu: () => ({ status: 'network' }),
        preview: () => new Promise<PreviewOrderResult>(() => undefined),
      }),
      draft,
    );
    await advance(DELAY_MS);

    expect(ticket().textContent ?? '').toContain('Extras gewählt, Karte nicht geladen');
  });
});

describe('NewOrderPage: gewähltes Extra nicht mehr auf der Karte', () => {
  it('nennt es im Zettel und bietet es im Blatt zum Entfernen an', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', GHOST);
    renderView(fakeApi(), draft);
    await advance();

    expect((ticket().textContent ?? '').replace(/\s/g, ' ')).toContain(
      '+ Extra (nicht mehr auf der Karte)',
    );

    await openSheet(FUNGHI_LARGE_LABEL);
    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    expect(chosen.textContent ?? '').toContain('Extra nicht mehr auf der Karte');
    fireEvent.click(removeButton('Extra nicht mehr auf der Karte'));
    await closeWithDone();

    expect(ticket().textContent ?? '').not.toContain('nicht mehr auf der Karte');
  });
});

describe('NewOrderPage: Extra ohne Aufpreis für die Größe', () => {
  it('markiert ein gewähltes Extra ohne Preis für diese Größe zum Abwählen', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_SMALL), 'p1', TRUFFLE);
    renderView(fakeApi(), draft);
    await advance();

    await openSheet(`23 ${FUNGHI}, klein`);

    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    expect(chosen.textContent ?? '').toContain('für „klein“ kein Preis — abwählen');
  });

  it('nennt bei fehlendem Preis auch ein Extra dieser Position als möglichen Grund', async () => {
    const rejected = (): PreviewOrderResult => ({
      status: 'ok',
      preview: OrderPreviewResponseSchema.parse({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'price_missing', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'price_missing' },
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
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_SMALL), 'p1', TRUFFLE);
    renderView(fakeApi({ preview: rejected }), draft);
    await advance(DELAY_MS);

    const text = ticket().textContent ?? '';
    expect(text).toContain('oder ein Extra dieser Position');
  });
});

describe('NewOrderPage: Blatt einer verschwundenen Position', () => {
  function pageProps(api: NewOrderApi, draft: OrderDraft): NewOrderPageProps {
    return {
      api,
      timezone: 'Europe/Berlin',
      draft,
      onDraftChange: () => true,
      onBeginSend: () => false,
      onDraftUpdate: () => undefined,
      onSessionExpired: () => undefined,
      onNewOrder: () => undefined,
      onShowOverview: () => undefined,
      onDiscard: () => undefined,
      previewDelayMs: DELAY_MS,
    };
  }

  it('schließt, setzt den Fokus auf den Zettel und sagt es an', async () => {
    const fake = fakeApi();
    const draft = draftWith(FUNGHI_ID, FUNGHI_LARGE);
    const view = render(<NewOrderPage {...pageProps(fake.api, draft)} />);
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    view.rerender(<NewOrderPage {...pageProps(fake.api, { ...draft, lines: [] })} />);
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { name: 'Bestellzettel' }),
    );
    expect(said()).toContain('Die Position steht nicht mehr auf dem Zettel.');
  });
});

// --- Verlaufseintrag des Blatts ---------------------------------------------------------------------

describe('NewOrderPage: Verlaufseintrag des Blatts', () => {
  it('geht beim Schließen mit „Fertig“ genau einen Schritt zurück und hinterlässt keinen verwaisten Eintrag', async () => {
    const back = vi.spyOn(window.history, 'back');
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const lengthWithSheet = window.history.length;
    expect(window.history.state).not.toBeNull();

    await closeWithDone();
    // jsdom reiht den Verlaufsschritt in die gefälschte Uhr ein.
    await advance(1);

    expect(back).toHaveBeenCalledTimes(1);
    expect(window.history.state).toBeNull();
    expect(window.location.pathname).toBe('/neu');
    expect(screen.queryByRole('dialog')).toBeNull();
    // Der Eintrag des Blatts liegt nur noch als Vorwärts-Schritt; ein neues Öffnen ersetzt ihn.
    await openSheet(FUNGHI_LARGE_LABEL);
    expect(window.history.length).toBe(lengthWithSheet);
  });

  it('legt keinen Blatt-Eintrag unter einer fremden Adresse an, wenn der Rücksprung erst dort ankommt', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    // Der Eintrag, auf dem der Rücksprung landen wird, trägt inzwischen eine andere Ansicht.
    window.history.replaceState(null, '', '/heute');
    await openSheet(FUNGHI_LARGE_LABEL);
    // Schließen per Knopf stößt den Rücksprung an; das Blatt öffnet wieder, bevor er ankommt.
    fireEvent.click(within(sheet()).getByRole('button', { name: 'Fertig' }));
    fireEvent.click(positionButton(FUNGHI_LARGE_LABEL));
    expect(screen.getByRole('dialog')).toBeDefined();

    // jsdom reiht den Verlaufsschritt in die gefälschte Uhr ein.
    await advance(1);

    expect(window.history.state).toBeNull();
    expect(window.location.pathname).toBe('/heute');
  });

  it('räumt den Eintrag auf, wenn die Seite mit offenem Blatt aushängt', async () => {
    const back = vi.spyOn(window.history, 'back');
    const view = renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    view.unmount();
    // jsdom reiht den Verlaufsschritt in die gefälschte Uhr ein.
    await advance(1);

    expect(back).toHaveBeenCalledTimes(1);
    expect(window.history.state).toBeNull();
    expect(window.location.pathname).toBe('/neu');
  });

  it('tut bei der Zurück-Geste auf einem verwaisten Eintrag nichts Sichtbares', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    await closeWithDone();
    // jsdom reiht den Verlaufsschritt in die gefälschte Uhr ein; danach steht nur noch der Eintrag der
    // Seite da.
    await advance(1);
    expect(window.history.state).toBeNull();
    const focused = document.activeElement;
    const before = said();
    const ticketBefore = ticket().textContent;

    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate', { state: null }));
    });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(focused);
    expect(said()).toBe(before);
    expect(ticket().textContent).toBe(ticketBefore);
  });
});

// --- Extras per Tastatur ----------------------------------------------------------------------------

describe('NewOrderPage: Extras per Tastatur wählen', () => {
  it('nimmt beim Blättern mit den Pfeiltasten nichts auf, erst Enter nimmt das Extra auf', async () => {
    const fake = fakeApi();
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    const previews = fake.previews.length;
    const select = extraSelect();
    select.focus();

    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: CHEESE } });
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: ONION } });
    await advance(DELAY_MS);

    expect(within(sheet()).queryByRole('list', { name: 'Gewählte Extras' })).toBeNull();
    expect(fake.previews).toHaveLength(previews);

    fireEvent.keyDown(extraSelect(), { key: 'Enter' });
    await advance(DELAY_MS);

    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    expect(chosen.textContent ?? '').toContain(ONION_NAME);
    expect(chosen.textContent ?? '').not.toContain(CHEESE_NAME);
  });

  it('nimmt beim Wählen mit Zeiger oder Finger sofort auf', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.pointerDown(extraSelect());
    fireEvent.change(extraSelect(), { target: { value: CHEESE } });
    await advance();

    expect(
      within(sheet()).getByRole('list', { name: 'Gewählte Extras' }).textContent ?? '',
    ).toContain(CHEESE_NAME);
  });
});

// --- Positionspreis ---------------------------------------------------------------------------------

// Krumme Beträge, die sich aus Kartenpreis, Aufpreis und Menge nicht ergeben: je Größe einer, damit eine
// Zeile nur so im Blatt stehen kann, wie sie vom Server kommt.
const LINE_LARGE = 1321;
const LINE_SMALL = 987;

function linesByVariant(quote: OrderQuoteDraft): PreviewOrderResult {
  const totals = quote.items.map((item) =>
    item.variant_id === FUNGHI_SMALL ? LINE_SMALL : LINE_LARGE,
  );
  const subtotal = totals.reduce((sum, total) => sum + total, 0);
  return {
    status: 'ok',
    preview: OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines: quote.items.map((item, index) => ({
            item_name: FUNGHI,
            item_number: '23',
            variant_name: item.variant_id === FUNGHI_SMALL ? 'klein' : 'groß',
            quantity: item.quantity,
            unit_price_cents: totals[index],
            tax_rate: 'reduced',
            piece_total_cents: totals[index],
            line_total_cents: totals[index],
            tax_cents: 0,
            options_snapshot: [],
            ...LINE_WITHOUT_REMOVALS,
          })),
          item_totals: itemTotalsFor(quote.items, (_, index) => totals[index] ?? 0),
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

function priceLine(): HTMLElement {
  const row = within(sheet()).getByText(/^\d+ Stück$/).parentElement;
  if (row === null) throw new Error('keine Preiszeile');
  return row;
}

function priceText(): string {
  return (priceLine().textContent ?? '').replace(/\s/g, ' ');
}

const SMALL_LABEL = `23 ${FUNGHI}, klein`;

function sizeGroup(): HTMLElement {
  return within(sheet()).getByRole('group', { name: 'Größe' });
}

function sizeChip(name: string): HTMLElement {
  return within(sizeGroup()).getByRole('button', { name: new RegExp(`^${escape(name)}\\s`) });
}

describe('NewOrderPage: Positionspreis im Blatt', () => {
  it('nennt Stückzahl und den Zeilenbetrag des Servers direkt über den Aktionen', async () => {
    renderView(fakeApi({ preview: linesByVariant }), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe('1 Stück13,21 €');
    // Im selben festen Bereich wie die Knöpfe: sonst läge der Preis bei wenig Höhe dahinter.
    expect(priceLine().nextElementSibling).toBe(
      within(sheet()).getByRole('button', { name: 'Fertig' }),
    );
  });

  it('übernimmt bei mehreren Stück den Zeilenbetrag und rechnet ihn nicht nach', async () => {
    const draft = ok(addItem(draftWith(FUNGHI_ID, FUNGHI_LARGE), FUNGHI_ID, FUNGHI_LARGE));
    renderView(fakeApi({ preview: linesByVariant }), draft);
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe('2 Stück13,21 €');
  });

  it('nennt die Summe aller Positionen des Gerichts, nicht nur die der geöffneten', async () => {
    const draft = ok(addItem(draftWith(FUNGHI_ID, FUNGHI_LARGE), FUNGHI_ID, FUNGHI_SMALL));
    renderView(fakeApi({ preview: linesByVariant }), draft);
    await advance(DELAY_MS);

    await openSheet(SMALL_LABEL);

    expect(priceText()).toBe('2 Stück23,08 €');
  });

  it('zählt ein anderes Gericht nicht mit', async () => {
    const draft = ok(addItem(draftWith(COLA_ID, COLA_ONLY), FUNGHI_ID, FUNGHI_SMALL));
    renderView(fakeApi({ preview: linesByVariant }), draft);
    await advance(DELAY_MS);

    await openSheet(SMALL_LABEL);

    expect(priceText()).toBe('1 Stück9,87 €');
  });

  it('steht auch bei einem Gericht mit nur einer Größe da', async () => {
    renderView(fakeApi(), draftWith(COLA_ID, COLA_ONLY));
    await advance(DELAY_MS);

    await openSheet(`${COLA}, 0,33 l`);

    expect(priceText()).toBe('1 Stück12,34 €');
  });

  it('sagt „Preis wird berechnet …“, solange die Vorschau läuft, und nennt keinen Betrag', async () => {
    renderView(
      fakeApi({ preview: () => new Promise<PreviewOrderResult>(() => undefined) }),
      draftWith(FUNGHI_ID, FUNGHI_LARGE),
    );
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe('1 StückPreis wird berechnet …');
  });

  it('zeigt nach einer Änderung am Zettel sofort keinen alten Betrag mehr', async () => {
    renderView(fakeApi({ preview: linesByVariant }), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    expect(priceText()).toContain('13,21 €');

    chooseExtra(ONION);
    await advance();

    expect(priceText()).toBe('1 StückPreis wird berechnet …');
    await advance(DELAY_MS);
    expect(priceText()).toBe('1 Stück13,21 €');
  });

  it('bleibt beim Tippen der Notiz stehen: sie ändert keinen Betrag', async () => {
    const fake = fakeApi({ preview: linesByVariant });
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    const asked = fake.previews.length;

    fireEvent.change(noteBox(), { target: { value: NOTE } });
    await advance(DELAY_MS);

    expect(priceText()).toBe('1 Stück13,21 €');
    expect(fake.previews).toHaveLength(asked);
  });

  for (const connection of ['offline', 'degraded'] as const) {
    it(`nennt ohne Antwort des Servers (${connection}) den Stand, nicht den zuletzt berechneten Betrag`, async () => {
      const fake = fakeApi({ preview: linesByVariant });
      const draft = draftWith(FUNGHI_ID, FUNGHI_LARGE);
      const view = render(<DraftHolder api={fake.api} initialDraft={draft} />);
      await advance(DELAY_MS);
      await openSheet(FUNGHI_LARGE_LABEL);
      expect(priceText()).toContain('13,21 €');

      view.rerender(<DraftHolder api={fake.api} initialDraft={draft} connection={connection} />);
      await advance();

      expect(priceText()).toBe(
        '1 StückPreis ohne Verbindung nicht verfügbar. Keinen Betrag nennen.',
      );
    });
  }

  const NO_PRICE = '1 StückPreis nicht verfügbar. Keinen Betrag nennen.';

  it('nennt nach einer gescheiterten Vorschau keinen Betrag', async () => {
    renderView(
      fakeApi({ preview: () => ({ status: 'network' }) }),
      draftWith(FUNGHI_ID, FUNGHI_LARGE),
    );
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe(NO_PRICE);
  });

  it('nennt nach einer zurückgewiesenen Vorschau keinen Betrag', async () => {
    renderView(
      fakeApi({ preview: () => ({ status: 'bad_request' }) }),
      draftWith(FUNGHI_ID, FUNGHI_LARGE),
    );
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe(NO_PRICE);
  });

  it('sagt während der Bremse des Servers „Preis wird berechnet …“: gefragt wird von selbst', async () => {
    renderView(
      fakeApi({ preview: () => ({ status: 'rate_limited', retryAfterSeconds: 30 }) }),
      draftWith(FUNGHI_ID, FUNGHI_LARGE),
    );
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe('1 StückPreis wird berechnet …');
  });

  it('nennt bei einer abgelehnten Position keinen Betrag, auch nicht 0', async () => {
    const rejected = (): PreviewOrderResult => ({
      status: 'ok',
      preview: OrderPreviewResponseSchema.parse({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'price_missing', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'price_missing' },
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
    renderView(fakeApi({ preview: rejected }), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe(NO_PRICE);
  });

  it('nennt keinen Betrag, wenn die Rechnung nicht zum Zettel passt', async () => {
    const twoLines = (quote: OrderQuoteDraft): PreviewOrderResult =>
      linesByVariant({ ...quote, items: [...quote.items, ...quote.items] });
    renderView(fakeApi({ preview: twoLines }), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceText()).toBe(NO_PRICE);
  });

  it('steht in keiner Live-Region, und keine Ansage nennt einen Betrag', async () => {
    renderView(fakeApi({ preview: linesByVariant }), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);

    expect(priceLine().closest('[role="status"], [role="alert"], [aria-live]')).toBeNull();

    fireEvent.click(sizeChip('klein'));
    await advance(DELAY_MS);

    expect(priceText()).toContain('9,87 €');
    expect(said()).not.toMatch(/€/);
  });
});

// --- Größe im Blatt ---------------------------------------------------------------------------------

describe('NewOrderPage: Größe im Blatt', () => {
  it('bietet je Größe einen Knopf mit Name und Preis aus der Karte, die aktive mit Häkchen', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    await openSheet(FUNGHI_LARGE_LABEL);

    expect(within(sheet()).getByRole('heading', { name: 'Größe' })).toBeDefined();
    const chips = within(sizeGroup()).getAllByRole('button');
    expect(chips.map((chip) => (chip.textContent ?? '').replace(/\s/g, ' '))).toEqual([
      'klein 8,50 €',
      'groß 11,50 €',
    ]);
    expect(sizeChip('klein').getAttribute('aria-pressed')).toBe('false');
    expect(sizeChip('klein').querySelector('svg')).toBeNull();
    expect(sizeChip('groß').getAttribute('aria-pressed')).toBe('true');
    expect(sizeChip('groß').querySelector('svg')).not.toBeNull();
  });

  it('zeigt bei nur einer Größe keinen Abschnitt „Größe“', async () => {
    renderView(fakeApi(), draftWith(COLA_ID, COLA_ONLY));
    await advance();

    await openSheet(`${COLA}, 0,33 l`);

    expect(within(sheet()).queryByRole('heading', { name: 'Größe' })).toBeNull();
    expect(within(sheet()).queryByRole('group', { name: 'Größe' })).toBeNull();
  });

  it('steht zwischen Kopf und Extras; danach Notiz, Preis und Aktionen', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();

    await openSheet(FUNGHI_LARGE_LABEL);

    const order = [
      within(sheet()).getByRole('heading', { name: `23 ${FUNGHI}` }),
      within(sheet()).getByRole('heading', { name: 'Größe' }),
      within(sheet()).getByRole('heading', { name: 'Extras' }),
      noteBox(),
      priceLine(),
      within(sheet()).getByRole('button', { name: 'Fertig' }),
    ];
    for (const [index, element] of order.entries()) {
      const next = order[index + 1];
      if (next === undefined) continue;
      expect(element.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    }
  });

  it('wechselt die Größe: die Position heißt neu, die alte Summe ist sofort weg, die neue kommt vom Server', async () => {
    const fake = fakeApi({ preview: linesByVariant });
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    expect(ticket().textContent ?? '').toMatch(/13,21\s*€/);

    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(sizeChip('klein').getAttribute('aria-pressed')).toBe('true');
    expect(sizeChip('groß').getAttribute('aria-pressed')).toBe('false');
    expect(ticket().textContent ?? '').not.toMatch(/13,21\s*€/);
    expect(priceText()).toBe('1 StückPreis wird berechnet …');
    expect(within(sheet()).getByText('Aufpreis für „klein“.')).toBeDefined();

    await advance(DELAY_MS);

    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_SMALL, quantity: 1 },
    ]);
    expect(ticket().textContent ?? '').toMatch(/9,87\s*€/);
    expect(priceText()).toBe('1 Stück9,87 €');
    expect(ticket().textContent ?? '').toContain(SMALL_LABEL);
  });

  it('bietet danach die Extras der neuen Größe mit deren Aufpreis an', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(offeredExtras().map((text) => text.replace(/\s/g, ' '))).toEqual([
      `${CHEESE_NAME} · 1,00 €`,
      `${ONION_NAME} · 0,50 €`,
    ]);
  });

  it('lässt das Blatt offen, behält den Fokus auf dem gewählten Knopf und ändert den Verlauf nicht', async () => {
    const back = vi.spyOn(window.history, 'back');
    const pushState = vi.spyOn(window.history, 'pushState');
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const pushes = pushState.mock.calls.length;
    const entry: unknown = window.history.state;
    const chip = sizeChip('klein');
    chip.focus();

    fireEvent.click(chip, { detail: 0 });
    await advance(DELAY_MS);

    expect(screen.getByRole('dialog')).toBeDefined();
    expect(sizeChip('klein')).toBe(chip);
    expect(document.activeElement).toBe(chip);
    expect(pushState.mock.calls).toHaveLength(pushes);
    expect(back).not.toHaveBeenCalled();
    expect(window.history.state).toBe(entry);
  });

  it('setzt den Fokus nach einem Tipp auf den gewählten Knopf, auch wenn der Browser ihn nicht setzt', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const chip = sizeChip('klein');

    fireEvent.pointerDown(chip, { pointerId: 1, pointerType: 'touch', isPrimary: true });
    fireEvent.click(chip, { detail: 1 });
    await advance();

    expect(document.activeElement).toBe(chip);
  });

  it('sagt die neue Größe an und zeigt im Blatt keinen Satz, wenn kein Extra wegfällt', async () => {
    const draft = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    renderView(fakeApi(), draft);
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(said()).toContain('Größe klein.');
    expect(said()).not.toContain('Entfernt');
    expect(sheet().textContent ?? '').not.toContain('Entfernt');
    expect(
      within(sheet()).getByRole('list', { name: 'Gewählte Extras' }).textContent ?? '',
    ).toContain(CHEESE_NAME);
  });

  it('entfernt Extras ohne Aufpreis in der neuen Größe, sichtbar im Blatt und in der Ansage', async () => {
    const fake = fakeApi();
    const withCheese = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    renderView(fake, withExtra(withCheese, 'p1', TRUFFLE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(sizeChip('klein'));
    await advance(DELAY_MS);

    const sentence = `Größe klein. Entfernt: ${TRUFFLE_NAME}.`;
    expect(within(sheet()).getByText(sentence)).toBeDefined();
    expect(said()).toContain(sentence);
    const chosen = within(sheet()).getByRole('list', { name: 'Gewählte Extras' });
    expect(chosen.textContent ?? '').toContain(CHEESE_NAME);
    expect(chosen.textContent ?? '').not.toContain(TRUFFLE_NAME);
    expect(fake.previews.at(-1)?.items[0]?.option_ids).toEqual([CHEESE]);
  });

  it('nennt mehrere entfernte Extras, auch eines, das nicht mehr auf der Karte steht', async () => {
    const withTruffle = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', TRUFFLE);
    renderView(fakeApi(), withExtra(withTruffle, 'p1', GHOST));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);

    fireEvent.click(sizeChip('klein'));
    await advance();

    const sentence = `Größe klein. Entfernt: ${TRUFFLE_NAME}, Extra nicht mehr auf der Karte.`;
    expect(within(sheet()).getByText(sentence)).toBeDefined();
    expect(said()).toContain(sentence);
    expect(within(sheet()).queryByRole('list', { name: 'Gewählte Extras' })).toBeNull();
  });

  it('nimmt den Satz über entfernte Extras beim nächsten Wechsel weg', async () => {
    const withTruffle = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', TRUFFLE);
    renderView(fakeApi(), withTruffle);
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const sentence = `Größe klein. Entfernt: ${TRUFFLE_NAME}.`;

    fireEvent.click(sizeChip('klein'));
    await advance();
    expect(within(sheet()).getByText(sentence)).toBeDefined();

    fireEvent.click(sizeChip('groß'));
    await advance();
    expect(within(sheet()).queryByText(sentence)).toBeNull();
  });

  it('nimmt den Satz über entfernte Extras weg, wenn danach ein Extra dazukommt', async () => {
    const withTruffle = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', TRUFFLE);
    renderView(fakeApi(), withTruffle);
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    fireEvent.click(sizeChip('klein'));
    await advance();

    chooseExtra(CHEESE);
    await advance();

    expect(sheet().textContent ?? '').not.toContain('Entfernt');
  });

  it('nimmt den Satz über entfernte Extras weg, wenn danach ein Extra entfernt wird', async () => {
    const withCheese = withExtra(draftWith(FUNGHI_ID, FUNGHI_LARGE), 'p1', CHEESE);
    renderView(fakeApi(), withExtra(withCheese, 'p1', TRUFFLE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    fireEvent.click(sizeChip('klein'));
    await advance();
    expect(sheet().textContent ?? '').toContain('Entfernt');

    fireEvent.click(removeButton(CHEESE_NAME));
    await advance();

    expect(sheet().textContent ?? '').not.toContain('Entfernt');
  });

  it('tut nichts, wenn die aktive Größe noch einmal gewählt wird: keine Vorschau, keine Ansage', async () => {
    const fake = fakeApi();
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    const asked = fake.previews.length;
    const before = said();

    fireEvent.click(sizeChip('groß'));
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(said()).toBe(before);
    expect(ticket().textContent ?? '').toMatch(/12,34\s*€/);
  });

  it('vergisst ein per Pfeiltaste angesteuertes Extra: Enter nimmt danach nichts zum alten Preis auf', async () => {
    renderView(fakeApi(), draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance();
    await openSheet(FUNGHI_LARGE_LABEL);
    const select = extraSelect();
    fireEvent.keyDown(select, { key: 'ArrowDown' });
    fireEvent.change(select, { target: { value: CHEESE } });
    expect(extraSelect().value).toBe(CHEESE);

    fireEvent.click(sizeChip('klein'));
    await advance();

    expect(extraSelect().value).toBe('');
    fireEvent.keyDown(extraSelect(), { key: 'Enter' });
    await advance();
    expect(within(sheet()).queryByRole('list', { name: 'Gewählte Extras' })).toBeNull();
  });

  it('bündelt die Position mit einer nun gleichen schon hinter dem Blatt; im Blatt bleibt das Stück', async () => {
    const fake = fakeApi();
    const draft = ok(addItem(draftWith(FUNGHI_ID, FUNGHI_LARGE), FUNGHI_ID, FUNGHI_SMALL));
    renderView(fake, draft);
    await advance(DELAY_MS);
    await openSheet(SMALL_LABEL);

    fireEvent.click(sizeChip('groß'));
    await advance();
    expect(
      within(ticket()).queryAllByRole('button', { name: /: Extras und Notiz$/, hidden: true }),
    ).toHaveLength(1);
    expect(sheet().querySelectorAll('.piece-row')).toHaveLength(2);

    await closeWithDone();
    await advance(DELAY_MS);

    expect(positionButtons()).toHaveLength(1);
    expect(document.activeElement).toBe(positionButtons()[0]);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2 },
    ]);
  });
});

describe('NewOrderPage: Größe eines Artikels „momentan aus“', () => {
  const OFF_MENU: OrderingMenu = OrderingMenuSchema.parse({
    categories: [
      {
        id: PIZZA_ID,
        name: 'Pizza',
        items: [
          {
            id: FUNGHI_ID,
            name: FUNGHI,
            item_number: '23',
            available: false,
            variants: [
              { id: FUNGHI_SMALL, name: 'klein', price_cents: 850 },
              { id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 },
            ],
            options: [],
            ingredients: [],
          },
        ],
      },
    ],
    incomplete: [],
  });

  it('kennzeichnet die Knöpfe wie die Karte, nennt den Grund und wechselt nicht', async () => {
    const fake = fakeApi({ menu: () => ({ status: 'ok', menu: OFF_MENU }) });
    renderView(fake, draftWith(FUNGHI_ID, FUNGHI_LARGE));
    await advance(DELAY_MS);
    await openSheet(FUNGHI_LARGE_LABEL);
    const asked = fake.previews.length;
    const chip = sizeChip('klein');

    expect(chip.getAttribute('aria-disabled')).toBe('true');
    expect(chip.hasAttribute('disabled')).toBe(false);
    expect(chip.textContent ?? '').toContain('momentan aus');
    const hint = `${FUNGHI} ist momentan aus. Eine Alternative anbieten.`;
    expect(within(sheet()).getByText(hint)).toBeDefined();

    fireEvent.click(chip);
    await advance(DELAY_MS);

    expect(fake.previews).toHaveLength(asked);
    expect(sizeChip('groß').getAttribute('aria-pressed')).toBe('true');
    expect(said()).toContain(hint);
  });
});
