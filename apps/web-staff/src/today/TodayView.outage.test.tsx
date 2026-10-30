import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DayOrdersResponseSchema, type DayOrderListItem } from '@fluvo/schemas';
import type { DayOrdersApi, ListDayOrdersResult } from '../api/orders';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { TodayView } from './TodayView';

// Seite „Heute“ im Ausfall (ADR 0013: ohne Netz auf Papier; ADR 0045: Verbindungszustand). Offline oder
// bei gestörtem Server steht über der Liste ein Hinweis mit dem Weg auf Papier; die geladene Liste
// bleibt stehen. Der Hinweis steht in keiner Live-Region: den Wechsel sagt die Hülle an, die Seite
// nicht noch einmal. Prüfen und online: kein Hinweis. Erfundene Testdaten.

const TODAY = '2026-10-06';
const TIMEZONE = 'Europe/Berlin';
const OUTAGE_TEXT =
  'Angezeigt ist der letzte geladene Stand. Neue Bestellungen auf Papier aufnehmen.';
const LIVE = '[aria-live], [role="status"], [role="alert"]';

let idCounter = 0;
function nextId(): string {
  idCounter += 1;
  return `0e4e0e4e-0e4e-4e4e-8e4e-${String(idCounter).padStart(12, '0')}`;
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
    received_at: '2026-10-06T14:00:00.000Z',
    contact_name: 'Max Muster (erfunden)',
    total_cents: 1250,
    delivery_address: null,
    status: 'received',
    ended_at: null,
    reason_code: null,
  };
}

function dayList(orders: readonly DayOrderListItem[]): ListDayOrdersResult {
  const list = DayOrdersResponseSchema.parse({
    orders: [...orders],
    incomplete: [],
    truncated: false,
    business_date: TODAY,
  });
  return { status: 'ok', list };
}

// Antworten der Reihe nach; die letzte gilt für alle weiteren Abrufe.
function makeApi(...answers: ListDayOrdersResult[]): {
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

function view(api: DayOrdersApi, connection: ConnectionStatus) {
  return (
    <TodayView
      api={api}
      timezone={TIMEZONE}
      onSessionExpired={() => undefined}
      now={() => new Date('2026-10-06T16:05:00.000Z')}
      connection={connection}
    />
  );
}

async function renderToday(api: DayOrdersApi, connection: ConnectionStatus) {
  const result = render(view(api, connection));
  await screen.findByRole('table');
  return result;
}

function tableText(): string {
  return screen.queryByRole('table')?.textContent ?? '';
}

function outageTexts(): HTMLElement[] {
  return screen.queryAllByText(OUTAGE_TEXT);
}

describe('TodayView: Hinweis im Ausfall', () => {
  const titles: readonly [ConnectionStatus, string][] = [
    ['offline', 'Keine Verbindung.'],
    ['degraded', 'Server gestört.'],
  ];

  for (const [connection, title] of titles) {
    it(`zeigt bei ${connection} „${title}“ mit dem Weg auf Papier`, async () => {
      await renderToday(makeApi(dayList([order('6001')])).api, connection);

      expect(screen.getByText(title)).toBeDefined();
      expect(outageTexts()).toHaveLength(1);
    });

    it(`stellt den Hinweis bei ${connection} in keine Live-Region`, async () => {
      await renderToday(makeApi(dayList([order('6002')])).api, connection);

      const titleEl = screen.getByText(title);
      const [textEl] = outageTexts();
      expect(textEl).toBeDefined();
      expect(titleEl.closest(LIVE)).toBeNull();
      expect(textEl?.closest(LIVE)).toBeNull();
      expect(titleEl.querySelector(LIVE)).toBeNull();
    });

    it(`lässt bei ${connection} die geladene Liste stehen`, async () => {
      await renderToday(makeApi(dayList([order('6003'), order('6004')])).api, connection);

      expect(outageTexts()).toHaveLength(1);
      expect(tableText()).toContain('6003');
      expect(tableText()).toContain('6004');
    });
  }

  const quiet: readonly ConnectionStatus[] = ['online', 'checking'];
  for (const connection of quiet) {
    it(`zeigt bei ${connection} keinen Hinweis`, async () => {
      await renderToday(makeApi(dayList([order('6005')])).api, connection);

      expect(outageTexts()).toHaveLength(0);
      expect(screen.queryByText('Keine Verbindung.')).toBeNull();
      expect(screen.queryByText('Server gestört.')).toBeNull();
    });
  }

  it('ist ohne Angabe online und zeigt keinen Hinweis', async () => {
    render(
      <TodayView
        api={makeApi(dayList([order('6006')])).api}
        timezone={TIMEZONE}
        onSessionExpired={() => undefined}
      />,
    );
    await screen.findByRole('table');

    expect(outageTexts()).toHaveLength(0);
  });

  it('erscheint beim Wechsel nach offline über der stehenden Liste', async () => {
    const { api, calls } = makeApi(dayList([order('6007')]));
    const { rerender } = await renderToday(api, 'online');
    expect(outageTexts()).toHaveLength(0);

    rerender(view(api, 'offline'));

    expect(screen.getByText('Keine Verbindung.')).toBeDefined();
    expect(outageTexts()).toHaveLength(1);
    expect(tableText()).toContain('6007');
    expect(calls()).toBe(1);
  });

  it('verschwindet, sobald die Verbindung wieder online ist', async () => {
    const { api } = makeApi(dayList([order('6008')]));
    const { rerender } = await renderToday(api, 'offline');
    expect(outageTexts()).toHaveLength(1);

    rerender(view(api, 'online'));

    expect(outageTexts()).toHaveLength(0);
    expect(screen.queryByText('Keine Verbindung.')).toBeNull();
    expect(tableText()).toContain('6008');
  });

  it('wechselt den Titel von „Keine Verbindung.“ zu „Server gestört.“', async () => {
    const { api } = makeApi(dayList([order('6009')]));
    const { rerender } = await renderToday(api, 'offline');

    rerender(view(api, 'degraded'));

    expect(screen.queryByText('Keine Verbindung.')).toBeNull();
    expect(screen.getByText('Server gestört.')).toBeDefined();
    expect(outageTexts()).toHaveLength(1);
  });
});

describe('TodayView: gescheitertes Neuladen und Verbindung', () => {
  // Alle sichtbaren Hinweis-Kästen der Seite (DayNotes bleibt ohne Kürzung und Unvollständige leer).
  function notes(): Element[] {
    return [...document.querySelectorAll('.note')];
  }

  function staleTitles(): string[] {
    // Nur sichtbare Kästen, nicht die Ansage der Live-Region.
    return [...document.querySelectorAll('.note b')]
      .map((el) => el.textContent ?? '')
      .filter((text) => / — Stand von /.test(text));
  }

  async function failedReload(calls: () => number): Promise<void> {
    const before = calls();
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await waitFor(() => expect(calls()).toBe(before + 1));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    // Zuerst online gescheitert: der bestehende Kasten steht.
    expect(staleTitles()).toEqual(['Keine Verbindung — Stand von 18:05']);
  }

  it('lässt die geladene Liste stehen und zeigt keine Fehlerfläche', async () => {
    const { api, calls } = makeApi(dayList([order('6010')]), { status: 'network' });
    await renderToday(api, 'online');

    await failedReload(calls);

    expect(tableText()).toContain('6010');
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
  });

  const titles: readonly [ConnectionStatus, string][] = [
    ['offline', 'Keine Verbindung.'],
    ['degraded', 'Server gestört.'],
  ];
  for (const [connection, title] of titles) {
    it(`zeigt bei ${connection} nur den Hinweis zum Ausfall, nicht den zum Neuladen`, async () => {
      const { api, calls } = makeApi(dayList([order('6011')]), { status: 'network' });
      const { rerender } = await renderToday(api, 'online');
      await failedReload(calls);

      rerender(view(api, connection));

      expect(staleTitles()).toEqual([]);
      expect(screen.queryByText(/ließ sich nicht neu laden/)).toBeNull();
      expect(notes()).toHaveLength(1);
      expect(notes()[0]?.textContent ?? '').toContain(title);
      expect(tableText()).toContain('6011');
    });
  }

  it('zeigt während der Prüfung keinen Kasten zum Neuladen', async () => {
    const { api, calls } = makeApi(dayList([order('6012')]), { status: 'network' });
    const { rerender } = await renderToday(api, 'online');
    await failedReload(calls);

    rerender(view(api, 'checking'));

    expect(staleTitles()).toEqual([]);
    expect(notes()).toHaveLength(0);
    expect(tableText()).toContain('6012');
  });

  it('zeigt zurück online den Kasten zum Neuladen wieder, solange der Fehlschlag gilt', async () => {
    const { api, calls } = makeApi(dayList([order('6013')]), { status: 'network' });
    const { rerender } = await renderToday(api, 'online');
    await failedReload(calls);
    rerender(view(api, 'offline'));

    rerender(view(api, 'online'));

    expect(staleTitles()).toEqual(['Keine Verbindung — Stand von 18:05']);
    expect(outageTexts()).toHaveLength(0);
    expect(notes()).toHaveLength(1);
    expect(calls()).toBe(2);
  });
});
