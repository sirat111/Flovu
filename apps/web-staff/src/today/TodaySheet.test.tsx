import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  type OrderDetail,
  type OrderHistoryResponse,
} from '@fluvo/schemas';
import type { GetOrderDetailResult, GetOrderHistoryResult, TodaySheetApi } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { TodaySheet } from './TodaySheet';
import { POSITION_WITHOUT_REMOVALS } from '../new-order/preview-fixtures.test-support';

// Detailblatt der Seite „Heute“ (Prototyp annahme-heute, `sheetHtml`): modal, Überschrift „Bestellung
// <Nr>“, Stand mit Zeit und Grund, Verlauf (Uhrzeit in der Zeitzone des Restaurants, Text, Akteur-Art),
// Positionen, Summe, Kunde. Nur Lesen: eine offene Bestellung wird in der Übersicht bearbeitet, eine
// erledigte bekommt einen Hinweis ohne Aktion (für jede Rolle gleich). Detail und Verlauf werden getrennt
// geladen; scheitert nur der Verlauf, bleibt das Detail stehen und der Verlauf hat einen eigenen Hinweis
// mit „Erneut versuchen“. Eine abgelaufene Sitzung geht genau einmal nach oben. Erfundene Testdaten.

const TIMEZONE = 'Europe/Berlin';
const CANCELLED_ID = '0a0a0a0a-0a0a-4a0a-8a0a-00000000000a';
const OPEN_ID = '0a0a0a0a-0a0a-4a0a-8a0a-00000000000b';
const DELIVERED_ID = '0a0a0a0a-0a0a-4a0a-8a0a-00000000000c';

function detail(overrides: Partial<OrderDetail>): OrderDetail {
  // Die Testdaten müssen die Form haben, die der Server schicken darf.
  return OrderDetailSchema.parse({
    id: CANCELLED_ID,
    order_number: '3105',
    order_type: 'pickup',
    status: 'cancelled',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    is_test: true,
    confirmed_minutes: null,
    quoted_minutes: null,
    delivery_address_pending: false,
    current_revision: 1,
    business_date: '2026-10-06',
    received_at: '2026-10-06T15:40:00.000Z', // 17:40 Europe/Berlin
    due_at: null,
    subtotal_cents: 1250,
    total_cents: 1250,
    manual_total: null,
    combo_groups: [],
    positions: [
      {
        position_no: 1,
        quantity: 1,
        item_number: '17',
        item_name: 'Pizza Beispiel',
        variant_name: null,
        unit_price_cents: 1250,
        line_total_cents: 1250,
        options: [],
        ...POSITION_WITHOUT_REMOVALS,
        note: null,
      },
    ],
    customer: {
      contact_name: 'Max Muster (erfunden)',
      contact_phone: '+49 30 23125 105',
      note: null,
      address: null,
    },
    delivery: null,
    ended_at: '2026-10-06T15:55:00.000Z', // 17:55
    reason_code: 'kunde_abgesagt',
    ...overrides,
  });
}

const CANCELLED = detail({});
const OPEN = detail({
  id: OPEN_ID,
  order_number: '3106',
  status: 'received',
  ended_at: null,
  reason_code: null,
});
const DELIVERED = detail({
  id: DELIVERED_ID,
  order_number: '3104',
  order_type: 'delivery',
  status: 'delivered',
  ended_at: '2026-10-06T16:30:00.000Z',
  reason_code: null,
  subtotal_cents: 1250,
  total_cents: 1600,
  manual_total: null,
  delivery: { zone_name: 'Zone Mitte (erfunden)', fee_cents: 350 },
  customer: {
    contact_name: 'Büro Probe (erfunden)',
    contact_phone: '+49 30 23125 104',
    note: null,
    address: {
      street: 'Probeweg (erfunden)',
      house_number: '3',
      postal_code: '99901',
      city_district: null,
      floor: null,
    },
  },
});

function history(input: unknown): OrderHistoryResponse {
  return OrderHistoryResponseSchema.parse(input);
}

// In der Reihenfolge des Logs (`seq`), wie der Server sie schickt.
const CANCELLED_HISTORY = history({
  entries: [
    {
      type: 'order.created',
      occurred_at: '2026-10-06T15:40:00.000Z', // 17:40
      actor_kind: 'staff',
      reason_code: null,
      channel: 'manual',
      manual_total: false,
    },
    {
      type: 'order.amended',
      occurred_at: '2026-10-06T15:45:00.000Z', // 17:45
      actor_kind: 'staff',
      reason_code: null,
      revision: 2,
      manual_total_cleared: false,
    },
    {
      type: 'order.cancelled',
      occurred_at: '2026-10-06T15:55:00.000Z', // 17:55
      actor_kind: 'staff',
      reason_code: 'kunde_abgesagt',
    },
  ],
  omitted: 0,
});

const OPEN_HISTORY = history({
  entries: [
    {
      type: 'order.created',
      occurred_at: '2026-10-06T16:05:00.000Z', // 18:05
      actor_kind: 'voice',
      reason_code: null,
      channel: 'voice',
      manual_total: false,
    },
  ],
  omitted: 0,
});

type Answer<T> = T | Promise<T>;

interface Answers {
  readonly detail?: Answer<GetOrderDetailResult>[];
  readonly history?: Answer<GetOrderHistoryResult>[];
}

// Jede Folge gibt ihre Antworten der Reihe nach; die letzte gilt für alle weiteren Abrufe.
function take<T>(answers: Answer<T>[] | undefined, fallback: T): Answer<T> {
  if (answers === undefined || answers.length === 0) return fallback;
  if (answers.length > 1) {
    const first = answers.shift();
    if (first !== undefined) return first;
  }
  return answers[0] ?? fallback;
}

function makeApi(answers: Answers = {}, order: OrderDetail = CANCELLED) {
  const detailIds: string[] = [];
  const historyIds: string[] = [];
  const fallbackHistory = order.id === OPEN_ID ? OPEN_HISTORY : CANCELLED_HISTORY;
  const api: TodaySheetApi = {
    async getOrderDetail(id: string) {
      detailIds.push(id);
      return take(answers.detail, { status: 'ok', order });
    },
    async getOrderHistory(id: string) {
      historyIds.push(id);
      return take(answers.history, { status: 'ok', history: fallbackHistory });
    },
  };
  return { api, detailIds, historyIds };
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
  readonly order?: OrderDetail;
  readonly answers?: Answers;
  readonly orderNumber?: string | null;
  readonly onClose?: () => void;
  readonly onSessionExpired?: () => void;
  readonly onEditInOverview?: (id: string) => void;
  readonly timezone?: string;
}

function renderSheet(opts: RenderOpts = {}) {
  const order = opts.order ?? CANCELLED;
  const apis = makeApi(opts.answers, order);
  const utils = render(
    <TodaySheet
      api={apis.api}
      orderId={order.id}
      orderNumber={opts.orderNumber === undefined ? order.order_number : opts.orderNumber}
      timezone={opts.timezone ?? TIMEZONE}
      onClose={opts.onClose ?? (() => undefined)}
      onSessionExpired={opts.onSessionExpired ?? (() => undefined)}
      onEditInOverview={opts.onEditInOverview ?? (() => undefined)}
    />,
  );
  return { ...apis, ...utils };
}

async function loaded(order: OrderDetail = CANCELLED): Promise<HTMLElement> {
  const dialog = await screen.findByRole('dialog', { name: `Bestellung ${order.order_number}` });
  await within(dialog).findByRole('list', { name: 'Positionen' });
  return dialog;
}

function historyRegion(dialog: HTMLElement): HTMLElement {
  return within(dialog).getByRole('region', { name: 'Verlauf' });
}

async function historyItems(dialog: HTMLElement): Promise<string[]> {
  const region = historyRegion(dialog);
  await within(region).findAllByRole('listitem');
  return within(region)
    .getAllByRole('listitem')
    .map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim());
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('TodaySheet: Dialog', () => {
  it('ist ein modaler Dialog mit der Überschrift „Bestellung <Nr>“', async () => {
    renderSheet();

    const dialog = await loaded();

    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(
      within(dialog).getByRole('heading', { level: 2, name: 'Bestellung 3105' }),
    ).toBeDefined();
  });

  it('setzt den Fokus beim Öffnen auf die Überschrift', async () => {
    renderSheet();

    const dialog = await loaded();
    const heading = within(dialog).getByRole('heading', { name: 'Bestellung 3105' });

    await waitFor(() => expect(document.activeElement).toBe(heading));
  });

  it('nennt die Nummer aus dem Detail, wenn sie beim Öffnen noch nicht bekannt ist', async () => {
    renderSheet({ orderNumber: null });

    expect(await loaded()).toBeDefined();
  });

  it('schließt mit „Schließen“', async () => {
    const onClose = vi.fn();
    renderSheet({ onClose });

    const dialog = await loaded();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Schließen' }));

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('schließt mit Escape, auch wenn der Fokus in einem Knopf des Blatts steht', async () => {
    const onClose = vi.fn();
    renderSheet({ onClose });

    const dialog = await loaded();
    const close = within(dialog).getByRole('button', { name: 'Schließen' });
    close.focus();
    fireEvent.keyDown(close, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('schließt mit einem Tipp neben das Blatt (Schleier)', async () => {
    const onClose = vi.fn();
    renderSheet({ onClose });
    await loaded();

    const scrim = document.querySelector('.scrim:not([hidden])');
    if (!(scrim instanceof HTMLElement)) throw new Error('Schleier fehlt');
    expect(scrim.getAttribute('aria-hidden')).toBe('true');
    fireEvent.click(scrim);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lädt Detail und Verlauf genau dieser Bestellung', async () => {
    const { detailIds, historyIds } = renderSheet();
    await loaded();
    await historyItems(await loaded());

    expect(detailIds).toEqual([CANCELLED_ID]);
    expect(historyIds).toEqual([CANCELLED_ID]);
  });
});

describe('TodaySheet: Inhalt', () => {
  it('zeigt den Stand mit Endzeit und Grund als Text', async () => {
    renderSheet();

    const dialog = await loaded();
    const text = dialog.textContent ?? '';

    expect(text).toContain('Storniert');
    expect(text).toContain('17:55');
    expect(text).toContain('Kunde hat abgesagt');
    expect(text).not.toContain('kunde_abgesagt');
  });

  it('zeigt Positionen, Summe und Kunde aus dem Detail', async () => {
    renderSheet({ order: DELIVERED });

    const dialog = await loaded(DELIVERED);
    const lines = within(dialog).getByRole('list', { name: 'Positionen' });

    expect(lines.textContent ?? '').toContain('Pizza Beispiel');
    expect(dialog.textContent ?? '').toContain('Liefergebühr Zone Mitte (erfunden)');
    expect(dialog.textContent ?? '').toContain('Summe');
    expect(dialog.textContent ?? '').toMatch(/16,00\s€/);
    expect(dialog.textContent ?? '').toContain('Büro Probe (erfunden)');
    expect(dialog.textContent ?? '').toContain('Probeweg (erfunden) 3, 99901');
  });
});

describe('TodaySheet: Verlauf', () => {
  it('steht in einem Bereich „Verlauf“ als Liste in der Reihenfolge des Servers', async () => {
    renderSheet();

    const items = await historyItems(await loaded());

    expect(items).toHaveLength(3);
    expect(items[0]).toContain('Angelegt von Hand');
    expect(items[1]).toContain('Geändert (Fassung 2)');
    expect(items[2]).toContain('Storniert · Kunde hat abgesagt');
  });

  it('nennt je Eintrag die Uhrzeit in der Zeitzone des Restaurants und die Akteur-Art', async () => {
    renderSheet();

    const items = await historyItems(await loaded());

    expect(items[0]).toContain('17:40');
    expect(items[1]).toContain('17:45');
    expect(items[2]).toContain('17:55');
    for (const item of items) expect(item).toContain('Mitarbeiter');
  });

  it('rechnet die Uhrzeit des Verlaufs in der Zeitzone des Restaurants, nicht des Geräts', async () => {
    renderSheet({ timezone: 'Europe/London' });

    const items = await historyItems(await loaded());

    expect(items[0]).toContain('16:40');
    expect(items[2]).toContain('16:55');
  });

  it('nennt eine Bestellung über die KI mit Akteur „KI“', async () => {
    renderSheet({ order: OPEN });

    const items = await historyItems(await loaded(OPEN));

    expect(items).toHaveLength(1);
    expect(items[0]).toContain('18:05');
    expect(items[0]).toContain('Angelegt über die KI');
  });

  it('trägt die Uhrzeit als <time> mit dem Zeitpunkt des Ereignisses', async () => {
    renderSheet();

    const region = historyRegion(await loaded());
    await within(region).findAllByRole('listitem');
    const times = [...region.querySelectorAll('time')].map((t) => t.getAttribute('datetime'));

    expect(times).toEqual([
      '2026-10-06T15:40:00.000Z',
      '2026-10-06T15:45:00.000Z',
      '2026-10-06T15:55:00.000Z',
    ]);
  });

  it('nennt keine Codes, keine Person und keine Akteur-ID', async () => {
    renderSheet();

    const region = historyRegion(await loaded());
    await within(region).findAllByRole('listitem');
    const text = region.textContent ?? '';

    expect(text).not.toMatch(/order\.|_/);
    expect(text).not.toContain('user:');
  });

  it('rendert die Einträge ohne Warnung über fehlende Schlüssel', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    renderSheet();

    await historyItems(await loaded());

    const keyWarnings = errors.mock.calls.filter((call) =>
      call.some((part) => typeof part === 'string' && part.includes('unique "key"')),
    );
    expect(keyWarnings).toEqual([]);
  });

  it('zeigt einen Lade-Zustand für den Verlauf, während das Detail schon steht', async () => {
    const pending = deferred<GetOrderHistoryResult>();
    renderSheet({ answers: { history: [pending.promise] } });

    const dialog = await loaded();
    expect(within(historyRegion(dialog)).getByText(/Verlauf wird geladen/)).toBeDefined();
    expect(within(historyRegion(dialog)).queryAllByRole('listitem')).toHaveLength(0);

    await act(async () => {
      pending.resolve({ status: 'ok', history: CANCELLED_HISTORY });
      await pending.promise;
    });

    expect(within(historyRegion(dialog)).queryByText(/Verlauf wird geladen/)).toBeNull();
    expect(within(historyRegion(dialog)).getAllByRole('listitem')).toHaveLength(3);
  });

  it('sagt bei omitted > 0, dass der Verlauf unvollständig ist, mit der Zahl', async () => {
    renderSheet({
      answers: { history: [{ status: 'ok', history: { ...CANCELLED_HISTORY, omitted: 2 } }] },
    });

    const dialog = await loaded();
    await historyItems(dialog);

    expect(
      within(historyRegion(dialog)).getByText(
        /Verlauf unvollständig: 2 Einträge können nicht angezeigt werden/,
      ),
    ).toBeDefined();
    // Die vorhandenen Einträge bleiben sichtbar.
    expect(within(historyRegion(dialog)).getAllByRole('listitem')).toHaveLength(3);
  });

  it('sagt bei genau einem ausgelassenen Eintrag „1 Eintrag kann“', async () => {
    renderSheet({
      answers: { history: [{ status: 'ok', history: { ...CANCELLED_HISTORY, omitted: 1 } }] },
    });

    const dialog = await loaded();
    await historyItems(dialog);

    expect(
      within(historyRegion(dialog)).getByText(
        /Verlauf unvollständig: 1 Eintrag kann nicht angezeigt werden/,
      ),
    ).toBeDefined();
  });

  it('zeigt bei omitted = 0 keinen Hinweis auf einen unvollständigen Verlauf', async () => {
    renderSheet();

    const dialog = await loaded();
    await historyItems(dialog);

    expect(within(dialog).queryByText(/Verlauf unvollständig/)).toBeNull();
  });
});

describe('TodaySheet: Verlauf scheitert, Detail bleibt', () => {
  for (const status of ['network', 'timeout', 'error', 'not_found'] as const) {
    it(`zeigt bei ${status} einen eigenen Hinweis mit „Erneut versuchen“; Positionen bleiben`, async () => {
      renderSheet({ answers: { history: [{ status }] } });

      const dialog = await loaded();
      const region = historyRegion(dialog);

      expect(await within(region).findByText(/Verlauf ließ sich nicht laden/)).toBeDefined();
      expect(within(region).getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
      expect(within(dialog).getByRole('list', { name: 'Positionen' })).toBeDefined();
      expect(dialog.textContent ?? '').toContain('Storniert');
    });
  }

  it('nennt ohne Verbindung die Ursache im Hinweis', async () => {
    renderSheet({ answers: { history: [{ status: 'network' }] } });

    const region = historyRegion(await loaded());

    expect(await within(region).findByText(/Keine Verbindung/)).toBeDefined();
  });

  it('lädt mit „Erneut versuchen“ nur den Verlauf neu und zeigt ihn dann', async () => {
    const { historyIds, detailIds } = renderSheet({
      answers: { history: [{ status: 'network' }, { status: 'ok', history: CANCELLED_HISTORY }] },
    });

    const dialog = await loaded();
    const region = historyRegion(dialog);
    fireEvent.click(await within(region).findByRole('button', { name: 'Erneut versuchen' }));

    await waitFor(() => expect(within(region).getAllByRole('listitem')).toHaveLength(3));
    expect(within(region).queryByText(/Verlauf ließ sich nicht laden/)).toBeNull();
    expect(historyIds).toEqual([CANCELLED_ID, CANCELLED_ID]);
    expect(detailIds).toEqual([CANCELLED_ID]);
  });

  it('lässt den Fokus nach „Erneut versuchen“ im Blatt', async () => {
    const pending = deferred<GetOrderHistoryResult>();
    renderSheet({ answers: { history: [{ status: 'network' }, pending.promise] } });

    const dialog = await loaded();
    const retry = await within(historyRegion(dialog)).findByRole('button', {
      name: 'Erneut versuchen',
    });
    retry.focus();
    fireEvent.click(retry);

    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
  });
});

describe('TodaySheet: Detail scheitert', () => {
  it('zeigt ohne Verbindung die Fehlerfläche mit Überschrift und „Erneut versuchen“', async () => {
    renderSheet({ answers: { detail: [{ status: 'network' }] } });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });

    expect(
      await within(dialog).findByRole('heading', { level: 3, name: 'Keine Verbindung.' }),
    ).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(within(dialog).queryByRole('list', { name: 'Positionen' })).toBeNull();
  });

  it('lädt mit „Erneut versuchen“ das Detail neu', async () => {
    const { detailIds } = renderSheet({
      answers: { detail: [{ status: 'timeout' }, { status: 'ok', order: CANCELLED }] },
    });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    const errorHeading = await within(dialog).findByRole('heading', {
      level: 3,
      name: 'Das hat zu lange gedauert.',
    });
    const surface = errorHeading.closest('section');
    if (surface === null) throw new Error('Fehlerfläche ohne Abschnitt');
    fireEvent.click(within(surface).getByRole('button', { name: 'Erneut versuchen' }));

    expect(await within(dialog).findByRole('list', { name: 'Positionen' })).toBeDefined();
    expect(detailIds).toEqual([CANCELLED_ID, CANCELLED_ID]);
  });

  it('nennt eine nicht mehr vorhandene Bestellung', async () => {
    renderSheet({ answers: { detail: [{ status: 'not_found' }] } });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });

    expect(await within(dialog).findByText(/nicht mehr vorhanden/)).toBeDefined();
  });

  it('zeigt einen Lade-Zustand, solange das Detail aussteht', async () => {
    const pending = deferred<GetOrderDetailResult>();
    renderSheet({ answers: { detail: [pending.promise] } });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    expect(within(dialog).getByText(/Bestellung wird geladen/)).toBeDefined();

    await act(async () => {
      pending.resolve({ status: 'ok', order: CANCELLED });
      await pending.promise;
    });

    expect(await within(dialog).findByRole('list', { name: 'Positionen' })).toBeDefined();
    expect(within(dialog).queryByText(/Bestellung wird geladen/)).toBeNull();
  });

  it('lässt den Fokus im Blatt, wenn das Detail nach „Erneut versuchen“ im Verlauf als nicht vorhanden kommt', async () => {
    const detailAnswer = deferred<GetOrderDetailResult>();
    renderSheet({
      answers: { detail: [detailAnswer.promise], history: [{ status: 'network' }] },
    });
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    const heading = within(dialog).getByRole('heading', { level: 2, name: 'Bestellung 3105' });
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Erneut versuchen' }));
    expect(document.activeElement).toBe(within(dialog).getByRole('heading', { name: 'Verlauf' }));
    // Steht der Hinweis schon, wenn der Fokus wechselt, bricht der Fokuswechsel seine Ansage ab.
    const shownAtFocus: boolean[] = [];
    heading.addEventListener('focus', () => {
      shownAtFocus.push(/nicht mehr vorhanden/.test(dialog.textContent ?? ''));
    });

    await act(async () => {
      detailAnswer.resolve({ status: 'not_found' });
      await detailAnswer.promise;
    });
    // Der Hinweis steht in einer Status-Region des Blatts.
    await waitFor(() => {
      const region = within(dialog)
        .getAllByRole('status')
        .find((candidate) => /nicht mehr vorhanden/.test(candidate.textContent ?? ''));
      expect(region).toBeDefined();
    });

    expect(within(dialog).queryByRole('region', { name: 'Verlauf' })).toBeNull();
    expect(document.activeElement).toBe(heading);
    expect(shownAtFocus).toEqual([false]);
  });

  it('nimmt den Fokus nicht weg, wenn er beim Eintreffen von „nicht vorhanden“ im Blatt bleibt', async () => {
    const detailAnswer = deferred<GetOrderDetailResult>();
    renderSheet({ answers: { detail: [detailAnswer.promise] } });
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    const close = within(dialog).getByRole('button', { name: 'Schließen' });
    close.focus();

    await act(async () => {
      detailAnswer.resolve({ status: 'not_found' });
      await detailAnswer.promise;
    });

    expect(await within(dialog).findByText(/nicht mehr vorhanden/)).toBeDefined();
    expect(document.activeElement).toBe(close);
  });
});

describe('TodaySheet: Beschreibung des Dialogs für Vorleser', () => {
  it('beschreibt das Blatt beim Öffnen mit der Ladezeile, danach mit dem Stand', async () => {
    const pending = deferred<GetOrderDetailResult>();
    renderSheet({ answers: { detail: [pending.promise] } });

    expect(
      await screen.findByRole('dialog', { description: 'Bestellung wird geladen…' }),
    ).toBeDefined();

    await act(async () => {
      pending.resolve({ status: 'ok', order: CANCELLED });
      await pending.promise;
    });

    const dialog = await screen.findByRole('dialog', {
      description: /^Storniert Abholung · .*Eingang 17:40/,
    });
    expect(dialog.getAttribute('aria-describedby')).not.toBeNull();
    const description = document.getElementById(dialog.getAttribute('aria-describedby') ?? '');
    expect(description?.textContent ?? '').not.toMatch(/Max Muster|23125/);
  });

  it('beschreibt das Blatt nach „Erneut versuchen“ wieder mit der Ladezeile', async () => {
    const pending = deferred<GetOrderDetailResult>();
    renderSheet({ answers: { detail: [{ status: 'timeout' }, pending.promise] } });
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });

    fireEvent.click(await within(dialog).findByRole('button', { name: 'Erneut versuchen' }));

    expect(screen.getByRole('dialog', { description: 'Bestellung wird geladen…' })).toBe(dialog);
  });

  it.each([
    ['nicht vorhanden', { status: 'not_found' }],
    ['gescheitert', { status: 'network' }],
  ] as const)('hat keine Beschreibung, wenn das Detail %s ist', async (_label, answer) => {
    renderSheet({ answers: { detail: [answer] } });
    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    await waitFor(() => expect(within(dialog).queryByText('Bestellung wird geladen…')).toBeNull());

    expect(dialog.hasAttribute('aria-describedby')).toBe(false);
  });
});

describe('TodaySheet: abgelaufene Sitzung', () => {
  it('meldet 401 im Verlauf genau einmal nach oben', async () => {
    const onSessionExpired = vi.fn();
    renderSheet({ onSessionExpired, answers: { history: [{ status: 'session_expired' }] } });

    await loaded();

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalledTimes(1));
  });

  it('meldet 401 in Detail und Verlauf zusammen nur einmal', async () => {
    const onSessionExpired = vi.fn();
    renderSheet({
      onSessionExpired,
      answers: {
        detail: [{ status: 'session_expired' }],
        history: [{ status: 'session_expired' }],
      },
    });

    await waitFor(() => expect(onSessionExpired).toHaveBeenCalled());
    await act(async () => {
      await Promise.resolve();
    });

    expect(onSessionExpired).toHaveBeenCalledTimes(1);
  });
});

describe('TodaySheet: offen oder erledigt', () => {
  it('bietet bei einer offenen Bestellung „In der Übersicht bearbeiten“ an und reicht die ID weiter', async () => {
    const onEditInOverview = vi.fn();
    renderSheet({ order: OPEN, onEditInOverview });

    const dialog = await loaded(OPEN);
    fireEvent.click(within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' }));

    expect(onEditInOverview).toHaveBeenCalledTimes(1);
    expect(onEditInOverview).toHaveBeenCalledWith(OPEN_ID);
  });

  it('bietet bei einer offenen Bestellung keine Befehle an (nur Lesen)', async () => {
    renderSheet({ order: OPEN });

    const dialog = await loaded(OPEN);
    const names = within(dialog)
      .getAllByRole('button')
      .map((b) => (b.textContent ?? '').trim());

    expect(names.sort()).toEqual(['In der Übersicht bearbeiten', 'Schließen']);
    expect(within(dialog).queryByText(/stornieren kann/)).toBeNull();
  });

  it('nennt bei einer erledigten Bestellung, dass nur noch der Inhaber stornieren kann, ohne Aktion', async () => {
    renderSheet({ order: DELIVERED });

    const dialog = await loaded(DELIVERED);

    expect(
      within(dialog).getByText(
        /Ändern geht nur bei offenen Bestellungen; stornieren kann jetzt nur noch der Inhaber/,
      ),
    ).toBeDefined();
    expect(
      within(dialog).queryByRole('button', { name: 'In der Übersicht bearbeiten' }),
    ).toBeNull();
    expect(within(dialog).queryByRole('link', { name: 'In der Übersicht bearbeiten' })).toBeNull();
  });

  it('bietet bei einer stornierten Bestellung keine Bearbeitung an, nur den Hinweis', async () => {
    renderSheet();

    const dialog = await loaded();

    expect(
      within(dialog).getByText('Storniert. An dieser Bestellung ist nichts mehr zu ändern.'),
    ).toBeDefined();
    expect(
      within(dialog).queryByRole('button', { name: 'In der Übersicht bearbeiten' }),
    ).toBeNull();
    const names = within(dialog)
      .getAllByRole('button')
      .map((b) => (b.textContent ?? '').trim());
    expect(names).toEqual(['Schließen']);
  });

  it('zeigt den Knopf erst, wenn das Detail den Stand kennt', async () => {
    const pending = deferred<GetOrderDetailResult>();
    renderSheet({ order: OPEN, answers: { detail: [pending.promise] } });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3106' });
    expect(
      within(dialog).queryByRole('button', { name: 'In der Übersicht bearbeiten' }),
    ).toBeNull();
    expect(within(dialog).queryByText(/Ändern geht nur/)).toBeNull();

    await act(async () => {
      pending.resolve({ status: 'ok', order: OPEN });
      await pending.promise;
    });

    expect(
      await within(dialog).findByRole('button', { name: 'In der Übersicht bearbeiten' }),
    ).toBeDefined();
  });
});

describe('TodaySheet: Abbau', () => {
  it('verarbeitet nach dem Abbau keine späte Antwort', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pendingDetail = deferred<GetOrderDetailResult>();
    const pendingHistory = deferred<GetOrderHistoryResult>();
    const onSessionExpired = vi.fn();
    const { unmount } = renderSheet({
      onSessionExpired,
      answers: { detail: [pendingDetail.promise], history: [pendingHistory.promise] },
    });
    await screen.findByRole('dialog', { name: 'Bestellung 3105' });

    unmount();
    await act(async () => {
      pendingDetail.resolve({ status: 'session_expired' });
      pendingHistory.resolve({ status: 'session_expired' });
      await Promise.all([pendingDetail.promise, pendingHistory.promise]);
    });

    expect(onSessionExpired).not.toHaveBeenCalled();
    expect(errors).not.toHaveBeenCalled();
  });
});

describe('TodaySheet: Hinweis je Endzustand', () => {
  it('nennt bei „Beendet ohne Übergabe“ den eigenen Hinweis', async () => {
    const unpaid = detail({
      status: 'ended_unpaid',
      reason_code: 'nicht_abgeholt',
    });
    renderSheet({ order: unpaid });

    const dialog = await loaded(unpaid);

    expect(
      within(dialog).getByText(
        'Beendet ohne Übergabe. An dieser Bestellung ist nichts mehr zu ändern.',
      ),
    ).toBeDefined();
  });
});

describe('TodaySheet: Verlauf, Sonderfälle', () => {
  it('nennt einen ganz leeren Verlauf als Fehler, nicht als Normalfall', async () => {
    renderSheet({ answers: { history: [{ status: 'ok', history: { entries: [], omitted: 0 } }] } });

    const region = historyRegion(await loaded());

    expect(await within(region).findByText('Kein Verlauf gefunden — bitte melden.')).toBeDefined();
  });

  it('setzt den Hinweis auf ausgelassene Einträge vor die Liste', async () => {
    renderSheet({
      answers: { history: [{ status: 'ok', history: { ...CANCELLED_HISTORY, omitted: 1 } }] },
    });

    const region = historyRegion(await loaded());
    await within(region).findAllByRole('listitem');
    const note = within(region).getByText(/Verlauf unvollständig/);
    const list = within(region).getByRole('list');

    expect(note.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('nennt nur den Hinweis, wenn alle Einträge ausgelassen sind', async () => {
    renderSheet({ answers: { history: [{ status: 'ok', history: { entries: [], omitted: 2 } }] } });

    const region = historyRegion(await loaded());

    expect(await within(region).findByText(/Verlauf unvollständig: 2 Einträge/)).toBeDefined();
    expect(within(region).queryByText(/Kein Verlauf gefunden/)).toBeNull();
    expect(within(region).queryByRole('list')).toBeNull();
  });

  it('liest je Eintrag den Akteur mit „durch“ vor', async () => {
    renderSheet();

    const items = await historyItems(await loaded());

    expect(items[0]).toMatch(/Angelegt von Hand, durch Mitarbeiter/);
  });

  it('sagt einen Fehler des Verlaufs in einer Status-Region an', async () => {
    renderSheet({ answers: { history: [{ status: 'network' }] } });

    const region = historyRegion(await loaded());
    const status = await within(region).findByRole('status');

    expect(status.textContent ?? '').toMatch(/Verlauf ließ sich nicht laden\. Keine Verbindung\./);
  });

  it('zeigt bei einem Fehler des Details keinen Verlauf', async () => {
    renderSheet({ answers: { detail: [{ status: 'network' }] } });

    const dialog = await screen.findByRole('dialog', { name: 'Bestellung 3105' });
    await within(dialog).findByRole('heading', { level: 3, name: 'Keine Verbindung.' });

    expect(within(dialog).queryByRole('region', { name: 'Verlauf' })).toBeNull();
  });

  it('trägt keine Namen oder Rufnummer in eine Status-Region, auch nicht bei Fehlern', async () => {
    renderSheet({ answers: { history: [{ status: 'network' }] } });

    const dialog = await loaded();
    await within(historyRegion(dialog)).findByRole('status');
    const spoken = screen
      .getAllByRole('status')
      .map((el) => el.textContent ?? '')
      .join(' ');

    expect(spoken).not.toContain('Max Muster');
    expect(spoken).not.toContain('23125');
  });
});

describe('TodaySheet: Status-Regionen und Schleier', () => {
  it('hält die Status-Regionen schon beim Öffnen leer im Baum und füllt sie erst im Fehlerfall', async () => {
    const pending = deferred<GetOrderHistoryResult>();
    renderSheet({ answers: { history: [pending.promise] } });

    const dialog = await loaded();
    const regions = within(dialog).getAllByRole('status');
    expect(regions.length).toBeGreaterThanOrEqual(2);
    for (const region of regions) expect((region.textContent ?? '').trim()).toBe('');

    await act(async () => {
      pending.resolve({ status: 'network' });
      await pending.promise;
    });

    const historyStatus = within(historyRegion(dialog)).getByRole('status');
    expect(regions).toContain(historyStatus);
    expect(historyStatus.textContent ?? '').toMatch(/Verlauf ließ sich nicht laden/);
  });

  it('schließt beim Schleier nur mit einfachem Tipp, nicht mit dem zweiten eines Doppeltipps', async () => {
    const onClose = vi.fn();
    renderSheet({ onClose });
    await loaded();
    const scrim = document.querySelector('.scrim');
    if (!(scrim instanceof HTMLElement)) throw new Error('Schleier fehlt');

    fireEvent.click(scrim, { detail: 2 });
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(scrim, { detail: 1 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('TodaySheet: Gesamtpreis von Hand (ADR 0048 §7)', () => {
  const MANUAL = detail({
    id: OPEN_ID,
    order_number: '3107',
    status: 'received',
    ended_at: null,
    reason_code: null,
    subtotal_cents: 1400,
    total_cents: 1250,
    manual_total: { computed_total_cents: 1400 },
  });

  const MANUAL_HISTORY = history({
    entries: [
      {
        type: 'order.created',
        occurred_at: '2026-10-06T15:40:00.000Z',
        actor_kind: 'staff',
        reason_code: null,
        channel: 'manual',
        manual_total: true,
      },
      {
        type: 'order.amended',
        occurred_at: '2026-10-06T15:45:00.000Z',
        actor_kind: 'staff',
        reason_code: null,
        revision: 2,
        manual_total_cleared: true,
      },
    ],
    omitted: 0,
  });

  it('nennt im Blatt „Berechnet“ und „Gesamtpreis von Hand“ mit beiden Beträgen', async () => {
    renderSheet({ order: MANUAL });

    const dialog = await loaded(MANUAL);

    expect(dialog.textContent ?? '').toMatch(/Berechnet\s*14,00\s€/);
    expect(dialog.textContent ?? '').toMatch(/Gesamtpreis von Hand\s*12,50\s€/);
  });

  it('nennt das Merkmal im Verlauf ohne jeden Betrag (Q10)', async () => {
    renderSheet({
      order: MANUAL,
      answers: { history: [{ status: 'ok', history: MANUAL_HISTORY }] },
    });

    const dialog = await loaded(MANUAL);
    const items = await historyItems(dialog);

    expect(items[0]).toContain('Angelegt von Hand · Gesamtpreis von Hand');
    expect(items[1]).toContain('Geändert (Fassung 2) · Gesamtpreis von Hand entfallen');
    expect(historyRegion(dialog).textContent ?? '').not.toMatch(/€|\d+,\d{2}/);
  });
});

describe('TodaySheet: Aufbau wie im Prototyp', () => {
  function isBefore(first: Element, second: Element): boolean {
    return (first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
  }

  it('zeigt den Verlauf oben: nach dem Stand, vor Positionen, Summe und Kunde', async () => {
    renderSheet({ order: DELIVERED });
    const dialog = await loaded(DELIVERED);
    const verlauf = historyRegion(dialog);
    const stand = dialog.querySelector('.st');
    const positions = within(dialog).getByRole('list', { name: 'Positionen' });
    const sum = dialog.querySelector('.sum');
    const who = dialog.querySelector('.who');
    if (stand === null || sum === null || who === null) throw new Error('sheet part missing');

    expect(isBefore(stand, verlauf)).toBe(true);
    expect(isBefore(verlauf, positions)).toBe(true);
    expect(isBefore(positions, sum)).toBe(true);
    expect(isBefore(sum, who)).toBe(true);
  });

  it('behält „In der Übersicht bearbeiten“ am Ende des Blatts', async () => {
    renderSheet({ order: OPEN });
    const dialog = await loaded(OPEN);
    const edit = within(dialog).getByRole('button', { name: 'In der Übersicht bearbeiten' });

    expect(isBefore(within(dialog).getByRole('list', { name: 'Positionen' }), edit)).toBe(true);
  });

  it('lässt den Fokus auf der Überschrift des Verlaufs, wenn das Detail erst danach eintrifft', async () => {
    const detailAnswer = deferred<GetOrderDetailResult>();
    const historyAnswer = deferred<GetOrderHistoryResult>();
    renderSheet({
      answers: {
        detail: [detailAnswer.promise],
        history: [{ status: 'network' }, historyAnswer.promise],
      },
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Erneut versuchen' }));
    const heading = screen.getByRole('heading', { name: 'Verlauf' });
    expect(document.activeElement).toBe(heading);

    await act(async () => {
      detailAnswer.resolve({ status: 'ok', order: CANCELLED });
      await detailAnswer.promise;
    });

    expect(document.activeElement).toBe(heading);
  });
});

describe('TodaySheet: bei Ausfall kein folgenloses „Erneut versuchen“', () => {
  const CASES = [
    ['offline', /Sobald wieder Internet da ist/],
    ['degraded', /Sobald der Server wieder antwortet/],
  ] as const;

  function view(connection: ConnectionStatus, api: TodaySheetApi) {
    return (
      <TodaySheet
        api={api}
        orderId={CANCELLED.id}
        orderNumber={CANCELLED.order_number}
        timezone={TIMEZONE}
        connection={connection}
        onClose={() => undefined}
        onSessionExpired={() => undefined}
        onEditInOverview={() => undefined}
      />
    );
  }

  it.each(CASES)(
    'Detail gescheitert, %s: kein Knopf, der Text sagt, wann es geht',
    async (connection, hint) => {
      const { api } = makeApi({
        detail: [{ status: 'network' }],
        history: [{ status: 'network' }],
      });
      render(view(connection, api));

      const dialog = await screen.findByRole('dialog');
      await within(dialog).findByRole('heading', { name: 'Keine Verbindung.' });
      expect(within(dialog).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(dialog.textContent).toMatch(hint);
    },
  );

  it.each(CASES)(
    'nur Verlauf gescheitert, %s: kein Knopf, der Text sagt, wann es geht',
    async (connection, hint) => {
      const { api } = makeApi({ history: [{ status: 'network' }] });
      render(view(connection, api));

      const dialog = await loaded();
      const region = historyRegion(dialog);
      await within(region).findByText('Verlauf ließ sich nicht laden.');
      expect(within(region).queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(region.textContent).toMatch(hint);
      // Das geladene Detail bleibt stehen.
      expect(within(dialog).getByRole('list', { name: 'Positionen' })).toBeDefined();
    },
  );

  it('bietet „Erneut versuchen“ während der Prüfung und online weiter an', async () => {
    const { api } = makeApi({ history: [{ status: 'network' }] });
    const { rerender } = render(view('checking', api));
    const dialog = await loaded();
    const region = historyRegion(dialog);

    expect(await within(region).findByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    rerender(view('online', api));
    expect(within(region).getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
  });

  it('bringt den Knopf nach der Rückkehr zurück, ohne von selbst zu laden', async () => {
    const { api } = makeApi({ history: [{ status: 'network' }] });
    const getHistory = vi.spyOn(api, 'getOrderHistory');
    const { rerender } = render(view('offline', api));
    const dialog = await loaded();
    const region = historyRegion(dialog);
    await within(region).findByText('Verlauf ließ sich nicht laden.');
    const calls = getHistory.mock.calls.length;

    rerender(view('online', api));

    expect(within(region).getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    expect(getHistory).toHaveBeenCalledTimes(calls);
  });

  it('lässt den Fokus im Blatt, wenn der Knopf des Verlaufs mit dem Fokus verschwindet', async () => {
    const { api } = makeApi({ history: [{ status: 'network' }] });
    const { rerender } = render(view('online', api));
    const dialog = await loaded();
    const region = historyRegion(dialog);
    const retry = await within(region).findByRole('button', { name: 'Erneut versuchen' });
    retry.focus();

    rerender(view('offline', api));

    expect(document.activeElement).toBe(within(region).getByRole('heading', { name: 'Verlauf' }));
  });
});
