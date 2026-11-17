import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig, type BackupConfig } from '../src/config.ts';
import { probeClientConfig } from '../src/database/probe.ts';
import { sourceClientConfig } from '../src/database/source.ts';
import { pgDumpCommand, pgRestoreCommand } from '../src/pipeline.ts';

// TLS zur Datenbank der Anwendung (Q32), dieselbe Einstellung wie für das Programm: `off` heißt
// ausdrücklich ohne TLS — für node-pg `ssl: false`, für pg_dump `PGSSLMODE=disable`; sonst entschieden
// Treiber und Werkzeug selbst nach der Umgebung. `verify-full` prüft Zertifikat und Rechnernamen gegen
// die genannte Stelle. Die Wegwerf-Probe liegt immer im eigenen Proben-Netz und spricht nie TLS,
// gleich was für die Quelle gilt. Probleme nennen nur Variablennamen, nie Pfade. Erfundene Werte.

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const RECIPIENT = `age1${(BECH32 + BECH32).slice(0, 58)}`;

type Env = Record<string, string | undefined>;

const LOCAL_ONLY: Env = {
  FLOVU_BACKUP_DB_HOST: 'db',
  FLOVU_BACKUP_DB_NAME: 'fluvo',
  FLOVU_BACKUP_DB_PASSWORD: 'example-db-pw',
  FLOVU_BACKUP_PROBE_HOST: 'backup-probe',
  FLOVU_BACKUP_PROBE_PASSWORD: 'example-probe-pw',
  FLOVU_BACKUP_AGE_RECIPIENT: RECIPIENT,
  FLOVU_BACKUP_STORAGE: 'local-only',
};
const CA_CONTENT = 'erfundene-zertifizierungsstelle\n';

let dir: string;
let caFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fluvo-backup-tls-'));
  caFile = join(dir, 'ca-erfunden.pem');
  writeFileSync(caFile, CA_CONTENT);
  mkdirSync(join(dir, 'ordner-statt-datei'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function configOf(env: Env): BackupConfig {
  const result = loadConfig(env);
  if (!result.ok) throw new Error(`expected a valid config, got: ${result.problems.join(' | ')}`);
  return result.config;
}

function problemsOf(env: Env): string[] {
  const result = loadConfig(env);
  if (result.ok) throw new Error('expected config problems, got a valid config');
  return result.problems;
}

/** Ein Problem nennt die Variable als ganzes Wort (FLOVU_PG_TLS ist nicht FLOVU_PG_TLS_CA_FILE). */
function mentions(problems: readonly string[], name: string): boolean {
  const word = new RegExp(`(?<![A-Z0-9_])${name}(?![A-Z0-9_])`);
  return problems.some((p) => word.test(p));
}

const verifyFull = (): Env => ({
  ...LOCAL_ONLY,
  FLOVU_PG_TLS: 'verify-full',
  FLOVU_PG_TLS_CA_FILE: caFile,
});

describe('loadConfig: TLS to the source', () => {
  it('refuses an unknown mode and names only the variable', () => {
    const problems = problemsOf({ ...LOCAL_ONLY, FLOVU_PG_TLS: 'verify-ca-erfunden' });
    expect(mentions(problems, 'FLOVU_PG_TLS')).toBe(true);
    expect(problems.join(' | ')).not.toContain('verify-ca-erfunden');
  });

  it('refuses verify-full without a certificate file', () => {
    const problems = problemsOf({ ...LOCAL_ONLY, FLOVU_PG_TLS: 'verify-full' });
    expect(mentions(problems, 'FLOVU_PG_TLS_CA_FILE')).toBe(true);
  });

  it('refuses a certificate file that cannot be read, without naming its path', () => {
    for (const file of [join(dir, 'fehlt.pem'), join(dir, 'ordner-statt-datei')]) {
      const problems = problemsOf({ ...verifyFull(), FLOVU_PG_TLS_CA_FILE: file });
      expect(mentions(problems, 'FLOVU_PG_TLS_CA_FILE')).toBe(true);
      expect(problems.join(' | ')).not.toContain(file);
    }
  });

  it('refuses a certificate file when TLS is off', () => {
    const problems = problemsOf({ ...LOCAL_ONLY, FLOVU_PG_TLS_CA_FILE: caFile });
    expect(mentions(problems, 'FLOVU_PG_TLS_CA_FILE')).toBe(true);
    expect(problems.join(' | ')).not.toContain(caFile);
  });
});

describe('pg_dump of the source', () => {
  it('runs without TLS by default, explicitly', () => {
    const env = pgDumpCommand(configOf(LOCAL_ONLY).source).env;
    expect(env.PGSSLMODE).toBe('disable');
    expect(env).not.toHaveProperty('PGSSLROOTCERT');
  });

  it('verifies the server against the named authority with verify-full', () => {
    const env = pgDumpCommand(configOf(verifyFull()).source).env;
    expect(env.PGSSLMODE).toBe('verify-full');
    expect(env.PGSSLROOTCERT).toBe(caFile);
  });
});

describe('node-pg connection to the source', () => {
  it('connects without TLS by default, explicitly', () => {
    const options = sourceClientConfig(configOf(LOCAL_ONLY).source);
    expect(options).toMatchObject({ host: 'db', database: 'fluvo', user: 'fluvo_backup' });
    expect(options.ssl).toBe(false);
  });

  it('verifies certificate and host name against the named authority with verify-full', () => {
    const options = sourceClientConfig(configOf(verifyFull()).source);
    expect(options.ssl).toEqual({ ca: CA_CONTENT, rejectUnauthorized: true });
  });
});

describe('the probe never speaks TLS', () => {
  it('restores into the probe without TLS, even when the source uses verify-full', () => {
    for (const env of [LOCAL_ONLY, verifyFull()]) {
      const command = pgRestoreCommand(configOf(env).probe);
      expect(command.env.PGSSLMODE).toBe('disable');
      expect(command.env).not.toHaveProperty('PGSSLROOTCERT');
    }
  });

  it('connects to the probe without TLS, even when the source uses verify-full', () => {
    for (const env of [LOCAL_ONLY, verifyFull()]) {
      const options = probeClientConfig(configOf(env).probe, 'postgres');
      expect(options).toMatchObject({ host: 'backup-probe', database: 'postgres' });
      expect(options.ssl).toBe(false);
    }
  });
});
