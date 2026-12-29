import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLiveApi, fakeTone, liveState } from './live/live.test-support';
import { fakeOrders, renderLiveShell, settle, waitingOrder } from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// Live-Meldung im Betreiber-Zugriff (ADR 0075, ADR 0076): Die Hülle baut keine Leitung auf, fragt den Stand nicht ab und
// klingelt nicht. Im Zugriff gibt es keine Anfragen im Takt, sonst liefe der Leerlauf am Server nie ab; eine offene
// Leitung könnte über das Ende des Zugriffs hinaus melden. Quittieren ist ohnehin gesperrt. Ohne Zugriff bleibt alles,
// wie es ist.

const RINGING = liveState({ ringing_count: 1 });
const SOUND_OFF = 'Ton ist aus. Neue Bestellungen klingeln nicht.';

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => 'visible',
  });
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

function acknowledgeButton(): HTMLElement {
  const bar = screen.getByRole('region', { name: 'Jetzt' });
  return within(bar).getByRole('button', { name: /quittieren/i });
}

describe('Live-Meldung im Betreiber-Zugriff', () => {
  it('baut keine Leitung auf, fragt nichts ab und klingelt nicht, auch nicht in 20 Minuten', async () => {
    const live = fakeLiveApi(RINGING);
    const { streams, tone, wakeLock } = await renderLiveShell({
      live,
      orders: fakeOrders([waitingOrder()]),
      locked: true,
    });

    expect(streams.opened).toHaveLength(0);
    expect(live.calls()).toBe(0);
    expect(tone.rings()).toBe(0);
    expect(acknowledgeButton().classList.contains('btn--ringing')).toBe(false);

    await settle(20 * 60_000);

    expect(streams.opened).toHaveLength(0);
    expect(live.calls()).toBe(0);
    // Der Betreiber ist nicht die Annahme: Sein Blick macht das Restaurant nicht erreichbar.
    expect(live.signs()).toBe(0);
    expect(tone.rings()).toBe(0);
    expect(tone.player.playCallback).not.toHaveBeenCalled();
    expect(wakeLock.requests()).toBe(0);
  });

  it('bittet nicht, den Ton einzuschalten', async () => {
    await renderLiveShell({ tone: fakeTone('locked'), locked: true });

    expect(screen.queryAllByText(SOUND_OFF)).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Ton einschalten' })).toBeNull();
  });

  it('meldet ohne Zugriff wie bisher: Leitung, Abfrage, Klingeln', async () => {
    const live = fakeLiveApi(RINGING);
    const { streams, tone } = await renderLiveShell({
      live,
      orders: fakeOrders([waitingOrder()]),
    });

    expect(streams.live()).toHaveLength(1);
    expect(live.calls()).toBeGreaterThan(0);
    expect(tone.rings()).toBe(1);
    expect(acknowledgeButton().classList.contains('btn--ringing')).toBe(true);
  });
});
