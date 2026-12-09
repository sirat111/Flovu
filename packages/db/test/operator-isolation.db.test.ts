import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import { OPERATOR_TABLE_GRANTS, POSTGIS_READ_ONLY_RELATIONS } from '@fluvo/db/maintenance';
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
// Daten eines Restaurants. Erlaubt ist dort nur Lesen; geprüft unten.
const OPERATOR_RELATIONS = Object.keys(OPERATOR_TABLE_GRANTS);

const unqualified = (names: readonly string[]): string[] =>
  names.map((name) => {
    if (!name.startsWith('public.')) throw new Error(`expected a relation in public: ${name}`);
    return name.slice('public.'.length);
  });
// Kurznamen in `public`, für Abfragen auf `relname`.
const POSTGIS_PUBLIC_LOOKUPS = unqualified(POSTGIS_READ_ONLY_RELATIONS);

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

// Die Betreiber-Tabellen, abgeleitet statt aufgezählt: alles in `public`, worauf `fluvo_operator` ein Recht
// hat, außer den Nachschlage-Objekten von PostGIS. Rechte außerhalb von `public` meldet die Positivliste.
async function derivedOperatorRelations(client: DbClient): Promise<string[]> {
  return (await relationsWithAnyRight(client, OPERATOR_ROLE))
    .filter((name) => name.startsWith('public.'))
    .map((name) => name.slice('public.'.length))
    .filter((name) => !POSTGIS_PUBLIC_LOOKUPS.includes(name));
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
      [...OPERATOR_RELATIONS, ...POSTGIS_READ_ONLY_RELATIONS].sort(),
    );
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
});

describe('operator tables derived from the rights of fluvo_operator', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carry no tenant_id', async () => {
    const tables = await derivedOperatorRelations(migrator);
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
    const tables = await derivedOperatorRelations(migrator);
    expect(tables.length).toBeGreaterThan(0);
    const appRelations = await relationsWithAnyRight(migrator, APP_ROLE);
    expect(tables.filter((name) => appRelations.includes(name))).toEqual([]);
  });

  it('have row level security enabled and forced, and every policy is exactly for fluvo_operator', async () => {
    const tables = await derivedOperatorRelations(migrator);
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

  // Eingefügt werden Handlung, Konto und Weg (ADR 0070 Punkt 6); Nummer und Zeitpunkt setzt die Datenbank.
  it('let fluvo_operator only read and append to the audit log, and insert only action, account and way', async () => {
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
                as can_insert_action,
              has_column_privilege($1, 'public.operator_audit_log', 'seq', 'INSERT')
                or has_column_privilege($1, 'public.operator_audit_log', 'occurred_at', 'INSERT')
                as can_insert_other,
              has_table_privilege($1, 'public.operator_audit_log',
                                  'UPDATE, DELETE, TRUNCATE, TRIGGER, MAINTAIN') as can_change,
              has_any_column_privilege($1, 'public.operator_audit_log', 'UPDATE') as can_change_column`,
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

  // Ändern nur die Spalten der Anmeldung (ADR 0070 Punkt 6); `login_name`, `id` und `created_at` nie.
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
  // Ein erfundenes Konto, an dem die Protokollzeilen dieses Blocks hängen (ADR 0070 Punkt 6).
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
