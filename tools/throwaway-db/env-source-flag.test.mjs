import { describe, expect, it } from 'vitest';
import {
  ENV_SOURCE_FLAG as DB_TEST_FLAG,
  ENV_SOURCE_FLAG_VALUE as DB_TEST_FLAG_VALUE,
  resolveTestEnvSource,
} from '../../packages/db/test/helpers/test-env-source.ts';
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
  THROWAWAY_DATABASE,
  checkChainEnv,
} from './throwaway-db.mjs';

// Das Werkzeug läuft ohne TypeScript-Übersetzung und führt das Kennzeichen deshalb selbst; es muss
// genau das sein, auf das die DB-Tests hören — sonst lüden sie trotzdem eine vorhandene Umgebungsdatei.

const CREDENTIALS = {
  superuserPassword: 'aa11aa11aa11aa11aa11aa11aa11aa11',
  appPassword: 'bb22bb22bb22bb22bb22bb22bb22bb22',
  migratorPassword: 'cc33cc33cc33cc33cc33cc33cc33cc33',
  backupPassword: 'dd44dd44dd44dd44dd44dd44dd44dd44',
  operatorPassword: 'ee55ee55ee55ee55ee55ee55ee55ee55',
};

describe('environment source flag', () => {
  it('is the flag the database tests listen to', () => {
    expect(ENV_SOURCE_FLAG).toBe(DB_TEST_FLAG);
    expect(ENV_SOURCE_FLAG_VALUE).toBe(DB_TEST_FLAG_VALUE);
  });

  it('makes the database tests ignore an existing environment file', () => {
    const env = checkChainEnv(
      { PATH: '/erfunden/bin' },
      { port: 55001, credentials: CREDENTIALS, database: THROWAWAY_DATABASE },
    );
    expect(resolveTestEnvSource(env, true)).toEqual({ kind: 'environment' });
  });
});
