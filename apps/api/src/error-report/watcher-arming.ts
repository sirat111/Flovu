import type { ReportLogger } from './logger.js';

// Wieder scharf stellen (ADR 0060 Abschnitt 6): Der Waechter benachrichtigt nur beim Wechsel auf „gestoert“. Nach
// jeder angenommenen Nachricht stellt ihn deshalb ein Erfolgs-Ping wieder auf „in Ordnung“; kommt der nicht an,
// erreicht die naechste Nachricht niemanden. Ein versaeumter Ping wird darum nachgeholt.

// Stellt den Waechter nach einer angenommenen Nachricht wieder scharf; `true`, wenn er den Ping angenommen hat.
export type WatcherReset = () => Promise<boolean>;

// Ist die Adresse dauerhaft falsch, soll das Nachholen das Protokoll nicht fluten.
const MAKE_UP_INTERVAL_MS = 60 * 60_000;
// Folgen Nachrichten Schlag auf Schlag, bekaeme ein zweiter Ping dieselbe Antwort wie der eben gescheiterte.
const PING_PAUSE_MS = 5_000;

export interface Arming {
  // Der Ping nach einer angenommenen Nachricht.
  arm(): Promise<void>;
  // Fehlt ein Ping, muss er der naechsten Nachricht vorausgehen, sonst kaeme sie still an.
  isPingFirst(): boolean;
  // Holt einen versaeumten Ping nach; ohne Versaeumnis geschieht nichts.
  makeUp(): Promise<void>;
  isMakeUpDue(t: number): boolean;
  // `missed`: ein Ping fehlt, das Nachholen steht noch aus. `failed`: Auch das Nachholen ist gescheitert.
  state(): 'armed' | 'missed' | 'failed';
  // Erinnert einmal je gescheitertem Ping daran, dass der Waechter noch nicht wieder scharf ist.
  reportNotArmed(): void;
}

export function createArming(options: {
  readonly log: ReportLogger;
  readonly now: () => Date;
  // Ohne Reset-Adresse bleibt der Waechter nach der ersten Nachricht gestoert und nimmt weitere still an.
  readonly reset: WatcherReset | undefined;
  readonly firstMakeUpAfterMs: number;
}): Arming {
  const { log, now, reset, firstMakeUpAfterMs } = options;
  let state: 'armed' | 'missed' | 'failed' = 'armed';
  let failedAt = 0;
  let makeUpAt = 0;
  let reminderDue = false;

  function resetFailed(): void {
    try {
      log.error({ event: 'error_report_reset_failed' }, 'watcher could not be armed again');
    } catch {
      // Das Protokoll versagt; der Versand der uebrigen Nachrichten laeuft weiter.
    }
  }

  async function ping(isMakeUp: boolean): Promise<void> {
    if (reset === undefined) return;
    let armed: boolean;
    try {
      armed = await reset();
    } catch {
      armed = false;
    }
    reminderDue = !armed;
    if (armed) {
      state = 'armed';
      return;
    }
    state = isMakeUp || state === 'failed' ? 'failed' : 'missed';
    failedAt = now().getTime();
    makeUpAt = failedAt + (state === 'failed' ? MAKE_UP_INTERVAL_MS : firstMakeUpAfterMs);
    resetFailed();
  }

  return {
    arm: () => ping(false),
    isPingFirst: () => state !== 'armed' && now().getTime() - failedAt >= PING_PAUSE_MS,
    makeUp: () => (state === 'armed' ? Promise.resolve() : ping(true)),
    isMakeUpDue: (t) => state !== 'armed' && t >= makeUpAt,
    state: () => state,
    reportNotArmed() {
      if (state === 'armed' || !reminderDue) return;
      reminderDue = false;
      log.error(
        { event: 'error_report_watcher_not_armed' },
        'watcher is still not armed again; later reports arrive silently',
      );
    },
  };
}
