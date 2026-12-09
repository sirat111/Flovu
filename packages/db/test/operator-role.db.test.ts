import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, type DbClient } from './helpers/db-clients.js';

// Die Rolle des Betreiber-Bereichs (ADR 0069 A) liest über alle Restaurants hinweg nur ihre eigenen
// Tabellen. Sie darf die Zeilen-Sicherheit nicht umgehen, nichts erben, nichts besitzen und keine Rollen
// oder Datenbanken anlegen. Ihr Name steht fest, weil die Migrationen ihr Rechte und Policies wörtlich
// vergeben. Geprüft wird über den Katalog, verbunden als Laufzeitrolle — der Katalog ist für jede Rolle
// lesbar.

const OPERATOR_ROLE = 'fluvo_operator';
const migratorUser = (): string => process.env['FLOVU_MIGRATOR_USER'] ?? 'fluvo_migrator';

describe('operator role in the catalogue', () => {
  let app: DbClient;

  beforeAll(async () => {
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
  });

  it('exists as a login role without any special right and without inheritance', async () => {
    const result = await app.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolinherit: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolreplication: boolean;
    }>(
      `select rolcanlogin, rolsuper, rolbypassrls, rolinherit, rolcreatedb, rolcreaterole,
              rolreplication
         from pg_roles where rolname = $1`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([
      {
        rolcanlogin: true,
        rolsuper: false,
        rolbypassrls: false,
        rolinherit: false,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
      },
    ]);
  });

  // Der Pool des Betreiber-Bereichs braucht zwei Verbindungen, eine bleibt für einen Handgriff. Mehr nimmt die
  // Rolle den Restaurants nie vom Verbindungsbudget der Datenbank.
  it('may hold at most three connections', async () => {
    const result = await app.query<{ rolconnlimit: number }>(
      `select rolconnlimit from pg_roles where rolname = $1`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([{ rolconnlimit: 3 }]);
  });

  // Ausgehend von der Rolle selbst gezählt: Fehlt sie, gibt es keine Zeile, und der Test bleibt rot,
  // statt eine leere Mitgliederliste als Erfolg zu lesen.
  it('is a member of no other role and has no members of its own', async () => {
    const result = await app.query<{ memberships: number; members: number }>(
      `select (select count(*)::int from pg_auth_members m where m.member = r.oid) as memberships,
              (select count(*)::int from pg_auth_members m where m.roleid = r.oid) as members
         from pg_roles r
        where r.rolname = $1`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([{ memberships: 0, members: 0 }]);
  });

  it('owns no object in any database', async () => {
    const owned = (name: string) =>
      app.query<{ owned: number }>(
        `select count(*)::int as owned
           from pg_shdepend d
           join pg_roles r on r.oid = d.refobjid
          where d.refclassid = 'pg_authid'::regclass and d.deptype = 'o' and r.rolname = $1`,
        [name],
      );
    // Gegenprobe: Der Eigentümer der Tabellen taucht in derselben Abfrage auf.
    expect((await owned(migratorUser())).rows[0]?.owned).toBeGreaterThan(0);
    // Erst prüfen, dass es die Rolle gibt — sonst bewiese die Null unten nichts.
    const exists = await app.query(`select 1 from pg_roles where rolname = $1`, [OPERATOR_ROLE]);
    expect(exists.rowCount).toBe(1);
    expect((await owned(OPERATOR_ROLE)).rows[0]?.owned).toBe(0);
  });

  it('may connect to the database but not create anything in it', async () => {
    const result = await app.query<{
      can_connect: boolean;
      can_create: boolean;
      can_temp: boolean;
    }>(
      `select has_database_privilege($1, current_database(), 'CONNECT') as can_connect,
              has_database_privilege($1, current_database(), 'CREATE') as can_create,
              has_database_privilege($1, current_database(), 'TEMPORARY') as can_temp`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([{ can_connect: true, can_create: false, can_temp: false }]);
  });

  it('may use the schema public but not create objects in it', async () => {
    const result = await app.query<{ can_use: boolean; can_create: boolean }>(
      `select has_schema_privilege($1, 'public', 'USAGE') as can_use,
              has_schema_privilege($1, 'public', 'CREATE') as can_create`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([{ can_use: true, can_create: false }]);
  });
});
