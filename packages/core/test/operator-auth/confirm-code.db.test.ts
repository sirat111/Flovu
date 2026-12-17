import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { disableOperatorAccount, resetOperatorPassword } from '@fluvo/core/operator-account-admin';
import {
  confirmOperatorCode,
  signInOperator,
  totpStepAt,
  verifyTotpCode,
} from '@fluvo/core/operator-auth';
import {
  accountRow,
  adminDeps,
  auditOf,
  codeNow,
  createTestAccount,
  lastAuditSeq,
  OTHER_TEST_PASSWORD,
  signInDeps,
  STEP_MS,
  TEST_PASSWORD,
  testClock,
  TOTP_KEY,
  wrongCodeNow,
  type AccountRow,
  type TestAccount,
  type TestClock,
} from './operator-test-support.js';

// Erneute Code-Abfrage einer laufenden Betreiber-Sitzung, bevor sie in den Betrieb eines Restaurants geht (ADR 0075
// Punkt 6 und Nachtrag 2026-12-14 Punkt 3, ADR 0071 Punkt 4): Konto und Stand der Zugangsdaten kommen aus der Sitzung,
// geprüft wird nur der Code, unter derselben Zeilensperre und mit demselben Zähler wie bei der Anmeldung. So lassen
// sich weder Codes über diesen Weg durchprobieren noch derselbe Code zweimal nutzen. Gegen echtes PostgreSQL als
// `fluvo_operator`; Konten und Passwörter sind erfunden.

const SOURCE = '198.51.100.7';
const WRONG = { ok: false, reason: 'wrong_code' };
const LOCKING = { ok: false, reason: 'wrong_code', lockedNow: true };
const SESSION_INVALID = { ok: false, reason: 'session_invalid' };
const WRONG_LINE = { action: 'operator.sign_in_wrong_code', via: 'web' };
const LOCKED_LINE = { action: 'operator.locked', via: 'web' };

interface Ready {
  readonly clock: TestClock;
  readonly account: TestAccount;
  // Stand der Zugangsdaten, wie ihn sich die Sitzung bei der Anmeldung gemerkt hat.
  readonly credentialsMark: string;
}

async function rowOf(accountId: string): Promise<AccountRow> {
  const row = await accountRow(accountId);
  if (row === undefined) throw new Error('Testaufbau: Kontozeile fehlt.');
  return row;
}

async function readyAccount(): Promise<Ready> {
  const clock = testClock();
  const account = await createTestAccount(clock);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht.
  clock.advance(STEP_MS * 2);
  const row = await rowOf(account.accountId);
  return { clock, account, credentialsMark: row.credentials_changed_at };
}

function confirm(ready: Ready, code: string, totpKey: Buffer = TOTP_KEY) {
  return confirmOperatorCode(
    { accountId: ready.account.accountId, credentialsMark: ready.credentialsMark, code },
    { now: ready.clock.now, totpKey, verifyCode: verifyTotpCode },
  );
}

const rightCode = ({ account, clock }: Ready): string => codeNow(account.secret, clock);
const wrongCode = ({ account, clock }: Ready): string => wrongCodeNow(account.secret, clock);

const BOTH_CODES = [
  ['right', rightCode],
  ['wrong', wrongCode],
] as const;

function signInWith({ account, clock }: Ready, code: string) {
  return signInOperator(
    { login: account.login, password: TEST_PASSWORD, code, sourceKey: SOURCE },
    signInDeps(clock),
  );
}

// Abgewiesen, und nichts hat sich geändert: weder die Kontozeile noch das Protokoll.
async function expectRefusedUntouched(ready: Ready, code: string): Promise<void> {
  const row = await rowOf(ready.account.accountId);
  const lines = await auditOf(ready.account.accountId);
  expect(await confirm(ready, code)).toEqual(SESSION_INVALID);
  expect(await rowOf(ready.account.accountId)).toEqual(row);
  expect(await auditOf(ready.account.accountId)).toEqual(lines);
}

describe('confirmOperatorCode with the right code', () => {
  it('accepts it, uses up its section, clears the failures and writes no audit line', async () => {
    const ready = await readyAccount();
    expect(await confirm(ready, wrongCode(ready))).toEqual(WRONG);
    expect((await rowOf(ready.account.accountId)).totp_failures).toBe(1);
    const before = await auditOf(ready.account.accountId);

    expect(await confirm(ready, rightCode(ready))).toEqual({ ok: true });

    const row = await rowOf(ready.account.accountId);
    expect(row.totp_last_step).toBe(String(totpStepAt(ready.clock.now())));
    expect(row.totp_failures).toBe(0);
    expect(row.locked_at).toBeNull();
    // Der Stand der Zugangsdaten bleibt: Die laufende Sitzung endet nicht.
    expect(row.credentials_changed_at).toBe(ready.credentialsMark);
    expect(await auditOf(ready.account.accountId)).toEqual(before);
  });

  it('refuses the same code a second time and counts it', async () => {
    const ready = await readyAccount();
    const code = rightCode(ready);
    expect(await confirm(ready, code)).toEqual({ ok: true });
    expect(await confirm(ready, code)).toEqual(WRONG);
    expect((await rowOf(ready.account.accountId)).totp_failures).toBe(1);
    expect((await auditOf(ready.account.accountId)).at(-1)).toEqual(WRONG_LINE);
    // Der Code des nächsten Abschnitts gilt wieder.
    ready.clock.advance(STEP_MS);
    expect(await confirm(ready, rightCode(ready))).toEqual({ ok: true });
  });

  it('refuses the code that was just used to sign in', async () => {
    const ready = await readyAccount();
    const code = rightCode(ready);
    expect(await signInWith(ready, code)).toMatchObject({ ok: true });
    expect(await confirm(ready, code)).toEqual(WRONG);
  });

  it('leaves a code it accepted useless for a sign-in', async () => {
    const ready = await readyAccount();
    const code = rightCode(ready);
    expect(await confirm(ready, code)).toEqual({ ok: true });
    expect(await signInWith(ready, code)).toEqual(WRONG);
  });

  it('lets exactly one of two simultaneous calls with the same code through', async () => {
    const ready = await readyAccount();
    const code = rightCode(ready);
    const results = await Promise.all([confirm(ready, code), confirm(ready, code)]);
    expect(results.filter((result) => result.ok)).toEqual([{ ok: true }]);
    expect(results.filter((result) => !result.ok)).toEqual([WRONG]);
  });
});

describe('confirmOperatorCode with a wrong code', () => {
  it.each<[string, (ready: Ready) => string]>([
    ['a wrong number', wrongCode],
    ['nothing', () => ''],
    ['something that is no code', () => 'erfunden'],
  ])('counts %s and writes the line of the sign-in', async (_label, codeFor) => {
    const ready = await readyAccount();
    const before = await auditOf(ready.account.accountId);
    expect(await confirm(ready, codeFor(ready))).toEqual(WRONG);
    const row = await rowOf(ready.account.accountId);
    expect(row.totp_failures).toBe(1);
    expect(row.locked_at).toBeNull();
    expect(await auditOf(ready.account.accountId)).toEqual([...before, WRONG_LINE]);
  });

  it('locks the account at the fifth in a row and then writes only that it is locked', async () => {
    const ready = await readyAccount();
    const before = await auditOf(ready.account.accountId);
    const results: unknown[] = [];
    for (let i = 0; i < 5; i += 1) results.push(await confirm(ready, wrongCode(ready)));
    expect(results).toEqual([WRONG, WRONG, WRONG, WRONG, LOCKING]);
    const row = await rowOf(ready.account.accountId);
    expect(row.totp_failures).toBe(5);
    expect(new Date(row.locked_at ?? '').getTime()).toBe(ready.clock.now().getTime());
    expect(await auditOf(ready.account.accountId)).toEqual([
      ...before,
      WRONG_LINE,
      WRONG_LINE,
      WRONG_LINE,
      WRONG_LINE,
      LOCKED_LINE,
    ]);
  });

  // Ein Zähler für beide Wege: Wer zwischen Anmeldung und Code-Abfrage wechselt, gewinnt keine Versuche.
  it('shares the count with the sign-in, in both directions', async () => {
    const here = await readyAccount();
    for (let i = 0; i < 4; i += 1) {
      expect(await signInWith(here, wrongCode(here))).toEqual(WRONG);
    }
    expect(await confirm(here, wrongCode(here))).toEqual(LOCKING);

    const there = await readyAccount();
    for (let i = 0; i < 4; i += 1) expect(await confirm(there, wrongCode(there))).toEqual(WRONG);
    expect(await signInWith(there, wrongCode(there))).toEqual(LOCKING);
  });

  it('counts only failures in a row: a right code in between starts over', async () => {
    const ready = await readyAccount();
    for (let i = 0; i < 4; i += 1) expect(await confirm(ready, wrongCode(ready))).toEqual(WRONG);
    expect(await confirm(ready, rightCode(ready))).toEqual({ ok: true });
    for (let i = 0; i < 4; i += 1) expect(await confirm(ready, wrongCode(ready))).toEqual(WRONG);
    expect((await rowOf(ready.account.accountId)).locked_at).toBeNull();
  });
});

// Weder zählen noch protokollieren: Über eine beendete Sitzung lässt sich kein Konto sperren.
describe('confirmOperatorCode for a session that no longer holds', () => {
  it.each(BOTH_CODES)('refuses a %s code for a disabled account', async (_label, codeFor) => {
    const ready = await readyAccount();
    const disabled = await disableOperatorAccount(
      { login: ready.account.login },
      adminDeps(ready.clock),
    );
    expect(disabled).toEqual({ ok: true });
    await expectRefusedUntouched(ready, codeFor(ready));
  });

  it.each(BOTH_CODES)('refuses a %s code for a locked account', async (_label, codeFor) => {
    const ready = await readyAccount();
    for (let i = 0; i < 5; i += 1) await signInWith(ready, wrongCode(ready));
    expect((await rowOf(ready.account.accountId)).locked_at).not.toBeNull();
    await expectRefusedUntouched(ready, codeFor(ready));
  });

  it.each(BOTH_CODES)(
    'refuses a %s code once the credentials were set anew',
    async (_label, codeFor) => {
      const ready = await readyAccount();
      const reset = await resetOperatorPassword(
        { login: ready.account.login, password: OTHER_TEST_PASSWORD },
        adminDeps(ready.clock),
      );
      expect(reset).toEqual({ ok: true });
      await expectRefusedUntouched(ready, codeFor(ready));
    },
  );

  it('refuses an account that does not exist and writes nothing', async () => {
    const ready = await readyAccount();
    const before = await lastAuditSeq();
    const result = await confirmOperatorCode(
      { accountId: randomUUID(), credentialsMark: ready.credentialsMark, code: rightCode(ready) },
      { now: ready.clock.now, totpKey: TOTP_KEY, verifyCode: verifyTotpCode },
    );
    expect(result).toEqual(SESSION_INVALID);
    expect(await lastAuditSeq()).toBe(before);
  });
});

describe('confirmOperatorCode with a key that does not open the secret', () => {
  it.each(BOTH_CODES)(
    'records the mismatch for a %s code and counts nothing',
    async (_label, codeFor) => {
      const ready = await readyAccount();
      const row = await rowOf(ready.account.accountId);
      const before = await auditOf(ready.account.accountId);
      expect(await confirm(ready, codeFor(ready), Buffer.alloc(32, 0x11))).toEqual({
        ok: false,
        reason: 'totp_key_mismatch',
      });
      expect(await rowOf(ready.account.accountId)).toEqual(row);
      expect(await auditOf(ready.account.accountId)).toEqual([
        ...before,
        { action: 'operator.sign_in_key_mismatch', via: 'web' },
      ]);
    },
  );
});
