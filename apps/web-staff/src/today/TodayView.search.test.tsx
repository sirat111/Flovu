import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DayOrdersResponseSchema,
  PhoneSuffixSearchResponseSchema,
  type DayOrderListItem,
  type IncompleteOrderListItem,
  type OrderListAddress,
  type OrderStatus,
  type OrderType,
} from '@fluvo/schemas';
import type {
  DayOrdersApi,
  DaySearchApi,
  ListDayOrdersResult,
  PhoneSuffixSearchResult,
} from '../api/orders';
import { TodayView } from './TodayView';

// Suche der Seite „Heute“ (Prototyp annahme-heute): ein Suchfeld über der Liste. Nummer, Name und
// Adresszeile werden sofort in der App über die geladene Tagesliste gesucht — ohne Server, also auch
// ohne Verbindung. Ein Begriff aus mindestens 3 Ziffern sucht zusätzlich nach 300 ms Ruhe das Ende der
// Rufnummer am Server (POST, Begriff nur im Body); die Antwort trägt nur IDs, die mit der Liste
// geschnitten und zu den lokalen Treffern genommen werden. Nur die jüngste Antwort zählt. Die Adresse
// der Seite ändert sich nie, und der Begriff erscheint nie in der Konsole (Regel 8). Erfundene
// Testdaten.

const TODAY = '2026-10-06';
const SEARCH_LABEL = 'Suchen';
const SEARCH_SCOPE = 'Nummer, Name, Straße oder Ende der Rufnummer';
const NO_HIT_HINT = 'Nummer, Name, Straße oder die letzten Ziffern der Rufnummer versuchen.';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0c1c0c1c-0c1c-4c1c-8c1c-${String(idCounter).padStart(12, '0')}`;
}

function endOf(status: OrderStatus): Pick<DayOrderListItem, 'ended_at' | 'reason_code'> {
  if (status === 'received') return { ended_at: null, reason_code: null };
  const ended_at = '2026-10-06T17:00:00.000Z';
  if (status === 'cancelled') return { ended_at, reason_code: 'kunde_abgesagt' };
  if (status === 'ended_unpaid') return { ended_at, reason_code: 'nicht_abgeholt' };
  return { ended_at, reason_code: null };
}

function order(
  orderNumber: string,
  status: OrderStatus,
  orderType: OrderType,
  contactName: string | null,
  address: OrderListAddress | null = null,
): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: orderType,
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: contactName,
    total_cents: 1000,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: address,
    status,
    ...endOf(status),
  };
}

// Neueste zuerst. „muster“ trifft 5105 (Name) und 5104 (Straße); „erika“ nur 5106.
const O5106 = order('5106', 'received', 'delivery', 'Erika Beispiel (erfunden)', {
  street: 'Hauptstraße (erfunden)',
  house_number: '5',
  city_district: 'Nordviertel (erfunden)',
});
const O5105 = order('5105', 'cancelled', 'pickup', 'Max Muster (erfunden)');
const O5104 = order('5104', 'delivered', 'delivery', 'Büro Testfirma (erfunden)', {
  street: 'Musterweg (erfunden)',
  house_number: '12',
  city_district: null,
});
const O5103 = order('5103', 'handed_over', 'takeaway', null);
const O5102 = order('5102', 'received', 'pickup', 'Lena Probe (erfunden)');
const ORDERS = [O5106, O5105, O5104, O5103, O5102];

const INCOMPLETE: IncompleteOrderListItem = {
  id: '0c1c0c1c-0c1c-4c1c-8c1c-0000000f5150',
  order_number: '5150',
  business_date: TODAY,
  problem: 'delivery_without_address',
};

// Eine ID, die in keiner Liste steht (anderer Tag oder schon verschwunden).
const UNKNOWN_ID = '0c1c0c1c-0c1c-4c1c-8c1c-0000000fffff';

function dayList(
  orders: readonly DayOrderListItem[] = ORDERS,
  opts: {
    readonly truncated?: boolean;
    readonly incomplete?: readonly IncompleteOrderListItem[];
  } = {},
): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [...(opts.incomplete ?? [])],
    truncated: opts.truncated ?? false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
}

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abrufe.
function dayApi(...answers: ListDayOrdersResult[]): DayOrdersApi {
  return {
    async listDayOrders() {
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
  };
}

function hits(ids: readonly string[], truncated = false): PhoneSuffixSearchResult {
  return {
    status: 'ok',
    result: PhoneSuffixSearchResponseSchema.parse({ order_ids: [...ids], truncated }),
  };
}

function makeSearchApi(
  respond: (suffix: string) => PhoneSuffixSearchResult | Promise<PhoneSuffixSearchResult>,
): { readonly api: DaySearchApi; readonly calls: string[] } {
  const calls: string[] = [];
  const api: DaySearchApi = {
    async searchOrdersByPhoneSuffix(suffix) {
      calls.push(suffix);
      return respond(suffix);
    },
  };
  return { api, calls };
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

interface RenderOpts {
  readonly day?: DayOrdersApi;
  readonly search?: DaySearchApi;
  readonly onSessionExpired?: () => void;
}

function renderToday(opts: RenderOpts = {}): void {
  render(
    <TodayView
      api={opts.day ?? dayApi(dayList())}
      searchApi={opts.search ?? makeSearchApi(() => hits([])).api}
      timezone="Europe/Berlin"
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

function searchbox(): HTMLInputElement {
  const field = screen.getByRole('searchbox', { name: SEARCH_LABEL });
  if (!(field instanceof HTMLInputElement)) throw new Error('Suchfeld ist kein <input>');
  return field;
}

function typeQuery(value: string): void {
  fireEvent.change(searchbox(), { target: { value } });
}

function shownNumbers(): string[] {
  const tbl = screen.queryByRole('table');
  if (tbl === null) return [];
  return within(tbl)
    .getAllByRole('rowheader')
    .map((th) => (th.textContent ?? '').trim().slice(0, 4));
}

function statusGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Nach Stand filtern' });
}

function typeGroup(): HTMLElement {
  return screen.getByRole('group', { name: 'Bestellart' });
}

function clearButton(): HTMLElement | null {
  return screen.queryByRole('button', { name: 'Suche leeren' });
}

// Texte aller Live-Regionen (role="status" oder aria-live).
function liveTexts(): string[] {
  return Array.from(document.querySelectorAll('[role="status"], [aria-live]')).map((el) =>
    (el.textContent ?? '').trim(),
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('TodayView: Suchfeld', () => {
  it('zeigt ein Suchfeld mit sichtbarer Beschriftung wie im Prototyp', async () => {
    renderToday();
    await screen.findByRole('table');

    const field = searchbox();
    expect(field.type).toBe('search');
    expect(field.value).toBe('');
    const label = document.querySelector(`label[for="${field.id}"]`);
    expect(field.id).not.toBe('');
    expect(label?.textContent?.trim()).toBe(SEARCH_LABEL);
  });

  it('nennt kurz im Feld, was durchsucht wird, und Vorlesern den ganzen Umfang als Beschreibung', async () => {
    renderToday();
    await screen.findByRole('table');

    const field = searchbox();
    expect(field.placeholder).toBe('Nummer, Name, Straße, Rufnummer');
    expect(field.getAttribute('aria-describedby')).not.toBeNull();
    expect(document.getElementById(field.getAttribute('aria-describedby') ?? '')?.textContent).toBe(
      SEARCH_SCOPE,
    );
  });

  it('bietet „Suchen“ auf der Bildschirmtastatur an, ohne Autovervollständigen und Rechtschreibprüfung', async () => {
    renderToday();
    await screen.findByRole('table');

    const field = searchbox();
    expect(field.getAttribute('enterkeyhint')).toBe('search');
    expect(field.getAttribute('autocomplete')).toBe('off');
    expect(field.getAttribute('spellcheck')).toBe('false');
  });

  it('zeigt „Suche leeren“ erst, wenn etwas im Feld steht', async () => {
    renderToday();
    await screen.findByRole('table');
    expect(clearButton()).toBeNull();

    typeQuery('muster');

    const clear = clearButton();
    expect(clear?.tagName).toBe('BUTTON');
    expect(clear?.getAttribute('type')).toBe('button');
  });
});

describe('TodayView: lokale Suche über die Tagesliste', () => {
  it('filtert sofort nach dem Namen, ohne Server', async () => {
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await screen.findByRole('table');

    typeQuery('erika');

    expect(shownNumbers()).toEqual(['5106']);
    expect(search.calls).toEqual([]);
  });

  it('findet Name und Straße zugleich (Teilstring, ohne Groß/Klein)', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('MUSTER');

    expect(shownNumbers()).toEqual(['5105', '5104']);
  });

  it('findet „strasse“ in „Hauptstraße“ und den Ortsteil', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('hauptstrasse');
    expect(shownNumbers()).toEqual(['5106']);

    typeQuery('nordviertel');
    expect(shownNumbers()).toEqual(['5106']);
  });

  it('findet einen Teil der Nummer sofort; zwei Ziffern fragen den Server nicht', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('04');

    expect(shownNumbers()).toEqual(['5104']);
    await advance(1000);
    expect(search.calls).toEqual([]);
  });

  it('behauptet bei nicht anzeigbaren Bestellungen nicht „Keine Bestellung zu …“, auch nicht in der Ansage', async () => {
    renderToday({ day: dayApi(dayList(ORDERS, { incomplete: [INCOMPLETE] })) });
    await screen.findByRole('table');

    typeQuery('xyzname');

    const text =
      'Keine angezeigte Bestellung zu „xyzname“. Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.';
    expect(await screen.findByText(text)).toBeDefined();
    expect(screen.queryByText(/^Keine Bestellung zu/)).toBeNull();
    await waitFor(() =>
      expect(liveTexts()).toContain(
        '0 Bestellungen. Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.',
      ),
    );
  });

  it('zeigt bei keinem Treffer „Keine Bestellung zu „…““ mit Hinweis statt einer leeren Tabelle', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('  xyz  ');

    expect(screen.queryByRole('table')).toBeNull();
    expect(screen.getByText(/Keine Bestellung zu „xyz“\./)).toBeDefined();
    expect(screen.getByText(new RegExp(NO_HIT_HINT.replace(/[.]/g, '\\.')))).toBeDefined();
    expect(screen.queryByText('Keine Bestellung mit diesem Filter.')).toBeNull();
  });

  it('lässt die Anzahlen der Stand-Filter der Suche folgen', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('muster');

    expect(
      within(statusGroup()).getByRole('button', { name: 'Alle, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Storniert, 1 Bestellung' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Erledigt, 1 Bestellung' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Offen, 0 Bestellungen' }),
    ).toBeDefined();
  });

  it('wirkt zusammen mit Stand- und Art-Filter', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('muster');
    fireEvent.click(within(typeGroup()).getByRole('button', { name: 'Lieferung' }));
    expect(shownNumbers()).toEqual(['5104']);
    expect(within(statusGroup()).getByRole('button', { name: 'Alle, 1 Bestellung' })).toBeDefined();

    fireEvent.click(within(typeGroup()).getByRole('button', { name: 'Alle Bestellarten' }));
    fireEvent.click(within(statusGroup()).getByRole('button', { name: /^Storniert, / }));
    expect(shownNumbers()).toEqual(['5105']);
  });

  it('sagt die Trefferzahl in der Live-Region an', async () => {
    renderToday();
    await screen.findByRole('table');

    typeQuery('erika');
    await waitFor(() => expect(liveTexts()).toContain('1 Bestellung'));

    typeQuery('muster');
    await waitFor(() => expect(liveTexts()).toContain('2 Bestellungen'));

    typeQuery('xyz');
    await waitFor(() => expect(liveTexts()).toContain('0 Bestellungen'));
  });

  it('sagt bei einem Treffer auf eine unvollständige Bestellung, dass sie nicht angezeigt werden kann', async () => {
    renderToday({ day: dayApi(dayList(ORDERS, { incomplete: [INCOMPLETE] })) });
    await screen.findByRole('table');

    typeQuery('15');

    expect(
      await screen.findByText(
        'Zu „15“ gibt es eine Bestellung, die nicht angezeigt werden kann – Inhaber verständigen.',
      ),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toContain('5150');
  });
});

describe('TodayView: Feld bleibt stehen', () => {
  it('behält Element, Fokus und Wert beim Tippen', async () => {
    renderToday();
    await screen.findByRole('table');
    const field = searchbox();
    field.focus();

    typeQuery('e');
    typeQuery('er');
    typeQuery('erika');

    expect(searchbox()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('erika');
  });

  it('behält Fokus und Wert, während die Liste neu geladen und gezeichnet wird, und sucht in der neuen Liste', async () => {
    const newer = order('5107', 'received', 'pickup', 'Erika Neu (erfunden)');
    renderToday({ day: dayApi(dayList(), dayList([newer, ...ORDERS])) });
    await screen.findByRole('table');
    const field = searchbox();
    field.focus();
    typeQuery('erika');
    expect(shownNumbers()).toEqual(['5106']);

    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(shownNumbers()).toEqual(['5107', '5106']));
    expect(searchbox()).toBe(field);
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('erika');
  });
});

describe('TodayView: Suche leeren', () => {
  it('„Suche leeren“ zeigt die ganze Liste, setzt den Fokus ins Feld und sagt „Suche geleert“ an', async () => {
    renderToday();
    await screen.findByRole('table');
    typeQuery('erika');
    expect(shownNumbers()).toEqual(['5106']);

    const clear = clearButton();
    if (clear === null) throw new Error('Knopf „Suche leeren“ fehlt');
    clear.focus();
    fireEvent.click(clear);

    expect(searchbox().value).toBe('');
    expect(document.activeElement).toBe(searchbox());
    expect(shownNumbers()).toEqual(['5106', '5105', '5104', '5103', '5102']);
    expect(clearButton()).toBeNull();
    await waitFor(() => expect(liveTexts()).toContain('Suche geleert'));
  });

  it('leert die Suche auch mit Escape im Feld', async () => {
    renderToday();
    await screen.findByRole('table');
    searchbox().focus();
    typeQuery('muster');

    fireEvent.keyDown(searchbox(), { key: 'Escape' });

    expect(searchbox().value).toBe('');
    expect(document.activeElement).toBe(searchbox());
    expect(shownNumbers()).toHaveLength(5);
    await waitFor(() => expect(liveTexts()).toContain('Suche geleert'));
  });

  it('zeigt nach dem Leeren den Filter-Hinweis statt „Keine Bestellung zu …“', async () => {
    renderToday();
    await screen.findByRole('table');
    fireEvent.click(within(statusGroup()).getByRole('button', { name: /^Offen, / }));
    fireEvent.click(within(typeGroup()).getByRole('button', { name: 'Mitnehmen' }));
    typeQuery('xyz');
    expect(screen.getByText(/Keine Bestellung zu „xyz“/)).toBeDefined();

    const clear = clearButton();
    if (clear === null) throw new Error('Knopf „Suche leeren“ fehlt');
    fireEvent.click(clear);

    expect(screen.queryByText(/Keine Bestellung zu/)).toBeNull();
    expect(screen.getByText('Keine Bestellung mit diesem Filter.')).toBeDefined();
  });
});

describe('TodayView: Ende der Rufnummer am Server', () => {
  it('fragt bei 3 Ziffern erst nach 300 ms Ruhe genau einmal, mit der Ziffernfolge', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('7 7 7');
    await advance(299);
    expect(search.calls).toEqual([]);

    await advance(1);
    expect(search.calls).toEqual(['777']);

    await advance(5000);
    expect(search.calls).toEqual(['777']);
  });

  it('fragt nicht bei weniger als 3 Ziffern, bei Buchstaben oder einem Namen', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await advance();

    for (const query of ['77', '77a', 'Musterweg 12', 'erika']) {
      typeQuery(query);
      await advance(1000);
    }

    expect(search.calls).toEqual([]);
  });

  it('entprellt schnelles Tippen: „07“, „074“, „0745“ ergeben eine Anfrage mit „0745“', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('07');
    await advance(100);
    typeQuery('074');
    await advance(100);
    typeQuery('0745');
    await advance(299);
    expect(search.calls).toEqual([]);

    await advance(1);
    expect(search.calls).toEqual(['0745']);
  });

  it('stellt bei leerem Begriff keine Anfrage, auch wenn vorher Ziffern standen', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(100);
    typeQuery('');
    await advance(1000);

    expect(search.calls).toEqual([]);
    expect(shownNumbers()).toHaveLength(5);
  });

  it('zeigt die Server-Treffer, geschnitten mit der Liste', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([O5103.id, UNKNOWN_ID]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);

    expect(shownNumbers()).toEqual(['5103']);
    expect(screen.getByRole('table').textContent ?? '').not.toContain(UNKNOWN_ID);
  });

  it('nimmt lokale Treffer und Server-Treffer zusammen', async () => {
    vi.useFakeTimers();
    // „105“ steht in der Nummer 5105 und trifft am Server das Rufnummern-Ende von 5102.
    const search = makeSearchApi(() => hits([O5102.id]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('105');
    expect(shownNumbers()).toEqual(['5105']);

    await advance(300);
    expect(search.calls).toEqual(['105']);
    expect(shownNumbers()).toEqual(['5105', '5102']);
  });

  it('sagt „Keine Bestellung zu …“ nicht, solange die Antwort des Servers aussteht', async () => {
    vi.useFakeTimers();
    const pending = deferred<PhoneSuffixSearchResult>();
    const search = makeSearchApi(() => pending.promise);
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);
    expect(search.calls).toEqual(['777']);
    expect(screen.queryByText(/Keine Bestellung zu/)).toBeNull();

    pending.resolve(hits([]));
    await advance();
    expect(screen.getByText(/Keine Bestellung zu „777“/)).toBeDefined();
  });

  it('lässt nur die jüngste Antwort gelten, auch wenn die ältere später kommt', async () => {
    vi.useFakeTimers();
    const answers = [deferred<PhoneSuffixSearchResult>(), deferred<PhoneSuffixSearchResult>()];
    let next = 0;
    const search = makeSearchApi(() => {
      const answer = answers[next];
      next += 1;
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer.promise;
    });
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);
    typeQuery('7778');
    await advance(300);
    expect(search.calls).toEqual(['777', '7778']);

    answers[1]?.resolve(hits([O5102.id]));
    await advance();
    answers[0]?.resolve(hits([O5103.id]));
    await advance();

    expect(shownNumbers()).toEqual(['5102']);
  });

  it('verwirft eine Antwort, die nach dem Leeren der Suche kommt', async () => {
    vi.useFakeTimers();
    const pending = deferred<PhoneSuffixSearchResult>();
    const search = makeSearchApi(() => pending.promise);
    renderToday({ search: search.api, day: dayApi(dayList(ORDERS, { incomplete: [INCOMPLETE] })) });
    await advance();

    typeQuery('777');
    await advance(300);
    const clear = clearButton();
    if (clear === null) throw new Error('Knopf „Suche leeren“ fehlt');
    fireEvent.click(clear);

    pending.resolve(hits([O5103.id, INCOMPLETE.id], true));
    await advance();

    expect(shownNumbers()).toHaveLength(5);
    expect(screen.queryByText(/Treffer unter/)).toBeNull();
    expect(screen.queryByText(/Suche unvollständig/)).toBeNull();
  });

  it('lässt die Anzahlen der Filter den Server-Treffern folgen', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([O5103.id, O5104.id]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);

    expect(
      within(statusGroup()).getByRole('button', { name: 'Alle, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Erledigt, 2 Bestellungen' }),
    ).toBeDefined();
    expect(
      within(statusGroup()).getByRole('button', { name: 'Offen, 0 Bestellungen' }),
    ).toBeDefined();
  });

  it('sagt die Trefferzahl nach der Antwort des Servers an', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([O5103.id, O5102.id]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);
    await advance(1000);

    expect(liveTexts()).toContain('2 Bestellungen');
  });

  it('sagt bei einem Server-Treffer auf eine unvollständige Bestellung, dass sie nicht angezeigt werden kann, nicht „neuer als die Liste“', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([INCOMPLETE.id]));
    renderToday({ search: search.api, day: dayApi(dayList(ORDERS, { incomplete: [INCOMPLETE] })) });
    await advance();

    typeQuery('777');
    await advance(300);

    expect(
      screen.getByText(
        'Zu „777“ gibt es eine Bestellung, die nicht angezeigt werden kann – Inhaber verständigen.',
      ),
    ).toBeDefined();
    expect(document.body.textContent ?? '').not.toContain('5150');
    expect(screen.queryByText(/neuer als die Liste/)).toBeNull();
  });
});

describe('TodayView: gekürzte Liste und Suche', () => {
  it('meldet „Liste gekürzt — Suche unvollständig“, wenn der Server truncated meldet', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([O5103.id], true));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);

    expect(screen.getByText(/Liste gekürzt — Suche unvollständig/)).toBeDefined();
  });

  it('meldet es nicht, wenn weder Liste noch Server gekürzt sind', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => hits([O5103.id], false));
    renderToday({ search: search.api });
    await advance();

    typeQuery('777');
    await advance(300);

    expect(shownNumbers()).toEqual(['5103']);
    expect(screen.queryByText(/Suche unvollständig/)).toBeNull();
  });

  it('meldet es auch bei der Suche nach einem Namen, wenn die Tagesliste gekürzt ist', async () => {
    renderToday({ day: dayApi(dayList(ORDERS, { truncated: true })) });
    await screen.findByRole('table');
    expect(screen.queryByText(/Suche unvollständig/)).toBeNull();

    typeQuery('erika');

    expect(screen.getByText(/Liste gekürzt — Suche unvollständig/)).toBeDefined();
  });
});

describe('TodayView: Fehler beim Suchen', () => {
  it('zeigt ohne Verbindung einen Hinweis; die Liste und die lokalen Treffer bleiben', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => ({ status: 'network' }));
    renderToday({ search: search.api });
    await advance();

    typeQuery('105');
    await advance(300);

    expect(screen.getByText(/Keine Verbindung/)).toBeDefined();
    expect(screen.getByText(/Rufnummer nicht durchsucht/)).toBeDefined();
    expect(shownNumbers()).toEqual(['5105']);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    expect(screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeDefined();
  });

  it('zeigt beim Zeitlimit einen eigenen Hinweis; die Liste bleibt', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => ({ status: 'timeout' }));
    renderToday({ search: search.api });
    await advance();

    typeQuery('105');
    await advance(300);

    expect(screen.getByText(/zu lange gedauert/)).toBeDefined();
    expect(screen.getByText(/Rufnummer nicht durchsucht/)).toBeDefined();
    expect(shownNumbers()).toEqual(['5105']);
  });

  it('zeigt bei einem anderen Fehler einen Hinweis; die Liste bleibt', async () => {
    for (const status of ['error', 'bad_request'] as const) {
      vi.useFakeTimers();
      const search = makeSearchApi(() => ({ status }));
      const { unmount } = render(
        <TodayView
          api={dayApi(dayList())}
          searchApi={search.api}
          timezone="Europe/Berlin"
          onSessionExpired={() => undefined}
        />,
      );
      await advance();

      typeQuery('105');
      await advance(300);

      expect(screen.getByText(/Rufnummer nicht durchsucht/), status).toBeDefined();
      expect(shownNumbers(), status).toEqual(['5105']);
      unmount();
      vi.useRealTimers();
    }
  });

  it('nimmt den Hinweis zurück, sobald die Suche geleert ist', async () => {
    vi.useFakeTimers();
    const search = makeSearchApi(() => ({ status: 'network' }));
    renderToday({ search: search.api });
    await advance();
    typeQuery('105');
    await advance(300);
    expect(screen.getByText(/Rufnummer nicht durchsucht/)).toBeDefined();

    const clear = clearButton();
    if (clear === null) throw new Error('Knopf „Suche leeren“ fehlt');
    fireEvent.click(clear);
    await advance();

    expect(screen.queryByText(/Rufnummer nicht durchsucht/)).toBeNull();
  });

  it('meldet eine abgelaufene Sitzung genau einmal nach oben', async () => {
    vi.useFakeTimers();
    const onSessionExpired = vi.fn();
    const search = makeSearchApi(() => ({ status: 'session_expired' }));
    renderToday({ search: search.api, onSessionExpired });
    await advance();

    typeQuery('777');
    await advance(300);
    typeQuery('7778');
    await advance(300);

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });
});

describe('TodayView: Suchbegriff bleibt auf dem Gerät', () => {
  it('ändert die Adresse der Seite nie', async () => {
    vi.useFakeTimers();
    const before = window.location.href;
    const search = makeSearchApi(() => hits([O5103.id]));
    renderToday({ search: search.api });
    await advance();

    typeQuery('erika');
    await advance(300);
    typeQuery('23125 777');
    await advance(300);
    expect(search.calls).toEqual(['23125777']);
    const clear = clearButton();
    if (clear === null) throw new Error('Knopf „Suche leeren“ fehlt');
    fireEvent.click(clear);
    await advance();

    expect(window.location.href).toBe(before);
  });

  it('schreibt den Begriff nie in die Konsole, auch nicht bei Fehlern', async () => {
    vi.useFakeTimers();
    const methods = ['log', 'info', 'warn', 'error', 'debug', 'trace'] as const;
    const spies = methods.map((method) =>
      vi.spyOn(console, method).mockImplementation(() => undefined),
    );
    let answer = 0;
    const search = makeSearchApi(() => {
      answer += 1;
      return answer === 1 ? hits([O5103.id]) : { status: 'network' };
    });
    renderToday({ search: search.api });
    await advance();

    typeQuery('Erika');
    await advance(300);
    typeQuery('23125 777');
    await advance(300);
    typeQuery('23125 778');
    await advance(300);
    expect(search.calls).toEqual(['23125777', '23125778']);

    const logged = spies.flatMap((spy) => spy.mock.calls.flat().map(asText)).join('\n');
    expect(logged.toLowerCase()).not.toContain('erika');
    expect(logged).not.toContain('23125');
    expect(logged).not.toContain('777');
    expect(logged).not.toContain('778');
  });
});

// Konsolen-Argumente als Text, auch Objekte und Fehler — so fällt ein Begriff in einer Struktur auf.
function asText(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg instanceof Error) return `${arg.message}\n${arg.stack ?? ''}`;
  try {
    return JSON.stringify(arg) ?? String(arg);
  } catch {
    return String(arg);
  }
}
