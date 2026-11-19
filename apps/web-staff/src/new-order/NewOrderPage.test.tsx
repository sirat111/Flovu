import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderPreviewResponse,
  type OrderQuoteDraft,
  type OrderType,
} from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { formatCents } from '../orders/format';
import { NewOrderPage } from './NewOrderPage';
import { createDraft, type OrderDraft } from './order-draft';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Seite „Neue Bestellung“ (Prototyp annahme-bestellung, Schritt „Artikel“): links die Karte aus
// `GET /api/menu` mit Kategorien, Artikeln mit Nummer und je Größe einem Knopf; ein Artikel „aus“ steht
// sichtbar da, ist aber nicht wählbar und nennt den Grund „momentan aus“. Rechts der Bestellzettel:
// Positionen aufnehmen, Menge ändern, entfernen. Nach einer Tipp-Pause fragt die Seite bei Abholung und
// Mitnehmen `POST /api/orders/preview`; Zeilensummen und Summe stehen nur aus der Antwort des Servers da,
// und nur, solange sie zum aktuellen Zettel gehört. Eine späte Antwort auf einen älteren Stand wird
// verworfen. Bremst der Server (429), steht ein Hinweis statt einer Summe. Lieferung rechnet erst mit dem
// Ort. Die Uhr ist gefälscht (Fake-Timer), die Tipp-Pause hereingereicht. Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const DAILY_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000024';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const DAILY_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002401';
const DAILY_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002402';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';

const FUNGHI = 'Pizza Funghi (erfunden)';
const DAILY = 'Pizza Tagesangebot (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';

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
          options: [],
          ingredients: [],
        },
        {
          id: DAILY_ID,
          name: DAILY,
          item_number: '24',
          available: false,
          variants: [
            { id: DAILY_SMALL, name: 'klein', price_cents: 900 },
            { id: DAILY_LARGE, name: 'groß', price_cents: 1200 },
          ],
          options: [],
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
  incomplete: [],
});

// --- Antworten des Servers -------------------------------------------------------------------------

interface ServerLine {
  readonly name: string;
  readonly number: string | null;
  readonly variant: string;
  readonly quantity: number;
  readonly unitCents: number;
  readonly lineTotalCents: number;
}

// Eine angenommene Rechnung für Abholung/Mitnehmen. Die Zahlen sind frei wählbar: das Schema prüft keine
// Rechenregel, und die Oberfläche soll genau sie zeigen, nie eigene.
function collectPreview(
  orderType: Exclude<OrderType, 'delivery'>,
  lines: readonly ServerLine[],
  subtotalCents: number,
  totalCents: number,
): PreviewOrderResult {
  const preview: OrderPreviewResponse = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: orderType,
      goods: {
        ok: true,
        lines: lines.map((line) => ({
          item_name: line.name,
          item_number: line.number,
          variant_name: line.variant,
          quantity: line.quantity,
          unit_price_cents: line.unitCents,
          tax_rate: 'reduced',
          piece_total_cents: line.unitCents,
          line_total_cents: line.lineTotalCents,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: lines.length === 0 ? [] : [{ item_id: FUNGHI_ID, total_cents: subtotalCents }],
        subtotal_cents: subtotalCents,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: totalCents, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: orderType === 'pickup',
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function funghiLarge(quantity: number, lineTotalCents: number): ServerLine {
  return {
    name: FUNGHI,
    number: '23',
    variant: 'groß',
    quantity,
    unitCents: 1150,
    lineTotalCents,
  };
}

// Der Server lehnt die erste Position ab (inzwischen „aus“): keine Summe.
function rejectedFirstPosition(): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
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
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// Lieferung ohne Ort: Der Server nennt nur den Warenwert.
function awaitingPlace(subtotalCents: number): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'delivery',
      delivery: { awaiting_place: true },
      goods: { ok: true, lines: [], item_totals: [], subtotal_cents: subtotalCents, tax_cents: 0 },
      charge: null,
    },
    verdict: { ok: false, incomplete: 'delivery_place_missing' },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

// --- API-Double ------------------------------------------------------------------------------------

interface Deferred<T> {
  readonly promise: Promise<T>;
  resolve(value: T): void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly menuCalls: () => number;
}

function fakeApi(
  opts: {
    readonly menu?: () => GetMenuResult | Promise<GetMenuResult>;
    readonly preview?: (
      draft: OrderQuoteDraft,
      call: number,
    ) => PreviewOrderResult | Promise<PreviewOrderResult>;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
  let menuCount = 0;
  const api: NewOrderApi = {
    async getMenu() {
      menuCount += 1;
      return opts.menu === undefined ? { status: 'ok', menu: MENU } : opts.menu();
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
      previewCalls.push(draft);
      return opts.preview === undefined
        ? collectPreview('pickup', [], 0, 0)
        : opts.preview(draft, previewCalls.length);
    },
    // Diese Tests legen nichts an.
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  return { api, previewCalls, menuCalls: () => menuCount };
}

// Testhilfe: hält den Entwurf wie die Hülle (`draft`/`onDraftChange`).
function DraftHolder({
  api,
  initialDraft,
  onSessionExpired,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly onSessionExpired: () => void;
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
      onSessionExpired={onSessionExpired}
      onDraftUpdate={() => undefined}
      // Diese Tests legen nichts an.
      onBeginSend={() => false}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function renderView(
  fake: FakeApi,
  opts: {
    readonly orderType?: OrderType;
    readonly onSessionExpired?: () => void;
    readonly initialDraft?: OrderDraft;
  } = {},
): void {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={opts.initialDraft ?? createDraft(DRAFT_ID, opts.orderType ?? 'pickup')}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
}

// Mit Fake-Timern: Zeit vorspulen und alle daraus folgenden Zustandswechsel abwarten.
async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// --- Zugriff über Rollen ---------------------------------------------------------------------------

const EURO_AMOUNT = /\d+,\d{2}\s*€/;

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Artikelnummer der Testkarte; der Knopfname beginnt mit ihr (ohne Nummer nur mit dem Namen).
const NUMBER_OF: Readonly<Record<string, string>> = { [FUNGHI]: '23', [DAILY]: '24' };

function sizeName(itemName: string, size: string): string {
  const number = NUMBER_OF[itemName];
  return `${number === undefined ? '' : `${number} `}${escape(itemName)}, ${escape(size)}`;
}

function sizeButton(itemName: string, size: string): HTMLElement {
  return screen.getByRole('button', {
    // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
    name: new RegExp(`^${sizeName(itemName, size)} `),
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function ticketText(): string {
  return ticket().textContent ?? '';
}

function quantityGroup(lineLabel: RegExp): HTMLElement {
  return within(ticket()).getByRole('group', { name: lineLabel });
}

const FUNGHI_LARGE_LINE = /^Menge .*Pizza Funghi \(erfunden\), groß$/;

async function addFunghiLarge(): Promise<void> {
  fireEvent.click(sizeButton(FUNGHI, 'groß'));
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

// --- Seite und Karte -------------------------------------------------------------------------------

describe('NewOrderPage: Seite', () => {
  it('hat die Hauptüberschrift „Neue Bestellung“', async () => {
    renderView(fakeApi());
    await advance();

    expect(screen.getByRole('heading', { level: 1, name: 'Neue Bestellung' })).toBeDefined();
  });

  it('zeigt die Bestellart als Gruppe mit Lieferung, Abholung und Mitnehmen; die gewählte ist gedrückt', async () => {
    renderView(fakeApi(), { orderType: 'takeaway' });
    await advance();

    const group = screen.getByRole('group', { name: 'Bestellart' });
    const pressed = within(group)
      .getAllByRole('button')
      .map((button) => [button.textContent?.trim(), button.getAttribute('aria-pressed')]);
    expect(pressed).toEqual([
      ['Lieferung', 'false'],
      ['Abholung', 'false'],
      ['Mitnehmen', 'true'],
    ]);
  });

  it('sagt an, dass die Karte geladen wird, solange sie unterwegs ist', async () => {
    const pending = deferred<GetMenuResult>();
    renderView(fakeApi({ menu: () => pending.promise }));
    await advance();

    const said = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said.some((text) => /Karte wird geladen/.test(text))).toBe(true);
  });
});

describe('NewOrderPage: Karte', () => {
  it('lädt die Karte einmal beim Öffnen', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    expect(fake.menuCalls()).toBe(1);
  });

  it('zeigt die Kategorien als Gruppe „Kategorie“, die erste gewählt, mit ihren Artikeln als Liste', async () => {
    renderView(fakeApi());
    await advance();

    const chips = within(screen.getByRole('group', { name: 'Kategorie' })).getAllByRole('button');
    expect(chips.map((chip) => chip.textContent?.trim())).toEqual(['Pizza', 'Getränke']);
    expect(chips.map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['true', 'false']);

    const list = screen.getByRole('list', { name: 'Pizza' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.textContent ?? '').toContain('23');
    expect(rows[0]?.textContent ?? '').toContain(FUNGHI);
    expect(rows[1]?.textContent ?? '').toContain('24');
    expect(screen.queryByText(COLA)).toBeNull();
  });

  it('wechselt über die Kategorie zu deren Artikeln', async () => {
    renderView(fakeApi());
    await advance();

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Kategorie' })).getByRole('button', {
        name: 'Getränke',
      }),
    );

    const list = screen.getByRole('list', { name: 'Getränke' });
    expect(within(list).getByText(COLA)).toBeDefined();
    expect(screen.queryByText(FUNGHI)).toBeNull();
  });

  it('bietet je Größe einen Knopf mit Nummer, Artikel, Größe und Kartenpreis im Namen an', async () => {
    renderView(fakeApi());
    await advance();

    const small = sizeButton(FUNGHI, 'klein');
    const large = sizeButton(FUNGHI, 'groß');
    // Sichtbar stehen Größe und Kartenpreis; der Name trägt dazu den Artikel (WCAG 2.5.3).
    expect(small.textContent ?? '').toContain('klein');
    expect(large.textContent ?? '').toContain(formatCents(1150));
    expect(
      screen.getByRole('button', {
        name: new RegExp(`^23 ${escape(FUNGHI)}, klein 8,50\\s*€ aufnehmen$`),
      }),
    ).toBe(small);
    expect(
      screen.getByRole('button', {
        name: new RegExp(`^23 ${escape(FUNGHI)}, groß 11,50\\s*€ aufnehmen$`),
      }),
    ).toBe(large);
  });

  it('zeigt einen Artikel ohne Nummer nur mit Namen', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(screen.getByRole('button', { name: 'Getränke' }));

    const row = within(screen.getByRole('list', { name: 'Getränke' })).getByRole('listitem');
    expect(row.textContent ?? '').toContain(COLA);
    expect(row.textContent ?? '').not.toMatch(/null|undefined/);
  });

  it('zeigt einen Artikel „aus“ sichtbar mit dem Grund „momentan aus“', async () => {
    renderView(fakeApi());
    await advance();

    const row = within(screen.getByRole('list', { name: 'Pizza' }))
      .getAllByRole('listitem')
      .find((item) => (item.textContent ?? '').includes(DAILY));
    expect(row?.textContent ?? '').toContain('momentan aus');
  });

  it('lässt die Größen eines Artikels „aus“ erreichbar, aber als nicht wählbar markiert (nie stumm deaktiviert)', async () => {
    renderView(fakeApi());
    await advance();

    for (const size of ['klein', 'groß']) {
      const button = sizeButton(DAILY, size);
      expect(button.getAttribute('aria-disabled')).toBe('true');
      expect(button.hasAttribute('disabled')).toBe(false);
      expect(button.tabIndex).not.toBe(-1);
      expect(button).toBe(
        screen.getByRole('button', {
          name: new RegExp(`^24 ${escape(DAILY)}, ${size} .*momentan aus$`),
        }),
      );
    }
  });

  it('nimmt einen Artikel „aus“ nicht auf, sagt den Grund an und fragt nichts beim Server', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    fireEvent.click(sizeButton(DAILY, 'groß'));
    await advance(DELAY_MS * 3);

    expect(within(ticket()).queryByRole('list', { name: 'Positionen' })).toBeNull();
    expect(fake.previewCalls).toEqual([]);
    const said = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said.some((text) => text.includes(`${DAILY} ist momentan aus`))).toBe(true);
  });

  it('zeigt bei einem Fehler beim Laden der Karte einen Hinweis mit „Erneut versuchen“, der neu lädt', async () => {
    let first = true;
    const fake = fakeApi({
      menu: () => {
        if (first) {
          first = false;
          return { status: 'network' };
        }
        return { status: 'ok', menu: MENU };
      },
    });
    renderView(fake);
    await advance();

    expect(document.body.textContent ?? '').toMatch(/Karte ließ sich nicht laden/);
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();

    expect(fake.menuCalls()).toBe(2);
    expect(sizeButton(FUNGHI, 'groß')).toBeDefined();
  });

  it('meldet eine abgelaufene Sitzung beim Laden der Karte nach oben', async () => {
    const onSessionExpired = vi.fn();
    renderView(fakeApi({ menu: () => ({ status: 'session_expired' }) }), { onSessionExpired });
    await advance();

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });
});

// --- Bestellzettel ---------------------------------------------------------------------------------

describe('NewOrderPage: Bestellzettel', () => {
  it('ist als Bereich „Bestellzettel“ ausgezeichnet und anfangs leer, ohne Betrag', async () => {
    renderView(fakeApi());
    await advance();

    expect(
      within(ticket()).getByRole('heading', { level: 2, name: 'Bestellzettel' }),
    ).toBeDefined();
    expect(ticketText()).toMatch(/Noch leer/);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });

  it('nimmt einen Artikel per Tipp auf die Größe mit Menge 1 auf', async () => {
    renderView(fakeApi());
    await advance();

    await addFunghiLarge();

    const lines = within(within(ticket()).getByRole('list', { name: 'Positionen' })).getAllByRole(
      'listitem',
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]?.textContent ?? '').toMatch(/23 Pizza Funghi \(erfunden\), groß/);
    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('1')).toBeDefined();
  });

  it('erhöht bei erneutem Tipp auf dieselbe Größe die Menge', async () => {
    renderView(fakeApi());
    await advance();

    await addFunghiLarge();
    await addFunghiLarge();

    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('2')).toBeDefined();
    expect(
      within(within(ticket()).getByRole('list', { name: 'Positionen' })).getAllByRole('listitem'),
    ).toHaveLength(1);
  });

  it('ändert die Menge über „Eins mehr“ und „Eins weniger“', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('3')).toBeDefined();

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins weniger' }),
    );
    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('2')).toBeDefined();
  });

  it('bietet bei Menge 1 statt „Eins weniger“ „Entfernen“ an; das nimmt die Position vom Zettel', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    const group = quantityGroup(FUNGHI_LARGE_LINE);
    expect(within(group).queryByRole('button', { name: 'Eins weniger' })).toBeNull();
    fireEvent.click(within(group).getByRole('button', { name: 'Entfernen' }));

    expect(within(ticket()).queryByRole('list', { name: 'Positionen' })).toBeNull();
    expect(ticketText()).toMatch(/Noch leer/);
  });

  it('lässt beim Entfernen den Fokus im Bestellzettel, nicht im Nichts', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    const remove = within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', {
      name: 'Entfernen',
    });
    remove.focus();
    fireEvent.click(remove);
    await advance();

    expect(document.activeElement).not.toBe(document.body);
    expect(ticket().contains(document.activeElement)).toBe(true);
  });

  it('lässt den Fokus nach dem Aufnehmen auf dem Größen-Knopf (weiter tippen)', async () => {
    renderView(fakeApi());
    await advance();

    const large = sizeButton(FUNGHI, 'groß');
    large.focus();
    fireEvent.click(large);
    await advance();

    expect(document.activeElement).toBe(sizeButton(FUNGHI, 'groß'));
  });

  it('sagt das Aufnehmen über eine Live-Region an', async () => {
    renderView(fakeApi());
    await advance();

    await addFunghiLarge();

    const said = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said.some((text) => text.includes(`${FUNGHI}, groß aufgenommen`))).toBe(true);
  });

  it(`hält die Menge bei 99 an und sagt die Grenze an`, async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    const more = () =>
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' });
    for (let n = 1; n < 99; n += 1) fireEvent.click(more());
    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('99')).toBeDefined();

    fireEvent.click(more());

    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('99')).toBeDefined();
    const said = screen.getAllByRole('status').map((el) => el.textContent ?? '');
    expect(said.some((text) => /höchstens 99/.test(text))).toBe(true);
  });

  it('schreibt weder Entwurf noch Artikel in die Adresse und nichts in die Konsole', async () => {
    const spies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    renderView(
      fakeApi({ preview: () => collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150) }),
    );
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(window.location.pathname).toBe('/neu');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});

// --- Vorschau --------------------------------------------------------------------------------------

describe('NewOrderPage: Vorschau nach der Tipp-Pause', () => {
  it('fragt mit leerem Zettel nichts beim Server', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance(DELAY_MS * 3);

    expect(fake.previewCalls).toEqual([]);
  });

  it('fragt erst nach der Tipp-Pause, dann genau einmal mit Bestellart und Positionen', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS - 1);
    expect(fake.previewCalls).toEqual([]);

    await advance(1);
    expect(fake.previewCalls).toEqual([
      {
        order_type: 'pickup',
        items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      },
    ]);
  });

  it('fragt bei schnellen Änderungen innerhalb der Pause nur einmal, mit dem letzten Stand', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS / 2);
    await addFunghiLarge();
    await advance(DELAY_MS / 2);
    fireEvent.click(sizeButton(FUNGHI, 'klein'));
    await advance(DELAY_MS);

    expect(fake.previewCalls).toEqual([
      {
        order_type: 'pickup',
        items: [
          { item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 2 },
          { item_id: FUNGHI_ID, variant_id: FUNGHI_SMALL, quantity: 1 },
        ],
      },
    ]);
  });

  it('schickt bei Mitnehmen die Bestellart „takeaway“', async () => {
    const fake = fakeApi();
    renderView(fake, { orderType: 'takeaway' });
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(fake.previewCalls[0]?.order_type).toBe('takeaway');
  });

  it('zeigt Zeilensumme und Summe genau so, wie der Server sie liefert, auch wenn sie vom Kartenpreis abweichen', async () => {
    // Kartenpreis groß 11,50 €; zwei Stück wären 23,00 €. Der Server sagt bewusst anderes.
    const fake = fakeApi({
      preview: () => collectPreview('pickup', [funghiLarge(2, 2468)], 2468, 2591),
    });
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toContain(formatCents(2468));
    expect(ticketText()).toContain('Summe');
    expect(ticketText()).toContain(formatCents(2591));
    expect(ticketText()).not.toContain(formatCents(2300));
    expect(ticketText()).not.toContain(formatCents(1150));
  });

  it('zeigt die Zeilensumme des Servers an der zugehörigen Position', async () => {
    const fake = fakeApi({
      preview: () =>
        collectPreview(
          'pickup',
          [
            funghiLarge(1, 1199),
            {
              name: FUNGHI,
              number: '23',
              variant: 'klein',
              quantity: 1,
              unitCents: 850,
              lineTotalCents: 877,
            },
          ],
          2076,
          2076,
        ),
    });
    renderView(fake);
    await advance();

    await addFunghiLarge();
    fireEvent.click(sizeButton(FUNGHI, 'klein'));
    await advance(DELAY_MS);

    const lines = within(within(ticket()).getByRole('list', { name: 'Positionen' })).getAllByRole(
      'listitem',
    );
    expect(lines[0]?.textContent ?? '').toContain(formatCents(1199));
    expect(lines[1]?.textContent ?? '').toContain(formatCents(877));
  });

  it('zeigt, solange keine Antwort zum aktuellen Zettel da ist, keinen Euro-Betrag, nur „Summe wird berechnet“', async () => {
    const pending = deferred<PreviewOrderResult>();
    renderView(fakeApi({ preview: () => pending.promise }));
    await advance();

    await addFunghiLarge();
    expect(ticketText()).not.toMatch(EURO_AMOUNT);

    await advance(DELAY_MS);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    expect(ticketText()).toMatch(/Summe wird berechnet/);
  });

  it('nimmt Beträge sofort weg, sobald sich der Zettel ändert', async () => {
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1
          ? collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150)
          : new Promise<PreviewOrderResult>(() => undefined),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    expect(ticketText()).toContain(formatCents(1150));

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });

  it('verwirft eine späte Antwort auf einen älteren Stand; die neuere bleibt stehen', async () => {
    const first = deferred<PreviewOrderResult>();
    const second = deferred<PreviewOrderResult>();
    const fake = fakeApi({
      preview: (_draft, call) => (call === 1 ? first.promise : second.promise),
    });
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(2);

    second.resolve(collectPreview('pickup', [funghiLarge(2, 2302)], 2302, 2302));
    await advance();
    expect(ticketText()).toContain(formatCents(2302));

    first.resolve(collectPreview('pickup', [funghiLarge(1, 1101)], 1101, 1101));
    await advance();
    expect(ticketText()).toContain(formatCents(2302));
    expect(ticketText()).not.toContain(formatCents(1101));
  });

  it('zeigt eine Antwort auf einen älteren Stand auch dann nicht, wenn die neuere noch aussteht', async () => {
    const first = deferred<PreviewOrderResult>();
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1 ? first.promise : new Promise<PreviewOrderResult>(() => undefined),
    });
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    await advance(DELAY_MS);

    first.resolve(collectPreview('pickup', [funghiLarge(1, 1101)], 1101, 1101));
    await advance();

    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });

  it('zeigt bei Bremse (429) den Hinweis „gleich erneut“ statt einer Summe und fragt erst danach wieder', async () => {
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1
          ? { status: 'rate_limited', retryAfterSeconds: 30 }
          : collectPreview('pickup', [funghiLarge(2, 2300)], 2300, 2345),
    });
    renderView(fake);
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);
    expect(ticketText()).toMatch(/gebremst/);
    // Ohne feste Sekundenzahl: der Server nennt sie, die Annahme braucht nur „gleich“.
    expect(ticketText()).toMatch(/gleich erneut/);
    expect(ticketText()).not.toMatch(/30 Sekunden/);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);

    // Während der Bremse geht keine Anfrage hinaus, auch nicht nach einer Änderung.
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    await advance(DELAY_MS * 2);
    expect(fake.previewCalls).toHaveLength(1);

    await advance(30_000);
    expect(fake.previewCalls).toHaveLength(2);
    expect(fake.previewCalls[1]?.items[0]?.quantity).toBe(2);
    expect(ticketText()).toContain(formatCents(2345));
    expect(ticketText()).not.toMatch(/gebremst/);
  });

  it('zeigt ohne Verbindung einen Hinweis statt einer Summe', async () => {
    renderView(fakeApi({ preview: () => ({ status: 'network' }) }));
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toMatch(/Keine Verbindung/);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });

  it('meldet eine abgelaufene Sitzung bei der Vorschau nach oben', async () => {
    const onSessionExpired = vi.fn();
    renderView(fakeApi({ preview: () => ({ status: 'session_expired' }) }), { onSessionExpired });
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('markiert eine Position, die der Server als „aus“ ablehnt, und zeigt keine Summe', async () => {
    renderView(fakeApi({ preview: () => rejectedFirstPosition() }));
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    const line = within(within(ticket()).getByRole('list', { name: 'Positionen' })).getAllByRole(
      'listitem',
    )[0];
    expect(line?.textContent ?? '').toContain('momentan aus');
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });

  it('fragt nach dem Entfernen der letzten Position nicht mehr und zeigt keinen Betrag', async () => {
    const fake = fakeApi({
      preview: () => collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(1);

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Entfernen' }),
    );
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(1);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
  });
});

describe('NewOrderPage: Bestellart wechseln', () => {
  it('fragt nach dem Wechsel zu Mitnehmen neu und zeigt bis dahin keinen Betrag', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        collectPreview(
          draft.order_type === 'takeaway' ? 'takeaway' : 'pickup',
          [funghiLarge(1, 1150)],
          1150,
          1150,
        ),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    expect(ticketText()).toContain(formatCents(1150));

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Mitnehmen',
      }),
    );
    expect(ticketText()).not.toMatch(EURO_AMOUNT);

    await advance(DELAY_MS);
    expect(fake.previewCalls.map((call) => call.order_type)).toEqual(['pickup', 'takeaway']);
    expect(ticketText()).toContain(formatCents(1150));
  });

  it('behält die Positionen beim Wechsel der Bestellart', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Mitnehmen',
      }),
    );

    expect(within(quantityGroup(FUNGHI_LARGE_LINE)).getByText('1')).toBeDefined();
  });

  it('fragt bei Lieferung ohne Ort ohne Adresse und zeigt den Warenwert mit dem Hinweis auf die Gebühr', async () => {
    const fake = fakeApi({ preview: () => awaitingPlace(1357) });
    renderView(fake, { orderType: 'delivery' });
    await advance();

    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(fake.previewCalls).toEqual([
      {
        order_type: 'delivery',
        items: [{ item_id: FUNGHI_ID, variant_id: FUNGHI_LARGE, quantity: 1 }],
      },
    ]);
    expect(ticketText()).toMatch(/Warenwert\s*13,57\s*€/);
    expect(ticketText()).toContain('Liefergebühr folgt mit der Zone.');
    expect(ticketText()).not.toMatch(/Summe\s*\d+,\d{2}\s*€/);
  });

  it('ersetzt beim Wechsel zu Lieferung die stehende Summe durch den Warenwert der neuen Antwort', async () => {
    const fake = fakeApi({
      preview: (draft) =>
        draft.order_type === 'delivery'
          ? awaitingPlace(1357)
          : collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    fireEvent.click(
      within(screen.getByRole('group', { name: 'Bestellart' })).getByRole('button', {
        name: 'Lieferung',
      }),
    );
    expect(ticketText()).not.toMatch(EURO_AMOUNT);
    await advance(DELAY_MS);

    expect(fake.previewCalls).toHaveLength(2);
    expect(ticketText()).toMatch(/Warenwert\s*13,57\s*€/);
    expect(ticketText()).not.toMatch(/Summe\s*\d+,\d{2}\s*€/);
  });
});

// --- Barrierefreiheit: Wahl, Ansagen, Fokus ---------------------------------------------------------

function liveTexts(): string[] {
  return screen.getAllByRole('status').map((el) => el.textContent ?? '');
}

function pressedOnlyHasTick(group: HTMLElement): void {
  for (const button of within(group).getAllByRole('button')) {
    const pressed = button.getAttribute('aria-pressed') === 'true';
    expect(button.querySelector('svg') !== null, button.textContent ?? '').toBe(pressed);
  }
}

describe('NewOrderPage: gewählte Bestellart und Kategorie nicht nur über die Fläche', () => {
  it('zeigt an der gewählten Bestellart ein Häkchen, an den anderen keines', async () => {
    renderView(fakeApi(), { orderType: 'pickup' });
    await advance();

    pressedOnlyHasTick(screen.getByRole('group', { name: 'Bestellart' }));
  });

  it('zeigt an der gewählten Kategorie ein Häkchen, an den anderen keines, auch nach dem Wechsel', async () => {
    renderView(fakeApi());
    await advance();
    const chips = screen.getByRole('group', { name: 'Kategorie' });
    pressedOnlyHasTick(chips);

    fireEvent.click(within(chips).getByRole('button', { name: 'Getränke' }));

    pressedOnlyHasTick(chips);
  });
});

describe('NewOrderPage: Karte als eigener Bereich', () => {
  it('fasst die Karte unter der Überschrift „Karte“ zusammen', async () => {
    renderView(fakeApi());
    await advance();

    const region = screen.getByRole('region', { name: 'Karte' });
    expect(within(region).getByRole('heading', { level: 2, name: 'Karte' })).toBeDefined();
    expect(within(region).getByRole('group', { name: 'Kategorie' })).toBeDefined();
  });

  it('sagt an, dass die Karte nicht geladen werden konnte', async () => {
    renderView(fakeApi({ menu: () => ({ status: 'network' }) }));
    await advance();

    expect(liveTexts().some((text) => /Karte ließ sich nicht laden/.test(text))).toBe(true);
  });

  it('setzt nach „Erneut versuchen“ den Fokus auf die bleibende Überschrift „Karte“', async () => {
    let first = true;
    renderView(
      fakeApi({
        menu: () => {
          if (!first) return { status: 'ok', menu: MENU };
          first = false;
          return { status: 'timeout' };
        },
      }),
    );
    await advance();

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    retry.focus();
    fireEvent.click(retry);
    await advance();

    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Karte' }));
  });

  it('nennt die Anzahl der Artikel, die wegen unvollständiger Pflege fehlen', async () => {
    const menu = OrderingMenuSchema.parse({
      ...MENU,
      incomplete: [
        { item_id: '0b9b0b9b-0b9b-4b9b-8b9b-000000000001', problem: 'no_size' },
        { item_id: '0b9b0b9b-0b9b-4b9b-8b9b-000000000002', problem: 'invalid_item' },
      ],
    });
    renderView(fakeApi({ menu: () => ({ status: 'ok', menu }) }));
    await advance();

    expect(screen.getByRole('region', { name: 'Karte' }).textContent ?? '').toMatch(
      /2 Artikel fehlen wegen unvollständiger Pflege/,
    );
  });
});

describe('NewOrderPage: Ansagen am Zettel', () => {
  it('sagt eine Mengenänderung mit der neuen Menge an, auch „Eins weniger“', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    expect(liveTexts().some((text) => text.includes('Pizza Funghi (erfunden), groß: 2'))).toBe(
      true,
    );

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins weniger' }),
    );
    expect(liveTexts().some((text) => text.includes('Pizza Funghi (erfunden), groß: 1'))).toBe(
      true,
    );
  });

  it('zeigt eine Grenze auch sichtbar am Zettel und nimmt sie mit der nächsten Änderung weg', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();
    const more = () =>
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' });
    for (let n = 1; n < 99; n += 1) fireEvent.click(more());

    fireEvent.click(more());
    expect(ticketText()).toMatch(/höchstens 99/);

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins weniger' }),
    );
    expect(ticketText()).not.toMatch(/höchstens 99/);
  });

  it('sagt „Summe nicht verfügbar“ höflich an, ohne Betrag', async () => {
    renderView(fakeApi({ preview: () => ({ status: 'network' }) }));
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    const texts = liveTexts();
    expect(texts.some((text) => /Summe gerade nicht verfügbar/.test(text))).toBe(true);
    expect(texts.every((text) => !EURO_AMOUNT.test(text))).toBe(true);
  });

  it('sagt die Bremse der Summe an, ohne Betrag', async () => {
    renderView(fakeApi({ preview: () => ({ status: 'rate_limited', retryAfterSeconds: 20 }) }));
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(liveTexts().some((text) => /gebremst/.test(text))).toBe(true);
  });

  it('sagt eine abgelehnte Position an', async () => {
    renderView(fakeApi({ preview: () => rejectedFirstPosition() }));
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(liveTexts().some((text) => /Keine Summe/.test(text))).toBe(true);
  });

  it('sagt eine angenommene Summe nicht mit Betrag an', async () => {
    renderView(
      fakeApi({ preview: () => collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150) }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toContain(formatCents(1150));
    expect(liveTexts().every((text) => !EURO_AMOUNT.test(text))).toBe(true);
  });
});

describe('NewOrderPage: Fokus nach dem Entfernen', () => {
  const SMALL_LINE = /^Menge .*Pizza Funghi \(erfunden\), klein$/;

  async function twoLines(): Promise<void> {
    await addFunghiLarge();
    fireEvent.click(sizeButton(FUNGHI, 'klein'));
    await advance();
  }

  it('setzt den Fokus auf die Mengenwahl der folgenden Zeile', async () => {
    renderView(fakeApi());
    await advance();
    await twoLines();

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Entfernen' }),
    );
    await advance();

    expect(document.activeElement).toBe(quantityGroup(SMALL_LINE));
  });

  it('setzt den Fokus auf die Mengenwahl der vorigen Zeile, wenn die letzte entfernt wird', async () => {
    renderView(fakeApi());
    await advance();
    await twoLines();

    fireEvent.click(within(quantityGroup(SMALL_LINE)).getByRole('button', { name: 'Entfernen' }));
    await advance();

    expect(document.activeElement).toBe(quantityGroup(FUNGHI_LARGE_LINE));
  });

  it('setzt den Fokus erst bei leerem Zettel auf die Überschrift „Bestellzettel“', async () => {
    renderView(fakeApi());
    await advance();
    await addFunghiLarge();

    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Entfernen' }),
    );
    await advance();

    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { level: 2, name: 'Bestellzettel' }),
    );
  });
});

// --- Vorschau: Neuversuch, Bremse, Urteil -----------------------------------------------------------

describe('NewOrderPage: Vorschau nach Fehlern', () => {
  it('bietet nach einem Fehler „Summe erneut berechnen“ an; danach steht die Summe da', async () => {
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1
          ? { status: 'timeout' }
          : collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1234),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    expect(ticketText()).not.toMatch(EURO_AMOUNT);

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Summe erneut berechnen' }));
    await advance(DELAY_MS);

    expect(fake.previewCalls).toHaveLength(2);
    expect(ticketText()).toContain(formatCents(1234));
  });

  it('lässt eine überholte Bremse eine gültige Summe zum aktuellen Zettel nicht verdecken', async () => {
    const first = deferred<PreviewOrderResult>();
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1 ? first.promise : collectPreview('pickup', [funghiLarge(2, 2300)], 2300, 2300),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Eins mehr' }),
    );
    await advance(DELAY_MS);
    expect(ticketText()).toContain(formatCents(2300));

    first.resolve({ status: 'rate_limited', retryAfterSeconds: 30 });
    await advance();

    expect(ticketText()).toContain(formatCents(2300));
    expect(ticketText()).not.toMatch(/gebremst/);
  });

  it('wartet nach Ablauf einer Bremse bei einem späteren Zettel wieder die Tipp-Pause ab', async () => {
    const fake = fakeApi({
      preview: (_draft, call) =>
        call === 1
          ? { status: 'rate_limited', retryAfterSeconds: 5 }
          : collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150),
    });
    renderView(fake);
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    // Während der Bremse wird der Zettel leer: nach Ablauf gibt es nichts zu fragen.
    fireEvent.click(
      within(quantityGroup(FUNGHI_LARGE_LINE)).getByRole('button', { name: 'Entfernen' }),
    );
    await advance(5_000);
    expect(fake.previewCalls).toHaveLength(1);

    await addFunghiLarge();
    await advance(DELAY_MS - 1);
    expect(fake.previewCalls).toHaveLength(1);
    await advance(1);
    expect(fake.previewCalls).toHaveLength(2);
  });

  it('zeigt über der Obergrenze die Summe des Servers und daneben den Grund, keinen Knopf', async () => {
    const over = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines: [
            {
              item_name: FUNGHI,
              item_number: '23',
              variant_name: 'groß',
              quantity: 1,
              unit_price_cents: 1150,
              tax_rate: 'reduced',
              piece_total_cents: 1150,
              line_total_cents: 1150,
              tax_cents: 0,
              options_snapshot: [],
              ...LINE_WITHOUT_REMOVALS,
            },
          ],
          item_totals: [{ item_id: FUNGHI_ID, total_cents: 1150 }],
          subtotal_cents: 1150,
          tax_cents: 0,
        },
        charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: true },
      },
      verdict: { ok: false, error: 'invalid_input' },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    renderView(fakeApi({ preview: () => ({ status: 'ok', preview: over }) }));
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toMatch(/Summe\s*11,50\s*€/);
    expect(ticketText()).toContain('Über der Obergrenze für eine Bestellung.');
    expect(ticketText()).not.toContain('Keine Summe');
    expect(screen.queryByRole('button', { name: /Gesamtpreis ändern/ })).toBeNull();
  });
});

describe('NewOrderPage: Namen der Positionen ohne Kartenzeile', () => {
  function draftWith(variantId: string, itemId: string): OrderDraft {
    return {
      ...createDraft(DRAFT_ID, 'pickup'),
      lines: [
        {
          lineId: 'p1',
          itemId,
          variantId,
          quantity: 1,
          choiceIds: [],
          optionIds: [],
          removedIngredientIds: [],
          note: '',
        },
      ],
      nextLineNo: 2,
    };
  }

  it('nennt eine Position, deren Größe nicht mehr auf der Karte steht, „nicht mehr auf der Karte“', async () => {
    renderView(fakeApi({ preview: () => new Promise<PreviewOrderResult>(() => undefined) }), {
      initialDraft: draftWith('0c0c0c0c-0c0c-4c0c-8c0c-00000000dead', FUNGHI_ID),
    });
    await advance();

    expect(ticketText()).toMatch(/nicht mehr auf der Karte/);
  });

  it('nennt eine Position ohne geladene Karte „Karte nicht geladen“', async () => {
    renderView(
      fakeApi({
        menu: () => ({ status: 'network' }),
        preview: () => new Promise<PreviewOrderResult>(() => undefined),
      }),
      { initialDraft: draftWith(FUNGHI_LARGE, FUNGHI_ID) },
    );
    await advance();

    expect(ticketText()).toMatch(/Karte nicht geladen/);
  });

  it('nimmt ohne geladene Karte den Namen aus der Rechnung des Servers', async () => {
    renderView(
      fakeApi({
        menu: () => ({ status: 'network' }),
        preview: () => collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150),
      }),
      { initialDraft: draftWith(FUNGHI_LARGE, FUNGHI_ID) },
    );
    await advance(DELAY_MS);

    expect(ticketText()).toMatch(/23 Pizza Funghi \(erfunden\), groß/);
    expect(ticketText()).not.toMatch(/Karte nicht geladen/);
  });

  it('nimmt keine Namen aus einer Rechnung, deren Zeilen nicht zum Zettel passen', async () => {
    renderView(
      fakeApi({
        menu: () => ({ status: 'network' }),
        preview: () =>
          collectPreview(
            'pickup',
            [
              funghiLarge(1, 1150),
              {
                name: 'Pizza Fremd (erfunden)',
                number: '99',
                variant: 'klein',
                quantity: 1,
                unitCents: 700,
                lineTotalCents: 700,
              },
            ],
            1850,
            1850,
          ),
      }),
      { initialDraft: draftWith(FUNGHI_LARGE, FUNGHI_ID) },
    );
    await advance(DELAY_MS);

    expect(ticketText()).toMatch(/Karte nicht geladen/);
    expect(ticketText()).not.toMatch(/23 Pizza Funghi \(erfunden\), groß/);
  });
});

describe('NewOrderPage: Ansage „momentan aus“', () => {
  it('nennt den Artikel mit seiner Nummer', async () => {
    renderView(fakeApi());
    await advance();

    fireEvent.click(sizeButton(DAILY, 'groß'));

    expect(liveTexts().some((text) => text.includes(`24 ${DAILY} ist momentan aus`))).toBe(true);
  });
});

// --- Ansagen über bleibende Regionen, Zeilenbeträge nur passend --------------------------------------

describe('NewOrderPage: Ansagen über bleibende Live-Regionen', () => {
  it('sagt den Kartenfehler über eine Region an, die schon vorher da war; in der Karte entsteht keine', async () => {
    const menu = deferred<GetMenuResult>();
    renderView(fakeApi({ menu: () => menu.promise }));
    await advance();
    const before = screen.getAllByRole('status');

    menu.resolve({ status: 'network' });
    await advance();

    expect(
      before.some(
        (region) =>
          region.isConnected && /Karte ließ sich nicht laden/.test(region.textContent ?? ''),
      ),
    ).toBe(true);
    expect(within(screen.getByRole('region', { name: 'Karte' })).queryAllByRole('status')).toEqual(
      [],
    );
  });

  it('lässt die Ansage der Summe stehen, solange neu gerechnet wird (keine Wiederholung)', async () => {
    const second = deferred<PreviewOrderResult>();
    renderView(
      fakeApi({ preview: (_draft, call) => (call === 1 ? { status: 'network' } : second.promise) }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);
    const said = () => liveTexts().filter((text) => /Summe gerade nicht verfügbar/.test(text));
    expect(said()).toHaveLength(1);

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Summe erneut berechnen' }));
    await advance();

    expect(said()).toHaveLength(1);
  });

  it('sagt nach Fehler und Neuversuch knapp an, dass die Summe wieder dasteht, ohne Betrag', async () => {
    renderView(
      fakeApi({
        preview: (_draft, call) =>
          call === 1
            ? { status: 'network' }
            : collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150),
      }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    fireEvent.click(within(ticket()).getByRole('button', { name: 'Summe erneut berechnen' }));
    await advance(DELAY_MS);

    expect(ticketText()).toContain(formatCents(1150));
    expect(liveTexts().some((text) => text.includes('Summe steht wieder da.'))).toBe(true);
    expect(liveTexts().every((text) => !EURO_AMOUNT.test(text))).toBe(true);
  });

  it('sagt ohne vorherigen Fehler nicht „Summe steht wieder da“', async () => {
    renderView(
      fakeApi({ preview: () => collectPreview('pickup', [funghiLarge(1, 1150)], 1150, 1150) }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(liveTexts().some((text) => text.includes('Summe steht wieder da'))).toBe(false);
  });

  it('setzt nach „Summe erneut berechnen“ den Fokus auf die Überschrift „Bestellzettel“', async () => {
    renderView(
      fakeApi({
        preview: (_draft, call) =>
          call === 1 ? { status: 'network' } : new Promise<PreviewOrderResult>(() => undefined),
      }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    const retry = within(ticket()).getByRole('button', { name: 'Summe erneut berechnen' });
    retry.focus();
    fireEvent.click(retry);
    await advance();

    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { level: 2, name: 'Bestellzettel' }),
    );
  });
});

describe('NewOrderPage: Zeilenbeträge nur, wenn die Rechnung zum Zettel passt', () => {
  it('zeigt keine Zeilenbeträge, wenn der Server mehr Zeilen liefert; die Summe bleibt', async () => {
    renderView(
      fakeApi({
        preview: () =>
          collectPreview('pickup', [funghiLarge(1, 1111), funghiLarge(1, 2222)], 3333, 3333),
      }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toContain(formatCents(3333));
    expect(ticketText()).not.toContain(formatCents(1111));
    expect(ticketText()).not.toContain(formatCents(2222));
  });

  it('zeigt keine Zeilenbeträge, wenn die Menge einer Zeile abweicht; die Summe bleibt', async () => {
    renderView(
      fakeApi({ preview: () => collectPreview('pickup', [funghiLarge(2, 2468)], 2468, 2591) }),
    );
    await advance();
    await addFunghiLarge();
    await advance(DELAY_MS);

    expect(ticketText()).toContain(formatCents(2591));
    expect(ticketText()).not.toContain(formatCents(2468));
  });
});
