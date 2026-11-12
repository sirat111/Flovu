import { describe, expect, it } from 'vitest';
// Schutz gegen destruktive Operationen (drop/reset) auf einer Nicht-lokal-/Nicht-Test-DB.
// Reine Funktion → Unit-Test.
import { assertLocalTestDatabase } from './helpers/assert-local-db.js';

describe('assertLocalTestDatabase', () => {
  it('accepts a local host with the documented local database', () => {
    expect(() =>
      assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: 'fluvo' }),
    ).not.toThrow();
    expect(() =>
      assertLocalTestDatabase({ PGHOST: 'localhost', PGDATABASE: 'fluvo_test' }),
    ).not.toThrow();
    expect(() => assertLocalTestDatabase({ PGHOST: '::1', PGDATABASE: 'demo_test' })).not.toThrow();
  });

  it('rejects a non-local host (e.g. a remote/production address)', () => {
    expect(() =>
      assertLocalTestDatabase({ PGHOST: 'db.prod.example.com', PGDATABASE: 'fluvo' }),
    ).toThrow();
  });

  it('rejects a database that is neither the local dev db nor a *_test db', () => {
    expect(() =>
      assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: 'fluvo_production' }),
    ).toThrow();
  });

  it('rejects every database whose name contains "pilot", even with a _test suffix', () => {
    for (const database of ['fluvo_pilot', 'fluvo_pilot_test', 'pilot_test', 'FLUVO_PILOT']) {
      expect(() => assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: database })).toThrow(
        /Abbruch/,
      );
    }
  });

  it('rejects any database inside a pilot compose project, whatever its name', () => {
    expect(() =>
      assertLocalTestDatabase({
        PGHOST: '127.0.0.1',
        PGDATABASE: 'fluvo',
        COMPOSE_PROJECT_NAME: 'fluvo-pilot',
      }),
    ).toThrow(/Abbruch/);
  });

  it('still accepts the local dev database and a worktree test database', () => {
    expect(() =>
      assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: 'fluvo' }),
    ).not.toThrow();
    expect(() =>
      assertLocalTestDatabase({ PGHOST: '127.0.0.1', PGDATABASE: 'fluvo_w2_test' }),
    ).not.toThrow();
  });

  it('rejects when host or database is missing', () => {
    expect(() => assertLocalTestDatabase({ PGDATABASE: 'fluvo' })).toThrow();
    expect(() => assertLocalTestDatabase({ PGHOST: '127.0.0.1' })).toThrow();
  });
});
