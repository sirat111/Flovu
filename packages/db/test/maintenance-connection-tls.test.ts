import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { MaintenanceSetupError, maintenanceConnectionConfig } from '@fluvo/db/maintenance';

// Die Betreiber-Skripte verbinden sich als Migrator-Rolle; auf dem Server laufen sie im Betreiber-
// Container und erreichen dieselbe Datenbank wie das Programm. Für sie gilt dieselbe TLS-Einstellung
// (Q32): `off` ausdrücklich ohne TLS, `verify-full` mit Prüfung gegen die genannte Stelle. Erfundene
// Zugangsdaten und Zertifikatsinhalt.

const ENV = {
  PGHOST: 'localhost',
  PGPORT: '5433',
  PGDATABASE: 'fluvo_beispiel',
  FLUVO_MIGRATOR_USER: 'fluvo_migrator',
  FLUVO_MIGRATOR_PASSWORD: 'nur-ein-beispiel',
};
const CA_CONTENT = 'erfundene-zertifizierungsstelle\n';

let dir: string;
let caFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fluvo-maintenance-tls-'));
  caFile = join(dir, 'ca-erfunden.pem');
  writeFileSync(caFile, CA_CONTENT);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('maintenanceConnectionConfig: TLS', () => {
  it('connects without TLS by default, explicitly, whatever PGSSLMODE says', () => {
    expect(maintenanceConnectionConfig(ENV).ssl).toBe(false);
    expect(maintenanceConnectionConfig({ ...ENV, PGSSLMODE: 'require' }).ssl).toBe(false);
  });

  it('verifies certificate and host name against the named authority with verify-full', () => {
    const config = maintenanceConnectionConfig({
      ...ENV,
      FLUVO_PG_TLS: 'verify-full',
      FLUVO_PG_TLS_CA_FILE: caFile,
    });
    expect(config.ssl).toEqual({ ca: CA_CONTENT, rejectUnauthorized: true });
  });

  it('refuses an unreadable certificate file as a setup error without its path', () => {
    const missing = join(dir, 'fehlt.pem');
    let caught: unknown;
    try {
      maintenanceConnectionConfig({
        ...ENV,
        FLUVO_PG_TLS: 'verify-full',
        FLUVO_PG_TLS_CA_FILE: missing,
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MaintenanceSetupError);
    const message = caught instanceof Error ? caught.message : '';
    expect(message).toContain('FLUVO_PG_TLS_CA_FILE');
    expect(message).not.toContain(missing);
  });
});
