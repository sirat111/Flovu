import { describe, expect, it } from 'vitest';
import { disableOperatorAccount, unlockOperatorAccount } from '@fluvo/core/operator-account-admin';
import {
  createPasswordPauses,
  signInOperator,
  signOutOperator,
  totpStepAt,
} from '@fluvo/core/operator-auth';
import {
  accountRow,
  adminDeps,
  auditOf,
  auditTextOf,
  codeNow,
  countingChecks,
  createTestAccount,
  freshLogin,
  lastAuditSeq,
  OTHER_TEST_PASSWORD,
  signInDeps,
  STEP_MS,
  TEST_PASSWORD,
  testClock,
  unknownLoginRowsAfter,
  wrongCodeNow,
  type TestAccount,
  type TestClock,
} from './operator-test-support.js';

// Anmeldung am Betreiber-Bereich in einem Schritt (ADR 0071 Punkt 2 bis 4): Kontoname, Passwort und Code. Jeder
// Fehlzweig leistet dieselbe Arbeit — genau eine Passwort- und eine Code-Prüfung, bei unbekanntem Namen gegen
// Platzhalter — und schreibt genau eine Protokollzeile, deren Handlung den Grund nennt, ohne Namen. Die harte Sperre
// nach 5 falschen Codes liegt in der Datenbank und übersteht einen Neustart; die weiche nach 10 falschen Passwörtern
// liegt im Arbeitsspeicher und gilt nur je Herkunft. Gegen echtes PostgreSQL als `fluvo_operator`.

const SOURCE = '198.51.100.7';
const OTHER_SOURCE = '198.51.100.8';

async function readyAccount(): Promise<{ clock: TestClock; account: TestAccount }> {
  const clock = testClock();
  const account = await createTestAccount(clock);
  // Der beim Anlegen geprüfte Abschnitt ist verbraucht; die Anmeldung kommt danach.
  clock.advance(STEP_MS * 2);
  return { clock, account };
}

function attempt(
  account: TestAccount,
  clock: TestClock,
  overrides: { password?: string; code?: string; sourceKey?: string; login?: string } = {},
) {
  return {
    login: overrides.login ?? account.login,
    password: overrides.password ?? TEST_PASSWORD,
    code: overrides.code ?? codeNow(account.secret, clock),
    sourceKey: overrides.sourceKey ?? SOURCE,
  };
}

const lastLine = async (accountId: string) => (await auditOf(accountId)).at(-1);

describe('signInOperator succeeds', () => {
  it('with the right name, password and code, and writes signed_in via the web', async () => {
    const { clock, account } = await readyAccount();
    const result = await signInOperator(attempt(account, clock), signInDeps(clock));
    expect(result).toEqual({
      ok: true,
      accountId: account.accountId,
      credentialsMark: (await accountRow(account.accountId))?.credentials_changed_at,
    });
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.signed_in',
      via: 'web',
    });
    expect((await accountRow(account.accountId))?.totp_last_step).toBe(
      String(totpStepAt(clock.now())),
    );
  });

  it('with the code of the section before or after', async () => {
    const { clock, account } = await readyAccount();
    clock.advance(STEP_MS * 2);
    await expect(
      signInOperator(
        attempt(account, clock, { code: codeNow(account.secret, clock, -1) }),
        signInDeps(clock),
      ),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      signInOperator(
        attempt(account, clock, { code: codeNow(account.secret, clock, 1) }),
        signInDeps(clock),
      ),
    ).resolves.toMatchObject({ ok: true });
  });
});

describe('signInOperator never takes a code twice', () => {
  it('refuses the same code a second time', async () => {
    const { clock, account } = await readyAccount();
    const input = attempt(account, clock);
    await expect(signInOperator(input, signInDeps(clock))).resolves.toMatchObject({ ok: true });
    await expect(signInOperator(input, signInDeps(clock))).resolves.toEqual({
      ok: false,
      reason: 'wrong_code',
    });
  });

  it('refuses the code that was checked while the account was created', async () => {
    const clock = testClock();
    const account = await createTestAccount(clock);
    await expect(signInOperator(attempt(account, clock), signInDeps(clock))).resolves.toEqual({
      ok: false,
      reason: 'wrong_code',
    });
  });

  // Zwei gleichzeitige Anmeldungen mit demselben Code: Die Kontozeile wird gesperrt, nur eine kommt durch.
  it('lets only one of two simultaneous sign-ins with the same code through', async () => {
    const { clock, account } = await readyAccount();
    const input = attempt(account, clock);
    const results = await Promise.all([
      signInOperator(input, signInDeps(clock)),
      signInOperator(input, signInDeps(clock)),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });
});

describe('signInOperator fails with one audit line naming the reason', () => {
  it('for a wrong password', async () => {
    const { clock, account } = await readyAccount();
    const result = await signInOperator(
      attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
      signInDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_password' });
    expect(await auditOf(account.accountId)).toEqual([
      { action: 'operator.account_created', via: 'server_command' },
      { action: 'operator.sign_in_wrong_password', via: 'web' },
    ]);
    expect((await accountRow(account.accountId))?.totp_failures).toBe(0);
  });

  it('for a wrong code after the right password, counting the failure', async () => {
    const { clock, account } = await readyAccount();
    const result = await signInOperator(
      attempt(account, clock, { code: wrongCodeNow(account.secret, clock) }),
      signInDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'wrong_code' });
    expect(await auditOf(account.accountId)).toEqual([
      { action: 'operator.account_created', via: 'server_command' },
      { action: 'operator.sign_in_wrong_code', via: 'web' },
    ]);
    expect((await accountRow(account.accountId))?.totp_failures).toBe(1);
  });

  it('for a disabled account', async () => {
    const { clock, account } = await readyAccount();
    await disableOperatorAccount({ login: account.login }, adminDeps(clock));
    const result = await signInOperator(attempt(account, clock), signInDeps(clock));
    expect(result).toEqual({ ok: false, reason: 'disabled' });
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.sign_in_disabled',
      via: 'web',
    });
  });

  it('for an unknown name, without an account', async () => {
    const clock = testClock();
    const before = await lastAuditSeq();
    const result = await signInOperator(
      { login: freshLogin(), password: TEST_PASSWORD, code: '123456', sourceKey: SOURCE },
      signInDeps(clock),
    );
    expect(result).toEqual({ ok: false, reason: 'unknown_login' });
    expect(await unknownLoginRowsAfter(before)).toBeGreaterThanOrEqual(1);
  });

  it('keeps names, passwords and codes out of the audit log', async () => {
    const { clock, account } = await readyAccount();
    const code = wrongCodeNow(account.secret, clock);
    await signInOperator(attempt(account, clock, { code }), signInDeps(clock));
    await signInOperator(
      attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
      signInDeps(clock),
    );
    const text = await auditTextOf(account.accountId);
    for (const secret of [account.login, TEST_PASSWORD, OTHER_TEST_PASSWORD, code, SOURCE]) {
      expect(text).not.toContain(secret);
    }
  });
});

// Hart gesperrt nach 5 falschen Codes in Folge bei richtigem Passwort; gleich von welcher Herkunft.
describe('signInOperator hard lock', () => {
  async function failCodes(account: TestAccount, clock: TestClock, times: number) {
    for (let i = 0; i < times; i += 1) {
      await signInOperator(
        attempt(account, clock, {
          code: wrongCodeNow(account.secret, clock),
          sourceKey: i % 2 === 0 ? SOURCE : OTHER_SOURCE,
        }),
        signInDeps(clock),
      );
    }
  }

  it('locks the account at the fifth wrong code and writes locked once', async () => {
    const { clock, account } = await readyAccount();
    await failCodes(account, clock, 5);
    const row = await accountRow(account.accountId);
    expect(row?.locked_at).not.toBeNull();
    const actions = (await auditOf(account.accountId)).map((line) => line.action);
    expect(actions.filter((a) => a === 'operator.sign_in_wrong_code')).toHaveLength(4);
    expect(actions.filter((a) => a === 'operator.locked')).toHaveLength(1);
    expect(actions.at(-1)).toBe('operator.locked');
  });

  it('does not lock after four wrong codes', async () => {
    const { clock, account } = await readyAccount();
    await failCodes(account, clock, 4);
    expect((await accountRow(account.accountId))?.locked_at).toBeNull();
  });

  it('counts only wrong codes in a row: a successful sign-in starts again', async () => {
    const { clock, account } = await readyAccount();
    await failCodes(account, clock, 4);
    await expect(signInOperator(attempt(account, clock), signInDeps(clock))).resolves.toMatchObject(
      { ok: true },
    );
    clock.advance(STEP_MS * 2);
    await failCodes(account, clock, 4);
    expect((await accountRow(account.accountId))?.locked_at).toBeNull();
  });

  it('refuses even the right code while locked and writes sign_in_locked', async () => {
    const { clock, account } = await readyAccount();
    await failCodes(account, clock, 5);
    clock.advance(STEP_MS * 2);
    const result = await signInOperator(attempt(account, clock), signInDeps(clock));
    expect(result).toEqual({ ok: false, reason: 'locked' });
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.sign_in_locked',
      via: 'web',
    });
  });

  // Neustart: neuer Arbeitsspeicher, dieselbe Datenbank.
  it('survives a restart and ends only by the unlock command', async () => {
    const { clock, account } = await readyAccount();
    await failCodes(account, clock, 5);
    clock.advance(STEP_MS * 2);
    const afterRestart = signInDeps(clock, countingChecks(), createPasswordPauses());
    await expect(signInOperator(attempt(account, clock), afterRestart)).resolves.toEqual({
      ok: false,
      reason: 'locked',
    });
    clock.advance(24 * 60 * 60 * 1000);
    await expect(signInOperator(attempt(account, clock), signInDeps(clock))).resolves.toEqual({
      ok: false,
      reason: 'locked',
    });
    await unlockOperatorAccount({ login: account.login }, adminDeps(clock));
    clock.advance(STEP_MS * 2);
    await expect(signInOperator(attempt(account, clock), signInDeps(clock))).resolves.toMatchObject(
      { ok: true },
    );
  });
});

// Weiche Sperre: 10 falsche Passwörter in Folge je Konto und Herkunft, 15 Minuten, nur im Arbeitsspeicher.
describe('signInOperator soft pause', () => {
  async function failPasswords(
    account: TestAccount,
    clock: TestClock,
    pauses: ReturnType<typeof createPasswordPauses>,
    times: number,
  ) {
    for (let i = 0; i < times; i += 1) {
      await signInOperator(
        attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
        signInDeps(clock, countingChecks(), pauses),
      );
    }
  }

  it('pauses the source after ten wrong passwords and writes sign_in_paused', async () => {
    const { clock, account } = await readyAccount();
    const pauses = createPasswordPauses();
    await failPasswords(account, clock, pauses, 10);
    const result = await signInOperator(
      attempt(account, clock),
      signInDeps(clock, countingChecks(), pauses),
    );
    expect(result).toEqual({ ok: false, reason: 'paused' });
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.sign_in_paused',
      via: 'web',
    });
    // Die weiche Sperre schreibt nichts in die Datenbank.
    expect((await accountRow(account.accountId))?.locked_at).toBeNull();
  });

  it('lets another source sign in meanwhile', async () => {
    const { clock, account } = await readyAccount();
    const pauses = createPasswordPauses();
    await failPasswords(account, clock, pauses, 10);
    await expect(
      signInOperator(
        attempt(account, clock, { sourceKey: OTHER_SOURCE }),
        signInDeps(clock, countingChecks(), pauses),
      ),
    ).resolves.toMatchObject({ ok: true });
  });

  it('lets the source sign in again after 15 minutes', async () => {
    const { clock, account } = await readyAccount();
    const pauses = createPasswordPauses();
    await failPasswords(account, clock, pauses, 10);
    clock.advance(15 * 60 * 1000);
    await expect(
      signInOperator(attempt(account, clock), signInDeps(clock, countingChecks(), pauses)),
    ).resolves.toMatchObject({ ok: true });
  });
});

// Gleiche Arbeit in jedem Zweig: genau eine Passwort- und genau eine Code-Prüfung, auch wenn das Ergebnis schon vorher
// feststünde. Belegt über gezählte Prüffunktionen statt über Zeitmessung.
describe('signInOperator does the same work in every branch', () => {
  type Branch = (
    account: TestAccount,
    clock: TestClock,
  ) => Promise<{
    readonly input: ReturnType<typeof attempt>;
    readonly pauses?: ReturnType<typeof createPasswordPauses>;
  }>;

  const branches: ReadonlyArray<readonly [string, Branch]> = [
    ['success', async (account, clock) => ({ input: attempt(account, clock) })],
    [
      'unknown name',
      async (account, clock) => ({ input: attempt(account, clock, { login: freshLogin() }) }),
    ],
    [
      'wrong password',
      async (account, clock) => ({
        input: attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
      }),
    ],
    [
      'wrong code',
      async (account, clock) => ({
        input: attempt(account, clock, { code: wrongCodeNow(account.secret, clock) }),
      }),
    ],
    [
      'disabled account',
      async (account, clock) => {
        await disableOperatorAccount({ login: account.login }, adminDeps(clock));
        return { input: attempt(account, clock) };
      },
    ],
    [
      'hard lock',
      async (account, clock) => {
        for (let i = 0; i < 5; i += 1) {
          await signInOperator(
            attempt(account, clock, { code: wrongCodeNow(account.secret, clock) }),
            signInDeps(clock),
          );
        }
        clock.advance(STEP_MS * 2);
        return { input: attempt(account, clock) };
      },
    ],
    [
      'soft pause',
      async (account, clock) => {
        const pauses = createPasswordPauses();
        for (let i = 0; i < 10; i += 1) {
          await signInOperator(
            attempt(account, clock, { password: OTHER_TEST_PASSWORD }),
            signInDeps(clock, countingChecks(), pauses),
          );
        }
        return { input: attempt(account, clock), pauses };
      },
    ],
  ];

  it.each(branches)('checks password and code exactly once for %s', async (_label, prepare) => {
    const { clock, account } = await readyAccount();
    const { input, pauses } = await prepare(account, clock);
    const checks = countingChecks();
    await signInOperator(input, signInDeps(clock, checks, pauses ?? createPasswordPauses()));
    expect(checks.passwordChecks()).toBe(1);
    expect(checks.codeChecks()).toBe(1);
  });

  it.each(branches.filter(([label]) => label !== 'success' && label !== 'unknown name'))(
    'writes exactly one audit line for %s',
    async (_label, prepare) => {
      const { clock, account } = await readyAccount();
      const { input, pauses } = await prepare(account, clock);
      const before = (await auditOf(account.accountId)).length;
      await signInOperator(input, signInDeps(clock, countingChecks(), pauses));
      expect((await auditOf(account.accountId)).length).toBe(before + 1);
    },
  );
});

describe('signOutOperator', () => {
  it('writes signed_out via the web', async () => {
    const { clock, account } = await readyAccount();
    await signInOperator(attempt(account, clock), signInDeps(clock));
    await signOutOperator(account.accountId);
    expect(await lastLine(account.accountId)).toEqual({
      action: 'operator.signed_out',
      via: 'web',
    });
  });
});
