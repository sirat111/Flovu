import { fileURLToPath } from 'node:url';
import { OPERATOR_BILLING_DETAIL_FIELDS } from '@fluvo/schemas';
import { DrizzleQueryError, sql, type SQL } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Client } from 'pg';
import { z } from 'zod';
import { isLockConflict } from '../append-order-event.js';
import { safeErrorParts } from '../pool.js';
import type { MigrationConnectionConfig } from './connection.js';

// Umbau-Laeufer fuer den Server: wendet die Migrationen mit dem Migrator von drizzle-orm an — demselben
// Mechanismus und demselben Ledger (`drizzle.__drizzle_migrations`) wie `pnpm db:migrate` (drizzle-kit)
// und das Test-Setup. Im Umbau-Image braucht es dafuer kein drizzle-kit. Der Migrator wendet alle offenen
// Migrationen in einer Transaktion an: Scheitert ein Schritt, ist keiner angewandt.
//
// Die Zahl der angewandten Migrationen meldet der Migrator nicht; sie ergibt sich aus dem Ledger vorher
// und nachher.

// Eigenschaften, mit denen eine Rolle die Policies der Migrationen umginge (Superuser, BYPASSRLS), über
// Mitgliedschaften an fremde Rechte käme bzw. andere an ihre, oder mehr anlegen könnte als ihr zusteht
// (Replikation, Rollen, Datenbanken). Das Rollen-Skript setzt sie alle zurück.
export const ROLE_ATTRIBUTE_PROBLEMS = [
  'superuser',
  'bypassrls',
  'member_of_roles',
  'has_members',
  'replication',
  'createrole',
  'createdb',
] as const;
export type RoleAttributeProblem = (typeof ROLE_ATTRIBUTE_PROBLEMS)[number];
// Was die Rolle im Katalog an den Migrationen vorbei hat: eigene Objekte, ein Recht auf eine Relation außerhalb der
// Positivliste oder auf eine Betreiber-Tabelle über ihre Migrationen hinaus, das Ausführrecht auf eine
// SECURITY-DEFINER-Funktion (sie liefe mit den Rechten ihres Eigentümers), CREATE auf einem Schema (sie legte Objekte
// an, die ein anderer später aufruft), CREATE oder TEMP auf der Datenbank, Standardrechte für sie oder PUBLIC (Rechte
// auf Objekte, die erst noch entstehen). Das Rollen-Skript setzt das nicht zurück; es ist von Hand zu entziehen.
export const ROLE_GRANT_PROBLEMS = [
  'owns_objects',
  'relation_rights',
  'definer_functions',
  'schema_create',
  'database_create',
  'default_privileges',
] as const;
export type RoleGrantProblem = (typeof ROLE_GRANT_PROBLEMS)[number];
export type RoleProblem = RoleAttributeProblem | RoleGrantProblem;
export const ROLE_PROBLEMS: readonly RoleProblem[] = [
  ...ROLE_ATTRIBUTE_PROBLEMS,
  ...ROLE_GRANT_PROBLEMS,
];

export interface UnsafeRole {
  readonly role: string;
  readonly problems: readonly RoleProblem[];
}

export type MigrateDatabaseResult =
  | { readonly ok: true; readonly applied: number }
  | { readonly ok: false; readonly error: 'lock_timeout' }
  | { readonly ok: false; readonly error: 'missing_roles'; readonly roles: readonly string[] }
  | { readonly ok: false; readonly error: 'unsafe_roles'; readonly roles: readonly UnsafeRole[] };

export interface MigrateDatabaseOptions {
  // Nur fuer Tests: eigene Migrationen mit eigenem Ledger, damit das echte unberuehrt bleibt.
  readonly migrationsFolder?: string;
  readonly migrationsSchema?: string;
  // Nur fuer Tests: eine erfundene Rolle, die es nicht gibt, belegt die Pruefung ohne die echte zu loeschen.
  readonly requiredRoles?: readonly string[];
}

const MIGRATIONS_FOLDER = fileURLToPath(new URL('../../migrations', import.meta.url));
const LEDGER_SCHEMA = 'drizzle';
const LEDGER_TABLE = '__drizzle_migrations';
// Rollen, denen Migrationen Rechte und Policies vergeben, die aber ein Rollen-Skript unter docker/postgres/init/
// anlegt, nicht eine Migration. Auf einem schon laufenden Server muss der Betreiber das Skript einmal von Hand
// ausfuehren; fehlt die Rolle, bricht der Umbau vor dem ersten Schritt ab statt mitten darin (ADR 0069 A).
// Ebenso, wenn sie Sonderrechte, Mitgliedschaften, eigene Objekte oder Rechte ausserhalb der Positivliste hat: Die
// Migrationen vergeben ihr Rechte und Policies in der Annahme, dass sie sonst nichts darf. Ob sie sich anmelden darf,
// zaehlt nicht — die Sicherungs-Probe legt sie ohne Anmeldung an.
export const DEFAULT_REQUIRED_ROLES: readonly string[] = ['fluvo_operator'];

// Positivliste der Relationen, auf die eine Pflicht-Rolle ein Recht haben darf, als `schema.name`. Dieselben Listen
// prueft packages/db/test/operator-isolation.db.test.ts fuer `fluvo_operator`:
//  - die Tabellen des Betreiber-Bereichs mit genau den Rechten, die ihre Migration vergibt, nur als gewoehnliche Tabelle
//    (relkind 'r'). Jedes weitere Recht, auch auf einer einzelnen Spalte, zaehlt als Problem. Vor ihrer Migration gibt es
//    eine Tabelle nicht, und die Rolle hat dort gar kein Recht — auch das besteht die Pruefung;
//  - die Nachschlage-Objekte von PostGIS, die die Erweiterung PUBLIC zum Lesen freigibt. Nur Lesen: Ein Schreibrecht
//    darauf zaehlt als Problem.
const TABLE_PRIVILEGES = [
  'SELECT',
  'INSERT',
  'UPDATE',
  'DELETE',
  'TRUNCATE',
  'REFERENCES',
  'TRIGGER',
  'MAINTAIN',
] as const;
type TablePrivilege = (typeof TABLE_PRIVILEGES)[number];
const COLUMN_PRIVILEGES: readonly TablePrivilege[] = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'];

export interface OperatorTableGrant {
  // Zwei Sorten Betreiber-Tabellen (ADR 0069, Nachtrag 2026-12-10): `operator_only` gehoert keinem Restaurant und
  // traegt keine `tenant_id` (Ausnahme von Regel 6); `per_tenant` traegt `tenant_id` mit RLS und wird von
  // `fluvo_operator` ueber alle Restaurants gelesen. Welche Pruefungen fuer welche Sorte gelten, haelt
  // packages/db/test/operator-isolation.db.test.ts fest.
  readonly kind: 'operator_only' | 'per_tenant';
  // Rechte auf die ganze Tabelle.
  readonly table: readonly TablePrivilege[];
  // Spalten, in die ohne Tabellenrecht INSERT eingefuegt werden darf.
  readonly insertColumns: readonly string[];
  // Spalten, die ohne Tabellenrecht geaendert werden duerfen.
  readonly updateColumns: readonly string[];
}

export const OPERATOR_TABLE_GRANTS: Readonly<Record<string, OperatorTableGrant>> = {
  // Konten: lesen, anlegen und nur die Spalten der Anmeldung aendern (Migration 0057).
  'public.operator_accounts': {
    kind: 'operator_only',
    table: ['SELECT', 'INSERT'],
    insertColumns: [],
    updateColumns: [
      'password_hash',
      'totp_secret_enc',
      'totp_last_step',
      'totp_failures',
      'credentials_changed_at',
      'locked_at',
      'disabled_at',
    ],
  },
  // Protokoll: lesen und anfuegen, eingefuegt werden Handlung, Konto, Weg, Kunde (Migration 0060), geaenderte
  // Feldnamen (Migration 0067) und der Grund eines Endes (Migration 0072); Zeit und Nummer setzt die Datenbank.
  'public.operator_audit_log': {
    kind: 'operator_only',
    table: ['SELECT'],
    insertColumns: [
      'action',
      'account_id',
      'via',
      'customer_tenant_id',
      'changed_fields',
      'end_reason',
    ],
    updateColumns: [],
  },
  // Preisliste: lesen und anfuegen, eingefuegt werden nur die Werte einer Fassung (Migration 0066); Kennung, Nummer und
  // Zeit setzt die Datenbank.
  'public.operator_price_list_versions': {
    kind: 'operator_only',
    table: ['SELECT'],
    insertColumns: [
      'valid_from',
      'commission_rate_bp',
      'setup_fee_cents',
      'base_price_cents',
      'kitchen_price_cents',
      'kitchen_station_price_cents',
      'driver_price_cents',
      'website_price_cents',
      'phone_ai_price_cents',
      'whatsapp_price_cents',
    ],
    updateColumns: [],
  },
  // Verzeichnis der Restaurants: nur lesen, ueber alle Restaurants; geschrieben wird es von der Wartungsrolle beim
  // Anlegen eines Restaurants (Migration 0060).
  'public.tenant_directory': {
    kind: 'per_tenant',
    table: ['SELECT'],
    insertColumns: [],
    updateColumns: [],
  },
  // Rechnungsdaten: lesen ueber alle Kunden, anlegen und aendern nur spaltenweise; welche Zeile, binden die Policies an
  // den Kunden der Transaktion (Migration 0067). Kennung und Anlagezeit sind nie aenderbar.
  'public.operator_billing_details': {
    kind: 'per_tenant',
    table: ['SELECT'],
    insertColumns: ['tenant_id', ...OPERATOR_BILLING_DETAIL_FIELDS],
    updateColumns: [...OPERATOR_BILLING_DETAIL_FIELDS, 'version'],
  },
  // Vertrag je Kunde: lesen ueber alle Kunden, nur anfuegen und nur spaltenweise; welcher Kunde, binden die Policies an
  // den Kunden der Transaktion (ADR 0069, Nachtrag 2026-12-22). Die Anlagezeit setzt die Datenbank, geaendert wird nie.
  'public.operator_contract_versions': {
    kind: 'per_tenant',
    table: ['SELECT'],
    insertColumns: [
      'tenant_id',
      'version_no',
      'valid_from',
      'status',
      'commission_rate_bp',
      'setup_fee_cents',
      'minimum_cents',
      'base_price_cents',
      'kitchen_price_cents',
      'kitchen_station_price_cents',
      'kitchen_station_count',
      'driver_price_cents',
      'website_price_cents',
      'phone_ai_price_cents',
      'whatsapp_price_cents',
    ],
    updateColumns: [],
  },
};
export const POSTGIS_READ_ONLY_RELATIONS: readonly string[] = [
  'public.geography_columns',
  'public.geometry_columns',
  'public.spatial_ref_sys',
];

const RoleRowSchema = z.object({
  rolname: z.string(),
  rolsuper: z.boolean(),
  rolbypassrls: z.boolean(),
  rolreplication: z.boolean(),
  rolcreaterole: z.boolean(),
  rolcreatedb: z.boolean(),
  member_of_roles: z.boolean(),
  has_members: z.boolean(),
  owns_objects: z.boolean(),
});
type RoleRow = z.infer<typeof RoleRowSchema>;

const GrantRowSchema = z.object({
  relation_rights: z.boolean(),
  definer_functions: z.boolean(),
  schema_create: z.boolean(),
  database_create: z.boolean(),
  default_privileges: z.boolean(),
});
type GrantRow = z.infer<typeof GrantRowSchema>;

// Ob `role` auf der Betreiber-Tabelle `c` mehr hat als `grant`. Die Rechte-Listen entstehen aus festen Werten im Code
// und gehen als Parameter an PostgreSQL.
function beyondOperatorGrant(role: string, name: string, grant: OperatorTableGrant): SQL {
  const table = TABLE_PRIVILEGES.filter((p) => !grant.table.includes(p));
  const perColumn: readonly (readonly [TablePrivilege, readonly string[]])[] = [
    ['INSERT', grant.insertColumns],
    ['UPDATE', grant.updateColumns],
  ];
  const column = COLUMN_PRIVILEGES.filter(
    (p) =>
      !grant.table.includes(p) &&
      !perColumn.some(([privilege, columns]) => privilege === p && columns.length > 0),
  );
  const checks: SQL[] = [sql`has_table_privilege(${role}, c.oid, ${table.join(', ')})`];
  if (column.length > 0) {
    checks.push(sql`has_any_column_privilege(${role}, c.oid, ${column.join(', ')})`);
  }
  for (const [privilege, columns] of perColumn) {
    if (columns.length === 0) continue;
    checks.push(sql`exists (
      select 1
        from pg_catalog.pg_attribute a
       where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
         and a.attname not in ${[...columns]}
         and has_column_privilege(${role}, c.oid, a.attnum, ${privilege}))`);
  }
  return sql`((n.nspname || '.' || c.relname) = ${name} and (${sql.join(checks, sql` or `)}))`;
}

// Rechte auf Relationen und SECURITY-DEFINER-Funktionen in allen Schemas ausser den Katalogen von PostgreSQL
// (`pg_catalog`, `information_schema`, `pg_toast*`): Sie beschreiben Objekte, enthalten aber keine Zeilen eines
// Restaurants. Jede Art von Relation und jede Rechte-Art (PostgreSQL 17), auch einzelner Spalten, selbst oder ueber
// PUBLIC. CREATE gilt fuer jedes Schema, auch die Kataloge; CREATE und TEMP fuer die Datenbank, in der der Umbau
// laeuft; Standardrechte (`pg_default_acl`, Empfaenger 0 ist PUBLIC) ebenso fuer diese Datenbank. Die Listen und
// Rechte-Arten stehen fest im Code; sie und der Rollenname gehen nur als Parameter hinein. `\\_` im Quelltext kommt in
// SQL als `\_` an, ein woertlicher Unterstrich: Es trifft `pg_toast` und `pg_toast_temp_N`.
async function grantProblems(db: NodePgDatabase, role: string): Promise<GrantRow> {
  const operatorTables = Object.keys(OPERATOR_TABLE_GRANTS);
  const beyondGrants = sql.join(
    Object.entries(OPERATOR_TABLE_GRANTS).map(([name, grant]) =>
      beyondOperatorGrant(role, name, grant),
    ),
    sql` or `,
  );
  const result = await db.execute(
    sql`select
          exists (
            select 1
              from pg_catalog.pg_class c
              join pg_catalog.pg_namespace n on n.oid = c.relnamespace
             where n.nspname not in ('pg_catalog', 'information_schema')
               and n.nspname not like 'pg\\_toast%'
               and c.relkind in ('r', 'p', 'v', 'm', 'S', 'f')
               and case
                     when c.relkind = 'r' and (n.nspname || '.' || c.relname) in ${operatorTables}
                       then ${beyondGrants}
                     when (n.nspname || '.' || c.relname) in ${[...POSTGIS_READ_ONLY_RELATIONS]}
                       then has_table_privilege(${role}, c.oid,
                              'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                            or has_any_column_privilege(${role}, c.oid, 'INSERT, UPDATE, REFERENCES')
                     when c.relkind = 'S'
                       then has_sequence_privilege(${role}, c.oid, 'USAGE, SELECT, UPDATE')
                     else has_table_privilege(${role}, c.oid,
                            'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                          or has_any_column_privilege(${role}, c.oid, 'SELECT, INSERT, UPDATE, REFERENCES')
                   end
          ) as relation_rights,
          exists (
            select 1
              from pg_catalog.pg_proc p
              join pg_catalog.pg_namespace n on n.oid = p.pronamespace
             where n.nspname not in ('pg_catalog', 'information_schema')
               and n.nspname not like 'pg\\_toast%'
               and p.prosecdef
               and has_function_privilege(${role}, p.oid, 'EXECUTE')
          ) as definer_functions,
          exists (
            select 1
              from pg_catalog.pg_namespace n
             where has_schema_privilege(${role}, n.oid, 'CREATE')
          ) as schema_create,
          has_database_privilege(${role}, current_database(), 'CREATE, TEMPORARY') as database_create,
          exists (
            select 1
              from pg_catalog.pg_default_acl d
              cross join lateral pg_catalog.aclexplode(d.defaclacl) a
             where a.grantee = 0
                or a.grantee = (select r.oid from pg_catalog.pg_roles r where r.rolname = ${role})
          ) as default_privileges`,
  );
  return GrantRowSchema.parse(result.rows[0]);
}

function roleProblems(row: RoleRow, grants: GrantRow): RoleProblem[] {
  const checks: ReadonlyArray<readonly [boolean, RoleProblem]> = [
    [row.rolsuper, 'superuser'],
    [row.rolbypassrls, 'bypassrls'],
    [row.member_of_roles, 'member_of_roles'],
    [row.has_members, 'has_members'],
    [row.rolreplication, 'replication'],
    [row.rolcreaterole, 'createrole'],
    [row.rolcreatedb, 'createdb'],
    [row.owns_objects, 'owns_objects'],
    [grants.relation_rights, 'relation_rights'],
    [grants.definer_functions, 'definer_functions'],
    [grants.schema_create, 'schema_create'],
    [grants.database_create, 'database_create'],
    [grants.default_privileges, 'default_privileges'],
  ];
  return checks.filter(([found]) => found).map(([, problem]) => problem);
}

type RoleCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'missing_roles'; readonly roles: readonly string[] }
  | { readonly ok: false; readonly error: 'unsafe_roles'; readonly roles: readonly UnsafeRole[] };

async function checkRequiredRoles(
  db: NodePgDatabase,
  roles: readonly string[],
): Promise<RoleCheck> {
  if (roles.length === 0) return { ok: true };
  // drizzle setzt ein Array als Liste einzelner Parameter ein: `in ($1, $2, …)`.
  // Eigentum steht fuer alle Datenbanken des Servers in `pg_shdepend` (Art 'o'), auch Standardrechte, die die Rolle
  // fuer andere setzt (`ALTER DEFAULT PRIVILEGES FOR ROLE`).
  const present = await db.execute(
    sql`select r.rolname, r.rolsuper, r.rolbypassrls, r.rolreplication, r.rolcreaterole, r.rolcreatedb,
               exists (select 1 from pg_catalog.pg_auth_members m where m.member = r.oid) as member_of_roles,
               exists (select 1 from pg_catalog.pg_auth_members m where m.roleid = r.oid) as has_members,
               exists (select 1 from pg_catalog.pg_shdepend d
                        where d.refclassid = 'pg_catalog.pg_authid'::regclass
                          and d.refobjid = r.oid and d.deptype = 'o') as owns_objects
          from pg_catalog.pg_roles r
         where r.rolname in ${[...roles]}`,
  );
  const rows = new Map(
    present.rows.map((raw) => {
      const row = RoleRowSchema.parse(raw);
      return [row.rolname, row] as const;
    }),
  );
  const missing = roles.filter((role) => !rows.has(role));
  if (missing.length > 0) return { ok: false, error: 'missing_roles', roles: missing };
  const unsafe: UnsafeRole[] = [];
  for (const role of roles) {
    const row = rows.get(role);
    if (row === undefined) continue;
    const problems = roleProblems(row, await grantProblems(db, role));
    if (problems.length > 0) unsafe.push({ role, problems });
  }
  return unsafe.length === 0 ? { ok: true } : { ok: false, error: 'unsafe_roles', roles: unsafe };
}

const CountRowSchema = z.object({ n: z.number().int().nonnegative() });

async function ledgerRows(db: NodePgDatabase, schema: string): Promise<number> {
  // Vor dem ersten Lauf gibt es das Ledger noch nicht; der Migrator legt es selbst an.
  const exists = await db.execute(
    sql`select count(*)::int as n from pg_catalog.pg_class c
          join pg_catalog.pg_namespace n on n.oid = c.relnamespace
         where n.nspname = ${schema} and c.relname = ${LEDGER_TABLE} and c.relkind = 'r'`,
  );
  if (CountRowSchema.parse(exists.rows[0]).n === 0) return 0;
  const counted = await db.execute(
    sql`select count(*)::int as n from ${sql.identifier(schema)}.${sql.identifier(LEDGER_TABLE)}`,
  );
  return CountRowSchema.parse(counted.rows[0]).n;
}

function reportConnectionError(error: unknown): void {
  process.stderr.write(
    `${JSON.stringify({ event: 'db_migrate_connection_error', ...safeErrorParts(error) })}\n`,
  );
}

// drizzle wickelt den Fehler einer Abfrage ein; sein Text traegt die ganze SQL-Anweisung. Weiter geht der
// Fehler des Treibers mit SQLSTATE, damit der Aufrufer Klasse und Code melden kann.
function driverError(error: unknown): unknown {
  return error instanceof DrizzleQueryError && error.cause !== undefined ? error.cause : error;
}

export async function migrateDatabase(
  config: MigrationConnectionConfig,
  options: MigrateDatabaseOptions = {},
): Promise<MigrateDatabaseResult> {
  const schema = options.migrationsSchema ?? LEDGER_SCHEMA;
  const client = new Client(config);
  // Ohne Zuhoerer beendet ein Verbindungsabriss den Prozess als unbehandelter Fehler; die laufende
  // Abfrage scheitert ohnehin selbst.
  client.on('error', reportConnectionError);
  try {
    await client.connect();
    const db = drizzle(client);
    const roles = await checkRequiredRoles(db, options.requiredRoles ?? DEFAULT_REQUIRED_ROLES);
    if (!roles.ok) return roles;
    const before = await ledgerRows(db, schema);
    try {
      await migrate(db, {
        migrationsFolder: options.migrationsFolder ?? MIGRATIONS_FOLDER,
        migrationsSchema: schema,
      });
    } catch (error) {
      // Die Transaktion ist zurueckgerollt: Kein Schritt ist angewandt, ein neuer Versuch ist gefahrlos. Eine
      // Verklemmung mit einer anderen Sitzung (40P01) gilt wie die abgelaufene Sperrfrist: eine Tabelle war belegt.
      if (isLockConflict(error)) return { ok: false, error: 'lock_timeout' };
      throw error;
    }
    const after = await ledgerRows(db, schema);
    return { ok: true, applied: after - before };
  } catch (error) {
    throw driverError(error);
  } finally {
    // Ein Fehler beim Abbau aendert nichts am Ergebnis; er wird wie ein Verbindungsfehler gemeldet.
    await client.end().catch(reportConnectionError);
  }
}
