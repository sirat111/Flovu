// prepare-server.sh und der Name des Betreiber-Bereichs (ADR 0071): Die Aufstellung verlangt FLOVU_OPERATOR_HOST in
// server.env. Fehlt er, bricht das Skript ab, bevor es die Aufstellung tauscht, und meldet nie „fertig“. Zugang und
// Schlüssel in app.env erzeugt es nur für einen neuen Satz Geheimnisse, nie neu; fehlen sie, nennt ein Hinweis den
// Feldnamen. Geprüft mit einer Kopie des Skripts auf einem Wegwerf-„Server“ (fake-prepare.test-support.mjs).
//
//   sudo bash prepare-server.sh <rechnername> <age-empfänger> <aufstellung.tar.gz> [<betreiber-name>]
import { test as base, describe, expect } from 'vitest';
import {
  createPrepareHost,
  envOf,
  HOST,
  OPERATOR_HOST,
  RECIPIENT,
} from './fake-prepare.test-support.mjs';

const SUITE = { concurrent: true, timeout: 120_000 };
const DONE = 'VORBEREITUNG-FERTIG';
const KEY_FORM = /^[A-Za-z0-9_-]{43}$/;
// Was ein bestehender Server schon hat: eine laufende Aufstellung (erkennbar an einer eigenen Datei) und
// Geheimnisse mit erfundenen Werten in der Form, die das Skript erzeugt.
const OLD_APP_MARKER = 'app/deploy/server/alte-aufstellung.txt';
const PASSWORD = 'e'.repeat(64);
const KEY = 'f'.repeat(43);
const appEnv = (fields) =>
  [`FLOVU_APP_PASSWORD=${'a'.repeat(64)}`, ...fields, 'FLOVU_ERROR_REPORT_MODE=', ''].join('\n');

const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  host: async ({}, use) => {
    const host = createPrepareHost();
    await use(host);
    host.cleanUp();
  },
});

function existing(host, { serverEnv, app = appEnv([`FLOVU_OPERATOR_PASSWORD=${PASSWORD}`, `FLOVU_OPERATOR_TOTP_KEY=${KEY}`]) }) {
  host.write(OLD_APP_MARKER, 'alt\n');
  host.write('server.env', serverEnv);
  host.write('secrets/app.env', app);
  host.write('secrets/db.env', `POSTGRES_PASSWORD=${'b'.repeat(64)}\nFLOVU_OPERATOR_PASSWORD=${PASSWORD}\n`);
  host.write('secrets/ops.env', `FLOVU_MIGRATOR_PASSWORD=${'c'.repeat(64)}\n`);
  host.write('secrets/backup-probe.env', `POSTGRES_PASSWORD=${'d'.repeat(64)}\n`);
  host.write(
    'secrets/backup.env',
    `FLOVU_BACKUP_AGE_RECIPIENT=${RECIPIENT}\nFLOVU_BACKUP_STORAGE=local-only\n`,
  );
}
const serverEnvWith = (extra = []) =>
  [`FLOVU_PUBLIC_HOST=${HOST}`, 'FLOVU_SECRETS_DIR=/srv/flovu/secrets', ...extra, ''].join('\n');

function expectStoppedBeforeExchange(host, result) {
  expect(result.code).not.toBe(0);
  expect(result.output).not.toContain(DONE);
  expect(result.output).not.toContain('--- 2 Aufstellung');
  expect(host.exists(OLD_APP_MARKER)).toBe(true);
}

describe('prepare-server.sh on a new server', SUITE, () => {
  it('refuses without the operator host name and changes nothing', async ({ host }) => {
    const result = await host.run([HOST, RECIPIENT, host.bundle()]);
    expect(result.code).not.toBe(0);
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
    expect(result.output).toMatch(/Argument|<betreiber-name>/);
    expect(result.output).not.toContain(DONE);
    for (const path of ['app', 'secrets', 'server.env']) expect(host.exists(path)).toBe(false);
  });

  it('writes the operator host name into server.env and creates password and key in their form', async ({
    host,
  }) => {
    const result = await host.run([HOST, RECIPIENT, host.bundle(), OPERATOR_HOST]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain(DONE);
    const server = envOf(host.read('server.env'));
    expect(server.FLOVU_OPERATOR_HOST).toBe(OPERATOR_HOST);
    expect(server.FLOVU_PUBLIC_HOST).toBe(HOST);
    const app = envOf(host.read('secrets/app.env'));
    expect(app.FLOVU_OPERATOR_TOTP_KEY).toMatch(KEY_FORM);
    expect(app.FLOVU_OPERATOR_PASSWORD).toMatch(/^[0-9a-f]{64}$/);
    expect(envOf(host.read('secrets/db.env')).FLOVU_OPERATOR_PASSWORD).toBe(app.FLOVU_OPERATOR_PASSWORD);
    // Nie ein Wert in der Ausgabe.
    expect(result.output).not.toContain(app.FLOVU_OPERATOR_TOTP_KEY);
    expect(result.output).not.toContain(app.FLOVU_OPERATOR_PASSWORD);
    expect(result.output).not.toMatch(/HINWEIS: FLOVU_OPERATOR/);
  });

  it('never creates a new key or password on a second run', async ({ host }) => {
    expect((await host.run([HOST, RECIPIENT, host.bundle(), OPERATOR_HOST])).code).toBe(0);
    const before = host.read('secrets/app.env');
    const dbBefore = host.read('secrets/db.env');
    const again = await host.run([HOST, RECIPIENT, host.bundle('zwei'), OPERATOR_HOST]);
    expect(again.code, again.output).toBe(0);
    expect(host.read('secrets/app.env')).toBe(before);
    expect(host.read('secrets/db.env')).toBe(dbBefore);
    expect(host.read('app/deploy/server/compose.yml')).toBe('# zwei\n');
  });

  it.for([
    { label: 'the restaurant host name', name: HOST },
    { label: 'upper case', name: 'Betrieb.flovu-prepare.test' },
    { label: 'no dot', name: 'betrieb' },
    { label: 'a .localhost name', name: 'betrieb.localhost' },
  ])('refuses an operator host name with $label', async ({ name }, { host }) => {
    const result = await host.run([HOST, RECIPIENT, host.bundle(), name]);
    expect(result.code).not.toBe(0);
    expect(result.output).not.toContain(DONE);
    expect(host.exists('server.env')).toBe(false);
  });
});

describe('prepare-server.sh on a server that already runs', SUITE, () => {
  it('refuses when server.env lacks the operator host name and no argument names it', async ({
    host,
  }) => {
    existing(host, { serverEnv: serverEnvWith() });
    const result = await host.run([HOST, RECIPIENT, host.bundle()]);
    expectStoppedBeforeExchange(host, result);
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
    expect(result.output).toContain('server.env');
  });

  it('adds the operator host name from the argument and keeps every other line', async ({
    host,
  }) => {
    const before = serverEnvWith(['FLOVU_HTTPS_PORT=443']);
    existing(host, { serverEnv: before });
    const result = await host.run([HOST, RECIPIENT, host.bundle(), OPERATOR_HOST]);
    expect(result.code, result.output).toBe(0);
    expect(host.read('server.env')).toBe(`${before}FLOVU_OPERATOR_HOST=${OPERATOR_HOST}\n`);
  });

  it('accepts the name already in server.env without an argument', async ({ host }) => {
    const before = serverEnvWith([`FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`]);
    existing(host, { serverEnv: before });
    const result = await host.run([HOST, RECIPIENT, host.bundle()]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).toContain(DONE);
    expect(host.read('server.env')).toBe(before);
  });

  it('refuses an argument that differs from the name in server.env', async ({ host }) => {
    existing(host, { serverEnv: serverEnvWith([`FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`]) });
    const result = await host.run([HOST, RECIPIENT, host.bundle(), 'anders.flovu-prepare.test']);
    expectStoppedBeforeExchange(host, result);
  });

  it.for([
    { label: 'an empty name', line: 'FLOVU_OPERATOR_HOST=' },
    { label: 'the restaurant host name', line: `FLOVU_OPERATOR_HOST=${HOST}` },
  ])('refuses server.env with $label', async ({ line }, { host }) => {
    existing(host, { serverEnv: serverEnvWith([line]) });
    const result = await host.run([HOST, RECIPIENT, host.bundle()]);
    expectStoppedBeforeExchange(host, result);
    expect(result.output).toContain('FLOVU_OPERATOR_HOST');
  });

  it.for([
    {
      label: 'an empty password',
      field: 'FLOVU_OPERATOR_PASSWORD',
      fields: ['FLOVU_OPERATOR_PASSWORD=', `FLOVU_OPERATOR_TOTP_KEY=${KEY}`],
    },
    {
      label: 'no password',
      field: 'FLOVU_OPERATOR_PASSWORD',
      fields: [`FLOVU_OPERATOR_TOTP_KEY=${KEY}`],
    },
    {
      label: 'no key',
      field: 'FLOVU_OPERATOR_TOTP_KEY',
      fields: [`FLOVU_OPERATOR_PASSWORD=${PASSWORD}`],
    },
    {
      label: 'a key one character short',
      field: 'FLOVU_OPERATOR_TOTP_KEY',
      fields: [`FLOVU_OPERATOR_PASSWORD=${PASSWORD}`, `FLOVU_OPERATOR_TOTP_KEY=${KEY.slice(1)}`],
    },
  ])(
    // Die Aufstellung selbst braucht diese Felder nicht (deploy.sh lehnt ohne sie ab); hier ein Hinweis mit dem
    // Feldnamen, und app.env bleibt, wie sie ist — ein vorhandener Schlüssel wird nie ersetzt.
    'names $label in app.env in a hint without its value, and keeps app.env',
    async ({ field, fields }, { host }) => {
      const app = appEnv(fields);
      existing(host, {
        serverEnv: serverEnvWith([`FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`]),
        app,
      });
      const result = await host.run([HOST, RECIPIENT, host.bundle()]);
      expect(result.code, result.output).toBe(0);
      expect(result.output).toMatch(new RegExp(`HINWEIS: ${field} in app\\.env`));
      expect(result.output).not.toContain(PASSWORD);
      expect(result.output).not.toContain(KEY.slice(1));
      expect(host.read('secrets/app.env')).toBe(app);
    },
  );

  it('gives no operator hint when app.env has password and key in their form', async ({ host }) => {
    existing(host, { serverEnv: serverEnvWith([`FLOVU_OPERATOR_HOST=${OPERATOR_HOST}`]) });
    const before = host.read('secrets/app.env');
    const result = await host.run([HOST, RECIPIENT, host.bundle()]);
    expect(result.code, result.output).toBe(0);
    expect(result.output).not.toMatch(/HINWEIS: FLOVU_OPERATOR/);
    expect(host.read('secrets/app.env')).toBe(before);
  });
});
