import { fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeLiveApi, fakeTone, liveState } from './live/live.test-support';
import {
  fakeOrders,
  notes,
  renderLiveShell,
  settle,
  waitingOrder,
} from './live/shell-live.test-support';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// Solange es klingelt, leuchtet „Quittieren“ in der Jetzt-Leiste (ADR 0076 Punkt 5): ein Blickfang neben dem Ton. Er
// endet mit dem Ton, auch bei „1 Minute stumm“ (WCAG 2.2.2). Die Knöpfe in den Zeilen bleiben ruhig. Uhr gefälscht.

const RINGING = 'btn--ringing';
const ringing = (n: number) => liveState({ ringing_count: n });

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

const barButton = () =>
  within(screen.getByRole('region', { name: 'Jetzt' })).getByRole('button', {
    name: /^Quittieren/,
  });

async function press(name: string): Promise<void> {
  fireEvent.click(within(notes()).getByRole('button', { name }));
  await settle();
}

describe('Quittieren leuchtet', () => {
  it('solange es klingelt, und nicht, während der Ton eine Minute stumm ist', async () => {
    await renderLiveShell({ live: fakeLiveApi(ringing(1)), orders: fakeOrders([waitingOrder()]) });
    expect(barButton().classList.contains(RINGING)).toBe(true);

    await press('1 Minute stumm');
    expect(barButton().classList.contains(RINGING)).toBe(false);

    await press('Ton wieder an');
    expect(barButton().classList.contains(RINGING)).toBe(true);
  });

  it('nicht, wenn der Server nichts klingeln lässt, auch wenn eine Bestellung wartet', async () => {
    const orders = fakeOrders([waitingOrder()]);
    const { live } = await renderLiveShell({ live: fakeLiveApi(ringing(1)), orders });
    live.set(liveState());
    await settle(5_000);
    expect(barButton().classList.contains(RINGING)).toBe(false);
  });

  it('auch wenn der Browser den Ton noch sperrt: Dann ist das Leuchten das einzige Zeichen', async () => {
    await renderLiveShell({
      live: fakeLiveApi(ringing(1)),
      orders: fakeOrders([waitingOrder()]),
      tone: fakeTone('locked'),
    });
    expect(barButton().classList.contains(RINGING)).toBe(true);
  });

  it('nur in der Jetzt-Leiste, nicht in den Zeilen', async () => {
    await renderLiveShell({
      live: fakeLiveApi(ringing(2)),
      orders: fakeOrders([waitingOrder('0884'), waitingOrder('0885')]),
    });
    const lit = document.querySelectorAll(`.${RINGING}`);
    expect([...lit]).toEqual([barButton()]);
  });
});
