import { describe, expect, it } from 'vitest';
import { MIGRATE_USAGE, parseMigrateArgs } from '../ops/migrate-args.js';

// Argumente des Umbau-Läufers (auf dem Server per `docker compose run --rm ops …`). Rein und ohne
// Datenbank: Er nimmt keine Schalter; was er tut, sagt allein die Umgebung. Unbekanntes wird
// abgelehnt statt ignoriert. Dieselbe Schranke wie die übrigen Betreiber-Skripte. Erfundene Rechner.

const LOCAL = { PGHOST: 'localhost' };
const SERVER = { PGHOST: 'db', FLUVO_OPS_CONTEXT: 'server-container' };

describe('parseMigrateArgs', () => {
  it('runs without switches against a local host', () => {
    expect(parseMigrateArgs([], LOCAL)).toEqual({ ok: true });
  });

  it('runs against the host db inside the server container', () => {
    expect(parseMigrateArgs([], SERVER)).toEqual({ ok: true });
  });

  it('rejects any switch or positional argument', () => {
    for (const argv of [['--force'], ['--dry-run'], ['up'], ['--', 'x']]) {
      expect(parseMigrateArgs(argv, LOCAL)).toEqual({ ok: false, error: 'usage' });
    }
  });

  it('refuses the host db outside the server container and every other remote host', () => {
    for (const host of ['db', 'db.example.invalid', '10.157.2.2', '', undefined]) {
      expect(parseMigrateArgs([], { PGHOST: host })).toEqual({ ok: false, error: 'remote_host' });
    }
    expect(
      parseMigrateArgs([], { PGHOST: 'db.example.invalid', FLUVO_OPS_CONTEXT: 'server-container' }),
    ).toEqual({ ok: false, error: 'remote_host' });
  });

  it('refuses an unknown context', () => {
    expect(parseMigrateArgs([], { PGHOST: 'db', FLUVO_OPS_CONTEXT: 'server' })).toEqual({
      ok: false,
      error: 'invalid_ops_context',
    });
  });

  it('the usage says that the runner takes no switches', () => {
    expect(MIGRATE_USAGE).toContain('Aufruf:');
  });
});
