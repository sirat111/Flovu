import { describe, expect, it } from 'vitest';
// Woher die DB-Tests ihre Zugangsdaten nehmen: aus der Umgebungsdatei oder — nur mit dem Kennzeichen
// eines Werkzeugs, das eine eigene Datenbank startet — aus einer vollständig gesetzten Umgebung. Reine
// Funktion → Unit-Test. Standardwerte werden nie still benutzt.
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
  REQUIRED_TEST_ENV,
  checkLoadedTestEnv,
  resolveTestEnvSource,
} from './helpers/test-env-source.js';

const SECRET_APP = 'erfunden-app-geheimnis-7f3a';
const SECRET_MIGRATOR = 'erfunden-migrator-geheimnis-91c2';

const complete = (): Record<string, string> => ({
  PGHOST: '127.0.0.1',
  PGPORT: '55432',
  PGDATABASE: 'fluvo_throwaway_test',
  FLOVU_APP_USER: 'fluvo_app',
  FLOVU_APP_PASSWORD: SECRET_APP,
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_MIGRATOR_PASSWORD: SECRET_MIGRATOR,
  FLOVU_BACKUP_USER: 'fluvo_backup',
  FLOVU_BACKUP_PASSWORD: 'erfunden-backup-geheimnis-5e0d',
  FLOVU_OPERATOR_USER: 'fluvo_operator',
  FLOVU_OPERATOR_PASSWORD: 'erfunden-betreiber-geheimnis-2c6a',
});

const flagged = (env: Record<string, string | undefined>): Record<string, string | undefined> => ({
  ...env,
  [ENV_SOURCE_FLAG]: ENV_SOURCE_FLAG_VALUE,
});

describe('resolveTestEnvSource', () => {
  it('names exactly the eleven connection values the database tests need', () => {
    expect([...REQUIRED_TEST_ENV].sort()).toEqual(
      [
        'PGHOST',
        'PGPORT',
        'PGDATABASE',
        'FLOVU_APP_USER',
        'FLOVU_APP_PASSWORD',
        'FLOVU_MIGRATOR_USER',
        'FLOVU_MIGRATOR_PASSWORD',
        'FLOVU_BACKUP_USER',
        'FLOVU_BACKUP_PASSWORD',
        // Rolle des Betreiber-Bereichs (ADR 0069 A); ihre Tests melden sich mit ihr an.
        'FLOVU_OPERATOR_USER',
        'FLOVU_OPERATOR_PASSWORD',
      ].sort(),
    );
  });

  it('loads the environment file when it exists', () => {
    expect(resolveTestEnvSource({}, true)).toEqual({ kind: 'file' });
  });

  it('loads the environment file when it exists, even if the environment is complete', () => {
    expect(resolveTestEnvSource(complete(), true)).toEqual({ kind: 'file' });
  });

  // Geerbte Entwicklungswerte allein dürfen nie genügen: Der Lauf baut die Datenbank neu auf.
  it('refuses a complete environment when the file is missing and the flag is not set', () => {
    const result = resolveTestEnvSource(complete(), false);
    expect(result.kind).toBe('no-source');
    if (result.kind !== 'no-source') return;
    expect(result.message).toContain('.env.example');
    expect(result.message).toContain('check:throwaway');
    expect(result.message).not.toContain(SECRET_APP);
  });

  it('refuses each missing value by name when the file is missing', () => {
    for (const name of REQUIRED_TEST_ENV) {
      const env: Record<string, string | undefined> = flagged(complete());
      delete env[name];
      const result = resolveTestEnvSource(env, false);
      expect(result.kind).toBe('missing');
      if (result.kind !== 'missing') continue;
      expect(result.missing).toEqual([name]);
      expect(result.message).toContain(name);
    }
  });

  it('treats an empty value like a missing one', () => {
    const result = resolveTestEnvSource(flagged({ ...complete(), FLOVU_APP_PASSWORD: '' }), false);
    expect(result).toMatchObject({ kind: 'missing', missing: ['FLOVU_APP_PASSWORD'] });
  });

  it('treats a value of only spaces like a missing one', () => {
    const result = resolveTestEnvSource(flagged({ ...complete(), PGHOST: '   ' }), false);
    expect(result).toMatchObject({ kind: 'missing', missing: ['PGHOST'] });
  });

  it('lists every missing value at once', () => {
    const result = resolveTestEnvSource(
      flagged({ ...complete(), PGPORT: undefined, FLOVU_MIGRATOR_USER: '' }),
      false,
    );
    expect(result.kind).toBe('missing');
    if (result.kind !== 'missing') return;
    expect([...result.missing].sort()).toEqual(['FLOVU_MIGRATOR_USER', 'PGPORT']);
  });

  it('never puts a set value into the message, only names', () => {
    const result = resolveTestEnvSource(flagged({ ...complete(), PGDATABASE: undefined }), false);
    expect(result.kind).toBe('missing');
    if (result.kind !== 'missing') return;
    expect(result.message).not.toContain(SECRET_APP);
    expect(result.message).not.toContain(SECRET_MIGRATOR);
    expect(result.message).not.toContain('55432');
  });

  it('does not fall back to defaults when only the test flag is set', () => {
    const result = resolveTestEnvSource({ VITEST: 'true', NODE_ENV: 'test' }, false);
    expect(result.kind).toBe('no-source');
  });
});

describe('checkLoadedTestEnv', () => {
  it('accepts an environment file that sets all eleven values', () => {
    expect(checkLoadedTestEnv(complete())).toEqual({ ok: true });
  });

  it('refuses a file that leaves values out, by name and without values', () => {
    const result = checkLoadedTestEnv({
      ...complete(),
      PGPORT: undefined,
      FLOVU_APP_PASSWORD: ' ',
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect([...result.missing].sort()).toEqual(['FLOVU_APP_PASSWORD', 'PGPORT']);
    expect(result.message).toContain('PGPORT');
    expect(result.message).not.toContain(SECRET_MIGRATOR);
  });
});
