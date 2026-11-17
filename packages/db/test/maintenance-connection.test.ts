import { DatabaseError } from 'pg';
import { describe, expect, it } from 'vitest';
import {
  isDatabaseRejection,
  MaintenanceSetupError,
  maintenanceConnectionConfig,
  safeFailureSummary,
} from '@fluvo/db/maintenance';

// Zugangsdaten des Wartungseingangs (Migrator-Rolle) aus der Umgebung. Ohne Datenbank pruefbar; die
// Meldung nennt fehlende Namen, nie Werte. Erfundene Werte.

const ENV = {
  PGHOST: 'localhost',
  PGPORT: '5433',
  PGDATABASE: 'fluvo_beispiel',
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_MIGRATOR_PASSWORD: 'nur-ein-beispiel',
  FLOVU_APP_USER: 'fluvo_app',
};

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : '';
  }
  return '';
}

describe('maintenanceConnectionConfig', () => {
  it('reads host, port, database and the migrator role', () => {
    expect(maintenanceConnectionConfig(ENV)).toMatchObject({
      host: 'localhost',
      port: 5433,
      database: 'fluvo_beispiel',
      user: 'fluvo_migrator',
      password: 'nur-ein-beispiel',
    });
  });

  // Wie der Laufzeit-Pool: eine Sperre oder Abfrage bricht nach wenigen Sekunden laut ab.
  it('sets lock and statement timeouts on the connection', () => {
    const config = maintenanceConnectionConfig(ENV);
    expect(config.options).toBe('-c lock_timeout=5000 -c statement_timeout=15000');
    expect(config.query_timeout).toBe(20000);
    const tuned = maintenanceConnectionConfig({
      ...ENV,
      FLOVU_LOCK_TIMEOUT_MS: '1000',
      FLOVU_STATEMENT_TIMEOUT_MS: '3000',
    });
    expect(tuned.options).toBe('-c lock_timeout=1000 -c statement_timeout=3000');
  });

  it('fails loudly with the missing names but without any value', () => {
    let caught: unknown;
    try {
      maintenanceConnectionConfig({
        PGHOST: 'localhost',
        FLOVU_MIGRATOR_PASSWORD: 'geheim-beispiel',
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(MaintenanceSetupError);
    const message = caught instanceof Error ? caught.message : '';
    expect(message).toContain('PGDATABASE');
    expect(message).toContain('FLOVU_MIGRATOR_USER');
    expect(message).not.toContain('geheim-beispiel');
    expect(message).not.toContain('localhost');
  });

  // Wie im Betrieb: kein stiller Standard-Port, sonst traefe ein vergessenes PGPORT die Entwicklungs-
  // statt der Pilot-Datenbank.
  it('requires PGPORT instead of assuming 5432', () => {
    const { PGPORT: _omitted, ...withoutPort } = ENV;
    expect(messageOf(() => maintenanceConnectionConfig(withoutPort))).toContain('PGPORT');
  });

  // Ein leeres Passwort liesse pg still auf PGPASSWORD oder ~/.pgpass ausweichen.
  it('rejects an empty or missing migrator password', () => {
    expect(
      messageOf(() => maintenanceConnectionConfig({ ...ENV, FLOVU_MIGRATOR_PASSWORD: '' })),
    ).toContain('FLOVU_MIGRATOR_PASSWORD');
    const { FLOVU_MIGRATOR_PASSWORD: _omitted, ...withoutPassword } = ENV;
    expect(messageOf(() => maintenanceConnectionConfig(withoutPassword))).toContain(
      'FLOVU_MIGRATOR_PASSWORD',
    );
  });
});

describe('safeFailureSummary', () => {
  it('passes the fixed text of a setup error through', () => {
    expect(safeFailureSummary(new MaintenanceSetupError('Datenbank nicht erreichbar'))).toBe(
      'Datenbank nicht erreichbar',
    );
  });

  it('reduces any other error to its class and SQLSTATE, never its text or detail', () => {
    const error = Object.assign(new Error('duplicate key Testlokal Geheim (erfunden)'), {
      code: '23505',
      detail: 'Key (id)=(…) already exists, Testlokal Geheim (erfunden)',
    });
    const summary = safeFailureSummary(error);
    expect(summary).toBe('Error 23505');
    expect(summary).not.toContain('Testlokal');
  });

  it('drops a class name or code that does not look like one', () => {
    const odd = Object.assign(new Error('x'), { code: 'not a code; Testlokal' });
    odd.name = 'Name mit Leerzeichen';
    expect(safeFailureSummary(odd)).toBe('unknown unknown');
    expect(safeFailureSummary('irgendwas')).toBe('unbekannter Fehler');
  });
});

// Nur eine Ablehnung durch den Server (mit SQLSTATE) sagt sicher, dass die Transaktion nicht gegolten
// hat. Ein Abriss oder ein Zeitlimit im Client laesst den Ausgang offen.
describe('isDatabaseRejection', () => {
  it('is true only for an error the server reported', () => {
    const fromServer = Object.assign(new DatabaseError('duplicate key', 0, 'error'), {
      code: '23505',
    });
    expect(isDatabaseRejection(fromServer)).toBe(true);
    expect(isDatabaseRejection(Object.assign(new Error('x'), { code: 'ECONNRESET' }))).toBe(false);
    expect(isDatabaseRejection(Object.assign(new Error('x'), { code: '23505' }))).toBe(false);
    expect(isDatabaseRejection(new Error('Query read timeout'))).toBe(false);
    expect(isDatabaseRejection('irgendwas')).toBe(false);
  });
});
