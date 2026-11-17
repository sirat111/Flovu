import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, type DbClient } from './helpers/db-clients.js';

// Die Sicherungsrolle (ADR 0062 D3) liest über alle Restaurants hinweg und umgeht dafür die
// Zeilen-Sicherheit. Gerade deshalb darf sie sonst nichts: nicht schreiben, nichts besitzen, keine
// Rollen oder Datenbanken anlegen. Geprüft wird über den Katalog, verbunden als Laufzeitrolle — der
// Katalog ist für jede Rolle lesbar, die Prüfung braucht also keine Sonderrechte.

function backupUser(): string {
  const name = process.env.FLOVU_BACKUP_USER;
  if (name === undefined || name === '') {
    throw new Error(
      'FLOVU_BACKUP_USER fehlt in der Test-Umgebung — ohne den Namen lässt sich die Sicherungsrolle nicht prüfen.',
    );
  }
  return name;
}

const appUser = (): string => process.env.FLOVU_APP_USER ?? 'fluvo_app';
const migratorUser = (): string => process.env.FLOVU_MIGRATOR_USER ?? 'fluvo_migrator';

// Die Selbstprüfung des Sicherungs-Containers nutzt dieselbe Datei; sie wird gelesen, nicht
// importiert, weil packages/db nichts aus apps/backup importieren darf.
const roleSelfCheckSql = (): string =>
  readFileSync(
    fileURLToPath(
      new URL('../../../apps/backup/src/database/sql/role-self-check.sql', import.meta.url),
    ),
    'utf8',
  );

describe('backup role in the catalogue', () => {
  let app: DbClient;
  let role: string;

  beforeAll(async () => {
    role = backupUser();
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
  });

  it('exists as a login role that bypasses row level security but has no other special rights', async () => {
    const result = await app.query<{
      rolcanlogin: boolean;
      rolsuper: boolean;
      rolbypassrls: boolean;
      rolcreatedb: boolean;
      rolcreaterole: boolean;
      rolreplication: boolean;
      rolinherit: boolean;
      rolconnlimit: number;
    }>(
      `select rolcanlogin, rolsuper, rolbypassrls, rolcreatedb, rolcreaterole, rolreplication,
              rolinherit, rolconnlimit
         from pg_roles where rolname = $1`,
      [role],
    );
    expect(result.rows).toEqual([
      {
        rolcanlogin: true,
        rolsuper: false,
        rolbypassrls: true,
        rolcreatedb: false,
        rolcreaterole: false,
        rolreplication: false,
        rolinherit: true,
        rolconnlimit: 3,
      },
    ]);
  });

  it('starts every transaction read-only by role setting', async () => {
    const result = await app.query<{ setconfig: string[] }>(
      `select s.setconfig
         from pg_db_role_setting s
         join pg_roles r on r.oid = s.setrole
        where r.rolname = $1 and s.setdatabase = 0`,
      [role],
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.setconfig).toContain('default_transaction_read_only=on');
  });

  it('is a member of pg_read_all_data and of nothing else', async () => {
    const result = await app.query<{ rolname: string }>(
      `select g.rolname
         from pg_auth_members m
         join pg_roles g on g.oid = m.roleid
         join pg_roles u on u.oid = m.member
        where u.rolname = $1
        order by g.rolname`,
      [role],
    );
    expect(result.rows.map((row) => row.rolname)).toEqual(['pg_read_all_data']);
  });

  // Wer Mitglied der Sicherungsrolle wäre, erbte ihr BYPASSRLS.
  it('has no members of its own', async () => {
    const result = await app.query<{ members: number }>(
      `select count(*)::int as members
         from pg_auth_members m
         join pg_roles r on r.oid = m.roleid
        where r.rolname = $1`,
      [role],
    );
    expect(result.rows[0]?.members).toBe(0);
  });

  it('may connect to the database', async () => {
    const result = await app.query<{ can_connect: boolean }>(
      `select has_database_privilege($1, current_database(), 'CONNECT') as can_connect`,
      [role],
    );
    expect(result.rows[0]?.can_connect).toBe(true);
  });

  it('may not insert, update, delete or truncate any table in public or drizzle', async () => {
    const tables = await app.query<{ total: number }>(
      `select count(*)::int as total
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'drizzle') and c.relkind in ('r', 'p')`,
    );
    // Ohne Tabellen bewiese die leere Liste unten nichts.
    expect(tables.rows[0]?.total).toBeGreaterThan(0);
    const writable = await app.query<{ name: string }>(
      `select n.nspname || '.' || c.relname as name
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'drizzle') and c.relkind in ('r', 'p')
          and (has_table_privilege($1, c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE')
               or has_any_column_privilege($1, c.oid, 'INSERT, UPDATE'))
        order by 1`,
      [role],
    );
    expect(writable.rows.map((row) => row.name)).toEqual([]);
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
    expect((await owned(role)).rows[0]?.owned).toBe(0);
  });
});

// Form der Ergebniszeile von role-self-check.sql (Parameter $1 = Rollenname), festgelegt hier:
// genau eine Zeile, auch für eine unbekannte Rolle, mit diesen Spalten und keinen weiteren.
// Wahrheitswerte als boolean, Zahlen als int4 (der pg-Treiber liefert sie dann als number).
//   role_exists        Rolle gibt es
//   is_superuser       rolsuper
//   bypasses_rls       rolbypassrls
//   can_create_db      rolcreatedb
//   can_create_role    rolcreaterole
//   can_replicate      rolreplication
//   inherits           rolinherit
//   read_only          Rollen-Einstellung default_transaction_read_only=on
//   reads_all_data     Mitglied von pg_read_all_data
//   extra_memberships  Zahl der Mitgliedschaften außer pg_read_all_data
//   members            Zahl der Rollen, die Mitglied der Rolle sind (sie erbten ihre Leserechte)
//   owned_objects      Zahl der Objekte (aller Datenbanken), deren Eigentümer die Rolle ist
//   writable_tables    Zahl der Tabellen und Sequenzen außerhalb des Systemkatalogs mit einem
//                      Schreibrecht, auch auf einzelne Spalten (INSERT/UPDATE) oder als USAGE/UPDATE
//                      auf eine Sequenz (nextval schreibt)
type RoleSelfCheckRow = {
  role_exists: boolean;
  is_superuser: boolean;
  bypasses_rls: boolean;
  can_create_db: boolean;
  can_create_role: boolean;
  can_replicate: boolean;
  inherits: boolean;
  read_only: boolean;
  reads_all_data: boolean;
  extra_memberships: number;
  members: number;
  owned_objects: number;
  writable_tables: number;
};

describe('role-self-check.sql', () => {
  let app: DbClient;

  beforeAll(async () => {
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
  });

  const check = (name: string) => app.query<RoleSelfCheckRow>(roleSelfCheckSql(), [name]);

  it('finds the backup role set up exactly as intended', async () => {
    const result = await check(backupUser());
    expect(result.rows).toEqual([
      {
        role_exists: true,
        is_superuser: false,
        bypasses_rls: true,
        can_create_db: false,
        can_create_role: false,
        can_replicate: false,
        inherits: true,
        read_only: true,
        reads_all_data: true,
        extra_memberships: 0,
        members: 0,
        owned_objects: 0,
        writable_tables: 0,
      },
    ]);
  });

  it('tells the runtime role apart: no RLS bypass, no read-all membership, writable tables', async () => {
    const result = await check(appUser());
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toMatchObject({
      role_exists: true,
      bypasses_rls: false,
      reads_all_data: false,
    });
    expect(result.rows[0]?.writable_tables).toBeGreaterThan(0);
  });

  it('counts the objects of the owner role', async () => {
    const result = await check(migratorUser());
    expect(result.rows[0]?.owned_objects).toBeGreaterThan(0);
  });

  it('returns one row with role_exists false for an unknown role', async () => {
    const result = await check('fluvo_backup_does_not_exist');
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.role_exists).toBe(false);
  });
});
