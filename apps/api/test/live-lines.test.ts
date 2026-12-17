import { LIVE_STREAM_BEAT_MS } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  createLiveLines,
  LIVE_SESSION_CHECK_MS,
  type LineOutput,
  type LineRequest,
  type LiveLineLimits,
} from '../src/live-lines.js';
import { fakeSignals, tickerByHand } from './helpers/live-line.js';

// Verwaltung der offenen Leitungen (ADR 0076 Punkt 2 bis 4) ohne Netz und Datenbank: Reihenfolge, Takte, Sitzungspruefung,
// Grenzen, Plaetze und Empfaenger, die nichts mehr abnehmen.

const A = '7e57e57e-000a-4000-8000-000000000001';
const B = '7e57e57e-000b-4000-8000-000000000001';

interface FakeOutput extends LineOutput {
  readonly events: string[];
  pending: number;
  ending: 'open' | 'ended' | 'destroyed';
}

function fakeOutput(): FakeOutput {
  const output: FakeOutput = {
    events: [],
    pending: 0,
    ending: 'open',
    write(message) {
      output.events.push(/^event: (.*)$/m.exec(message)?.[1] ?? message);
    },
    pendingBytes: () => output.pending,
    end() {
      output.ending = 'ended';
    },
    destroy() {
      output.ending = 'destroyed';
    },
  };
  return output;
}

function setup(
  limits: LiveLineLimits = { perDevice: 5, perTenant: 30, total: 500 },
  random = () => 0,
) {
  const signals = fakeSignals();
  const clock = tickerByHand();
  const lines = createLiveLines({
    signals: signals.signals,
    limits,
    ticker: clock.ticker,
    random,
  });
  const open = (overrides: Partial<LineRequest> = {}) => {
    const output = fakeOutput();
    const result = lines.open({
      tenantId: A,
      deviceId: 'tablet-1',
      isSessionValid: async () => true,
      output,
      ...overrides,
    });
    return { output, result, close: result.ok ? result.close : () => undefined };
  };
  return { signals, clock, lines, open };
}

describe('live lines', () => {
  it('hears the signals before it says ready', () => {
    const { signals, open } = setup();
    const heard: number[] = [];
    open({ output: { ...fakeOutput(), write: () => void heard.push(signals.subscriberCount()) } });
    expect(heard).toEqual([1]);
  });

  it('says reload after a signal of its tenant only, and beats in between', async () => {
    const { signals, clock, open } = setup();
    const a = open().output;
    const b = open({ tenantId: B }).output;
    signals.signal(A);
    await clock.fire(LIVE_STREAM_BEAT_MS);
    await clock.fire(LIVE_STREAM_BEAT_MS);
    signals.signal(A);
    expect(a.events).toEqual(['ready', 'reload', 'beat', 'beat', 'reload']);
    expect(b.events).toEqual(['ready', 'beat', 'beat']);
  });

  it('gives every message a data line without content', () => {
    const { signals, open } = setup();
    const messages: string[] = [];
    open({ output: { ...fakeOutput(), write: (message) => void messages.push(message) } });
    signals.signal(A);
    expect(messages).toEqual([
      'retry: 5000\nevent: ready\ndata: 1\n\n',
      'event: reload\ndata: 1\n\n',
    ]);
  });

  it('spreads the reconnects of a closed line, so a restart does not bring all tablets at once', () => {
    const waits = [0, 0.5, 1].map((chance) => {
      const { open } = setup(undefined, () => chance);
      const messages: string[] = [];
      open({ output: { ...fakeOutput(), write: (message) => void messages.push(message) } });
      return /^retry: (\d+)$/m.exec(messages[0] ?? '')?.[1];
    });
    expect(waits).toEqual(['5000', '10000', '15000']);
  });

  describe('a receiver that takes nothing', () => {
    it('does not pile up reloads while one is still waiting', async () => {
      const { signals, clock, open } = setup();
      const { output } = open();
      output.pending = 40;
      signals.signal(A);
      signals.signal(A);
      signals.signal(A);
      expect(output.events).toEqual(['ready', 'reload']);
      // Nach dem Herzschlag kann das Wartende der Herzschlag sein und das fruehere `reload` schon angekommen.
      await clock.fire(LIVE_STREAM_BEAT_MS);
      signals.signal(A);
      expect(output.events).toEqual(['ready', 'reload', 'beat', 'reload']);
      output.pending = 0;
      signals.signal(A);
      expect(output.events).toEqual(['ready', 'reload', 'beat', 'reload', 'reload']);
    });

    it('is dropped when nothing got out for a whole beat', async () => {
      const { signals, clock, open } = setup();
      const { output } = open();
      output.pending = 40;
      await clock.fire(LIVE_STREAM_BEAT_MS);
      expect(output.ending).toBe('open');
      await clock.fire(LIVE_STREAM_BEAT_MS);
      expect(output.ending).toBe('destroyed');
      expect(signals.subscriberCount()).toBe(0);
      expect(clock.scheduled()).toEqual([]);
    });

    it('stays when it caught up in between', async () => {
      const { clock, open } = setup();
      const { output } = open();
      for (const pending of [40, 0, 40, 0]) {
        output.pending = pending;
        await clock.fire(LIVE_STREAM_BEAT_MS);
      }
      expect(output.ending).toBe('open');
    });
  });

  describe('session check', () => {
    it('keeps a valid session and closes an ended one', async () => {
      const { signals, clock, open } = setup();
      let valid = true;
      const { output } = open({ isSessionValid: async () => valid });
      await clock.fire(LIVE_SESSION_CHECK_MS);
      expect(output.ending).toBe('open');
      valid = false;
      await clock.fire(LIVE_SESSION_CHECK_MS);
      expect(output.ending).toBe('ended');
      expect(signals.subscriberCount()).toBe(0);
      expect(clock.scheduled()).toEqual([]);
    });

    it('closes when the check itself fails', async () => {
      const { clock, open } = setup();
      const { output } = open({ isSessionValid: () => Promise.reject(new Error('Datenbank weg')) });
      await clock.fire(LIVE_SESSION_CHECK_MS);
      expect(output.ending).toBe('ended');
    });

    it('plans nothing more when the line ended during the check', async () => {
      const { clock, open } = setup();
      let answer: (valid: boolean) => void = () => undefined;
      const { close } = open({
        isSessionValid: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      });
      const running = clock.fire(LIVE_SESSION_CHECK_MS);
      close();
      answer(true);
      await running;
      expect(clock.scheduled()).toEqual([]);
    });
  });

  describe('limits', () => {
    const limits = { perDevice: 2, perTenant: 3, total: 4 };

    it('refuses more lines per device, per tenant and in all', () => {
      const { open } = setup(limits);
      const answerFor = (tenantId: string, deviceId: string) => {
        const { result } = open({ tenantId, deviceId });
        return result.ok ? 'open' : result.reason;
      };
      expect(answerFor(A, 'one')).toBe('open');
      expect(answerFor(A, 'one')).toBe('open');
      expect(answerFor(A, 'one')).toBe('device_limit');
      expect(answerFor(A, 'two')).toBe('open');
      expect(answerFor(A, 'two')).toBe('tenant_limit');
      expect(answerFor(B, 'one')).toBe('open');
      expect(answerFor(B, 'one')).toBe('total_limit');
    });

    it('frees the place at every end, once', () => {
      const { open } = setup(limits);
      const first = open();
      open();
      expect(open().result.ok).toBe(false);
      first.close();
      first.close();
      first.close();
      expect(open().result.ok).toBe(true);
      expect(open().result).toEqual({ ok: false, reason: 'device_limit' });
    });

    it('keeps no place for a refused line', () => {
      const { signals, open } = setup({ ...limits, perDevice: 1 });
      signals.lose();
      expect(open().result).toEqual({ ok: false, reason: 'unavailable' });
      signals.restore();
      expect(open().result.ok).toBe(true);
    });
  });

  describe('end of all lines', () => {
    it('losing the signal connection closes every line and refuses new ones until it is back', () => {
      const { signals, clock, open } = setup();
      const outputs = [open().output, open({ tenantId: B }).output];
      signals.lose();
      expect(outputs.map((output) => output.ending)).toEqual(['ended', 'ended']);
      expect(clock.scheduled()).toEqual([]);
      expect(open().result).toEqual({ ok: false, reason: 'unavailable' });
      signals.restore();
      expect(open().result.ok).toBe(true);
    });

    it('shutting down closes every line and opens none afterwards', () => {
      const { signals, clock, lines, open } = setup();
      const stuck = open().output;
      stuck.pending = 40;
      const fine = open().output;
      lines.shutDown();
      expect([stuck.ending, fine.ending]).toEqual(['destroyed', 'ended']);
      expect(clock.scheduled()).toEqual([]);
      expect(signals.subscriberCount()).toBe(0);
      expect(open().result).toEqual({ ok: false, reason: 'unavailable' });
    });
  });
});
