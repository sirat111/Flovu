import {
  ErrorModuleSchema,
  ErrorReportSchema,
  ErrorRouteSchema,
  ErrorTypeSchema,
  NO_ROUTE,
  SqlStateSchema,
  UNKNOWN_ERROR_TYPE,
  UNKNOWN_VERSION,
  UNMATCHED_ROUTE,
  type ClientErrorReport,
  type ErrorReport,
  type ErrorReporter,
  type ServerErrorKind,
} from '@fluvo/schemas';
import { z } from 'zod';
import type { ReportLogger } from './logger.js';

// Meldepunkt (ADR 0060): baut aus einem Fehler des Servers oder einer geprueften Meldung des Geraets die
// interne Meldung mit fester Feldliste und reicht sie an die Anschlussstelle. Wirft nie, auch wenn schon
// der Bau der Meldung scheitert; ein Fehler hier wird nur protokolliert, nie selbst gemeldet.

export interface ServerErrorContext {
  // Routen-Muster aus `request.routeOptions.url`; ohne Anfrage `none`.
  readonly route?: string;
  readonly tenantId?: string;
  readonly orderId?: string;
  readonly eventId?: string;
  readonly module?: string;
  readonly deviceId?: string;
  // Fuer Fehler ohne Fehlerobjekt (Datenbank-Pool, Ereignis-Weg): Klasse und Code, gegen die Feldliste geprueft.
  readonly errorType?: string;
  readonly errorCode?: string;
}

// Tenant und Geraet einer Meldung des Geraets kommen allein aus der Anmeldung.
export interface ClientOrigin {
  readonly tenantId: string;
  readonly deviceId: string;
}

export interface ErrorReportPoint {
  server(kind: ServerErrorKind, error: unknown, context?: ServerErrorContext): void;
  client(origin: ClientOrigin, report: ClientErrorReport): void;
}

export interface ErrorReportPointOptions {
  readonly reporter: ErrorReporter;
  readonly log: ReportLogger;
  readonly now: () => Date;
  readonly newId: () => string;
  // Build-Kennung des Servers; eine Fassung des Geraets gilt nur, wenn sie dieser oder der vorigen entspricht.
  readonly version: string;
  readonly previousVersion?: string;
}

const UuidSchema = z.uuid();

function uuidOrNothing(value: unknown): string | undefined {
  return UuidSchema.safeParse(value).success && typeof value === 'string' ? value : undefined;
}

// Klassenname wie `className` in log-sanitize.ts: nur der Konstruktorname, nie die Meldung.
function constructorName(error: unknown): unknown {
  if (typeof error !== 'object' || error === null) return undefined;
  const ctor: unknown = Reflect.get(error, 'constructor');
  return typeof ctor === 'function' ? ctor.name : undefined;
}

function errorTypeOf(error: unknown, context: ServerErrorContext): string {
  const candidate = context.errorType ?? constructorName(error);
  return ErrorTypeSchema.safeParse(candidate).success && typeof candidate === 'string'
    ? candidate
    : UNKNOWN_ERROR_TYPE;
}

function ownField(value: unknown, field: 'code' | 'cause'): unknown {
  return typeof value === 'object' && value !== null ? Reflect.get(value, field) : undefined;
}

function sqlStateOf(candidate: unknown): string | undefined {
  return SqlStateSchema.safeParse(candidate).success && typeof candidate === 'string'
    ? candidate
    : undefined;
}

// Der SQLSTATE des Fehlers selbst oder, wie bei `pgError` in @fluvo/db, seiner Ursache: drizzle verpackt den Fehler
// des Treibers als `DrizzleQueryError` mit `cause`. Gelesen wird nur der Code, nie die Meldung.
function errorCodeOf(error: unknown, context: ServerErrorContext): string | undefined {
  if (context.errorCode !== undefined) return sqlStateOf(context.errorCode);
  return (
    sqlStateOf(ownField(error, 'code')) ?? sqlStateOf(ownField(ownField(error, 'cause'), 'code'))
  );
}

function routeOf(route: string | undefined): string {
  if (route === undefined) return NO_ROUTE;
  return ErrorRouteSchema.safeParse(route).success ? route : UNMATCHED_ROUTE;
}

function moduleOf(value: string | undefined): string | undefined {
  return ErrorModuleSchema.safeParse(value).success ? value : undefined;
}

// Optionale Felder nur, wenn sie einen gueltigen Wert haben (strikte Feldliste, exactOptionalPropertyTypes).
function optionalServerFields(
  error: unknown,
  context: ServerErrorContext,
): Partial<
  Pick<ErrorReport, 'error_code' | 'tenant_id' | 'order_id' | 'event_id' | 'module' | 'device_id'>
> {
  const errorCode = errorCodeOf(error, context);
  const tenantId = uuidOrNothing(context.tenantId);
  const orderId = uuidOrNothing(context.orderId);
  const eventId = uuidOrNothing(context.eventId);
  const moduleKey = moduleOf(context.module);
  const deviceId = uuidOrNothing(context.deviceId);
  return {
    ...(errorCode === undefined ? {} : { error_code: errorCode }),
    ...(tenantId === undefined ? {} : { tenant_id: tenantId }),
    ...(orderId === undefined ? {} : { order_id: orderId }),
    ...(eventId === undefined ? {} : { event_id: eventId }),
    ...(moduleKey === undefined ? {} : { module: moduleKey }),
    ...(deviceId === undefined ? {} : { device_id: deviceId }),
  };
}

export function createErrorReportPoint(options: ErrorReportPointOptions): ErrorReportPoint {
  const { reporter, log, now, newId, version } = options;
  const knownVersions: ReadonlySet<string> = new Set(
    options.previousVersion === undefined ? [version] : [version, options.previousVersion],
  );

  // Ein Scheitern hier wird nur mit fester Zeile protokolliert — nie ueber den Meldepunkt (keine Schleife).
  function safely(kind: string, build: () => ErrorReport): void {
    let report: ErrorReport;
    try {
      report = build();
    } catch {
      failed(kind);
      return;
    }
    // Letzte Pruefung gegen die feste Feldliste, bevor etwas die Anschlussstelle erreicht.
    if (!ErrorReportSchema.safeParse(report).success) {
      failed(kind);
      return;
    }
    try {
      reporter.report(report);
    } catch {
      failed(kind);
    }
  }

  function failed(kind: string): void {
    try {
      log.error(
        { event: 'error_report_failed', kind },
        'error report could not be built or handed on',
      );
    } catch {
      // Auch das Protokoll versagt. Ein anderes Ziel gibt es nicht; der eigentliche Vorgang laeuft weiter.
    }
  }

  return {
    server(kind, error, context = {}) {
      safely(kind, () => ({
        report_id: newId(),
        source: 'server',
        kind,
        error_type: errorTypeOf(error, context),
        route: routeOf(context.route),
        version,
        at: now().toISOString(),
        ...optionalServerFields(error, context),
      }));
    },
    client(origin, input) {
      const reportedOrderId = uuidOrNothing(input.order_id);
      safely(input.kind, () => ({
        report_id: newId(),
        source: 'client',
        kind: input.kind,
        error_type: input.error_type,
        route: input.route,
        version: knownVersions.has(input.version) ? input.version : UNKNOWN_VERSION,
        at: now().toISOString(),
        tenant_id: origin.tenantId,
        device_id: origin.deviceId,
        device_count: input.count,
        ...(reportedOrderId === undefined ? {} : { reported_order_id: reportedOrderId }),
      }));
    },
  };
}
