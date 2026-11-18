import type { ServerConfig } from '../server-env.js';
import type { ErrorReportConfig } from './env.js';
import type { ReportLogger } from './logger.js';

// Im Internet-Betrieb hinter dem Tuersteher (ADR 0061) haette „nur Protokoll“ zur Folge, dass niemand von einem
// Fehler erfaehrt, bis jemand ins Protokoll schaut (ADR 0060). Der Start bricht deshalb nicht ab — die Einrichtung
// des Waechters darf nachfolgen —, schreibt aber genau eine Warnzeile mit festem Code und ohne Werte.
export function warnIfLogOnlyBehindProxy(
  server: Pick<ServerConfig, 'trustedProxy'>,
  errorReport: Pick<ErrorReportConfig, 'mode'>,
  log: Pick<ReportLogger, 'warn'>,
): void {
  if (server.trustedProxy === undefined || errorReport.mode !== 'log') return;
  log.warn(
    { event: 'error_report_log_only_behind_proxy' },
    'error reports go to the log only; nobody is notified',
  );
}

// Der Waechter benachrichtigt nur beim Wechsel auf „gestoert“. Ohne Reset-Adresse bleibt er nach der ersten
// Meldung gestoert und nimmt jede weitere still an. Auch das bricht den Start nicht ab, faellt aber auf.
export function warnIfWatcherNotRearmed(
  errorReport: ErrorReportConfig,
  log: Pick<ReportLogger, 'warn'>,
): void {
  if (errorReport.mode !== 'watcher' || errorReport.resetUrl !== undefined) return;
  log.warn(
    { event: 'error_report_reset_url_missing' },
    'watcher stays alarmed after the first report; later reports arrive silently',
  );
}
