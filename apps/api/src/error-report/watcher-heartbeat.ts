import type { ReportLogger } from './logger.js';
import type { OutboxState } from './watcher-outbox.js';

// Taegliches Lebenszeichen des Meldewegs (ADR 0060 Abschnitt 6). Bleibt es aus, alarmiert der Waechter von aussen;
// so faellt auch ein Meldeweg auf, der selbst niemanden mehr erreicht. Deshalb geht es nur hinaus, solange keine
// Meldung unterwegs, zuletzt keine verloren und der Waechter fuer die naechste scharf ist. Es hat einen eigenen
// Eintrag beim Waechter und stellt den der Fehlermeldungen nie auf „in Ordnung“.

// Schickt das Lebenszeichen; `true`, wenn der Waechter es gezaehlt hat.
export type WatcherPing = () => Promise<boolean>;

const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60_000;
// Nach einem gescheiterten Ping: oft genug, um in der Schonfrist des Waechters (Vorgabe 6 Stunden) noch anzukommen.
const HEARTBEAT_RETRY_MS = 60 * 60_000;

export interface WatcherHeartbeat {
  tick(t: number, channel: OutboxState): void;
  idle(): Promise<void>;
}

export function createWatcherHeartbeat(options: {
  readonly log: ReportLogger;
  readonly ping: WatcherPing;
}): WatcherHeartbeat {
  const { log, ping } = options;
  // Das erste geht beim ersten Takt nach dem Start hinaus.
  let dueAt = Number.NEGATIVE_INFINITY;
  let withheldWritten = false;
  let pinging: Promise<void> | null = null;

  function write(event: string, message: string): void {
    try {
      log.error({ event }, message);
    } catch {
      // Das Protokoll versagt; das ausbleibende Lebenszeichen faellt beim Waechter trotzdem auf.
    }
  }

  function withhold(): void {
    if (withheldWritten) return;
    withheldWritten = true;
    write(
      'error_report_heartbeat_withheld',
      'heartbeat withheld because error reports do not get through',
    );
  }

  async function send(t: number): Promise<void> {
    let counted: boolean;
    try {
      counted = await ping();
    } catch {
      counted = false;
    }
    if (counted) return;
    dueAt = t + HEARTBEAT_RETRY_MS;
    write('error_report_heartbeat_failed', 'heartbeat of the error reports was not accepted');
  }

  return {
    tick(t, channel) {
      if (pinging !== null || t < dueAt || channel === 'busy') return;
      if (channel === 'broken') {
        withhold();
        return;
      }
      withheldWritten = false;
      dueAt = t + HEARTBEAT_INTERVAL_MS;
      pinging = send(t).finally(() => {
        pinging = null;
      });
    },
    async idle() {
      await pinging;
    },
  };
}
