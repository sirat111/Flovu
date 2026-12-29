// Setzen eines Werts in /srv/flovu/secrets/<app|backup>.env, geprüft gegen einen Wegwerf-Ordner
// (fake-secrets.test-support.mjs). Jeder Test hat seinen eigenen Ordner, deshalb laufen sie nebeneinander.
//
// Schnittstelle
//   <wert> | deploy/server/host/set-secret.sh <app|backup> <NAME>
//   Zielordner: FLOVU_SECRETS_DIR (absolut, Vorgabe /srv/flovu/secrets).
//   Erfolg: `NAME gesetzt (<n> Zeichen)`, eine Zeile NAME=Wert ersetzt die alte, alle anderen bleiben.
//   Der Wert steht nie in der Ausgabe, in einem Argument oder in einer liegengebliebenen Datei.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { test as base, describe, expect } from 'vitest';
import { APP_ENV, BACKUP_ENV, createSecretsHost } from './fake-secrets.test-support.mjs';

const SUITE = { concurrent: true, timeout: 120_000 };
// Erkennbar erfundener Wert; die Kennung darf nirgends außer in der Zieldatei auftauchen.
const MARKER = 'secret-value-5e81c2';

const it = base.extend({
  // eslint-disable-next-line no-empty-pattern -- Vitest verlangt für Fixtures ein Objektmuster.
  host: async ({}, use) => {
    const host = createSecretsHost();
    await use(host);
    await host.cleanUp();
  },
});

// Genau die Namen aus Schritt 11 in docs/entwicklung.md (Regeln: apps/backup/src/config.ts,
// apps/api/src/error-report/env.ts, apps/api/src/voice-env.ts, apps/api/src/site-key.ts und
// apps/api/src/server-env.ts).
const BACKUP_NAMES = [
  'FLOVU_BACKUP_STORAGE',
  'FLOVU_BACKUP_S3_ENDPOINT',
  'FLOVU_BACKUP_S3_REGION',
  'FLOVU_BACKUP_S3_BUCKET',
  'FLOVU_BACKUP_S3_PREFIX',
  'FLOVU_BACKUP_S3_ACCESS_KEY_ID',
  'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY',
  'FLOVU_BACKUP_HEARTBEAT_URL',
  'FLOVU_BACKUP_HEARTBEAT_FAIL_URL',
  'FLOVU_BACKUP_REGISTER_HEARTBEAT_URL',
  'FLOVU_BACKUP_REGISTER_HEARTBEAT_FAIL_URL',
];
const APP_NAMES = [
  'FLOVU_ERROR_REPORT_MODE',
  'FLOVU_ERROR_REPORT_URL',
  'FLOVU_ERROR_REPORT_RESET_URL',
  'FLOVU_ERROR_REPORT_HEARTBEAT_URL',
  'FLOVU_ERROR_REPORT_CONTENT',
  'FLOVU_RETELL_API_KEYS',
  'FLOVU_RETELL_SOURCE_IPS',
  'FLOVU_RETELL_ADMIN_API_KEY',
  'FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS',
  'FLOVU_SITE_KEYS',
];

const linesOf = (text, name) => text.split('\n').filter((line) => line.startsWith(`${name}=`));

function expectUnchanged(host) {
  expect(host.read('app.env')).toBe(APP_ENV);
  expect(host.read('backup.env')).toBe(BACKUP_ENV);
  expect(host.leftovers()).toEqual([]);
}

function expectNoLeak(host, output) {
  expect(output).not.toContain(MARKER);
  expect(host.calls()).not.toContain(MARKER);
  expect(host.leftovers()).toEqual([]);
}

async function expectRefused(host, args, stdin) {
  const result = await host.run(args, stdin);
  expect(result.code).not.toBe(0);
  expect(result.output).not.toBe('');
  expectNoLeak(host, result.output);
  expectUnchanged(host);
  return result;
}

describe('set-secret.sh, setting a value', SUITE, () => {
  it('replaces the line of the name, keeps every other line and reports only name and length', async ({
    host,
  }) => {
    const result = await host.run(['backup', 'FLOVU_BACKUP_STORAGE'], 's3\n');
    expect(result.code, result.output).toBe(0);
    expect(result.output.trim()).toBe('FLOVU_BACKUP_STORAGE gesetzt (2 Zeichen)');
    const text = host.read('backup.env');
    expect(linesOf(text, 'FLOVU_BACKUP_STORAGE')).toEqual(['FLOVU_BACKUP_STORAGE=s3']);
    const others = (t) => t.split('\n').filter((line) => !line.startsWith('FLOVU_BACKUP_STORAGE='));
    expect(others(text)).toEqual(others(BACKUP_ENV));
    expect(host.read('app.env')).toBe(APP_ENV);
    expect(host.leftovers()).toEqual([]);
  });

  it('adds a name that is not in the file yet', async ({ host }) => {
    const value = `${MARKER}+/abc=`;
    const result = await host.run(['backup', 'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY'], `${value}\n`);
    expect(result.code, result.output).toBe(0);
    expect(result.output.trim()).toBe(
      `FLOVU_BACKUP_S3_SECRET_ACCESS_KEY gesetzt (${value.length} Zeichen)`,
    );
    expect(linesOf(host.read('backup.env'), 'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY')).toEqual([
      `FLOVU_BACKUP_S3_SECRET_ACCESS_KEY=${value}`,
    ]);
    expectNoLeak(host, result.output);
  });

  it.skipIf(process.platform === 'win32')(
    'leaves the file readable only for its owner',
    async ({ host }) => {
      await host.run(['app', 'FLOVU_ERROR_REPORT_MODE'], 'watcher\n');
      expect(statSync(join(host.secrets, 'app.env')).mode & 0o777).toBe(0o600);
    },
  );

  // Docker Compose lässt diese Zeichen in einer env_file unverändert (gemessen mit `docker compose config`).
  it.for([
    'Ab0._~:/?&=%+@,_-z',
    'status_only',
    'https://hc-ping.com/0f3c9a52-7d41-4e8b-9b2a-6c1e5d7f8a90/fail',
    'https://s3.gra.io.cloud.ovh.net',
    'wJalr+XUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    'flovu-backup-prod',
    'prod/sub_dir/',
  ])('writes the allowed value %s verbatim', async (value, { host }) => {
    const result = await host.run(['backup', 'FLOVU_BACKUP_S3_PREFIX'], `${value}\n`);
    expect(result.code, result.output).toBe(0);
    expect(linesOf(host.read('backup.env'), 'FLOVU_BACKUP_S3_PREFIX')).toEqual([
      `FLOVU_BACKUP_S3_PREFIX=${value}`,
    ]);
  });

  it.for([
    ['a Windows line ending', 's3\r\n'],
    ['a byte order mark', '﻿s3\n'],
    ['no line ending at all', 's3'],
    ['trailing empty lines', 's3\r\n\r\n\n'],
  ])('accepts %s', async ([, stdin], { host }) => {
    const result = await host.run(['backup', 'FLOVU_BACKUP_STORAGE'], stdin);
    expect(result.code, result.output).toBe(0);
    expect(linesOf(host.read('backup.env'), 'FLOVU_BACKUP_STORAGE')).toEqual([
      'FLOVU_BACKUP_STORAGE=s3',
    ]);
  });

  it.for([
    ['FLOVU_RETELL_API_KEYS', `key_${MARKER},key_${MARKER}_neu`],
    ['FLOVU_RETELL_ADMIN_API_KEY', `key_${MARKER}`],
    ['FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS', '6000'],
    ['FLOVU_RETELL_SOURCE_IPS', '192.0.2.10,198.51.100.0/24,2001:db8::/32'],
    // Zwei Schlüssel während eines Wechsels; zufällig erzeugte Schlüssel in base64url bestehen aus A-Z a-z 0-9 - _.
    ['FLOVU_SITE_KEYS', `site_${MARKER}_aB3-dE6_gH9-kL2_mN5,site_${MARKER}_neu_pQ8-rS1_tU4-vW7`],
  ])('writes %s verbatim and never prints its value', async ([name, value], { host }) => {
    const result = await host.run(['app', name], `${value}\n`);
    expect(result.code, result.output).toBe(0);
    expect(result.output.trim()).toBe(`${name} gesetzt (${value.length} Zeichen)`);
    expect(linesOf(host.read('app.env'), name)).toEqual([`${name}=${value}`]);
    expectNoLeak(host, result.output);
  });

  it('keeps a line with a byte grep would take for binary data', async ({ host }) => {
    const odd = Buffer.from('# fremde Zeile \xff mit \0 darin\n', 'latin1');
    host.write('backup.env', Buffer.concat([Buffer.from(BACKUP_ENV), odd]));
    const result = await host.run(['backup', 'FLOVU_BACKUP_STORAGE'], 's3\n');
    expect(result.code, result.output).toBe(0);
    const bytes = host.readBytes('backup.env');
    expect(bytes.includes(odd)).toBe(true);
    expect(linesOf(bytes.toString('latin1'), 'FLOVU_BACKUP_STORAGE')).toEqual([
      'FLOVU_BACKUP_STORAGE=s3',
    ]);
  });

  it('takes the lock in the secrets folder before writing', async ({ host }) => {
    const result = await host.run(['app', 'FLOVU_ERROR_REPORT_MODE'], 'watcher\n');
    expect(result.code, result.output).toBe(0);
    expect(host.calls()).toMatch(/^flock\|-n \d+$/m);
    expect(statSync(join(host.secrets, '.set-secret.lock')).isFile()).toBe(true);
  });
});

describe('set-secret.sh, names', SUITE, () => {
  it.for(
    BACKUP_NAMES.map((name) => ['backup', name]).concat(APP_NAMES.map((name) => ['app', name])),
  )('accepts %s %s', async ([file, name], { host }) => {
    const result = await host.run([file, name], 'x\n');
    expect(result.code, result.output).toBe(0);
    expect(linesOf(host.read(`${file}.env`), name)).toEqual([`${name}=x`]);
  });

  it.for([
    // Von prepare-server.sh erzeugt; ein Überschreiben trennte das Programm von der Datenbank.
    ['app', 'FLOVU_APP_PASSWORD'],
    ['backup', 'FLOVU_BACKUP_DB_PASSWORD'],
    ['backup', 'FLOVU_BACKUP_PROBE_PASSWORD'],
    ['backup', 'FLOVU_BACKUP_AGE_RECIPIENT'],
    ['backup', 'FLOVU_BACKUP_REGISTER_ALARM_MINUTES'],
    ['app', 'FLOVU_BACKUP_STORAGE'],
    ['backup', 'FLOVU_ERROR_REPORT_URL'],
    ['app', 'FLOVU_ERROR_REPORT_HOSTS'],
    ['backup', 'FLOVU_RETELL_API_KEYS'],
    ['backup', 'FLOVU_RETELL_SOURCE_IPS'],
    ['backup', 'FLOVU_VOICE_CREATE_ORDER_DEADLINE_MS'],
    ['backup', 'FLOVU_RETELL_ADMIN_API_KEY'],
    ['backup', 'FLOVU_SITE_KEYS'],
    ['app', 'FLOVU_SITE_KEY'],
    ['app', 'FLOVU_RETELL_API_KEY'],
    // Veröffentlichen ohne Befehl einzuschalten bleibt eine Änderung von Hand.
    ['app', 'FLOVU_VOICE_AUTO_PUBLISH'],
    ['backup', 'flovu_backup_storage'],
    ['backup', 'FLOVU_BACKUP_STORAGE=s3'],
    ['backup', ''],
    ['db', 'FLOVU_BACKUP_STORAGE'],
    ['../backup', 'FLOVU_BACKUP_STORAGE'],
    ['', 'FLOVU_BACKUP_STORAGE'],
  ])('refuses %s %s without changing anything', async (args, { host }) => {
    await expectRefused(host, args, `${MARKER}\n`);
  });
});

describe('set-secret.sh, values', SUITE, () => {
  it('refuses empty input', async ({ host }) => {
    const result = await expectRefused(host, ['backup', 'FLOVU_BACKUP_STORAGE'], '');
    expect(result.output).toContain('Kein Wert auf stdin angekommen');
  });

  it('refuses an empty first line', async ({ host }) => {
    await expectRefused(host, ['backup', 'FLOVU_BACKUP_STORAGE'], '\r\n');
  });

  it.for([
    ['a second line', `${MARKER}\nzweite\n`],
    ['a second line after an empty one', `${MARKER}\n\nzweite`],
    ['a second line after a Windows line ending', `${MARKER}\r\nzweite\r\n`],
  ])('refuses %s', async ([, stdin], { host }) => {
    await expectRefused(host, ['backup', 'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY'], stdin);
  });

  // Compose deutet `$…` und Anführungszeichen in einer env_file um; der Rest ist auf dem Weg riskant.
  it.for([
    '$HOME',
    '"q"',
    "'q'",
    '`q`',
    '\\',
    '#',
    ' ',
    '\t',
    ';',
    '|',
    '<',
    '>',
    '*',
    '!',
    '(',
    '[',
    '{',
    'ä',
    ' ',
  ])('refuses a value with %j', async (character, { host }) => {
    await expectRefused(
      host,
      ['backup', 'FLOVU_BACKUP_S3_SECRET_ACCESS_KEY'],
      `${MARKER}${character}x\n`,
    );
  });
});

describe('set-secret.sh, guards', SUITE, () => {
  it('refuses to run as root, so the file keeps its owner', async ({ host }) => {
    host.control('uid', '0\n');
    const result = await expectRefused(host, ['backup', 'FLOVU_BACKUP_STORAGE'], `${MARKER}\n`);
    expect(result.output).toMatch(/sudo/);
  });

  it('refuses while another run holds the lock', async ({ host }) => {
    host.control('flock-held');
    await expectRefused(host, ['backup', 'FLOVU_BACKUP_STORAGE'], `${MARKER}\n`);
  });

  it('refuses when the target file cannot be read, leaving no temporary file', async ({ host }) => {
    host.control('grep-fails');
    await expectRefused(host, ['backup', 'FLOVU_BACKUP_STORAGE'], `${MARKER}\n`);
  });

  it('refuses when the target file is missing', async ({ host }) => {
    host.remove('app.env');
    const result = await host.run(['app', 'FLOVU_ERROR_REPORT_MODE'], `${MARKER}\n`);
    expect(result.code).not.toBe(0);
    expectNoLeak(host, result.output);
    expect(host.read('backup.env')).toBe(BACKUP_ENV);
  });

  it('refuses a relative secrets folder', async ({ host }) => {
    const result = await host.run(['backup', 'FLOVU_BACKUP_STORAGE'], `${MARKER}\n`, {
      FLOVU_SECRETS_DIR: 'secrets',
    });
    expect(result.code).not.toBe(0);
    expectNoLeak(host, result.output);
    expectUnchanged(host);
  });
});
