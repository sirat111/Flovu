import { OperatorCommandAborted, type OperatorTerminal } from './operator-account-run.js';

// Das echte Terminal des Befehls `operator-account`. Eingaben liest es Zeichen fuer Zeichen im Rohmodus: das Passwort
// ohne Echo, den Code mit Echo. Nichts davon geht in eine Datei oder ein Protokoll; die Ausgabe eines
// `docker compose exec` geht an den Aufrufer. Strg+C und Strg+D brechen ab, ohne etwas zu speichern; ebenso das Ende,
// Schliessen oder ein Fehler der Eingabe und SIGTERM oder SIGHUP (Terminal zu, Container haelt an). Jeder Abbruch
// schaltet den Rohmodus wieder aus, sonst bliebe das Terminal des Betreibers ohne Echo zurueck.

const ENTER = new Set(['\r', '\n']);
const CTRL_C = '\u0003';
const CTRL_D = '\u0004';
const BACKSPACE = new Set(['\u007f', '\b']);
// Bildschirm samt Ruecklauf leeren und Schreibmarke nach oben links.
const CLEAR_ALL = '\u001b[3J\u001b[2J\u001b[H';
const ABORT_SIGNALS = ['SIGTERM', 'SIGHUP'] as const;
const ABORT_EVENTS = ['end', 'close', 'error'] as const;

// Was das Terminal von stdin, stdout, stderr und den Signalen des Prozesses braucht; im Betrieb `process`, im Test ein
// Ersatz.
export interface TerminalInput {
  readonly isTTY?: boolean;
  readonly readableEnded?: boolean;
  setRawMode?(mode: boolean): unknown;
  setEncoding(encoding: 'utf8'): unknown;
  resume(): unknown;
  pause(): unknown;
  on(event: 'data', listener: (chunk: string) => void): unknown;
  on(event: (typeof ABORT_EVENTS)[number], listener: () => void): unknown;
  off(event: 'data', listener: (chunk: string) => void): unknown;
  off(event: (typeof ABORT_EVENTS)[number], listener: () => void): unknown;
}

export interface TerminalOutput {
  readonly isTTY?: boolean;
  write(text: string): unknown;
}

export interface TerminalSignals {
  on(signal: (typeof ABORT_SIGNALS)[number], listener: () => void): unknown;
  off(signal: (typeof ABORT_SIGNALS)[number], listener: () => void): unknown;
}

export interface TerminalIo {
  readonly stdin: TerminalInput;
  readonly stdout: TerminalOutput;
  readonly stderr: TerminalOutput;
  readonly signals: TerminalSignals;
}

function readKeys(io: TerminalIo, prompt: string, echo: boolean): Promise<string> {
  const { stdin, stdout, signals } = io;
  stdout.write(prompt);
  return new Promise((resolve, reject) => {
    // Schon beendete Eingabe meldet kein Ende mehr; ohne diese Pruefung wartete der Befehl fuer immer.
    if (stdin.readableEnded === true) {
      stdout.write('\n');
      reject(new OperatorCommandAborted());
      return;
    }
    let value: string[] = [];
    const finish = (): void => {
      stdin.off('data', onData);
      for (const event of ABORT_EVENTS) stdin.off(event, onAbort);
      for (const signal of ABORT_SIGNALS) signals.off(signal, onAbort);
      stdin.setRawMode?.(false);
      stdin.pause();
      stdout.write('\n');
    };
    const onAbort = (): void => {
      finish();
      reject(new OperatorCommandAborted());
    };
    const onData = (chunk: string): void => {
      for (const char of chunk) {
        if (ENTER.has(char)) {
          finish();
          resolve(value.join(''));
          return;
        }
        if (char === CTRL_C || char === CTRL_D) {
          onAbort();
          return;
        }
        if (BACKSPACE.has(char)) {
          if (value.length > 0 && echo) stdout.write('\b \b');
          value = value.slice(0, -1);
          continue;
        }
        // Steuerzeichen (Pfeiltasten, Escape-Folgen) gehoeren nicht zur Eingabe.
        if (char < ' ' || char === '\u001b') continue;
        value.push(char);
        if (echo) stdout.write(char);
      }
    };
    stdin.setEncoding('utf8');
    stdin.setRawMode?.(true);
    stdin.resume();
    stdin.on('data', onData);
    for (const event of ABORT_EVENTS) stdin.on(event, onAbort);
    for (const signal of ABORT_SIGNALS) signals.on(signal, onAbort);
  });
}

const processIo = (): TerminalIo => ({
  stdin: process.stdin,
  stdout: process.stdout,
  stderr: process.stderr,
  signals: process,
});

export function processTerminal(io: TerminalIo = processIo()): OperatorTerminal {
  return {
    interactive: io.stdin.isTTY === true && io.stdout.isTTY === true,
    readSecret: (prompt) => readKeys(io, prompt, false),
    readLine: (prompt) => readKeys(io, prompt, true),
    out: (text) => {
      io.stdout.write(`${text}\n`);
    },
    err: (text) => {
      io.stderr.write(`${text}\n`);
    },
    clearScreen: () => {
      io.stdout.write(CLEAR_ALL);
    },
  };
}
