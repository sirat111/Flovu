import { createTenantSignals, type TenantSignalNotice, type TenantSignals } from '@fluvo/db';
import { NO_ROUTE } from '@fluvo/schemas';
import type { FastifyInstance } from 'fastify';
import type { Ticker } from './dispatch-loop.js';
import type { ErrorReportPoint } from './error-report/point.js';
import { createLiveLines, type LiveLineLimits, type LiveLines } from './live-lines.js';

// Verdrahtung der Live-Meldung in der App (ADR 0076 Punkt 3): die eine lauschende Verbindung des Prozesses, die
// Leitungen darueber und der Meldeweg bei einem Ausfall.

export interface LiveOptions {
  // Ersetzt die lauschende Verbindung; nur fuer Tests.
  readonly createSignals?: (onNotice: (notice: TenantSignalNotice) => void) => TenantSignals;
  readonly ticker?: Ticker;
  // Offene Leitungen je Geraet, je Restaurant und gesamt; ohne Angabe `DEFAULT_LIVE_LINE_LIMITS`.
  readonly limits?: LiveLineLimits;
}

// Ohne die Option lauscht niemand: keine Dauerverbindung, und jede Leitung wird abgewiesen.
const NO_SIGNALS: TenantSignals = {
  start: () => undefined,
  stop: async () => undefined,
  subscribe: () => null,
  isUp: () => false,
};

// Startet mit `ready` und endet mit `close`. Der Start wartet nicht auf die Verbindung: Steht sie nicht, laeuft der Server
// ohne Leitungen weiter, und die Tablets fragen von selbst nach.
export function registerLiveLines(
  app: FastifyInstance,
  live: LiveOptions | undefined,
  errorReport: ErrorReportPoint,
): LiveLines {
  if (live === undefined) return createLiveLines({ signals: NO_SIGNALS });
  const onNotice = (notice: TenantSignalNotice): void => report(app, errorReport, notice);
  const signals = live.createSignals?.(onNotice) ?? createTenantSignals({ onNotice });
  const lines = createLiveLines({
    signals,
    ...(live.limits === undefined ? {} : { limits: live.limits }),
    ...(live.ticker === undefined ? {} : { ticker: live.ticker }),
  });
  app.addHook('onReady', async () => {
    signals.start();
  });
  // Vor dem Schliessen des Servers: Der wartet sonst auf die offenen Leitungen, bis die Frist beim Beenden ablaeuft.
  app.addHook('preClose', async () => {
    lines.shutDown();
  });
  app.addHook('onClose', async () => {
    await signals.stop();
  });
  return lines;
}

// Nur feste Werte, Fehlerklasse und Code; Rolle, Rechnername und Nutzlast bleiben draussen.
function report(
  app: FastifyInstance,
  errorReport: ErrorReportPoint,
  notice: TenantSignalNotice,
): void {
  if (notice.kind === 'connected') {
    app.log.info({ event: 'live.signals_connected' }, 'live signals connected');
    return;
  }
  if (notice.kind !== 'lost') {
    app.log.warn({ event: `live.${notice.kind}` }, 'live signal could not be delivered');
    errorReport.server('server.live_signals_failed', null, {
      route: NO_ROUTE,
      errorType: notice.kind,
    });
    return;
  }
  app.log.error(
    {
      event: 'live.signals_lost',
      // Nicht `name`: Den schwaerzt der Logger als Personennamen.
      error_name: notice.errorName,
      ...(notice.errorCode === undefined ? {} : { error_code: notice.errorCode }),
    },
    'live signals lost, reconnecting',
  );
  errorReport.server('server.live_signals_failed', null, {
    route: NO_ROUTE,
    errorType: 'connection_lost',
    ...(notice.errorCode === undefined ? {} : { errorCode: notice.errorCode }),
  });
}
