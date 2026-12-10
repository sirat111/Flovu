import { randomBytes, randomUUID } from 'node:crypto';
import { createOperatorAccount } from '@fluvo/core/operator-account-admin';
import {
  createPasswordPauses,
  totpCodeAt,
  totpStepAt,
  verifyOperatorPassword,
  verifyTotpCode,
} from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';

// Gemeinsame Stützen der Kern-Tests des Betreiber-Zugangs: eine Uhr zum Vorstellen, erfundene Konten über den echten
// Befehl, gezählte Prüffunktionen und Lesewege auf Konto und Protokoll. Kontonamen sind zufällige Kürzel, Passwörter
// erkennbar erfunden.

export const TEST_PASSWORD = 'erfundenes Betreiber Passwort 01';
export const OTHER_TEST_PASSWORD = 'anderes erfundenes Passwort 02';
export const TOTP_KEY = Buffer.alloc(32, 0x5a);
export const START = new Date('2026-12-09T10:00:00.000Z');
export const STEP_MS = 30 * 1000;

export interface TestClock {
  readonly now: () => Date;
  advance(ms: number): void;
}

export function testClock(start: Date = START): TestClock {
  let current = start;
  return {
    now: () => current,
    advance(ms: number): void {
      current = new Date(current.getTime() + ms);
    },
  };
}

export function adminDeps(clock: TestClock) {
  return {
    now: clock.now,
    newId: () => randomUUID(),
    randomBytes: (size: number) => randomBytes(size),
    totpKey: TOTP_KEY,
  };
}

export function freshLogin(): string {
  return `op.${randomUUID().slice(0, 8)}`;
}

export function codeNow(secret: Buffer, clock: TestClock, offsetSteps = 0): string {
  return totpCodeAt(secret, totpStepAt(clock.now()) + offsetSteps);
}

// Ein Code, der im aktuellen Abschnitt sicher nicht stimmt.
export function wrongCodeNow(secret: Buffer, clock: TestClock): string {
  const right = Number(codeNow(secret, clock));
  return String((right + 1) % 1_000_000).padStart(6, '0');
}

export interface TestAccount {
  readonly accountId: string;
  readonly login: string;
  readonly secret: Buffer;
}

export async function createTestAccount(clock: TestClock): Promise<TestAccount> {
  const login = freshLogin();
  const secret = randomBytes(20);
  const result = await createOperatorAccount(
    { login, password: TEST_PASSWORD, secret, code: codeNow(secret, clock) },
    adminDeps(clock),
  );
  if (!result.ok) throw new Error(`test account not created: ${result.reason}`);
  return { accountId: result.accountId, login, secret };
}

export interface CountingChecks {
  readonly verifyPassword: typeof verifyOperatorPassword;
  readonly verifyCode: typeof verifyTotpCode;
  readonly passwordChecks: () => number;
  readonly codeChecks: () => number;
}

// Die echten Prüffunktionen, gezählt: belegt, dass jeder Zweig genau eine Passwort- und eine Code-Prüfung rechnet.
export function countingChecks(): CountingChecks {
  let passwordChecks = 0;
  let codeChecks = 0;
  return {
    verifyPassword: async (password, stored) => {
      passwordChecks += 1;
      return verifyOperatorPassword(password, stored);
    },
    verifyCode: (secret, code, now, lastStep) => {
      codeChecks += 1;
      return verifyTotpCode(secret, code, now, lastStep);
    },
    passwordChecks: () => passwordChecks,
    codeChecks: () => codeChecks,
  };
}

export function signInDeps(
  clock: TestClock,
  checks: CountingChecks = countingChecks(),
  pauses = createPasswordPauses(),
) {
  return {
    now: clock.now,
    totpKey: TOTP_KEY,
    pauses,
    verifyPassword: checks.verifyPassword,
    verifyCode: checks.verifyCode,
  };
}

export interface AccountRow {
  readonly login_name: string;
  readonly password_hash: string;
  readonly totp_secret_enc: string;
  readonly totp_last_step: string | null;
  readonly totp_failures: number;
  readonly credentials_changed_at: string;
  readonly locked_at: string | null;
  readonly disabled_at: string | null;
}

export async function accountRow(accountId: string): Promise<AccountRow | undefined> {
  const result = await withOperator((tx) =>
    tx.execute<AccountRow>(
      sql`select login_name, password_hash, totp_secret_enc, totp_last_step::text as totp_last_step,
                 totp_failures, credentials_changed_at::text as credentials_changed_at,
                 locked_at::text as locked_at, disabled_at::text as disabled_at
            from operator_accounts where id = ${accountId}`,
    ),
  );
  return result.rows[0];
}

export async function accountCountByLogin(login: string): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute<{ n: number }>(
      sql`select count(*)::int as n from operator_accounts where login_name = ${login}`,
    ),
  );
  return Number(result.rows[0]?.n);
}

export interface AuditRow {
  readonly action: string;
  readonly via: string;
}

export async function auditOf(accountId: string): Promise<AuditRow[]> {
  const result = await withOperator((tx) =>
    tx.execute<AuditRow>(
      sql`select action, via from operator_audit_log where account_id = ${accountId} order by seq`,
    ),
  );
  return result.rows;
}

// Alle Spalten der Protokollzeilen eines Kontos als Text: zum Prüfen, dass kein Name und kein Geheimnis darin steht.
export async function auditTextOf(accountId: string): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<{ line: string }>(
      sql`select row_to_json(l)::text as line from operator_audit_log l
           where account_id = ${accountId} order by seq`,
    ),
  );
  return result.rows.map((row) => row.line).join('\n');
}

export async function lastAuditSeq(): Promise<string> {
  const result = await withOperator((tx) =>
    tx.execute<{ seq: string }>(
      sql`select coalesce(max(seq), 0)::text as seq from operator_audit_log`,
    ),
  );
  return result.rows[0]?.seq ?? '0';
}

export async function unknownLoginRowsAfter(seq: string): Promise<number> {
  const result = await withOperator((tx) =>
    tx.execute<{ n: number }>(
      sql`select count(*)::int as n from operator_audit_log
           where seq > ${seq}::bigint and action = 'operator.sign_in_unknown_login'
             and account_id is null`,
    ),
  );
  return Number(result.rows[0]?.n);
}
