import type { ErrorReporter } from '@fluvo/schemas';
import type { ReportLogger } from './logger.js';
import { createReportLog, type ReportLogLimits } from './report-log.js';

// Umsetzung „nur Protokoll“ (ADR 0060 Abschnitt 1): fuer Tests und lokalen Betrieb. Keine Buendelung, keine
// Nachricht; jede Meldung des Servers steht als Logzeile, die eines Geraets gedeckelt.

export interface FlushableReporter extends ErrorReporter {
  flush(): void;
  // Wartet, bis alle angestossenen Sendungen fertig sind.
  idle(): Promise<void>;
  // Herunterfahren: Faelliges noch hinausschicken und darauf warten, hoechstens wenige Sekunden.
  close(): Promise<void>;
}

export function createLogReporter(options: {
  readonly log: ReportLogger;
  readonly now: () => Date;
  readonly limits?: Partial<ReportLogLimits>;
}): FlushableReporter {
  const reportLog = createReportLog(options);
  function failed(): void {
    try {
      options.log.error({ event: 'error_report_failed' }, 'error report could not be processed');
    } catch {
      // Das Protokoll versagt; der eigentliche Vorgang laeuft weiter.
    }
  }
  function flush(): void {
    try {
      reportLog.flush();
    } catch {
      failed();
    }
  }
  return {
    report(report) {
      try {
        reportLog.write(report);
      } catch {
        failed();
      }
    },
    flush,
    idle: () => Promise.resolve(),
    close() {
      flush();
      return Promise.resolve();
    },
  };
}
