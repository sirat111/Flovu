import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BACKGROUND_POLL_MS,
  BACKGROUND_UNKNOWN_AFTER_MS,
  useBackgroundPoll,
  type PollAnswer,
} from './use-background-poll';

// Was eine Abfrage zusätzlich verlangen kann (Live-Meldung, ADR 0076): einen eigenen Takt, der sich ändern darf, das
// Weiterfragen bei verborgenem Tab und eine eigene Frist ab dem ersten Fehlschlag. Die Uhr ist gefälscht.

interface Props {
  readonly intervalMs?: number;
  readonly whileHidden?: boolean;
  readonly unknownAfterFailingMs?: number;
  readonly offline?: boolean;
}

let visibility: DocumentVisibilityState = 'visible';
function setVisibility(state: DocumentVisibilityState): void {
  visibility = state;
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function setup(initialProps: Props = {}) {
  let answer: PollAnswer<string> = { status: 'ok', value: 'stand' };
  const ask = vi.fn(() => Promise.resolve(answer));
  const onValue = vi.fn<(value: string) => void>();
  const hook = renderHook(
    (props: Props) => useBackgroundPoll(ask, { onValue, route: '/api/live/state', ...props }),
    { initialProps },
  );
  return {
    ...hook,
    ask,
    answerWith(next: PollAnswer<string>) {
      answer = next;
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Takt', () => {
  it('bleibt ohne Angabe beim gemeinsamen Takt', async () => {
    const { ask } = setup();
    await advance(BACKGROUND_POLL_MS - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it('wechselt, ohne neu zu beginnen oder den Stand zu vergessen', async () => {
    const { ask, rerender, result, answerWith } = setup({ intervalMs: 5_000 });
    await advance(10_000);
    expect(ask).toHaveBeenCalledTimes(3);
    answerWith({ status: 'error' });
    await advance(BACKGROUND_UNKNOWN_AFTER_MS);
    const since = result.current.unknownSince;
    expect(since).not.toBeNull();
    ask.mockClear();

    rerender({ intervalMs: 30_000 });
    await advance();
    expect(ask).not.toHaveBeenCalled();
    expect(result.current.unknownSince).toBe(since);
    await advance(30_000);
    expect(ask).toHaveBeenCalledTimes(1);

    rerender({ intervalMs: 5_000 });
    await advance(5_000);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe('verborgener Tab', () => {
  it('ruht ohne Angabe', async () => {
    const { ask } = setup();
    await advance();
    setVisibility('hidden');
    await advance(5 * BACKGROUND_POLL_MS);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('fragt auf Wunsch weiter, sagt auch dann die Störung und fragt bei der Rückkehr sofort', async () => {
    const { ask, result, answerWith } = setup({ intervalMs: 5_000, whileHidden: true });
    await advance();
    setVisibility('hidden');
    answerWith({ status: 'error' });
    await advance(BACKGROUND_UNKNOWN_AFTER_MS);
    expect(ask.mock.calls.length).toBeGreaterThan(10);
    expect(result.current.unknownSince).not.toBeNull();
    const before = ask.mock.calls.length;
    setVisibility('visible');
    await advance();
    expect(ask).toHaveBeenCalledTimes(before + 1);
  });
});

describe('eigene Frist ab der ersten gescheiterten Abfrage', () => {
  const GRACE = { intervalMs: 5_000, unknownAfterFailingMs: 20_000, whileHidden: true };
  const FAILED: PollAnswer<string> = { status: 'error' };
  const OK: PollAnswer<string> = { status: 'ok', value: 'stand' };

  it('zählt nicht ab der letzten gelungenen und nennt deren Zeit', async () => {
    const { result, answerWith } = setup({ ...GRACE, intervalMs: 30_000 });
    const lastOk = new Date().toISOString();
    await advance();
    answerWith(FAILED);
    await advance(30_000);
    expect(result.current.unknownSince).toBeNull();
    await advance(30_000);
    expect(result.current.unknownSince).toBe(lastOk);
  });

  it('gilt auf den Takt genau', async () => {
    const { result, answerWith } = setup(GRACE);
    await advance();
    answerWith(FAILED);
    await advance(5_000 + 19_000);
    expect(result.current.unknownSince).toBeNull();
    await advance(1_000);
    expect(result.current.unknownSince).not.toBeNull();
  });

  it('beginnt nach jeder gelungenen Abfrage neu', async () => {
    const { result, answerWith } = setup(GRACE);
    await advance();
    for (let i = 0; i < 4; i += 1) {
      answerWith(FAILED);
      await advance(15_000);
      answerWith(OK);
      await advance(5_000);
    }
    expect(result.current.unknownSince).toBeNull();
  });

  it('zählt den Beginn einer hängenden Abfrage, nicht ihr Ende', async () => {
    const { result, ask } = setup(GRACE);
    await advance();
    ask.mockImplementation(
      () => new Promise((resolve) => setTimeout(() => resolve({ status: 'timeout' }), 10_000)),
    );
    await advance(5_000 + 19_000);
    expect(result.current.unknownSince).toBeNull();
    await advance(1_000);
    expect(result.current.unknownSince).not.toBeNull();
  });

  it('vergisst eine Störung, wenn die Verbindung abreißt', async () => {
    const { result, answerWith, rerender } = setup({ ...GRACE, offline: false });
    await advance();
    answerWith(FAILED);
    await advance(30_000);
    expect(result.current.unknownSince).not.toBeNull();
    rerender({ ...GRACE, offline: true });
    await advance(120_000);
    expect(result.current.unknownSince).toBeNull();
    rerender({ ...GRACE, offline: false });
    await advance(19_000);
    expect(result.current.unknownSince).toBeNull();
    await advance(1_000);
    expect(result.current.unknownSince).not.toBeNull();
  });
});
