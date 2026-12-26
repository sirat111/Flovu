import { setDatabaseErrorLog } from '@fluvo/db';
import { UNMATCHED_ROUTE, type ErrorReporter } from '@fluvo/schemas';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { API_PREFIX } from '../api-prefix.js';
import type { ApiDeps } from '../deps.js';
import { InvalidReplyError } from '../http-result.js';
import type { LogTarget } from '../logger.js';
import { createLogReporter } from './log-reporter.js';
import { createErrorReportPoint, type ErrorReportPoint } from './point.js';

// Eine Anschlussstelle mit Buendelung braucht einen Takt fuer faellige Sammelnachrichten und wartet beim
// Herunterfahren auf laufende Sendungen: mit `close` in eigener Frist, sonst mit einem letzten `flush` und `idle`.
export type ReportingOutlet = ErrorReporter & {
  readonly flush?: () => void;
  readonly idle?: () => Promise<void>;
  readonly close?: () => Promise<void>;
};

declare module 'fastify' {
  interface FastifyInstance {
    // Meldepunkt fuer Fehler ausserhalb einer Route (Prozess, Pool, Ereignis-Weg).
    errorReport: ErrorReportPoint;
  }
}

export interface ErrorReportingOptions {
  readonly log?: LogTarget;
  // Anschlussstelle des Meldewegs (ADR 0060), gebaut am Logger der App. Ohne Angabe „nur Protokoll“.
  readonly errorReporter?: (log: FastifyBaseLogger) => ReportingOutlet;
  // Build-Kennung des Servers und die vorige; nur diese Fassungen nimmt der Meldeweg von Geraeten an.
  readonly appVersion?: { readonly current: string; readonly previous?: string };
}

// Fehlerantworten tragen nie etwas aus dem Request, damit keine Personendaten zurueckgespiegelt werden.
function clientError(
  error: unknown,
): { readonly status: number; readonly code: string } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if (!('statusCode' in error) || typeof error.statusCode !== 'number') return undefined;
  if (error.statusCode < 400 || error.statusCode >= 500) return undefined;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
  return { status: error.statusCode, code };
}

export function registerErrorHandler(app: FastifyInstance, errorReport: ErrorReportPoint): void {
  // Fastify-eigene Client-Fehler behalten ihren Status und Code, aber nie Meldung oder Eingabe.
  app.setErrorHandler(async (error: unknown, request, reply) => {
    const client = clientError(error);
    if (client !== undefined) {
      return reply.code(client.status).send({ error: 'bad_request', code: client.code });
    }
    // Eine Antwort, die ihr Schema verletzt: aufklaerbar ueber Routen-Muster, Feldpfad und Zod-Code, nie ueber einen
    // Wert.
    if (error instanceof InvalidReplyError) {
      request.log.error(
        { event: 'invalid_reply', route: request.routeOptions.url, issues: error.issues },
        'reply does not match its schema',
      );
    }
    // Ohne diese Zeile bliebe ein Serverfehler im Betrieb unsichtbar; der Serializer kuerzt auf Typ/Code.
    request.log.error({ event: 'request_failed', err: error }, 'request failed');
    reportUnexpected(errorReport, request, error);
    return reply.code(500).send({ error: 'internal_error' });
  });
}

// Takt, in dem faellige Sammelnachrichten und Zeilen „weitere vom Geraet“ geschrieben werden.
const ERROR_REPORT_FLUSH_MS = 60_000;

// Meldeweg (ADR 0060): Anschlussstelle am Logger der App, Meldepunkt als Dekoration, Takt fuer Sammelnachrichten.
// Faellt eine ruhende Datenbank-Verbindung weg, meldet der Pool das zusaetzlich zur Logzeile. Ohne Logziel bleibt
// diese Zeile auf stderr, damit der Wegfall einer Verbindung nie unsichtbar ist.
export function registerErrorReporting(
  app: FastifyInstance,
  options: ErrorReportingOptions,
  deps: ApiDeps,
): ErrorReportPoint {
  const reporter =
    options.errorReporter?.(app.log) ?? createLogReporter({ log: app.log, now: deps.now });
  const previous = options.appVersion?.previous;
  const errorReport = createErrorReportPoint({
    reporter,
    log: app.log,
    now: () => deps.now(),
    newId: () => deps.newId(),
    version: options.appVersion?.current ?? 'dev',
    ...(previous === undefined ? {} : { previousVersion: previous }),
  });
  app.decorate('errorReport', errorReport);
  registerErrorReportFlush(app, reporter);
  if (options.log !== undefined) {
    setDatabaseErrorLog((entry) => {
      // `name` ist die Fehlerklasse, kein Personenname; unter diesem Feldnamen schwaerzte der Logger sie.
      const { name, ...rest } = entry;
      app.log.error({ ...rest, error_name: name }, 'database connection error');
      if (entry.event !== 'db_pool_idle_error') return;
      errorReport.server('server.db_idle_connection', null, {
        errorType: entry.name,
        ...(entry.code === undefined ? {} : { errorCode: entry.code }),
      });
    });
  }
  return errorReport;
}

// Bestell-ID eines 500ers nur aus Bestell-Routen und erst nach UUID-Pruefung (ADR 0060 Abschnitt 3).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function orderIdOf(request: FastifyRequest): string | undefined {
  const route = request.routeOptions.url ?? '';
  const orderRoute =
    route.startsWith(`${API_PREFIX}/orders/:id`) || route === `${API_PREFIX}/owner-log/orders/:id`;
  if (!orderRoute) return undefined;
  const params: unknown = request.params;
  if (typeof params !== 'object' || params === null) return undefined;
  const id: unknown = Reflect.get(params, 'id');
  return typeof id === 'string' && UUID.test(id) ? id : undefined;
}

// Nur feste Felder an den Meldeweg; ein Scheitern dort aendert die Antwort nie (ADR 0060 Abschnitt 6). Die
// Geraete-ID bleibt bei Serverfehlern draussen: sie steht nur in den Zeilen der Geraete-Meldungen (ADR 0036
// bleibt sonst unberuehrt).
export function reportUnexpected(
  errorReport: ErrorReportPoint,
  request: FastifyRequest,
  error: unknown,
): void {
  const orderId = orderIdOf(request);
  errorReport.server('server.unexpected', error, {
    route: request.routeOptions.url ?? UNMATCHED_ROUTE,
    ...(request.auth === null ? {} : { tenantId: request.auth.tenantId }),
    ...(orderId === undefined ? {} : { orderId }),
  });
}

// Faellige Sammelnachrichten im Minutentakt; beim Herunterfahren noch laufende Sendungen abwarten. Der Takt haelt
// den Prozess nicht am Leben.
function registerErrorReportFlush(app: FastifyInstance, reporter: ReportingOutlet): void {
  const { flush, idle, close } = reporter;
  let timer: ReturnType<typeof setInterval> | undefined;
  if (flush !== undefined) {
    app.addHook('onReady', async () => {
      timer = setInterval(() => flush(), ERROR_REPORT_FLUSH_MS);
      timer.unref();
    });
  }
  // Beim Herunterfahren gehen faellige Sammelnachrichten und Zurueckgehalten-Zahlen noch hinaus.
  app.addHook('onClose', async () => {
    clearInterval(timer);
    if (close !== undefined) {
      await close();
      return;
    }
    flush?.();
    if (idle !== undefined) await idle();
  });
}
