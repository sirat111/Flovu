import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INTAKE_DEVICE_SILENT_AFTER_MS } from '@fluvo/schemas';
import {
  installClientErrorReporter,
  type ClientErrorReporter,
} from './error-report/client-error-report';
import { fakeLiveApi, liveState } from './live/live.test-support';
import { goTo, renderLiveShell, settle } from './live/shell-live.test-support';
import { LIVE_POLL_MS, LIVE_UNKNOWN_AFTER_MS } from './live/use-shell-live';
import { SIGN_OF_LIFE_MS } from './live/use-sign-of-life';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// Das Tablet zeigt dem Server, dass gerade jemand Bestellungen sehen kann: alle 30 s, solange die Annahme sichtbar
// offen steht. Bleibt das Zeichen aus, nimmt die Telefon-KI nichts an. Die Uhr ist gefälscht, der Server ist Ersatz.

let visibility: DocumentVisibilityState = 'visible';
let report: ReturnType<typeof vi.fn<ClientErrorReporter['report']>>;

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  report = vi.fn<ClientErrorReporter['report']>();
  installClientErrorReporter({ report });
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  installClientErrorReporter(null);
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

async function setVisibility(state: DocumentVisibilityState): Promise<void> {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
}

const unheard = () => report.mock.calls.filter(([kind]) => kind === 'client.sign_of_life_failed');

describe('Takt des Lebenszeichens', () => {
  it.each(['/', '/neu', '/heute'] as const)(
    'meldet sich auf %s sofort und dann alle 30 s',
    async (path) => {
      const { live } = await renderLiveShell({ path });
      expect(live.signs()).toBe(1);
      await settle(SIGN_OF_LIFE_MS);
      expect(live.signs()).toBe(2);
      await settle(SIGN_OF_LIFE_MS);
      expect(live.signs()).toBe(3);
    },
  );

  // Ein einzelnes verlorenes Zeichen darf die KI nicht anhalten.
  it('meldet sich mehrmals, bevor der Server das Tablet für still hält', () => {
    expect(INTAKE_DEVICE_SILENT_AFTER_MS / SIGN_OF_LIFE_MS).toBeGreaterThanOrEqual(3);
  });

  it('beginnt beim Wechsel der Ansicht nicht neu', async () => {
    const { live } = await renderLiveShell();
    await goTo('Heute');
    expect(live.signs()).toBe(1);
  });

  it('schweigt bei verborgenem Tab und meldet sich nach der Rückkehr sofort', async () => {
    const { live } = await renderLiveShell();
    await setVisibility('hidden');
    await settle(10 * 60_000);
    expect(live.signs()).toBe(1);
    await setVisibility('visible');
    expect(live.signs()).toBe(2);
  });

  it('schweigt ohne Verbindung und meldet sich nach der Rückkehr sofort', async () => {
    const { live, setConnection } = await renderLiveShell({ connection: 'offline' });
    await settle(5 * 60_000);
    expect(live.signs()).toBe(0);
    await setConnection('online');
    expect(live.signs()).toBe(1);
  });

  // Der Server ist erreichbar, aber das Tablet bekommt keine Bestellungen mehr: Es klingelt nichts, also ist die Annahme
  // nicht besetzt.
  it('schweigt, solange der Stand der Bestellungen nicht abrufbar ist', async () => {
    const { live } = await renderLiveShell();
    live.set({ status: 'error' });
    await settle(LIVE_POLL_MS + LIVE_UNKNOWN_AFTER_MS + LIVE_POLL_MS);
    const before = live.signs();
    await settle(10 * 60_000);
    expect(live.signs()).toBe(before);
    expect(unheard()).toHaveLength(0);

    live.set(liveState());
    await settle(LIVE_POLL_MS);
    expect(live.signs()).toBe(before + 1);
  });

  it('meldet sich bei einem kurzen Aussetzer des Stands weiter', async () => {
    const { live } = await renderLiveShell();
    await settle(SIGN_OF_LIFE_MS - 2 * LIVE_POLL_MS);
    const before = live.signs();
    live.set({ status: 'timeout' });
    await settle(3 * LIVE_POLL_MS);
    expect(live.signs()).toBe(before + 1);
  });

  it('hört mit dem Verlassen der Hülle auf', async () => {
    const { live, unmount } = await renderLiveShell();
    unmount();
    await settle(5 * 60_000);
    expect(live.signs()).toBe(1);
  });
});

describe('Antwort des Servers', () => {
  it('hört auf, wenn das Zeichen dieses Geräts nicht zählt', async () => {
    const live = fakeLiveApi();
    live.answerSigns({ status: 'ok', counts: false });
    await renderLiveShell({ live });
    expect(live.signs()).toBe(1);
    await settle(10 * 60_000);
    await setVisibility('hidden');
    await setVisibility('visible');
    expect(live.signs()).toBe(1);
    // Die Live-Meldung läuft weiter.
    expect(live.calls()).toBeGreaterThan(1);
  });

  it('führt bei abgelaufener Anmeldung zurück zur Anmeldung und schweigt', async () => {
    const live = fakeLiveApi();
    live.answerSigns({ status: 'session_expired' });
    const { onSessionExpired } = await renderLiveShell({ live });
    expect(onSessionExpired).toHaveBeenCalled();
    await settle(5 * 60_000);
    expect(live.signs()).toBe(1);
  });

  it('meldet ein Zeichen, das trotz Verbindung nicht ankommt, einmal je Störung', async () => {
    const live = fakeLiveApi();
    live.answerSigns({ status: 'error' });
    await renderLiveShell({ live });
    await settle(SIGN_OF_LIFE_MS);
    expect(unheard()).toHaveLength(0);
    await settle(10 * 60_000);
    expect(unheard()).toEqual([
      ['client.sign_of_life_failed', { route: '/api/devices/sign-of-life' }],
    ]);

    live.answerSigns({ status: 'ok', counts: true });
    await settle(SIGN_OF_LIFE_MS);
    live.answerSigns({ status: 'timeout' });
    await settle(5 * 60_000);
    expect(unheard()).toHaveLength(2);
  });

  it('meldet ohne Verbindung nichts', async () => {
    const live = fakeLiveApi();
    const { setConnection } = await renderLiveShell({ live });
    await setConnection('offline');
    await settle(10 * 60_000);
    await setConnection('online');
    await settle(SIGN_OF_LIFE_MS);
    expect(unheard()).toHaveLength(0);
  });
});
