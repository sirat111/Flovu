import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OpenOrderListItem, OpenOrdersResponse, OrderListView } from '@fluvo/schemas';
import type {
  GetOrderDetailResult,
  ListOrdersResult,
  OrderCommandResult,
  OrdersApi,
} from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OrdersView } from './OrdersView';

// Scheitert das Neuladen einer schon geladenen Übersicht (Knopf oder Rückkehr in den Tab), bleibt die
// Liste stehen (ADR 0013: im Ausfall wird mit dem letzten Stand weitergearbeitet). Der Hinweis ist
// derselbe Baustein mit demselben Wortlaut wie auf der Seite „Heute“: Titel „<Fehlerart> — Stand von
// HH:MM“ (Zeit des letzten erfolgreichen Ladens in der Zeitzone des Restaurants, Uhr hereingereicht),
// darunter „Die Liste ließ sich nicht neu laden; angezeigt ist der letzte Stand.“ Er steht und wird
// angesagt nur, solange die Verbindung online ist: prüft die App gerade, ist sie offline oder der Server
// gestört, sagt die Hülle das Nötige (ADR 0045), die Seite nicht noch einmal. Offline oder gestört
// vergisst den Fehlschlag. Angesagt wird höflich (`role="status"`), je Fehlschlag einmal. Der Fokus
// bleibt, wo er war; nur das erste Laden ohne Liste zeigt die Fehlerfläche. Erfundene Testdaten.

const BUSINESS_DAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const DETAIL = 'Die Liste ließ sich nicht neu laden; angezeigt ist der letzte Stand.';
const FAILURE_HEADING = /Keine Verbindung\.|zu lange gedauert\.|schiefgelaufen\./;
const DELIVERIES = /^Lieferungen/;
// Jede Spur eines Hinweises zum gescheiterten Neuladen, auch in früherem Wortlaut.
const ANY_RELOAD_NOTE = /Stand von|nicht neu laden|Neu laden gescheitert|letzte geladene Stand/;

// 16:05 UTC = 18:05 Europe/Berlin.
const FIRST_LOAD = new Date('2026-10-06T16:05:00.000Z');
let clock = FIRST_LOAD;
const now = (): Date => clock;

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0d3d0d3d-0d3d-4d3d-8d3d-${String(idCounter).padStart(12, '0')}`;
}

function delivery(orderNumber: string): OpenOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'delivery',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: BUSINESS_DAY,
    received_at: '2026-10-06T16:00:00.000Z',
    contact_name: 'Erika Beispiel (erfunden)',
    total_cents: 2340,
    delivery_address: {
      street: 'Musterweg',
      house_number: '12',
      city_district: 'Beispielstadt-Mitte',
    },
  };
}

function openList(orders: readonly OpenOrderListItem[]): ListOrdersResult {
  const list: OpenOrdersResponse = { orders: [...orders], incomplete: [], truncated: false };
  return { status: 'ok', view: 'open', list };
}

// Antworten der offenen Liste der Reihe nach; die letzte gilt für alle weiteren Abrufe. Die erledigte
// Liste (nur für die Zahl im Fuß) antwortet leer und zählt nicht in `views`.
function makeApi(...answers: ListOrdersResult[]): {
  readonly api: OrdersApi;
  readonly views: OrderListView[];
} {
  const views: OrderListView[] = [];
  const api: OrdersApi = {
    async listOrders(view: OrderListView) {
      if (view === 'done') {
        return {
          status: 'ok',
          view: 'done',
          list: { orders: [], incomplete: [], truncated: false },
        };
      }
      views.push(view);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
    async advanceOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async cancelOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async acknowledgeOrder(): Promise<OrderCommandResult> {
      return { status: 'error' };
    },
    async getOrderDetail(): Promise<GetOrderDetailResult> {
      return { status: 'not_found' };
    },
  };
  return { api, views };
}

interface ViewOpts {
  readonly connection?: ConnectionStatus;
  readonly onSessionExpired?: () => void;
  readonly onCoverChange?: (covered: boolean) => void;
}

function view(api: OrdersApi, opts: ViewOpts = {}) {
  return (
    <OrdersView
      api={api}
      timezone={TIMEZONE}
      businessDay={BUSINESS_DAY}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
      now={now}
      {...(opts.onCoverChange !== undefined ? { onCoverChange: opts.onCoverChange } : {})}
      {...(opts.connection !== undefined ? { connection: opts.connection } : {})}
    />
  );
}

function deliveriesText(): string {
  return screen.getByRole('region', { name: DELIVERIES }).textContent ?? '';
}

function reloadButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Neu laden' });
}

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => visibility,
  });
}

afterEach(() => {
  setVisibility('visible');
  clock = FIRST_LOAD;
});

const LIVE = '[aria-live], [role="status"], [role="alert"]';

// Der sichtbare Hinweis zum gescheiterten Neuladen: Baustein `note note--error` mit Titel in `<b>`.
function staleNote(): { readonly title: string; readonly text: string } | null {
  const notes = [...document.querySelectorAll('.note.note--error')].filter(
    (el) =>
      el.closest('.visually-hidden') === null &&
      / — Stand von /.test(el.querySelector('b')?.textContent ?? ''),
  );
  // Nur die Anzahl, kein Inhalt.
  expect(notes.length).toBeLessThanOrEqual(1);
  const [note] = notes;
  if (note === undefined) return null;
  return {
    title: (note.querySelector('b')?.textContent ?? '').trim(),
    text: (note.textContent ?? '').trim(),
  };
}

// Sichtbarer Text auf der Seite, der nach einem Hinweis zum gescheiterten Neuladen aussieht.
function anyReloadNoteText(): string[] {
  return [...document.body.querySelectorAll('*')]
    .filter((el) => el.children.length === 0 && ANY_RELOAD_NOTE.test(el.textContent ?? ''))
    .map((el) => el.textContent ?? '');
}

function liveTexts(): string[] {
  return [...document.querySelectorAll(LIVE)].map((el) => el.textContent ?? '');
}

// Zeichnet jede neue Ansage auf: Text, der in eine Live-Region kommt, und Live-Regionen, die mit Text
// eingehängt werden. Liefert beim Beenden die Texte samt Rolle der Region.
function recordAnnouncements(): () => { readonly text: string; readonly role: string | null }[] {
  const said: { text: string; role: string | null }[] = [];
  const push = (region: Element, text: string) => {
    if (text.trim() !== '') said.push({ text, role: region.getAttribute('role') });
  };
  const collect = (records: MutationRecord[]) => {
    for (const record of records) {
      if (record.type === 'characterData') {
        const region = record.target.parentElement?.closest(LIVE) ?? null;
        if (region !== null) push(region, record.target.textContent ?? '');
        continue;
      }
      for (const node of record.addedNodes) {
        const element = node instanceof Element ? node : node.parentElement;
        const inside = element?.closest(LIVE) ?? null;
        if (inside !== null) {
          push(inside, node.textContent ?? '');
        } else if (node instanceof Element) {
          for (const region of node.querySelectorAll(LIVE)) push(region, region.textContent ?? '');
        }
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

function announcedWith<T extends { readonly text: string }>(
  said: readonly T[],
  part: string | RegExp,
): T[] {
  return said.filter((entry) =>
    typeof part === 'string' ? entry.text.includes(part) : part.test(entry.text),
  );
}

// Lässt die Antwort des Abrufs durchlaufen (Mikrotasks und einen Makrotask), ohne feste Wartezeit.
async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function loaded(): Promise<void> {
  await screen.findByRole('heading', { level: 2, name: DELIVERIES });
  await settle();
}

// Neu laden antippen und warten, bis die Antwort verarbeitet ist.
async function reloadByHand(views: readonly OrderListView[]): Promise<void> {
  const before = views.length;
  fireEvent.click(reloadButton());
  await waitFor(() => expect(views).toHaveLength(before + 1));
  await settle();
}

describe('OrdersView: Neuladen einer geladenen Liste scheitert (online)', () => {
  const cases: readonly [ListOrdersResult, string][] = [
    [{ status: 'network' }, 'Keine Verbindung — Stand von 18:05'],
    [{ status: 'timeout' }, 'Das hat zu lange gedauert — Stand von 18:05'],
    [{ status: 'error' }, 'Neu laden fehlgeschlagen — Stand von 18:05'],
  ];

  for (const [failure, title] of cases) {
    it(`lässt bei ${failure.status} die Liste stehen und zeigt „${title}“`, async () => {
      const { api, views } = makeApi(openList([delivery('8101')]), failure);
      render(view(api));
      await loaded();
      // Der Fehlschlag kommt später; der Hinweis nennt die Zeit des letzten erfolgreichen Ladens.
      clock = new Date('2026-10-06T16:20:00.000Z');

      await reloadByHand(views);

      expect(screen.queryByRole('heading', { name: FAILURE_HEADING })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(deliveriesText()).toContain('8101');
      expect(reloadButton().getAttribute('aria-busy')).toBe('false');
      const note = staleNote();
      expect(note?.title).toBe(title);
      expect(note?.text).toContain(DETAIL);
    });
  }

  it('zeigt den Hinweis auch beim Neuladen nach Rückkehr in den Tab', async () => {
    const { api, views } = makeApi(openList([delivery('8102')]), { status: 'network' });
    render(view(api));
    await loaded();

    setVisibility('visible');
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(views).toHaveLength(2));
    await settle();

    expect(screen.queryByRole('heading', { name: FAILURE_HEADING })).toBeNull();
    expect(deliveriesText()).toContain('8102');
    expect(staleNote()?.title).toBe('Keine Verbindung — Stand von 18:05');
  });

  it('nennt die Zeit des letzten erfolgreichen Ladens, nicht die des ersten', async () => {
    const { api, views } = makeApi(openList([delivery('8103')]), openList([delivery('8104')]), {
      status: 'timeout',
    });
    render(view(api));
    await loaded();
    clock = new Date('2026-10-06T16:30:00.000Z'); // 18:30
    await reloadByHand(views);
    clock = new Date('2026-10-06T16:45:00.000Z');

    await reloadByHand(views);

    expect(staleNote()?.title).toBe('Das hat zu lange gedauert — Stand von 18:30');
    expect(deliveriesText()).toContain('8104');
  });

  it('sagt den Hinweis einmal höflich an und wiederholt ihn bei anderen Neuzeichnungen nicht', async () => {
    const { api, views } = makeApi(openList([delivery('8105')]), { status: 'network' });
    const { rerender } = render(view(api));
    await loaded();
    const stop = recordAnnouncements();

    await reloadByHand(views);
    // Neuzeichnen ohne neuen Stand: andere Rückrufe von der Hülle, gleiche Verbindung.
    rerender(view(api, { onSessionExpired: () => undefined, onCoverChange: () => undefined }));
    rerender(view(api, { connection: 'online', onCoverChange: () => undefined }));
    await settle();

    const said = announcedWith(stop(), 'Keine Verbindung — Stand von 18:05');
    expect(said).toHaveLength(1);
    expect(said[0]?.role).toBe('status');
    const inAlert = [...document.querySelectorAll('[role="alert"]')].filter((el) =>
      /Stand von/.test(el.textContent ?? ''),
    );
    expect(inAlert).toHaveLength(0);
  });

  it('sagt jeden weiteren Fehlschlag erneut an', async () => {
    const { api, views } = makeApi(openList([delivery('8106')]), { status: 'network' });
    render(view(api));
    await loaded();
    const stop = recordAnnouncements();

    await reloadByHand(views);
    await reloadByHand(views);

    const said = announcedWith(stop(), 'Keine Verbindung — Stand von 18:05');
    expect(said).toHaveLength(2);
    expect(said.every((entry) => entry.role === 'status')).toBe(true);
  });

  it('lässt den Fokus auf „Neu laden“, statt ihn auf eine Fehlerüberschrift zu setzen', async () => {
    const { api, views } = makeApi(openList([delivery('8107')]), { status: 'timeout' });
    render(view(api));
    await loaded();
    reloadButton().focus();

    await reloadByHand(views);

    expect(document.activeElement?.textContent).toBe('Neu laden');
    expect(document.activeElement).toBe(reloadButton());
    expect(staleNote()).not.toBeNull();
  });

  it('nimmt den Hinweis nach einem späteren erfolgreichen Neuladen weg und zeigt die neue Liste', async () => {
    const { api, views } = makeApi(
      openList([delivery('8108')]),
      { status: 'network' },
      openList([delivery('8109')]),
    );
    render(view(api));
    await loaded();
    await reloadByHand(views);
    expect(staleNote()).not.toBeNull();

    await reloadByHand(views);

    expect(deliveriesText()).toContain('8109');
    expect(deliveriesText()).not.toContain('8108');
    expect(staleNote()).toBeNull();
    expect(anyReloadNoteText()).toEqual([]);
  });
});

describe('OrdersView: Hinweis zum Neuladen und Verbindung', () => {
  const notOnline: readonly ConnectionStatus[] = ['checking', 'offline', 'degraded'];

  for (const connection of notOnline) {
    it(`zeigt bei ${connection} nach gescheitertem Neuladen keinen Hinweis und sagt nichts an`, async () => {
      const { api, views } = makeApi(openList([delivery('8110')]), { status: 'network' });
      render(view(api, { connection }));
      await loaded();
      const stop = recordAnnouncements();

      await reloadByHand(views);

      expect(deliveriesText()).toContain('8110');
      expect(screen.queryByRole('heading', { name: FAILURE_HEADING })).toBeNull();
      expect(reloadButton().getAttribute('aria-busy')).toBe('false');
      expect(staleNote()).toBeNull();
      expect(anyReloadNoteText()).toEqual([]);
      expect(announcedWith(stop(), ANY_RELOAD_NOTE)).toEqual([]);
      expect(liveTexts().filter((text) => ANY_RELOAD_NOTE.test(text))).toEqual([]);
    });
  }

  // Wie auf „Heute“: die Liste ist nach der Rückkehr noch der alte Stand, also steht der Hinweis wieder.
  const outages: readonly ConnectionStatus[] = ['offline', 'degraded'];
  for (const connection of outages) {
    it(`zeigt den Fehlschlag nach ${connection} zurück online wieder, ohne neu zu laden`, async () => {
      const { api, views } = makeApi(openList([delivery('8111')]), { status: 'network' });
      const { rerender } = render(view(api, { connection: 'online' }));
      await loaded();
      await reloadByHand(views);
      expect(staleNote()).not.toBeNull();
      const callsBefore = views.length;

      rerender(view(api, { connection }));
      expect(staleNote()).toBeNull();
      expect(anyReloadNoteText()).toEqual([]);

      rerender(view(api, { connection: 'checking' }));
      rerender(view(api, { connection: 'online' }));
      await settle();

      expect(staleNote()?.title).toBe('Keine Verbindung — Stand von 18:05');
      expect(views.length).toBe(callsBefore);
      expect(deliveriesText()).toContain('8111');
    });
  }

  it('nimmt den Hinweis nach der Rückkehr erst mit einem gelungenen Neuladen weg', async () => {
    const { api, views } = makeApi(
      openList([delivery('8112')]),
      { status: 'timeout' },
      openList([delivery('8112')]),
    );
    const { rerender } = render(view(api, { connection: 'online' }));
    await loaded();
    await reloadByHand(views);
    rerender(view(api, { connection: 'offline' }));
    rerender(view(api, { connection: 'online' }));
    expect(staleNote()?.title).toBe('Das hat zu lange gedauert — Stand von 18:05');

    await reloadByHand(views);

    expect(staleNote()).toBeNull();
  });

  it('zeigt einen Fehlschlag während der Prüfung, sobald sie online endet, und sagt ihn einmal an', async () => {
    const { api, views } = makeApi(openList([delivery('8113')]), { status: 'network' });
    const { rerender } = render(view(api, { connection: 'checking' }));
    await loaded();
    await reloadByHand(views);
    expect(staleNote()).toBeNull();
    const stop = recordAnnouncements();

    rerender(view(api, { connection: 'online' }));
    await settle();
    rerender(view(api, { connection: 'online', onCoverChange: () => undefined }));
    await settle();

    expect(staleNote()?.title).toBe('Keine Verbindung — Stand von 18:05');
    const said = announcedWith(stop(), 'Keine Verbindung — Stand von 18:05');
    expect(said).toHaveLength(1);
    expect(said[0]?.role).toBe('status');
  });

  it('blendet einen Fehlschlag während der Prüfung aus und zeigt ihn danach online wieder', async () => {
    const { api, views } = makeApi(openList([delivery('8114')]), { status: 'error' });
    const { rerender } = render(view(api, { connection: 'online' }));
    await loaded();
    await reloadByHand(views);
    expect(staleNote()).not.toBeNull();

    rerender(view(api, { connection: 'checking' }));
    expect(staleNote()).toBeNull();
    expect(anyReloadNoteText()).toEqual([]);

    rerender(view(api, { connection: 'online' }));
    expect(staleNote()?.title).toBe('Neu laden fehlgeschlagen — Stand von 18:05');
  });
});

describe('OrdersView: bleibt beim Laden wie bisher', () => {
  it('meldet eine abgelaufene Sitzung beim Neuladen nach oben', async () => {
    const onSessionExpired = vi.fn();
    const { api, views } = makeApi(openList([delivery('8115')]), { status: 'session_expired' });
    render(view(api, { onSessionExpired }));
    await loaded();

    await reloadByHand(views);

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('zeigt beim ersten Laden ohne Liste weiter die Fehlerfläche mit Fokus auf ihrer Überschrift', async () => {
    const { api } = makeApi({ status: 'network' });
    render(view(api));

    const heading = await screen.findByRole('heading', { name: /Keine Verbindung/ });
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(staleNote()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(screen.queryByRole('region', { name: DELIVERIES })).toBeNull();
  });
});
