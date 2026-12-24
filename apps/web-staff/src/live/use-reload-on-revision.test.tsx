import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  RELOAD_RETRY_MAX_MS,
  RELOAD_RETRY_MS,
  retryDelayMs,
  useReloadOnRevision,
  type ReloadOutcome,
} from './use-reload-on-revision';

// Nachladen bei neuer Kennung (ADR 0076): Die Kennung gilt erst als geladen, wenn das Laden geglückt ist. Die Uhr ist
// gefälscht, das Laden ein Ersatz, dessen Ausgang der Test bestimmt.

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

interface Props {
  readonly revision: string | null;
  readonly blocked?: boolean;
}

const LOADED: ReloadOutcome = { status: 'loaded' };
const FAILED: ReloadOutcome = { status: 'failed' };
const FIRST: Props = { revision: 'a' };

// Jeder Aufruf bleibt offen, bis der Test ihn beantwortet.
function fakeReload() {
  const open: ((outcome: ReloadOutcome) => void)[] = [];
  const retries: boolean[] = [];
  const reload = (retry: boolean) => {
    retries.push(retry);
    return new Promise<ReloadOutcome>((resolve) => open.push(resolve));
  };
  return {
    reload,
    calls: () => retries.length,
    retries,
    running: () => open.length,
    async answer(outcome: ReloadOutcome) {
      const resolve = open.shift();
      if (resolve === undefined) throw new Error('kein Laden offen');
      await act(async () => {
        resolve(outcome);
        await Promise.resolve();
      });
    },
  };
}

function mount(first: string | null, load = fakeReload()) {
  const initialProps: Props = { revision: first };
  const view = renderHook(
    ({ revision, blocked = false }: Props) =>
      useReloadOnRevision(revision, load.reload, { blocked }),
    { initialProps },
  );
  return { load, ...view };
}

async function pass(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

describe('Abstände', () => {
  it('wachsen bis zur Obergrenze', () => {
    expect([1, 2, 3, 4, 5, 9].map((n) => retryDelayMs(n))).toEqual([
      2_000, 4_000, 8_000, 15_000, 15_000, 15_000,
    ]);
    expect(RELOAD_RETRY_MAX_MS).toBe(15_000);
    expect(Math.max(...RELOAD_RETRY_MS)).toBe(RELOAD_RETRY_MAX_MS);
  });

  it('achten auf die Wartezeit des Servers, wenn sie länger ist', () => {
    expect(retryDelayMs(1, 30)).toBe(30_000);
    expect(retryDelayMs(4, 5)).toBe(15_000);
  });
});

describe('Nachladen bei neuer Kennung', () => {
  it('lädt nicht, wenn die Kennung beim Einhängen schon bekannt ist', async () => {
    const { load } = mount('a');
    await pass(60_000);
    expect(load.calls()).toBe(0);
  });

  it('lädt bei der ersten Kennung, wenn beim Einhängen keine bekannt war, und bei jeder anderen', async () => {
    const { load, rerender } = mount(null);
    expect(load.calls()).toBe(0);
    rerender({ revision: 'a' });
    expect(load.calls()).toBe(1);
    await load.answer(LOADED);
    rerender({ revision: 'a' });
    await pass(60_000);
    expect(load.calls()).toBe(1);
    rerender({ revision: 'b' });
    expect(load.calls()).toBe(2);
    expect(load.retries).toEqual([false, false]);
  });

  it('versucht es nach einem Fehler von selbst wieder, bis es geklappt hat', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    await pass(1_999);
    expect(load.calls()).toBe(1);
    await pass(1);
    expect(load.calls()).toBe(2);
    expect(load.retries[1]).toBe(true);
    await load.answer(LOADED);
    await pass(120_000);
    expect(load.calls()).toBe(2);
  });

  it('lässt nach mehreren Fehlern hintereinander wachsende Abstände', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    for (const [index, delay] of [2_000, 4_000, 8_000, 15_000, 15_000].entries()) {
      await load.answer(FAILED);
      await pass(delay - 1);
      expect(load.calls()).toBe(index + 1);
      await pass(1);
      expect(load.calls()).toBe(index + 2);
    }
  });

  it('wartet nach einer Bremse so lange, wie der Server nennt', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer({ status: 'failed', retryAfterSeconds: 30 });
    await pass(29_999);
    expect(load.calls()).toBe(1);
    await pass(1);
    expect(load.calls()).toBe(2);
  });

  it('beginnt bei einer neuen Kennung sofort und wieder mit dem kleinsten Abstand', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    await pass(2_000);
    await load.answer(FAILED);
    rerender({ revision: 'c' });
    expect(load.calls()).toBe(3);
    expect(load.retries[2]).toBe(false);
    await load.answer(FAILED);
    await pass(2_000);
    expect(load.calls()).toBe(4);
  });

  it('startet nie einen zweiten Versuch, solange einer läuft', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    await pass(2_000);
    expect(load.running()).toBe(1);
    await pass(120_000);
    expect(load.calls()).toBe(2);
    expect(load.running()).toBe(1);
  });

  it('verliert keine neuere Kennung, die während des Ladens kommt', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    rerender({ revision: 'c' });
    // Der laufende Abruf kann den Stand davor bringen: sofort ein neuer.
    expect(load.calls()).toBe(2);
    // Der ältere Ausgang zählt nicht mehr, auch nicht als Fehler mit eigenem Zeitgeber.
    await load.answer(FAILED);
    await pass(60_000);
    expect(load.calls()).toBe(2);
    await load.answer(FAILED);
    await pass(2_000);
    expect(load.calls()).toBe(3);
    await load.answer(LOADED);
    await pass(60_000);
    expect(load.calls()).toBe(3);
  });

  it('versucht nach dem Ende der Anmeldung nichts mehr', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer({ status: 'stopped' });
    await pass(120_000);
    rerender({ revision: 'c' });
    await pass(120_000);
    expect(load.calls()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('wiederholt ohne Wachsen, wenn ein anderer Abruf dazwischenkam', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer({ status: 'skipped' });
    await pass(2_000);
    expect(load.calls()).toBe(2);
    await load.answer({ status: 'skipped' });
    await pass(2_000);
    expect(load.calls()).toBe(3);
  });

  it('lässt es, sobald ein anderer Abruf die Kennung geladen hat', async () => {
    const { load, rerender, result } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    act(() => result.current.noteLoaded('b'));
    await pass(120_000);
    expect(load.calls()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('zählt einen Abruf nicht, der eine ältere Kennung geladen hat', async () => {
    const { load, rerender, result } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    act(() => result.current.noteLoaded('a'));
    await pass(2_000);
    expect(load.calls()).toBe(2);
  });

  it('wirft das Laden doch, zählt das als Fehler', async () => {
    let calls = 0;
    const reload = () => {
      calls += 1;
      return Promise.reject(new Error('erfunden'));
    };
    const { rerender } = renderHook(
      ({ revision }: Props) => useReloadOnRevision(revision, reload),
      {
        initialProps: FIRST,
      },
    );
    rerender({ revision: 'b' });
    await pass(0);
    expect(calls).toBe(1);
    await pass(2_000);
    expect(calls).toBe(2);
  });
});

describe('erstes Laden des Aufrufers', () => {
  it('zählt eine bekannte Kennung erst, wenn der erste Abruf geglückt ist', async () => {
    const load = fakeReload();
    const first: Props = { revision: 'a' };
    renderHook(
      ({ revision }: Props) => useReloadOnRevision(revision, load.reload, { loadedAtMount: false }),
      { initialProps: first },
    );
    expect(load.calls()).toBe(1);
    expect(load.retries[0]).toBe(false);
    await load.answer(FAILED);
    await pass(2_000);
    expect(load.calls()).toBe(2);
    await load.answer(LOADED);
    await pass(60_000);
    expect(load.calls()).toBe(2);
  });

  it('wartet ohne bekannte Kennung auf die erste', async () => {
    const load = fakeReload();
    const first: Props = { revision: null };
    renderHook(
      ({ revision }: Props) => useReloadOnRevision(revision, load.reload, { loadedAtMount: false }),
      { initialProps: first },
    );
    await pass(60_000);
    expect(load.calls()).toBe(0);
  });
});

describe('gesperrt', () => {
  it('lädt nicht, solange gesperrt ist, und holt es danach sofort nach', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'a', blocked: true });
    rerender({ revision: 'b', blocked: true });
    await pass(60_000);
    expect(load.calls()).toBe(0);
    rerender({ revision: 'b', blocked: false });
    expect(load.calls()).toBe(1);
  });

  it('hält einen fälligen Versuch zurück und holt ihn nach dem Ende der Sperre nach', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    rerender({ revision: 'b', blocked: true });
    await pass(60_000);
    expect(load.calls()).toBe(1);
    rerender({ revision: 'b', blocked: false });
    expect(load.calls()).toBe(2);
  });

  it('kürzt den Abstand nicht ab, wenn die Sperre vor seinem Ende vorbei ist', async () => {
    const { load, rerender } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    rerender({ revision: 'b', blocked: true });
    await pass(500);
    rerender({ revision: 'b', blocked: false });
    expect(load.calls()).toBe(1);
    await pass(1_500);
    expect(load.calls()).toBe(2);
  });
});

describe('Ausbau', () => {
  it('beendet den Zeitgeber und lädt danach nicht mehr', async () => {
    const { load, rerender, unmount } = mount('a');
    rerender({ revision: 'b' });
    await load.answer(FAILED);
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await pass(120_000);
    expect(load.calls()).toBe(1);
  });

  it('legt keinen Zeitgeber mehr an, wenn der Ausgang erst nach dem Ausbau kommt', async () => {
    const { load, rerender, unmount } = mount('a');
    rerender({ revision: 'b' });
    unmount();
    await load.answer(FAILED);
    expect(vi.getTimerCount()).toBe(0);
  });
});
