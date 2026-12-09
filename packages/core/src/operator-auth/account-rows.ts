import { type OperatorTx, sql } from '@fluvo/db/operator';

// Lesewege auf `operator_accounts` fuer Anmeldung und Konto-Befehle. Nur ueber `withOperator` (ADR 0069 A), nie
// `withTenant`. Zeitpunkte vergleicht die Datenbank selbst; heraus kommen nur Wahrheitswerte, Zahlen und der Stand der
// Zugangsdaten als Marke.

export interface AccountForSignIn {
  readonly id: string;
  readonly passwordHash: string;
  readonly totpSecretEnc: string;
  readonly totpLastStep: number | null;
  readonly totpFailures: number;
  readonly locked: boolean;
  readonly disabled: boolean;
  // Stand der Zugangsdaten (`credentials_changed_at` als Text der Datenbank). Nur auf Gleichheit verglichen, nie als
  // Zeit: Eine Sitzung gilt, solange er derselbe ist wie bei ihrer Anmeldung.
  readonly credentialsMark: string;
}

interface AccountRow {
  id: string;
  password_hash: string;
  totp_secret_enc: string;
  // bigint kommt vom Treiber als Text.
  totp_last_step: string | null;
  totp_failures: number;
  locked: boolean;
  disabled: boolean;
  credentials_mark: string;
}

function toAccount(row: AccountRow | undefined): AccountForSignIn | undefined {
  if (row === undefined) return undefined;
  return {
    id: row.id,
    passwordHash: row.password_hash,
    totpSecretEnc: row.totp_secret_enc,
    totpLastStep: row.totp_last_step === null ? null : Number(row.totp_last_step),
    totpFailures: Number(row.totp_failures),
    locked: row.locked,
    disabled: row.disabled,
    credentialsMark: row.credentials_mark,
  };
}

const ACCOUNT_COLUMNS = sql`id, password_hash, totp_secret_enc, totp_last_step::text as totp_last_step,
  totp_failures, locked_at is not null as locked, disabled_at is not null as disabled,
  credentials_changed_at::text as credentials_mark`;

export async function readAccountByLogin(
  tx: OperatorTx,
  login: string,
): Promise<AccountForSignIn | undefined> {
  const result = await tx.execute<AccountRow>(
    sql`select ${ACCOUNT_COLUMNS} from operator_accounts where login_name = ${login}`,
  );
  return toAccount(result.rows[0]);
}

// Sperrt die Kontozeile bis zum Ende der Transaktion und liest ihren neuesten Stand: Zwei gleichzeitige Anmeldungen
// oder Befehle sehen so nie denselben Zaehler oder denselben letzten Abschnitt. `FOR NO KEY UPDATE`, weil danach nur
// Spalten der Anmeldung geaendert werden, nie die `id`: Die Fremdschluessel-Pruefung einer Protokollzeile, die eine
// andere Transaktion zu diesem Konto schreibt, nimmt `FOR KEY SHARE` und wartet so nicht auf diese Sperre.
export async function lockAccountById(
  tx: OperatorTx,
  accountId: string,
): Promise<AccountForSignIn | undefined> {
  const result = await tx.execute<AccountRow>(
    sql`select ${ACCOUNT_COLUMNS} from operator_accounts where id = ${accountId} for no key update`,
  );
  return toAccount(result.rows[0]);
}

export async function lockAccountByLogin(
  tx: OperatorTx,
  login: string,
): Promise<AccountForSignIn | undefined> {
  const result = await tx.execute<AccountRow>(
    sql`select ${ACCOUNT_COLUMNS} from operator_accounts where login_name = ${login} for no key update`,
  );
  return toAccount(result.rows[0]);
}
