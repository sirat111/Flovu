import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  createOperatorAccount,
  disableOperatorAccount,
  readOperatorAccountStatus,
  resetOperatorPassword,
  resetOperatorTotp,
  unlockOperatorAccount,
} from '@fluvo/core/operator-account-admin';
import {
  checkOperatorSession,
  openTotpSecret,
  signInOperator,
  totpStepAt,
  verifyOperatorPassword,
} from '@fluvo/core/operator-auth';
import {
  accountCountByLogin,
  accountRow,
  adminDeps,
  auditOf,
  auditTextOf,
  codeNow,
  createTestAccount,
  freshLogin,
  OTHER_TEST_PASSWORD,
  signInDeps,
  STEP_MS,
  TEST_PASSWORD,
  testClock,
  TOTP_KEY,
  wrongCodeNow,
  type TestAccount,
  type TestClock,
} from './operator-test-support.js';

// Konto-Befehle des Betreiber-Bereichs (ADR 0070 Punkt 5 und 6): anlegen, Passwort neu, zweiter Faktor neu, freigeben,
// abschalten, Status. Jeder ändernde Befehl schreibt genau eine Protokollzeile mit seiner Handlung und `via =
// server_command`; `status` liest nur. Gegen echtes PostgreSQL als `fluvo_operator`.

const SERVER_COMMAND = 'server_command';

async function lockByWrongCodes(
  account: { login: string; secret: Buffer },
  clock: ReturnType<typeof testClock>,
) {
  for (let i = 0; i < 5; i += 1) {
    await signInOperator(
      {
        login: account.login,
        password: TEST_PASSWORD,
        code: wrongCodeNow(account.secret, clock),
        sourceKey: '198.51.100.7',
      },
      signInDeps(clock),
    );
  }
}

describe('createOperatorAccount', () => {
  it('creates the account with hash, sealed secret and the step of the checked code', async () => {
    const clock = testClock();
    const login = freshLogin();
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login, password: TEST_PASSWORD, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const row = await accountRow(result.accountId);
    expect(row?.login_name).toBe(login);
    expect(row?.password_hash).not.toContain(TEST_PASSWORD);
    await expect(verifyOperatorPassword(TEST_PASSWORD, row?.password_hash ?? '')).resolves.toBe(
      true,
    );
    expect(row?.totp_secret_enc.startsWith('v1$')).toBe(true);
    expect(openTotpSecret(row?.totp_secret_enc ?? '', result.accountId, TOTP_KEY)).toEqual(secret);
    // Der beim Einrichten geprüfte Code taugt danach nicht mehr für eine Anmeldung.
    expect(row?.totp_last_step).toBe(String(totpStepAt(clock.now())));
    expect(row?.totp_failures).toBe(0);
    expect(new Date(row?.credentials_changed_at ?? '').getTime()).toBe(clock.now().getTime());
    expect(row?.locked_at).toBeNull();
    expect(row?.disabled_at).toBeNull();
  });

  // Die ID entsteht im Code vor dem Einfügen, weil das Geheimnis an sie gebunden verschlüsselt wird.
  it('takes the account id from the injected source', async () => {
    const clock = testClock();
    const id = randomUUID();
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login: freshLogin(), password: TEST_PASSWORD, secret, code: codeNow(secret, clock) },
      { ...adminDeps(clock), newId: () => id },
    );
    expect(result).toEqual({ ok: true, accountId: id });
  });

  it('writes exactly one audit line account_created via the server command', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    expect(await auditOf(account.accountId)).toEqual([
      { action: 'operator.account_created', via: SERVER_COMMAND },
    ]);
  });

  it('stores nothing when the code from the app is wrong', async () => {
    const clock = testClock();
    const login = freshLogin();
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login, password: TEST_PASSWORD, secret, code: wrongCodeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_code' });
    expect(await accountCountByLogin(login)).toBe(0);
  });

  it.each([
    ['a password under 16 characters', 'kurzes Passwort', 'too_short'],
    ['a password over 256 characters', 'p'.repeat(257), 'too_long'],
  ])('refuses %s and stores nothing', async (_label, password, reason) => {
    const clock = testClock();
    const login = freshLogin();
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login, password, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason });
    expect(await accountCountByLogin(login)).toBe(0);
  });

  it('refuses a password equal to the account name', async () => {
    const clock = testClock();
    const login = `${freshLogin()}.lang.genug`;
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login, password: login, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'same_as_login' });
    expect(await accountCountByLogin(login)).toBe(0);
  });

  it('refuses an account name outside the pattern', async () => {
    const clock = testClock();
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login: 'Betrieb@Test', password: TEST_PASSWORD, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'invalid_login' });
  });

  it('refuses a name that is taken and writes no second line', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    const secret = randomBytes(20);
    const result = await createOperatorAccount(
      { login: account.login, password: TEST_PASSWORD, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'login_taken' });
    expect(await accountCountByLogin(account.login)).toBe(1);
    expect(await auditOf(account.accountId)).toHaveLength(1);
  });
});

describe('resetOperatorPassword', () => {
  it('sets a new hash, marks the change and writes password_reset', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 4);
    const result = await resetOperatorPassword(
      { login: account.login, password: OTHER_TEST_PASSWORD },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: true });
    const row = await accountRow(account.accountId);
    await expect(
      verifyOperatorPassword(OTHER_TEST_PASSWORD, row?.password_hash ?? ''),
    ).resolves.toBe(true);
    await expect(verifyOperatorPassword(TEST_PASSWORD, row?.password_hash ?? '')).resolves.toBe(
      false,
    );
    expect(new Date(row?.credentials_changed_at ?? '').getTime()).toBe(clock.now().getTime());
    expect(await auditOf(account.accountId)).toEqual([
      { action: 'operator.account_created', via: SERVER_COMMAND },
      { action: 'operator.password_reset', via: SERVER_COMMAND },
    ]);
  });

  it('refuses a short password and changes nothing', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    const before = await accountRow(account.accountId);
    const result = await resetOperatorPassword(
      { login: account.login, password: 'zu kurz' },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'too_short' });
    expect(await accountRow(account.accountId)).toEqual(before);
    expect(await auditOf(account.accountId)).toHaveLength(1);
  });

  it('answers unknown_login for a name without account', async () => {
    const clock = testClock();
    const result = await resetOperatorPassword(
      { login: freshLogin(), password: OTHER_TEST_PASSWORD },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'unknown_login' });
  });
});

describe('resetOperatorTotp', () => {
  it('sets a new secret, lifts the hard lock and writes totp_reset', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 2);
    await lockByWrongCodes(account, clock);
    expect((await accountRow(account.accountId))?.locked_at).not.toBeNull();

    clock.advance(STEP_MS * 2);
    const secret = randomBytes(20);
    const result = await resetOperatorTotp(
      { login: account.login, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: true });
    const row = await accountRow(account.accountId);
    expect(openTotpSecret(row?.totp_secret_enc ?? '', account.accountId, TOTP_KEY)).toEqual(secret);
    expect(row?.totp_last_step).toBe(String(totpStepAt(clock.now())));
    expect(row?.totp_failures).toBe(0);
    expect(row?.locked_at).toBeNull();
    expect(new Date(row?.credentials_changed_at ?? '').getTime()).toBe(clock.now().getTime());
    expect((await auditOf(account.accountId)).at(-1)).toEqual({
      action: 'operator.totp_reset',
      via: SERVER_COMMAND,
    });
  });

  it('changes nothing when the code from the app is wrong', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    const before = await accountRow(account.accountId);
    const secret = randomBytes(20);
    const result = await resetOperatorTotp(
      { login: account.login, secret, code: wrongCodeNow(secret, clock) },
      adminDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_code' });
    expect(await accountRow(account.accountId)).toEqual(before);
    expect(await auditOf(account.accountId)).toHaveLength(1);
  });
});

describe('unlockOperatorAccount', () => {
  it('lifts the hard lock, resets the code failures and writes account_unlocked', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 2);
    await lockByWrongCodes(account, clock);
    const result = await unlockOperatorAccount({ login: account.login }, adminDeps(clock));
    expect(result).toEqual({ ok: true });
    const row = await accountRow(account.accountId);
    expect(row?.locked_at).toBeNull();
    expect(row?.totp_failures).toBe(0);
    expect((await auditOf(account.accountId)).at(-1)).toEqual({
      action: 'operator.account_unlocked',
      via: SERVER_COMMAND,
    });
  });

  it('answers unknown_login for a name without account', async () => {
    const result = await unlockOperatorAccount({ login: freshLogin() }, adminDeps(testClock()));
    expect(result).toEqual({ ok: false, reason: 'unknown_login' });
  });
});

describe('disableOperatorAccount', () => {
  it('switches the account off without deleting it and writes account_disabled', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    const result = await disableOperatorAccount({ login: account.login }, adminDeps(clock));
    expect(result).toEqual({ ok: true });
    const row = await accountRow(account.accountId);
    expect(row).toBeDefined();
    expect(new Date(row?.disabled_at ?? '').getTime()).toBe(clock.now().getTime());
    expect((await auditOf(account.accountId)).at(-1)).toEqual({
      action: 'operator.account_disabled',
      via: SERVER_COMMAND,
    });
  });
});

describe('readOperatorAccountStatus', () => {
  it('reports lock, last sign-in and the kind of recent failures without writing', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 2);
    await signInOperator(
      {
        login: account.login,
        password: TEST_PASSWORD,
        code: codeNow(account.secret, clock),
        sourceKey: '198.51.100.7',
      },
      signInDeps(clock),
    );
    clock.advance(STEP_MS * 2);
    await signInOperator(
      {
        login: account.login,
        password: OTHER_TEST_PASSWORD,
        code: codeNow(account.secret, clock),
        sourceKey: '198.51.100.7',
      },
      signInDeps(clock),
    );
    const linesBefore = (await auditOf(account.accountId)).length;

    const result = await readOperatorAccountStatus({ login: account.login });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status.locked).toBe(false);
    expect(result.status.disabled).toBe(false);
    expect(result.status.lastSignInAt).not.toBeNull();
    expect(result.status.recentFailures.map((f) => f.action)).toEqual([
      'operator.sign_in_wrong_password',
    ]);
    expect((await auditOf(account.accountId)).length).toBe(linesBefore);
  });

  it('reports a hard lock', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 2);
    await lockByWrongCodes(account, clock);
    const result = await readOperatorAccountStatus({ login: account.login });
    expect(result.ok && result.status.locked).toBe(true);
  });

  it('answers unknown_login for a name without account', async () => {
    await expect(readOperatorAccountStatus({ login: freshLogin() })).resolves.toEqual({
      ok: false,
      reason: 'unknown_login',
    });
  });
});

// Ein Befehl auf dem Server erreicht den Arbeitsspeicher des Programms nicht. Er beendet Sitzungen über die
// Kontozeile, die die Prüfung jeder Anfrage liest (ADR 0070 Punkt 2).
describe('checkOperatorSession after a command', () => {
  async function signedInAccount() {
    const clock = testClock();
    const account = await createTestAccount(clock);
    clock.advance(STEP_MS * 2);
    const signedIn = await signInOperator(
      {
        login: account.login,
        password: TEST_PASSWORD,
        code: codeNow(account.secret, clock),
        sourceKey: '198.51.100.7',
      },
      signInDeps(clock),
    );
    if (!signedIn.ok) throw new Error('Testaufbau: Anmeldung gescheitert.');
    clock.advance(STEP_MS * 2);
    return { clock, account, mark: signedIn.credentialsMark };
  }

  it('accepts a session of a usable account', async () => {
    const { account, mark } = await signedInAccount();
    await expect(checkOperatorSession(account.accountId, mark)).resolves.toBe(true);
  });

  it('refuses a session started before a password reset', async () => {
    const { clock, account, mark } = await signedInAccount();
    await resetOperatorPassword(
      { login: account.login, password: OTHER_TEST_PASSWORD },
      adminDeps(clock),
    );
    await expect(checkOperatorSession(account.accountId, mark)).resolves.toBe(false);
  });

  it('refuses a session started before a new second factor', async () => {
    const { clock, account, mark } = await signedInAccount();
    const secret = randomBytes(20);
    await resetOperatorTotp(
      { login: account.login, secret, code: codeNow(secret, clock) },
      adminDeps(clock),
    );
    await expect(checkOperatorSession(account.accountId, mark)).resolves.toBe(false);
  });

  it('refuses a session of a disabled account', async () => {
    const { clock, account, mark } = await signedInAccount();
    await disableOperatorAccount({ login: account.login }, adminDeps(clock));
    await expect(checkOperatorSession(account.accountId, mark)).resolves.toBe(false);
  });

  it('refuses a session of a hard-locked account', async () => {
    const { clock, account, mark } = await signedInAccount();
    await lockByWrongCodes(account, clock);
    await expect(checkOperatorSession(account.accountId, mark)).resolves.toBe(false);
  });

  it('refuses a session of an account that does not exist', async () => {
    await expect(
      checkOperatorSession('7e57e57e-0000-4000-8000-0000000000ff', '2026-12-09 10:00:00+00'),
    ).resolves.toBe(false);
  });
});

// Die Sitzung merkt sich den Stand der Zugangsdaten bei der Anmeldung und gilt nur, solange er gleich bleibt. Jeder
// Befehl, der Sitzungen beendet, muss ihn deshalb sicher aendern, auch wenn seine Uhr nicht weiterlief.
describe('commands that end sessions', () => {
  const commands: ReadonlyArray<
    readonly [string, (account: TestAccount, clock: TestClock) => Promise<{ ok: boolean }>]
  > = [
    [
      'resetOperatorPassword',
      (account, clock) =>
        resetOperatorPassword(
          { login: account.login, password: OTHER_TEST_PASSWORD },
          adminDeps(clock),
        ),
    ],
    [
      'resetOperatorTotp',
      (account, clock) => {
        const secret = randomBytes(20);
        return resetOperatorTotp(
          { login: account.login, secret, code: codeNow(secret, clock) },
          adminDeps(clock),
        );
      },
    ],
    ['unlockOperatorAccount', (account, clock) => unlockOperatorAccount(account, adminDeps(clock))],
    [
      'disableOperatorAccount',
      (account, clock) => disableOperatorAccount(account, adminDeps(clock)),
    ],
  ];

  it.each(commands)(
    '%s changes the credentials mark while the clock stands still',
    async (_name, run) => {
      const clock = testClock();
      const account = await createTestAccount(clock);
      const marks = [(await accountRow(account.accountId))?.credentials_changed_at];
      for (let i = 0; i < 2; i += 1) {
        expect(await run(account, clock)).toEqual({ ok: true });
        marks.push((await accountRow(account.accountId))?.credentials_changed_at);
      }
      expect(new Set(marks).size).toBe(3);
    },
  );
});

describe('audit lines of the commands', () => {
  it('carry neither the account name nor the password', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    await resetOperatorPassword(
      { login: account.login, password: OTHER_TEST_PASSWORD },
      adminDeps(clock),
    );
    const text = await auditTextOf(account.accountId);
    expect(text).not.toContain(account.login);
    expect(text).not.toContain(TEST_PASSWORD);
    expect(text).not.toContain(OTHER_TEST_PASSWORD);
  });
});
