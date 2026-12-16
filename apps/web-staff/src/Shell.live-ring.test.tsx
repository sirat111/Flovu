import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { callbackId, fakeLiveApi, fakeTone, liveState } from './live/live.test-support';
import {
  fakeOrders,
  goTo,
  notes,
  renderLiveShell,
  settle,
  waitingOrder,
} from './live/shell-live.test-support';
import { LIVE_UNKNOWN_AFTER_MS } from './live/use-shell-live';
import { TOUCH_WITHOUT_CLICK_MS } from './live/use-sound';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// Klingeln, Rückruf-Ton, gesperrter Ton und Bildschirm (ADR 0076). Was klingelt, entscheidet allein der Server.

const RINGING = liveState({ ringing_count: 1 });
const LOCKED = 'Ton ist aus. Neue Bestellungen klingeln nicht.';
const WAITING = '1 neue Bestellung wartet auf Quittieren.';
const STALE = 'Neue Bestellungen erscheinen gerade nicht von selbst.';

let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

describe('Klingeln', () => {
  it.each(['/', '/neu', '/heute'] as const)(
    'klingelt auf %s, bis der Server nichts mehr nennt',
    async (path) => {
      const { live, tone } = await renderLiveShell({ path });
      expect(tone.rings()).toBe(0);
      live.set(RINGING);
      await settle(5_000);
      expect(tone.rings()).toBe(1);
      await settle(20_000);
      expect(tone.rings()).toBe(1);
      live.set(liveState());
      await settle(5_000);
      expect(tone.rings()).toBe(0);
    },
  );

  it.each(['offline', 'degraded'] as const)(
    'verstummt bei „%s“ und klingelt erst mit frischer Antwort wieder',
    async (connection) => {
      const live = fakeLiveApi(RINGING);
      const { tone, setConnection } = await renderLiveShell({ live });
      expect(tone.rings()).toBe(1);
      await setConnection(connection);
      expect(tone.rings()).toBe(0);
      live.hold();
      await setConnection('online');
      expect(tone.rings()).toBe(0);
      await act(async () => live.release(RINGING));
      await settle();
      expect(tone.rings()).toBe(1);
    },
  );

  it('klingelt bei einer Störung weiter, bis der Stand als nicht abrufbar gilt', async () => {
    const live = fakeLiveApi(RINGING);
    const { tone } = await renderLiveShell({ live, path: '/neu' });
    live.set({ status: 'error' });
    // Die erste Abfrage scheitert nach 5 s.
    await settle(5_000 + LIVE_UNKNOWN_AFTER_MS - 1_000);
    expect(tone.rings()).toBe(1);
    expect(notes().textContent).toContain(WAITING);
    expect(notes().textContent).not.toContain(STALE);
    await settle(1_000);
    expect(tone.rings()).toBe(0);
    expect(notes().textContent).toContain(STALE);
  });

  it('verstummt beim Aushängen und klingelt auch im StrictMode nur einmal', async () => {
    const { tone, unmount } = await renderLiveShell({ live: fakeLiveApi(RINGING), strict: true });
    expect(tone.rings()).toBe(1);
    unmount();
    expect(tone.rings()).toBe(0);
  });

  it('fragt nach dem eigenen Quittieren sofort', async () => {
    const live = fakeLiveApi(RINGING);
    const orders = fakeOrders([waitingOrder()]);
    const { tone } = await renderLiveShell({ live, orders });
    const before = live.calls();
    live.set(liveState({ orders_revision: 'orders-2' }));
    const button = screen.getAllByRole('button', { name: /Quittieren/ })[0];
    if (button === undefined) throw new Error('kein Knopf „Quittieren“');
    fireEvent.click(button);
    await settle();
    expect(orders.acknowledge).toHaveBeenCalledTimes(1);
    expect(live.calls()).toBe(before + 1);
    expect(tone.rings()).toBe(0);
  });

  it('lädt die App nicht neu, solange es klingelt', async () => {
    const { live, holds } = await renderLiveShell();
    expect(holds.isHeld()).toBe(false);
    live.set(RINGING);
    await settle(5_000);
    expect(holds.isHeld()).toBe(true);
    live.set(liveState());
    await settle(5_000);
    expect(holds.isHeld()).toBe(false);
  });
});

describe('Ton für einen neuen Rückruf', () => {
  const withCallbacks = (...ids: number[]) =>
    liveState({ open_callback_ids: ids.map(callbackId), open_callback_count: ids.length });

  it('klingt einmal je neuer Kennung, beim ersten Stand nicht', async () => {
    const { live, tone } = await renderLiveShell({ live: fakeLiveApi(withCallbacks(1)) });
    expect(tone.player.playCallback).not.toHaveBeenCalled();
    live.set(withCallbacks(2, 1));
    await settle(10_000);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
    live.set(withCallbacks(2));
    await settle(5_000);
    live.set(withCallbacks(2, 1));
    await settle(5_000);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
  });

  it('klingt bei gleicher Zahl, wenn ein anderer Zettel dazukam, und lässt die Schleife laufen', async () => {
    const { live, tone } = await renderLiveShell({
      live: fakeLiveApi({ ...withCallbacks(1), ringing_count: 1 }),
      strict: true,
    });
    live.set({ ...withCallbacks(2), ringing_count: 1 });
    await settle(5_000);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
    expect(tone.rings()).toBe(1);
  });

  it('hält einen alten Zettel nicht für neu, der in eine gekürzte Liste nachrückt', async () => {
    const { live, tone } = await renderLiveShell({
      live: fakeLiveApi({ ...withCallbacks(3, 2), open_callback_count: 3 }),
    });
    live.set({ ...withCallbacks(2, 1), open_callback_count: 2 });
    await settle(5_000);
    expect(tone.player.playCallback).not.toHaveBeenCalled();
    live.set({ ...withCallbacks(4, 2), open_callback_count: 3 });
    await settle(5_000);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
  });
});

describe('Ton gesperrt', () => {
  it.each(['/', '/neu', '/heute'] as const)(
    'sagt es auf %s, bevor etwas klingelt, und schaltet per Knopf ein',
    async (path) => {
      const { tone } = await renderLiveShell({ path, tone: fakeTone('locked') });
      expect(notes().textContent).toContain(LOCKED);
      const button = within(notes()).getByRole('button', { name: 'Ton einschalten' });
      button.focus();
      fireEvent.pointerUp(button);
      fireEvent.click(button);
      await settle();
      expect(tone.player.enable).toHaveBeenCalledTimes(1);
      expect(tone.player.unlock).not.toHaveBeenCalled();
      expect(notes().textContent).not.toContain(LOCKED);
      // Der Knopf ist weg: Der Fokus steht auf der Hauptüberschrift statt im Leeren.
      expect(document.activeElement?.tagName).toBe('H1');
    },
  );

  it.each(['pointerUp', 'click', 'keyDown'] as const)(
    'schaltet bei einer anderen Berührung oder Taste still frei (%s)',
    async (kind) => {
      const { tone } = await renderLiveShell({ tone: fakeTone('locked') });
      fireEvent[kind](screen.getByRole('main'));
      // Ohne folgenden Klick zählt das Loslassen erst nach kurzer Zeit.
      await settle(kind === 'pointerUp' ? TOUCH_WITHOUT_CLICK_MS : 20);
      expect(tone.player.unlock).toHaveBeenCalled();
      expect(tone.player.enable).not.toHaveBeenCalled();
      expect(notes().textContent).not.toContain(LOCKED);
    },
  );

  it('bietet keinen Knopf an, wenn das Gerät keinen Ton kann', async () => {
    await renderLiveShell({ tone: fakeTone('broken') });
    expect(notes().textContent).toContain(LOCKED);
    expect(within(notes()).queryByRole('button')).toBeNull();
  });

  it('prüft nach der Rückkehr in den Tab neu', async () => {
    const { tone } = await renderLiveShell();
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(tone.player.recheck).toHaveBeenCalledTimes(1);
  });
});

describe('Bildschirm', () => {
  it('bleibt in jeder Ansicht an, auch wenn nichts klingelt, bis die Hülle geht', async () => {
    const { wakeLock, unmount } = await renderLiveShell();
    expect(wakeLock.held()).toBe(1);
    await goTo('Heute');
    expect(wakeLock.held()).toBe(1);
    expect(wakeLock.requests()).toBe(1);
    unmount();
    expect(wakeLock.held()).toBe(0);
  });
});
