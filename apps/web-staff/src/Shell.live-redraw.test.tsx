import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { fakeLiveApi, liveState } from './live/live.test-support';
import { renderLiveShell, settle } from './live/shell-live.test-support';
import type { NavBarProps } from './NavBar';
import type { NewOrderPageProps } from './new-order/NewOrderPage';
import { resetSheetHistoryState } from './new-order/use-sheet-history';

// Die Abfrage des Stands läuft alle 5 s; ohne Neues darf sie weder die Leiste noch die Eingabe neu zeichnen. Beide sind
// hier um einen Zähler ergänzt, sonst unverändert.

const drawn = vi.hoisted(() => ({ nav: 0, page: 0 }));

vi.mock('./NavBar', async (importOriginal) => {
  const original = await importOriginal<typeof import('./NavBar')>();
  return {
    ...original,
    NavBar(props: NavBarProps) {
      drawn.nav += 1;
      return original.NavBar(props);
    },
  };
});

vi.mock('./new-order/NewOrderPage', async (importOriginal) => {
  const original = await importOriginal<typeof import('./new-order/NewOrderPage')>();
  return {
    ...original,
    NewOrderPage(props: NewOrderPageProps) {
      drawn.page += 1;
      return original.NewOrderPage(props);
    },
  };
});

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(async () => {
  await vi.advanceTimersByTimeAsync(50);
  vi.useRealTimers();
  resetSheetHistoryState();
  window.history.replaceState(null, '', '/');
});

it('zeichnet bei gleicher Antwort nichts neu, bei einer anderen schon', async () => {
  const live = fakeLiveApi(liveState({ ringing_count: 1 }));
  await renderLiveShell({ path: '/neu', live });
  await settle(5_000);
  const before = { ...drawn };
  expect(before.page).toBeGreaterThan(0);
  const calls = live.calls();
  await settle(30_000);
  expect(live.calls()).toBe(calls + 6);
  expect(drawn).toEqual(before);
  live.set(liveState({ ringing_count: 2 }));
  await settle(5_000);
  expect(drawn.nav).toBeGreaterThan(before.nav);
});
