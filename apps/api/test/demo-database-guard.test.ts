import { describe, expect, it } from 'vitest';
import { checkDemoDatabase, DEMO_DATABASE_MESSAGES } from '../demo/demo-database-guard.js';

// Sperre der Hilfsskripte, die Betreiber-Konten mit vorgegebenen Zugangsdaten anlegen (Browser-Tests, lokale
// Vorfuehrung): Sie laufen nie im Produktions-Image und nie gegen eine Datenbank auf einem anderen Rechner. Gemeint
// ist der Rechner der Betreiber-Verbindung (`PGHOST`). Die Meldungen nennen nie den Wert. Adressen sind erfunden.

describe('checkDemoDatabase', () => {
  it.each(['127.0.0.1', '::1', 'localhost'])('allows the loopback database host %s', (host) => {
    expect(checkDemoDatabase({ PGHOST: host })).toEqual({ ok: true });
    expect(checkDemoDatabase({ PGHOST: host, NODE_ENV: 'development' })).toEqual({ ok: true });
  });

  it.each(['db', '10.157.2.5', 'datenbank.flovu.test', '127.0.0.2', 'LOCALHOST.flovu.test', ''])(
    'refuses the database host %j',
    (host) => {
      expect(checkDemoDatabase({ PGHOST: host })).toEqual({ ok: false, reason: 'remote_database' });
    },
  );

  it('refuses a missing database host', () => {
    expect(checkDemoDatabase({})).toEqual({ ok: false, reason: 'remote_database' });
  });

  it('refuses production even on loopback', () => {
    expect(checkDemoDatabase({ PGHOST: '127.0.0.1', NODE_ENV: 'production' })).toEqual({
      ok: false,
      reason: 'production',
    });
  });

  it('names no value in its messages', () => {
    for (const message of Object.values(DEMO_DATABASE_MESSAGES)) {
      expect(message).not.toMatch(/10\.157|flovu\.test/);
      expect(message).toMatch(/Abbruch/);
    }
  });
});
