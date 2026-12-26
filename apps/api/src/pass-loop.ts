import type { FastifyBaseLogger } from 'fastify';

// Der gemeinsame Takt der Hintergrund-Schleifen im Serverprozess (Regel 1): kein eigener Dienst, eine Schleife neben den
// Routen. Der naechste Durchlauf wird erst geplant, wenn der vorige fertig ist; so ueberholen sich zwei Durchlaeufe nie,
// auch wenn einer laenger dauert als der Takt. Was ein Durchlauf tut, loggt und meldet, gehoert der einzelnen Schleife.

// Plant einen Rueckruf nach `delayMs` und gibt zurueck, wie er sich wieder abbestellen laesst. Tests reichen einen Takt
// herein, den sie von Hand ausloesen.
export interface Ticker {
  schedule(tick: () => Promise<void>, delayMs: number): () => void;
}

// `tick` wird nicht weiter behandelt: Jeder Durchlauf faengt seine Fehler selbst ab. Tut er es nicht, ist das ein Fehler
// im Code und erreicht den Meldeweg des Prozesses.
export const timerTicker: Ticker = {
  schedule(tick, delayMs) {
    const handle = setTimeout(() => void tick(), delayMs);
    return () => clearTimeout(handle);
  },
};

export interface HaltableLoopOptions {
  // Bis zum ersten Durchlauf nach dem Start; ohne Angabe ein Takt.
  readonly initialDelayMs?: number;
  // Zwischen dem Ende eines Durchlaufs und dem Beginn des naechsten.
  readonly intervalMs: number;
  readonly runOnce: () => Promise<void>;
  readonly ticker?: Ticker | undefined;
}

export interface HaltableLoop {
  // Plant den ersten Durchlauf, genau einmal; nach dem Halt nichts mehr.
  start(): void;
  // Plant nichts mehr und gibt den laufenden Durchlauf zurueck, wenn es einen gibt. Er laeuft weiter.
  halt(): Promise<void> | undefined;
  isHalted(): boolean;
}

// Fuer Schleifen, die beim Beenden nicht auf ihre eigene Frist warten; der Grund steht jeweils dort. Alle anderen nehmen
// `createPassLoop`.
export function createHaltableLoop(options: HaltableLoopOptions): HaltableLoop {
  const { intervalMs, runOnce } = options;
  const ticker = options.ticker ?? timerTicker;
  let started = false;
  let halted = false;
  let cancelPlanned: (() => void) | undefined;
  let running: Promise<void> | undefined;

  async function tick(): Promise<void> {
    cancelPlanned = undefined;
    if (halted) return;
    try {
      running = runOnce();
      await running;
    } finally {
      running = undefined;
      plan(intervalMs);
    }
  }

  function plan(delayMs: number): void {
    if (halted) return;
    cancelPlanned = ticker.schedule(tick, delayMs);
  }

  return {
    start() {
      if (started || halted) return;
      started = true;
      plan(options.initialDelayMs ?? intervalMs);
    },
    halt() {
      halted = true;
      cancelPlanned?.();
      cancelPlanned = undefined;
      return running;
    },
    isHalted: () => halted,
  };
}

// Anfang der Ereignisnamen einer Schleife im Protokoll: `<name>_log_failed` und `<name>_stop_timed_out` schreibt der
// Baustein, alle uebrigen die Schleife selbst. Feste Liste, damit in keinen Text etwas aus den Daten geraet (Regel 8).
export type PassLoopName = 'dispatch' | 'print_watch' | 'quote_cleanup' | 'retention' | 'timer';

const titleOf = (name: PassLoopName): string => name.replaceAll('_', ' ');

export type SafeWrite = (log: FastifyBaseLogger, write: () => void) => void;

// Schreibt eine Logzeile oder Meldung so, dass ihr Scheitern weder die uebrigen noch den naechsten Takt aufhaelt.
// Gemeldet wird der Ausfall selbst nur mit festem Text.
export function safelyFor(name: PassLoopName): SafeWrite {
  return (log, write) => {
    try {
      write();
    } catch {
      try {
        log.error(
          { event: `${name}_log_failed` },
          `${titleOf(name)} log line could not be written`,
        );
      } catch {
        // Auch die Meldung ueber den Ausfall liess sich nicht schreiben. Ein anderes Ziel als das Log gibt es hier nicht;
        // der Takt muss trotzdem weiterlaufen.
      }
    }
  };
}

// Fuer einen Zustand, der ueber viele Takte anhaelt: `true` nur beim Eintritt, wieder erst, nachdem er vorbei war.
export function createEntryGate(): (inState: boolean) => boolean {
  let before = false;
  return (inState) => {
    const entered = inState && !before;
    before = inState;
    return entered;
  };
}

export interface PassLoopOptions extends HaltableLoopOptions {
  readonly name: PassLoopName;
  readonly log: FastifyBaseLogger;
  // So lange wartet `stop` hoechstens auf einen laufenden Durchlauf. Ohne Angabe 2000: Alle Schleifen enden nacheinander
  // im Zeitbudget des Herunterfahrens, und ein abgebrochener Durchlauf schadet nicht. Wo das nicht gilt, gibt die
  // Schleife eine eigene Frist an.
  readonly closeTimeoutMs?: number | undefined;
}

export interface PassLoop {
  start(): void;
  // Endet immer ohne Fehler, spaetestens nach der Frist.
  stop(): Promise<void>;
}

const DEFAULT_CLOSE_TIMEOUT_MS = 2_000;

export function createPassLoop(options: PassLoopOptions): PassLoop {
  const { name, log } = options;
  const closeTimeoutMs = options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS;
  const loop = createHaltableLoop(options);
  const safely = safelyFor(name);

  return {
    start: () => loop.start(),
    async stop() {
      const running = loop.halt();
      if (running === undefined) return;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timedOut = new Promise<boolean>((done) => {
        timer = setTimeout(() => done(true), closeTimeoutMs);
      });
      // Ein Durchlauf, der doch wirft, ist auch zu Ende; seinen Fehler traegt der Takt selbst weiter.
      const ended = running.then(
        () => false,
        () => false,
      );
      const gaveUp = await Promise.race([ended, timedOut]);
      clearTimeout(timer);
      if (!gaveUp) return;
      // Der Durchlauf laeuft weiter, plant danach aber nichts mehr.
      safely(log, () =>
        log.warn(
          { event: `${name}_stop_timed_out`, close_timeout_ms: closeTimeoutMs },
          `${titleOf(name)} loop stop timed out`,
        ),
      );
    },
  };
}
