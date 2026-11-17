import { MaintenanceSetupError } from '@fluvo/db/maintenance';
import { describe, expect, it } from 'vitest';
import { runMigrate, type MigratePorts } from '../ops/run-migrate.js';

// Ablauf des Umbau-Läufers ohne Datenbank: Der Umbau selbst wird am Rand ersetzt. Ausgegeben werden nur
// feste Zeilen und die Zahl der angewandten Migrationen; über Fehler nur Klasse und SQLSTATE, nie ein
// Fehlertext (er kann Rechner, Rolle oder Daten tragen). Jeder Fehlschlag endet mit Exit-Code ungleich 0,
// damit der Deploy-Schritt anhält. Erfundene Werte.

type Env = Readonly<Record<string, string | undefined>>;
type Outcome = Awaited<ReturnType<MigratePorts['migrate']>>;

const ENV: Env = { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-container' };
const SECRET = 'geheim-erfunden-4711';
const HOST_TEXT = 'db.example.invalid';

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
  readonly calls: readonly Env[];
}

async function run(
  argv: readonly string[],
  migrate: (env: Env) => Promise<Outcome> = async () => ({ ok: true, applied: 3 }),
  env: Env = ENV,
): Promise<Run> {
  const calls: Env[] = [];
  const out: string[] = [];
  const err: string[] = [];
  const code = await runMigrate(
    argv,
    env,
    {
      migrate: (given) => {
        calls.push(given);
        return migrate(given);
      },
    },
    {
      out: (text) => {
        out.push(text);
      },
      err: (text) => {
        err.push(text);
      },
    },
  );
  return { code, out: out.join('\n'), err: err.join('\n'), calls };
}

describe('runMigrate', () => {
  it('migrates with the given environment and reports the number of applied migrations', async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    expect(r.calls).toEqual([ENV]);
    expect(r.out).toMatch(/\b3\b/);
    expect(r.err).toBe('');
  });

  it('succeeds when nothing was pending and says how many were applied', async () => {
    const r = await run([], async () => ({ ok: true, applied: 0 }));
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/\b0\b/);
  });

  it('fails with its own fixed message when the lock timeout ran out', async () => {
    const locked = await run([], async () => ({ ok: false, error: 'lock_timeout' }));
    const thrown = await run([], async () => {
      throw Object.assign(new Error('irgendein Fehler'), { code: '42P07' });
    });
    expect(locked.code).not.toBe(0);
    expect(locked.err).not.toBe('');
    expect(locked.err).not.toBe(thrown.err);
    // Ein Fehlschlag darf nicht nach Erfolg aussehen.
    expect(locked.out).toBe('');
  });

  it('reports any other failure with class and SQLSTATE only', async () => {
    const r = await run([], async () => {
      throw Object.assign(new Error(`password ${SECRET} for ${HOST_TEXT} rejected`), {
        code: '28P01',
      });
    });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('28P01');
    expect(r.err).not.toContain(SECRET);
    expect(r.err).not.toContain(HOST_TEXT);
    expect(r.out).toBe('');
  });

  // Die Prüfung der Umgebung nennt nur Variablennamen; ihr Text darf zum Betreiber.
  it('passes the fixed text of a setup error through', async () => {
    const r = await run([], async () => {
      throw new MaintenanceSetupError('Datenbank-Umgebung ungueltig (pruefe: PGPORT)');
    });
    expect(r.code).not.toBe(0);
    expect(r.err).toContain('PGPORT');
  });

  it('answers a wrong call with the usage and touches nothing', async () => {
    const r = await run(['--force']);
    expect(r.code).toBe(2);
    expect(r.err).toContain('Aufruf:');
    expect(r.calls).toEqual([]);
  });

  it('refuses a remote host before touching anything', async () => {
    const r = await run([], undefined, { PGHOST: HOST_TEXT });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([]);
    expect(r.err).not.toContain(HOST_TEXT);
  });

  it('refuses an unknown context before touching anything and names only the variable', async () => {
    const r = await run([], undefined, { PGHOST: 'db', FLOVU_OPS_CONTEXT: 'server-erfunden' });
    expect(r.code).toBe(1);
    expect(r.calls).toEqual([]);
    expect(r.err).toContain('FLOVU_OPS_CONTEXT');
    expect(r.err).not.toContain('server-erfunden');
  });
});
