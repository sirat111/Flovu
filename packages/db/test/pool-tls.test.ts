import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { poolOptions, resolvePoolConfig } from '../src/pool.js';

// TLS des Laufzeit-Pools (Q32). `off` heißt ausdrücklich `ssl: false`: ohne Angabe läse node-pg
// `PGSSLMODE` aus der Umgebung und entschiede selbst. `verify-full` prüft Zertifikat und Rechnernamen
// gegen die genannte Stelle. Eine fehlende oder unlesbare Zertifikatsdatei verweigert den Start; die
// Meldung nennt nur den Variablennamen, nie den Pfad. Erfundene Zugangsdaten und Zertifikatsinhalt.

const PROD = {
  PGHOST: 'db.example.invalid',
  PGPORT: '5432',
  PGDATABASE: 'fluvo',
  FLOVU_APP_USER: 'fluvo_app',
  FLOVU_APP_PASSWORD: 'erfundenes-passwort',
};
const CA_CONTENT = 'erfundene-zertifizierungsstelle\n';

let dir: string;
let caFile: string;
let missingFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fluvo-pool-tls-'));
  caFile = join(dir, 'ca-erfunden.pem');
  writeFileSync(caFile, CA_CONTENT);
  missingFile = join(dir, 'fehlt-erfunden.pem');
  mkdirSync(join(dir, 'ordner-statt-datei'));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('expected the call to throw');
}

describe('poolOptions: TLS', () => {
  it('connects without TLS by default, explicitly', () => {
    expect(poolOptions(resolvePoolConfig(PROD)).ssl).toBe(false);
    expect(poolOptions(resolvePoolConfig({ VITEST: 'true' })).ssl).toBe(false);
  });

  // node-pg wertet PGSSLMODE aus, wenn `ssl` fehlt; die Einstellung von fluvo muss gewinnen.
  it('stays without TLS when only PGSSLMODE says otherwise', () => {
    const options = poolOptions(resolvePoolConfig({ ...PROD, PGSSLMODE: 'require' }));
    expect(options.ssl).toBe(false);
  });

  it('connects without TLS when set to off', () => {
    expect(poolOptions(resolvePoolConfig({ ...PROD, FLOVU_PG_TLS: 'off' })).ssl).toBe(false);
  });

  it('verifies certificate and host name against the named authority with verify-full', () => {
    const options = poolOptions(
      resolvePoolConfig({ ...PROD, FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: caFile }),
    );
    expect(options.ssl).toEqual({ ca: CA_CONTENT, rejectUnauthorized: true });
  });
});

describe('resolvePoolConfig: TLS refused at start', () => {
  it('refuses an unknown mode and names only the variable', () => {
    const message = messageOf(() =>
      resolvePoolConfig({ ...PROD, FLOVU_PG_TLS: 'verify-ca-erfunden' }),
    );
    expect(message).toContain('FLOVU_PG_TLS');
    expect(message).not.toContain('verify-ca-erfunden');
  });

  it('refuses verify-full without a certificate file', () => {
    const message = messageOf(() => resolvePoolConfig({ ...PROD, FLOVU_PG_TLS: 'verify-full' }));
    expect(message).toContain('FLOVU_PG_TLS_CA_FILE');
  });

  it('refuses a certificate file that cannot be read, without naming its path', () => {
    for (const file of [missingFile, join(dir, 'ordner-statt-datei')]) {
      const message = messageOf(() =>
        resolvePoolConfig({ ...PROD, FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: file }),
      );
      expect(message).toContain('FLOVU_PG_TLS_CA_FILE');
      expect(message).not.toContain(file);
      expect(message).not.toContain('erfunden');
    }
  });

  it('refuses a certificate file when TLS is off', () => {
    const message = messageOf(() => resolvePoolConfig({ ...PROD, FLOVU_PG_TLS_CA_FILE: caFile }));
    expect(message).toContain('FLOVU_PG_TLS_CA_FILE');
    expect(message).not.toContain(caFile);
  });
});
