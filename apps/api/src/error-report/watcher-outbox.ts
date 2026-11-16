import type { ReportLogger } from './logger.js';

// Versand-Warteschlange an den Waechter (ADR 0060 Abschnitt 6): `enqueue` legt nur in eine begrenzte Liste und
// kehrt sofort zurueck, gesendet wird nacheinander und getrennt davon. Ein Ausfall wird mit fester Zeile
// protokolliert (nur Fehlerart und Anzahl, nie Adresse oder Fehlerobjekt) und nie ueber den Meldeweg gemeldet.
// Ist die Liste voll, wird verworfen und gezaehlt.

// Schickt eine Nachricht; `true`, wenn der Waechter sie angenommen hat. Wirft nie.
export type WatcherSend = (body: string) => Promise<boolean>;

export interface OutboxItem {
  readonly body: string;
  readonly kind: string | null;
  readonly count: number;
}

export interface Outbox {
  enqueue(item: OutboxItem): void;
  // Schreibt die Zahl verworfener Nachrichten seit dem letzten Aufruf, falls es welche gab.
  reportDropped(): void;
  idle(): Promise<void>;
}

export function createOutbox(options: {
  readonly log: ReportLogger;
  readonly send: WatcherSend;
  readonly queueSize: number;
}): Outbox {
  const { log, send, queueSize } = options;
  const queue: OutboxItem[] = [];
  let dropped = 0;
  let sending: Promise<void> | null = null;

  function deliveryFailed(item: OutboxItem): void {
    try {
      log.error(
        {
          event: 'error_report_delivery_failed',
          ...(item.kind === null ? {} : { kind: item.kind }),
          count: item.count,
        },
        'error report could not be delivered',
      );
    } catch {
      // Das Protokoll versagt; der Versand der uebrigen Nachrichten laeuft weiter.
    }
  }

  async function deliver(item: OutboxItem): Promise<void> {
    let delivered: boolean;
    try {
      delivered = await send(item.body);
    } catch {
      delivered = false;
    }
    if (!delivered) deliveryFailed(item);
  }

  async function drain(): Promise<void> {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await deliver(item);
  }

  function pump(): void {
    if (sending !== null) return;
    sending = drain()
      .catch(() => {
        // `deliver` faengt jeden Fehler je Nachricht selbst; landet doch etwas hier, bleibt es sichtbar.
        try {
          log.error({ event: 'error_report_send_loop_failed' }, 'error report send loop failed');
        } catch {
          // Das Protokoll versagt; die naechste Nachricht startet den Versand neu.
        }
      })
      .finally(() => {
        sending = null;
        if (queue.length > 0) pump();
      });
  }

  return {
    enqueue(item) {
      if (queue.length >= queueSize) {
        dropped += 1;
        return;
      }
      queue.push(item);
      pump();
    },
    reportDropped() {
      if (dropped === 0) return;
      log.warn(
        { event: 'error_report_queue_full', dropped },
        'error report messages were dropped because the queue was full',
      );
      dropped = 0;
    },
    async idle() {
      while (sending !== null) await sending;
    },
  };
}
