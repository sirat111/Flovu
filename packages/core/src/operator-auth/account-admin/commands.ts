import { appendOperatorAudit, type OperatorTx, sql, withOperator } from '@fluvo/db/operator';
import { type OperatorAccountAuditAction, OperatorLoginNameSchema } from '@fluvo/schemas';
import type { Clock, IdSource, RandomBytes } from '../../deps.js';
import { lockAccountByLogin } from '../account-rows.js';
import {
  checkOperatorPassword,
  hashOperatorPassword,
  type OperatorPasswordProblem,
} from '../password.js';
import { sealTotpSecret } from '../secret-box.js';
import { TOTP_SECRET_BYTES, verifyTotpCode } from '../totp.js';

// Konto-Schreibfunktionen des Betreiber-Bereichs (ADR 0071 Punkt 5 und 6): anlegen, Passwort neu, zweiter Faktor neu,
// freigeben, abschalten. Nur die Befehle auf dem Server rufen sie auf; dass der Web-Teil sie nicht erreicht, sichert
// die Importregel `operator-account-admin-only-from-commands`, denn Server und Befehl melden sich beide als
// `fluvo_operator` an. Jeder Befehl schreibt genau eine Protokollzeile mit `via = server_command` und nur der Handlung,
// nie Name, Passwort oder Geheimnis. Erwartbare Faelle kommen als Ergebnis zurueck. Uhr, IDs und Zufall werden
// hereingereicht.

export interface OperatorAccountAdminDeps extends Clock, IdSource, RandomBytes {
  // Schluessel `FLOVU_OPERATOR_TOTP_KEY` (32 Byte), mit dem das Geheimnis des zweiten Faktors verschluesselt wird.
  readonly totpKey: Buffer;
}

export type OperatorAdminResult<Reason extends string> =
  { readonly ok: true } | { readonly ok: false; readonly reason: Reason };

export interface CreateOperatorAccountInput {
  readonly login: string;
  readonly password: string;
  // 20 Zufallsbytes, die der Befehl einmal als Text gezeigt hat, und der Code, den die App dazu anzeigt.
  readonly secret: Buffer;
  readonly code: string;
}

export type CreateOperatorAccountResult =
  | { readonly ok: true; readonly accountId: string }
  | {
      readonly ok: false;
      readonly reason:
        'invalid_login' | OperatorPasswordProblem | 'invalid_secret' | 'wrong_code' | 'login_taken';
    };

// Ein Geheimnis anderer Laenge, auch ein leeres, ergaebe mit HMAC trotzdem gueltige Codes und damit einen zweiten
// Faktor ohne Zufall. Der Befehl erzeugt es immer mit genau dieser Laenge; alles andere ist ein Fehler des Aufrufers.
const hasSecretLength = (secret: Buffer): boolean => secret.length === TOTP_SECRET_BYTES;

// Neuer Stand der Zugangsdaten: die Zeit des Befehls, aber immer spaeter als der bisherige Stand. Eine Sitzung gilt nur,
// solange der Stand derselbe ist wie bei ihrer Anmeldung (`checkOperatorSession`); ein Befehl, dessen Uhr nicht
// weiterlief oder dessen Zeit vor dem Warten auf die Kontozeile genommen wurde, beendet sie so trotzdem. Die Datenbank
// liest den bisherigen Stand unter der Zeilensperre des Aenderns.
const nextCredentialsMark = (now: Date) =>
  sql`greatest(${now}::timestamptz, credentials_changed_at + interval '1 microsecond')`;

async function audit(
  tx: OperatorTx,
  action: OperatorAccountAuditAction,
  accountId: string,
): Promise<void> {
  await appendOperatorAudit(tx, { action, accountId, via: 'server_command' });
}

// Gespeichert wird erst, wenn der Code aus der App stimmt: kein halb eingerichtetes Konto, kein Abtippfehler, der erst
// bei der Anmeldung auffaellt. Die ID entsteht hier vor dem Einfuegen, weil das Geheimnis an sie gebunden verschluesselt
// wird. Der gepruefte Abschnitt wird als letzter gespeichert, damit derselbe Code nicht gleich danach anmeldet.
export async function createOperatorAccount(
  input: CreateOperatorAccountInput,
  deps: OperatorAccountAdminDeps,
): Promise<CreateOperatorAccountResult> {
  if (!OperatorLoginNameSchema.safeParse(input.login).success) {
    return { ok: false, reason: 'invalid_login' };
  }
  const password = checkOperatorPassword(input.password, input.login);
  if (!password.ok) return password;
  if (!hasSecretLength(input.secret)) return { ok: false, reason: 'invalid_secret' };
  const now = deps.now();
  const code = verifyTotpCode(input.secret, input.code, now, null);
  if (!code.ok) return { ok: false, reason: 'wrong_code' };
  const passwordHash = await hashOperatorPassword(input.password, deps);
  const accountId = deps.newId();
  const sealed = sealTotpSecret(input.secret, accountId, deps.totpKey, deps);
  return withOperator(async (tx) => {
    const inserted = await tx.execute<{ id: string }>(
      sql`insert into operator_accounts
            (id, login_name, password_hash, totp_secret_enc, totp_last_step, credentials_changed_at)
          values (${accountId}, ${input.login}, ${passwordHash}, ${sealed}, ${code.step},
                  ${now}::timestamptz)
          on conflict (login_name) do nothing
          returning id`,
    );
    if (inserted.rows.length === 0) return { ok: false, reason: 'login_taken' };
    await audit(tx, 'operator.account_created', accountId);
    return { ok: true, accountId };
  });
}

// Neues Passwort; `credentials_changed_at` beendet alle laufenden Sitzungen.
export async function resetOperatorPassword(
  input: { readonly login: string; readonly password: string },
  deps: OperatorAccountAdminDeps,
): Promise<OperatorAdminResult<OperatorPasswordProblem | 'unknown_login'>> {
  const password = checkOperatorPassword(input.password, input.login);
  if (!password.ok) return password;
  const passwordHash = await hashOperatorPassword(input.password, deps);
  const now = deps.now();
  return withOperator(async (tx) => {
    const updated = await tx.execute<{ id: string }>(
      sql`update operator_accounts
             set password_hash = ${passwordHash}, credentials_changed_at = ${nextCredentialsMark(now)}
           where login_name = ${input.login}
       returning id`,
    );
    const accountId = updated.rows[0]?.id;
    if (accountId === undefined) return { ok: false, reason: 'unknown_login' };
    await audit(tx, 'operator.password_reset', accountId);
    return { ok: true };
  });
}

// Handy verloren: neues Geheimnis, erst nach geprueftem Code gespeichert. Beendet alle Sitzungen, hebt die harte Sperre
// auf und setzt den Zaehler falscher Codes zurueck; der gepruefte Abschnitt taugt danach nicht mehr zur Anmeldung.
export async function resetOperatorTotp(
  input: { readonly login: string; readonly secret: Buffer; readonly code: string },
  deps: OperatorAccountAdminDeps,
): Promise<OperatorAdminResult<'invalid_secret' | 'wrong_code' | 'unknown_login'>> {
  if (!hasSecretLength(input.secret)) return { ok: false, reason: 'invalid_secret' };
  const now = deps.now();
  const code = verifyTotpCode(input.secret, input.code, now, null);
  if (!code.ok) return { ok: false, reason: 'wrong_code' };
  return withOperator(async (tx) => {
    const account = await lockAccountByLogin(tx, input.login);
    if (account === undefined) return { ok: false, reason: 'unknown_login' };
    const sealed = sealTotpSecret(input.secret, account.id, deps.totpKey, deps);
    await tx.execute(
      sql`update operator_accounts
             set totp_secret_enc = ${sealed}, totp_last_step = ${code.step}, totp_failures = 0,
                 locked_at = null, credentials_changed_at = ${nextCredentialsMark(now)}
           where id = ${account.id}`,
    );
    await audit(tx, 'operator.totp_reset', account.id);
    return { ok: true };
  });
}

// Hebt die harte Sperre auf. Die weiche Sperre liegt im Arbeitsspeicher des Servers; ein Befehl erreicht sie nicht.
// `credentials_changed_at` ruecken mit: Die Sperre hat alle Sitzungen beendet, und das Freigeben soll keine davon
// wiederbeleben, auch keine, die der Server seit der Sperre nicht mehr gesehen und deshalb noch im Speicher hat. Eine
// gueltige Sitzung kann es waehrend der Sperre nicht geben; neu anmelden ist danach ohnehin noetig.
export async function unlockOperatorAccount(
  input: { readonly login: string },
  deps: OperatorAccountAdminDeps,
): Promise<OperatorAdminResult<'unknown_login'>> {
  const now = deps.now();
  return withOperator(async (tx) => {
    const updated = await tx.execute<{ id: string }>(
      sql`update operator_accounts
             set locked_at = null, totp_failures = 0, credentials_changed_at = ${nextCredentialsMark(now)}
           where login_name = ${input.login}
       returning id`,
    );
    const accountId = updated.rows[0]?.id;
    if (accountId === undefined) return { ok: false, reason: 'unknown_login' };
    await audit(tx, 'operator.account_unlocked', accountId);
    return { ok: true };
  });
}

// Schaltet das Konto ab und beendet damit alle Sitzungen; geloescht wird nie. `credentials_changed_at` rueckt mit,
// damit eine Sitzung, die der Server noch im Speicher hat, nach einem spaeteren Wiedereinschalten nicht auflebt.
export async function disableOperatorAccount(
  input: { readonly login: string },
  deps: OperatorAccountAdminDeps,
): Promise<OperatorAdminResult<'unknown_login'>> {
  const now = deps.now();
  return withOperator(async (tx) => {
    const updated = await tx.execute<{ id: string }>(
      sql`update operator_accounts
             set disabled_at = ${now}::timestamptz, credentials_changed_at = ${nextCredentialsMark(now)}
           where login_name = ${input.login}
       returning id`,
    );
    const accountId = updated.rows[0]?.id;
    if (accountId === undefined) return { ok: false, reason: 'unknown_login' };
    await audit(tx, 'operator.account_disabled', accountId);
    return { ok: true };
  });
}
