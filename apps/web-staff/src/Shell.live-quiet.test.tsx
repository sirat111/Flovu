import { fireEvent, screen, within } from '@testing-library/react';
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
import { QUIET_MS } from './live/use-shell-live';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// „1 Minute stumm“ (WCAG 1.4.2): hält das Klingeln auf diesem Gerät an, ohne etwas zu quittieren. Uhr gefälscht.

const ringing = (n: number) => liveState({ ringing_count: n });
const QUIET_TEXT = 'Ton ist kurz stumm.';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const hush = () => within(notes()).getByRole('button', { name: '1 Minute stumm' });
const unhush = () => within(notes()).getByRole('button', { name: 'Ton wieder an' });
const anyQuietButton = () =>
  within(notes()).queryByRole('button', { name: /1 Minute stumm|Ton wieder an/ });

async function press(button: HTMLElement): Promise<void> {
  button.focus();
  fireEvent.click(button);
  await settle();
}

async function renderQuiet(options: Parameters<typeof renderLiveShell>[0] = {}) {
  const shell = await renderLiveShell({ live: fakeLiveApi(ringing(1)), ...options });
  expect(shell.tone.rings()).toBe(1);
  await press(hush());
  expect(shell.tone.rings()).toBe(0);
  return shell;
}

describe('1 Minute stumm', () => {
  it.each(['/', '/neu', '/heute'] as const)(
    'hält auf %s nur den Ton an und behält Knopf und Fokus',
    async (path) => {
      const orders = fakeOrders([waitingOrder()]);
      const { live, tone } = await renderLiveShell({ path, live: fakeLiveApi(ringing(1)), orders });
      expect(tone.rings()).toBe(1);
      expect(notes().textContent).not.toContain(QUIET_TEXT);
      const button = hush();
      const calls = live.calls();
      await press(button);
      expect(tone.rings()).toBe(0);
      expect(live.calls()).toBe(calls);
      expect(orders.acknowledge).not.toHaveBeenCalled();
      expect(notes().textContent).toContain(QUIET_TEXT);
      if (path !== '/') {
        expect(notes().textContent).toContain('1 neue Bestellung wartet auf Quittieren.');
        expect(within(notes()).getByRole('button', { name: 'Zur Übersicht' })).toBeDefined();
      }
      expect(unhush()).toBe(button);
      expect(document.activeElement).toBe(button);
      await press(button);
      expect(tone.rings()).toBe(1);
      expect(hush()).toBe(button);
      expect(document.activeElement).toBe(button);
      expect(notes().textContent).not.toContain(QUIET_TEXT);
    },
  );

  it('steht nur da, solange etwas klingelt', async () => {
    const { live } = await renderLiveShell();
    expect(anyQuietButton()).toBeNull();
    live.set(ringing(1));
    await settle(5_000);
    expect(hush()).toBeDefined();
    live.set(liveState());
    await settle(5_000);
    expect(anyQuietButton()).toBeNull();
  });

  it.each(['checking', 'locked', 'broken'] as const)(
    'steht nicht da, wenn kein Ton läuft (%s)',
    async (sound) => {
      await renderLiveShell({ live: fakeLiveApi(ringing(1)), tone: fakeTone(sound) });
      expect(anyQuietButton()).toBeNull();
    },
  );

  it('klingelt nach einer Minute wieder, wenn noch etwas wartet', async () => {
    const { tone } = await renderQuiet();
    await settle(QUIET_MS - 100);
    expect(tone.rings()).toBe(0);
    await settle(100);
    expect(tone.rings()).toBe(1);
    expect(hush()).toBeDefined();
  });

  it('zählt die Minute nach erneutem Stummschalten neu', async () => {
    const { tone } = await renderQuiet();
    await settle(QUIET_MS / 2);
    await press(unhush());
    await press(hush());
    await settle(QUIET_MS - 1_000);
    expect(tone.rings()).toBe(0);
    await settle(1_000);
    expect(tone.rings()).toBe(1);
  });

  it('klingelt sofort, wenn eine weitere Bestellung dazukommt', async () => {
    const { live, tone } = await renderQuiet({ live: fakeLiveApi(ringing(3)) });
    live.set(ringing(2));
    await settle(5_000);
    expect(tone.rings()).toBe(0);
    live.set(ringing(3));
    await settle(5_000);
    expect(tone.rings()).toBe(1);
  });

  it('endet mit der letzten wartenden Bestellung; die nächste klingelt sofort', async () => {
    const { live, tone } = await renderQuiet();
    live.set(liveState());
    await settle(5_000);
    live.set(ringing(1));
    await settle(5_000);
    expect(tone.rings()).toBe(1);
  });

  it('bleibt bei gleicher Zahl höchstens bis zum Ablauf stumm, auch wenn eine andere Bestellung wartet', async () => {
    const { live, tone } = await renderQuiet();
    live.set({ ...ringing(1), orders_revision: 'orders-2' });
    await settle(10_000);
    expect(tone.rings()).toBe(0);
    await settle(QUIET_MS - 10_000);
    expect(tone.rings()).toBe(1);
  });

  it('lässt den Ton für einen neuen Rückruf hörbar', async () => {
    const { live, tone } = await renderQuiet();
    live.set({ ...ringing(1), open_callback_ids: [callbackId(1)], open_callback_count: 1 });
    await settle(5_000);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
    expect(tone.rings()).toBe(0);
  });

  it('bleibt über den Wechsel der Ansicht bestehen und endet zur selben Zeit', async () => {
    const { tone } = await renderQuiet();
    await settle(30_000);
    await goTo('Heute');
    expect(tone.rings()).toBe(0);
    expect(unhush()).toBeDefined();
    await settle(30_000);
    expect(tone.rings()).toBe(1);
  });

  it('gilt auch im StrictMode einmal und bis zum Ablauf', async () => {
    const { tone, unmount } = await renderQuiet({ strict: true });
    await settle(QUIET_MS);
    expect(tone.rings()).toBe(1);
    unmount();
    expect(tone.rings()).toBe(0);
  });

  it('läuft ohne Verbindung weiter und gibt den Fokus des Knopfs ab', async () => {
    const { tone, setConnection } = await renderQuiet();
    expect(document.activeElement).toBe(unhush());
    await setConnection('offline');
    expect(anyQuietButton()).toBeNull();
    expect(document.activeElement?.tagName).toBe('H1');
    await settle(20_000);
    await setConnection('online');
    expect(tone.rings()).toBe(0);
    expect(unhush()).toBeDefined();
    await settle(QUIET_MS - 20_000);
    expect(tone.rings()).toBe(1);
  });

  it('klingelt nach Ablauf nicht mehr, wenn die Sitzung inzwischen abgelaufen ist', async () => {
    const { live, tone } = await renderQuiet();
    live.set({ status: 'session_expired' });
    await settle(5_000);
    expect(anyQuietButton()).toBeNull();
    await settle(QUIET_MS);
    expect(tone.rings()).toBe(0);
  });

  it('hält das Neuladen der App weiter auf', async () => {
    const { holds } = await renderQuiet();
    expect(holds.isHeld()).toBe(true);
  });
});

describe('Ansage zum Stummschalten', () => {
  it('kommt je Tipp einmal, beim Ablauf nicht', async () => {
    await renderLiveShell({ live: fakeLiveApi(ringing(1)) });
    const said = recordLiveTexts();
    await press(hush());
    expect(said()).toEqual(['Ton 1 Minute stumm.']);
    await press(unhush());
    expect(said()).toEqual(['Ton 1 Minute stumm.', 'Ton wieder an.']);
    await press(hush());
    await settle(QUIET_MS);
    expect(said()).toEqual(['Ton 1 Minute stumm.', 'Ton wieder an.', 'Ton 1 Minute stumm.']);
    expect(screen.queryByText('Ton 1 Minute stumm.')).toBeNull();
  });
});
