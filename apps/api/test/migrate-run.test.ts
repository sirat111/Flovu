import { MaintenanceSetupError, ROLE_PROBLEMS } from '@fluvo/db/maintenance';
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
    // Sperrfrist und Verklemmung enden gleich: Beide heissen, eine Tabelle war belegt.
    expect(locked.err).toContain('Tabelle belegt oder Verklemmung');
    // Ein Fehlschlag darf nicht nach Erfolg aussehen.
    expect(locked.out).toBe('');
  });

  // Eine Migration vergibt einer Rolle Rechte, die ein Rollen-Skript anlegt (ADR 0069 A). Fehlt sie auf einem
  // schon laufenden Server, bricht der Umbau vorher ab und sagt, was zu tun ist. deploy.sh zeigt nur Zeilen der
  // Form `Abbruch: …` mit höchstens 200 Zeichen.
  it('stops with a fixed line naming the missing role and the role script when a role is missing', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'missing_roles',
      roles: ['fluvo_operator'],
    }));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toMatch(/^Abbruch: .{1,200}$/);
    expect(r.err).toContain('fluvo_operator');
    expect(r.err).toContain('docker/postgres/init/');
    expect(r.err).toMatch(/nichts angewandt/);
  });

  // Gibt es die Rolle mit Sonderrechten oder Mitgliedschaften, bricht der Umbau ebenso vorher ab. Das
  // Rollen-Skript setzt die Eigenschaften neu und entzieht Mitgliedschaften; die Zeile sagt das, für jede Rolle
  // eine, auch wenn alles zugleich zutrifft, mit höchstens 200 Zeichen.
  it('stops with one fixed line per role naming its problems when a role is unsafe', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [
        {
          role: 'fluvo_operator',
          problems: ['superuser', 'bypassrls', 'member_of_roles', 'has_members'],
        },
        { role: 'fluvo_erfunden', problems: ['bypassrls'] },
      ],
    }));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/^Abbruch: Rolle [a-z_]+ hat .{1,100}; nichts angewandt\..*$/);
      // deploy.sh zählt unter Umständen Bytes statt Zeichen: `Abbruch: ` und höchstens 200 danach.
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(209);
      expect(line).toContain('docker/postgres/init/');
    }
    expect(lines[0]).toMatch(/Superuser/);
    expect(lines[0]).toMatch(/BYPASSRLS/);
    expect(lines[0]).toMatch(/Mitglied/);
    expect(lines[0]).toMatch(/Mitglieder/);
    expect(lines[1]).toContain('fluvo_erfunden');
    expect(lines[1]).not.toMatch(/Superuser/);
  });

  // Alle Eigenschaften, die das Rollen-Skript neu setzt, auf einmal: Auch dann bleibt die Zeile in der Grenze von
  // deploy.sh und nennt jede einzeln.
  it('names every attribute the role script resets on one line within the limit', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [
        {
          role: 'fluvo_operator',
          problems: [
            'superuser',
            'bypassrls',
            'member_of_roles',
            'has_members',
            'replication',
            'createrole',
            'createdb',
          ],
        },
      ],
    }));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(1);
    const [line = ''] = lines;
    expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(209);
    expect(line).toMatch(/^Abbruch: Rolle fluvo_operator hat .{1,100}; nichts angewandt\./);
    for (const word of ['REPLICATION', 'CREATEROLE', 'CREATEDB']) expect(line).toContain(word);
    expect(line).toContain('docker/postgres/init/');
  });

  // Eigentum, Tabellenrechte außerhalb der Positivliste und Ausführrecht auf SECURITY-DEFINER-Funktionen setzt das
  // Rollen-Skript nicht zurück. Eine eigene Zeile sagt, dass sie von Hand zu entziehen sind, statt auf das Skript
  // zu verweisen, das hier nicht hilft.
  it('names what the role script cannot undo on a line of its own', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [
        {
          role: 'fluvo_operator',
          problems: ['bypassrls', 'owns_objects', 'relation_rights', 'definer_functions'],
        },
      ],
    }));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(2);
    const [attributes = '', catalogue = ''] = lines;
    expect(attributes).toMatch(/^Abbruch: Rolle fluvo_operator hat BYPASSRLS; nichts angewandt\./);
    expect(attributes).toContain('docker/postgres/init/');
    expect(catalogue).toMatch(/^Abbruch: Rolle fluvo_operator hat .{1,100}; nichts angewandt\./);
    expect(catalogue).toMatch(/Eigentum/);
    expect(catalogue).toMatch(/Tabellenrecht/);
    expect(catalogue).toMatch(/SECURITY DEFINER/);
    expect(catalogue).toMatch(/von Hand/);
    expect(catalogue).not.toContain('docker/postgres/init/');
    for (const line of lines) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(209);
  });

  // CREATE auf einem Schema, CREATE oder TEMP auf der Datenbank und Standardrechte vergibt das Rollen-Skript nicht,
  // es entzieht sie auch nicht: Sie stehen mit auf der Zeile für das, was von Hand zu entziehen ist.
  it.each([
    ['schema_create', /CREATE auf Schema/],
    ['database_create', /CREATE\/TEMP auf Datenbank/],
    ['default_privileges', /Standardrechte/],
  ] as const)('names %s on the line of what is revoked by hand', async (problem, text) => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: 'fluvo_operator', problems: [problem] }],
    }));
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(text);
    expect(lines[0]).toMatch(/von Hand/);
    expect(lines[0]).not.toContain('docker/postgres/init/');
  });

  // Alles zugleich: höchstens zwei Zeilen, jede in der Grenze von deploy.sh, jedes Problem genannt.
  it('names every problem on at most two lines within the limit', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: 'fluvo_operator', problems: [...ROLE_PROBLEMS] }],
    }));
    expect(r.code).toBe(1);
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line).toMatch(/^Abbruch: Rolle fluvo_operator hat .+; nichts angewandt\./);
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(209);
    }
    for (const text of [
      'Superuser',
      'CREATEDB',
      'Eigentum',
      'Tabellenrecht',
      'SECURITY DEFINER',
      'CREATE auf Schema',
      'CREATE/TEMP auf Datenbank',
      'Standardrechte',
    ]) {
      expect(r.err).toContain(text);
    }
  });

  it('reports only the catalogue line when the attributes are clean', async () => {
    const r = await run([], async () => ({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: 'fluvo_operator', problems: ['relation_rights'] }],
    }));
    expect(r.code).toBe(1);
    const lines = r.err.split('\n');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/Tabellenrecht/);
    expect(lines[0]).not.toMatch(/Eigentum|SECURITY DEFINER/);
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
