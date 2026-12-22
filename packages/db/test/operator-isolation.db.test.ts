import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import {
  OPERATOR_TABLE_GRANTS,
  POSTGIS_READ_ONLY_RELATIONS,
  type OperatorTableGrant,
} from '@fluvo/db/maintenance';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { APP_ROLE } from './helpers/grants.js';
import { operatorGrantProblems, passableOperatorRights } from './helpers/operator-rights.js';
import {
  PER_TENANT_TABLE_RULES,
  perTenantPolicyProblems,
  type PerTenantTableRules,
} from './helpers/per-tenant-policies.js';
import { seedTenant } from './helpers/seed.js';

// Der Betreiber-Bereich und die Restaurants sind auf Datenbank-Ebene getrennt (ADR 0069 A, Regel 6 mit
// der dort zugestimmten Ausnahme). Geprüft wird mit einer Positivliste: Die Rolle `fluvo_operator` hat —
// selbst oder über PUBLIC — auf keine Relation in irgendeinem Schema irgendein Recht, außer auf die unten
// ausdrücklich genannten. Ausgenommen sind nur die Kataloge von PostgreSQL selbst (`pg_catalog`,
// `information_schema`, `pg_toast*`): Sie beschreiben Objekte, enthalten aber keine Zeilen eines Restaurants. Eine neue Tabelle, View oder Sequenz, die ihr ein Recht gibt, macht den Test rot,
// ohne dass jemand an sie denken muss.

const OPERATOR_ROLE = 'fluvo_operator';

// Die Tabellen des Betreiber-Bereichs und die Nachschlage-Objekte von PostGIS, als `schema.name` aus derselben
// Positivliste, die der Umbau-Läufer vor jedem Umbau prüft. Ein neuer Eintrag dort braucht eine Begründung: was die
// Rolle darf und warum sie es braucht. Die Erweiterung PostGIS gibt PUBLIC Leserecht auf ihre Nachschlage-Objekte,
// und die Geo-Funktionen lesen `spatial_ref_sys` mit den Rechten des Aufrufers — ein Entzug für PUBLIC träfe auch
// `fluvo_app`. Sie enthalten nur Bezugssysteme und Katalog-Angaben (welche Tabelle hat welche Geo-Spalte), keine
// Daten eines Restaurants. Erlaubt ist dort nur Lesen; geprüft unten. Ihre Namen stehen hier noch einmal wörtlich: Käme
// in die Liste des Umbau-Läufers ein weiterer hinzu, erlaubte sie der Rolle sonst still eine fremde Relation.
const OPERATOR_RELATIONS = Object.keys(OPERATOR_TABLE_GRANTS);
const POSTGIS_LOOKUPS = [
  'public.geography_columns',
  'public.geometry_columns',
  'public.spatial_ref_sys',
];

const unqualified = (names: readonly string[]): string[] =>
  names.map((name) => {
    if (!name.startsWith('public.')) throw new Error(`expected a relation in public: ${name}`);
    return name.slice('public.'.length);
  });
// Kurznamen in `public`, für Abfragen auf `relname`.
const POSTGIS_PUBLIC_LOOKUPS = unqualified(POSTGIS_LOOKUPS);

// Alle Arten von Relationen: Tabellen, partitionierte Tabellen, Views, Materialized Views, Sequenzen,
// Fremdtabellen.
const RELATION_KINDS = ['r', 'p', 'v', 'm', 'S', 'f'];

// Alle Rechte-Arten einer Relation (PostgreSQL 17), einzelner Spalten und einer Sequenz. Eine Liste mit
// Kommas fragt „irgendeines davon“.
const ANY_TABLE_PRIVILEGE =
  'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
const ANY_COLUMN_PRIVILEGE = 'SELECT, INSERT, UPDATE, REFERENCES';
const ANY_SEQUENCE_PRIVILEGE = 'USAGE, SELECT, UPDATE';
const ANY_WRITE_PRIVILEGE = 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';

// Fester SQL-Ausdruck für die geprüften Schemas: alle außer den Katalogen von PostgreSQL. `\_` im Muster ist
// ein wörtlicher Unterstrich: Es trifft `pg_toast` und `pg_toast_temp_N`.
const CHECKED_SCHEMA = String.raw`n.nspname not in ('pg_catalog', 'information_schema')
                        and n.nspname not like 'pg\_toast%'`;

// Relationen als `schema.name`, damit ein Recht außerhalb von `public` nicht mit einer gleichnamigen
// Tabelle in `public` verwechselt wird.
async function relationsInCheckedSchemas(client: DbClient): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where ${CHECKED_SCHEMA} and c.relkind = any($1::"char"[])
      order by 1`,
    [RELATION_KINDS],
  );
  return result.rows.map((row) => row.name);
}

// Relationen aller geprüften Schemas, auf die `role` irgendein Recht hat, selbst oder über PUBLIC.
async function relationsWithAnyRight(client: DbClient, role: string): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where ${CHECKED_SCHEMA}
        and c.relkind = any($2::"char"[])
        and case when c.relkind = 'S'
                 then has_sequence_privilege($1, c.oid, $5)
                 else has_table_privilege($1, c.oid, $3) or has_any_column_privilege($1, c.oid, $4)
            end
      order by 1`,
    [role, RELATION_KINDS, ANY_TABLE_PRIVILEGE, ANY_COLUMN_PRIVILEGE, ANY_SEQUENCE_PRIVILEGE],
  );
  return result.rows.map((row) => row.name);
}

// SECURITY-DEFINER-Funktionen aller geprüften Schemas, die `role` ausführen darf. Eine solche Funktion liefe mit
// den Rechten ihres Eigentümers und gäbe so an der Positivliste vorbei Daten heraus.
async function definerFunctionsFor(client: DbClient, role: string): Promise<string[]> {
  const result = await client.query<{ fn: string }>(
    `select n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' as fn
       from pg_proc p
       join pg_namespace n on n.oid = p.pronamespace
      where ${CHECKED_SCHEMA} and p.prosecdef and has_function_privilege($1, p.oid, 'EXECUTE')
      order by 1`,
    [role],
  );
  return result.rows.map((row) => row.fn);
}

// Eigene Trigger und Regeln auf `tables` in `public`. Beide liefen bei einem erlaubten Schreiben mit und könnten es
// umlenken oder Werte weiterreichen, ohne dass ein Recht oder eine Policy auffiele. Nicht gezählt werden die Trigger der
// Fremdschlüssel (`tgisinternal`) und die Regel, aus der eine Sicht besteht (`_RETURN`).
async function triggersAndRules(client: DbClient, tables: readonly string[]): Promise<string[]> {
  const result = await client.query<{ found: string }>(
    `select c.relname || ': trigger ' || t.tgname as found
       from pg_trigger t
       join pg_class c on c.oid = t.tgrelid
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1::text[]) and not t.tgisinternal
     union all
     select c.relname || ': rule ' || r.rulename
       from pg_rewrite r
       join pg_class c on c.oid = r.ev_class
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1::text[]) and r.rulename <> '_RETURN'
      order by 1`,
    [tables],
  );
  return result.rows.map((row) => row.found);
}

// Die Betreiber-Tabellen, abgeleitet statt aufgezählt: alles in `public`, worauf `fluvo_operator` ein Recht
// hat, außer den Nachschlage-Objekten von PostGIS. Rechte außerhalb von `public` meldet die Positivliste.
async function derivedOperatorRelations(client: DbClient): Promise<string[]> {
  return (await relationsWithAnyRight(client, OPERATOR_ROLE))
    .filter((name) => name.startsWith('public.'))
    .map((name) => name.slice('public.'.length))
    .filter((name) => !POSTGIS_PUBLIC_LOOKUPS.includes(name));
}

// Zwei Sorten Betreiber-Tabellen (ADR 0069, Nachtrag 2026-12-10): reine Betreiber-Tabellen ohne `tenant_id` und
// Tabellen je Restaurant, die `fluvo_operator` über alle Restaurants liest. Die Sorte steht in der Positivliste.
async function derivedOperatorRelationsOfKind(
  client: DbClient,
  kind: OperatorTableGrant['kind'],
): Promise<string[]> {
  const ofKind = unqualified(
    Object.entries(OPERATOR_TABLE_GRANTS)
      .filter(([, grant]) => grant.kind === kind)
      .map(([name]) => name),
  );
  return (await derivedOperatorRelations(client)).filter((name) => ofKind.includes(name));
}

// Schemas, die `fluvo_operator` benutzen darf. `public` trägt die Betreiber-Tabellen und PostGIS. `pg_catalog`
// braucht jede Abfrage (Typen, Operatoren, Funktionen); `information_schema` gibt PostgreSQL PUBLIC von sich aus
// frei, und es zeigt nur Objekte, auf die die Rolle selbst ein Recht hat.
const OPERATOR_USABLE_SCHEMAS = ['information_schema', 'pg_catalog', 'public'];

describe('fluvo_operator in the catalogue', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Gegenprobe: Die Abfrage sieht Tabellen, Views und Sequenzen auch außerhalb von `public` (das Ledger der
  // Migrationen) — sonst bewiese die Liste unten nichts.
  it('sees tables, views and sequences of every checked schema', async () => {
    const relations = await relationsInCheckedSchemas(migrator);
    expect(relations).toContain('public.orders');
    expect(relations).toContain('public.geometry_columns');
    expect(relations).toContain('public.operator_audit_log_seq_seq');
    expect(relations).toContain('drizzle.__drizzle_migrations');
  });

  it('privilege: has a right on no relation in any schema except the listed operator tables and PostGIS lookups', async () => {
    expect(await relationsWithAnyRight(migrator, OPERATOR_ROLE)).toEqual(
      [...OPERATOR_RELATIONS, ...POSTGIS_LOOKUPS].sort(),
    );
  });

  it('finds exactly the three PostGIS lookups in the list of the migration run', () => {
    expect([...POSTGIS_READ_ONLY_RELATIONS].sort()).toEqual(POSTGIS_LOOKUPS);
  });

  // Über alle Schemas, auch die Kataloge: Ohne USAGE bleibt ein Schema für die Rolle verschlossen, und mit
  // CREATE könnte sie Objekte anlegen, die ein anderer später aufruft.
  it('may use only public and the catalogues of PostgreSQL, and create in no schema', async () => {
    const result = await migrator.query<{ nspname: string; can_use: boolean; can_create: boolean }>(
      `select n.nspname,
              has_schema_privilege($1, n.oid, 'USAGE') as can_use,
              has_schema_privilege($1, n.oid, 'CREATE') as can_create
         from pg_namespace n
        order by n.nspname`,
      [OPERATOR_ROLE],
    );
    // Gegenprobe: Auch Schemas, die sie nicht benutzen darf, stehen in der Liste.
    expect(result.rows.map((row) => row.nspname)).toEqual(
      expect.arrayContaining(['drizzle', 'pg_toast', ...OPERATOR_USABLE_SCHEMAS]),
    );
    expect(result.rows.filter((row) => row.can_use).map((row) => row.nspname)).toEqual(
      OPERATOR_USABLE_SCHEMAS,
    );
    expect(result.rows.filter((row) => row.can_create).map((row) => row.nspname)).toEqual([]);
  });

  it('may only read the PostGIS lookups', async () => {
    const result = await migrator.query<{
      relname: string;
      can_write: boolean;
    }>(
      `select c.relname,
              has_table_privilege($1, c.oid, $3)
                or has_any_column_privilege($1, c.oid, 'INSERT, UPDATE, REFERENCES') as can_write
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relname = any($2::text[])
        order by c.relname`,
      [OPERATOR_ROLE, POSTGIS_PUBLIC_LOOKUPS, ANY_WRITE_PRIVILEGE],
    );
    expect(result.rows).toEqual(
      [...POSTGIS_PUBLIC_LOOKUPS].sort().map((relname) => ({ relname, can_write: false })),
    );
  });

  it('may execute no SECURITY DEFINER function in any schema', async () => {
    expect(await definerFunctionsFor(migrator, OPERATOR_ROLE)).toEqual([]);
  });

  // Gegenprobe: Eine solche Funktion, nur in einer zurückgerollten Transaktion angelegt, findet die Abfrage —
  // sonst bewiese die leere Liste oben nichts. Funktionen darf PUBLIC von sich aus ausführen.
  it('finds a SECURITY DEFINER function that fluvo_operator may execute', async () => {
    await migrator.query('begin');
    try {
      await migrator.query(
        `create function public.operator_isolation_probe() returns int
           language sql security definer as 'select 1'`,
      );
      expect(await definerFunctionsFor(migrator, OPERATOR_ROLE)).toEqual([
        'public.operator_isolation_probe()',
      ]);
    } finally {
      await migrator.query('rollback');
    }
  });

  it('has exactly the listed rights on its tables, none beyond and none missing', async () => {
    expect(await operatorGrantProblems(migrator, OPERATOR_TABLE_GRANTS)).toEqual([]);
  });

  // Sonst könnte die Rolle etwa `fluvo_app` selbst ein Leserecht auf Betreiber-Daten geben.
  it('can pass none of its rights on tables and views on to another role', async () => {
    expect(await passableOperatorRights(migrator)).toEqual([]);
  });
});

describe('operator tables derived from the rights of fluvo_operator', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('are each listed with one of the two kinds', async () => {
    const tables = await derivedOperatorRelations(migrator);
    const operatorOnly = await derivedOperatorRelationsOfKind(migrator, 'operator_only');
    const perTenant = await derivedOperatorRelationsOfKind(migrator, 'per_tenant');
    expect(operatorOnly.length).toBeGreaterThan(0);
    expect(perTenant.length).toBeGreaterThan(0);
    expect([...operatorOnly, ...perTenant].sort()).toEqual([...tables].sort());
  });

  it('carry no trigger and no rule of their own', async () => {
    const tables = await derivedOperatorRelations(migrator);
    expect(tables).toContain('operator_billing_details');
    expect(await triggersAndRules(migrator, tables)).toEqual([]);
  });

  // Gegenprobe an zwei Probe-Objekten, die es nur in einer zurückgerollten Transaktion gibt: Trigger und Regel werden
  // gefunden, der Fremdschlüssel und die Sicht selbst nicht.
  it('would be found with a trigger or a rule', async () => {
    await migrator.query('begin');
    try {
      for (const statement of [
        `create table public.trigger_guard_probe (
           id int primary key, parent int references public.trigger_guard_probe (id))`,
        `create view public.rule_guard_probe as select id from public.trigger_guard_probe`,
      ]) {
        await migrator.query(statement);
      }
      const probes = ['rule_guard_probe', 'trigger_guard_probe'];
      expect(await triggersAndRules(migrator, probes)).toEqual([]);
      for (const statement of [
        `create function public.trigger_guard_probe() returns trigger
           language plpgsql as 'begin return new; end'`,
        `create trigger extra before insert on public.trigger_guard_probe
           for each row execute function public.trigger_guard_probe()`,
        `create rule extra as on insert to public.trigger_guard_probe do also select 1`,
        `create rule extra as on delete to public.rule_guard_probe do instead nothing`,
      ]) {
        await migrator.query(statement);
      }
      expect(await triggersAndRules(migrator, probes)).toEqual([
        'rule_guard_probe: rule extra',
        'trigger_guard_probe: rule extra',
        'trigger_guard_probe: trigger extra',
      ]);
    } finally {
      await migrator.query('rollback');
    }
  });
});

describe('operator-only tables (no tenant_id)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carry no tenant_id', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'operator_only');
    expect(tables.length).toBeGreaterThan(0);
    const withTenantId = await migrator.query<{ relname: string }>(
      `select c.relname
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
                            and a.attnum > 0 and not a.attisdropped
        where c.relname = any($1::text[])`,
      [tables],
    );
    expect(withTenantId.rows).toEqual([]);
  });

  it('give fluvo_app no right of any kind', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'operator_only');
    expect(tables.length).toBeGreaterThan(0);
    const appRelations = await relationsWithAnyRight(migrator, APP_ROLE);
    expect(tables.filter((name) => appRelations.includes(name))).toEqual([]);
  });

  it('have row level security enabled and forced, and every policy is exactly for fluvo_operator', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'operator_only');
    expect(tables.length).toBeGreaterThan(0);
    const result = await migrator.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      policies: number;
      foreign_policies: number;
    }>(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (select count(*)::int from pg_policy p where p.polrelid = c.oid) as policies,
              -- Eine Policy für PUBLIC (Rolle 0), für mehrere Rollen oder für eine andere Rolle.
              (select count(*)::int from pg_policy p
                where p.polrelid = c.oid
                  and p.polroles <> array[(select oid from pg_roles where rolname = $2)]::oid[])
                as foreign_policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relname = any($1::text[])
        order by c.relname`,
      [tables, OPERATOR_ROLE],
    );
    expect(result.rows.map((row) => row.relname)).toEqual(tables);
    for (const row of result.rows) {
      expect(row.relrowsecurity, `${row.relname}: relrowsecurity`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname}: relforcerowsecurity`).toBe(true);
      expect(row.policies, `${row.relname}: policy count`).toBeGreaterThanOrEqual(1);
      expect(row.foreign_policies, `${row.relname}: policies for other roles`).toBe(0);
    }
  });

  // Eingefügt werden Handlung, Konto, Weg, Kunde und geänderte Feldnamen (ADR 0071 Punkt 6 und Nachtrag 2026-12-16, ADR
  // 0069 Nachtrag 2026-12-10); Nummer und Zeitpunkt setzt die Datenbank.
  it('let fluvo_operator only read and append to the audit log, and insert only action, account, way, customer and changed fields', async () => {
    const result = await migrator.query<{
      can_select: boolean;
      can_insert_table: boolean;
      can_insert_action: boolean;
      can_insert_other: boolean;
      can_change: boolean;
      can_change_column: boolean;
    }>(
      `select has_table_privilege($1, 'public.operator_audit_log', 'SELECT') as can_select,
              has_table_privilege($1, 'public.operator_audit_log', 'INSERT') as can_insert_table,
              has_column_privilege($1, 'public.operator_audit_log', 'action', 'INSERT')
                and has_column_privilege($1, 'public.operator_audit_log', 'account_id', 'INSERT')
                and has_column_privilege($1, 'public.operator_audit_log', 'via', 'INSERT')
                and has_column_privilege($1, 'public.operator_audit_log', 'customer_tenant_id', 'INSERT')
                and has_column_privilege($1, 'public.operator_audit_log', 'changed_fields', 'INSERT')
                as can_insert_action,
              has_column_privilege($1, 'public.operator_audit_log', 'seq', 'INSERT')
                or has_column_privilege($1, 'public.operator_audit_log', 'occurred_at', 'INSERT')
                as can_insert_other,
              has_table_privilege($1, 'public.operator_audit_log',
                                  'UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN') as can_change,
              has_any_column_privilege($1, 'public.operator_audit_log', 'UPDATE, REFERENCES')
                as can_change_column`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([
      {
        can_select: true,
        can_insert_table: false,
        can_insert_action: true,
        can_insert_other: false,
        can_change: false,
        can_change_column: false,
      },
    ]);
  });

  // Eine Fassung der Preisliste wird nie geändert oder gelöscht; Kennung, Nummer und Zeitpunkt setzt die Datenbank.
  it('let fluvo_operator only read the price list and append to it, without id, number and time', async () => {
    const result = await migrator.query<{ column_name: string; can_insert: boolean }>(
      `select a.attname as column_name, has_column_privilege($1, a.attrelid, a.attnum, 'INSERT') as can_insert
         from pg_attribute a
        where a.attrelid = 'public.operator_price_list_versions'::regclass
          and a.attnum > 0 and not a.attisdropped`,
      [OPERATOR_ROLE],
    );
    expect(
      result.rows
        .filter((row) => !row.can_insert)
        .map((row) => row.column_name)
        .sort(),
    ).toEqual(['created_at', 'id', 'seq']);
    expect(result.rows.filter((row) => row.can_insert)).toHaveLength(10);
    const rights = await migrator.query<{ can_select: boolean; can_change: boolean }>(
      `select has_table_privilege($1, 'public.operator_price_list_versions', 'SELECT') as can_select,
              has_table_privilege($1, 'public.operator_price_list_versions',
                                  'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN')
                or has_any_column_privilege($1, 'public.operator_price_list_versions', 'UPDATE, REFERENCES')
                as can_change`,
      [OPERATOR_ROLE],
    );
    expect(rights.rows).toEqual([{ can_select: true, can_change: false }]);
  });

  // Ändern nur die Spalten der Anmeldung (ADR 0071 Punkt 6); `login_name`, `id` und `created_at` nie.
  it('let fluvo_operator read and create operator accounts and change only the sign-in columns', async () => {
    const result = await migrator.query<{
      can_select: boolean;
      can_insert: boolean;
      can_change: boolean;
      can_change_fixed_column: boolean;
      can_change_sign_in_column: boolean;
    }>(
      `select has_table_privilege($1, 'public.operator_accounts', 'SELECT') as can_select,
              has_table_privilege($1, 'public.operator_accounts', 'INSERT') as can_insert,
              has_table_privilege($1, 'public.operator_accounts',
                                  'UPDATE, DELETE, TRUNCATE, TRIGGER, MAINTAIN') as can_change,
              has_column_privilege($1, 'public.operator_accounts', 'login_name', 'UPDATE')
                or has_column_privilege($1, 'public.operator_accounts', 'id', 'UPDATE')
                or has_column_privilege($1, 'public.operator_accounts', 'created_at', 'UPDATE')
                as can_change_fixed_column,
              has_column_privilege($1, 'public.operator_accounts', 'locked_at', 'UPDATE')
                as can_change_sign_in_column`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([
      {
        can_select: true,
        can_insert: true,
        can_change: false,
        can_change_fixed_column: false,
        can_change_sign_in_column: true,
      },
    ]);
  });

  it('have one policy per command instead of one for all commands', async () => {
    const tables = await derivedOperatorRelations(migrator);
    const result = await migrator.query<{ relname: string }>(
      `select c.relname
         from pg_policy p
         join pg_class c on c.oid = p.polrelid
        where c.relname = any($1::text[]) and p.polcmd = '*'
        order by c.relname`,
      [tables],
    );
    expect(result.rows).toEqual([]);
  });
});
describe('per-tenant tables read across all restaurants (tenant_id)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carry tenant_id', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'per_tenant');
    expect(tables.length).toBeGreaterThan(0);
    const withTenantId = await migrator.query<{ relname: string }>(
      `select c.relname
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
                            and a.attnum > 0 and not a.attisdropped
        where c.relname = any($1::text[])
        order by c.relname`,
      [tables],
    );
    expect(withTenantId.rows.map((row) => row.relname)).toEqual([...tables].sort());
  });

  it('have row level security enabled and forced and one read policy for fluvo_operator', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'per_tenant');
    expect(tables.length).toBeGreaterThan(0);
    const result = await migrator.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      operator_read_policies: number;
    }>(
      `select c.relname, c.relrowsecurity, c.relforcerowsecurity,
              (select count(*)::int from pg_policy p
                where p.polrelid = c.oid and p.polcmd = 'r'
                  and p.polroles = array[(select oid from pg_roles where rolname = $2)]::oid[])
                as operator_read_policies
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relname = any($1::text[])
        order by c.relname`,
      [tables, OPERATOR_ROLE],
    );
    expect(result.rows.map((row) => row.relname)).toEqual([...tables].sort());
    for (const row of result.rows) {
      expect(row.relrowsecurity, `${row.relname}: relrowsecurity`).toBe(true);
      expect(row.relforcerowsecurity, `${row.relname}: relforcerowsecurity`).toBe(true);
      expect(row.operator_read_policies, `${row.relname}: read policy`).toBe(1);
    }
  });

  // Nur `fluvo_operator` liest über alle Restaurants. `fluvo_app` hat kein Recht, jede andere lesende Policy ist an das
  // Restaurant des Kontexts gebunden, keine gilt für PUBLIC. Schreiben darf die Eigentümerin für das Restaurant des
  // Kontexts oder, wo gelistet, der Betreiber für den Kunden seiner Transaktion (ADR 0069, Nachtrag 2026-12-16).
  it('give fluvo_app no right, bind every other policy and let only the listed role write', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'per_tenant');
    expect(tables.length).toBeGreaterThan(0);
    expect(await perTenantPolicyProblems(migrator, tables, PER_TENANT_TABLE_RULES)).toEqual([]);
  });

  it('let fluvo_operator read them all and write only the billing details and the contract versions', async () => {
    const tables = await derivedOperatorRelationsOfKind(migrator, 'per_tenant');
    expect(tables.length).toBeGreaterThan(0);
    const result = await migrator.query<{
      relname: string;
      can_select: boolean;
      can_write: boolean;
    }>(
      `select c.relname,
              has_table_privilege($2, c.oid, 'SELECT') as can_select,
              has_table_privilege($2, c.oid, $3)
                or has_any_column_privilege($2, c.oid, 'INSERT, UPDATE, REFERENCES') as can_write
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relname = any($1::text[])
        order by c.relname`,
      [tables, OPERATOR_ROLE, ANY_WRITE_PRIVILEGE],
    );
    expect(result.rows.filter((row) => !row.can_select)).toEqual([]);
    expect(result.rows.filter((row) => row.can_write).map((row) => row.relname)).toEqual([
      'operator_billing_details',
      'operator_contract_versions',
    ]);
  });

  // Die Spalten stehen hier wörtlich und nicht aus der Positivliste: So fällt ein weiteres Recht auch auf, wenn jemand
  // Datenbank und Liste zusammen erweitert. Kennung und Anlagezeit sind nie änderbar, gelöscht wird nie.
  it('let fluvo_operator create and change billing details by column, never move or delete them', async () => {
    const fields = [
      'city',
      'company_name',
      'contact_email',
      'contact_name',
      'contact_phone',
      'country',
      'postal_code',
      'street',
      'tax_number',
      'vat_id',
    ];
    const columns = await migrator.query<{ insertable: string[]; updatable: string[] }>(
      `select array(select a.attname::text from pg_attribute a
                     where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege($1, t.oid, a.attnum, 'INSERT') order by 1) as insertable,
              array(select a.attname::text from pg_attribute a
                     where a.attrelid = t.oid and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege($1, t.oid, a.attnum, 'UPDATE') order by 1) as updatable
         from (select 'public.operator_billing_details'::regclass::oid as oid) t`,
      [OPERATOR_ROLE],
    );
    expect(columns.rows[0]?.insertable.sort()).toEqual([...fields, 'tenant_id'].sort());
    expect(columns.rows[0]?.updatable.sort()).toEqual([...fields, 'version'].sort());
    const table = await migrator.query<{ on_table: boolean; references_column: boolean }>(
      `select has_table_privilege($1, 'public.operator_billing_details', $2) as on_table,
              has_any_column_privilege($1, 'public.operator_billing_details', 'REFERENCES')
                as references_column`,
      [OPERATOR_ROLE, ANY_WRITE_PRIVILEGE],
    );
    expect(table.rows).toEqual([{ on_table: false, references_column: false }]);
  });
});

// Gegenproben für den Wächter oben: eine Probe-Tabelle der Sorte `per_tenant`, gebaut wie das Verzeichnis der
// Restaurants und nur in einer zurückgerollten Transaktion angelegt. Richtig gebaut meldet er nichts; jede einzelne
// Abweichung meldet er — sonst bewiese die leere Liste oben nichts.
describe('guard of the per-tenant tables', () => {
  const PROBE = 'per_tenant_guard_probe';
  const BOUND = `tenant_id = current_setting('app.tenant_id')::uuid`;
  // Die erwarteten Schreibwege der Probe, wie `pg_get_expr` sie wiedergibt: anlegen für das Restaurant des Kontexts
  // und dessen Namen leeren, nur über die Spalte `name`.
  const BOUND_EXPR = `(tenant_id = (current_setting('app.tenant_id'::text))::uuid)`;
  const PROBE_RULES: PerTenantTableRules = {
    writePolicies: [
      { role: 'owner', command: 'INSERT', using: null, check: BOUND_EXPR },
      {
        role: 'owner',
        command: 'UPDATE',
        using: BOUND_EXPR,
        check: `((name IS NULL) AND ${BOUND_EXPR})`,
      },
    ],
    ownerUpdateColumns: ['name'],
  };
  // Eine Rolle neben Eigentümerin, `fluvo_operator` und `fluvo_app`, die es in jeder PostgreSQL-Datenbank gibt.
  const THIRD_ROLE = 'pg_monitor';
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Die Anweisungen stehen fest im Test; der Tabellenname ist die Konstante oben.
  async function problemsWith(extra: string | undefined): Promise<string[]> {
    await migrator.query('begin');
    try {
      await migrator.query(
        `create table public.${PROBE} (tenant_id uuid not null, name text, created_at timestamptz)`,
      );
      await migrator.query(`revoke all on public.${PROBE} from public`);
      await migrator.query(`revoke update, delete, truncate on public.${PROBE} from current_user`);
      await migrator.query(`alter table public.${PROBE} enable row level security`);
      await migrator.query(`alter table public.${PROBE} force row level security`);
      await migrator.query(
        `create policy operator_read on public.${PROBE} for select to ${OPERATOR_ROLE} using (true)`,
      );
      await migrator.query(
        `create policy tenant_create on public.${PROBE} for insert to current_user with check (${BOUND})`,
      );
      await migrator.query(
        `create policy tenant_clear_name on public.${PROBE} for update to current_user
           using (${BOUND}) with check (name is null and ${BOUND})`,
      );
      await migrator.query(`grant select on public.${PROBE} to ${OPERATOR_ROLE}`);
      await migrator.query(`grant update (name) on public.${PROBE} to current_user`);
      if (extra !== undefined) await migrator.query(extra);
      return await perTenantPolicyProblems(migrator, [PROBE], { [PROBE]: PROBE_RULES });
    } finally {
      await migrator.query('rollback');
    }
  }

  it('reports nothing for a table built like the tenant directory', async () => {
    expect(await problemsWith(undefined)).toEqual([]);
  });

  it('reports a table without listed write rules', async () => {
    await migrator.query('begin');
    try {
      await migrator.query(`create table public.${PROBE} (tenant_id uuid not null)`);
      await migrator.query(`revoke update, delete, truncate on public.${PROBE} from current_user`);
      expect(await perTenantPolicyProblems(migrator, [PROBE], {})).toEqual([
        `${PROBE}: no expected writes listed`,
      ]);
    } finally {
      await migrator.query('rollback');
    }
  });

  it.each([
    [
      'a right for fluvo_app',
      `grant select on public.${PROBE} to ${APP_ROLE}`,
      `${PROBE}: right for ${APP_ROLE}`,
    ],
    [
      'a column right for fluvo_app',
      `grant insert (name) on public.${PROBE} to ${APP_ROLE}`,
      `${PROBE}: right for ${APP_ROLE}`,
    ],
    [
      'a right for a third role',
      `grant select on public.${PROBE} to ${THIRD_ROLE}`,
      `${PROBE}: right for ${THIRD_ROLE}`,
    ],
    [
      'a column right for a third role',
      `grant select (tenant_id) on public.${PROBE} to ${THIRD_ROLE}`,
      `${PROBE}: right for ${THIRD_ROLE}`,
    ],
    // Über PUBLIC bekommt auch `fluvo_app` das Recht.
    [
      'a right for PUBLIC',
      `grant select on public.${PROBE} to public`,
      [`${PROBE}: right for ${APP_ROLE}`, `${PROBE}: right for PUBLIC`],
    ],
    [
      'delete for the owner',
      `grant delete on public.${PROBE} to current_user`,
      `${PROBE}: owner may delete`,
    ],
    [
      'truncate for the owner',
      `grant truncate on public.${PROBE} to current_user`,
      `${PROBE}: owner may truncate`,
    ],
    [
      'an update right of the owner on another column',
      `grant update (created_at) on public.${PROBE} to current_user`,
      `${PROBE}: owner may update column created_at`,
    ],
    [
      'an update right of the owner on the whole table',
      `grant update on public.${PROBE} to current_user`,
      `${PROBE}: owner may update the whole table`,
    ],
    [
      'an unbound read policy for the owner',
      `create policy leak on public.${PROBE} for select to current_user using (true)`,
      `${PROBE}.leak: read not bound to the restaurant`,
    ],
    [
      'a bound change policy for the owner that does not only clear the name',
      `create policy loose on public.${PROBE} for update to current_user using (${BOUND})`,
      `${PROBE}.loose: write not expected`,
    ],
    [
      'a bound delete policy for the owner',
      `create policy loose on public.${PROBE} for delete to current_user using (${BOUND})`,
      `${PROBE}.loose: write not expected`,
    ],
    [
      'a bound policy for all commands for the owner',
      `create policy loose on public.${PROBE} for all to current_user using (${BOUND})`,
      `${PROBE}.loose: write not expected`,
    ],
    [
      'an expected write policy that is missing',
      `drop policy tenant_clear_name on public.${PROBE}`,
      `${PROBE}: expected UPDATE policy missing`,
    ],
    [
      'an unbound read policy for another role',
      `create policy leak on public.${PROBE} for select to ${APP_ROLE} using (true)`,
      `${PROBE}.leak: read not bound to the restaurant`,
    ],
    [
      'an unbound read policy for fluvo_operator together with another role',
      `create policy leak on public.${PROBE} for select to ${OPERATOR_ROLE}, ${APP_ROLE} using (true)`,
      `${PROBE}.leak: read not bound to the restaurant`,
    ],
    [
      'a bound read policy for PUBLIC',
      `create policy leak on public.${PROBE} for select using (${BOUND})`,
      `${PROBE}.leak: policy for PUBLIC`,
    ],
    [
      'a bound write policy for another role',
      `create policy app_write on public.${PROBE} for insert to ${APP_ROLE} with check (${BOUND})`,
      `${PROBE}.app_write: write not only for the owner`,
    ],
    [
      'a write policy that names the context but is not bound to it',
      `create policy loose on public.${PROBE} for insert to current_user
         with check (${BOUND} or tenant_id is not null)`,
      `${PROBE}.loose: write not expected`,
    ],
    [
      'an unbound change policy for the owner',
      `create policy loose on public.${PROBE} for update to current_user using (true)`,
      `${PROBE}.loose: write not expected`,
    ],
  ])('reports %s', async (_label, extra, problem) => {
    expect([...(await problemsWith(extra))].sort()).toEqual([problem].flat().sort());
  });
});

// Die Policies der Restaurant-Tabellen gelten für PUBLIC und lesen `current_setting('app.tenant_id')`.
// PostgreSQL wertet diesen Ausdruck beim Planen aus, also vor der Prüfung des Tabellenrechts: Ohne
// Restaurant-Kontext scheitert die Abfrage deshalb schon an der Einstellung — 42704, solange sie in der
// Sitzung nie gesetzt war, 22P02, wenn sie nach einer früheren Transaktion leer zurückbleibt. Welcher der
// beiden Codes kommt, hängt nur vom Verlauf der Verbindung ab; abgelehnt wird in beiden Fällen. Erst mit
// gültigem Kontext erreicht die Abfrage die Rechteprüfung und scheitert dort mit 42501 — das belegt,
// dass auch ein vorgegebenes Restaurant dem Betreiber-Zugang keine Daten öffnet (ADR 0069 A).
//
// Die Fälle ohne Kontext belegen deshalb kein fehlendes Recht, nur dass die Abfrage vorher scheitert. Rechte-Beweise
// sind die Fälle mit `privilege` im Namen (42501 bei gültigem Kontext) und die Positivliste im Katalog oben.
const MISSING_CONTEXT_CODES = ['42704', '22P02'];
const PROBED_RESTAURANT_TABLES = ['orders', 'order_events', 'customers', 'order_customer_details'];

describe('connected as fluvo_operator', () => {
  let operator: DbClient;
  let migrator: DbClient;
  let tenantId: string;
  // Ein erfundenes Konto, an dem die Protokollzeilen dieses Blocks hängen (ADR 0071 Punkt 6).
  const accountId = randomUUID();
  const action = 'operator.signed_in';

  beforeAll(async () => {
    operator = await connectOperator();
    migrator = await connectMigrator();
    tenantId = (await seedTenant(migrator, { name: 'Test-Pizzeria Betreiber-Probe (erfunden)' }))
      .id;
    await operator.query(
      `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
       values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
      [accountId, `op.${accountId.slice(0, 8)}`],
    );
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it('privilege: cannot read tenants (SQLSTATE 42501)', async () => {
    await expect(operator.query(`select 1 from tenants limit 1`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it.each(PROBED_RESTAURANT_TABLES)(
    'fails to query %s without a restaurant context, before any privilege check (SQLSTATE 42704 or 22P02)',
    async (table) => {
      // Der Tabellenname kommt aus der festen Liste oben, nicht aus einer Eingabe.
      const error: unknown = await operator.query(`select 1 from ${table} limit 1`).then(
        () => undefined,
        (failure: unknown) => failure,
      );
      expect(MISSING_CONTEXT_CODES).toContain(pgError(error).code);
    },
  );

  it.each(PROBED_RESTAURANT_TABLES)(
    'privilege: cannot read %s even with a valid restaurant context (SQLSTATE 42501)',
    async (table) => {
      await expect(
        runAsTenant(operator, tenantId, () => operator.query(`select 1 from ${table} limit 1`)),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it.each([
    ['insert into', `insert into orders default values`],
    ['update', `update orders set tenant_id = tenant_id`],
    ['delete from', `delete from orders`],
  ])(
    'privilege: cannot %s orders even with a valid restaurant context (SQLSTATE 42501)',
    async (_verb, statement) => {
      await expect(
        runAsTenant(operator, tenantId, () => operator.query(statement)),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it('appends to the audit log and reads the entry back', async () => {
    await operator.query(
      `insert into operator_audit_log (action, account_id, via) values ($1, $2, 'web')`,
      [action, accountId],
    );
    const result = await operator.query<{ action: string }>(
      `select action from operator_audit_log where account_id = $1`,
      [accountId],
    );
    expect(result.rows).toEqual([{ action }]);
  });

  it('cannot change an audit log entry (SQLSTATE 42501)', async () => {
    await expect(
      operator.query(`update operator_audit_log set action = $1 where account_id = $2`, [
        'operator.signed_out',
        accountId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot delete an audit log entry (SQLSTATE 42501)', async () => {
    await expect(
      operator.query(`delete from operator_audit_log where account_id = $1`, [accountId]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot empty the audit log (SQLSTATE 42501)', async () => {
    await expect(operator.query(`truncate operator_audit_log`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  // Zeitpunkt und Reihenfolge des Protokolls setzt die Datenbank, nie der Betreiber-Code.
  it('cannot set its own time on an audit log entry (SQLSTATE 42501)', async () => {
    await expect(
      operator.query(
        `insert into operator_audit_log (occurred_at, action, account_id, via)
         values ('2000-01-01T00:00:00Z', $1, $2, 'web')`,
        [action, accountId],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('cannot set its own sequence number on an audit log entry (SQLSTATE 42501)', async () => {
    await expect(
      operator.query(
        `insert into operator_audit_log (seq, action, account_id, via)
         overriding system value values (1, $1, $2, 'web')`,
        [action, accountId],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('creates an operator account with the id from the code and reads it back', async () => {
    const id = randomUUID();
    await operator.query(
      `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
       values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
      [id, `op.${id.slice(0, 8)}`],
    );
    const read = await operator.query(`select 1 from operator_accounts where id = $1`, [id]);
    expect(read.rowCount).toBe(1);
  });

  it.each([
    ['change the creation time of', `update operator_accounts set created_at = created_at`],
    ['change the name of', `update operator_accounts set login_name = login_name`],
    ['delete', `delete from operator_accounts`],
    ['empty', `truncate operator_accounts`],
  ])('cannot %s operator accounts (SQLSTATE 42501)', async (_verb, statement) => {
    await expect(operator.query(statement)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('connected as fluvo_app', () => {
  let app: DbClient;

  beforeAll(async () => {
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
  });

  it('cannot read the operator accounts (SQLSTATE 42501)', async () => {
    await expect(app.query(`select 1 from operator_accounts limit 1`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('cannot read the operator audit log (SQLSTATE 42501)', async () => {
    await expect(app.query(`select 1 from operator_audit_log limit 1`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('cannot create an operator account (SQLSTATE 42501)', async () => {
    await expect(app.query(`insert into operator_accounts default values`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('cannot write into the operator audit log (SQLSTATE 42501)', async () => {
    await expect(
      app.query(
        `insert into operator_audit_log (action, account_id, via) values ($1, null, 'web')`,
        ['operator.sign_in_unknown_login'],
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
