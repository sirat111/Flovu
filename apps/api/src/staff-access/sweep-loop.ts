import type { FastifyBaseLogger } from 'fastify';
import type { Ticker } from '../dispatch-loop.js';
import { createWindowGate } from '../throttle.js';
import {
  reportStaffAccessProblem,
  type StaffAccessEnding,
  type StaffAccessReportPoint,
} from './end-of-access.js';
import type { OpenStaffAccess, StaffAccessStore } from './session-store.js';

// Aufraeum-Takt der Zugriffs-Sitzungen im Serverprozess (ADR 0075 Punkt 2 und 4, Regel 1): eine Schleife neben den
// Routen wie der Verteiler. Eine abgelaufene Sitzung bleibt im Speicher liegen, bis ein Durchlauf sie vergisst und ihr
// Ende meldet; ohne den Takt stuende ein Ablauf nie im Betreiber-Protokoll. Der naechste Durchlauf wird erst geplant,
// wenn der vorige fertig ist. Geloggt werden nur feste Werte, nie der Text eines Fehlers.
//
// Danach prueft jeder Durchlauf das Konto jeder laufenden Sitzung mit derselben Pruefung wie je Anfrage (Notweg nach
// ADR 0071): Ein abgeschaltetes oder gesperrtes Konto oder ein neu gesetzter Zugang beendet den Zugriff spaetestens
// nach einem Takt, auch ohne Anfrage. Eine Stoerung der Pruefung ist kein Urteil ueber das Konto und beendet nichts.

export interface StaffAccessSweepLoopOptions {
  readonly intervalMs: number;
  readonly store: Pick<StaffAccessStore, 'sweep' | 'openSessions' | 'endByHandle'>;
  readonly now: () => Date;
  readonly ending: Pick<StaffAccessEnding, 'end'>;
  readonly checkAccount: (accountId: string, credentialsMark: string) => Promise<boolean>;
  readonly log: FastifyBaseLogger;
  readonly report: StaffAccessReportPoint;
  readonly ticker?: Ticker;
  // Laeuft am Anfang jedes Durchlaufs mit dessen Uhr, vor der Suche nach Abgelaufenem. Die Einhaengestelle raeumt hier
  // die abgelaufenen Betreiber-Sitzungen weg, deren Ende den Zugriff des Kontos beendet (ADR 0075 Punkt 2); so kennt
  // der Takt keinen Betreiber-Code. Ein Wurf wird geloggt und unter eigener Art gemeldet, haelt den Durchlauf aber
  // nicht auf.
  readonly beforePass?: (now: Date) => void;
}

export interface StaffAccessSweepLoop {
  start(): void;
  // Plant nichts mehr und gibt den laufenden Durchlauf zurueck, ohne eigene Frist: Die setzt das Herunterfahren fuer
  // Takt und Enden gemeinsam (siehe `shutDownStaffAccess`). Nur mit aeusserer Frist aufrufen, sonst haengt der Aufrufer
  // an einer haengenden Kontopruefung.
  stop(): Promise<void>;
}

// Wie bei der Loeschfrist: Alle Schleifen enden nacheinander im Zeitbudget des Herunterfahrens. Fuer den Zugriff gilt
// die Frist fuer Halt des Takts und Schreiben der Enden zusammen.
export const DEFAULT_STAFF_ACCESS_CLOSE_TIMEOUT_MS = 2_000;

// Eine dauerhaft gestoerte Kontopruefung, ein dauerhaft scheiternder Durchlauf oder Schritt davor meldet sich
// hoechstens einmal je Fenster beim Meldepunkt, jedes mit eigenem Fenster, damit keine Meldung die andere verdeckt;
// kuerzer als der Leerlauf eines Zugriffs, damit eine Stoerung waehrend eines Zugriffs mehr als einmal auffaellt.
export const STAFF_ACCESS_CHECK_REPORT_WINDOW_MS = 10 * 60 * 1000;

// `tick` faengt jeden Fehler selbst ab (siehe `runOnce`) und wird deshalb nicht weiter behandelt.
const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

const errorClassOf = (error: unknown): string =>
  error instanceof Error ? error.name : typeof error;

export function createStaffAccessSweepLoop(
  options: StaffAccessSweepLoopOptions,
): StaffAccessSweepLoop {
  const { intervalMs, store, now, ending, checkAccount, log, report, beforePass } = options;
  const ticker = options.ticker ?? timerTicker;
  const checkReportGate = createWindowGate(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS);
  const passReportGate = createWindowGate(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS);
  const beforePassReportGate = createWindowGate(STAFF_ACCESS_CHECK_REPORT_WINDOW_MS);

  let started = false;
  let stopped = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  // Beendet wird ueber das Handle: Hat inzwischen eine Anfrage die Sitzung beendet oder ein neues Ticket sie
  // verdraengt, gibt der Speicher nichts heraus, und es bleibt beim einen Ende des anderen Wegs. Gibt den Fehler einer
  // gestoerten Pruefung zurueck, damit der Durchlauf ihn einmal gesammelt meldet.
  async function checkAccountOf(
    open: OpenStaffAccess,
  ): Promise<{ readonly failed: unknown } | null> {
    let holds: boolean;
    try {
      holds = await checkAccount(open.access.accountId, open.credentialsMark);
    } catch (error) {
      return { failed: error };
    }
    if (holds) return null;
    const ended = store.endByHandle(open.handle, now());
    if (ended !== null) await ending.end(ended, 'account_invalid');
    return null;
  }

  async function checkAccounts(): Promise<void> {
    const failures: unknown[] = [];
    for (const open of store.openSessions(now())) {
      // Nach dem Halt hat das Herunterfahren den Speicher geleert; jede weitere Pruefung bewirkte nichts und kostete
      // nur Zeit aus seiner Frist.
      if (stopped) break;
      const outcome = await checkAccountOf(open);
      if (outcome !== null) failures.push(outcome.failed);
    }
    if (failures.length === 0) return;
    const [first] = failures;
    log.error(
      {
        event: 'staff_access.sweep_account_check_failed',
        error_class: errorClassOf(first),
        failed_check_count: failures.length,
      },
      'staff access: account check in the sweep failed',
    );
    if (checkReportGate.firstInWindow(now())) {
      reportStaffAccessProblem(report, { type: 'account_check_failed' }, first);
    }
  }

  // Ein werfender Schritt vor dem Durchlauf haelt den Durchlauf nicht auf: Abgelaufene Zugriffe enden trotzdem, und die
  // Kontopruefung laeuft. Eigene Zeile und eigene Meldung mit eigenem Fenster, dieselbe Art wie beim Schritt vor der
  // Pruefung eines Zugriffs (`guardBeforeAccessCheck`), denn es ist dasselbe Aufraeumen.
  function runBeforePass(): void {
    if (beforePass === undefined) return;
    try {
      beforePass(now());
    } catch (error) {
      log.error(
        { event: 'staff_access.sweep_before_pass_failed', error_class: errorClassOf(error) },
        'staff access: step before the sweep pass failed, pass goes on',
      );
      if (beforePassReportGate.firstInWindow(now())) {
        reportStaffAccessProblem(report, { type: 'before_access_check_failed' }, error);
      }
    }
  }

  // Ein werfender Durchlauf beendet die Schleife nicht: laut loggen, im naechsten Takt weiter. Die abgelaufenen
  // Sitzungen sind mit `sweep` alle auf einmal aus dem Speicher; ihre Enden laufen deshalb nebeneinander an, damit jede
  // sofort ihre Logzeile hat, auch wenn das Herunterfahren das Warten auf das Schreiben abbricht. `end` wirft nie.
  async function runOnce(): Promise<void> {
    try {
      runBeforePass();
      await Promise.all(store.sweep(now()).map((expired) => ending.end(expired, 'expired')));
      await checkAccounts();
    } catch (error) {
      log.error(
        { event: 'staff_access.sweep_failed', error_class: errorClassOf(error) },
        'staff access: sweep pass failed',
      );
      if (passReportGate.firstInWindow(now())) {
        reportStaffAccessProblem(report, { type: 'pass_failed' }, error);
      }
    }
  }

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (stopped) return;
    try {
      running = runOnce();
      await running;
    } finally {
      running = undefined;
      plan();
    }
  }

  function plan(): void {
    if (stopped) return;
    cancelPlanned = ticker.schedule(tick, intervalMs);
  }

  return {
    start() {
      if (started || stopped) return;
      started = true;
      plan();
    },
    async stop() {
      stopped = true;
      cancelPlanned?.();
      cancelPlanned = undefined;
      // `runOnce` faengt jeden Fehler selbst; das Warten kann also nicht werfen.
      await running;
    },
  };
}
