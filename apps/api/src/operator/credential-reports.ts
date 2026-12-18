import { OperatorTotpKeyMismatch } from '@fluvo/core/operator-auth';
import type { FastifyRequest } from 'fastify';
import type { ErrorReportPoint } from '../error-report/point.js';

// Zwei Vorfaelle am Code eines Betreiber-Kontos, gleich ob bei der Anmeldung oder bei der erneuten Abfrage: je eine
// Logzeile und eine Meldung an den Waechter, ohne Konto und Herkunft (ADR 0071 Punkt 4).

const routeOf = (request: FastifyRequest): string => request.routeOptions.url ?? 'unmatched';

// Der eingestellte Schluessel oeffnet das Geheimnis des Kontos nicht: ein Fehler der Aufstellung, kein Fehlversuch.
export function reportTotpKeyMismatch(request: FastifyRequest, report: ErrorReportPoint): void {
  request.log.error(
    { event: 'operator.totp_key_mismatch' },
    'operator code check: totp secret does not open with the configured key',
  );
  report.server('server.unexpected', new OperatorTotpKeyMismatch(), { route: routeOf(request) });
}

// Eintritt der harten Sperre.
export function reportOperatorLocked(request: FastifyRequest, report: ErrorReportPoint): void {
  request.log.warn({ event: 'operator.locked' }, 'operator code check: account hard-locked');
  report.server('server.operator_locked', null, {
    route: routeOf(request),
    errorType: 'hard_lock_entered',
  });
}
