import {
  DispatchPassError,
  type DispatchDeliveryFailure,
  type DispatchPassSummary,
  type TenantPassFailure,
} from '@fluvo/core';
import { pgError } from '@fluvo/db';
import { SqlStateSchema } from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';

// Takt des Outbox-Verteilers im Serverprozess (ADR 0056 Punkt 2): kein eigener Dienst, eine Schleife
// neben den Routen. Der naechste Durchlauf wird erst geplant, wenn der vorige fertig ist; so ueberholen
// sich zwei Durchlaeufe nie, auch wenn einer laenger dauert als der Takt. Geloggt werden nur IDs,
// Anzahlen, feste Werte und SQLSTATEs, nie eine Meldung (Regel 8): ein fehlerfreier Durchlauf schreibt
// nichts. Je gescheiterter Zustellung eine eigene Zeile, damit sie sich ueber Tenant und Bestellung
// finden und mit `pnpm dispatch:requeue` wieder anstossen laesst (ADR 0056 Punkt 8).

// Plant einen Rueckruf nach `delayMs` und gibt zurueck, wie er sich wieder abbestellen laesst. Tests
// reichen einen Takt herein, den sie von Hand ausloesen.
export interface Ticker {
  schedule(tick: () => Promise<void>, delayMs: number): () => void;
}

export interface DispatchLoopOptions {
  readonly intervalMs: number;
  readonly runPass: () => Promise<DispatchPassSummary>;
  readonly log: FastifyBaseLogger;
  readonly ticker?: Ticker;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Vorgabe 5000.
  readonly closeTimeoutMs?: number;
  // Endgueltig gescheiterte Zustellungen gehen zusaetzlich an den Meldeweg (ADR 0060); Zwischenversuche bleiben
  // nur Logzeile.
  readonly onFinalFailure?: (failure: DispatchDeliveryFailure) => void;
  // Ein ganzer Durchlauf oder der Durchlauf eines Tenants ist gescheitert: dann stellt der Takt nichts mehr zu,
  // auch das geht an den Meldeweg (ADR 0060).
  readonly onPassFailure?: (failure: DispatchPassFailure) => void;
}

// Nur Grund, Tenant und SQLSTATE, nie eine Meldung.
export type DispatchPassFailure =
  | { readonly reason: 'pass_failed'; readonly sqlstate?: string }
  | { readonly reason: 'tenant_failed'; readonly tenantId: string; readonly sqlstate?: string };

export interface DispatchLoop {
  start(): void;
  stop(): Promise<void>;
}

const DEFAULT_CLOSE_TIMEOUT_MS = 5_000;

// `tick` faengt jeden Fehler selbst ab (siehe `runOnce`) und wird deshalb nicht weiter behandelt.
export const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

// Nur SQLSTATEs und eine feste Liste von Netzwerkcodes, nie Meldungen: pg nennt darin Schluessel und
// Werte. Ein anderer `code` (frei gesetzt von einer Bibliothek oder einem Handler) kann selbst Text tragen
// und bleibt deshalb draussen.
const NETWORK_CODES: ReadonlySet<string> = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EHOSTUNREACH',
]);

function codesOf(errors: readonly unknown[]): string[] {
  return errors.flatMap((error) => {
    const { code } = pgError(error);
    if (code === undefined) return [];
    return SqlStateSchema.safeParse(code).success || NETWORK_CODES.has(code) ? [code] : [];
  });
}

// Schreibt eine Logzeile so, dass ihr Scheitern weder die uebrigen Zeilen noch den naechsten Takt
// aufhaelt. Gemeldet wird der Ausfall selbst nur mit festem Text.
function safely(log: FastifyBaseLogger, write: () => void): void {
  try {
    write();
  } catch {
    try {
      log.error({ event: 'dispatch_log_failed' }, 'dispatch log line could not be written');
    } catch {
      // Auch die Meldung ueber den Ausfall liess sich nicht schreiben. Ein anderes Ziel als das Log
      // gibt es hier nicht; der Takt muss trotzdem weiterlaufen, also bleibt es dabei.
    }
  }
}

// Endgueltig gescheitert braucht einen Menschen (error), ein naechster Versuch steht noch aus (warn).
function logDeliveryFailure(log: FastifyBaseLogger, failure: DispatchDeliveryFailure): void {
  const fields = {
    event: 'dispatch_delivery_failed',
    tenant_id: failure.tenantId,
    event_id: failure.eventId,
    order_id: failure.orderId,
    type: failure.eventType,
    module: failure.moduleKey,
    reason: failure.reason,
    error_class: failure.errorClass,
    ...('sqlstate' in failure ? { sqlstate: failure.sqlstate } : {}),
    attempts: failure.attempts,
    final: failure.final,
    retry_at: failure.retryAt === null ? null : failure.retryAt.toISOString(),
    booked: failure.booked,
  };
  if (failure.final) log.error(fields, 'dispatch delivery failed for good');
  else log.warn(fields, 'dispatch delivery failed, will retry');
}

function logTenantFailure(log: FastifyBaseLogger, failure: TenantPassFailure): void {
  log.error(
    {
      event: 'dispatch_tenant_failed',
      tenant_id: failure.tenantId,
      error_class: failure.errorClass,
      ...('sqlstate' in failure ? { sqlstate: failure.sqlstate } : {}),
    },
    'dispatch pass failed for a tenant',
  );
}

function logSummary(
  log: FastifyBaseLogger,
  summary: DispatchPassSummary,
  onFinalFailure: ((failure: DispatchDeliveryFailure) => void) | undefined,
): void {
  if (summary.errored > 0) {
    safely(log, () =>
      log.warn(
        {
          event: 'dispatch_pass_errored',
          dispatched: summary.dispatched,
          errored: summary.errored,
        },
        'dispatch pass had failed deliveries',
      ),
    );
  }
  for (const failure of summary.failures) {
    safely(log, () => logDeliveryFailure(log, failure));
    if (failure.final && onFinalFailure !== undefined) {
      const report = onFinalFailure;
      safely(log, () => report(failure));
    }
  }
}

function failureFields(error: unknown): Record<string, unknown> {
  if (error instanceof AggregateError) {
    const errors: readonly unknown[] = error.errors;
    return { event: 'dispatch_pass_failed', failed_tenants: errors.length, codes: codesOf(errors) };
  }
  return { event: 'dispatch_pass_failed', codes: codesOf([error]) };
}

function firstSqlState(error: unknown): string | undefined {
  const { code } = pgError(error);
  return code !== undefined && SqlStateSchema.safeParse(code).success ? code : undefined;
}

// Was ein werfender Durchlauf an den Meldeweg gibt: je gescheitertem Tenant eine Meldung, sonst eine fuer den
// ganzen Durchlauf.
function passFailuresOf(error: unknown): DispatchPassFailure[] {
  if (error instanceof DispatchPassError) {
    return error.tenantFailures.map((failure) => ({
      reason: 'tenant_failed',
      tenantId: failure.tenantId,
      ...('sqlstate' in failure ? { sqlstate: failure.sqlstate } : {}),
    }));
  }
  const sqlstate = firstSqlState(error);
  return [{ reason: 'pass_failed', ...(sqlstate === undefined ? {} : { sqlstate }) }];
}

export function createDispatchLoop(options: DispatchLoopOptions): DispatchLoop {
  const { intervalMs, runPass, log, onFinalFailure, onPassFailure } = options;
  const ticker = options.ticker ?? timerTicker;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  // Ein werfender Durchlauf beendet die Schleife nicht: einmal laut loggen, im naechsten Takt weiter.
  async function runOnce(): Promise<void> {
    let summary: DispatchPassSummary;
    try {
      summary = await runPass();
    } catch (error) {
      // Auch ein werfender Durchlauf hat womoeglich fuer andere Tenants zugestellt und gebucht.
      if (error instanceof DispatchPassError) {
        logSummary(log, error.summary, onFinalFailure);
        for (const failure of error.tenantFailures) {
          safely(log, () => logTenantFailure(log, failure));
        }
      }
      safely(log, () => log.error(failureFields(error), 'dispatch pass failed'));
      if (onPassFailure !== undefined) {
        const report = onPassFailure;
        for (const failure of passFailuresOf(error)) safely(log, () => report(failure));
      }
      return;
    }
    logSummary(log, summary, onFinalFailure);
  }

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (stopped) return;
    try {
      running = runOnce();
      await running;
    } finally {
      running = undefined;
      plan();
    }
  }

  function plan(): void {
    if (stopped) return;
    cancelPlanned = ticker.schedule(tick, intervalMs);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      plan();
    },
    async stop() {
      stopped = true;
      cancelPlanned?.();
      cancelPlanned = undefined;
      const current = running;
      if (current === undefined) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<boolean>((done) => {
        timer = setTimeout(() => done(true), closeTimeoutMs);
      });
      const gaveUp = await Promise.race([current.then(() => false), timedOut]);
      clearTimeout(timer);
      if (gaveUp) {
        // Der Durchlauf laeuft weiter, plant danach aber nichts mehr (`stopped`).
        log.warn(
          { event: 'dispatch_stop_timed_out', close_timeout_ms: closeTimeoutMs },
          'dispatch loop stop timed out',
        );
      }
    },
  };
}
