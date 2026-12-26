// Das Einrichtungs-Skript der Betreiber-Rolle (docker/postgres/init/40-fluvo-operator-role.sh, ADR 0069 A) unter
// Bash, mit einem falschen `psql` vorn im Suchpfad wie bei den Tests von deploy.sh. Geprüft wird, wann das Skript
// abbricht, ohne die Datenbank zu berühren, und welche Werte es an psql weitergibt. Was psql daraus in einer
// echten Datenbank macht, belegen die Rollen-Tests in packages/db und die Sicherungs-Vorführung.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test as base, describe, expect } from 'vitest';
import { findBash, posix, scriptSearchPath } from '../deploy-check/bash.mjs';

const SCRIPT = fileURLToPath(
  new URL('../../docker/postgres/init/40-fluvo-operator-role.sh', import.meta.url),
);
const BASH = findBash();
const SUITE = { concurrent: true, timeout: 60_000 };
// Erkennbar erfundenes Passwort.
const PASSWORD = 'erfunden-betreiber-7d31';

// Jeder Aufruf schreibt seine Argumente zeilenweise nach calls.log, das SQL von stdin nach sql.log und, falls
// gesetzt, das Passwort aus seiner Umgebung nach env.log — so lässt sich belegen, auf welchem Weg es ankommt.
const FAKE_PSQL = String.raw`#!/usr/bin/env bash
{ echo 'psql'; printf '%s\n' "$@"; } >>"$FAKE_PSQL_CTL/calls.log"
cat >>"$FAKE_PSQL_CTL/sql.log"
if [[ -n "${'$'}{FLOVU_OPERATOR_PASSWORD+set}" ]]; then
  printf '%s\n' "$FLOVU_OPERATOR_PASSWORD" >>"$FAKE_PSQL_CTL/env.log"
fi
exit 0
`;

const PASSED = ['HOME', 'USERPROFILE', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'];

function createHost() {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-operator-role-'));
  const bin = join(dir, 'bin');
  const ctl = join(dir, 'ctl');
  for (const path of [bin, ctl]) mkdirSync(path);
  writeFileSync(join(bin, 'psql'), FAKE_PSQL, { mode: 0o755 });
  for (const log of ['calls.log', 'sql.log', 'env.log']) writeFileSync(join(ctl, log), '');
  const pathName = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH';
  const baseEnv = {
    ...Object.fromEntries(
      PASSED.filter((name) => process.env[name] !== undefined).map((name) => [
        name,
        process.env[name],
      ]),
    ),
    [pathName]: scriptSearchPath({ bash: BASH, first: [bin] }),
    FAKE_PSQL_CTL: posix(ctl),
    FLOVU_DB_NAME: 'fluvo_erfunden',
  };
  return {
    /** Argumente der psql-Aufrufe, einer je Eintrag. */
    calls() {
      return readFileSync(join(ctl, 'calls.log'), 'utf8')
        .split(/^psql$/m)
        .filter((block) => block.trim() !== '')
        .map((block) => block.trim().split('\n'));
    },
    /** Das SQL, das psql auf stdin bekam. */
    sql() {
      return readFileSync(join(ctl, 'sql.log'), 'utf8');
    },
    /** Das Passwort, das psql in seiner Umgebung sah, je Aufruf eine Zeile. */
    passwordsInEnvironment() {
      return readFileSync(join(ctl, 'env.log'), 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    },
    run(env) {
      return new Promise((resolvePromise, reject) => {
        const child = spawn(BASH, [posix(SCRIPT)], {
          cwd: dir,
          env: { ...baseEnv, ...env },
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        let output = '';
        child.stdout.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.stderr.setEncoding('utf8').on('data', (chunk) => (output += chunk));
        child.on('error', reject);
        child.on('close', (code) => resolvePromise({ code, output }));
      });
    },
    cleanUp() {
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  host: async ({}, use) => {
    const host = createHost();
    await use(host);
    host.cleanUp();
  },
});

const variable = (args, name) =>
  args
    .filter((_arg, index) => args[index - 1] === '-v')
    .find((arg) => arg.startsWith(`${name}=`))
    ?.slice(name.length + 1);

describe('40-fluvo-operator-role.sh', SUITE, () => {
  it('sets up fluvo_operator as a login role with the password from the environment', async ({
    host,
  }) => {
    const result = await host.run({ FLOVU_OPERATOR_PASSWORD: PASSWORD });
    expect(result.code, result.output).toBe(0);
    const [args] = host.calls();
    expect(variable(args, 'operator_user')).toBe('fluvo_operator');
    expect(variable(args, 'operator_login')).toBe('on');
    // psql liest das Passwort im SQL-Block selbst aus seiner Umgebung.
    expect(host.passwordsInEnvironment()).toEqual([PASSWORD]);
    expect(host.sql()).toMatch(/^\\getenv operator_password FLOVU_OPERATOR_PASSWORD$/m);
  });

  // Die Befehlszeile eines Prozesses sieht jeder auf dem Rechner (ps, /proc); das Passwort steht deshalb in keinem
  // Argument, auch nicht als psql-Variable.
  it('never puts the password into an argument of psql', async ({ host }) => {
    const result = await host.run({ FLOVU_OPERATOR_PASSWORD: PASSWORD });
    expect(result.code, result.output).toBe(0);
    const args = host.calls().flat();
    expect(args.length).toBeGreaterThan(0);
    expect(args.filter((arg) => arg.includes(PASSWORD))).toEqual([]);
    expect(variable(args, 'operator_password')).toBeUndefined();
    expect(result.output).not.toContain(PASSWORD);
  });

  // Scheitert die Passwort-Anweisung, schriebe PostgreSQL sie sonst samt Passwort ins Server-Protokoll.
  it('turns off statement logging for its session before setting the password', async ({
    host,
  }) => {
    const result = await host.run({ FLOVU_OPERATOR_PASSWORD: PASSWORD });
    expect(result.code, result.output).toBe(0);
    const lines = host.sql().split('\n');
    const password = lines.findIndex((line) => line.includes("PASSWORD :'operator_password'"));
    expect(password).toBeGreaterThan(-1);
    for (const setting of ['SET log_min_error_statement = panic;', 'SET log_statement = none;']) {
      const at = lines.indexOf(setting);
      expect(at, setting).toBeGreaterThan(-1);
      expect(at, setting).toBeLessThan(password);
    }
  });

  // Ab PostgreSQL 16 gilt eine Mitgliedschaft je Vergeber; ein REVOKE ohne GRANTED BY entzieht nur die des
  // Aufrufers. Das Skript entzieht jede mit ihrem tatsächlichen Vergeber und prüft danach, dass keine übrig ist.
  it('revokes every membership with its actual grantor', async ({ host }) => {
    const result = await host.run({ FLOVU_OPERATOR_PASSWORD: PASSWORD });
    expect(result.code, result.output).toBe(0);
    const revokes = host.sql().match(/format\('REVOKE [^']*'/g) ?? [];
    expect(revokes).toHaveLength(2);
    // CASCADE: Hat ein Mitglied mit ADMIN-Recht die Mitgliedschaft weitergegeben, hängen weitere daran; ohne
    // CASCADE bräche der Entzug mit „dependent privileges exist“ ab.
    for (const revoke of revokes) expect(revoke).toContain('GRANTED BY %I CASCADE');
    expect(host.sql()).toMatch(/JOIN pg_roles g ON g\.oid = m\.grantor/g);
  });

  it('ends with an error when a membership is left after revoking', async ({ host }) => {
    const result = await host.run({ FLOVU_OPERATOR_PASSWORD: PASSWORD });
    expect(result.code, result.output).toBe(0);
    const sql = host.sql();
    const check = sql.indexOf('AS membership_left \\gset');
    expect(check).toBeGreaterThan(sql.lastIndexOf('\\gexec'));
    expect(sql.slice(check)).toMatch(/\\if :membership_left\s+DO \$\$ BEGIN RAISE EXCEPTION/);
    // ON_ERROR_STOP lässt psql dann mit einem Fehler enden.
    expect(host.calls()[0]).toContain('ON_ERROR_STOP=1');
  });

  it('refuses without a password and leaves the database untouched', async ({ host }) => {
    const result = await host.run({});
    expect(result.code).not.toBe(0);
    expect(host.calls()).toEqual([]);
  });

  // In der Sicherungs-Probe meldet sich niemand als fluvo_operator an; der Abzug braucht die Rolle nur, weil er
  // ihr Rechte und Policies vergibt. Dort gibt es deshalb kein Passwort, nur den ausdrücklichen Schalter.
  it('sets up a role without login and without a password when login is switched off', async ({
    host,
  }) => {
    const result = await host.run({ FLOVU_OPERATOR_LOGIN: 'off' });
    expect(result.code, result.output).toBe(0);
    const [args] = host.calls();
    expect(variable(args, 'operator_login')).toBe('off');
    expect(variable(args, 'operator_password') ?? '').toBe('');
  });

  it('ignores a password when login is switched off', async ({ host }) => {
    const result = await host.run({
      FLOVU_OPERATOR_LOGIN: 'off',
      FLOVU_OPERATOR_PASSWORD: PASSWORD,
    });
    expect(result.code, result.output).toBe(0);
    expect(host.calls().flat().join('\n')).not.toContain(PASSWORD);
    // Auch die Umgebung von psql trägt es dann nicht.
    expect(host.passwordsInEnvironment()).toEqual([]);
  });

  it.each(['no', 'false', 'OFF', ''])(
    'refuses the unknown login switch %j and leaves the database untouched',
    async (value) => {
      const host = createHost();
      try {
        const result = await host.run({
          FLOVU_OPERATOR_LOGIN: value,
          FLOVU_OPERATOR_PASSWORD: PASSWORD,
        });
        expect(result.code).not.toBe(0);
        expect(host.calls()).toEqual([]);
      } finally {
        host.cleanUp();
      }
    },
  );

  // Policies und Rechte der Migrationen nennen fluvo_operator wörtlich. Unter einem anderen Namen baute das Skript
  // eine fremde Rolle um, statt die Betreiber-Rolle anzulegen.
  it('refuses another role name and leaves the database untouched', async ({ host }) => {
    const result = await host.run({
      FLOVU_OPERATOR_USER: 'fluvo_app',
      FLOVU_OPERATOR_PASSWORD: PASSWORD,
    });
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('fluvo_operator');
    expect(result.output).not.toContain(PASSWORD);
    expect(host.calls()).toEqual([]);
  });

  it('accepts the role name fluvo_operator when it is given', async ({ host }) => {
    const result = await host.run({
      FLOVU_OPERATOR_USER: 'fluvo_operator',
      FLOVU_OPERATOR_PASSWORD: PASSWORD,
    });
    expect(result.code, result.output).toBe(0);
    expect(variable(host.calls()[0] ?? [], 'operator_user')).toBe('fluvo_operator');
  });
});
