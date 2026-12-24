import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DeliveryPlacesResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  StreetSuggestionSchema,
  type CreateOrderBody,
  type OrderingMenu,
  type OrderQuoteDraft,
  type OrderType,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type {
  CreateOrderOutcome,
  GetDeliveryPlacesResult,
  NewOrderApi,
  PreviewOrderResult,
} from '../api/new-order';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  applySendOutcome,
  createDraft,
  setCustomerField,
  setPlace,
  setStep,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { itemTotalsFor } from './preview-fixtures.test-support';
import { LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Seite „Neue Bestellung“ ohne Verbindung (ADR 0013: im Piloten auf Papier, keine Warteschlange). Den
// Verbindungszustand reicht die Hülle herein (`connection`: online, checking, offline, degraded). Gestört
// (`degraded`, der Server antwortet mit 5xx) gilt wie offline, nur mit eigenem Titel und Grund. Offline:
// - ein dauerhafter Hinweis „Keine Verbindung. — Diese Bestellung auf Papier aufnehmen; die Eingabe
//   bleibt zum Abschreiben stehen.“ (Prototyp); angesagt wird der Wechsel von der Hülle, nicht hier;
// - „Bestellung anlegen“ gesperrt mit dem Grund „Offline: diese Bestellung auf Papier aufnehmen.“
//   (aria-disabled, fokussierbar); ein Tipp schickt nichts und sperrt den Entwurf nicht — auch während
//   der Prüfung (`checking`), dort mit dem Grund „Verbindung wird geprüft — einen Moment.“ (gilt auch
//   für „Erneut versuchen“), aber ohne Offline-Hinweis;
// - kein Euro-Betrag auf dem Zettel und keine Vorschau-Anfrage; nach der Rückkehr genau eine neue;
// - Artikelsuche, Straßenvorschläge, Ortsliste und Karte sagen „ohne Verbindung nicht verfügbar“, nie still
//   „kein Treffer“; Knöpfe zum Neuladen stehen offline nicht da, und verschwindet ein Knopf mit dem Fokus,
//   geht der Fokus auf einen bleibenden Nachbarn; nach der Rückkehr laden gescheiterte Karte und Ortsliste
//   einmal von selbst neu;
// - der Entwurf bleibt änderbar (zum Abschreiben).
// Nach der Rückkehr hängt der Hinweis zur Störung per aria-describedby am Knopf („Bestellung anlegen“ bzw.
// „Erneut versuchen“). Wird eine während der Störung gesendete Eingabe angelegt, sagt die Bestätigung das.
// Bricht das Netz während des Anlegens ab, bleibt der Entwurf nach ADR 0043 gesperrt; offline ist
// „Erneut versuchen“ gesperrt, nach der Rückkehr wird nichts von selbst gesendet.
// Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const SEARCH_DELAY_MS = 300;
const STREET_DELAY_MS = 300;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d1';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const DRINKS_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const COLA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000090';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const COLA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000009001';

const NAME = 'Testkundin Funkloch (erfunden)';
const PHONE = '+49 30 23125 601';

const OFFLINE_TITLE = /Keine Verbindung/;
const OFFLINE_DETAIL =
  /Diese Bestellung auf Papier aufnehmen; die Eingabe bleibt zum Abschreiben stehen\./;
const OFFLINE_REASON = 'Offline: diese Bestellung auf Papier aufnehmen.';
const DEGRADED_REASON = 'Server gestört: diese Bestellung auf Papier aufnehmen.';
const MENU_OFFLINE_TEXT = 'Karte ohne Verbindung nicht verfügbar — auf Papier aufnehmen.';
const PLACES_OFFLINE_TEXT = 'Zonenliste ohne Verbindung nicht verfügbar — auf Papier aufnehmen.';
const OPEN_DURING_OUTAGE =
  'Während der Störung offen — schon auf Papier aufgenommen? Dann verwerfen, nicht zusätzlich anlegen.';
const BACK_ONLINE_LOCKED =
  'Verbindung wieder da — erst in der Übersicht prüfen, dann erneut versuchen oder verwerfen.';
const CREATED_DURING_OUTAGE =
  'Während der Störung angelegt — Papierzettel nicht zusätzlich weitergeben.';
const CHECKING_REASON = 'Verbindung wird geprüft — einen Moment.';
const UNAVAILABLE = /ohne Verbindung nicht verfügbar/i;
const EURO_AMOUNT = /\d+,\d{2}\s*€/;

const STREETS: readonly StreetSuggestion[] = [
  StreetSuggestionSchema.parse({
    street: 'Lindenweg (erfunden)',
    city: 'Vorschlagsstadt (erfunden)',
    district: null,
    postal_code: '99911',
    zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  }),
  StreetSuggestionSchema.parse({
    street: 'Lindenhof (erfunden)',
    city: 'Vorschlagsstadt (erfunden)',
    district: null,
    postal_code: '99911',
    zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
  }),
];

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 }],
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
          name: 'Cola 0,33 l (erfunden)',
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

const PLACES = DeliveryPlacesResponseSchema.parse({
  places: [
    {
      zone_id: '0d2d0d2d-0d2d-4d2d-8d2d-000000000001',
      name: 'Altdorf (erfunden)',
      postal_code: '99911',
    },
  ],
  incomplete: [],
}).places;

function acceptedPreview(draft: OrderQuoteDraft): PreviewOrderResult {
  const orderType = draft.order_type === 'takeaway' ? 'takeaway' : 'pickup';
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: orderType,
      goods: {
        ok: true,
        lines: draft.items.map((item, index) => ({
          item_name: `Position ${index + 1} (erfunden)`,
          item_number: null,
          variant_name: null,
          quantity: item.quantity,
          unit_price_cents: 100,
          tax_rate: 'reduced',
          piece_total_cents: 100,
          line_total_cents: 100 * item.quantity,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, (item) => 100 * item.quantity),
        subtotal_cents: 1400,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: 1400, exceeds_limits: false },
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

// --- API-Double ------------------------------------------------------------------------------------

interface FakeApi {
  readonly api: NewOrderApi;
  readonly previewCalls: OrderQuoteDraft[];
  readonly createCalls: CreateOrderBody[];
  readonly searches: string[];
  readonly streetCalls: string[];
  readonly menuCalls: () => number;
  readonly placesCalls: () => number;
  // Ab jetzt scheitern diese Anfragen ohne Netz (umschaltbar).
  readonly failing: { menu: boolean; places: boolean; preview: boolean; search: boolean };
  // Treffer der Artikelsuche (ohne Angabe keine).
  hits: readonly {
    item_id: string;
    name: string;
    item_number: string | null;
    available: boolean;
  }[];
  // Vorschläge der Straßensuche (ohne Angabe keine).
  streets: readonly StreetSuggestion[];
}

function fakeApi(
  opts: {
    readonly create?: (call: number) => CreateOrderOutcome | Promise<CreateOrderOutcome>;
    readonly places?: GetDeliveryPlacesResult;
    readonly preview?: () => PreviewOrderResult;
  } = {},
): FakeApi {
  const previewCalls: OrderQuoteDraft[] = [];
  const createCalls: CreateOrderBody[] = [];
  const searches: string[] = [];
  const streetCalls: string[] = [];
  const failing = { menu: false, places: false, preview: false, search: false };
  let menuCalls = 0;
  let placesCalls = 0;
  const api: NewOrderApi = {
    async getMenu() {
      menuCalls += 1;
      if (failing.menu) return { status: 'network' };
      return { status: 'ok', menu: MENU };
    },
    async getDeliveryPlaces() {
      placesCalls += 1;
      if (failing.places) return { status: 'network' };
      return opts.places ?? { status: 'ok', places: PLACES, incompleteCount: 0 };
    },
    // Antwortet „keine Treffer“: zeigt die Seite offline „Kein Treffer“, wäre das die stille Leere.
    async searchMenu(query) {
      searches.push(query);
      if (failing.search) return { status: 'network' };
      return { status: 'ok', suggestions: fake.hits };
    },
    async searchStreets(prefix) {
      streetCalls.push(prefix);
      return { status: 'ok', suggestions: [...fake.streets] };
    },
    async previewOrder(draft) {
      previewCalls.push(draft);
      if (failing.preview) return { status: 'network' };
      return opts.preview === undefined ? acceptedPreview(draft) : opts.preview();
    },
    async createOrder(body) {
      createCalls.push(body);
      return opts.create === undefined ? { status: 'unclear' } : opts.create(createCalls.length);
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
  const fake: FakeApi = {
    api,
    previewCalls,
    createCalls,
    searches,
    streetCalls,
    menuCalls: () => menuCalls,
    placesCalls: () => placesCalls,
    failing,
    hits: [],
    streets: [],
  };
  return fake;
}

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

// --- Seite mit gehaltenem Entwurf ----------------------------------------------------------------

function DraftHolder({
  api,
  initialDraft,
  connection,
  openDuringOutage,
  focusNotice = false,
  onNoticeFocused = () => undefined,
}: {
  readonly api: NewOrderApi;
  readonly initialDraft: OrderDraft;
  readonly connection: ConnectionStatus;
  readonly openDuringOutage: boolean;
  readonly focusNotice?: boolean;
  readonly onNoticeFocused?: () => void;
}) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  const commit = (next: OrderDraft) => {
    draftRef.current = next;
    setDraft(next);
  };
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      connection={connection}
      openDuringOutage={openDuringOutage}
      focusNotice={focusNotice}
      onNoticeFocused={onNoticeFocused}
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

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

// Abholung mit Funghi, Name und Rufnummer: ohne Störung ließe sie sich sofort anlegen.
function readyPickup(step: 'items' | 'customer' = 'customer'): OrderDraft {
  const withItem = ok(addItem(createDraft(DRAFT_ID, 'pickup'), FUNGHI_ID, FUNGHI_LARGE));
  const withName = ok(setCustomerField(withItem, 'name', NAME));
  return setStep(ok(setCustomerField(withName, 'phone', PHONE)), step);
}

function deliveryDraft(): OrderDraft {
  return setStep(
    ok(addItem(createDraft(DRAFT_ID, 'delivery'), FUNGHI_ID, FUNGHI_LARGE)),
    'customer',
  );
}

function emptyDraft(type: OrderType, step: 'items' | 'customer'): OrderDraft {
  return setStep(createDraft(DRAFT_ID, type), step);
}

interface View {
  setConnection(next: ConnectionStatus, openDuringOutage?: boolean): Promise<void>;
}

async function renderPage(
  fake: FakeApi,
  draft: OrderDraft,
  connection: ConnectionStatus,
  openDuringOutage = false,
): Promise<View> {
  const view = render(
    <DraftHolder
      api={fake.api}
      initialDraft={draft}
      connection={connection}
      openDuringOutage={openDuringOutage}
    />,
  );
  await advance();
  let marked = openDuringOutage;
  return {
    async setConnection(next, nextMarked = marked) {
      marked = nextMarked;
      view.rerender(
        <DraftHolder
          api={fake.api}
          initialDraft={draft}
          connection={next}
          openDuringOutage={nextMarked}
        />,
      );
      await advance();
    },
  };
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

// --- Zugriff über Rollen ---------------------------------------------------------------------------

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function createButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Bestellung anlegen' });
}

function nameBox(): HTMLInputElement {
  const box = screen.getByRole('textbox', { name: /^Name/ });
  if (!(box instanceof HTMLInputElement)) throw new Error('Name ist kein Eingabefeld');
  return box;
}

function describedText(el: HTMLElement): string {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter((id) => id !== '');
  return ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
}

function liveTexts(): string[] {
  return [...document.querySelectorAll('[aria-live], [role="status"], [role="alert"]')].map(
    (el) => el.textContent ?? '',
  );
}

// Zeichnet jede neue Live-Ansage auf (auch eine Wiederholung desselben Textes): hinzugefügte Knoten und
// geänderter Text in Live-Regionen. Liefert beim Beenden die Texte.
function recordAnnouncements(): () => string[] {
  const said: string[] = [];
  const inLive = (node: Node): boolean => {
    const element = node instanceof Element ? node : node.parentElement;
    return (element?.closest('[aria-live], [role="status"], [role="alert"]') ?? null) !== null;
  };
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      const nodes = record.type === 'characterData' ? [record.target] : [...record.addedNodes];
      for (const node of nodes) {
        const text = node.textContent ?? '';
        if (text.trim() !== '' && inLive(record.target)) said.push(text);
      }
    }
  };
  const observer = new MutationObserver(collect);
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
  return () => {
    collect(observer.takeRecords());
    observer.disconnect();
    return said;
  };
}

// Der Hinweis „Keine Verbindung“ — gefunden über seinen Papier-Satz, denn „Keine Verbindung.“ allein
// steht auch in anderen Fehlermeldungen. Nur sichtbare Hinweise, keine Ansage-Regionen.
function offlineNote(): HTMLElement {
  const detail = screen.getByText(OFFLINE_DETAIL, {
    ignore: '[aria-live] *, [role="status"] *, [role="alert"] *, script, style',
  });
  const card = detail.closest('.note');
  if (!(card instanceof HTMLElement)) throw new Error('Hinweis „Keine Verbindung“ ist keine Notiz');
  return card;
}

function queryOfflineNote(): HTMLElement | null {
  return screen.queryByText(OFFLINE_DETAIL);
}

function positionCount(): number {
  const list = within(ticket()).queryByRole('list', { name: 'Positionen' });
  return list === null ? 0 : within(list).getAllByRole('listitem').length;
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

// --- Hinweis ---------------------------------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Hinweis', () => {
  it('zeigt offline dauerhaft „Keine Verbindung“ mit dem Satz zum Papier, als Fehler-Hinweis mit Symbol', async () => {
    await renderPage(fakeApi(), readyPickup(), 'offline');

    const note = offlineNote();
    expect(note.classList.contains('note--error')).toBe(true);
    expect(note.textContent ?? '').toMatch(OFFLINE_TITLE);
    expect(note.querySelector('svg[aria-hidden="true"]')).not.toBeNull();

    // Dauerhaft: steht auch nach einer Weile noch da.
    await advance(60_000);
    expect(offlineNote()).toBe(note);
  });

  it('zeigt während der Prüfung noch keinen Hinweis, sperrt aber schon das Anlegen', async () => {
    const view = await renderPage(fakeApi(), readyPickup(), 'online');
    expect(queryOfflineNote()).toBeNull();

    await view.setConnection('checking');

    expect(queryOfflineNote()).toBeNull();
    expect(createButton().getAttribute('aria-disabled')).toBe('true');
  });

  it('trägt den Titel „Keine Verbindung.“ mit Schlusspunkt', async () => {
    await renderPage(fakeApi(), readyPickup(), 'offline');

    expect(offlineNote().querySelector('b')?.textContent).toBe('Keine Verbindung.');
  });

  it('sagt den Wechsel nach offline und zurück nicht selbst an — das tut die Hülle', async () => {
    const view = await renderPage(fakeApi(), readyPickup(), 'online');

    await view.setConnection('offline');
    expect(liveTexts().some((text) => OFFLINE_TITLE.test(text))).toBe(false);

    await view.setConnection('online');
    expect(liveTexts().some((text) => /Verbindung wieder da/.test(text))).toBe(false);
  });

  it('sagt nichts an, wenn die Seite schon offline erscheint — der Hinweis steht nur da', async () => {
    await renderPage(fakeApi(), readyPickup(), 'offline');

    expect(offlineNote()).toBeDefined();
    expect(liveTexts().some((text) => OFFLINE_TITLE.test(text))).toBe(false);
  });

  it('nimmt den Hinweis nach der Rückkehr weg', async () => {
    const view = await renderPage(fakeApi(), readyPickup(), 'offline');
    expect(offlineNote()).toBeDefined();

    await view.setConnection('online');

    expect(queryOfflineNote()).toBeNull();
  });
});

// --- Server gestört --------------------------------------------------------------------------------

describe('NewOrderPage bei gestörtem Server', () => {
  it('zeigt „Server gestört.“ mit dem Satz zum Papier und sperrt das Anlegen mit eigenem Grund', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'degraded');

    const note = offlineNote();
    expect(note.classList.contains('note--error')).toBe(true);
    expect(note.querySelector('b')?.textContent).toBe('Server gestört.');
    expect(note.textContent ?? '').not.toMatch(OFFLINE_TITLE);

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(button)).toContain(DEGRADED_REASON);
    expect(describedText(button)).not.toContain(OFFLINE_REASON);

    fireEvent.click(button);
    await advance(DELAY_MS * 3);
    expect(fake.createCalls).toEqual([]);
    expect(fake.previewCalls).toEqual([]);
    expect(ticket().textContent ?? '').not.toMatch(EURO_AMOUNT);
    expect(nameBox().readOnly).toBe(false);
  });

  it('nennt an „Erneut versuchen“ den Grund der Störung', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();

    await view.setConnection('degraded');

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(describedText(retry)).toContain(DEGRADED_REASON);
  });

  it('Karte: nennt den gestörten Server, nicht die Verbindung, ohne Knopf zum Neuladen', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    await renderPage(fake, emptyDraft('pickup', 'items'), 'degraded');

    expect(
      screen.getAllByText('Server gestört: Karte nicht verfügbar — auf Papier aufnehmen.').length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  it('Artikelsuche: nennt den gestörten Server und fragt nicht', async () => {
    const fake = fakeApi();
    await renderPage(fake, emptyDraft('pickup', 'items'), 'degraded');

    const box = screen.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
    box.focus();
    fireEvent.change(box, { target: { value: 'Funghi' } });
    await advance(SEARCH_DELAY_MS * 2);

    expect(fake.searches).toEqual([]);
    expect(
      screen.getAllByText(
        'Server gestört: Artikelsuche nicht verfügbar. Suche leeren und über die Kategorien wählen.',
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });

  it('Straßenvorschläge und Summe: nennen den gestörten Server', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, deliveryDraft(), 'online');
    await view.setConnection('degraded');

    const streetBox = screen.getByRole('combobox', { name: 'Straße' });
    fireEvent.change(streetBox, { target: { value: 'Lindenweg (erfunden)' } });
    await advance(STREET_DELAY_MS * 2);

    expect(fake.streetCalls).toEqual([]);
    expect(
      screen.getAllByText('Server gestört: Straßenvorschläge nicht verfügbar — frei weitertippen.')
        .length,
    ).toBeGreaterThan(0);
    expect(ticket().textContent ?? '').toContain(
      'Server gestört: Summe nicht verfügbar. Keinen Betrag nennen.',
    );
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
  });

  it('Zonenliste: sagt und zeigt den gestörten Server statt „ohne Verbindung“', async () => {
    const fake = fakeApi();
    fake.failing.places = true;
    await renderPage(fake, deliveryDraft(), 'degraded');

    const text = 'Server gestört: Zonenliste nicht verfügbar — auf Papier aufnehmen.';
    expect(screen.getAllByText(text).length).toBeGreaterThan(0);
    expect(liveTexts().some((said) => said.includes(text))).toBe(true);
    expect(screen.queryByText(UNAVAILABLE)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Zonen neu laden' })).toBeNull();
  });
});

// --- Anlegen ---------------------------------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Anlegen', () => {
  it('sperrt „Bestellung anlegen“ mit dem Grund, bleibt aber fokussierbar', async () => {
    await renderPage(fakeApi(), readyPickup(), 'offline');

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(describedText(button)).toContain(OFFLINE_REASON);
    expect(screen.getByText(OFFLINE_REASON)).toBeDefined();
    button.focus();
    expect(document.activeElement).toBe(button);
  });

  it('nennt offline diesen Grund vor jedem anderen (auch bei leerem Zettel)', async () => {
    await renderPage(fakeApi(), emptyDraft('pickup', 'customer'), 'offline');

    expect(describedText(createButton())).toContain(OFFLINE_REASON);
    expect(describedText(createButton())).not.toContain('Noch kein Artikel');
  });

  it('schickt offline beim Tipp nichts, öffnet kein Blatt und sperrt den Entwurf nicht', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'offline');

    fireEvent.click(createButton());
    await advance(DELAY_MS);

    expect(fake.createCalls).toEqual([]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(nameBox().readOnly).toBe(false);
  });

  it('schickt auch während der Prüfung nichts und sperrt den Entwurf nicht', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'checking');

    const button = createButton();
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(describedText(button)).toContain(CHECKING_REASON);
    expect(describedText(button)).not.toContain(OFFLINE_REASON);
    expect(queryOfflineNote()).toBeNull();
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    await advance(DELAY_MS);

    expect(fake.createCalls).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(nameBox().readOnly).toBe(false);
  });

  it('gibt „Bestellung anlegen“ nach der Rückkehr wieder frei', async () => {
    const fake = fakeApi({
      create: () => ({
        status: 'created',
        orderId: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d9',
        orderNumber: '0077',
      }),
    });
    const view = await renderPage(fake, readyPickup(), 'offline');
    expect(createButton().getAttribute('aria-disabled')).toBe('true');

    await view.setConnection('online');
    await advance(DELAY_MS);

    expect(createButton().getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(createButton());
    await advance();
    expect(fake.createCalls).toHaveLength(1);
  });
});

// --- Summe und Vorschau ----------------------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Summe und Vorschau', () => {
  it('zeigt offline keinen Euro-Betrag auf dem Zettel, auch nicht die zuletzt berechnete Summe', async () => {
    const view = await renderPage(fakeApi(), readyPickup(), 'online');
    await advance(DELAY_MS);
    expect(ticket().textContent ?? '').toMatch(EURO_AMOUNT);

    await view.setConnection('offline');

    expect(ticket().textContent ?? '').not.toMatch(EURO_AMOUNT);
  });

  it('fragt offline keine Vorschau, auch wenn sich der Zettel ändert; nach der Rückkehr genau einmal', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, readyPickup('items'), 'online');
    await advance(DELAY_MS);
    expect(fake.previewCalls).toHaveLength(1);

    await view.setConnection('offline');
    fireEvent.click(screen.getByRole('button', { name: /^Getränke/ }));
    await advance();
    fireEvent.click(screen.getByRole('button', { name: /^Cola 0,33 l \(erfunden\), 0,33 l / }));
    await advance(DELAY_MS * 3);

    expect(positionCount()).toBe(2);
    expect(fake.previewCalls).toHaveLength(1);

    await view.setConnection('online');
    await advance(DELAY_MS * 3);

    expect(fake.previewCalls).toHaveLength(2);
    expect(fake.previewCalls[1]?.items).toHaveLength(2);
  });

  it('fragt keine Vorschau, wenn die Seite schon offline erscheint', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'offline');
    await advance(DELAY_MS * 3);

    expect(fake.previewCalls).toEqual([]);
  });
});

// --- Suche, Straßen, Orte --------------------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Suche, Straßenvorschläge, Orte', () => {
  it('Artikelsuche: sagt „ohne Verbindung nicht verfügbar“, fragt nicht und behauptet keinen leeren Treffer', async () => {
    const fake = fakeApi();
    await renderPage(fake, emptyDraft('pickup', 'items'), 'offline');

    const box = screen.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
    box.focus();
    fireEvent.change(box, { target: { value: 'Funghi' } });
    await advance(SEARCH_DELAY_MS * 2);

    expect(fake.searches).toEqual([]);
    expect(screen.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Kein Treffer/)).toBeNull();
  });

  it('Lieferung ohne Ort: online der Warenwert, offline kein Betrag; nach der Rückkehr genau einmal neu', async () => {
    const awaiting = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 1357, tax_cents: 0 },
        charge: null,
      },
      verdict: { ok: false, incomplete: 'delivery_place_missing' },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    const fake = fakeApi({ preview: () => ({ status: 'ok', preview: awaiting }) });
    const view = await renderPage(fake, deliveryDraft(), 'online');
    await advance(DELAY_MS);
    const ticket = screen.getByRole('complementary', { name: 'Bestellzettel' });
    expect(ticket.textContent ?? '').toMatch(/Warenwert\s*13,57\s*€/);
    const asked = fake.previewCalls.length;
    expect(asked).toBeGreaterThan(0);

    await view.setConnection('offline');
    await advance(DELAY_MS * 2);

    expect(ticket.textContent ?? '').not.toMatch(EURO_AMOUNT);
    expect(ticket.textContent ?? '').not.toContain('Warenwert');
    expect(ticket.textContent ?? '').toContain('Keinen Betrag nennen.');
    expect(fake.previewCalls).toHaveLength(asked);

    await view.setConnection('online');
    await advance(DELAY_MS * 2);

    expect(fake.previewCalls).toHaveLength(asked + 1);
    expect(ticket.textContent ?? '').toMatch(/Warenwert\s*13,57\s*€/);
  });

  it('Straßenvorschläge: sagen „ohne Verbindung nicht verfügbar“, fragen nicht; freies Tippen bleibt', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, deliveryDraft(), 'online');
    await view.setConnection('offline');

    const streetBox = screen.getByRole('combobox', { name: 'Straße' });
    if (!(streetBox instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
    fireEvent.change(streetBox, { target: { value: 'Lindenweg (erfunden)' } });
    await advance(STREET_DELAY_MS * 2);

    expect(fake.streetCalls).toEqual([]);
    expect(streetBox.value).toBe('Lindenweg (erfunden)');
    expect(screen.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Keine Straße gefunden/)).toBeNull();
  });

  it('Straße: Enter springt auch ohne Verbindung zur Hausnummer, der getippte Text bleibt', async () => {
    const fake = fakeApi();
    await renderPage(fake, deliveryDraft(), 'offline');

    const streetBox = screen.getByRole('combobox', { name: 'Straße' });
    if (!(streetBox instanceof HTMLInputElement)) throw new Error('Straße ist kein Eingabefeld');
    fireEvent.change(streetBox, { target: { value: 'Lindenweg (erfunden)' } });
    streetBox.focus();
    fireEvent.keyDown(streetBox, { key: 'Enter' });
    await advance();

    expect(streetBox.value).toBe('Lindenweg (erfunden)');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /^Hausnummer/ }));
  });

  it('Ortsliste: nicht geladen, weil offline — sagt „ohne Verbindung nicht verfügbar“', async () => {
    const fake = fakeApi({ places: { status: 'network' } });
    await renderPage(fake, deliveryDraft(), 'offline');

    expect(screen.getAllByText(UNAVAILABLE).length).toBeGreaterThan(0);
  });

  it('Ortsliste: scheitert sie offline im Schritt der Adresse, sagt die Ansage den Offline-Satz statt „Erneut laden“', async () => {
    const fake = fakeApi();
    fake.failing.places = true;
    await renderPage(fake, deliveryDraft(), 'offline');

    expect(liveTexts().some((text) => text.includes(PLACES_OFFLINE_TEXT))).toBe(true);
    expect(liveTexts().some((text) => /Erneut laden/.test(text))).toBe(false);
    expect(screen.queryByRole('button', { name: 'Zonen neu laden' })).toBeNull();
  });

  it('Karte: offline nicht geladen — sagt „Karte ohne Verbindung nicht verfügbar“, ohne Knopf zum Neuladen', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    await renderPage(fake, emptyDraft('pickup', 'items'), 'offline');

    expect(screen.getAllByText(MENU_OFFLINE_TEXT).length).toBeGreaterThan(0);
    expect(screen.queryByText(/Die Karte ließ sich nicht laden/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Karte neu laden' })).toBeNull();
  });

  it('Karte und Ortsliste: nach der Rückkehr genau einmal von selbst neu geladen, wenn sie gescheitert sind', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    fake.failing.places = true;
    const view = await renderPage(fake, deliveryDraft(), 'offline');
    expect(fake.menuCalls()).toBe(1);
    expect(fake.placesCalls()).toBe(1);

    fake.failing.menu = false;
    fake.failing.places = false;
    await view.setConnection('online');
    await advance(DELAY_MS * 3);

    expect(fake.menuCalls()).toBe(2);
    expect(fake.placesCalls()).toBe(2);
    expect(screen.queryByText(MENU_OFFLINE_TEXT)).toBeNull();
    expect(screen.getByRole('combobox', { name: 'Zone' })).toBeDefined();
    expect(
      within(screen.getByRole('combobox', { name: 'Zone' })).getByRole('option', {
        name: 'Altdorf (erfunden) · 99911',
      }),
    ).toBeDefined();
  });

  it('Karte: sagt beim Wechsel zurück keine alte Fehleransage, während sie von selbst neu lädt', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'offline');
    expect(liveTexts().some((text) => text.includes(MENU_OFFLINE_TEXT))).toBe(true);
    fake.failing.menu = false;

    const stop = recordAnnouncements();
    await view.setConnection('online');
    await advance(DELAY_MS);
    const said = stop();

    expect(fake.menuCalls()).toBe(2);
    expect(said.filter((text) => /ließ sich nicht laden|ohne Verbindung/.test(text))).toEqual([]);
  });

  it('Karte: lädt nach der Rückkehr still neu — im Rückkehr-Wechsel keine Ansage der Seite', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'offline');
    fake.failing.menu = false;

    const stop = recordAnnouncements();
    await view.setConnection('online');
    await advance(DELAY_MS * 3);
    const said = stop();

    expect(fake.menuCalls()).toBe(2);
    expect(screen.queryByText(MENU_OFFLINE_TEXT)).toBeNull();
    expect(said).toEqual([]);
  });

  it('Karte und Ortsliste: laden bei Lieferung nach der Rückkehr still neu — keine Ansage der Seite', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    fake.failing.places = true;
    const view = await renderPage(fake, emptyDraft('delivery', 'customer'), 'offline');
    fake.failing.menu = false;
    fake.failing.places = false;

    const stop = recordAnnouncements();
    await view.setConnection('online');
    await advance(DELAY_MS * 3);
    const said = stop();

    expect(fake.menuCalls()).toBe(2);
    expect(fake.placesCalls()).toBe(2);
    expect(said).toEqual([]);
  });

  it('Karte: sagt „Karte wird geladen“ weiter an, wenn man sie online selbst neu lädt', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'offline');
    await view.setConnection('online');
    await advance(DELAY_MS * 3);
    expect(fake.menuCalls()).toBe(2);

    const stop = recordAnnouncements();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();
    const said = stop();

    expect(fake.menuCalls()).toBe(3);
    expect(said.some((text) => /Karte wird geladen/.test(text))).toBe(true);
  });

  it('Straßenvorschläge: sagen nach der Rückkehr die Vorschläge nicht noch einmal an', async () => {
    const fake = fakeApi();
    fake.streets = STREETS;
    const view = await renderPage(fake, emptyDraft('delivery', 'customer'), 'online');
    fireEvent.change(screen.getByRole('combobox', { name: 'Straße' }), {
      target: { value: 'Linden' },
    });
    await advance(STREET_DELAY_MS * 2);
    expect(liveTexts().some((text) => text.includes('2 Vorschläge'))).toBe(true);
    expect(fake.streetCalls).toHaveLength(1);

    const stop = recordAnnouncements();
    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(STREET_DELAY_MS * 2);
    const said = stop();

    expect(screen.getAllByRole('option', { name: /Linden/ })).toHaveLength(2);
    expect(said.filter((text) => /Vorschl/.test(text))).toEqual([]);
  });

  it('Straßenvorschläge: sagen nach der Rückkehr „Keine Vorschläge“ nicht noch einmal an', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, emptyDraft('delivery', 'customer'), 'online');
    fireEvent.change(screen.getByRole('combobox', { name: 'Straße' }), {
      target: { value: 'Linden' },
    });
    await advance(STREET_DELAY_MS * 2);
    expect(liveTexts().some((text) => text.includes('Keine Vorschläge.'))).toBe(true);

    const stop = recordAnnouncements();
    await view.setConnection('offline');
    await view.setConnection('online');
    await advance(STREET_DELAY_MS * 2);
    const said = stop();

    expect(said.filter((text) => /Vorschl/.test(text))).toEqual([]);
  });

  it('Straßenvorschläge: sagen nach der Rückkehr einen neu getippten Anfang wie gewohnt an', async () => {
    const fake = fakeApi();
    fake.streets = STREETS;
    const view = await renderPage(fake, emptyDraft('delivery', 'customer'), 'online');
    const box = screen.getByRole('combobox', { name: 'Straße' });
    fireEvent.change(box, { target: { value: 'Linden' } });
    await advance(STREET_DELAY_MS * 2);
    await view.setConnection('offline');
    await view.setConnection('online');

    const stop = recordAnnouncements();
    fake.streets = STREETS.slice(0, 1);
    fireEvent.change(box, { target: { value: 'Lindenw' } });
    await advance(STREET_DELAY_MS * 2);
    const said = stop();

    expect(said.filter((text) => /Vorschl/.test(text))).toEqual(['1 Vorschlag']);
  });

  it('Karte: sagt beim Wechsel nach offline nichts, wenn sie schon vorher gescheitert ist', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'online');
    expect(liveTexts().some((text) => /ließ sich nicht laden/.test(text))).toBe(true);

    const stop = recordAnnouncements();
    await view.setConnection('offline');

    expect(stop()).toEqual([]);
  });

  it('Karte und Ortsliste: nach der Rückkehr nicht neu geladen, wenn sie geladen sind', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, deliveryDraft(), 'offline');

    await view.setConnection('online');
    await advance(DELAY_MS * 3);

    expect(fake.menuCalls()).toBe(1);
    expect(fake.placesCalls()).toBe(1);
  });
});

// --- Fokus beim Wechsel nach offline ----------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Fokus, wenn ein Knopf verschwindet', () => {
  it('„Summe erneut berechnen“: der Fokus geht auf die Überschrift des Zettels', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    const again = screen.getByRole('button', { name: 'Summe erneut berechnen' });
    again.focus();

    await view.setConnection('offline');

    expect(screen.queryByRole('button', { name: 'Summe erneut berechnen' })).toBeNull();
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.tagName).toBe('H2');
    expect(ticket().contains(document.activeElement)).toBe(true);
  });

  it('„Erneut suchen“: der Fokus geht ins Suchfeld', async () => {
    const fake = fakeApi();
    fake.failing.search = true;
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'online');
    const box = screen.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
    fireEvent.change(box, { target: { value: 'Funghi' } });
    await advance(SEARCH_DELAY_MS * 2);
    screen.getByRole('button', { name: 'Erneut suchen' }).focus();

    await view.setConnection('offline');

    expect(screen.queryByRole('button', { name: 'Erneut suchen' })).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('„Karte neu laden“ in den Suchtreffern: der Fokus geht ins Suchfeld', async () => {
    const fake = fakeApi();
    fake.failing.menu = true;
    fake.hits = [
      { item_id: FUNGHI_ID, name: 'Pizza Funghi (erfunden)', item_number: '23', available: true },
    ];
    const view = await renderPage(fake, emptyDraft('pickup', 'items'), 'online');
    const box = screen.getByRole('searchbox', { name: /^Artikel · Nummer oder Name/ });
    fireEvent.change(box, { target: { value: '23' } });
    await advance(SEARCH_DELAY_MS * 2);
    screen.getByRole('button', { name: 'Karte neu laden' }).focus();

    await view.setConnection('offline');

    expect(screen.queryByRole('button', { name: 'Karte neu laden' })).toBeNull();
    expect(document.activeElement).toBe(box);
  });

  it('holt den Fokus nicht zurück, wenn er schon vorher ins Leere ging (kein veraltetes Ziel)', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    const again = screen.getByRole('button', { name: 'Summe erneut berechnen' });
    again.focus();
    again.blur();
    await advance();
    expect(document.activeElement).toBe(document.body);

    await view.setConnection('offline');

    expect(screen.queryByRole('button', { name: 'Summe erneut berechnen' })).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  it('holt den Fokus nach einer Behandlung nicht ein zweites Mal', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    screen.getByRole('button', { name: 'Summe erneut berechnen' }).focus();
    await view.setConnection('offline');
    const heading = document.activeElement;
    expect(heading?.tagName).toBe('H2');
    if (heading instanceof HTMLElement) heading.blur();
    await advance();

    await view.setConnection('online');
    await view.setConnection('offline');

    expect(document.activeElement).toBe(document.body);
  });

  it('„Zonen neu laden“: der Fokus geht auf die Ortswahl', async () => {
    const fake = fakeApi();
    fake.failing.places = true;
    const view = await renderPage(fake, deliveryDraft(), 'online');
    screen.getByRole('button', { name: 'Zonen neu laden' }).focus();

    await view.setConnection('offline');

    expect(screen.queryByRole('button', { name: 'Zonen neu laden' })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Zone' }));
  });
});

// --- Nach der Rückkehr -----------------------------------------------------------------------------

describe('NewOrderPage nach der Rückkehr: Hinweis zur Störung am Knopf', () => {
  it('hängt „Während der Störung offen …“ an „Bestellung anlegen“, solange er steht', async () => {
    const view = await renderPage(fakeApi(), readyPickup(), 'offline', true);

    await view.setConnection('online');
    await advance(DELAY_MS);

    expect(screen.getByText(OPEN_DURING_OUTAGE)).toBeDefined();
    expect(describedText(createButton())).toContain(OPEN_DURING_OUTAGE);

    await view.setConnection('online', false);
    expect(describedText(createButton())).not.toContain(OPEN_DURING_OUTAGE);
  });

  it('hängt „Verbindung wieder da …“ an „Erneut versuchen“', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    await view.setConnection('offline', true);

    await view.setConnection('online');

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(screen.getByText(BACK_ONLINE_LOCKED)).toBeDefined();
    expect(describedText(retry)).toContain(BACK_ONLINE_LOCKED);
  });
});

describe('NewOrderPage: während der Störung angelegt', () => {
  function createdDraft(): OrderDraft {
    const sent = submitDraft(readyPickup(), null);
    if (!sent.ok) throw new Error(`test setup: ${sent.reason}`);
    return applySendOutcome(sent.draft, sent.body, {
      status: 'created',
      orderId: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000db',
      orderNumber: '0079',
    });
  }

  it('sagt an der Bestätigung, dass kein Papierzettel zusätzlich weitergegeben wird', async () => {
    await renderPage(fakeApi(), createdDraft(), 'online', true);

    expect(screen.getByRole('heading', { name: /Bestellung 0079 angelegt/ })).toBeDefined();
    expect(screen.getByText(CREATED_DURING_OUTAGE)).toBeDefined();
  });

  it('hängt den Hinweis per aria-describedby an die Überschrift der Bestätigung', async () => {
    await renderPage(fakeApi(), createdDraft(), 'online', true);

    const heading = screen.getByRole('heading', { name: /Bestellung 0079 angelegt/ });
    expect(describedText(heading)).toContain(CREATED_DURING_OUTAGE);
  });

  it('hängt ohne Störung nichts an die Überschrift', async () => {
    await renderPage(fakeApi(), createdDraft(), 'online', false);

    const heading = screen.getByRole('heading', { name: /Bestellung 0079 angelegt/ });
    expect(heading.hasAttribute('aria-describedby')).toBe(false);
  });

  it('sagt das nicht bei einer Anlage ohne Störung', async () => {
    await renderPage(fakeApi(), createdDraft(), 'online', false);

    expect(screen.getByRole('heading', { name: /Bestellung 0079 angelegt/ })).toBeDefined();
    expect(screen.queryByText(CREATED_DURING_OUTAGE)).toBeNull();
  });
});

// --- Entwurf bleibt änderbar -----------------------------------------------------------------------

describe('NewOrderPage ohne Verbindung: Entwurf zum Abschreiben', () => {
  it('lässt Kundenangaben offline ändern', async () => {
    await renderPage(fakeApi(), readyPickup(), 'offline');
    expect(offlineNote()).toBeDefined();

    fireEvent.change(nameBox(), { target: { value: 'Testkunde Papier (erfunden)' } });
    await advance();

    expect(nameBox().value).toBe('Testkunde Papier (erfunden)');
    expect(nameBox().readOnly).toBe(false);
  });
});

// --- Netzabbruch während des Anlegens --------------------------------------------------------------

describe('NewOrderPage: Netzabbruch während des Anlegens', () => {
  it('bleibt nach unklarem Ausgang gesperrt; offline ist „Erneut versuchen“ gesperrt und schickt nichts', async () => {
    const pending = deferred<CreateOrderOutcome>();
    const fake = fakeApi({ create: () => pending.promise });
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);

    fireEvent.click(createButton());
    await advance();
    await view.setConnection('offline');
    await act(async () => {
      pending.resolve({ status: 'unclear' });
      await vi.advanceTimersByTimeAsync(0);
    });

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(nameBox().readOnly).toBe(true);
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.hasAttribute('disabled')).toBe(false);

    fireEvent.click(retry);
    await advance(DELAY_MS);
    expect(fake.createCalls).toHaveLength(1);
  });

  it('schickt nach der Rückkehr nicht von selbst; „Erneut versuchen“ schickt denselben Body', async () => {
    const fake = fakeApi({
      create: (call) =>
        call === 1
          ? { status: 'unclear' }
          : {
              status: 'created',
              orderId: '0e5e0e5e-0e5e-4e5e-8e5e-0000000000da',
              orderNumber: '0078',
            },
    });
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    await view.setConnection('offline');
    expect(
      screen.getByRole('button', { name: 'Erneut versuchen' }).getAttribute('aria-disabled'),
    ).toBe('true');

    await view.setConnection('online');
    await advance(60_000);

    expect(fake.createCalls).toHaveLength(1);
    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retry.getAttribute('aria-disabled')).not.toBe('true');

    fireEvent.click(retry);
    await advance();
    expect(fake.createCalls).toHaveLength(2);
    expect(fake.createCalls[1]).toStrictEqual(fake.createCalls[0]);
  });
  it('sperrt „Erneut versuchen“ während der Prüfung mit Grund und schickt nichts', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();
    expect(fake.createCalls).toHaveLength(1);

    await view.setConnection('checking');

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retry.getAttribute('aria-disabled')).toBe('true');
    expect(retry.hasAttribute('disabled')).toBe(false);
    expect(describedText(retry)).toContain(CHECKING_REASON);
    expect(queryOfflineNote()).toBeNull();
    retry.focus();
    expect(document.activeElement).toBe(retry);

    fireEvent.click(retry);
    await advance(DELAY_MS);
    expect(fake.createCalls).toHaveLength(1);
  });

  it('nennt offline an „Erneut versuchen“ den Offline-Grund', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    fireEvent.click(createButton());
    await advance();

    await view.setConnection('offline');

    expect(describedText(screen.getByRole('button', { name: 'Erneut versuchen' }))).toContain(
      OFFLINE_REASON,
    );
  });
});

// --- Summe während der Prüfung der Verbindung -------------------------------------------------------

// Scheitert die Vorschau ohne Netz, prüft die Hülle zuerst (`checking`) und sagt danach den Ausfall an
// (ADR 0045). Die Seite sagt bis dahin nichts zur gescheiterten Summe: der Satz wäre vor der Ansage der
// Hülle irreführend. Erst wenn die Verbindung als da gilt, stimmt er und wird gesagt.
const SUM_FAILED = /Summe gerade nicht verfügbar/;

function sumFailures(said: readonly string[]): string[] {
  return said.filter((text) => SUM_FAILED.test(text));
}

describe('NewOrderPage: Summe während der Prüfung der Verbindung', () => {
  it('sagt eine gescheiterte Summe online an (unverändert)', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    await renderPage(fake, readyPickup(), 'online');

    const stop = recordAnnouncements();
    await advance(DELAY_MS);
    const said = stop();

    expect(fake.previewCalls).toHaveLength(1);
    expect(sumFailures(said)).toHaveLength(1);
  });

  it('sagt während der Prüfung nichts zur gescheiterten Summe', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, readyPickup(), 'online');

    const stop = recordAnnouncements();
    await view.setConnection('checking');
    await advance(DELAY_MS);
    const said = stop();

    expect(fake.previewCalls).toHaveLength(1);
    expect(sumFailures(said)).toEqual([]);
    expect(liveTexts().some((text) => SUM_FAILED.test(text))).toBe(false);
  });

  for (const outcome of ['offline', 'degraded'] as const) {
    it(`bleibt still zur Summe, wenn die Prüfung mit ${outcome} endet`, async () => {
      const fake = fakeApi();
      fake.failing.preview = true;
      const view = await renderPage(fake, readyPickup(), 'online');

      const stop = recordAnnouncements();
      await view.setConnection('checking');
      await advance(DELAY_MS);
      await view.setConnection(outcome);
      await advance(DELAY_MS);
      const said = stop();

      expect(sumFailures(said)).toEqual([]);
      expect(liveTexts().some((text) => SUM_FAILED.test(text))).toBe(false);
    });
  }

  it('sagt die gescheiterte Summe genau einmal an, wenn die Prüfung mit online endet', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, readyPickup(), 'online');

    const stopChecking = recordAnnouncements();
    await view.setConnection('checking');
    await advance(DELAY_MS);
    const saidChecking = stopChecking();

    const stopOnline = recordAnnouncements();
    await view.setConnection('online');
    await advance(DELAY_MS * 3);
    const saidOnline = stopOnline();

    expect(sumFailures(saidChecking)).toEqual([]);
    expect(sumFailures(saidOnline)).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Summe erneut berechnen' })).toBeDefined();
  });
});

// --- Sperrhinweis beim Einhängen ---------------------------------------------------------------------

// Ein schon gesperrter Entwurf (Wechsel zurück auf ihn, Seite neu geöffnet) zeigt den Hinweis zur Sperre
// sichtbar, aber nicht in einer Ansage-Region: er würde sonst beim Einhängen sofort vorgelesen. Die
// Alarm-Region bleibt leer stehen, damit ein späterer neuer Stand angesagt wird (ADR 0043).
const UNCLEAR_TITLE = 'Unklar, ob die Bestellung angelegt ist';
const SESSION_EXPIRED_TITLE = 'Nicht angelegt, bitte erneut senden';
const REPLAY_REJECTED_DETAIL = /Der Server lehnt die Wiederholung ab/;
const LIVE_SELECTOR = '[aria-live], [role="status"], [role="alert"]';

function lockedDraft(outcome: CreateOrderOutcome, carriedFrom: string | null = null): OrderDraft {
  const sent = submitDraft(readyPickup(), null);
  if (!sent.ok) throw new Error(`test setup: ${sent.reason}`);
  const locked = applySendOutcome(sent.draft, sent.body, outcome);
  return carriedFrom === null ? locked : { ...locked, carriedFrom };
}

function inLiveRegion(el: Element): boolean {
  return el.closest(LIVE_SELECTOR) !== null;
}

// Titel des Sperrhinweises, nur sichtbar außerhalb jeder Ansage-Region.
function visibleLockTitle(title: string | RegExp): HTMLElement {
  return screen.getByText(title, {
    ignore: '[aria-live] *, [role="status"] *, [role="alert"] *, script, style',
  });
}

function ticketAlert(): HTMLElement {
  return within(ticket()).getByRole('alert');
}

describe('NewOrderPage: Sperrhinweis beim Einhängen', () => {
  for (const [outcome, title] of [
    [{ status: 'unclear' }, UNCLEAR_TITLE],
    [{ status: 'session_expired' }, SESSION_EXPIRED_TITLE],
  ] as const) {
    it(`zeigt den Hinweis eines schon gesperrten Entwurfs sichtbar, aber nicht in einer Ansage-Region (${outcome.status})`, async () => {
      await renderPage(fakeApi(), lockedDraft(outcome), 'online');

      const titleEl = visibleLockTitle(title);
      expect(inLiveRegion(titleEl)).toBe(false);
      expect(liveTexts().some((text) => text.includes(title))).toBe(false);
      for (const name of ['Erneut versuchen', 'Übersicht öffnen', 'Eingabe verwerfen']) {
        expect(inLiveRegion(screen.getByRole('button', { name }))).toBe(false);
      }
    });
  }

  it('zeigt auch den Hinweis eines gesperrten Entwurfs vom Vortag nicht in einer Ansage-Region', async () => {
    await renderPage(fakeApi(), lockedDraft({ status: 'unclear' }, '2026-10-06'), 'online');

    const titleEl = visibleLockTitle(/^Bestellung vom .+ ungeklärt$/);
    expect(inLiveRegion(titleEl)).toBe(false);
    expect(liveTexts().some((text) => /ungeklärt/.test(text))).toBe(false);
    expect(inLiveRegion(screen.getByRole('button', { name: 'Übersicht öffnen' }))).toBe(false);
  });

  it('lässt die Alarm-Region beim Einhängen leer stehen', async () => {
    await renderPage(fakeApi(), lockedDraft({ status: 'unclear' }), 'online');

    expect(ticketAlert().textContent ?? '').toBe('');
  });

  it('lässt den Hinweis beim Einhängen bedienbar: „Erneut versuchen“ schickt genau einmal', async () => {
    const fake = fakeApi();
    await renderPage(fake, lockedDraft({ status: 'unclear' }), 'online');

    const retry = screen.getByRole('button', { name: 'Erneut versuchen' });
    expect(retry.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(retry);
    await advance();

    expect(fake.createCalls).toHaveLength(1);
  });

  it('lässt den Hinweis beim Einhängen bedienbar: „Eingabe verwerfen“ fragt nach', async () => {
    await renderPage(fakeApi(), lockedDraft({ status: 'unclear' }), 'online');

    fireEvent.click(screen.getByRole('button', { name: 'Eingabe verwerfen' }));
    await advance();

    expect(screen.getByRole('dialog')).toBeDefined();
  });

  it('sagt einen neuen Stand nach dem Einhängen an: Wiederholung abgelehnt', async () => {
    const fake = fakeApi({ create: () => ({ status: 'rejected', error: 'closed', paths: [] }) });
    await renderPage(fake, lockedDraft({ status: 'unclear' }), 'online');

    const stop = recordAnnouncements();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();
    const said = stop();

    expect(fake.createCalls).toHaveLength(1);
    expect(ticketAlert().textContent ?? '').toMatch(REPLAY_REJECTED_DETAIL);
    expect(said.some((text) => REPLAY_REJECTED_DETAIL.test(text))).toBe(true);
  });

  it('sagt eine Sperre an, die bei eingehängter Seite entsteht', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);
    expect(ticketAlert().textContent ?? '').toBe('');

    const stop = recordAnnouncements();
    fireEvent.click(createButton());
    await advance();
    const said = stop();

    expect(fake.createCalls).toHaveLength(1);
    expect(ticketAlert().textContent ?? '').toContain(UNCLEAR_TITLE);
    expect(said.some((text) => text.includes(UNCLEAR_TITLE))).toBe(true);
  });
});

describe('NewOrderPage: gesperrter Entwurf beim Wechsel der Verbindung', () => {
  for (const mounted of ['beim Einhängen gesperrt', 'bei eingehängter Seite gesperrt'] as const) {
    it(`sagt den Grund an „Erneut versuchen“ beim Wechsel nicht selbst an (${mounted})`, async () => {
      const fake = fakeApi();
      const view =
        mounted === 'beim Einhängen gesperrt'
          ? await renderPage(fake, lockedDraft({ status: 'unclear' }), 'online')
          : await renderPage(fake, readyPickup(), 'online');
      if (mounted === 'bei eingehängter Seite gesperrt') {
        await advance(DELAY_MS);
        fireEvent.click(createButton());
        await advance();
      }

      const stop = recordAnnouncements();
      await view.setConnection('checking');
      expect(describedText(screen.getByRole('button', { name: 'Erneut versuchen' }))).toContain(
        CHECKING_REASON,
      );
      await view.setConnection('offline');
      expect(describedText(screen.getByRole('button', { name: 'Erneut versuchen' }))).toContain(
        OFFLINE_REASON,
      );
      await view.setConnection('degraded');
      await view.setConnection('online');
      await advance(DELAY_MS * 3);
      const said = stop();

      expect(
        said.filter(
          (text) =>
            text.includes(CHECKING_REASON) ||
            text.includes(OFFLINE_REASON) ||
            text.includes(DEGRADED_REASON) ||
            text.includes(UNCLEAR_TITLE),
        ),
      ).toEqual([]);
    });
  }

  it('nennt den Grund beim Tipp auf das gesperrte „Erneut versuchen“ (unverändert)', async () => {
    const fake = fakeApi();
    const view = await renderPage(fake, lockedDraft({ status: 'unclear' }), 'online');
    await view.setConnection('offline');

    const stop = recordAnnouncements();
    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));
    await advance();
    const said = stop();

    expect(fake.createCalls).toEqual([]);
    expect(said.filter((text) => text.includes(OFFLINE_REASON))).toHaveLength(1);
  });
});
// --- Lieferung: Satz zum Stand während der Prüfung der Verbindung ------------------------------------

// Wie bei der Summe (ADR 0045): Bei Lieferung mit Ort sagt die Seite statt der Summe den einen Satz
// zum Stand an. Scheitert die Vorschau, während die Verbindung geprüft wird, bleibt auch er still; erst
// wenn die Prüfung mit online endet, stimmt er und wird gesagt.
function deliveryWithPlace(): OrderDraft {
  const place = PLACES[0];
  if (place === undefined) throw new Error('test setup: kein Ort');
  return ok(setPlace(deliveryDraft(), place));
}

describe('NewOrderPage: Lieferung, Satz zum Stand während der Prüfung der Verbindung', () => {
  it('sagt eine gescheiterte Vorschau bei Lieferung mit Ort online an (unverändert)', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    await renderPage(fake, deliveryWithPlace(), 'online');

    const stop = recordAnnouncements();
    await advance(DELAY_MS);
    const said = stop();

    expect(fake.previewCalls).toHaveLength(1);
    expect(sumFailures(said)).toHaveLength(1);
  });

  it('sagt während der Prüfung nichts zur gescheiterten Vorschau', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, deliveryWithPlace(), 'online');

    const stop = recordAnnouncements();
    await view.setConnection('checking');
    await advance(DELAY_MS);
    const said = stop();

    expect(fake.previewCalls).toHaveLength(1);
    expect(sumFailures(said)).toEqual([]);
    expect(liveTexts().some((text) => SUM_FAILED.test(text))).toBe(false);
  });

  for (const outcome of ['offline', 'degraded'] as const) {
    it(`bleibt still zur Vorschau, wenn die Prüfung mit ${outcome} endet`, async () => {
      const fake = fakeApi();
      fake.failing.preview = true;
      const view = await renderPage(fake, deliveryWithPlace(), 'online');

      const stop = recordAnnouncements();
      await view.setConnection('checking');
      await advance(DELAY_MS);
      await view.setConnection(outcome);
      await advance(DELAY_MS);
      const said = stop();

      expect(sumFailures(said)).toEqual([]);
      expect(liveTexts().some((text) => SUM_FAILED.test(text))).toBe(false);
    });
  }

  it('sagt die gescheiterte Vorschau genau einmal an, wenn die Prüfung mit online endet', async () => {
    const fake = fakeApi();
    fake.failing.preview = true;
    const view = await renderPage(fake, deliveryWithPlace(), 'online');

    const stopChecking = recordAnnouncements();
    await view.setConnection('checking');
    await advance(DELAY_MS);
    const saidChecking = stopChecking();

    const stopOnline = recordAnnouncements();
    await view.setConnection('online');
    await advance(DELAY_MS * 3);
    const saidOnline = stopOnline();

    expect(sumFailures(saidChecking)).toEqual([]);
    expect(sumFailures(saidOnline)).toHaveLength(1);
  });
});

// --- Fokus beim Öffnen über die Hülle ----------------------------------------------------------------

// Über „… öffnen“ der Hülle geöffnet (`focusNotice`): Der Hinweis zur Sperre steht beim Einhängen nicht in
// einer Ansage-Region. Damit ein Vorleser den Grund hört, landet der Fokus auf einem Element, dessen Text
// den Titel der Sperre enthält — nicht bloß auf einem Knopf, dessen Name den Grund nicht nennt.
function renderOpened(
  fake: FakeApi,
  draft: OrderDraft,
  onNoticeFocused: () => void = () => undefined,
): Promise<void> {
  render(
    <DraftHolder
      api={fake.api}
      initialDraft={draft}
      connection="online"
      openDuringOutage={false}
      focusNotice
      onNoticeFocused={onNoticeFocused}
    />,
  );
  return advance();
}

// Was ein Vorleser am fokussierten Element hört: Name (Text, aria-label, aria-labelledby) und
// Beschreibung.
function focusedSpokenText(): string {
  const el = document.activeElement;
  if (!(el instanceof HTMLElement) || el === document.body) return '';
  const labelledBy = (el.getAttribute('aria-labelledby') ?? '')
    .split(/\s+/)
    .filter((id) => id !== '')
    .map((id) => document.getElementById(id)?.textContent ?? '')
    .join(' ');
  return [
    el.textContent ?? '',
    el.getAttribute('aria-label') ?? '',
    labelledBy,
    describedText(el),
  ].join(' ');
}

describe('NewOrderPage: Fokus beim Öffnen eines gesperrten Entwurfs über die Hülle', () => {
  for (const [outcome, title] of [
    [{ status: 'unclear' }, UNCLEAR_TITLE],
    [{ status: 'session_expired' }, SESSION_EXPIRED_TITLE],
  ] as const) {
    it(`setzt den Fokus auf ein Element, das den Titel der Sperre nennt (${outcome.status})`, async () => {
      const focused = vi.fn();
      await renderOpened(fakeApi(), lockedDraft(outcome), focused);

      expect(ticket().contains(document.activeElement)).toBe(true);
      expect(focusedSpokenText()).toContain(title);
      expect(focused).toHaveBeenCalledTimes(1);
    });
  }

  it('setzt den Fokus auch bei einem Entwurf vom Vortag auf ein Element, das den Titel nennt', async () => {
    await renderOpened(fakeApi(), lockedDraft({ status: 'unclear' }, '2026-10-06'));

    expect(ticket().contains(document.activeElement)).toBe(true);
    expect(focusedSpokenText()).toMatch(/Bestellung vom .+ ungeklärt/);
  });

  it('setzt den Fokus bei einer Sperre, die bei eingehängter Seite entsteht, auf „Erneut versuchen“ (unverändert)', async () => {
    const fake = fakeApi();
    await renderPage(fake, readyPickup(), 'online');
    await advance(DELAY_MS);

    fireEvent.click(createButton());
    await advance();

    expect(fake.createCalls).toHaveLength(1);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Erneut versuchen' }));
  });
});
