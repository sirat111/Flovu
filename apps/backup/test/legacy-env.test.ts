import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { findLegacyEnvNames } from '../src/legacy-env.ts';

// Startsperre des Sicherungs-Containers (ADR 0063): ein alter Einstellungsname verhindert den Start,
// auch wenn alle neuen Namen stimmen — sonst liefen Fristen, Sperre und Zeitplan still mit Vorgaben.
// Der Container darf kein Repo-Paket importieren (ADR 0062 D4) und hat deshalb eine eigene Liste; dass
// sie mit der Liste in packages/schemas übereinstimmt, prüft tools/legacy-env.

const BECH32 = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
const RECIPIENT = `age1${(BECH32 + BECH32).slice(0, 58)}`;
const VALUE_MARKER = 'value-marker-a83e01';

const LOCAL_ONLY: Record<string, string> = {
  FLOVU_BACKUP_DB_HOST: 'db',
  FLOVU_BACKUP_DB_NAME: 'fluvo',
  FLOVU_BACKUP_DB_PASSWORD: 'example-db-pw',
  FLOVU_BACKUP_PROBE_HOST: 'backup-probe-db',
  FLOVU_BACKUP_PROBE_PASSWORD: 'example-probe-pw',
  FLOVU_BACKUP_AGE_RECIPIENT: RECIPIENT,
  FLOVU_BACKUP_STORAGE: 'local-only',
};

describe('backup container: legacy environment names', () => {
  it('starts with only the new names', () => {
    expect(loadConfig(LOCAL_ONLY).ok).toBe(true);
  });

  it('refuses to start when an old name is set, naming it without its value', () => {
    const result = loadConfig({ ...LOCAL_ONLY, FLUVO_BACKUP_KEEP_DAYS: VALUE_MARKER });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const text = result.problems.join(' | ');
    expect(text).toContain('FLUVO_BACKUP_KEEP_DAYS');
    expect(text).toContain('FLOVU_BACKUP_KEEP_DAYS');
    expect(text).not.toContain(VALUE_MARKER);
  });

  it('refuses an old name of another part of the system as well', () => {
    expect(loadConfig({ ...LOCAL_ONLY, FLUVO_TRANSPORT: 'proxy' }).ok).toBe(false);
  });

  it('ignores the development-only session hook setting', () => {
    expect(findLegacyEnvNames({ FLUVO_BUSINESS_BRAIN: 'C:/vault' })).toEqual([]);
    expect(loadConfig({ ...LOCAL_ONLY, FLUVO_BUSINESS_BRAIN: 'C:/vault' }).ok).toBe(true);
  });
});
