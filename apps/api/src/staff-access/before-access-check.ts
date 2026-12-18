import type { FastifyBaseLogger } from 'fastify';
import { createWindowGate } from '../throttle.js';
import { reportStaffAccessProblem, type StaffAccessReportPoint } from './end-of-access.js';

// Schritt vor jeder Pruefung eines Zugriffs auf den Betrieb eines Restaurants (ADR 0075 Punkt 2): Einloese-Weg,
// Sitzungs-Hook und „Zugriff beenden“ rufen ihn mit der Uhr der Anfrage, bevor sie Ticket oder Sitzung nachschlagen. Die Einhaengestelle
// belegt ihn mit dem Aufraeumen der abgelaufenen Betreiber-Sitzungen; deren Ende nimmt Zugriff und offenes Ticket des
// Kontos aus dem Speicher. So wirkt eine still abgelaufene Betreiber-Sitzung schon bei der naechsten Anfrage im
// Zugriff, nicht erst im naechsten Takt. Die Aufrufstellen kennen nur diese Form; welche Betreiber-Sitzung woran
// haengt, steht allein in der Belegung.
export type BeforeAccessCheck = (now: Date) => void;

export interface BeforeAccessCheckGuardOptions {
  readonly step: BeforeAccessCheck;
  readonly log: FastifyBaseLogger;
  readonly report: StaffAccessReportPoint;
}

// Eine dauerhafte Stoerung meldet sich hoechstens einmal je Fenster, wie die Kontopruefung im Takt; die Logzeile steht
// bei jeder Anfrage.
const REPORT_WINDOW_MS = 10 * 60 * 1000;

// Der Schritt wirft nie in die Anfrage: Ein Wurf steht als feste Logzeile und Meldung da, und die Anfrage laeuft mit
// der gewohnten Pruefung weiter. Spaetestens der Takt raeumt dann auf. Nie Konto, Ticket oder Text des Fehlers.
export function guardBeforeAccessCheck(options: BeforeAccessCheckGuardOptions): BeforeAccessCheck {
  const { step, log, report } = options;
  const reportGate = createWindowGate(REPORT_WINDOW_MS);
  return (now) => {
    try {
      step(now);
    } catch (error) {
      if (reportGate.firstInWindow(now)) {
        reportStaffAccessProblem(report, { type: 'before_access_check_failed' }, error);
      }
      log.error(
        {
          event: 'staff_access.before_access_check_failed',
          error_class: error instanceof Error ? error.name : typeof error,
        },
        'staff access: step before an access check failed, check goes on',
      );
    }
  };
}
