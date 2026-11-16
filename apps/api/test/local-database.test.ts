import { describe, expect, it } from 'vitest';
import { checkDatabaseHost } from '../ops/local-database.js';

// Schranke der Betreiber-Skripte (ADR 0026): Sie arbeiten gegen eine Datenbank auf diesem Rechner
// (lokal oder per SSH-Tunnel). Einzige weitere Ausnahme ist der Betreiber-Container der Server-
// Aufstellung: nur mit der Kennung `FLUVO_OPS_CONTEXT=server-container` und nur der Rechner `db`, der
// Dienstname der Datenbank im Datenbank-Netz. Eine unbekannte Kennung wird abgelehnt statt still
// übergangen — ein Tippfehler soll nie die Schranke verschieben. Erfundene Rechnernamen.

const CONTEXT = 'server-container';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1'];

describe('checkDatabaseHost', () => {
  it('allows the local hosts without a context', () => {
    for (const host of LOCAL_HOSTS) {
      expect(checkDatabaseHost({ PGHOST: host })).toEqual({ ok: true });
    }
  });

  it('allows the local hosts also inside the server container', () => {
    for (const host of LOCAL_HOSTS) {
      expect(checkDatabaseHost({ PGHOST: host, FLUVO_OPS_CONTEXT: CONTEXT })).toEqual({
        ok: true,
      });
    }
  });

  it('allows the host db only inside the server container', () => {
    expect(checkDatabaseHost({ PGHOST: 'db', FLUVO_OPS_CONTEXT: CONTEXT })).toEqual({ ok: true });
    expect(checkDatabaseHost({ PGHOST: 'db' })).toEqual({ ok: false, error: 'remote_host' });
  });

  it('refuses every other host inside the server container', () => {
    for (const host of [
      'DB',
      'db.',
      ' db',
      'db:5432',
      'db.example.invalid',
      'fluvo-db-1',
      '10.157.2.2',
      '192.0.2.10',
      '',
      undefined,
    ]) {
      expect(checkDatabaseHost({ PGHOST: host, FLUVO_OPS_CONTEXT: CONTEXT })).toEqual({
        ok: false,
        error: 'remote_host',
      });
    }
  });

  it('refuses a remote host without a context', () => {
    for (const host of ['db.example.invalid', '10.0.0.5', '', undefined]) {
      expect(checkDatabaseHost({ PGHOST: host })).toEqual({ ok: false, error: 'remote_host' });
    }
  });

  it('refuses an unknown context, even for a local host', () => {
    for (const context of ['Server-Container', 'server', 'server-container ', 'local', 'ci']) {
      for (const host of ['localhost', 'db']) {
        expect(checkDatabaseHost({ PGHOST: host, FLUVO_OPS_CONTEXT: context })).toEqual({
          ok: false,
          error: 'invalid_ops_context',
        });
      }
    }
  });

  // Wie bei den übrigen Kennungen der Umgebung zählt leer als nicht gesetzt.
  it('takes an empty context as not set', () => {
    expect(checkDatabaseHost({ PGHOST: 'localhost', FLUVO_OPS_CONTEXT: '' })).toEqual({ ok: true });
    expect(checkDatabaseHost({ PGHOST: 'db', FLUVO_OPS_CONTEXT: '' })).toEqual({
      ok: false,
      error: 'remote_host',
    });
  });
});
