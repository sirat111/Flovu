import {
  CUSTOMER_ACCESS_SESSION_END_REASONS,
  NO_ROUTE,
  type CustomerAccessSessionEndReason,
  type ServerErrorKind,
} from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { ErrorReportPoint } from '../error-report/point.js';
import type { EndedStaffAccess, StaffAccessEndRecorder } from './access-audit.js';

// Eine Stelle fuer jedes Ende eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 2 und 4). Wer eine
// Sitzung aus dem Speicher nimmt, reicht sie mit seinem Grund hierher; weil der Speicher jede nur einmal herausgibt,
// kommt jedes Ende genau einmal an. Die Logzeile entsteht vor den Senken: So steht der Grund auch dann im Log, wenn
// das Schreiben ins Protokoll scheitert oder haengt. Sie nennt das Restaurant, nie das Konto, nie den Text eines
// Fehlers.
//
// Die Gruende stehen in `@fluvo/schemas`, weil derselbe Grund ins Betreiber-Protokoll geht und die Datenbank die Liste
// prueft. Hier gelten nur die einer laufenden Sitzung; das ausgleichende Ende eines nicht geschriebenen Beginns
// (`start_not_recorded`) schreibt der Einloese-Weg selbst, ohne Sitzung.
export const STAFF_ACCESS_END_REASONS = CUSTOMER_ACCESS_SESSION_END_REASONS;

export type StaffAccessEndReason = CustomerAccessSessionEndReason;

export type StaffAccessEndSink = (
  access: EndedStaffAccess,
  reason: StaffAccessEndReason,
) => Promise<void>;

// Meldepunkt der App, von der Einhaengestelle hereingereicht.
export type StaffAccessReportPoint = Pick<ErrorReportPoint, 'server'>;

// Jeder Problemtyp mit seiner Art: Was ein Ende womoeglich im Betreiber-Protokoll fehlen laesst, laeuft unter
// `server.operator_audit_failed`; eine Stoerung des Takts, bei der kein Ende fehlt, unter einer eigenen Art, damit der
// Empfaenger nicht nach fehlenden Eintraegen sucht.
const PROBLEM_KINDS = {
  customer_access_end_sink_failed: 'server.operator_audit_failed',
  customer_access_shutdown_timed_out: 'server.operator_audit_failed',
  account_check_failed: 'server.customer_access_sweep_failed',
  pass_failed: 'server.customer_access_sweep_failed',
} as const satisfies Record<string, ServerErrorKind>;

export type StaffAccessProblemType = keyof typeof PROBLEM_KINDS;

export function reportStaffAccessProblem(
  report: StaffAccessReportPoint,
  problem: { readonly type: StaffAccessProblemType; readonly tenantId?: string },
  error: unknown,
): void {
  report.server(PROBLEM_KINDS[problem.type], error, {
    route: NO_ROUTE,
    errorType: problem.type,
    ...(problem.tenantId === undefined ? {} : { tenantId: problem.tenantId }),
  });
}

export interface StaffAccessEnding {
  // Wirft nie: Der Zugriff ist schon beendet, wenn sie gerufen wird. War die Sitzung beim Herausnehmen schon
  // abgelaufen (`expired`), heisst das Ende `expired`, gleich welchen Grund der Weg nennt, der sie nahm.
  end(access: EndedStaffAccess, reason: StaffAccessEndReason): Promise<void>;
  // Fuer Stellen, die nur die Sitzung kennen; der Grund steht fest.
  recorderFor(reason: StaffAccessEndReason): StaffAccessEndRecorder;
  // Restaurants der Enden, deren Senken noch nicht fertig sind, je Ende ein Eintrag. Fuer die Warnung beim
  // Herunterfahren: Nur so laesst sich sagen, was im Protokoll womoeglich fehlt.
  pendingTenants(): string[];
  // Erfuellt sich, wenn jedes jetzt laufende Ende fertig ist; lehnt nie ab. Fuer das Herunterfahren, damit auch ein
  // Ende fertig wird, auf das niemand wartet (das Ende der Betreiber-Sitzung, siehe `app.ts`).
  settled(): Promise<void>;
}

export interface StaffAccessEndingOptions {
  readonly sinks: readonly StaffAccessEndSink[];
  readonly log: FastifyBaseLogger;
  // Bekommt eine Meldung, wenn eine Senke trotz ihres Vertrags wirft. Pflicht, damit kein Aufbau sie vergisst und
  // eine kuenftige Senke ohne eigene Meldung still scheitert.
  readonly report: StaffAccessReportPoint;
}

export function createStaffAccessEnding(options: StaffAccessEndingOptions): StaffAccessEnding {
  const { sinks, log, report } = options;
  // Je laufendem Ende ein eigener Eintrag, damit zwei Enden im selben Restaurant getrennt zaehlen.
  const pending = new Map<{ readonly tenantId: string }, Promise<void>>();

  async function end(access: EndedStaffAccess, named: StaffAccessEndReason): Promise<void> {
    const reason: StaffAccessEndReason = access.expired === true ? 'expired' : named;
    log.info(
      { event: 'staff_access.ended', reason, tenant_id: access.tenantId },
      'staff access: access ended',
    );
    const entry = { tenantId: access.tenantId };
    const writing = handOn(access, reason).finally(() => pending.delete(entry));
    pending.set(entry, writing);
    await writing;
  }

  // Der Reihe nach, und eine scheiternde Senke haelt die uebrigen nicht auf; auch ein synchroner Wurf landet hier.
  async function handOn(access: EndedStaffAccess, reason: StaffAccessEndReason): Promise<void> {
    for (const sink of sinks) {
      try {
        await sink(access, reason);
      } catch (error) {
        log.error(
          {
            event: 'staff_access.end_sink_failed',
            reason,
            tenant_id: access.tenantId,
            error_class: error instanceof Error ? error.name : typeof error,
          },
          'staff access: an end of an access could not be handed on',
        );
        reportStaffAccessProblem(
          report,
          { type: 'customer_access_end_sink_failed', tenantId: access.tenantId },
          error,
        );
      }
    }
  }

  return {
    end,
    recorderFor: (reason) => (access) => end(access, reason),
    pendingTenants: () => [...pending.keys()].map((entry) => entry.tenantId),
    settled: async () => {
      await Promise.allSettled(pending.values());
    },
  };
}
