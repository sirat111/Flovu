import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_MENU_QUERY_LENGTH,
  OrderingMenuSchema,
  type MenuItemSuggestion,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { GetMenuResult, NewOrderApi, SearchMenuResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';

// Suchfeld der Seite „Neue Bestellung“ (Prototyp annahme-bestellung, `.search` über den Ergebnissen):
// „Artikel · Nummer oder Name“, links oben über der Karte, nur einmal gezeichnet — Cursor und
// Bildschirmtastatur bleiben beim Tippen erhalten. Nach einer Tipp-Pause sucht der Server
// (`POST /api/menu/search`); die Treffer stehen statt der Kategorien da, je Treffer die Größen aus der
// geladenen Karte. „Momentan aus“ steht sichtbar da, ist aber nicht wählbar und nennt eine Alternative.
// Eine Größe antippen nimmt sie auf; danach steht der Fokus wieder im Suchfeld mit markiertem Begriff,
// die Treffer bleiben stehen (zweiter Tipp, andere Größe) — wer weitertippt, ersetzt den Begriff. Enter
// oder Pfeil nach unten führt zur ersten Größe des ersten Treffers, nimmt aber nichts auf. Escape und
// „Suche leeren“ leeren und zeigen wieder die Kategorien. Der Begriff geht nur in den Body der Suche.
// Die Uhr ist gefälscht (Fake-Timer), die Pausen hereingereicht. Erfundene Testdaten.

const PREVIEW_DELAY_MS = 400;
const SEARCH_DELAY_MS = 300;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c2';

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

// Neu auf der Karte, aber nicht in der geladenen (die Karte wurde vorher geladen).
const HIT_UNLOADED: MenuItemSuggestion = {
  item_id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000077',
  name: 'Pizza Neuheit (erfunden)',
  item_number: '77',
  available: true,
};

// Antwort des Servers je Begriff (ohne Rand-Leerraum).
function serverHits(query: string): SearchMenuResult {
  if (query === '23') return { status: 'ok', suggestions: [HIT_FUNGHI] };
  if (query === '24') return { status: 'ok', suggestions: [HIT_DAILY] };
  if (query === '2') return { status: 'ok', suggestions: [HIT_FUNGHI, HIT_DAILY] };
  if (query === '77') return { status: 'ok', suggestions: [HIT_UNLOADED] };
  return { status: 'ok', suggestions: [] };
}

interface FakeApi {
  readonly api: NewOrderApi;
  readonly searches: string[];
  readonly previews: OrderQuoteDraft[];
}

function fakeApi(
  search: (query: string, call: number) => SearchMenuResult | Promise<SearchMenuResult> = (query) =>
    serverHits(query),
  opts: { readonly menu?: () => GetMenuResult | Promise<GetMenuResult> } = {},
): FakeApi {
  const searches: string[] = [];
  const previews: OrderQuoteDraft[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return opts.menu === undefined ? { status: 'ok', menu: MENU } : opts.menu();
    },
    async previewOrder(draft) {
      previews.push(draft);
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
      searches.push(query);
      return search(query, searches.length);
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
  };
  return { api, searches, previews };
}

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
      previewDelayMs={PREVIEW_DELAY_MS}
      searchDelayMs={SEARCH_DELAY_MS}
      onSessionExpired={onSessionExpired}
      onDraftUpdate={() => undefined}
      onBeginSend={() => false}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function renderView(
  fake: FakeApi,
  opts: { readonly initialDraft?: OrderDraft; readonly onSessionExpired?: () => void } = {},
): { readonly unmount: () => void } {
  return render(
    <DraftHolder
      api={fake.api}
      initialDraft={opts.initialDraft ?? createDraft(DRAFT_ID, 'pickup')}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
    />,
  );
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

async function typeQuery(text: string): Promise<void> {
  const box = searchBox();
  box.focus();
  fireEvent.change(box, { target: { value: text } });
  await advance(SEARCH_DELAY_MS);
}

function hitList(): HTMLElement {
  return screen.getByRole('list', { name: 'Treffer' });
}

function sizeButton(scope: HTMLElement, label: string, size: string): HTMLElement {
  return within(scope).getByRole('button', {
    // Kein `\b`: „ß“ zählt in JavaScript nicht als Wortzeichen.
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
  return screen.getAllByText(text).filter((el) => el.closest('[role="status"]') === null);
}

function said(): string {
  return screen
    .getAllByRole('status')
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
  window.history.replaceState(null, '', '/');
});

// --- Feld -------------------------------------------------------------------------------------------

describe('NewOrderPage: Suchfeld', () => {
  it('steht als Suchfeld „Artikel · Nummer oder Name“ über den Kategorien', async () => {
    renderView(fakeApi());
    await advance();

    const box = searchBox();
    const chips = screen.getByRole('group', { name: 'Kategorie' });
    // Im Dokument vor den Kategorien: links oben über der Karte.
    expect(box.compareDocumentPosition(chips) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(box.type).toBe('search');
    expect(box.placeholder).toBe('z. B. 23 oder Salami');
  });

  it('bietet keine Vorschläge des Browsers an und begrenzt den Begriff wie der Server', async () => {
    renderView(fakeApi());
    await advance();

    const box = searchBox();
    expect(box.getAttribute('autocomplete')).toBe('off');
    expect(box.getAttribute('spellcheck')).toBe('false');
    expect(box.getAttribute('enterkeyhint')).toBe('search');
    expect(box.maxLength).toBe(MAX_MENU_QUERY_LENGTH);
  });

  it('steht nur in einer änderbaren Eingabe; eine gesperrte hat kein Suchfeld', async () => {
    const draft = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
    const sent = submitDraft(draft, null);
    if (!sent.ok) throw new Error('test setup: submit');
    const locked = applySendOutcome(sent.draft, sent.body, { status: 'unclear' });

    const editing = renderView(fakeApi(), { initialDraft: draft });
    await advance();
    expect(screen.getAllByRole('searchbox', { name: SEARCH_LABEL })).toHaveLength(1);
    editing.unmount();

    renderView(fakeApi(), { initialDraft: locked });
    await advance();
    expect(screen.queryByRole('searchbox')).toBeNull();
  });
});

// --- Suchen -----------------------------------------------------------------------------------------

describe('NewOrderPage: suchen per Nummer oder Name', () => {
  it('fragt erst nach der Tipp-Pause den Server, mit dem Begriff', async () => {
    const fake = fakeApi();
    renderView(fake);
    await advance();

    fireEvent.change(searchBox(), { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS - 1);
    expect(fake.searches).toEqual([]);

    await advance(1);
    expect(fake.searches).toEqual(['23']);
  });

  it('zeigt die Treffer mit ihren Größen aus der Karte statt der Kategorien', async () => {
    renderView(fakeApi());
    await advance();

    await typeQuery('23');

    expect(screen.queryByRole('group', { name: 'Kategorie' })).toBeNull();
    const rows = within(hitList()).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent ?? '').toContain('23');
    expect(rows[0]?.textContent ?? '').toContain(FUNGHI);
    expect(
      within(hitList()).getByRole('button', {
        name: new RegExp(`^23 ${escape(FUNGHI)}, klein 8,50\\s*€ aufnehmen$`),
      }),
    ).toBeDefined();
    expect(
      within(hitList()).getByRole('button', {
        name: new RegExp(`^23 ${escape(FUNGHI)}, groß 11,50\\s*€ aufnehmen$`),
      }),
    ).toBeDefined();
  });

  it('nennt über den Treffern ihre Zahl und den Begriff', async () => {
    renderView(fakeApi());
    await advance();

    await typeQuery('2');

    expect(screen.getByText('2 Treffer für „2“')).toBeDefined();
  });

  it('nennt ohne Treffer, was zu tun ist', async () => {
    renderView(fakeApi());
    await advance();

    await typeQuery('Calzone');

    expect(
      screen.getByText('Kein Artikel zu „Calzone“. Nummer prüfen oder den Namen tippen.'),
    ).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Treffer' })).toBeNull();
  });

  it('sagt die Zahl der Treffer bzw. „Kein Treffer“ an', async () => {
    renderView(fakeApi());
    await advance();

    await typeQuery('23');
    await advance(1_000);
    expect(said()).toContain('1 Treffer');

    await typeQuery('Calzone');
    await advance(1_000);
    expect(said()).toContain('Kein Treffer');
  });

  it('zeigt bei leerem Suchfeld wieder die Kategorien', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.change(searchBox(), { target: { value: '' } });
    await advance();

    expect(screen.getByRole('group', { name: 'Kategorie' })).toBeDefined();
    expect(screen.queryByRole('list', { name: 'Treffer' })).toBeNull();
  });
});

// --- Aufnehmen --------------------------------------------------------------------------------------

describe('NewOrderPage: aus den Treffern aufnehmen', () => {
  it('zeigt einen Treffer, der nicht auf der geladenen Karte steht, ohne Größen und mit Hinweis', async () => {
    renderView(fakeApi());
    await advance();

    await typeQuery('77');

    const rows = within(hitList()).getAllByRole('listitem');
    expect(rows).toHaveLength(1);
    const row = rows[0];
    if (row === undefined) throw new Error('test setup: Zeile');
    expect(row.textContent ?? '').toContain('Pizza Neuheit (erfunden)');
    expect(row.textContent ?? '').toContain('nicht auf der geladenen Karte');
    expect(within(row).queryAllByRole('button')).toEqual([]);
  });

  it('nimmt die angetippte Größe auf den Zettel', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'));
    await advance();

    expect(positionTexts()).toHaveLength(1);
    expect(positionTexts()[0]).toContain(`23 ${FUNGHI}, groß`);
  });

  it('setzt danach den Fokus ins Suchfeld und markiert den Begriff, damit Weitertippen ihn ersetzt', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'));
    await advance();

    const box = searchBox();
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('23');
    expect(box.selectionStart).toBe(0);
    expect(box.selectionEnd).toBe(box.value.length);
  });

  it('lässt die Treffer stehen, damit ein zweiter Tipp eine andere Größe aufnimmt', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'));
    await advance();
    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'klein'));
    await advance();

    expect(positionTexts()).toHaveLength(2);
  });

  it('zeichnet das Suchfeld nur einmal: dasselbe Element beim Tippen, mit Treffern und nach dem Aufnehmen', async () => {
    renderView(fakeApi());
    await advance();
    const box = searchBox();

    fireEvent.change(box, { target: { value: '2' } });
    expect(searchBox()).toBe(box);
    await advance(SEARCH_DELAY_MS);
    expect(searchBox()).toBe(box);
    fireEvent.change(box, { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS);
    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'));
    await advance(PREVIEW_DELAY_MS);

    expect(searchBox()).toBe(box);
  });

  it('nimmt „momentan aus“ nicht auf und nennt die Alternative', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('24');

    const row = within(hitList()).getAllByRole('listitem')[0];
    expect(row?.textContent ?? '').toContain('momentan aus');
    const button = sizeButton(hitList(), `24 ${DAILY}`, 'klein');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);

    fireEvent.click(button);
    await advance();

    expect(positionTexts()).toEqual([]);
    expect(screen.getByText(`${DAILY} ist momentan aus. Eine Alternative anbieten.`)).toBeDefined();
  });

  it('führt bei „momentan aus“ über „Pizza zeigen“ zur Kategorie, mit Fokus auf ihr', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('24');
    fireEvent.click(sizeButton(hitList(), `24 ${DAILY}`, 'klein'));
    await advance();

    fireEvent.click(screen.getByRole('button', { name: 'Pizza zeigen' }));
    await advance();

    const chips = screen.getByRole('group', { name: 'Kategorie' });
    const pizza = within(chips).getByRole('button', { name: 'Pizza' });
    expect(pizza.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(pizza);
    expect(searchBox().value).toBe('');
  });
});

// --- Tastatur ---------------------------------------------------------------------------------------

describe('NewOrderPage: Tastatur im Suchfeld', () => {
  it('Enter führt zur ersten Größe des ersten Treffers und nimmt nichts auf', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    await advance();

    expect(document.activeElement).toBe(sizeButton(hitList(), `23 ${FUNGHI}`, 'klein'));
    expect(positionTexts()).toEqual([]);
  });

  it('Pfeil nach unten führt ebenso zur ersten Größe', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.keyDown(searchBox(), { key: 'ArrowDown' });
    await advance();

    expect(document.activeElement).toBe(sizeButton(hitList(), `23 ${FUNGHI}`, 'klein'));
  });

  it('Enter ohne Treffer lässt den Fokus im Suchfeld', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('Calzone');

    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    await advance();

    expect(document.activeElement).toBe(searchBox());
  });

  it('Escape leert die Suche, zeigt die Kategorien und lässt den Fokus im Feld', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();

    expect(searchBox().value).toBe('');
    expect(document.activeElement).toBe(searchBox());
    expect(screen.getByRole('group', { name: 'Kategorie' })).toBeDefined();
    expect(said()).toContain('Suche geleert');
  });

  it('„Suche leeren“ steht nur mit Begriff da, leert und setzt den Fokus ins Feld', async () => {
    renderView(fakeApi());
    await advance();
    expect(screen.queryByRole('button', { name: 'Suche leeren' })).toBeNull();

    await typeQuery('23');
    fireEvent.click(screen.getByRole('button', { name: 'Suche leeren' }));
    await advance();

    expect(searchBox().value).toBe('');
    expect(document.activeElement).toBe(searchBox());
    expect(screen.queryByRole('button', { name: 'Suche leeren' })).toBeNull();
  });
});

// --- Bremse, Fehler, Sitzung ------------------------------------------------------------------------

describe('NewOrderPage: Suche gebremst oder gescheitert', () => {
  it('nennt eine gebremste Suche und fragt bis zum Ablauf nicht', async () => {
    const fake = fakeApi((query, call) =>
      call === 1 ? { status: 'rate_limited', retryAfterSeconds: 30 } : serverHits(query),
    );
    renderView(fake);
    await advance();

    await typeQuery('23');
    await typeQuery('2');

    expect(shownText(/Suche .*gebremst/)).toHaveLength(1);
    expect(fake.searches).toEqual(['23']);
  });

  it('nennt eine gescheiterte Suche; „Erneut suchen“ fragt sofort und behält den Fokus im Suchfeld', async () => {
    const fake = fakeApi((query, call) => (call === 1 ? { status: 'network' } : serverHits(query)));
    renderView(fake);
    await advance();
    await typeQuery('23');

    fireEvent.click(screen.getByRole('button', { name: 'Erneut suchen' }));
    await advance();

    expect(fake.searches).toEqual(['23', '23']);
    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(1);
    expect(document.activeElement).toBe(searchBox());
  });

  it('meldet eine abgelaufene Sitzung an die Hülle', async () => {
    const onSessionExpired = vi.fn();
    renderView(
      fakeApi(() => ({ status: 'session_expired' })),
      { onSessionExpired },
    );
    await advance();

    await typeQuery('23');

    expect(onSessionExpired).toHaveBeenCalled();
  });
});

// --- Kein Begriff außerhalb des Bodys ---------------------------------------------------------------

describe('NewOrderPage: der Suchbegriff bleibt im Body', () => {
  it('schreibt den Begriff nicht in Adresse, Konsole oder Browser-Speicher', async () => {
    const consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => undefined),
    );
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const fake = fakeApi((query, call) => (call === 1 ? { status: 'network' } : serverHits(query)));
    renderView(fake);
    await advance();

    await typeQuery('Funghi');
    fireEvent.click(screen.getByRole('button', { name: 'Erneut suchen' }));
    await advance();
    await typeQuery('23');
    fireEvent.click(sizeButton(hitList(), `23 ${FUNGHI}`, 'groß'));
    await advance(PREVIEW_DELAY_MS);

    expect(fake.searches).toContain('Funghi');
    expect(window.location.pathname).toBe('/neu');
    expect(window.location.search).toBe('');
    expect(window.location.hash).toBe('');
    for (const spy of consoleSpies) expect(spy).not.toHaveBeenCalled();
    expect(setItem).not.toHaveBeenCalled();
  });
});

// --- Ansagen, Stand und Flackern ------------------------------------------------------------------

function sizeButtonIn(label: string, size: string): HTMLElement {
  return sizeButton(hitList(), label, size);
}

describe('NewOrderPage: Ansagen der Suche', () => {
  it('sagt eine gebremste Suche an, ohne den Begriff', async () => {
    renderView(fakeApi(() => ({ status: 'rate_limited', retryAfterSeconds: 30 })));
    await advance();

    await typeQuery('Fung');

    expect(said()).toMatch(/Suche kurz gebremst/);
    expect(said()).not.toContain('Fung');
  });

  it('sagt eine gescheiterte Suche an, ohne den Begriff', async () => {
    renderView(fakeApi(() => ({ status: 'network' })));
    await advance();

    await typeQuery('Fung');

    expect(said()).toMatch(/Die Suche ging nicht/);
    expect(said()).not.toContain('Fung');
  });

  it('sagt die Zahl erneut an, wenn man zu einem schon beantworteten Begriff zurückkehrt', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');
    expect(said()).toContain('1 Treffer');

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();
    expect(said()).not.toContain('1 Treffer');
    await typeQuery('23');

    expect(said()).toContain('1 Treffer');
  });

  it('sagt nach dem Aufnehmen auch die Artikelzahl an, nie einen Betrag', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.click(sizeButtonIn(`23 ${FUNGHI}`, 'groß'));
    await advance();
    fireEvent.click(sizeButtonIn(`23 ${FUNGHI}`, 'klein'));
    await advance();

    expect(said()).toContain(`23 ${FUNGHI}, klein aufgenommen. 2 Artikel`);
    expect(said()).not.toMatch(/\d+,\d{2}\s*€/);
  });

  it('nennt einen unzulässigen Begriff mit eigenem Text', async () => {
    renderView(fakeApi(() => ({ status: 'bad_request' })));
    await advance();

    await typeQuery('23');

    expect(shownText('Der Begriff enthält Zeichen, die nicht gehen. Neu tippen.')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Erneut suchen' })).toBeNull();
  });
});

describe('NewOrderPage: Treffer bleiben bis zur neuen Antwort stehen', () => {
  it('zeigt die bisherigen Treffer mit ihrem eigenen Begriff und „sucht …“, bis die neue Antwort da ist', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');

    fireEvent.change(searchBox(), { target: { value: '2' } });
    await advance(SEARCH_DELAY_MS / 2);

    expect(screen.getByText('1 Treffer für „23“')).toBeDefined();
    expect(within(hitList()).getAllByRole('listitem')).toHaveLength(1);
    expect(screen.getByText(/sucht …/)).toBeDefined();
    expect(screen.queryByText(/für „2“/)).toBeNull();

    await advance(SEARCH_DELAY_MS);
    expect(screen.getByText('2 Treffer für „2“')).toBeDefined();
    expect(screen.queryByText(/sucht …/)).toBeNull();
  });
});

describe('NewOrderPage: leerer Zettel', () => {
  it('nennt den Weg über die Suche wie im Prototyp', async () => {
    renderView(fakeApi());
    await advance();

    expect(
      within(screen.getByRole('complementary', { name: 'Bestellzettel' })).getByText(
        'Noch leer. Artikel per Nummer oder Name suchen und die Größe antippen.',
      ),
    ).toBeDefined();
  });
});

describe('NewOrderPage: Treffer, während die Karte nicht bereit ist', () => {
  it('nennt „Karte wird geladen“, solange die Karte lädt', async () => {
    renderView(fakeApi(undefined, { menu: () => new Promise<GetMenuResult>(() => undefined) }));
    await advance();

    await typeQuery('23');

    expect(within(hitList()).getAllByRole('listitem')[0]?.textContent ?? '').toContain(
      'Karte wird geladen',
    );
  });

  it('bietet bei nicht geladener Karte in den Treffern „Karte neu laden“ an', async () => {
    let calls = 0;
    const fake = fakeApi(undefined, {
      menu: () => {
        calls += 1;
        return calls === 1 ? { status: 'network' } : { status: 'ok', menu: MENU };
      },
    });
    renderView(fake);
    await advance();
    await typeQuery('23');
    expect(within(hitList()).getAllByRole('listitem')[0]?.textContent ?? '').toContain(
      'Karte nicht geladen',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Karte neu laden' }));
    await advance();

    expect(calls).toBe(2);
    expect(sizeButtonIn(`23 ${FUNGHI}`, 'groß')).toBeDefined();
  });
});

describe('NewOrderPage: Tippen bleibt Tippen', () => {
  it('nimmt dem Suchfeld beim Tipp auf eine Größe den Fokus nicht', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');
    searchBox().focus();

    const notPrevented = fireEvent.mouseDown(sizeButtonIn(`23 ${FUNGHI}`, 'groß'));

    expect(notPrevented).toBe(false);
  });
});

describe('NewOrderPage: Tippen bleibt Tippen, Mengen-Knöpfe am Zettel', () => {
  // Zwei Pizzen auf dem Zettel: „Eins weniger“ entfernt noch nichts.
  async function twoOnTicket(): Promise<HTMLElement> {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');
    const size = sizeButtonIn(`23 ${FUNGHI}`, 'groß');
    fireEvent.click(size);
    fireEvent.click(size);
    await advance();
    return within(ticket()).getByRole('group', { name: /^Menge 23 / });
  }

  function quantity(group: HTMLElement): string {
    return within(group).getByText(/^\d+$/).textContent ?? '';
  }

  it('„Eins mehr“ und „Eins weniger“ nehmen dem Suchfeld beim Antippen den Fokus nicht', async () => {
    const group = await twoOnTicket();
    searchBox().focus();

    expect(fireEvent.mouseDown(within(group).getByRole('button', { name: 'Eins mehr' }))).toBe(
      false,
    );
    expect(fireEvent.mouseDown(within(group).getByRole('button', { name: 'Eins weniger' }))).toBe(
      false,
    );
  });

  it('„Eins mehr“ nimmt auch der Rufnummer den Fokus nicht', async () => {
    const group = await twoOnTicket();
    screen.getByRole('textbox', { name: /^Rufnummer/ }).focus();

    expect(fireEvent.mouseDown(within(group).getByRole('button', { name: 'Eins mehr' }))).toBe(
      false,
    );
  });

  it('ohne Fokus in einem Eingabefeld bekommt der Knopf den Fokus wie gewohnt', async () => {
    const group = await twoOnTicket();
    searchBox().blur();

    expect(fireEvent.mouseDown(within(group).getByRole('button', { name: 'Eins mehr' }))).toBe(
      true,
    );
  });

  it('die Menge ändert sich auch ohne vorheriges Antippen (Tastatur, Vorleser)', async () => {
    const group = await twoOnTicket();
    expect(quantity(group)).toBe('2');

    fireEvent.click(within(group).getByRole('button', { name: 'Eins mehr' }));
    await advance();

    expect(quantity(group)).toBe('3');
  });

  it('„Entfernen“ bei Menge 1 lässt den Fokus im Suchfeld, die Position ist weg', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');
    fireEvent.click(sizeButtonIn(`23 ${FUNGHI}`, 'groß'));
    await advance();
    searchBox().focus();
    const remove = within(ticket()).getByRole('button', { name: 'Entfernen' });

    expect(fireEvent.mouseDown(remove)).toBe(false);
    fireEvent.click(remove);
    await advance();

    expect(positionTexts()).toEqual([]);
    expect(document.activeElement).toBe(searchBox());
  });

  it('„Entfernen“ mit dem Fokus auf dem Knopf (Tastatur, Vorleser) führt weiter auf den Zettel', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('23');
    fireEvent.click(sizeButtonIn(`23 ${FUNGHI}`, 'groß'));
    await advance();
    const remove = within(ticket()).getByRole('button', { name: 'Entfernen' });
    remove.focus();

    fireEvent.click(remove);
    await advance();

    expect(positionTexts()).toEqual([]);
    expect(document.activeElement).toBe(
      within(ticket()).getByRole('heading', { name: 'Bestellzettel' }),
    );
  });

  it('andere Knöpfe am Zettel nehmen dem Suchfeld den Fokus wie gewohnt', async () => {
    await twoOnTicket();
    searchBox().focus();
    const others = [
      within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }),
      within(ticket()).getByRole('button', { name: /^Weiter/ }),
      within(ticket()).getByRole('button', { name: 'Eingabe verwerfen' }),
    ];

    for (const button of others) {
      expect(fireEvent.mouseDown(button), button.textContent ?? '').toBe(true);
    }
  });
});

describe('NewOrderPage: Enter nur zu einer wählbaren Größe', () => {
  it('überspringt Treffer „momentan aus“', async () => {
    renderView(
      fakeApi((query) =>
        query === 'Pizza'
          ? { status: 'ok', suggestions: [HIT_DAILY, HIT_FUNGHI] }
          : serverHits(query),
      ),
    );
    await advance();
    await typeQuery('Pizza');

    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    await advance();

    expect(document.activeElement).toBe(sizeButtonIn(`23 ${FUNGHI}`, 'klein'));
  });

  it('bleibt ohne wählbaren Treffer im Feld und sagt es an', async () => {
    renderView(fakeApi());
    await advance();
    await typeQuery('24');

    fireEvent.keyDown(searchBox(), { key: 'Enter' });
    await advance();

    expect(document.activeElement).toBe(searchBox());
    expect(said()).toContain('Kein wählbarer Treffer.');
  });
});

describe('NewOrderPage: „momentan aus“', () => {
  it('nimmt die frischere Angabe des Servers: ein Treffer „aus“ ist nicht wählbar', async () => {
    renderView(
      fakeApi(() => ({ status: 'ok', suggestions: [{ ...HIT_FUNGHI, available: false }] })),
    );
    await advance();
    await typeQuery('23');

    const button = sizeButtonIn(`23 ${FUNGHI}`, 'groß');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(button);
    await advance();

    expect(positionTexts()).toEqual([]);
  });

  it('nimmt den Hinweis beim Wechsel der Kategorie weg', async () => {
    renderView(fakeApi());
    await advance();
    fireEvent.click(
      screen.getByRole('button', { name: new RegExp(`^24 ${escape(DAILY)}, klein `) }),
    );
    await advance();
    expect(screen.getByText(`${DAILY} ist momentan aus. Eine Alternative anbieten.`)).toBeDefined();

    const chips = screen.getByRole('group', { name: 'Kategorie' });
    fireEvent.click(within(chips).getByRole('button', { name: 'Getränke' }));
    fireEvent.click(within(chips).getByRole('button', { name: 'Pizza' }));
    await advance();

    expect(screen.queryByText(`${DAILY} ist momentan aus. Eine Alternative anbieten.`)).toBeNull();
  });
});

describe('NewOrderPage: „Erneut suchen“ und die Ansage', () => {
  it('sagt einen erneuten Fehler nach „Erneut suchen“ wieder an', async () => {
    renderView(fakeApi(() => ({ status: 'network' })));
    await advance();
    await typeQuery('23');
    const first = screen
      .getAllByText(/Die Suche ging nicht/)
      .find((el) => el.closest('[role="status"]') !== null);
    expect(first).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'Erneut suchen' }));
    await advance();

    const again = screen
      .getAllByText(/Die Suche ging nicht/)
      .find((el) => el.closest('[role="status"]') !== null);
    expect(again).toBeDefined();
    // Ein neuer Textknoten: der Vorleser sagt ihn erneut an.
    expect(again).not.toBe(first);
  });
});
