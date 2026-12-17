import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OrderCommandResult } from './api/orders';
import { fakeCallbacksApi, listOf, ticket } from './callbacks/callback.test-support';
import { fakeLiveApi, liveState } from './live/live.test-support';
import {
  fakeOrders,
  goTo,
  renderLiveShell,
  settle,
  waitingOrder,
} from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// Die Übersicht lädt nach, sobald der Server eine andere Kennung nennt (ADR 0076): still, und ohne etwas zu stören, das
// gerade offen ist.

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const CHANGED = liveState({ orders_revision: 'orders-2' });
const shownOrder = (number: string) =>
  (screen.getByRole('main').textContent ?? '').includes(number);

describe('Übersicht lädt nach', () => {
  it('lädt beim ersten bekannten Stand und bei jeder anderen Kennung nach, sonst nicht', async () => {
    const { live, orders } = await renderLiveShell();
    // Einmal beim Öffnen, einmal mit dem ersten Stand: Dazwischen kann sich etwas geändert haben.
    expect(orders.loads()).toBe(2);
    await settle(20_000);
    expect(orders.loads()).toBe(2);
    orders.set([waitingOrder()]);
    live.set(CHANGED);
    await settle(5_000);
    expect(orders.loads()).toBe(3);
    expect(shownOrder('0884')).toBe(true);
  });

  it('lädt auch bei gleicher Zahl, wenn die Kennung eine andere ist', async () => {
    const live = fakeLiveApi(liveState({ ringing_count: 1 }));
    const orders = fakeOrders([waitingOrder('0884')]);
    await renderLiveShell({ live, orders });
    orders.set([waitingOrder('0885')]);
    live.set(liveState({ ringing_count: 1, orders_revision: 'orders-2' }));
    await settle(5_000);
    expect(shownOrder('0885')).toBe(true);
    expect(shownOrder('0884')).toBe(false);
  });

  it('lädt nicht doppelt, wenn der Stand beim Öffnen der Übersicht schon bekannt ist', async () => {
    const { orders } = await renderLiveShell({ path: '/heute' });
    expect(orders.loads()).toBe(0);
    await goTo('Bestellungen');
    await settle(20_000);
    expect(orders.loads()).toBe(1);
  });

  it('verliert keine Änderung, die während eines laufenden Abrufs kommt', async () => {
    const { live, orders } = await renderLiveShell();
    orders.hold();
    live.set(CHANGED);
    await settle(5_000);
    live.set(liveState({ orders_revision: 'orders-3' }));
    await settle(5_000);
    expect(orders.loads()).toBe(4);
    // Die ältere Antwort kommt mit dem alten Stand an und zählt nicht mehr.
    await act(async () => orders.release([], [waitingOrder()]));
    await settle();
    expect(shownOrder('0884')).toBe(true);
  });

  it('bringt ein überholtes Neuladen von Hand trotzdem zu Ende, samt Ansage', async () => {
    const { live, orders } = await renderLiveShell({ orders: fakeOrders([], true) });
    const alone = recordLiveTexts();
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    await settle();
    const expected = alone();
    expect(expected.length).toBeGreaterThan(0);

    orders.hold();
    const said = recordLiveTexts();
    fireEvent.click(screen.getByRole('button', { name: 'Neu laden' }));
    live.set(CHANGED);
    await settle(5_000);
    await act(async () => orders.release());
    await settle();
    expect(screen.getByRole('button', { name: 'Neu laden' })).toBeDefined();
    expect(said()).toEqual(expected);
  });

  it('bleibt still und lässt das offene Blatt und den Fokus stehen', async () => {
    const orders = fakeOrders([waitingOrder()]);
    const { live } = await renderLiveShell({ orders });
    const row = document.querySelector('.row__open');
    if (row === null) throw new Error('keine Zeile');
    fireEvent.click(row);
    await settle();
    const sheet = screen.getByRole('dialog');
    const close = within(sheet).getAllByRole('button', { name: /Schließen/ })[0];
    if (close === undefined) throw new Error('kein Knopf zum Schließen');
    close.focus();
    const said = recordLiveTexts();
    orders.set([waitingOrder('0885')]);
    live.set(CHANGED);
    await settle(5_000);
    expect(screen.getByRole('dialog')).toBe(sheet);
    expect(document.activeElement).toBe(close);
    expect(said()).toEqual([]);
    fireEvent.click(close);
    await settle();
  });

  it('lässt eine offene Rückfrage stehen', async () => {
    const orders = fakeOrders([{ ...waitingOrder(), acknowledged: true }]);
    const { live } = await renderLiveShell({ orders });
    const done = within(screen.getByRole('main')).getAllByRole('button', { name: /^Abgeholt/ })[0];
    if (done === undefined) throw new Error('kein Knopf „Abgeholt“');
    fireEvent.click(done);
    await settle();
    const dialog = screen.getByRole('alertdialog');
    const focused = document.activeElement;
    live.set(CHANGED);
    await settle(5_000);
    expect(orders.loads()).toBe(3);
    expect(screen.getByRole('alertdialog')).toBe(dialog);
    expect(document.activeElement).toBe(focused);
  });

  it('stört einen laufenden Befehl nicht', async () => {
    const orders = fakeOrders([waitingOrder()]);
    const { live } = await renderLiveShell({ orders });
    let answer: ((result: OrderCommandResult) => void) | undefined;
    orders.acknowledge.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const button = screen.getAllByRole('button', { name: /^Quittieren/ })[0];
    if (button === undefined) throw new Error('kein Knopf „Quittieren“');
    fireEvent.click(button);
    live.set(CHANGED);
    await settle(5_000);
    expect(screen.getAllByRole('button', { name: /Quittieren läuft/ }).length).toBeGreaterThan(0);
    orders.set([{ ...waitingOrder(), acknowledged: true }]);
    await act(async () => answer?.({ status: 'ok', changed: true }));
    await settle();
    expect(orders.acknowledge).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: /Quittieren/ })).toBeNull();
  });
});

describe('Rückruf-Zettel laden nach', () => {
  it('holt einen neuen Zettel sofort und nicht erst im eigenen Takt', async () => {
    const callbacks = fakeCallbacksApi([listOf([]), listOf([]), listOf([ticket(1)])]);
    const { live } = await renderLiveShell({ callbacks });
    expect(callbacks.calls()).toBe(2);
    live.set(
      liveState({
        callbacks_revision: 'callbacks-2',
        open_callback_ids: [ticket(1).ticket_id],
        open_callback_count: 1,
      }),
    );
    await settle(5_000);
    expect(callbacks.calls()).toBe(3);
    expect(screen.getByRole('region', { name: 'Zurückrufen' })).toBeDefined();
  });
});
