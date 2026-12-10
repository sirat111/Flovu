import type { ErrorReport } from '@fluvo/schemas';
import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Verdrahtung des Aufraeum-Takts der Angebote in `buildApp` (ADR 0070, Abschnitt „Loeschweg“, Weg a): eingeschaltet
// startet der Takt mit `ready` — der erste Durchlauf gleich nach dem Start — und laeuft danach im Minutentakt; mit
// `close` endet er. Ohne Angabe laeuft keiner, damit inject()-Tests keine Hintergrund-Schleife mitziehen. Ein
// gescheiterter Durchlauf geht als `server.quote_cleanup_failed` an den Meldeweg (ADR 0060), ohne Text aus dem Fehler.
// Kein Takt erreicht hier die Datenbank: der Rundblick ist ein Testdoppel.

const INITIAL_DELAY_MS = 0;
const INTERVAL_MS = 60_000;
const FAKE_PHONE = '+49 30 23125 339';

describe('buildApp quote cleanup option', () => {
  it('runs no quote cleanup without the option', async () => {
    const ticks = manualTicker();
    const app = buildApp({ dispatch: { intervalMs: 1_000, ticker: ticks.ticker } });
    try {
      await app.ready();
      expect(ticks.scheduled()).toEqual([1_000]);
    } finally {
      await app.close();
    }
  });

  it('runs once right after start, then every minute, and stops on close', async () => {
    const ticks = manualTicker();
    const listTenants = vi.fn<() => Promise<readonly string[]>>().mockResolvedValue([]);
    const app = buildApp({
      quoteCleanup: {
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        listTenants,
      },
    });
    expect(ticks.scheduled()).toEqual([]);
    await app.ready();
    expect(ticks.scheduled()).toEqual([INITIAL_DELAY_MS]);
    await ticks.fire();
    expect(listTenants).toHaveBeenCalledTimes(1);
    expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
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
        Object.assign(new Error(`scan failed near ${FAKE_PHONE}`), { code: '57P01' }),
      );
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
    try {
      await app.ready();
      await ticks.fire();
      expect(listTenants).toHaveBeenCalledTimes(1);
      expect(reports).toEqual([
        expect.objectContaining({
          source: 'server',
          kind: 'server.quote_cleanup_failed',
          error_type: 'pass_failed',
          error_code: '57P01',
          route: 'none',
        }),
      ]);
      expect(JSON.stringify(reports)).not.toContain(FAKE_PHONE);
      expect(lines.join('')).not.toContain(FAKE_PHONE);
      expect(ticks.scheduled()).toEqual([INTERVAL_MS]);
    } finally {
      await app.close();
    }
  });
});
