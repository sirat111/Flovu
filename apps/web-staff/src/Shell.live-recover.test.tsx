import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListOrdersResult } from './api/orders';
import { fakeCallbacksApi, listOf, ticket } from './callbacks/callback.test-support';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from './error-report/client-error-report';
import { liveState } from './live/live.test-support';
import {
  fakeOrders,
  goTo,
  renderLiveShell,
  settle,
  waitingOrder,
} from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// Scheitert das Nachladen nach einer gemeldeten Änderung (ADR 0076), holt die Übersicht es von selbst nach: mit
// wachsendem Abstand, still, und ohne dass jemand tippt. Die Uhr ist gefälscht, Server und Leitung sind Ersatz.

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  installClientErrorReporter(null);
  vi.restoreAllMocks();
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const CHANGED = liveState({ orders_revision: 'orders-2', ringing_count: 1 });
const STALE_LIST = 'Liste nicht aktuell.';
const ALL_ACKNOWLEDGED = /Alles quittiert/;
const main = () => screen.getByRole('main');
const shown = (text: string) => (main().textContent ?? '').includes(text);
const acknowledged = (number: string) => ({ ...waitingOrder(number), acknowledged: true });

// Die Änderung kommt mit der nächsten Abfrage des Stands (5 s); der Abruf der Liste danach scheitert.
async function changeArrives(
  shell: Awaited<ReturnType<typeof renderLiveShell>>,
  ...failures: ListOrdersResult[]
): Promise<void> {
  shell.orders.failNext(...failures);
  shell.orders.set([waitingOrder()]);
  shell.live.set(CHANGED);
  await settle(5_000);
}

describe('Übersicht erholt sich nach einem gescheiterten Nachladen', () => {
  const FIRST_FAILURES: readonly (readonly [string, ListOrdersResult, number])[] = [
    ['das Netz', { status: 'network' }, 2_000],
    ['ein Fehler des Servers (500)', { status: 'error' }, 2_000],
    ['das Zeitlimit', { status: 'timeout' }, 2_000],
    ['die Bremse (429)', { status: 'error', retryAfterSeconds: 3 }, 3_000],
  ];

  it.each(FIRST_FAILURES)(
    'zeigt die neue Bestellung ohne Zutun, wenn der erste Abruf an %s scheitert',
    async (_name, failure, wait) => {
      const shell = await renderLiveShell();
      await changeArrives(shell, failure);
      expect(shell.orders.loads()).toBe(3);
      expect(shown('0884')).toBe(false);
      expect(shown(STALE_LIST)).toBe(true);

      await settle(wait - 100);
      expect(shell.orders.loads()).toBe(3);
      await settle(100);
      expect(shell.orders.loads()).toBe(4);
      expect(shown('0884')).toBe(true);
      expect(shown(STALE_LIST)).toBe(false);
      // Danach ist Ruhe.
      await settle(60_000);
      expect(shell.orders.loads()).toBe(4);
    },
  );

  it('lässt nach mehreren Fehlern hintereinander wachsende Abstände und steht spätestens nach 30 s', async () => {
    const shell = await renderLiveShell();
    const down: ListOrdersResult = { status: 'network' };
    await changeArrives(shell, down, down, down, down);
    const loadsAfter = async (ms: number) => {
      await settle(ms);
      return shell.orders.loads();
    };
    expect(await loadsAfter(1_900)).toBe(3);
    expect(await loadsAfter(100)).toBe(4);
    expect(await loadsAfter(3_900)).toBe(4);
    expect(await loadsAfter(100)).toBe(5);
    expect(await loadsAfter(7_900)).toBe(5);
    expect(await loadsAfter(100)).toBe(6);
    expect(shown('0884')).toBe(false);
    // Der Server ist wieder da: höchstens der größte Abstand (15 s) bis zum nächsten Versuch.
    expect(await loadsAfter(15_000)).toBe(7);
    expect(shown('0884')).toBe(true);
  });

  it('sagt nicht „Alles quittiert“, solange die Liste nicht aktuell ist', async () => {
    const shell = await renderLiveShell({ orders: fakeOrders([acknowledged('0700')]) });
    expect(main().textContent).toMatch(ALL_ACKNOWLEDGED);
    shell.orders.failNext({ status: 'network' });
    shell.orders.set([acknowledged('0700'), waitingOrder()]);
    shell.live.set(CHANGED);
    await settle(5_000);
    expect(shown('0884')).toBe(false);
    expect(main().textContent).not.toMatch(ALL_ACKNOWLEDGED);
    const lane = within(main()).getByRole('region', { name: /^Quittieren/ });
    expect(lane.textContent).toContain('Liste nicht aktuell');
    await settle(2_000);
    expect(shown('0884')).toBe(true);
  });

  it('sagt nach der Erholung wieder „Alles quittiert“, wenn nichts wartet', async () => {
    const shell = await renderLiveShell({ orders: fakeOrders([acknowledged('0700')]) });
    shell.orders.failNext({ status: 'network' });
    shell.live.set(liveState({ orders_revision: 'orders-2' }));
    await settle(5_000);
    expect(main().textContent).not.toMatch(ALL_ACKNOWLEDGED);
    await settle(2_000);
    expect(main().textContent).toMatch(ALL_ACKNOWLEDGED);
  });

  it('bleibt beim Wiederholen still und lässt das offene Blatt und den Fokus stehen', async () => {
    const shell = await renderLiveShell({ orders: fakeOrders([waitingOrder('0885')]) });
    const row = document.querySelector('.row__open');
    if (row === null) throw new Error('keine Zeile');
    fireEvent.click(row);
    await settle();
    const sheet = screen.getByRole('dialog');
    const close = within(sheet).getAllByRole('button', { name: /Schließen/ })[0];
    if (close === undefined) throw new Error('kein Knopf zum Schließen');
    close.focus();
    const said = recordLiveTexts();
    shell.orders.failNext({ status: 'network' }, { status: 'timeout' });
    shell.orders.set([waitingOrder('0885'), waitingOrder()]);
    // Ohne Klingeln: Das sagte die Live-Meldung selbst an.
    shell.live.set(liveState({ orders_revision: 'orders-2' }));
    // Schritt für Schritt: Erst das Zeichnen nach jeder Antwort stößt den nächsten Versuch an.
    for (const ms of [5_000, 2_000, 4_000]) await settle(ms);
    expect(shell.orders.loads()).toBe(5);
    expect(shown('0884')).toBe(true);
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(document.activeElement).toBe(close);
    expect(said()).toEqual([]);
    fireEvent.click(close);
    await settle();
  });

  it('zeigt beim stillen Wiederholen nicht „Lädt …“ und nimmt „Neu laden“ trotzdem an', async () => {
    const shell = await renderLiveShell();
    await changeArrives(shell, { status: 'network' });
    shell.orders.hold();
    await settle(2_000);
    expect(shell.orders.loads()).toBe(4);
    const reload = screen.getByRole('button', { name: 'Neu laden' });
    expect(reload.getAttribute('aria-disabled')).not.toBe('true');
    fireEvent.click(reload);
    await settle();
    expect(shell.orders.loads()).toBe(5);
    await act(async () => shell.orders.release());
    await settle();
    expect(shown('0884')).toBe(true);
    await settle(60_000);
    expect(shell.orders.loads()).toBe(5);
  });

  it('holt auch ein gescheitertes erstes Laden nach, wenn der Stand beim Öffnen schon bekannt war', async () => {
    const orders = fakeOrders([waitingOrder()]);
    await renderLiveShell({ path: '/heute', orders });
    orders.failNext({ status: 'network' });
    await goTo('Bestellungen');
    expect(orders.loads()).toBe(1);
    expect(shown('0884')).toBe(false);
    expect(screen.getByRole('button', { name: 'Erneut versuchen' })).toBeDefined();
    await settle(2_000);
    expect(orders.loads()).toBe(2);
    expect(shown('0884')).toBe(true);
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).toBeNull();
    // Der Fokus lag auf der Fehlerfläche und geht mit ihr nicht verloren.
    expect(document.activeElement).not.toBe(document.body);
  });

  it('meldet einen Abruf, der entgegen dem Vertrag wirft, und holt ihn trotzdem nach', async () => {
    const report = vi.fn<ClientErrorReporter['report']>();
    installClientErrorReporter({ report });
    const shell = await renderLiveShell();
    const listOrders = shell.orders.api.listOrders.bind(shell.orders.api);
    let thrown = false;
    vi.spyOn(shell.orders.api, 'listOrders').mockImplementation((view) => {
      if (view !== 'open' || thrown) return listOrders(view);
      thrown = true;
      return Promise.reject(new Error('erfunden'));
    });
    shell.orders.set([waitingOrder()]);
    shell.live.set(CHANGED);
    await settle(5_000);
    expect(report).toHaveBeenCalledWith(
      'client.unexpected',
      expect.objectContaining({ route: '/api/orders' }),
    );
    expect(shown('0884')).toBe(false);
    await settle(2_000);
    expect(shown('0884')).toBe(true);
  });

  it('versucht nach abgelaufener Anmeldung nichts mehr', async () => {
    const shell = await renderLiveShell();
    await changeArrives(shell, { status: 'session_expired' });
    expect(shell.onSessionExpired).toHaveBeenCalledTimes(1);
    const loads = shell.orders.loads();
    shell.live.set(liveState({ orders_revision: 'orders-3' }));
    await settle(120_000);
    expect(shell.orders.loads()).toBe(loads);
  });

  it('wiederholt nicht ohne Verbindung und lädt bei der Rückkehr genau einmal', async () => {
    const shell = await renderLiveShell();
    await changeArrives(shell, { status: 'network' });
    await shell.setConnection('offline');
    await settle(60_000);
    expect(shell.orders.loads()).toBe(3);
    await shell.setConnection('online');
    await settle(60_000);
    expect(shell.orders.loads()).toBe(4);
    expect(shown('0884')).toBe(true);
  });

  it('wiederholt nicht, während die Verbindung geprüft wird', async () => {
    const shell = await renderLiveShell();
    await changeArrives(shell, { status: 'network' });
    await shell.setConnection('checking');
    await settle(60_000);
    expect(shell.orders.loads()).toBe(3);
    await shell.setConnection('online');
    await settle();
    expect(shell.orders.loads()).toBe(4);
    expect(shown('0884')).toBe(true);
  });

  it('lädt nach dem Ausbau der Ansicht nicht mehr', async () => {
    const shell = await renderLiveShell();
    await changeArrives(shell, { status: 'network' }, { status: 'network' });
    shell.unmount();
    await settle(120_000);
    expect(shell.orders.loads()).toBe(3);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('Rückruf-Zettel erholen sich wie die Übersicht', () => {
  const CALLBACK_CHANGED = liveState({
    callbacks_revision: 'callbacks-2',
    open_callback_ids: [ticket(1).ticket_id],
    open_callback_count: 1,
  });

  it('holt einen neuen Zettel nach einem gescheiterten Abruf nach, ohne auf den eigenen Takt zu warten', async () => {
    const callbacks = fakeCallbacksApi([
      listOf([]),
      listOf([]),
      { status: 'network' },
      listOf([ticket(1)]),
    ]);
    const { live } = await renderLiveShell({ callbacks });
    live.set(CALLBACK_CHANGED);
    await settle(5_000);
    expect(callbacks.calls()).toBe(3);
    expect(screen.queryByRole('region', { name: 'Zurückrufen' })).toBeNull();
    await settle(1_900);
    expect(callbacks.calls()).toBe(3);
    await settle(100);
    expect(callbacks.calls()).toBe(4);
    expect(screen.getByRole('region', { name: 'Zurückrufen' })).toBeDefined();
  });

  it('wiederholt nicht, während die Verbindung geprüft wird', async () => {
    const callbacks = fakeCallbacksApi([
      listOf([]),
      listOf([]),
      { status: 'network' },
      listOf([ticket(1)]),
    ]);
    const shell = await renderLiveShell({ callbacks });
    shell.live.set(CALLBACK_CHANGED);
    await settle(5_000);
    await shell.setConnection('checking');
    await settle(20_000);
    expect(callbacks.calls()).toBe(3);
    await shell.setConnection('online');
    await settle();
    expect(callbacks.calls()).toBe(4);
  });

  it('wartet nach einer Bremse so lange, wie der Server nennt', async () => {
    const callbacks = fakeCallbacksApi([
      listOf([]),
      listOf([]),
      { status: 'error', retryAfterSeconds: 6 },
      listOf([ticket(1)]),
    ]);
    const { live } = await renderLiveShell({ callbacks });
    live.set(CALLBACK_CHANGED);
    await settle(5_000);
    await settle(5_900);
    expect(callbacks.calls()).toBe(3);
    await settle(100);
    expect(callbacks.calls()).toBe(4);
  });
});
