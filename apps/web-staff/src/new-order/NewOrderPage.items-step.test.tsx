import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type MenuItemSuggestion, type OrderingMenu } from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi, SearchMenuResult } from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage, SEARCH_OFFLINE_TEXT } from './NewOrderPage';
import { SEARCH_INVALID_TEXT, SEARCH_LIMITED_TEXT } from './ItemSearch';
import { addItem, createDraft, type DraftEdit, type OrderDraft } from './order-draft';

// Schritt „Artikel“ der Seite „Neue Bestellung“: Suchfeld, darunter Karte oder Treffer. Geprüft wird,
// was beim Wechsel der Lage stehen bleibt (Suchfeld samt Fokus, Begriff und Cursor; gewählte
// Kategorie), was ein Handgriff am Hinweis „momentan aus“ ändert, wohin der Fokus nach dem Neuladen
// geht und was nach einem Tipp in Sicht kommt. Die Uhr ist gefälscht, die Pausen hereingereicht.
// Erfundene Testdaten.

const PREVIEW_DELAY_MS = 400;
const SEARCH_DELAY_MS = 300;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d4';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const DAILY_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000024';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const DAILY_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002401';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';

const FUNGHI = 'Pizza Funghi (erfunden)';
const DAILY = 'Pizza Tagesangebot (erfunden)';
const COLA = 'Cola 0,33 l (erfunden)';
const DAILY_HINT = `${DAILY} ist momentan aus. Eine Alternative anbieten.`;

const SEARCH_LABEL = /^Artikel · Nummer oder Name/;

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
          variants: [{ id: DAILY_SMALL, name: 'klein', price_cents: 900 }],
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

const HIT_FUNGHI: MenuItemSuggestion = {
  item_id: FUNGHI_ID,
  name: FUNGHI,
  item_number: '23',
  available: true,
};
const HIT_DAILY: MenuItemSuggestion = {
  item_id: DAILY_ID,
  name: DAILY,
  item_number: '24',
  available: false,
};
const HIT_COLA: MenuItemSuggestion = {
  item_id: COLA_ID,
  name: COLA,
  item_number: null,
  available: true,
};

// Antwort des Servers je Begriff (ohne Rand-Leerraum).
function serverHits(query: string): SearchMenuResult {
  if (query === '23') return { status: 'ok', suggestions: [HIT_FUNGHI] };
  if (query === '24') return { status: 'ok', suggestions: [HIT_DAILY] };
  if (query === '2') return { status: 'ok', suggestions: [HIT_FUNGHI, HIT_DAILY] };
  if (query === 'Cola') return { status: 'ok', suggestions: [HIT_COLA] };
  // Die Suche weiß es neuer als die geladene Karte: heute wieder da.
  if (query === 'heute') return { status: 'ok', suggestions: [{ ...HIT_DAILY, available: true }] };
  if (query === 'kaputt') return { status: 'network' };
  if (query === '%%') return { status: 'bad_request' };
  if (query === 'brems') return { status: 'rate_limited', retryAfterSeconds: 60 };
  return { status: 'ok', suggestions: [] };
}

function fakeApi(
  opts: { readonly menu?: () => GetMenuResult | Promise<GetMenuResult> } = {},
): NewOrderApi {
  return {
    async getMenu() {
      return opts.menu === undefined ? { status: 'ok', menu: MENU } : opts.menu();
    },
    async previewOrder() {
      return { status: 'network' };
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
    async searchMenu(query) {
      return serverHits(query);
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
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
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      connection={connection}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        draftRef.current = next;
        setDraft(next);
        return true;
      }}
      previewDelayMs={PREVIEW_DELAY_MS}
      searchDelayMs={SEARCH_DELAY_MS}
      onSessionExpired={() => undefined}
      onDraftUpdate={() => undefined}
      onBeginSend={() => false}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function renderView(
  api: NewOrderApi,
  initialDraft: OrderDraft = createDraft(DRAFT_ID, 'pickup'),
): { readonly setConnection: (next: ConnectionStatus) => Promise<void> } {
  const view = render(<DraftHolder api={api} initialDraft={initialDraft} connection="online" />);
  return {
    async setConnection(next) {
      view.rerender(<DraftHolder api={api} initialDraft={initialDraft} connection={next} />);
      await advance();
    },
  };
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function searchBox(): HTMLInputElement {
  const box = screen.getByRole('searchbox', { name: SEARCH_LABEL });
  if (!(box instanceof HTMLInputElement)) throw new Error('Suchfeld ist kein Eingabefeld');
  return box;
}

// Tippt in das fokussierte Feld und setzt den Cursor wie beim Tippen mitten in den Begriff.
function typeInto(box: HTMLInputElement, text: string, caret: number): void {
  fireEvent.change(box, { target: { value: text } });
  box.setSelectionRange(caret, caret);
}

function expectFieldKept(box: HTMLInputElement, value: string, caret: number): void {
  expect(searchBox()).toBe(box);
  expect(box.isConnected).toBe(true);
  expect(document.activeElement).toBe(box);
  expect(box.value).toBe(value);
  expect(box.selectionStart).toBe(caret);
  expect(box.selectionEnd).toBe(caret);
}

function hitList(): HTMLElement {
  return screen.getByRole('list', { name: 'Treffer' });
}

function sizeButton(scope: HTMLElement, label: string, size: string): HTMLElement {
  return within(scope).getByRole('button', {
    name: new RegExp(`^${escape(label)}, ${escape(size)} `),
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function positionTexts(): string[] {
  const list = within(ticket()).queryByRole('list', { name: 'Positionen' });
  if (list === null) return [];
  return within(list)
    .getAllByRole('listitem')
    .map((item) => item.textContent ?? '');
}

// Sichtbarer Text, ohne die Ansage-Regionen (dort steht derselbe Satz für den Vorleser).
function shownText(text: string | RegExp): HTMLElement[] {
  return screen.queryAllByText(text).filter((el) => el.closest('[role="status"]') === null);
}

function said(): string[] {
  return screen.getAllByRole('status').map((el) => el.textContent ?? '');
}

function menuHeading(): HTMLElement {
  return screen.getByRole('heading', { level: 2, name: 'Karte' });
}

function chip(name: string): HTMLElement {
  return within(screen.getByRole('group', { name: 'Kategorie' })).getByRole('button', { name });
}

// jsdom rechnet keine Lage: `area` zeigt 100 px ab y = 100 und rollt in sich; `target` steht bei
// `top` (vor dem Rollen). Gibt zurück, wie weit `area` gerollt ist.
function scrollArea(area: HTMLElement, target: HTMLElement, top: number): () => number {
  let scrollTop = 0;
  area.style.overflowY = 'auto';
  Object.defineProperty(area, 'scrollTop', {
    configurable: true,
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
  });
  Object.defineProperty(area, 'clientHeight', { configurable: true, value: 100 });
  Object.defineProperty(area, 'scrollHeight', { configurable: true, value: 500 });
  area.getBoundingClientRect = () => DOMRect.fromRect({ x: 0, y: 100, width: 300, height: 100 });
  target.getBoundingClientRect = () =>
    DOMRect.fromRect({ x: 0, y: top - scrollTop, width: 300, height: 50 });
  return () => scrollTop;
}

function listItemOf(element: HTMLElement): HTMLElement {
  const item = element.closest('li');
  if (!(item instanceof HTMLElement)) throw new Error('test setup: keine Zeile');
  return item;
}

function parentOf(element: HTMLElement): HTMLElement {
  const parent = element.parentElement;
  if (parent === null) throw new Error('test setup: kein Elternelement');
  return parent;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// --- Suchfeld ---------------------------------------------------------------------------------------

describe('NewOrderPage Artikel: das Suchfeld bleibt bei jedem Stand der Suche', () => {
  it('dasselbe Element mit Fokus, Begriff und Cursor: tippt, kein Treffer, Karte bereit, unzulässig, gescheitert, Treffer, gebremst', async () => {
    let loadMenu: (result: GetMenuResult) => void = () => undefined;
    renderView(
      fakeApi({
        menu: () =>
          new Promise<GetMenuResult>((resolve) => {
            loadMenu = resolve;
          }),
      }),
    );
    await advance();
    const box = searchBox();
    box.focus();

    typeInto(box, 'Calzone', 3);
    expectFieldKept(box, 'Calzone', 3);
    await advance(SEARCH_DELAY_MS);
    expect(shownText(/^Kein Artikel zu „Calzone“/)).toHaveLength(1);
    expectFieldKept(box, 'Calzone', 3);

    loadMenu({ status: 'ok', menu: MENU });
    await advance();
    expectFieldKept(box, 'Calzone', 3);

    typeInto(box, '%%', 1);
    await advance(SEARCH_DELAY_MS);
    expect(shownText(SEARCH_INVALID_TEXT)).toHaveLength(1);
    expectFieldKept(box, '%%', 1);

    typeInto(box, 'kaputt', 2);
    await advance(SEARCH_DELAY_MS);
    expect(screen.getByRole('button', { name: 'Erneut suchen' })).toBeDefined();
    expectFieldKept(box, 'kaputt', 2);

    typeInto(box, '23', 1);
    await advance(SEARCH_DELAY_MS);
    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(1);
    expectFieldKept(box, '23', 1);

    typeInto(box, 'brems', 4);
    await advance(SEARCH_DELAY_MS);
    expect(shownText(SEARCH_LIMITED_TEXT)).toHaveLength(1);
    expectFieldKept(box, 'brems', 4);
  });

  it('dasselbe Element mit Fokus, Begriff und Cursor beim Wechsel nach offline und zurück', async () => {
    const view = renderView(fakeApi());
    await advance();
    const box = searchBox();
    box.focus();
    typeInto(box, '23', 1);
    await advance(SEARCH_DELAY_MS);

    await view.setConnection('offline');
    expect(shownText(SEARCH_OFFLINE_TEXT)).toHaveLength(1);
    expect(screen.queryByRole('list', { name: 'Treffer' })).toBeNull();
    expectFieldKept(box, '23', 1);

    await view.setConnection('online');
    await advance(SEARCH_DELAY_MS);
    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(1);
    expectFieldKept(box, '23', 1);
  });

  it('dasselbe Element mit Fokus, Begriff und Cursor beim Wechsel zwischen schmal und breit', async () => {
    let narrow = false;
    let onChange: () => void = () => undefined;
    vi.stubGlobal('matchMedia', (query: string) => ({
      get matches() {
        return narrow && query.includes('760px');
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) => {
        if (query.includes('760px')) onChange = listener;
      },
      removeEventListener: () => undefined,
    }));
    renderView(fakeApi());
    await advance();
    const box = searchBox();
    box.focus();
    typeInto(box, '23', 1);
    await advance(SEARCH_DELAY_MS);
    const phone = screen.getByRole('textbox', { name: /^Rufnummer/ });
    expect(ticket().contains(phone)).toBe(true);

    narrow = true;
    act(() => onChange());
    expect(ticket().contains(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(false);
    expectFieldKept(box, '23', 1);
    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(1);

    narrow = false;
    act(() => onChange());
    expect(ticket().contains(screen.getByRole('textbox', { name: /^Rufnummer/ }))).toBe(true);
    expectFieldKept(box, '23', 1);
  });
});

// --- Treffer ----------------------------------------------------------------------------------------

describe('NewOrderPage Artikel: Zeilen der Treffer', () => {
  it('ein Treffer ohne Nummer nennt Name und Größe mit Preis und nimmt auf', async () => {
    renderView(fakeApi());
    await advance();
    searchBox().focus();
    fireEvent.change(searchBox(), { target: { value: 'Cola' } });
    await advance(SEARCH_DELAY_MS);

    const button = within(hitList()).getByRole('button', {
      name: new RegExp(`^${escape(COLA)}, 0,33 l 2,50\\s*€ aufnehmen$`),
    });
    fireEvent.click(button);
    await advance();

    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toContain(COLA);
    expect(said()).toContain(`${COLA}, 0,33 l aufgenommen. 1 Artikel`);
  });

  it('die Suche ist frischer als die Karte: ein Treffer, der dort „aus“ steht, ist wählbar', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: 'heute' } });
    await advance(SEARCH_DELAY_MS);

    const row = within(hitList()).getAllByRole('listitem')[0];
    expect(row?.textContent ?? '').not.toContain('momentan aus');
    const button = sizeButton(hitList(), `24 ${DAILY}`, 'klein');
    expect(button.hasAttribute('aria-disabled')).toBe(false);
    fireEvent.click(button);
    await advance();

    expect(positionTexts()).toHaveLength(1);
  });

  it('ein angetippter Treffer „momentan aus“ wird mit Nummer angesagt und zeigt Grund und Weg zur Kategorie in seiner Zeile', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: '24' } });
    await advance(SEARCH_DELAY_MS);

    fireEvent.click(sizeButton(hitList(), `24 ${DAILY}`, 'klein'));
    await advance();

    expect(said()).toContain(`24 ${DAILY} ist momentan aus. Eine Alternative anbieten.`);
    const row = listItemOf(sizeButton(hitList(), `24 ${DAILY}`, 'klein'));
    expect(within(row).getByText(DAILY_HINT)).toBeDefined();
    expect(within(row).getByRole('button', { name: 'Pizza zeigen' })).toBeDefined();
  });

  it('Weitertippen nimmt den Hinweis „momentan aus“ weg', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: '24' } });
    await advance(SEARCH_DELAY_MS);
    fireEvent.click(sizeButton(hitList(), `24 ${DAILY}`, 'klein'));
    await advance();
    expect(shownText(DAILY_HINT)).toHaveLength(1);

    fireEvent.change(searchBox(), { target: { value: '2' } });
    await advance(SEARCH_DELAY_MS);

    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(2);
    expect(shownText(DAILY_HINT)).toEqual([]);
  });

  it('„Suche leeren“ nimmt den Hinweis „momentan aus“ weg, auch in der Karte', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: '24' } });
    await advance(SEARCH_DELAY_MS);
    fireEvent.click(sizeButton(hitList(), `24 ${DAILY}`, 'klein'));
    await advance();

    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await advance();

    expect(screen.getByRole('list', { name: 'Pizza' })).toBeDefined();
    expect(shownText(DAILY_HINT)).toEqual([]);
  });
});

// --- Hinweise zur Karte -----------------------------------------------------------------------------

describe('NewOrderPage Artikel: Stand der Karte bei den Treffern', () => {
  it('nennt über den Treffern „Karte wird geladen…“, solange die Karte lädt', async () => {
    renderView(fakeApi({ menu: () => new Promise<GetMenuResult>(() => undefined) }));
    await advance();
    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);

    const note = shownText('Karte wird geladen…');
    expect(note).toHaveLength(1);
    const list = hitList();
    expect(
      note[0] !== undefined &&
        (note[0].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    ).toBe(true);
  });

  it('nennt bei nicht geladener Karte den Grund; „Karte neu laden“ setzt den Fokus auf die Überschrift der Karte', async () => {
    let calls = 0;
    renderView(
      fakeApi({
        menu: () => {
          calls += 1;
          return calls === 1 ? { status: 'network' } : { status: 'ok', menu: MENU };
        },
      }),
    );
    await advance();
    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);
    expect(shownText(/Ohne Karte lassen sich Treffer nicht aufnehmen\.$/)).toHaveLength(1);

    const reload = screen.getByRole('button', { name: 'Karte neu laden' });
    reload.focus();
    fireEvent.click(reload);
    await advance();

    expect(document.activeElement).toBe(menuHeading());
    expect(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß')).toBeDefined();
  });

  it('„Erneut versuchen“ in der Karte setzt den Fokus auf die Überschrift der Karte', async () => {
    let calls = 0;
    renderView(
      fakeApi({
        menu: () => {
          calls += 1;
          return calls === 1 ? { status: 'network' } : { status: 'ok', menu: MENU };
        },
      }),
    );
    await advance();

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    retry.focus();
    fireEvent.click(retry);
    await advance();

    expect(calls).toBe(2);
    expect(document.activeElement).toBe(menuHeading());
    expect(chip('Pizza')).toBeDefined();
  });
});

// --- Kategorie und Aufnehmen aus der Karte -----------------------------------------------------------

describe('NewOrderPage Artikel: Kategorie und Aufnehmen aus der Karte', () => {
  it('die gewählte Kategorie bleibt über Suchen und Leeren hinweg gewählt', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(chip('Getränke'));
    await advance();
    expect(chip('Getränke').getAttribute('aria-pressed')).toBe('true');

    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);
    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await advance();

    expect(chip('Getränke').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('list', { name: 'Getränke' })).toBeDefined();
  });

  it('Aufnehmen aus der Karte lässt den Fokus auf der Größe und den Begriff leer', async () => {
    renderView(fakeApi());
    await advance();
    const size = sizeButton(screen.getByRole('list', { name: 'Pizza' }), `23 ${FUNGHI}`, 'groß');
    size.focus();

    fireEvent.click(size);
    await advance();

    expect(positionTexts()).toHaveLength(1);
    expect(document.activeElement).toBe(size);
    expect(searchBox().value).toBe('');
    expect(said()).toContain(`23 ${FUNGHI}, groß aufgenommen. 1 Artikel`);
  });
});

// --- In Sicht holen ---------------------------------------------------------------------------------

describe('NewOrderPage Artikel: nach einem Tipp in Sicht holen', () => {
  it('rollt die Liste der Karte zum Hinweis unter einem angetippten Artikel „momentan aus“', async () => {
    renderView(fakeApi());
    await advance();
    const list = screen.getByRole('list', { name: 'Pizza' });
    const size = sizeButton(list, `24 ${DAILY}`, 'klein');
    const scrolled = scrollArea(list, listItemOf(size), 180);

    fireEvent.click(size);
    await advance();

    expect(shownText(DAILY_HINT)).toHaveLength(1);
    expect(scrolled()).toBe(30);
  });

  it('rollt den Zettel zur erhöhten Position', async () => {
    let draft = createDraft(DRAFT_ID, 'pickup');
    draft = ok(addItem(draft, FUNGHI_ID, FUNGHI_SMALL));
    draft = ok(addItem(draft, COLA_ID, COLA_ONLY));
    draft = ok(addItem(draft, FUNGHI_ID, FUNGHI_LARGE));
    renderView(fakeApi(), draft);
    await advance();
    const group = within(ticket()).getByRole('group', { name: new RegExp(`^Menge 23 .*groß`) });
    const row = listItemOf(group);
    const scrolled = scrollArea(parentOf(row), row, 220);

    fireEvent.click(
      sizeButton(screen.getByRole('list', { name: 'Pizza' }), `23 ${FUNGHI}`, 'groß'),
    );
    await advance();

    expect(within(group).getByText('2')).toBeDefined();
    expect(scrolled()).toBe(70);
  });
});

// --- Tippen bleibt Tippen ---------------------------------------------------------------------------

describe('NewOrderPage Artikel: Tipp in die Treffer', () => {
  it('ein Tipp auf Text der Treffer, nicht auf einen Knopf, lässt den Browser gewähren', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);
    searchBox().focus();

    expect(fireEvent.mouseDown(within(hitList()).getByText(FUNGHI))).toBe(true);
  });

  it('ohne Fokus im Suchfeld lässt ein Tipp auf eine Größe den Browser gewähren', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);
    searchBox().blur();

    expect(fireEvent.mouseDown(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'))).toBe(true);
  });
});
