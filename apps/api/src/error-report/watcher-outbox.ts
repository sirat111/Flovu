import type { ReportLogger } from './logger.js';

// Versand-Warteschlange an den Waechter (ADR 0060 Abschnitt 6): `enqueue` legt nur in eine begrenzte Liste und
// kehrt sofort zurueck, gesendet wird nacheinander und getrennt davon. Ein Ausfall wird mit fester Zeile
// protokolliert (nur Fehlerart und Anzahl, nie Adresse oder Fehlerobjekt) und nie ueber den Meldeweg gemeldet.
// Ist die Liste voll, wird verworfen und gezaehlt.

// Schickt eine Nachricht; `true`, wenn der Waechter sie angenommen hat. Wirft nie.
export type WatcherSend = (body: string) => Promise<boolean>;

// Stellt den Waechter nach einer angenommenen Nachricht wieder scharf; `true`, wenn er den Ping angenommen hat.
export type WatcherReset = () => Promise<boolean>;

export interface OutboxItem {
  readonly body: string;
  readonly kind: string | null;
  readonly count: number;
}

export interface Outbox {
  enqueue(item: OutboxItem): void;
  // Schreibt die Zahl verworfener Nachrichten seit dem letzten Aufruf, falls es welche gab.
  reportDropped(): void;
  // Erinnert einmal je gescheitertem Ping daran, dass der Waechter noch nicht wieder scharf ist.
  reportNotArmed(): void;
  idle(): Promise<void>;
}

export function createOutbox(options: {
  readonly log: ReportLogger;
  readonly send: WatcherSend;
  // Ohne Reset-Adresse bleibt der Waechter nach der ersten Meldung gestoert und nimmt weitere still an.
  readonly reset?: WatcherReset;
  readonly queueSize: number;
}): Outbox {
  const { log, send, reset, queueSize } = options;
  const queue: OutboxItem[] = [];
  let dropped = 0;
  let sending: Promise<void> | null = null;
  // Der letzte Ping ist gescheitert: Weitere Meldungen kaemen beim Waechter still an, bis ein Ping gelingt.
  let notArmed = false;
  let reminderDue = false;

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

  function resetFailed(): void {
    try {
      log.error({ event: 'error_report_reset_failed' }, 'watcher could not be armed again');
    } catch {
      // Das Protokoll versagt; der Versand der uebrigen Nachrichten laeuft weiter.
    }
  }

  // Genau ein Versuch, kein Wiederholen: Die naechste angenommene Nachricht versucht es von selbst erneut.
  async function arm(armWith: WatcherReset): Promise<void> {
    let armed: boolean;
    try {
      armed = await armWith();
    } catch {
      armed = false;
    }
    notArmed = !armed;
    reminderDue = !armed;
    if (!armed) resetFailed();
  }

  // Der Ping laeuft erst nach der Antwort auf die Nachricht und vor der naechsten: Kaeme er erst nach einer
  // neuen Meldung an, stuende der Waechter wieder auf „in Ordnung“, ohne dass sie gemeldet worden waere.
  async function deliver(item: OutboxItem): Promise<void> {
    let delivered: boolean;
    try {
      delivered = await send(item.body);
    } catch {
      delivered = false;
    }
    if (!delivered) {
      deliveryFailed(item);
      return;
    }
    if (reset !== undefined) await arm(reset);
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
    reportNotArmed() {
      if (!notArmed || !reminderDue) return;
      reminderDue = false;
      log.error(
        { event: 'error_report_watcher_not_armed' },
        'watcher is still not armed again; later reports arrive silently',
      );
    },
    async idle() {
      while (sending !== null) await sending;
    },
  };
}
