// Grosszuegige Fristen, bevor das erste `withOperator` den (lazy) Pool erzeugt: Eine Anmeldung, die hier an einer
// gehaltenen Tabellensperre wartet, soll auch auf einer langsamen Maschine weiterwarten, bis der Test die Sperre
// freigibt. Scheitern laesst sie der Test selbst, durch Abbrechen ihrer Abfrage, nie durch Ablauf einer Frist.
process.env['FLOVU_LOCK_TIMEOUT_MS'] = '120000';
process.env['FLOVU_STATEMENT_TIMEOUT_MS'] = '120000';

import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  readOperatorAccountStatus,
  resetOperatorPassword,
} from '@fluvo/core/operator-account-admin';
import {
  checkOperatorSession,
  createOperatorSessions,
  createPasswordPauses,
  formatTotpSecret,
  signInOperator,
} from '@fluvo/core/operator-auth';
import { sql, withOperator } from '@fluvo/db/operator';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  accountRow,
  adminDeps,
  auditOf,
  codeNow,
  countingChecks,
  createTestAccount,
  OTHER_TEST_PASSWORD,
  signInDeps,
  STEP_MS,
  TEST_PASSWORD,
  testClock,
  wrongCodeNow,
  type TestAccount,
  type TestClock,
} from './operator-test-support.js';

// Anmeldung am Betreiber-Bereich unter gleichzeitigen Aenderungen (ADR 0071 Punkt 3, 4 und 6): ein Neusetzen des
// Passworts mitten in der Pruefung, eine fremde Protokollzeile neben der gesperrten Kontozeile, eine Transaktion, die
// scheitert, nachdem der Versuch entschieden war, ein Schluessel, der das Geheimnis nicht oeffnet, und der Eintritt der
// harten Sperre im Ergebnis. Gegen echtes PostgreSQL als `fluvo_operator`; die Sperren haelt eine Verbindung der
// Eigentuemer-Rolle, ohne feste Wartezeiten.

const SOURCE = '198.51.100.7';
const WAIT_LIMIT_MS = 10_000;

async function readyAccount(): Promise<{ clock: TestClock; account: TestAccount }> {
  const clock = testClock();
  const account = await createTestAccount(clock);
  clock.advance(STEP_MS * 2);
  return { clock, account };
}

function attempt(
  account: TestAccount,
  clock: TestClock,
  overrides: { password?: string; code?: string } = {},
) {
  return {
    login: account.login,
    password: overrides.password ?? TEST_PASSWORD,
    code: overrides.code ?? codeNow(account.secret, clock),
    sourceKey: SOURCE,
  };
}

const lastLine = async (accountId: string) => (await auditOf(accountId)).at(-1);

describe('signInOperator under concurrent changes', () => {
  let blocker: DbClient;
  let observer: DbClient;

  beforeAll(async () => {
    blocker = await connectMigrator();
    observer = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(blocker);
    await closeQuietly(observer);
  });

  // Haelt das Protokoll fuer Einfuegungen gesperrt, bis `release` laeuft: Eine Anmeldung bleibt so an ihrer
  // Protokollzeile stehen, mit gesperrter Kontozeile.
  async function holdAuditLog(): Promise<{ release: () => Promise<void> }> {
    await blocker.query('begin');
    await blocker.query('lock table operator_audit_log in share mode');
    return {
      release: async () => {
        await blocker.query('commit');
      },
    };
  }

  // Bricht die Abfrage ab, die an der Protokollzeile wartet: Die Transaktion der Anmeldung scheitert, nachdem der
  // Versuch entschieden war. Abbrechen darf nur dieselbe Rolle, darum ueber `withOperator`.
  async function cancelWaitingAuditInsert(): Promise<void> {
    const res = await withOperator((tx) =>
      tx.execute<{ cancelled: boolean }>(
        sql`select pg_cancel_backend(pid) as cancelled from pg_locks
             where not granted and relation = 'operator_audit_log'::regclass`,
      ),
    );
    if (res.rows.length !== 1 || res.rows[0]?.cancelled !== true) {
      throw new Error('Testaufbau: die wartende Anmeldung liess sich nicht abbrechen.');
    }
  }

  async function untilAuditInsertWaits(): Promise<void> {
    const deadline = Date.now() + WAIT_LIMIT_MS;
    while (Date.now() < deadline) {
      const res = await observer.query<{ n: string }>(
        `select count(*)::text as n from pg_locks
          where not granted and relation = 'operator_audit_log'::regclass`,
      );
      if (Number(res.rows[0]?.n ?? '0') > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
    throw new Error('Testaufbau: keine Anmeldung wartet an der Protokollzeile.');
  }

  it('refuses the old password when a reset lands between the password check and the row lock', async () => {
    const { clock, account } = await readyAccount();
    const checks = countingChecks();
    const deps = {
      ...signInDeps(clock, checks),
      verifyPassword: async (password: string, stored: string) => {
        const ok = await checks.verifyPassword(password, stored);
        const reset = await resetOperatorPassword(
          { login: account.login, password: OTHER_TEST_PASSWORD },
          adminDeps(clock),
        );
        if (!reset.ok) throw new Error('Testaufbau: Passwort nicht neu gesetzt.');
        return ok;
      },
    };
    await expect(signInOperator(attempt(account, clock), deps)).resolves.toEqual({
      ok: false,
      reason: 'wrong_password',
    });
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.sign_in_wrong_password',
      via: 'web',
    });
  });

  // Die Fremdschluessel-Pruefung einer Protokollzeile nimmt `FOR KEY SHARE` auf die Kontozeile. Die Anmeldung aendert
  // keinen Schluessel; ihre Sperre darf diese Pruefung nicht aufhalten.
  it('leaves the key check of another audit line free while it holds the account row', async () => {
    const { clock, account } = await readyAccount();
    const hold = await holdAuditLog();
    let pending: Promise<unknown> | undefined;
    let probe: string;
    try {
      pending = signInOperator(attempt(account, clock), signInDeps(clock));
      await untilAuditInsertWaits();
      probe = await withOperator((tx) =>
        tx.execute(
          sql`select id from operator_accounts where id = ${account.accountId} for key share nowait`,
        ),
      ).then(
        (result) => `rows:${result.rows.length}`,
        () => 'blocked',
      );
    } finally {
      await hold.release();
    }
    await expect(pending).resolves.toMatchObject({ ok: true });
    expect(probe).toBe('rows:1');
  });

  it('counts a wrong password toward the pause only once its audit line is stored', async () => {
    const { clock, account } = await readyAccount();
    const pauses = createPasswordPauses();
    const hold = await holdAuditLog();
    let outcome: Promise<string>;
    try {
      outcome = signInOperator(
        attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
        signInDeps(clock, countingChecks(), pauses),
      ).then(
        () => 'stored',
        () => 'failed',
      );
      await untilAuditInsertWaits();
      await cancelWaitingAuditInsert();
      expect(await outcome).toBe('failed');
    } finally {
      await hold.release();
    }
    expect(pauses.size()).toBe(0);
  });

  it('ends a session whose sign-in committed before a reset that finished before the session began', async () => {
    const { clock, account } = await readyAccount();
    const signedIn = await signInOperator(attempt(account, clock), signInDeps(clock));
    if (!signedIn.ok) throw new Error('Testaufbau: Anmeldung gescheitert.');
    const reset = await resetOperatorPassword(
      { login: account.login, password: OTHER_TEST_PASSWORD },
      adminDeps(clock),
    );
    expect(reset).toEqual({ ok: true });
    const sessions = createOperatorSessions({ randomBytes: (size) => randomBytes(size) });
    const token = sessions.start(signedIn, clock.now());
    const session = sessions.resolve(token, clock.now());
    if (session === null) throw new Error('Testaufbau: Sitzung nicht gefunden.');
    await expect(checkOperatorSession(session.accountId, session.credentialsMark)).resolves.toBe(
      false,
    );
  });
});

describe('signInOperator with a key that does not open the secret', () => {
  it('fails like any attempt, records the mismatch once and counts nothing', async () => {
    const { clock, account } = await readyAccount();
    const otherKey = Buffer.alloc(32, 0x11);
    const before = await auditOf(account.accountId);
    const checks = countingChecks();
    const pauses = createPasswordPauses();
    const result = await signInOperator(
      attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
      {
        ...signInDeps(clock, checks, pauses),
        totpKey: otherKey,
      },
    );
    expect(result).toEqual({ ok: false, reason: 'totp_key_mismatch' });
    expect([checks.passwordChecks(), checks.codeChecks()]).toEqual([1, 1]);
    const text = JSON.stringify(result);
    for (const secret of [
      formatTotpSecret(account.secret),
      account.secret.toString('hex'),
      account.login,
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(await auditOf(account.accountId)).toEqual([
      ...before,
      { action: 'operator.sign_in_key_mismatch', via: 'web' },
    ]);
    expect((await accountRow(account.accountId))?.totp_failures).toBe(0);
    expect((await accountRow(account.accountId))?.locked_at).toBeNull();
    expect(pauses.size()).toBe(0);
    const status = await readOperatorAccountStatus({ login: account.login });
    expect(status.ok && status.status.recentFailures.map((f) => f.action)).toEqual([
      'operator.sign_in_key_mismatch',
    ]);
  });
});

describe('signInOperator tells the caller when the hard lock begins', () => {
  it('marks exactly the wrong code that locks the account', async () => {
    const { clock, account } = await readyAccount();
    const results = [];
    for (let i = 0; i < 5; i += 1) {
      results.push(
        await signInOperator(
          attempt(account, clock, { code: wrongCodeNow(account.secret, clock) }),
          signInDeps(clock),
        ),
      );
    }
    expect(results.slice(0, 4)).toEqual(Array(4).fill({ ok: false, reason: 'wrong_code' }));
    expect(results[4]).toEqual({ ok: false, reason: 'wrong_code', lockedNow: true });
    clock.advance(STEP_MS * 2);
    await expect(signInOperator(attempt(account, clock), signInDeps(clock))).resolves.toEqual({
      ok: false,
      reason: 'locked',
    });
  });
});
