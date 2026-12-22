import {
  CUSTOMER_ACCESS_SESSION_END_REASONS,
  NO_ROUTE,
  type CustomerAccessSessionEndReason,
  type ServerErrorKind,
} from '@fluvo/schemas';
import type { FastifyBaseLogger } from 'fastify';
import type { ErrorReportPoint } from '../error-report/point.js';
import type {
  EndedStaffAccess,
  StaffAccessEndRecorder,
  StaffAccessStartLeftOpen,
} from './access-audit.js';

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
  // Ein Beginn steht im Betreiber-Protokoll ohne sein ausgleichendes Ende.
  customer_access_start_left_open: 'server.operator_audit_failed',
  // Das Ende mit der Betreiber-Sitzung liess sich nicht anstossen oder lehnte ab; womoeglich fehlt es im Protokoll.
  operator_session_end_failed: 'server.operator_audit_failed',
  account_check_failed: 'server.customer_access_sweep_failed',
  pass_failed: 'server.customer_access_sweep_failed',
  // Das Aufraeumen der Betreiber-Sitzungen vor der Pruefung eines Zugriffs oder vor einem Durchlauf des Takts warf. Was
  // noch im Speicher der Betreiber-Sitzungen liegt, raeumt der naechste Schritt auf. Scheiterte dagegen das Beenden
  // eines Zugriffs mit dem Ende seiner Betreiber-Sitzung, holt das niemand nach, denn die Betreiber-Sitzung ist dann
  // schon geloescht: Dieser Zugriff endet erst mit seinem eigenen Ablauf oder der Kontopruefung.
  before_access_check_failed: 'server.customer_access_sweep_failed',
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

export type StaffAccessEnd = (
  access: EndedStaffAccess,
  reason: StaffAccessEndReason,
) => Promise<void>;

export interface StaffAccessEnding {
  // Wirft nie: Der Zugriff ist schon beendet, wenn sie gerufen wird. War die Sitzung beim Herausnehmen schon
  // abgelaufen (`expired`), heisst das Ende `expired`, gleich welchen Grund der Weg nennt, der sie nahm.
  end: StaffAccessEnd;
  // Fuer Stellen, die nur die Sitzung kennen; der Grund steht fest.
  recorderFor(reason: StaffAccessEndReason): StaffAccessEndRecorder;
  // Eine Einloesung, deren Beginn noch geschrieben wird: Endet ihr Zugriff dabei, schreibt sie sein Ende selbst. Bis
  // `work` fertig ist, zaehlt sie deshalb als ein ausstehendes Ende in diesem Restaurant, fuer `settled` und fuer die
  // Warnung beim Herunterfahren. Ihr eigenes Ende gibt sie ueber das hereingereichte `end` weiter, das nicht noch
  // einmal zaehlt. Gibt das Ergebnis von `work` zurueck, auch dessen Ablehnung.
  whileStarting<T>(tenantId: string, work: (end: StaffAccessEnd) => Promise<T>): Promise<T>;
  // Ein Beginn steht im Betreiber-Protokoll ohne sein ausgleichendes Ende: feste Logzeile mit Restaurant und Klassen
  // der Ursachen, Meldung mit dem Restaurant. Wirft nicht.
  startLeftOpen(tenantId: string, error: StaffAccessStartLeftOpen): void;
  // Restaurants der Enden, deren Senken noch nicht fertig sind, je Ende ein Eintrag, dazu je laufende Einloesung einer.
  // Fuer die Warnung beim Herunterfahren: Nur so laesst sich sagen, was im Protokoll womoeglich fehlt.
  pendingTenants(): string[];
  // Erfuellt sich, wenn jedes jetzt laufende Ende fertig ist; lehnt nie ab. Fuer das Herunterfahren, damit auch ein
  // Ende fertig wird, auf das niemand wartet (das Ende mit der Betreiber-Sitzung, siehe `operator-session-gone.ts`).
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

  // Logzeile und Senken, ohne als ausstehend zu zaehlen; das tut der Aufrufer.
  async function finish(access: EndedStaffAccess, named: StaffAccessEndReason): Promise<void> {
    const reason: StaffAccessEndReason = access.expired === true ? 'expired' : named;
    log.info(
      { event: 'staff_access.ended', reason, tenant_id: access.tenantId },
      'staff access: access ended',
    );
    await handOn(access, reason);
  }

  async function end(access: EndedStaffAccess, named: StaffAccessEndReason): Promise<void> {
    const entry = { tenantId: access.tenantId };
    const writing = finish(access, named).finally(() => pending.delete(entry));
    pending.set(entry, writing);
    await writing;
  }

  async function whileStarting<T>(
    tenantId: string,
    work: (endHere: StaffAccessEnd) => Promise<T>,
  ): Promise<T> {
    const entry = { tenantId };
    const running = work(finish);
    // Fuer `settled` zaehlt nur, dass sie fertig ist; ihre Ablehnung bekommt der Aufrufer ueber `await running`.
    pending.set(
      entry,
      running.then(
        () => undefined,
        () => undefined,
      ),
    );
    try {
      return await running;
    } finally {
      pending.delete(entry);
    }
  }

  // Erst die Meldung, dann die Zeile: Wirft der Logger, ist die Meldung schon unterwegs.
  function startLeftOpen(tenantId: string, error: StaffAccessStartLeftOpen): void {
    reportStaffAccessProblem(report, { type: 'customer_access_start_left_open', tenantId }, error);
    try {
      log.error(
        {
          event: 'staff_access.start_left_open',
          tenant_id: tenantId,
          cause_classes: error.causeClasses,
        },
        'staff access: start of an access stands in the operator log without its end',
      );
    } catch {
      // Ein Logger, der wirft, hat kein anderes Ziel mehr; die Meldung ist schon unterwegs, und der Einloese-Weg soll
      // mit seinem eigenen Fehler weiterlaufen statt mit dem des Loggers.
    }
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
    whileStarting,
    startLeftOpen,
    pendingTenants: () => [...pending.keys()].map((entry) => entry.tenantId),
    settled: async () => {
      await Promise.allSettled(pending.values());
    },
  };
}
