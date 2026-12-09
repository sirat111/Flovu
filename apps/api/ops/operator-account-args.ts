import { parseArgs } from 'node:util';
import { OperatorLoginNameSchema } from '@fluvo/schemas';

// Argumente des Befehls `operator-account` (ADR 0070 Punkt 5): ein Unterbefehl und `--login`. Rein und ohne Datenbank.
// Ein Geheimnis nimmt der Befehl nie als Argument an — es stuende sonst im Befehlsverlauf und in der Prozessliste.
// Unbekannte Schalter, doppelte Angaben und Reste werden abgelehnt statt ignoriert.

export const OPERATOR_ACCOUNT_COMMANDS = [
  'create',
  'reset-password',
  'reset-totp',
  'unlock',
  'disable',
  'status',
] as const;
export type OperatorAccountCommand = (typeof OPERATOR_ACCOUNT_COMMANDS)[number];

export type ParsedOperatorAccountArgs =
  | { readonly ok: true; readonly command: OperatorAccountCommand; readonly login: string }
  | { readonly ok: false; readonly error: 'usage' }
  // Welcher Schalter ungueltig ist, nie sein Wert.
  | { readonly ok: false; readonly error: 'invalid_input'; readonly fields: readonly 'login'[] };

export const OPERATOR_ACCOUNT_USAGE = [
  'Aufruf: operator-account <Unterbefehl> --login <Kontoname>',
  '  create          Konto anlegen: Passwort zweimal verdeckt, dann den Schlüssel in die Authenticator-App',
  '  reset-password  neues Passwort; alle Sitzungen enden',
  '  reset-totp      neuer Schlüssel für die App; alle Sitzungen enden, harte Sperre aufgehoben',
  '  unlock          harte Sperre nach falschen Codes aufheben (die Pause nach falschen Passwörtern endet von selbst)',
  '  disable         Konto abschalten; alle Sitzungen enden, gelöscht wird nichts',
  '  status          Sperre, letzte Anmeldung und letzte Fehlversuche zeigen',
  '  Kontoname: 3 bis 32 Zeichen aus a–z, 0–9, Punkt, Unterstrich und Bindestrich. Passwort und Code nie als Argument.',
].join('\n');

function isCommand(value: string | undefined): value is OperatorAccountCommand {
  return OPERATOR_ACCOUNT_COMMANDS.some((command) => command === value);
}

function readSwitches(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      options: { login: { type: 'string' } },
      strict: true,
      allowPositionals: true,
      tokens: true,
    });
  } catch (error) {
    // parseArgs nennt das falsche Argument im Text, womoeglich ein Passwort; nach aussen geht nur „Aufruf falsch".
    if (error instanceof TypeError) return undefined;
    throw error;
  }
}

export function parseOperatorAccountArgs(argv: readonly string[]): ParsedOperatorAccountArgs {
  const read = readSwitches(argv);
  if (read === undefined) return { ok: false, error: 'usage' };
  // parseArgs nimmt bei Wiederholung still den letzten Wert; hier ist jede Angabe genau einmal erlaubt.
  const seen = read.tokens.filter((token) => token.kind === 'option').map((token) => token.name);
  if (new Set(seen).size !== seen.length) return { ok: false, error: 'usage' };
  const [command, ...rest] = read.positionals;
  const login = read.values.login;
  if (!isCommand(command) || rest.length > 0 || login === undefined) {
    return { ok: false, error: 'usage' };
  }
  if (!OperatorLoginNameSchema.safeParse(login).success) {
    return { ok: false, error: 'invalid_input', fields: ['login'] };
  }
  return { ok: true, command, login };
}
