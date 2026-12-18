import type { FastifyBaseLogger } from 'fastify';
import {
  reportStaffAccessProblem,
  type StaffAccessEnding,
  type StaffAccessReportPoint,
} from './end-of-access.js';
import type { StaffAccessStore } from './session-store.js';

// Ende des Zugriffs mit einer Betreiber-Sitzung, die ohne Abmelden endet (abgelaufen, verdraengt; ADR 0075 Punkt 2):
// gekoppelt je Konto und mit demselben Grund wie beim Abmelden. Der Speicher gibt den Zugriff sofort heraus, also gilt
// er schon bei der naechsten Anfrage nicht mehr, und ein offenes Ticket ist weg. Auf das Schreiben ins Protokoll wartet
// hier niemand, denn der Rueckruf ist synchron und laeuft mitten in einer Anfrage oder im Takt; das Herunterfahren
// wartet darauf (`settled`). Kennt keinen Betreiber-Code: Die Einhaengestelle reicht diesen Rueckruf an den Speicher
// der Betreiber-Sitzungen.
//
// Der Speicher der Betreiber-Sitzungen sieht nie einen Wurf: Sonst bliebe dort jede weitere abgelaufene Sitzung bis zum
// naechsten Aufraeumen liegen und mit ihr der Zugriff ihres Kontos. Eine Stoerung beim Herausnehmen und ein Ende, das
// trotz seines Vertrags ablehnt, stehen deshalb als feste Logzeile und Meldung da; nie Konto oder Text des Fehlers.

export interface OperatorSessionGoneOptions {
  readonly store: Pick<StaffAccessStore, 'endForAccount'>;
  readonly ending: Pick<StaffAccessEnding, 'end'>;
  readonly now: () => Date;
  readonly log: FastifyBaseLogger;
  readonly report: StaffAccessReportPoint;
}

const errorClassOf = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error;

export function createOperatorSessionGoneEnd(
  options: OperatorSessionGoneOptions,
): (accountId: string) => void {
  const { store, ending, now, log, report } = options;

  // Erst die Meldung, dann die Zeile: Wirft der Logger, ist die Meldung schon unterwegs. Wirft selbst nie, denn sie
  // laeuft im Rueckruf des Speichers und in der Fehlerbehandlung eines Endes, auf das niemand wartet.
  function failed(error: unknown, tenantId: string | undefined): void {
    reportStaffAccessProblem(
      report,
      { type: 'operator_session_end_failed', ...(tenantId === undefined ? {} : { tenantId }) },
      error,
    );
    try {
      log.error(
        {
          event: 'staff_access.operator_session_end_failed',
          ...(tenantId === undefined ? {} : { tenant_id: tenantId }),
          error_class: errorClassOf(error),
        },
        'staff access: end of an access with its operator session failed',
      );
    } catch {
      // Ein Logger, der wirft, hat kein anderes Ziel mehr; die Meldung ist schon unterwegs. Weitergeworfen landete der
      // Fehler im Speicher der Betreiber-Sitzungen oder als unbehandelte Ablehnung.
    }
  }

  return (accountId) => {
    try {
      const ended = store.endForAccount(accountId, now());
      if (ended === null) return;
      ending.end(ended, 'operator_session_ended').catch((error: unknown) => {
        failed(error, ended.tenantId);
      });
    } catch (error) {
      failed(error, undefined);
    }
  };
}
