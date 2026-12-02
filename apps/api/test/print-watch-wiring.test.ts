import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Verdrahtung des Waechter-Takts des Drucks in `buildApp`: eingeschaltet startet der Takt mit `ready` und endet mit
// `close`; ohne Angabe laeuft keiner, damit inject()-Tests keine Hintergrund-Schleife mitziehen. Ein gescheiterter
// Durchlauf geht als `server.print_watch_failed` an den Meldeweg (ADR 0060), ohne Text aus dem Fehler. Kein Takt
// erreicht hier die Datenbank: der Rundblick ist ein Testdoppel.

const INITIAL_DELAY_MS = 30_000;
const INTERVAL_MS = 30_000;
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';

describe('buildApp print watch option', () => {
  it('runs no print watch without the option', async () => {
    const ticks = manualTicker();
    const app = buildApp({ dispatch: { intervalMs: 1_000, ticker: ticks.ticker } });
    try {
      await app.ready();
      expect(ticks.scheduled()).toEqual([1_000]);
    } finally {
      await app.close();
    }
  });

  it('starts the loop on ready with its delay and stops it on close', async () => {
    const ticks = manualTicker();
    const app = buildApp({
      printWatch: {
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        listTenants: () => Promise.resolve([]),
      },
    });
    expect(ticks.scheduled()).toEqual([]);
    await app.ready();
    expect(ticks.scheduled()).toEqual([INITIAL_DELAY_MS]);
    await app.close();
    expect(ticks.scheduled()).toEqual([]);
  });

  it('hands a failing pass to the report path without text from the error, and goes on', async () => {
    const ticks = manualTicker();
    const reports: ErrorReport[] = [];
    const lines: string[] = [];
    const listTenants = vi
      .fn<() => Promise<readonly string[]>>()
      .mockRejectedValue(
        Object.assign(new Error(`scan failed near ${FAKE_NAME}`), { code: '57P01' }),
      );
    const app = buildApp({
      log: { level: 'info', stream: { write: (line) => void lines.push(line) } },
      errorReporter: () => ({ report: (report) => void reports.push(report) }),
      printWatch: {
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        listTenants,
      },
    });
    try {
      await app.ready();
      await ticks.fire();
      expect(listTenants).toHaveBeenCalledTimes(1);
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.print_watch_failed',
          error_type: 'pass_failed',
          error_code: '57P01',
          route: 'none',
        }),
      ]);
      expect(JSON.stringify(reports)).not.toContain(FAKE_NAME);
      expect(lines.join('')).not.toContain(FAKE_NAME);
      expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    } finally {
      await app.close();
    }
  });
});
