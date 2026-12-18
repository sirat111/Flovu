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

// Eine dauerhafte Stoerung meldet und loggt sich hoechstens einmal je Fenster, wie die Kontopruefung im Takt: Den
// Schritt loest jede Anfrage aus, auch eine fremde mit beliebigem Cookie, und sie soll das Log nicht fluten. Die Zeile
// nennt, wie viele Wuerfe sie seit der vorigen Zeile zurueckhielt.
export const BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS = 10 * 60 * 1000;

// Der Schritt wirft nie in die Anfrage: Ein Wurf steht als feste Logzeile und Meldung da, und die Anfrage laeuft mit
// der gewohnten Pruefung weiter. Was noch im Speicher der Betreiber-Sitzungen liegt, raeumt der naechste Schritt oder
// Takt auf. Scheiterte dagegen das Beenden eines Zugriffs mit dem Ende seiner Betreiber-Sitzung, holt das niemand
// nach, denn die Betreiber-Sitzung ist dann schon geloescht: Dieser Zugriff endet erst mit seinem eigenen Ablauf oder
// der Kontopruefung. Nie Konto, Ticket oder Text des Fehlers.
export function guardBeforeAccessCheck(options: BeforeAccessCheckGuardOptions): BeforeAccessCheck {
  const { step, log, report } = options;
  const gate = createWindowGate(BEFORE_ACCESS_CHECK_REPORT_WINDOW_MS);
  let suppressed = 0;
  return (now) => {
    try {
      step(now);
    } catch (error) {
      if (!gate.firstInWindow(now)) {
        suppressed += 1;
        return;
      }
      reportStaffAccessProblem(report, { type: 'before_access_check_failed' }, error);
      const suppressedCount = suppressed;
      suppressed = 0;
      try {
        log.error(
          {
            event: 'staff_access.before_access_check_failed',
            error_class: error instanceof Error ? error.name : typeof error,
            suppressed_count: suppressedCount,
          },
          'staff access: step before an access check failed, check goes on',
        );
      } catch {
        // Die Meldung ist schon unterwegs, und ein Wurf hier liesse nach dem geschriebenen Beginn die Vormerkung liegen;
        // ohne Log bleibt nichts, wohin ein Fehler des Loggers noch gehen koennte.
      }
    }
  };
}
