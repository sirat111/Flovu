import { describe, expect, it } from 'vitest';
// Das ausdrückliche Kennzeichen, mit dem ein Werkzeug mit eigener Datenbank (`pnpm check:throwaway`)
// die Umgebung zur einzigen Quelle macht: Eine Umgebungsdatei im Wurzelordner wird dann nicht geladen,
// sonst kämen fremde Werte (etwa COMPOSE_PROJECT_NAME oder PG*) aus ihr in den Lauf.
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
  REQUIRED_TEST_ENV,
  resolveTestEnvSource,
} from './helpers/test-env-source.js';

const SECRET_APP = 'erfunden-app-geheimnis-4d2e';

const complete = (): Record<string, string> => ({
  PGHOST: '127.0.0.1',
  PGPORT: '55432',
  PGDATABASE: 'fluvo_throwaway_test',
  FLUVO_APP_USER: 'fluvo_app',
  FLUVO_APP_PASSWORD: SECRET_APP,
  FLUVO_MIGRATOR_USER: 'fluvo_migrator',
  FLUVO_MIGRATOR_PASSWORD: 'erfunden-migrator-geheimnis-8b1f',
  FLUVO_BACKUP_USER: 'fluvo_backup',
  FLUVO_BACKUP_PASSWORD: 'erfunden-backup-geheimnis-5e0d',
});

const flagged = (env: Record<string, string | undefined>): Record<string, string | undefined> => ({
  ...env,
  [ENV_SOURCE_FLAG]: ENV_SOURCE_FLAG_VALUE,
});

describe('resolveTestEnvSource with the environment flag', () => {
  it('is a dedicated flag, not one of the connection values', () => {
    expect(REQUIRED_TEST_ENV).not.toContain(ENV_SOURCE_FLAG);
  });

  it('uses the environment even though the environment file exists', () => {
    expect(resolveTestEnvSource(flagged(complete()), true)).toEqual({ kind: 'environment' });
  });

  it('uses the environment when the file is missing', () => {
    expect(resolveTestEnvSource(flagged(complete()), false)).toEqual({ kind: 'environment' });
  });

  it('refuses an incomplete environment and never falls back to the existing file', () => {
    const result = resolveTestEnvSource(flagged({ ...complete(), PGPORT: undefined }), true);
    expect(result).toMatchObject({ kind: 'missing', missing: ['PGPORT'] });
    if (result.kind !== 'missing') return;
    expect(result.message).toContain(ENV_SOURCE_FLAG);
    expect(result.message).not.toContain(SECRET_APP);
  });

  it('refuses an unknown flag value instead of guessing a source', () => {
    const result = resolveTestEnvSource({ ...complete(), [ENV_SOURCE_FLAG]: 'file' }, true);
    expect(result.kind).toBe('invalid');
    if (result.kind !== 'invalid') return;
    expect(result.message).toContain(ENV_SOURCE_FLAG);
  });

  it('refuses an empty flag instead of treating it as unset', () => {
    for (const value of ['', '  ']) {
      const result = resolveTestEnvSource({ ...complete(), [ENV_SOURCE_FLAG]: value }, true);
      expect(result.kind).toBe('invalid');
    }
  });
});
