import { DispatchPassError, type DispatchPassSummary } from '@fluvo/core';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { createDispatchLoop } from '../src/dispatch-loop.js';
import { loggerOptions } from '../src/logger.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Der Takt des Ereignis-Wegs reicht endgueltig gescheiterte Zustellungen an den Meldeweg weiter
// (ADR 0060 Abschnitt 2, `server.dispatch_failed`): nur `final: true`, Zwischenversuche bleiben eine
// Logzeile der Warnstufe. Der Durchlauf ist ein Testdoppel, die Datenbank bleibt aussen vor.

const INTERVAL_MS = 1_000;

type DeliveryFailure = DispatchPassSummary['failures'][number];

const QUIET: DispatchPassSummary = { dispatched: 0, errored: 0, failures: [] };

const TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a1';
const OTHER_TENANT_ID = '7e57e57e-0000-4000-8000-0000000000a2';
const ORDER_ID = '7e57e57e-0000-4000-8000-0000000000b1';

const RETRYING: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c1',
  orderId: ORDER_ID,
  eventType: 'order.created',
  moduleKey: 'printing',
  reason: 'handler_failed',
  errorClass: 'other',
  attempts: 2,
  final: false,
  retryAt: new Date('2026-11-16T10:00:20.000Z'),
  booked: true,
};

const FINAL_WITH_SQLSTATE: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c2',
  orderId: ORDER_ID,
  eventType: 'order.created',
  moduleKey: 'printing',
  reason: 'handler_failed',
  errorClass: 'database',
  sqlstate: '23505',
  attempts: 5,
  final: true,
  retryAt: null,
  booked: true,
};

const BLOCKED: DeliveryFailure = {
  tenantId: TENANT_ID,
  eventId: '7e57e57e-0000-4000-8000-0000000000c3',
  orderId: ORDER_ID,
  eventType: 'order.amended',
  moduleKey: null,
  reason: 'blocked_by_failed',
  errorClass: null,
  attempts: 0,
  final: true,
  retryAt: null,
  booked: true,
};

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

function deliveryLines(lines: readonly string[]): unknown[] {
  return lines
    .map((line): unknown => JSON.parse(line))
    .filter(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        Reflect.get(entry, 'event') === 'dispatch_delivery_failed',
    );
}

describe('dispatch loop hands final delivery failures to the report path', () => {
  it('calls onFinalFailure for each final failure and never for a retry', async () => {
    const ticks = manualTicker();
    const onFinalFailure = vi.fn<(failure: DeliveryFailure) => void>();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({
        dispatched: 1,
        errored: 3,
        failures: [RETRYING, FINAL_WITH_SQLSTATE, BLOCKED],
      })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
      onFinalFailure,
    });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(onFinalFailure.mock.calls).toEqual([[FINAL_WITH_SQLSTATE], [BLOCKED]]);
  });

  it('also hands over final failures that a throwing pass still carries in its summary', async () => {
    const ticks = manualTicker();
    const onFinalFailure = vi.fn<(failure: DeliveryFailure) => void>();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new DispatchPassError(
          [Object.assign(new Error('lock timeout'), { code: '55P03' })],
          { dispatched: 0, errored: 2, failures: [RETRYING, FINAL_WITH_SQLSTATE] },
          [{ tenantId: OTHER_TENANT_ID, errorClass: 'database', sqlstate: '55P03' }],
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
      onFinalFailure,
    });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onFinalFailure.mock.calls).toEqual([[FINAL_WITH_SQLSTATE]]);
  });

  it('a throwing onFinalFailure neither stops the other delivery lines nor the next pass', async () => {
    const ticks = manualTicker();
    const { log, lines } = capturedLog();
    const onFinalFailure = vi.fn<(failure: DeliveryFailure) => void>(() => {
      throw new Error('report path broken');
    });
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockResolvedValueOnce({
        dispatched: 0,
        errored: 3,
        failures: [FINAL_WITH_SQLSTATE, BLOCKED, RETRYING],
      })
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log,
      ticker: ticks.ticker,
      onFinalFailure,
    });

    loop.start();
    await ticks.fire();

    expect(onFinalFailure).toHaveBeenCalledTimes(2);
    expect(deliveryLines(lines)).toHaveLength(3);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);

    await loop.stop();
  });
});

describe('dispatch loop hands failed passes to the report path', () => {
  it('reports a pass that throws as a whole, with its SQLSTATE', async () => {
    const ticks = manualTicker();
    const onPassFailure = vi.fn();
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(Object.assign(new Error('connection terminated'), { code: '57P01' }))
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
      onPassFailure,
    });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onPassFailure.mock.calls).toEqual([[{ reason: 'pass_failed', sqlstate: '57P01' }]]);
  });

  it('reports each failed tenant of a partly failed pass, and a throwing callback stops nothing', async () => {
    const ticks = manualTicker();
    const onPassFailure = vi.fn(() => {
      throw new Error('report path broken');
    });
    const runPass = vi
      .fn<() => Promise<DispatchPassSummary>>()
      .mockRejectedValueOnce(
        new DispatchPassError(
          [Object.assign(new Error('lock timeout'), { code: '55P03' })],
          QUIET,
          [{ tenantId: OTHER_TENANT_ID, errorClass: 'database', sqlstate: '55P03' }],
        ),
      )
      .mockResolvedValue(QUIET);
    const loop = createDispatchLoop({
      intervalMs: INTERVAL_MS,
      runPass,
      log: capturedLog().log,
      ticker: ticks.ticker,
      onPassFailure,
    });

    loop.start();
    await ticks.fire();
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await loop.stop();

    expect(onPassFailure.mock.calls).toEqual([
      [{ reason: 'tenant_failed', tenantId: OTHER_TENANT_ID, sqlstate: '55P03' }],
    ]);
  });
});
