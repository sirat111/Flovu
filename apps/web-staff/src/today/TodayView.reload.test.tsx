import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  DayOrdersResponseSchema,
  type DayOrderListItem,
  type IncompleteOrderListItem,
} from '@fluvo/schemas';
import type { DayOrdersApi, ListDayOrdersResult } from '../api/orders';
import { TodayView } from './TodayView';

// Neu laden der Seite „Heute“: nur das erste Laden zeigt eine Fehlerfläche. Scheitert ein Neuladen,
// bleibt die geladene Liste stehen und ein Hinweis nennt den Stand (Uhrzeit des letzten erfolgreichen
// Ladens in der Zeitzone des Restaurants, Uhr hereingereicht); der Fokus bleibt, wo er ist. Während des
// Ladens sagt der Knopf „Lädt …“ und ist nicht stumm gesperrt; danach sagt die Live-Region das Ergebnis
// an. Nach „Erneut versuchen“ steht der Fokus auf der Hauptüberschrift. Ein Ergebnis nach dem Abbau
// oder von einer abgelösten API zählt nicht. Erfundene Testdaten.

const TODAY = '2026-10-06';
// 16:05 UTC = 18:05 Europe/Berlin.
const LOADED_AT = new Date('2026-10-06T16:05:00.000Z');

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0b2b0b2b-0b2b-4b2b-8b2b-${String(idCounter).padStart(12, '0')}`;
}

function order(orderNumber: string): DayOrderListItem {
  return {
    id: nextId(),
    order_number: orderNumber,
    order_type: 'pickup',
    channel: 'manual',
    acknowledged: true,
    is_preorder: false,
    business_date: TODAY,
    received_at: '2026-10-06T16:00:00.000Z',
    due_at: null,
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    manual_total: false,
    delivery_address_pending: false,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

function dayList(
  orders: readonly DayOrderListItem[],
  incomplete: readonly IncompleteOrderListItem[] = [],
): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [...incomplete],
    truncated: false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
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

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abrufe.
function makeApi(...answers: (ListDayOrdersResult | Promise<ListDayOrdersResult>)[]): {
  readonly api: DayOrdersApi;
  readonly calls: () => number;
} {
  let calls = 0;
  const api: DayOrdersApi = {
    async listDayOrders() {
      calls += 1;
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (answer === undefined) throw new Error('test setup: no answer');
      return answer;
    },
  };
  return { api, calls: () => calls };
}

function renderToday(api: DayOrdersApi, onSessionExpired: () => void = () => undefined) {
  return render(
    <TodayView
      api={api}
      timezone="Europe/Berlin"
      onSessionExpired={onSessionExpired}
      now={() => LOADED_AT}
    />,
  );
}

function tableText(): string {
  return screen.queryByRole('table')?.textContent ?? '';
}

function liveTexts(): string[] {
  return screen.getAllByRole('status').map((el) => (el.textContent ?? '').trim());
}

function reloadButton(): HTMLElement {
  return screen.getByRole('button', { name: /Neu laden|Lädt/ });
}

describe('TodayView: Neuladen scheitert', () => {
  const cases = [
    { result: { status: 'network' } as const, text: 'Keine Verbindung — Stand von 18:05' },
    { result: { status: 'timeout' } as const, text: 'Das hat zu lange gedauert — Stand von 18:05' },
    { result: { status: 'error' } as const, text: 'Neu laden fehlgeschlagen — Stand von 18:05' },
  ];
  for (const { result, text } of cases) {
    it(`lässt bei ${result.status} die Liste stehen und nennt den Stand`, async () => {
      renderToday(makeApi(dayList([order('5001')]), result).api);
      await screen.findByRole('table');
      reloadButton().focus();

      fireEvent.click(reloadButton());

      // Sichtbar als Hinweis über der Liste (und zusätzlich angesagt).
      await waitFor(() => expect(document.querySelector('.note b')?.textContent).toBe(text));
      expect(tableText()).toContain('5001');
      expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
      expect(document.activeElement).toBe(reloadButton());
      await waitFor(() => expect(liveTexts()).toContain(text));
    });
  }

  it('nimmt den Hinweis nach einem erfolgreichen Neuladen wieder weg', async () => {
    renderToday(
      makeApi(dayList([order('5002')]), { status: 'network' }, dayList([order('5003')])).api,
    );
    await screen.findByRole('table');
    fireEvent.click(reloadButton());
    await waitFor(() => expect(document.querySelector('.note b')).not.toBeNull());

    fireEvent.click(reloadButton());

    await waitFor(() => expect(tableText()).toContain('5003'));
    expect(document.querySelector('.note')).toBeNull();
  });

  it('zeigt auch beim Neuladen nach Rückkehr in den Tab nur den Hinweis, keine Fehlerfläche', async () => {
    renderToday(makeApi(dayList([order('5004')]), { status: 'network' }).api);
    await screen.findByRole('table');

    fireEvent(document, new Event('visibilitychange'));

    expect(await screen.findByText('Keine Verbindung — Stand von 18:05')).toBeDefined();
    expect(tableText()).toContain('5004');
  });
});

describe('TodayView: Knopf „Neu laden“', () => {
  it('sagt während des Ladens „Lädt …“, ist aria-disabled und startet keinen zweiten Abruf', async () => {
    const pending = deferred<ListDayOrdersResult>();
    const { api, calls } = makeApi(dayList([order('5101')]), pending.promise);
    renderToday(api);
    await screen.findByRole('table');

    fireEvent.click(reloadButton());

    expect(reloadButton().textContent).toBe('Lädt …');
    expect(reloadButton().getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(reloadButton());
    expect(calls()).toBe(2);

    await act(async () => {
      pending.resolve(dayList([order('5102')]));
      await pending.promise;
    });
    await waitFor(() => expect(reloadButton().textContent).toBe('Neu laden'));
    expect(reloadButton().getAttribute('aria-disabled')).toBe('false');
  });

  it('sagt nach dem Neuladen „Liste aktualisiert“ mit der Anzahl an', async () => {
    renderToday(makeApi(dayList([order('5103')]), dayList([order('5104'), order('5105')])).api);
    await screen.findByRole('table');

    fireEvent.click(reloadButton());

    await waitFor(() => expect(liveTexts()).toContain('Liste aktualisiert, 2 Bestellungen.'));
  });

  it('nennt eine neu unvollständige Bestellung einmal in der Ansage, ohne Nummer', async () => {
    const incomplete: IncompleteOrderListItem = {
      id: nextId(),
      order_number: '5199',
      business_date: TODAY,
      problem: 'delivery_without_address',
    };
    renderToday(
      makeApi(
        dayList([order('5106')]),
        dayList([order('5106')], [incomplete]),
        dayList([order('5106'), order('5107')], [incomplete]),
      ).api,
    );
    await screen.findByRole('table');

    fireEvent.click(reloadButton());
    await waitFor(() =>
      expect(liveTexts()).toContain(
        'Liste aktualisiert, 1 Bestellung. Eine Bestellung kann nicht angezeigt werden – Inhaber verständigen.',
      ),
    );
    expect(liveTexts().some((text) => text.includes('5199'))).toBe(false);

    fireEvent.click(reloadButton());
    await waitFor(() => expect(liveTexts()).toContain('Liste aktualisiert, 2 Bestellungen.'));
  });

  it('sagt ein Neuladen nach Rückkehr in den Tab nicht an', async () => {
    const { api, calls } = makeApi(dayList([order('5107')]), dayList([order('5108')]));
    renderToday(api);
    await screen.findByRole('table');

    fireEvent(document, new Event('visibilitychange'));

    await waitFor(() => expect(tableText()).toContain('5108'));
    expect(calls()).toBe(2);
    expect(liveTexts().some((text) => text.includes('Liste aktualisiert'))).toBe(false);
  });
});

describe('TodayView: Fokus nach „Erneut versuchen“', () => {
  it('setzt den Fokus auf die Hauptüberschrift, wenn die Fehlerfläche weicht', async () => {
    renderToday(makeApi({ status: 'network' }, dayList([order('5201')])).api);
    const errorHeading = await screen.findByRole('heading', { level: 2, name: /Keine Verbindung/ });
    await waitFor(() => expect(document.activeElement).toBe(errorHeading));

    fireEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }));

    const heading = screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    await screen.findByRole('table');
    expect(document.activeElement).toBe(heading);
  });
});

describe('TodayView: veraltete Ergebnisse', () => {
  it('meldet nach dem Abbau keine abgelaufene Sitzung mehr', async () => {
    const pending = deferred<ListDayOrdersResult>();
    const onSessionExpired = vi.fn();
    const { unmount } = renderToday(makeApi(pending.promise).api, onSessionExpired);

    unmount();
    await act(async () => {
      pending.resolve({ status: 'session_expired' });
      await pending.promise;
    });

    expect(onSessionExpired).not.toHaveBeenCalled();
  });

  it('lässt die Antwort einer abgelösten API nicht gewinnen', async () => {
    const late = deferred<ListDayOrdersResult>();
    const first = makeApi(late.promise);
    const second = makeApi(dayList([order('5302')]));
    const { rerender } = renderToday(first.api);

    rerender(
      <TodayView
        api={second.api}
        timezone="Europe/Berlin"
        onSessionExpired={() => undefined}
        now={() => LOADED_AT}
      />,
    );
    await waitFor(() => expect(tableText()).toContain('5302'));
    await act(async () => {
      late.resolve(dayList([order('5301')]));
      await late.promise;
    });

    expect(tableText()).toContain('5302');
    expect(tableText()).not.toContain('5301');
  });
});

describe('TodayView: Ansage nach erneutem Neuladen', () => {
  it('sagt nach Neu laden → Filter → Neu laden erst mit der Antwort an, und nur einmal', async () => {
    const pending = deferred<ListDayOrdersResult>();
    renderToday(makeApi(dayList([order('5401')]), dayList([order('5402')]), pending.promise).api);
    await screen.findByRole('table');
    fireEvent.click(reloadButton());
    await waitFor(() => expect(liveTexts()).toContain('Liste aktualisiert, 1 Bestellung.'));
    fireEvent.click(screen.getByRole('button', { name: /^Offen, / }));
    await waitFor(() => expect(liveTexts()).toContain('1 Bestellung'));

    const seen: string[] = [];
    const observer = new MutationObserver(() => {
      for (const text of liveTexts()) if (text.startsWith('Liste aktualisiert')) seen.push(text);
    });
    for (const region of screen.getAllByRole('status')) {
      observer.observe(region, { childList: true, subtree: true, characterData: true });
    }
    fireEvent.click(reloadButton());
    await act(async () => {
      await Promise.resolve();
    });
    expect(liveTexts().some((text) => text.startsWith('Liste aktualisiert'))).toBe(false);

    await act(async () => {
      pending.resolve(dayList([order('5403'), order('5404')]));
      await pending.promise;
    });
    await waitFor(() => expect(liveTexts()).toContain('Liste aktualisiert, 2 Bestellungen.'));
    observer.disconnect();
    expect(new Set(seen)).toEqual(new Set(['Liste aktualisiert, 2 Bestellungen.']));
  });
});

describe('TodayView: Fokus beim Neuladen ohne Zutun', () => {
  it('lässt den Fokus anderswo stehen, wenn die Fehlerfläche nach Rückkehr in den Tab weicht', async () => {
    const outside = document.createElement('button');
    outside.textContent = 'Außerhalb';
    document.body.append(outside);
    try {
      renderToday(makeApi({ status: 'network' }, dayList([order('5501')])).api);
      const errorHeading = await screen.findByRole('heading', {
        level: 2,
        name: /Keine Verbindung/,
      });
      // The focus effect may run after the DOM query resolves (under load); wait for it, then leave.
      await waitFor(() => expect(document.activeElement).toBe(errorHeading));
      outside.focus();
      expect(document.activeElement).toBe(outside);

      fireEvent(document, new Event('visibilitychange'));

      await screen.findByRole('table');
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });
});

describe('TodayView: abgelaufene Sitzung beim Neuladen', () => {
  it('meldet sie nach oben und beendet das Laden („Neu laden“ statt „Lädt …“)', async () => {
    const expired = vi.fn();
    renderToday(makeApi(dayList([order('5401')]), { status: 'session_expired' }).api, expired);
    await screen.findByRole('table');

    fireEvent.click(reloadButton());

    await waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(reloadButton().textContent).toBe('Neu laden'));
    expect(reloadButton().getAttribute('aria-disabled')).not.toBe('true');
  });
});

describe('TodayView: abgelaufene Sitzung beim ersten Laden', () => {
  it('meldet sie nach oben und lässt keinen Ladehinweis stehen', async () => {
    const expired = vi.fn();
    renderToday(makeApi({ status: 'session_expired' }).api, expired);

    await waitFor(() => expect(expired).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText('Bestellungen werden geladen…')).toBeNull());
    expect(screen.getByRole('heading', { level: 1, name: 'Bestellungen heute' })).toBeDefined();
  });
});
