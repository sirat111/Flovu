import { RetentionPassError, type RetentionPassSummary } from '@fluvo/core';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { createRetentionLoop, type RetentionPassFailure } from '../src/retention-loop.js';
import { loggerOptions } from '../src/logger.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Takt der Loeschfrist im Serverprozess (ADR 0066 Abschnitt 6, Regel 1): kein eigener Dienst. Der erste Durchlauf
// kommt kurz nach dem Start — sonst liefe bei haeufigen Neustarts nie einer —, danach einmal am Tag; der naechste wird
// erst geplant, wenn der vorige fertig ist. Ein werfender Durchlauf beendet die Schleife nicht, steht ohne
// Personendaten im Log und geht an den Meldeweg (ADR 0060), je gescheitertem Restaurant eine Meldung. Was geloescht
// wurde, steht nur als Anzahl im Log; eine offene Bestellung ueber der Frist meldet die Schleife mit Restaurant und
// Anzahl. Der Durchlauf ist ein Testdoppel, die Datenbank bleibt aussen vor.

const INITIAL_DELAY_MS = 60_000;
const INTERVAL_MS = 24 * 60 * 60 * 1000;

const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 442';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000004a1';
const OTHER_TENANT_ID = '7e57e57e-0000-4000-8000-0000000004a2';

const QUIET: RetentionPassSummary = {
  tenants: 2,
  customer_entries: 0,
  orders: 0,
  callback_tickets: 0,
  skipped: 0,
  kept_open: [],
  open_tickets_erased: [],
};

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

function entriesOf(lines: readonly string[], event: string): Record<string, unknown>[] {
  return lines
    .map((line): unknown => JSON.parse(line))
    .filter(
      (entry): entry is Record<string, unknown> =>
        typeof entry === 'object' && entry !== null && Reflect.get(entry, 'event') === event,
    );
}

function pgError(message: string, code: string): Error {
  return Object.assign(new Error(message), { code });
}

function loopWith(
  runPass: () => Promise<RetentionPassSummary>,
  extra: {
    readonly log?: FastifyBaseLogger;
    readonly onFailure?: (failure: RetentionPassFailure) => void;
  } = {},
) {
  const ticks = manualTicker();
  const loop = createRetentionLoop({
    initialDelayMs: INITIAL_DELAY_MS,
    intervalMs: INTERVAL_MS,
    runPass,
    log: extra.log ?? capturedLog().log,
    ticker: ticks.ticker,
    ...(extra.onFailure === undefined ? {} : { onFailure: extra.onFailure }),
  });
  return { ticks, loop };
}

describe('retention loop', () => {
  it('runs first after the short delay, then once a day, each planned after the previous pass', async () => {
    const runPass = vi.fn<() => Promise<RetentionPassSummary>>().mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass);

    expect(ticks.scheduled()).toEqual([]);
    loop.start();
    expect(ticks.scheduled()).toEqual([INITIAL_DELAY_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(1);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    await ticks.fire();
    expect(runPass).toHaveBeenCalledTimes(2);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);

    await loop.stop();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('writes one line per pass with numbers only, also when nothing was erased', async () => {
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<RetentionPassSummary>>()
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValueOnce({
        tenants: 2,
        customer_entries: 3,
        orders: 5,
        callback_tickets: 4,
        skipped: 0,
        kept_open: [],
        open_tickets_erased: [],
      });
    const { ticks, loop } = loopWith(runPass, { log });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(entriesOf(lines, 'retention_pass')).toEqual([
      expect.objectContaining({
        level: 30,
        tenants: 2,
        customer_entries: 0,
        orders: 0,
        callback_tickets: 0,
        skipped: 0,
      }),
      expect.objectContaining({
        level: 30,
        tenants: 2,
        customer_entries: 3,
        orders: 5,
        callback_tickets: 4,
        skipped: 0,
      }),
    ]);
  });

  it('warns and reports when the pass finds no restaurant at all', async () => {
    const { log, lines } = capturedLog();
    const onFailure = vi.fn<(failure: RetentionPassFailure) => void>();
    const runPass = vi
      .fn<() => Promise<RetentionPassSummary>>()
      .mockResolvedValue({ ...QUIET, tenants: 0 });
    const { ticks, loop } = loopWith(runPass, { log, onFailure });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onFailure.mock.calls).toEqual([[{ reason: 'no_tenants' }]]);
    expect(entriesOf(lines, 'retention_no_tenants')).toEqual([
      expect.objectContaining({ level: 40 }),
    ]);
  });

  it('warns and reports when expired rows were found but not erased', async () => {
    const { log, lines } = capturedLog();
    const onFailure = vi.fn<(failure: RetentionPassFailure) => void>();
    const runPass = vi
      .fn<() => Promise<RetentionPassSummary>>()
      .mockResolvedValue({ ...QUIET, skipped: 3 });
    const { ticks, loop } = loopWith(runPass, { log, onFailure });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onFailure.mock.calls).toEqual([[{ reason: 'skipped', count: 3 }]]);
    expect(entriesOf(lines, 'retention_skipped')).toEqual([
      expect.objectContaining({ level: 40, skipped: 3 }),
    ]);
  });

  it('reports open orders past their time with restaurant and count', async () => {
    const { log, lines } = capturedLog();
    const onFailure = vi.fn<(failure: RetentionPassFailure) => void>();
    const runPass = vi.fn<() => Promise<RetentionPassSummary>>().mockResolvedValue({
      ...QUIET,
      tenants: 1,
      kept_open: [{ tenantId: TENANT_ID, orders: 2 }],
    });
    const { ticks, loop } = loopWith(runPass, { log, onFailure });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onFailure.mock.calls).toEqual([
      [{ reason: 'open_orders_kept', tenantId: TENANT_ID, orders: 2 }],
    ]);
    expect(entriesOf(lines, 'retention_open_orders_kept')).toEqual([
      expect.objectContaining({ level: 40, tenant_id: TENANT_ID, orders: 2 }),
    ]);
  });

  it('reports callback tickets the pass erased while they were still open, with restaurant and count', async () => {
    const { log, lines } = capturedLog();
    const onFailure = vi.fn<(failure: RetentionPassFailure) => void>();
    const runPass = vi.fn<() => Promise<RetentionPassSummary>>().mockResolvedValue({
      ...QUIET,
      tenants: 1,
      callback_tickets: 4,
      open_tickets_erased: [{ tenantId: TENANT_ID, tickets: 3 }],
    });
    const { ticks, loop } = loopWith(runPass, { log, onFailure });

    loop.start();
    await ticks.fire();
    await loop.stop();

    expect(onFailure.mock.calls).toEqual([
      [{ reason: 'open_tickets_erased', tenantId: TENANT_ID, tickets: 3 }],
    ]);
    expect(entriesOf(lines, 'retention_open_tickets_erased')).toEqual([
      expect.objectContaining({ level: 40, tenant_id: TENANT_ID, erased_tickets: 3 }),
    ]);
  });

  it('a throwing pass does not end the loop, logs no personal data and reports each failed restaurant', async () => {
    const { log, lines } = capturedLog();
    const onFailure = vi.fn<(failure: RetentionPassFailure) => void>();
    const runPass = vi
      .fn<() => Promise<RetentionPassSummary>>()
      .mockRejectedValueOnce(
        new RetentionPassError(
          [pgError(`duplicate key ${FAKE_PHONE} for ${FAKE_NAME}`, '23505'), new Error(FAKE_NAME)],
          { ...QUIET, tenants: 3, customer_entries: 1 },
          [
            {
              tenantId: TENANT_ID,
              steps: ['callback_tickets', 'customer_data'],
              errorClass: 'database',
              sqlstate: '23505',
            },
            { tenantId: OTHER_TENANT_ID, steps: ['customer_data'], errorClass: 'other' },
          ],
        ),
      )
      .mockRejectedValueOnce(pgError(`connection lost near ${FAKE_PHONE}`, '57P01'))
      .mockResolvedValue(QUIET);
    const { ticks, loop } = loopWith(runPass, { log, onFailure });

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(3);
    expect(onFailure.mock.calls).toEqual([
      [{ reason: 'tenant_failed', tenantId: TENANT_ID, sqlstate: '23505' }],
      [{ reason: 'tenant_failed', tenantId: OTHER_TENANT_ID }],
      [{ reason: 'pass_failed', sqlstate: '57P01' }],
    ]);
    // Was der werfende Durchlauf vorher schon geloescht hatte, steht trotzdem im Log; der zweite Durchlauf warf ohne
    // Ergebnis, der dritte schreibt sein Lebenszeichen.
    expect(entriesOf(lines, 'retention_pass')).toEqual([
      expect.objectContaining({ customer_entries: 1 }),
      expect.objectContaining({ customer_entries: 0 }),
    ]);
    expect(entriesOf(lines, 'retention_tenant_failed')).toEqual([
      expect.objectContaining({
        level: 50,
        tenant_id: TENANT_ID,
        steps: ['callback_tickets', 'customer_data'],
        sqlstate: '23505',
      }),
      expect.objectContaining({ level: 50, tenant_id: OTHER_TENANT_ID, error_class: 'other' }),
    ]);
    expect(entriesOf(lines, 'retention_pass_failed')).toHaveLength(2);
    const logged = lines.join('\n');
    expect(logged).not.toContain(FAKE_NAME);
    expect(logged).not.toContain(FAKE_PHONE);
    expect(logged).not.toContain('Beispielfrau');
  });

  it('stop waits for a running pass and plans nothing afterwards', async () => {
    let release: () => void = () => undefined;
    const running = new Promise<RetentionPassSummary>((done) => {
      release = () => done(QUIET);
    });
    const runPass = vi.fn<() => Promise<RetentionPassSummary>>().mockReturnValue(running);
    const { ticks, loop } = loopWith(runPass);

    loop.start();
    const firing = ticks.fire();
    let stopped = false;
    const stopping = loop.stop().then(() => {
      stopped = true;
    });
    await new Promise((done) => setImmediate(done));
    expect(stopped).toBe(false);
    release();
    await stopping;
    await firing;
    expect(stopped).toBe(true);
    expect(ticks.scheduled()).toEqual([]);
  });
});
