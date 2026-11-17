import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MaintenanceSetupError, migrationConnectionConfig } from '@fluvo/db/maintenance';

// Verbindung des Umbau-Läufers (Migrationen auf dem Server) als Migrator-Rolle, rein aus der Umgebung.
// Eigene Fristen: Eine Sperre soll nach wenigen Sekunden laut scheitern, statt den laufenden Betrieb
// hinter dem Umbau warten zu lassen (Q66); ein einzelner Umbau-Schritt darf dagegen lange dauern.
// Dieselbe TLS-Einstellung wie alle Wege zur Datenbank (Q32). Meldungen nennen nur Variablennamen.
// Erfundene Zugangsdaten und Zertifikatsinhalt.

const ENV = {
  PGHOST: 'db',
  PGPORT: '5432',
  PGDATABASE: 'fluvo',
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_MIGRATOR_PASSWORD: 'nur-ein-beispiel',
};
const CA_CONTENT = 'erfundene-zertifizierungsstelle\n';

let dir: string;
let caFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fluvo-migration-connection-'));
  caFile = join(dir, 'ca-erfunden.pem');
  writeFileSync(caFile, CA_CONTENT);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function errorOf(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

function messageOf(fn: () => unknown): string {
  const error = errorOf(fn);
  return error instanceof Error ? error.message : String(error);
}

describe('migrationConnectionConfig', () => {
  it('reads host, port, database and the migrator role', () => {
    expect(migrationConnectionConfig(ENV)).toMatchObject({
      host: 'db',
      port: 5432,
      database: 'fluvo',
      user: 'fluvo_migrator',
      password: 'nur-ein-beispiel',
    });
  });

  it('waits at most five seconds for a lock and lets a step run for fifteen minutes by default', () => {
    expect(migrationConnectionConfig(ENV).options).toBe(
      '-c lock_timeout=5000 -c statement_timeout=900000',
    );
  });

  // Die Fristen des Laufzeit-Pools gelten für den Umbau nicht: 15 Sekunden je Schritt wären zu kurz.
  it('takes its own limits, not those of the runtime pool', () => {
    const config = migrationConnectionConfig({
      ...ENV,
      FLOVU_LOCK_TIMEOUT_MS: '111',
      FLOVU_STATEMENT_TIMEOUT_MS: '222',
      FLOVU_MIGRATE_LOCK_TIMEOUT_MS: '2500',
      FLOVU_MIGRATE_STATEMENT_TIMEOUT_MS: '60000',
    });
    expect(config.options).toBe('-c lock_timeout=2500 -c statement_timeout=60000');
  });

  // 0 hieße in PostgreSQL „kein Limit“ — das Gegenteil der Absicht.
  it.each(['0', '-1', '1.5', 'fuenf'])(
    'refuses the limit %s and names only the variable',
    (raw) => {
      for (const name of ['FLOVU_MIGRATE_LOCK_TIMEOUT_MS', 'FLOVU_MIGRATE_STATEMENT_TIMEOUT_MS']) {
        const message = messageOf(() => migrationConnectionConfig({ ...ENV, [name]: raw }));
        expect(message).toContain(name);
      }
    },
  );

  it('fails as a setup error with the missing names but without any value', () => {
    const error = errorOf(() =>
      migrationConnectionConfig({ PGHOST: 'db', FLOVU_MIGRATOR_PASSWORD: 'geheim-beispiel' }),
    );
    expect(error).toBeInstanceOf(MaintenanceSetupError);
    const message = error instanceof Error ? error.message : '';
    expect(message).toContain('PGPORT');
    expect(message).toContain('PGDATABASE');
    expect(message).toContain('FLOVU_MIGRATOR_USER');
    expect(message).not.toContain('geheim-beispiel');
  });

  // Ein leeres Passwort ließe pg still auf PGPASSWORD oder ~/.pgpass ausweichen.
  it('rejects an empty migrator password', () => {
    expect(
      messageOf(() => migrationConnectionConfig({ ...ENV, FLOVU_MIGRATOR_PASSWORD: '' })),
    ).toContain('FLOVU_MIGRATOR_PASSWORD');
  });
});

describe('migrationConnectionConfig: TLS', () => {
  it('connects without TLS by default, explicitly, whatever PGSSLMODE says', () => {
    expect(migrationConnectionConfig(ENV).ssl).toBe(false);
    expect(migrationConnectionConfig({ ...ENV, PGSSLMODE: 'require' }).ssl).toBe(false);
  });

  it('verifies certificate and host name against the named authority with verify-full', () => {
    const config = migrationConnectionConfig({
      ...ENV,
      FLOVU_PG_TLS: 'verify-full',
      FLOVU_PG_TLS_CA_FILE: caFile,
    });
    expect(config.ssl).toEqual({ ca: CA_CONTENT, rejectUnauthorized: true });
  });

  it('refuses an unknown mode, a missing or an unreadable certificate file by name only', () => {
    const missing = join(dir, 'fehlt.pem');
    const cases = [
      { env: { ...ENV, FLOVU_PG_TLS: 'require' }, name: 'FLOVU_PG_TLS' },
      { env: { ...ENV, FLOVU_PG_TLS: 'verify-full' }, name: 'FLOVU_PG_TLS_CA_FILE' },
      {
        env: { ...ENV, FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: missing },
        name: 'FLOVU_PG_TLS_CA_FILE',
      },
    ];
    for (const { env, name } of cases) {
      const error = errorOf(() => migrationConnectionConfig(env));
      expect(error).toBeInstanceOf(MaintenanceSetupError);
      const message = error instanceof Error ? error.message : '';
      expect(message).toContain(name);
      expect(message).not.toContain(missing);
    }
  });
});
