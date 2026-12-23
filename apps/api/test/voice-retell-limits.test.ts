import { buildRetellSetup, checkRetellSetup, RETELL_TEMPLATE_VERSION } from '@fluvo/module-voice';
import { AgentSpecSchema, ORDER_CHECK_NAMES, type RetellSetup } from '@fluvo/schemas';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createKeyedCountingGate } from '../src/routes/voice-retell-common.js';
import {
  DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS,
  DEFAULT_VOICE_FUNCTION_DEADLINE_MS,
  sleepUntilAborted,
} from '../src/routes/voice-retell.js';

// Grenzen der Eingaenge von Retell, ohne Datenbank.

// Die Fristen des Servers passen zu dem, was die Pruefliste der Einrichtung bei Retell zulaesst: Retell wartet je
// Versuch mindestens 1 s laenger, als der Server fuer seine Antwort braucht. Sonst gaebe Retell auf, waehrend die
// Uebergabe (Pruefung) oder das 503 (`create_order`) noch unterwegs ist.
describe('the deadlines of the server against the limits of the setup at Retell', () => {
  const setup = (): RetellSetup =>
    buildRetellSetup(
      AgentSpecSchema.parse({
        role: 'order',
        restaurant_name: 'Trattoria Grenze (erfunden)',
        menu_names: [],
        prompt_dish_names: [],
        prompt_size_names: [],
        category_names: [],
        template_version: RETELL_TEMPLATE_VERSION,
        server_base_url: 'https://fluvo-test.invalid',
      }),
    );

  // Jede Pruefung wartet `checkTimeoutMs` ohne Wiederholung, `create_order` der Vorlage wie angegeben.
  const withTimeouts = (
    checkTimeoutMs: number,
    createOrder: { readonly timeoutMs: number; readonly maxRetry: number },
  ): RetellSetup => {
    const changed = structuredClone(setup());
    const checks = changed.flow.tools.filter((tool) =>
      ORDER_CHECK_NAMES.some((name) => name === tool.name),
    );
    expect(checks.length).toBeGreaterThan(0);
    for (const tool of checks) {
      tool.timeout_ms = checkTimeoutMs;
      tool.max_retry = 0;
    }
    const order = changed.flow.tools.find((tool) => tool.name === 'create_order');
    if (order === undefined) throw new Error('Testaufbau: create_order fehlt');
    order.timeout_ms = createOrder.timeoutMs;
    order.max_retry = createOrder.maxRetry;
    return changed;
  };

  it('a check may wait at Retell the deadline of a check plus 1 s, without retry', () => {
    const timeoutMs = DEFAULT_VOICE_FUNCTION_DEADLINE_MS + 1_000;
    expect(checkRetellSetup(withTimeouts(timeoutMs, { timeoutMs: 8_000, maxRetry: 1 }))).toEqual(
      [],
    );
  });

  it('a check giving up before the deadline of a check plus 1 s is rejected', () => {
    const timeoutMs = DEFAULT_VOICE_FUNCTION_DEADLINE_MS + 1_000 - 1;
    expect(checkRetellSetup(withTimeouts(timeoutMs, { timeoutMs: 8_000, maxRetry: 1 }))).toEqual([
      'function_timeout',
    ]);
  });

  it('create_order may wait at Retell the deadline of create_order plus 1 s, with one retry', () => {
    const timeoutMs = DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS + 1_000;
    expect(checkRetellSetup(withTimeouts(4_000, { timeoutMs, maxRetry: 1 }))).toEqual([]);
  });

  it('create_order giving up before the deadline of create_order plus 1 s is rejected', () => {
    const timeoutMs = DEFAULT_VOICE_CREATE_ORDER_DEADLINE_MS + 1_000 - 1;
    expect(checkRetellSetup(withTimeouts(4_000, { timeoutMs, maxRetry: 1 }))).toEqual([
      'function_timeout',
    ]);
  });
});

describe('the timer of the deadline', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is cleared when the answer came first', () => {
    vi.useFakeTimers();
    const stop = new AbortController();
    void sleepUntilAborted(60_000, stop.signal);
    expect(vi.getTimerCount()).toBe(1);
    stop.abort();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('does not keep the process alive on its own', () => {
    const created = vi.spyOn(globalThis, 'setTimeout');
    const stop = new AbortController();
    void sleepUntilAborted(60_000, stop.signal);
    const timer: unknown = created.mock.results[0]?.value;
    const hasRef: unknown =
      typeof timer === 'object' && timer !== null ? Reflect.get(timer, 'hasRef') : undefined;
    expect(typeof hasRef === 'function' ? Reflect.apply(hasRef, timer, []) : 'no timer').toBe(
      false,
    );
    stop.abort();
    created.mockRestore();
  });

  it('resolves when the deadline has passed', async () => {
    vi.useFakeTimers();
    const done = sleepUntilAborted(1_000, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(done).resolves.toBeUndefined();
  });
});

// Ein Tor je Restaurant, begrenzt auf `maxKeys` Schluessel: Darueber faellt der am laengsten nicht getroffene heraus und
// mit ihm nur seine Zahl der unterdrueckten. Uhr hereingereicht.
describe('the throttle gate per restaurant', () => {
  const WINDOW_MS = 60_000;
  const T0 = new Date('2026-12-09T10:00:00.000Z');
  const at = (ms: number): Date => new Date(T0.getTime() + ms);

  it('lets a new key through and reports 0 suppressed', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-b', T0)).toBe(0);
  });

  it('drops the oldest key beyond maxKeys: it starts again with 0 suppressed', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-a', at(1))).toBeUndefined();
    expect(gate.pass('tenant-b', at(2))).toBe(0);
    expect(gate.pass('tenant-c', at(3))).toBe(0);

    // Noch im Fenster, aber herausgefallen: ein frisches Tor, die unterdrueckte Zahl ist weg.
    expect(gate.pass('tenant-a', at(4))).toBe(0);
  });

  it('keeps a key that was hit last, with its count', () => {
    const gate = createKeyedCountingGate(WINDOW_MS, 2);
    expect(gate.pass('tenant-a', T0)).toBe(0);
    expect(gate.pass('tenant-b', at(1))).toBe(0);
    expect(gate.pass('tenant-a', at(2))).toBeUndefined();
    expect(gate.pass('tenant-c', at(3))).toBe(0);

    expect(gate.pass('tenant-a', at(4))).toBeUndefined();
    // Herausgefallen ist der am laengsten nicht getroffene: Noch in seinem Fenster geht er wieder durch.
    expect(gate.pass('tenant-b', at(5))).toBe(0);
    expect(gate.pass('tenant-a', at(WINDOW_MS + 5))).toBe(2);
  });
});
