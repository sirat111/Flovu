import { describe, expect, it } from 'vitest';
import { formatTotpSecret } from '@fluvo/core/operator-auth';
import { parseOperatorAccountArgs } from '../../ops/operator-account-args.js';
import {
  runOperatorAccount,
  type OperatorAccountPorts,
  type OperatorTerminal,
} from '../../ops/operator-account-run.js';

// Befehl `operator-account` im Programm-Container (ADR 0071 Punkt 5 und 7): Unterbefehle create, reset-password,
// reset-totp, unlock, disable und status, jeweils mit `--login`. Kein Geheimnis als Argument; das Passwort wird zweimal
// verdeckt eingetippt, der Server erzeugt keins. Der Schlüssel des zweiten Faktors wird einmal als Text gezeigt
// (Base32 in Vierergruppen, Aussteller und Kontoname), dann wird ein Code aus der App verlangt und danach der
// Bildschirm geleert. Ohne Datenbank: die Konto-Befehle sind Ports.

const LOGIN = 'betrieb.test';
const PASSWORD = 'erfundenes Betreiber Passwort 01';
const SECRET = Buffer.from('12345678901234567890', 'ascii');

describe('parseOperatorAccountArgs', () => {
  it.each(['create', 'reset-password', 'reset-totp', 'unlock', 'disable', 'status'])(
    'reads %s with --login',
    (command) => {
      expect(parseOperatorAccountArgs([command, '--login', LOGIN])).toEqual({
        ok: true,
        command,
        login: LOGIN,
      });
    },
  );

  it.each([
    ['no sub-command', ['--login', LOGIN]],
    ['an unknown sub-command', ['delete', '--login', LOGIN]],
    ['a missing --login', ['create']],
    ['a password as argument', ['create', '--login', LOGIN, '--password', PASSWORD]],
    ['a code as argument', ['reset-totp', '--login', LOGIN, '--code', '123456']],
    ['a second positional', ['create', 'extra', '--login', LOGIN]],
    ['a repeated --login', ['unlock', '--login', LOGIN, '--login', 'anderes.konto']],
  ])('refuses %s', (_label, argv) => {
    expect(parseOperatorAccountArgs(argv)).toEqual({ ok: false, error: 'usage' });
  });

  it('refuses an account name outside the pattern and names only the switch', () => {
    expect(parseOperatorAccountArgs(['create', '--login', 'Betrieb@Test'])).toEqual({
      ok: false,
      error: 'invalid_input',
      fields: ['login'],
    });
  });
});

interface FakeTerminal extends OperatorTerminal {
  readonly outLines: string[];
  readonly errLines: string[];
  readonly events: string[];
}

function fakeTerminal(
  answers: { secrets?: string[]; lines?: string[] },
  interactive = true,
): FakeTerminal {
  const secrets = [...(answers.secrets ?? [])];
  const lines = [...(answers.lines ?? [])];
  const outLines: string[] = [];
  const errLines: string[] = [];
  const events: string[] = [];
  return {
    interactive,
    outLines,
    errLines,
    events,
    readSecret: async () => {
      events.push('readSecret');
      return secrets.shift() ?? '';
    },
    readLine: async () => {
      events.push('readLine');
      return lines.shift() ?? '';
    },
    out: (text) => {
      events.push('out');
      outLines.push(text);
    },
    err: (text) => {
      errLines.push(text);
    },
    clearScreen: () => {
      events.push('clearScreen');
    },
  };
}

interface FakePorts extends OperatorAccountPorts {
  readonly calls: Array<{ readonly name: string; readonly input: unknown }>;
}

function fakePorts(overrides: Partial<OperatorAccountPorts> = {}): FakePorts {
  const calls: Array<{ name: string; input: unknown }> = [];
  const record =
    <T>(name: string, result: T) =>
    async (input: unknown): Promise<T> => {
      calls.push({ name, input });
      return result;
    };
  return {
    calls,
    newSecret: () => SECRET,
    create: record('create', {
      ok: true as const,
      accountId: '7e57e57e-0000-4000-8000-000000000001',
    }),
    resetPassword: record('resetPassword', { ok: true as const }),
    resetTotp: record('resetTotp', { ok: true as const }),
    unlock: record('unlock', { ok: true as const }),
    disable: record('disable', { ok: true as const }),
    status: record('status', {
      ok: true as const,
      status: { locked: true, disabled: false, lastSignInAt: null, recentFailures: [] },
    }),
    ...overrides,
  };
}

describe('runOperatorAccount create', () => {
  it('asks the password twice, shows the secret once, checks a code and clears the screen', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, PASSWORD], lines: ['287082'] });
    const ports = fakePorts();
    const code = await runOperatorAccount(['create', '--login', LOGIN], ports, terminal);
    expect(code).toBe(0);
    expect(ports.calls).toEqual([
      {
        name: 'create',
        input: { login: LOGIN, password: PASSWORD, secret: SECRET, code: '287082' },
      },
    ]);
    const shown = formatTotpSecret(SECRET);
    const out = terminal.outLines.join('\n');
    expect(out.split(shown)).toHaveLength(2);
    expect(out).toContain('flovu');
    expect(terminal.errLines.join('\n')).not.toContain(shown);
    // Geleert wird erst nach der Prüfung des Codes, und danach steht der Schlüssel nicht noch einmal da.
    const cleared = terminal.events.lastIndexOf('clearScreen');
    expect(cleared).toBeGreaterThan(terminal.events.lastIndexOf('readLine'));
  });

  it('stores nothing when the two passwords differ', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, `${PASSWORD}x`] });
    const ports = fakePorts();
    expect(await runOperatorAccount(['create', '--login', LOGIN], ports, terminal)).toBe(1);
    expect(ports.calls).toEqual([]);
    expect(terminal.outLines.join('\n')).not.toContain(formatTotpSecret(SECRET));
  });

  it('refuses a short password before it shows a secret', async () => {
    const short = 'zu kurz';
    const terminal = fakeTerminal({ secrets: [short, short] });
    const ports = fakePorts();
    expect(await runOperatorAccount(['create', '--login', LOGIN], ports, terminal)).toBe(1);
    expect(ports.calls).toEqual([]);
    expect(terminal.outLines.join('\n')).not.toContain(formatTotpSecret(SECRET));
  });

  it('clears the screen also when the code is wrong', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, PASSWORD], lines: ['000000'] });
    const ports = fakePorts({
      create: async () => ({ ok: false as const, reason: 'wrong_code' as const }),
    });
    expect(await runOperatorAccount(['create', '--login', LOGIN], ports, terminal)).toBe(1);
    expect(terminal.events).toContain('clearScreen');
  });

  it('refuses to run without a terminal', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, PASSWORD], lines: ['287082'] }, false);
    const ports = fakePorts();
    expect(await runOperatorAccount(['create', '--login', LOGIN], ports, terminal)).toBe(1);
    expect(ports.calls).toEqual([]);
    expect(terminal.events).not.toContain('readSecret');
  });

  it('never writes the password', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, PASSWORD], lines: ['287082'] });
    await runOperatorAccount(['create', '--login', LOGIN], fakePorts(), terminal);
    expect([...terminal.outLines, ...terminal.errLines].join('\n')).not.toContain(PASSWORD);
  });
});

describe('runOperatorAccount other sub-commands', () => {
  it('reset-password asks twice and hands the new password on', async () => {
    const terminal = fakeTerminal({ secrets: [PASSWORD, PASSWORD] });
    const ports = fakePorts();
    expect(await runOperatorAccount(['reset-password', '--login', LOGIN], ports, terminal)).toBe(0);
    expect(ports.calls).toEqual([
      { name: 'resetPassword', input: { login: LOGIN, password: PASSWORD } },
    ]);
  });

  it('reset-totp shows a new secret, checks a code and clears the screen', async () => {
    const terminal = fakeTerminal({ lines: ['287082'] });
    const ports = fakePorts();
    expect(await runOperatorAccount(['reset-totp', '--login', LOGIN], ports, terminal)).toBe(0);
    expect(ports.calls).toEqual([
      { name: 'resetTotp', input: { login: LOGIN, secret: SECRET, code: '287082' } },
    ]);
    expect(terminal.events).toContain('clearScreen');
  });

  it.each([
    ['unlock', 'unlock'],
    ['disable', 'disable'],
  ])('%s hands the account name on', async (command, port) => {
    const terminal = fakeTerminal({});
    const ports = fakePorts();
    expect(await runOperatorAccount([command, '--login', LOGIN], ports, terminal)).toBe(0);
    expect(ports.calls).toEqual([{ name: port, input: { login: LOGIN } }]);
  });

  it('status only reads and reports the hard lock', async () => {
    const terminal = fakeTerminal({});
    const ports = fakePorts();
    expect(await runOperatorAccount(['status', '--login', LOGIN], ports, terminal)).toBe(0);
    expect(ports.calls.map((c) => c.name)).toEqual(['status']);
    expect(terminal.outLines.join('\n')).toMatch(/gesperrt/i);
  });

  it('answers 1 for an unknown account name', async () => {
    const terminal = fakeTerminal({});
    const ports = fakePorts({
      unlock: async () => ({ ok: false as const, reason: 'unknown_login' as const }),
    });
    expect(await runOperatorAccount(['unlock', '--login', LOGIN], ports, terminal)).toBe(1);
  });

  it('answers 2 with the usage for wrong arguments', async () => {
    const terminal = fakeTerminal({});
    const ports = fakePorts();
    expect(
      await runOperatorAccount(
        ['create', '--login', LOGIN, '--password', PASSWORD],
        ports,
        terminal,
      ),
    ).toBe(2);
    expect(ports.calls).toEqual([]);
    expect(terminal.errLines.join('\n')).not.toContain(PASSWORD);
  });
});
