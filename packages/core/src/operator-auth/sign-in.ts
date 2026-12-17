import { appendOperatorAudit, type OperatorTx, sql, withOperator } from '@fluvo/db/operator';
import type { OperatorAccountAuditAction, OperatorSignInFailureAction } from '@fluvo/schemas';
import { type AccountForSignIn, lockAccountById, readAccountByLogin } from './account-rows.js';
import type { PasswordPauses } from './password-pauses.js';
import { OPERATOR_PASSWORD_PLACEHOLDER_HASH } from './password.js';
import { openTotpSecret } from './secret-box.js';
import type { TotpCheck } from './totp.js';

// Anmeldung am Betreiber-Bereich in einem Schritt (ADR 0071 Punkt 2 bis 4): Kontoname, Passwort und Code.
//
// Gleiche Arbeit in jedem Zweig: genau eine Passwortpruefung (bei unbekanntem Namen gegen einen Platzhalter-Hash),
// genau eine gesperrte Abfrage der Kontozeile (bei unbekanntem Namen gegen eine ID, die es nie gibt) und genau eine
// Codepruefung ueber alle drei Abschnitte (bei unbekanntem Namen gegen ein Platzhalter-Geheimnis), erst danach wird
// entschieden. So verraet weder die Antwort noch die Antwortzeit, welcher Teil stimmte; den Grund nennt nur die eine
// Protokollzeile, die jeder Zweig schreibt, auch der nicht passende Schluessel. Den Weg nach aussen (immer dieselbe
// 401) baut der Aufrufer.
//
// Das Passwort wird ausserhalb der Sperre geprueft, weil scrypt mit den Betreiber-Kosten dauert. Code, Zaehler und
// letzter Abschnitt werden dagegen mit gesperrter Kontozeile gelesen und geschrieben: Zwei gleichzeitige Anmeldungen
// mit demselben Code kommen nie beide durch. Unter der Sperre gilt das Passwort nur, wenn der Hash noch derselbe ist,
// gegen den es geprueft wurde: Ein Neusetzen mitten in der Pruefung laesst das alte Passwort nicht mehr durch.
//
// Ebenfalls unter der Sperre liest die Anmeldung den Stand der Zugangsdaten und gibt ihn mit dem Erfolg heraus. Die
// Sitzung merkt ihn sich und gilt nur, solange er gleich bleibt (`checkOperatorSession`). So beendet auch ein Neusetzen,
// das zwischen dem Commit der Anmeldung und dem Beginn der Sitzung fertig wird, die Sitzung; kein Zeitvergleich und
// keine Uhr entscheiden darueber.

// Fuenf falsche Codes in Folge bei richtigem Passwort sperren das Konto, bis ein Befehl auf dem Server es freigibt.
export const OPERATOR_TOTP_FAILURE_LIMIT = 5;

// Zu diesem Geheimnis passt kein Code aus einer App; es dient nur der gleichen Arbeit bei unbekanntem Namen.
const PLACEHOLDER_TOTP_SECRET = Buffer.alloc(20);
// Die Konto-IDs erzeugt der Code als zufaellige UUID; diese gibt es nie.
const PLACEHOLDER_ACCOUNT_ID = '00000000-0000-0000-0000-000000000000';

export interface OperatorSignInInput {
  readonly login: string;
  readonly password: string;
  readonly code: string;
  // Schluessel der Herkunft fuer die weiche Sperre (IPv6 als /64); er steht nie in Log oder Protokoll.
  readonly sourceKey: string;
}

export interface OperatorSignInDeps {
  readonly now: () => Date;
  readonly totpKey: Buffer;
  readonly pauses: PasswordPauses;
  readonly verifyPassword: (password: string, stored: string) => Promise<boolean>;
  readonly verifyCode: (
    secret: Buffer,
    code: string,
    now: Date,
    lastStep: number | null,
  ) => TotpCheck;
}

// Die Gruende folgen aus der Liste der Fehlversuche in `@fluvo/schemas`, nicht aus einer zweiten Aufzaehlung. Der
// nicht passende Schluessel hat im Ergebnis eine eigene Form (unten).
type FailureReasonOf<Action> = Action extends `operator.sign_in_${infer Reason}` ? Reason : never;
export type OperatorSignInFailure = Exclude<
  FailureReasonOf<OperatorSignInFailureAction>,
  'key_mismatch'
>;

// Ein falscher Code. Mit `lockedNow` ist es der, mit dem die harte Sperre eintritt: Der Aufrufer meldet ihn einmal.
export type WrongCode =
  | { readonly ok: false; readonly reason: 'wrong_code'; readonly lockedNow: true }
  | { readonly ok: false; readonly reason: 'wrong_code' };

export type OperatorSignInResult =
  | { readonly ok: true; readonly accountId: string; readonly credentialsMark: string }
  // Auch beim Eintritt der harten Sperre bleibt die Antwort an den Browser dieselbe wie bei jedem Fehlversuch.
  | WrongCode
  | { readonly ok: false; readonly reason: OperatorSignInFailure }
  // Das Geheimnis des Kontos oeffnet sich mit dem eingestellten Schluessel nicht: ein Fehler der Aufstellung, kein
  // Fehlversuch; er zaehlt und sperrt nicht. Protokoll `operator.sign_in_key_mismatch`; der Aufrufer meldet ihn; nach
  // aussen gilt er wie jeder Fehlversuch, damit ein Kontoname ohne Passwort nicht von einem unbekannten zu
  // unterscheiden ist.
  | { readonly ok: false; readonly reason: 'totp_key_mismatch' };

function failureAction<Reason extends OperatorSignInFailure>(
  reason: Reason,
): `operator.sign_in_${Reason}` {
  return `operator.sign_in_${reason}`;
}

// Wirkung auf die weiche Sperre. Sie liegt im Arbeitsspeicher und gilt erst nach dem Commit: Scheitert die
// Transaktion, steht keine Protokollzeile, und der Versuch zaehlt auch nicht.
type PauseEffect = 'wrong_password' | 'success' | 'none';

interface Decision {
  readonly result: OperatorSignInResult;
  readonly pause: PauseEffect;
}

interface Checked {
  readonly input: OperatorSignInInput;
  readonly now: Date;
  readonly account: AccountForSignIn;
  readonly passwordOk: boolean;
  readonly code: TotpCheck;
}

async function audit(
  tx: OperatorTx,
  action: OperatorAccountAuditAction,
  accountId: string,
): Promise<void> {
  await appendOperatorAudit(tx, { action, accountId, via: 'web' });
}

// Falscher Code bei richtigem Passwort: Zaehler in der Datenbank, damit die harte Sperre jeden Neustart uebersteht.
// Beim fuenften schreibt der Zweig nur `operator.locked`, die eine Zeile, die den Eintritt der Sperre zeigt.
// Auch die erneute Code-Abfrage einer laufenden Sitzung (`confirm-code.ts`) zaehlt hier mit.
export async function countWrongCode(
  tx: OperatorTx,
  account: AccountForSignIn,
  now: Date,
): Promise<WrongCode> {
  const failures = account.totpFailures + 1;
  const locks = failures >= OPERATOR_TOTP_FAILURE_LIMIT;
  await tx.execute(
    sql`update operator_accounts
           set totp_failures = ${failures},
               locked_at = case when ${locks}::boolean then ${now}::timestamptz else locked_at end
         where id = ${account.id}`,
  );
  if (!locks) {
    await audit(tx, failureAction('wrong_code'), account.id);
    return { ok: false, reason: 'wrong_code' };
  }
  await audit(tx, 'operator.locked', account.id);
  return { ok: false, reason: 'wrong_code', lockedNow: true };
}

// Ein angenommener Code ist verbraucht und beendet die Folge der Fehlversuche.
export async function useUpCode(tx: OperatorTx, accountId: string, step: number): Promise<void> {
  await tx.execute(
    sql`update operator_accounts set totp_last_step = ${step}, totp_failures = 0
         where id = ${accountId}`,
  );
}

// Ein Geheimnis, das sich mit dem eingestellten Schluessel nicht oeffnen laesst: eine Protokollzeile, kein Fehlversuch.
export async function recordKeyMismatch(tx: OperatorTx, accountId: string): Promise<void> {
  await audit(tx, 'operator.sign_in_key_mismatch', accountId);
}

async function fail(
  tx: OperatorTx,
  reason: Exclude<OperatorSignInFailure, 'unknown_login'>,
  accountId: string,
  pause: PauseEffect = 'none',
): Promise<Decision> {
  await audit(tx, failureAction(reason), accountId);
  return { result: { ok: false, reason }, pause };
}

// Reihenfolge: Zustand des Kontos vor der Herkunft, Passwort vor Code. Der Code zaehlt nur nach richtigem Passwort.
async function decide(tx: OperatorTx, checked: Checked, pauses: PasswordPauses): Promise<Decision> {
  const { input, now, account } = checked;
  if (account.disabled) return fail(tx, 'disabled', account.id);
  if (account.locked) return fail(tx, 'locked', account.id);
  if (pauses.isPaused(input.login, input.sourceKey, now)) return fail(tx, 'paused', account.id);
  if (!checked.passwordOk) return fail(tx, 'wrong_password', account.id, 'wrong_password');
  if (!checked.code.ok) return { result: await countWrongCode(tx, account, now), pause: 'none' };
  await useUpCode(tx, account.id, checked.code.step);
  await audit(tx, 'operator.signed_in', account.id);
  return {
    result: { ok: true, accountId: account.id, credentialsMark: account.credentialsMark },
    pause: 'success',
  };
}

function applyPause(
  pauses: PasswordPauses,
  input: OperatorSignInInput,
  now: Date,
  effect: PauseEffect,
): void {
  if (effect === 'wrong_password') pauses.recordWrongPassword(input.login, input.sourceKey, now);
  if (effect === 'success') pauses.recordSuccess(input.login, input.sourceKey);
}

export async function signInOperator(
  input: OperatorSignInInput,
  deps: OperatorSignInDeps,
): Promise<OperatorSignInResult> {
  const now = deps.now();
  const found = await withOperator((tx) => readAccountByLogin(tx, input.login));
  const checkedHash = found?.passwordHash ?? OPERATOR_PASSWORD_PLACEHOLDER_HASH;
  const passwordMatches = await deps.verifyPassword(input.password, checkedHash);
  const decision = await withOperator(async (tx): Promise<Decision> => {
    const account = await lockAccountById(tx, found?.id ?? PLACEHOLDER_ACCOUNT_ID);
    const secret =
      account === undefined
        ? null
        : openTotpSecret(account.totpSecretEnc, account.id, deps.totpKey);
    const code = deps.verifyCode(
      secret ?? PLACEHOLDER_TOTP_SECRET,
      input.code,
      now,
      account?.totpLastStep ?? null,
    );
    if (account === undefined) {
      await appendOperatorAudit(tx, {
        action: failureAction('unknown_login'),
        accountId: null,
        via: 'web',
      });
      return { result: { ok: false, reason: 'unknown_login' }, pause: 'none' };
    }
    // Ein Geheimnis, das sich mit dem eingestellten Schluessel nicht oeffnen laesst, ist ein Fehler der Aufstellung
    // (falscher oder gewechselter Schluessel), kein Fehlversuch: Er darf weder zaehlen noch sperren. Wie jeder Zweig
    // schreibt er genau eine Protokollzeile mit eigener Handlung; der Aufrufer meldet ihn zusaetzlich. Passwort-, Sperr-
    // und Codepruefung bis hierher sind dieselben wie in jedem anderen Zweig.
    if (secret === null) {
      await recordKeyMismatch(tx, account.id);
      return { result: { ok: false, reason: 'totp_key_mismatch' }, pause: 'none' };
    }
    const passwordOk = passwordMatches && account.passwordHash === checkedHash;
    return decide(tx, { input, now, account, passwordOk, code }, deps.pauses);
  });
  applyPause(deps.pauses, input, now, decision.pause);
  return decision.result;
}

export async function signOutOperator(accountId: string): Promise<void> {
  await withOperator((tx) => audit(tx, 'operator.signed_out', accountId));
}

// Pruefung je Anfrage nach dem Nachschlagen im Arbeitsspeicher: Gilt das Konto noch, und sind die Zugangsdaten noch
// dieselben wie bei der Anmeldung? So beendet ein Befehl auf dem Server alle Sitzungen ueber die Kontozeile.
export async function checkOperatorSession(
  accountId: string,
  credentialsMark: string,
): Promise<boolean> {
  const result = await withOperator((tx) =>
    tx.execute<{ usable: boolean }>(
      sql`select disabled_at is null and locked_at is null
                 and credentials_changed_at = ${credentialsMark}::timestamptz as usable
            from operator_accounts where id = ${accountId}`,
    ),
  );
  return result.rows[0]?.usable === true;
}
