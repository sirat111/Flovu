import { describe, expect, it } from 'vitest';
import {
  assertNoLegacyEnv,
  findLegacyEnvNames,
  LEGACY_ENV_NAMES,
  LegacyEnvError,
} from '../src/legacy-env.js';

// Startsperre gegen die alten Einstellungsnamen (ADR 0063): ein alter Name in der Umgebung bricht den
// Start ab, die Meldung nennt nur Namen. Eine feste Liste, kein Präfix-Abgleich.

const VALUE_MARKER = 'value-marker-5d1c9e';

function messageOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    if (error instanceof Error) return error.message;
    throw error;
  }
  throw new Error('expected the guard to throw');
}

describe('legacy environment names', () => {
  it('accepts an environment with only the new names', () => {
    expect(() => {
      assertNoLegacyEnv({ FLOVU_HOST: '127.0.0.1', FLOVU_PORT: '3000', PATH: '/usr/bin' });
    }).not.toThrow();
  });

  it('refuses an old name and names it with its new name, never with its value', () => {
    const run = (): void => {
      assertNoLegacyEnv({ FLUVO_APP_PASSWORD: VALUE_MARKER });
    };
    expect(run).toThrow(LegacyEnvError);
    const message = messageOf(run);
    expect(message).toContain('FLUVO_APP_PASSWORD');
    expect(message).toContain('FLOVU_APP_PASSWORD');
    expect(message).toContain('pnpm env:rename');
    expect(message).not.toContain(VALUE_MARKER);
  });

  it('counts an old name that is set to the empty string', () => {
    expect(findLegacyEnvNames({ FLUVO_TRANSPORT: '' })).toEqual(['FLUVO_TRANSPORT']);
  });

  it('lists every old name it finds, sorted', () => {
    expect(
      findLegacyEnvNames({
        FLUVO_TRANSPORT: 'proxy',
        FLOVU_HOST: '0.0.0.0',
        FLUVO_BACKUP_DIR: '/backups',
        FLUVO_HSTS_SECONDS: '86400',
      }),
    ).toEqual(['FLUVO_BACKUP_DIR', 'FLUVO_HSTS_SECONDS', 'FLUVO_TRANSPORT']);
  });

  it('ignores names that are not on the list, also with the old prefix', () => {
    // FLUVO_BUSINESS_BRAIN steuert nur den Sitzungs-Hook der Entwicklung und darf keinen Start stoppen.
    expect(findLegacyEnvNames({ FLUVO_BUSINESS_BRAIN: 'C:/vault', FLUVO_UNRELATED: 'x' })).toEqual(
      [],
    );
  });

  it('ignores an old name whose value is undefined', () => {
    expect(findLegacyEnvNames({ FLUVO_PORT: undefined })).toEqual([]);
  });

  it('holds each old name once, all with the old prefix', () => {
    expect(new Set(LEGACY_ENV_NAMES).size).toBe(LEGACY_ENV_NAMES.length);
    for (const name of LEGACY_ENV_NAMES) expect(name).toMatch(/^FLUVO_[A-Z0-9_]+$/);
    expect(LEGACY_ENV_NAMES).not.toContain('FLUVO_BUSINESS_BRAIN');
  });
});
