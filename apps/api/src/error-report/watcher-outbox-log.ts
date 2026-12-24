import type { ReportLogger } from './logger.js';

// Feste Logzeilen des Versands an den Waechter (ADR 0060 Abschnitt 6): nur Fehlerart und Anzahl, nie Adresse oder
// Fehlerobjekt. Versagt das Protokoll selbst, laeuft der Versand der uebrigen Nachrichten weiter.

interface LoggedItem {
  readonly kind: string | null;
  readonly count: number;
}

export interface OutboxLog {
  // Der erste Versuch ist gescheitert, ein zweiter folgt.
  deliveryFailed(item: LoggedItem): void;
  // Endgueltig verloren.
  undelivered(item: LoggedItem): void;
  sendLoopFailed(): void;
}

export function createOutboxLog(log: ReportLogger): OutboxLog {
  function write(fields: Readonly<Record<string, unknown>>, message: string): void {
    try {
      log.error(fields, message);
    } catch {
      // Das Protokoll versagt; ein ausbleibendes Lebenszeichen faellt beim Waechter trotzdem auf.
    }
  }

  function writeItem(event: string, item: LoggedItem, message: string): void {
    const kind = item.kind === null ? {} : { kind: item.kind };
    write({ event, ...kind, count: item.count }, message);
  }

  return {
    deliveryFailed: (item) =>
      writeItem('error_report_delivery_failed', item, 'error report could not be delivered'),
    undelivered: (item) =>
      writeItem('error_report_undelivered', item, 'error report is lost, no further attempt'),
    sendLoopFailed: () =>
      write({ event: 'error_report_send_loop_failed' }, 'error report send loop failed'),
  };
}
