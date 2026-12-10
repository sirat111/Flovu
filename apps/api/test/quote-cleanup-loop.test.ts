import { OrderQuoteCleanupError, type OrderQuoteCleanupSummary } from '@fluvo/core';
import type { ErrorReport } from '@fluvo/schemas';
import { fastify, type FastifyBaseLogger } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { buildApp } from '../src/app.js';
import type { ServerErrorContext } from '../src/error-report/point.js';
import { loggerOptions } from '../src/logger.js';
import { createQuoteCleanupLoop } from '../src/quote-cleanup-loop.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Aufraeum-Takt der Angebote (ADR 0070, Abschnitt „Loeschweg“, Weg a), Meldungen an den Meldeweg (ADR 0060) wie beim
// Waechter des Drucks und der Loeschfrist:
//  - Findet der Rundblick kein Restaurant, laeuft das Aufraeumen ins Leere (etwa weil eine Policy fehlt). Die Schleife
//    meldet das beim Eintritt einmal als `no_tenants`, nicht in jedem Minutentakt erneut; kommen Restaurants zurueck und
//    fehlen danach wieder, meldet sie erneut.
//  - Ein gescheitertes Restaurant steht mit Kennung, Klasse und SQLSTATE im Log und geht als `tenant_failed` mit
//    Restaurant und Code an den Meldeweg, ohne Text aus dem Fehler.
// Der Durchlauf ist ein Testdoppel; ueber `buildApp` scheitert das Restaurant schon an der Pruefung seiner Kennung, vor
// jeder Datenbank. Erfundene Daten.

const INITIAL_DELAY_MS = 0;
const INTERVAL_MS = 60_000;

const FAKE_PHONE = '+49 30 23125 361';
const TENANT_ID = '7e57e57e-0000-4000-8000-0000000005c1';
const OTHER_TENANT_ID = '7e57e57e-0000-4000-8000-0000000005c2';

const NONE: OrderQuoteCleanupSummary = { tenants: 0, deleted: 0 };
const QUIET: OrderQuoteCleanupSummary = { tenants: 2, deleted: 0 };

type ServerCall = [kind: string, error: unknown, context: ServerErrorContext | undefined];

const NO_TENANTS: ServerCall = [
  'server.quote_cleanup_failed',
  null,
  { route: 'none', errorType: 'no_tenants' },
];

function capturedLog(): { readonly log: FastifyBaseLogger; readonly lines: string[] } {
  const lines: string[] = [];
  const app = fastify({
    logger: loggerOptions({ level: 'info', stream: { write: (line) => void lines.push(line) } }),
  });
  return { log: app.log, lines };
}

const LogLineSchema = z.record(z.string(), z.unknown());

function eventLines(lines: readonly string[], event: string): Array<Record<string, unknown>> {
  return lines
    .map((line) => LogLineSchema.parse(JSON.parse(line)))
    .filter((line) => line['event'] === event);
}

function loopWith(runPass: () => Promise<OrderQuoteCleanupSummary>, log: FastifyBaseLogger) {
  const ticks = manualTicker();
  const calls: ServerCall[] = [];
  const loop = createQuoteCleanupLoop({
    initialDelayMs: INITIAL_DELAY_MS,
    intervalMs: INTERVAL_MS,
    runPass,
    log,
    report: { server: (kind, error, context) => void calls.push([kind, error, context]) },
    ticker: ticks.ticker,
  });
  return { ticks, loop, calls };
}

describe('quote cleanup loop reports', () => {
  it('reports no_tenants once while no restaurant is found, and again after restaurants were found', async () => {
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<OrderQuoteCleanupSummary>>()
      .mockResolvedValueOnce(NONE)
      .mockResolvedValueOnce(NONE)
      .mockResolvedValueOnce(NONE)
      .mockResolvedValueOnce(QUIET)
      .mockResolvedValue(NONE);
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    for (let pass = 0; pass < 3; pass += 1) await ticks.fire();
    expect(calls).toEqual([NO_TENANTS]);
    expect(eventLines(lines, 'quote_cleanup_no_tenants')).toEqual([
      expect.objectContaining({ level: 40 }),
    ]);

    for (let pass = 0; pass < 3; pass += 1) await ticks.fire();
    await loop.stop();

    expect(runPass).toHaveBeenCalledTimes(6);
    expect(calls).toEqual([NO_TENANTS, NO_TENANTS]);
    expect(eventLines(lines, 'quote_cleanup_no_tenants')).toHaveLength(2);
  });

  it('reports nothing while restaurants are found', async () => {
    const { log } = capturedLog();
    const runPass = vi.fn<() => Promise<OrderQuoteCleanupSummary>>().mockResolvedValue(QUIET);
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    for (let pass = 0; pass < 3; pass += 1) await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([]);
  });

  it('logs and reports each failed restaurant with its code, without text from the error', async () => {
    const { log, lines } = capturedLog();
    const runPass = vi
      .fn<() => Promise<OrderQuoteCleanupSummary>>()
      .mockRejectedValueOnce(
        new OrderQuoteCleanupError(
          [
            Object.assign(new Error(`lost near ${FAKE_PHONE}`), { code: '57P01' }),
            new Error(FAKE_PHONE),
          ],
          { tenants: 3, deleted: 4 },
          [
            { tenantId: TENANT_ID, errorClass: 'database', sqlstate: '57P01' },
            { tenantId: OTHER_TENANT_ID, errorClass: 'other' },
          ],
        ),
      )
      .mockResolvedValue(QUIET);
    const { ticks, loop, calls } = loopWith(runPass, log);

    loop.start();
    await ticks.fire();
    await ticks.fire();
    await loop.stop();

    expect(calls).toEqual([
      [
        'server.quote_cleanup_failed',
        null,
        { route: 'none', errorType: 'tenant_failed', tenantId: TENANT_ID, errorCode: '57P01' },
      ],
      [
        'server.quote_cleanup_failed',
        null,
        { route: 'none', errorType: 'tenant_failed', tenantId: OTHER_TENANT_ID },
      ],
    ]);
    expect(eventLines(lines, 'quote_cleanup_tenant_failed')).toEqual([
      expect.objectContaining({
        level: 50,
        tenant_id: TENANT_ID,
        error_class: 'database',
        sqlstate: '57P01',
      }),
      expect.objectContaining({ level: 50, tenant_id: OTHER_TENANT_ID, error_class: 'other' }),
    ]);
    expect(eventLines(lines, 'quote_cleanup_pass')).toEqual([
      expect.objectContaining({ tenants: 3, deleted: 4 }),
    ]);
    expect(lines.join('')).not.toContain(FAKE_PHONE);
    expect(runPass).toHaveBeenCalledTimes(2);
  });
});

describe('quote cleanup reports through buildApp', () => {
  function appWith(listTenants: () => Promise<readonly string[]>) {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const app = buildApp({
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      quoteCleanup: {
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        listTenants,
      },
    });
    return { app, ticks, reports, lines };
  }

  it('reports no_tenants once for a run of empty passes', async () => {
    const { app, ticks, reports } = appWith(() => Promise.resolve([]));
    try {
      await app.ready();
      await ticks.fire();
      await ticks.fire();
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.quote_cleanup_failed',
          error_type: 'no_tenants',
          route: 'none',
        }),
      ]);
    } finally {
      await app.close();
    }
  });

  it('logs and reports a failed restaurant as tenant_failed with its id', async () => {
    const broken = 'kein-restaurant';
    const { app, ticks, reports, lines } = appWith(() => Promise.resolve([broken]));
    try {
      await app.ready();
      await ticks.fire();
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.quote_cleanup_failed',
          error_type: 'tenant_failed',
          route: 'none',
        }),
      ]);
      expect(eventLines(lines, 'quote_cleanup_tenant_failed')).toEqual([
        expect.objectContaining({ tenant_id: broken, error_class: 'validation' }),
      ]);
      expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    } finally {
      await app.close();
    }
  });
});
