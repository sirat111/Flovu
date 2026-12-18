import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LIVE_STREAM_BEAT_MS, LIVE_STREAM_SILENCE_MS } from '@fluvo/schemas';
import { fakeLiveApi, liveState } from './live/live.test-support';
import { STREAM_RETRY_MS } from './live/live-stream';
import { goTo, notes, renderLiveShell, settle } from './live/shell-live.test-support';
import { LIVE_POLL_MS, LIVE_UNKNOWN_AFTER_MS } from './live/use-shell-live';
import { resetSheetHistoryState } from './new-order/use-sheet-history';
import { recordLiveTexts } from '../test/live-regions';

// Die Hülle fragt den Stand in jeder Ansicht ab (ADR 0076): alle 5 s ohne stehende Leitung, alle 30 s mit. Die Uhr ist
// gefälscht, Server und Leitung sind Ersatz.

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

async function emit(run: () => void): Promise<void> {
  act(run);
  await settle();
}

describe('Takt der Abfrage', () => {
  it.each(['/', '/neu', '/heute'] as const)('fragt auf %s alle 5 s ohne Leitung', async (path) => {
    const { live } = await renderLiveShell({ path });
    expect(live.calls()).toBe(1);
    await settle(10_000);
    expect(live.calls()).toBe(3);
  });

  it('fragt über den Wechsel der Ansicht hinweg weiter, ohne neu zu beginnen', async () => {
    const { live } = await renderLiveShell();
    await goTo('Heute');
    expect(live.calls()).toBe(1);
    await settle(5_000);
    expect(live.calls()).toBe(2);
  });

  it('fragt auch bei verborgenem Tab', async () => {
    const { live } = await renderLiveShell();
    await emit(() => {
      visibility = 'hidden';
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await settle(10_000);
    expect(live.calls()).toBeGreaterThanOrEqual(3);
  });

  it('fragt mit stehender Leitung nur alle 30 s, dafür bei jedem Anstoß sofort', async () => {
    const { live, streams } = await renderLiveShell();
    await emit(() => streams.last().emit('ready'));
    expect(live.calls()).toBe(2);
    await settle(LIVE_STREAM_BEAT_MS);
    expect(live.calls()).toBe(2);
    await emit(() => streams.last().emit('beat'));
    await settle(5_000);
    expect(live.calls()).toBe(3);
    await emit(() => streams.last().emit('reload'));
    expect(live.calls()).toBe(4);
  });

  it('fragt nach dem Verlust der Leitung wieder alle 5 s', async () => {
    const { live, streams } = await renderLiveShell();
    await emit(() => streams.last().emit('ready'));
    await emit(() => streams.last().reject());
    const before = live.calls();
    await settle(10_000);
    expect(live.calls()).toBe(before + 2);
    await settle(STREAM_RETRY_MS);
    expect(streams.opened).toHaveLength(2);
  });

  it('fragt nach ausbleibendem Herzschlag wieder alle 5 s und verbindet neu', async () => {
    const { live, streams } = await renderLiveShell();
    await emit(() => streams.last().emit('ready'));
    await settle(LIVE_STREAM_SILENCE_MS);
    expect(streams.opened).toHaveLength(2);
    const before = live.calls();
    await settle(10_000);
    expect(live.calls()).toBe(before + 2);
  });

  it('fragt nach einer gescheiterten Abfrage alle 5 s, bis wieder eine gelingt, auch mit stehender Leitung', async () => {
    const { live, streams } = await renderLiveShell();
    await emit(() => streams.last().emit('ready'));
    live.set({ status: 'error' });
    await emit(() => streams.last().emit('reload'));
    const failed = live.calls();
    await settle(10_000);
    expect(live.calls()).toBe(failed + 2);
    live.set(liveState());
    await settle(5_000);
    expect(live.calls()).toBe(failed + 3);
    await settle(20_000);
    expect(live.calls()).toBe(failed + 3);
  });

  it('verliert keinen Anstoß, der während einer Abfrage kommt', async () => {
    const { live, streams, tone } = await renderLiveShell();
    live.hold();
    await emit(() => streams.last().emit('ready'));
    await emit(() => streams.last().emit('reload'));
    expect(live.calls()).toBe(2);
    live.set(liveState({ ringing_count: 1 }));
    await emit(() => live.release(liveState()));
    expect(live.calls()).toBe(3);
    expect(tone.rings()).toBe(1);
  });

  it('hält im StrictMode genau eine Leitung', async () => {
    const { streams, unmount } = await renderLiveShell({ strict: true });
    expect(streams.live()).toHaveLength(1);
    unmount();
    expect(streams.live()).toHaveLength(0);
  });

  it('schließt die Leitung ohne Verbindung und fragt nach der Rückkehr sofort', async () => {
    const { live, streams, setConnection } = await renderLiveShell();
    await setConnection('offline');
    expect(streams.live()).toHaveLength(0);
    await settle(20_000);
    expect(live.calls()).toBe(1);
    await setConnection('online');
    expect(live.calls()).toBe(2);
    expect(streams.live()).toHaveLength(1);
  });
});

describe('Stand nicht abrufbar', () => {
  // Die erste Abfrage nach dem Wechsel scheitert im nächsten Takt, 5 s später.
  const FIRST_FAILURE_MS = 5_000;

  it('sagt es sichtbar und einmal hörbar, in jeder Ansicht, und nimmt es wieder zurück', async () => {
    const { live, tone } = await renderLiveShell();
    live.set({ status: 'error' });
    const said = recordLiveTexts();
    await settle(FIRST_FAILURE_MS + LIVE_UNKNOWN_AFTER_MS - 1_000);
    expect(notes().textContent).not.toContain(STALE);
    expect(tone.player.playCallback).not.toHaveBeenCalled();
    await settle(1_000);
    expect(notes().textContent).toContain(STALE);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
    await settle(60_000);
    await goTo('Heute');
    expect(notes().textContent).toContain(STALE);
    expect(said().filter((text) => text.includes(STALE))).toHaveLength(1);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
    live.set(liveState());
    await settle(5_000);
    expect(notes().textContent).not.toContain(STALE);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
  });

  it('kommt auch bei stehender Leitung 20 s nach der ersten gescheiterten Abfrage', async () => {
    const { live, streams } = await renderLiveShell({ strict: true });
    await emit(() => streams.last().emit('ready'));
    live.set({ status: 'timeout' });
    await emit(() => streams.last().emit('reload'));
    await settle(LIVE_UNKNOWN_AFTER_MS - 1_000);
    expect(notes().textContent).not.toContain(STALE);
    await settle(1_000);
    expect(notes().textContent).toContain(STALE);
  });

  it('bleibt bei einem kurzen Neustart des Servers aus, auch wenn es mehrere gibt', async () => {
    const { live, tone } = await renderLiveShell();
    for (let i = 0; i < 4; i += 1) {
      live.set({ status: 'error' });
      await settle(10_000);
      live.set(liveState());
      await settle(5_000);
      expect(notes().textContent).not.toContain(STALE);
    }
    expect(tone.player.playCallback).not.toHaveBeenCalled();
  });

  it('schweigt dazu ohne Verbindung; nach der Rückkehr beginnt die Frist neu', async () => {
    const { live, tone, setConnection } = await renderLiveShell();
    live.set({ status: 'network' });
    await settle(FIRST_FAILURE_MS);
    await setConnection('offline');
    await settle(120_000);
    expect(notes().textContent).not.toContain(STALE);
    live.hold();
    await setConnection('online');
    expect(notes().textContent).not.toContain(STALE);
    await act(async () => live.release({ status: 'error' }));
    await settle();
    expect(notes().textContent).not.toContain(STALE);
    expect(tone.player.playCallback).not.toHaveBeenCalled();
    // Geprüft wird im Takt, also höchstens einen Takt später.
    await settle(LIVE_UNKNOWN_AFTER_MS + LIVE_POLL_MS);
    expect(notes().textContent).toContain(STALE);
    expect(tone.player.playCallback).toHaveBeenCalledTimes(1);
  });
});

describe('Sitzung', () => {
  it('meldet eine abgelaufene Sitzung nach oben und hört auf', async () => {
    const live = fakeLiveApi(liveState({ ringing_count: 1 }));
    const { tone, streams, onSessionExpired } = await renderLiveShell({ live });
    expect(tone.rings()).toBe(1);
    live.set({ status: 'session_expired' });
    await settle(5_000);
    expect(onSessionExpired).toHaveBeenCalledTimes(1);
    expect(tone.rings()).toBe(0);
    expect(streams.live()).toHaveLength(0);
    const calls = live.calls();
    await settle(60_000);
    expect(live.calls()).toBe(calls);
  });
});
