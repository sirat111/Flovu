import type {
  CreateOperatorAccountResult,
  OperatorAccountStatus,
  OperatorAccountStatusResult,
  OperatorAdminResult,
} from '@fluvo/core/operator-account-admin';
import {
  checkOperatorPassword,
  formatTotpSecret,
  type OperatorPasswordProblem,
} from '@fluvo/core/operator-auth';
import {
  OPERATOR_ACCOUNT_USAGE,
  type OperatorAccountCommand,
  parseOperatorAccountArgs,
} from './operator-account-args.js';

// Ablauf des Befehls `operator-account` (ADR 0071 Punkt 5 und 7). Er laeuft im Programm-Container als eigener, kurzer
// Prozess und nur an einem Terminal. Das Passwort tippt der Betreiber zweimal verdeckt ein; der Befehl erzeugt und zeigt keins.
// Der Schluessel des zweiten Faktors erscheint genau einmal als Text, danach wird ein Code aus der App verlangt und der
// Bildschirm geleert. Gespeichert wird erst, wenn der Code stimmt. Jede Handlung schreibt der Kern als eine
// Protokollzeile; hier wird nichts protokolliert. Konto-Befehle und Terminal sind Ports, damit der Ablauf ohne
// Datenbank und ohne echtes Terminal pruefbar ist.

export interface OperatorTerminal {
  // Nur an einem echten Terminal laesst sich verdeckt tippen und der Bildschirm leeren.
  readonly interactive: boolean;
  readSecret(prompt: string): Promise<string>;
  readLine(prompt: string): Promise<string>;
  out(text: string): void;
  err(text: string): void;
  // Leert Bildschirm und Ruecklauf des Terminals, damit der Schluessel nicht sichtbar stehen bleibt.
  clearScreen(): void;
}

type PasswordInput = { readonly login: string; readonly password: string };
type SecretInput = { readonly login: string; readonly secret: Buffer; readonly code: string };
type LoginInput = { readonly login: string };

export interface OperatorAccountPorts {
  newSecret(): Buffer;
  create(input: PasswordInput & SecretInput): Promise<CreateOperatorAccountResult>;
  resetPassword(
    input: PasswordInput,
  ): Promise<OperatorAdminResult<OperatorPasswordProblem | 'unknown_login'>>;
  resetTotp(
    input: SecretInput,
  ): Promise<OperatorAdminResult<'invalid_secret' | 'wrong_code' | 'unknown_login'>>;
  unlock(input: LoginInput): Promise<OperatorAdminResult<'unknown_login'>>;
  disable(input: LoginInput): Promise<OperatorAdminResult<'unknown_login'>>;
  status(input: LoginInput): Promise<OperatorAccountStatusResult>;
}

const ISSUER = 'flovu';

// Jeder Grund, den ein Konto-Befehl oder die Passwortregel melden kann. Der Typ folgt aus den Ports: Kommt ein Grund
// dazu, fehlt sein Text unten beim Uebersetzen auf.
type ReasonOf<Result> = Result extends { readonly ok: false; readonly reason: infer Reason }
  ? Reason
  : never;
type FailureReason =
  | ReasonOf<Awaited<ReturnType<OperatorAccountPorts[keyof OperatorAccountPorts]>>>
  | OperatorPasswordProblem;

// Gruende in Worten, ohne Eingaben.
const REASONS: Readonly<Record<FailureReason, string>> = {
  invalid_login: 'Der Kontoname passt nicht zum Muster.',
  too_short: 'Das Passwort ist zu kurz (mindestens 16 Zeichen).',
  too_long: 'Das Passwort ist zu lang (höchstens 256 Zeichen).',
  same_as_login: 'Das Passwort darf nicht gleich dem Kontonamen sein.',
  invalid_secret:
    'Der Schlüssel für die App hat nicht die erwartete Länge. Es wurde nichts gespeichert.',
  wrong_code: 'Der Code aus der App stimmt nicht. Es wurde nichts gespeichert.',
  login_taken: 'Diesen Kontonamen gibt es schon.',
  unknown_login: 'Ein Konto mit diesem Namen gibt es nicht.',
};

function fail(terminal: OperatorTerminal, reason: FailureReason): number {
  terminal.err(REASONS[reason]);
  return 1;
}

// Das Lesen am Terminal endete ohne Eingabe: Strg+C oder Strg+D, Ende oder Fehler der Eingabe, SIGTERM oder SIGHUP.
export class OperatorCommandAborted extends Error {
  override readonly name = 'OperatorCommandAborted';

  constructor() {
    super('operator command aborted at the terminal');
  }
}

// Exit-Code eines Abbruchs, wie ihn Shells fuer Strg+C kennen.
export const OPERATOR_COMMAND_ABORTED_EXIT = 130;

const DRIVER_CODE = /^[A-Z0-9_]{1,32}$/;

// SQLSTATE bzw. Fehlercode des Treibers, auch hinter einem umhuellenden Fehler der Abfrage (`cause`); nur, wenn er wie
// ein Code aussieht, denn sonst koennte dort Text stehen.
function driverCodeOf(error: unknown): string | undefined {
  for (let current = error, depth = 0; depth < 3; depth += 1) {
    if (typeof current !== 'object' || current === null) return undefined;
    const code: unknown = Reflect.get(current, 'code');
    if (typeof code === 'string' && DRIVER_CODE.test(code)) return code;
    current = Reflect.get(current, 'cause');
  }
  return undefined;
}

// Meldung und Exit-Code fuer einen Abbruch des Befehls. Nur Fehlerklasse und Code: Eine Meldung kann Eingaben oder
// Verbindungsdaten tragen.
export function describeCommandFailure(error: unknown): {
  readonly exitCode: number;
  readonly message: string;
} {
  if (error instanceof OperatorCommandAborted) {
    return {
      exitCode: OPERATOR_COMMAND_ABORTED_EXIT,
      message: 'Abgebrochen. Es wurde nichts gespeichert.',
    };
  }
  const name = error instanceof Error ? error.name : 'unbekannt';
  const code = driverCodeOf(error);
  return {
    exitCode: 1,
    message: `Abbruch (${name}${code === undefined ? '' : `, Code ${code}`}).`,
  };
}

// Zweimal verdeckt; erst wenn beide gleich sind und das Passwort die Regeln erfuellt, geht es weiter.
async function askPassword(terminal: OperatorTerminal, login: string): Promise<string | null> {
  const password = await terminal.readSecret('Neues Passwort: ');
  const repeated = await terminal.readSecret('Passwort wiederholen: ');
  if (password !== repeated) {
    terminal.err('Die beiden Eingaben sind verschieden. Es wurde nichts gespeichert.');
    return null;
  }
  const check = checkOperatorPassword(password, login);
  if (!check.ok) {
    fail(terminal, check.reason);
    return null;
  }
  return password;
}

// Zeigt den Schluessel einmal, verlangt einen Code und leert danach in jedem Fall den Bildschirm.
async function withShownSecret<T>(
  terminal: OperatorTerminal,
  login: string,
  secret: Buffer,
  store: (code: string) => Promise<T>,
): Promise<T> {
  terminal.out('Schlüssel für die Authenticator-App (TOTP, 6 Ziffern, 30 Sekunden), einmalig:');
  terminal.out('');
  terminal.out(`   ${formatTotpSecret(secret)}`);
  terminal.out('');
  terminal.out(`Aussteller: ${ISSUER}   Konto: ${login}`);
  try {
    const code = await terminal.readLine('Code aus der App: ');
    return await store(code.trim());
  } finally {
    terminal.clearScreen();
  }
}

function formatStatus(terminal: OperatorTerminal, status: OperatorAccountStatus): void {
  terminal.out(`Harte Sperre: ${status.locked ? 'gesperrt' : 'nicht gesperrt'}`);
  terminal.out(`Abgeschaltet: ${status.disabled ? 'ja' : 'nein'}`);
  terminal.out(`Letzte Anmeldung: ${status.lastSignInAt?.toISOString() ?? '—'}`);
  terminal.out(`Letzte Fehlversuche:${status.recentFailures.length === 0 ? ' —' : ''}`);
  for (const failure of status.recentFailures) {
    terminal.out(`   ${failure.at.toISOString()}  ${failure.action}`);
  }
}

async function run(
  command: OperatorAccountCommand,
  login: string,
  ports: OperatorAccountPorts,
  terminal: OperatorTerminal,
): Promise<number> {
  switch (command) {
    case 'create': {
      const password = await askPassword(terminal, login);
      if (password === null) return 1;
      const secret = ports.newSecret();
      const result = await withShownSecret(terminal, login, secret, (code) =>
        ports.create({ login, password, secret, code }),
      );
      if (!result.ok) return fail(terminal, result.reason);
      terminal.out('Konto angelegt. Anmelden mit Kontoname, Passwort und Code aus der App.');
      return 0;
    }
    case 'reset-password': {
      const password = await askPassword(terminal, login);
      if (password === null) return 1;
      const result = await ports.resetPassword({ login, password });
      if (!result.ok) return fail(terminal, result.reason);
      terminal.out('Passwort neu gesetzt. Alle Sitzungen dieses Kontos sind beendet.');
      return 0;
    }
    case 'reset-totp': {
      const secret = ports.newSecret();
      const result = await withShownSecret(terminal, login, secret, (code) =>
        ports.resetTotp({ login, secret, code }),
      );
      if (!result.ok) return fail(terminal, result.reason);
      terminal.out('Neuer Schlüssel gespeichert. Alle Sitzungen beendet, harte Sperre aufgehoben.');
      return 0;
    }
    case 'unlock': {
      const result = await ports.unlock({ login });
      if (!result.ok) return fail(terminal, result.reason);
      terminal.out(
        'Harte Sperre aufgehoben. Die Pause nach falschen Passwörtern endet von selbst.',
      );
      return 0;
    }
    case 'disable': {
      const result = await ports.disable({ login });
      if (!result.ok) return fail(terminal, result.reason);
      terminal.out('Konto abgeschaltet. Alle Sitzungen dieses Kontos sind beendet.');
      return 0;
    }
    case 'status': {
      const result = await ports.status({ login });
      if (!result.ok) return fail(terminal, result.reason);
      formatStatus(terminal, result.status);
      return 0;
    }
  }
}

// Ergebnis ist der Exit-Code: 0 erledigt, 1 abgelehnt oder gescheitert, 2 Aufruf falsch. Ein Abbruch am Terminal
// kommt als `OperatorCommandAborted` heraus (Exit-Code 130 ueber `describeCommandFailure`).
export async function runOperatorAccount(
  argv: readonly string[],
  ports: OperatorAccountPorts,
  terminal: OperatorTerminal,
): Promise<number> {
  const args = parseOperatorAccountArgs(argv);
  if (!args.ok) {
    if (args.error === 'invalid_input') terminal.err('Ungültig: --login');
    terminal.err(OPERATOR_ACCOUNT_USAGE);
    return 2;
  }
  if (!terminal.interactive) {
    terminal.err('Dieser Befehl braucht ein Terminal (docker compose exec ohne -T).');
    return 1;
  }
  return run(args.command, args.login, ports, terminal);
}
