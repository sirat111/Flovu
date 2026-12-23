import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { migrateDatabase, migrationConnectionConfig } from '@fluvo/db/maintenance';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Der Umbau-Läufer für den Server gegen echtes PostgreSQL als Migrator-Rolle. Er nutzt dasselbe Ledger
// wie drizzle-kit und das Test-Setup (`drizzle.__drizzle_migrations`), wendet alle offenen Migrationen
// in einer Transaktion an und meldet die Zahl der angewandten. Wartet ein Schritt länger als die
// Sperrfrist auf eine Sperre, scheitert der ganze Umbau als `lock_timeout` und nichts bleibt
// angewandt (Q66). Die eigenen Testmigrationen führen ein eigenes Ledger, damit das echte unberührt
// bleibt.

const FIXTURES = fileURLToPath(new URL('../__fixtures__/migrator/', import.meta.url));
const MIGRATIONS = fileURLToPath(new URL('../migrations/', import.meta.url));

const APPLY = { folder: `${FIXTURES}apply`, ledger: 'migrator_fixture_apply_ledger' };
const LOCK = { folder: `${FIXTURES}lock`, ledger: 'migrator_fixture_lock_ledger' };
const SLOW = { folder: `${FIXTURES}slow`, ledger: 'migrator_fixture_slow_ledger' };
const DEADLOCK = { folder: `${FIXTURES}deadlock`, ledger: 'migrator_fixture_deadlock_ledger' };
const LOCAL_LOCK = {
  folder: `${FIXTURES}local-lock`,
  ledger: 'migrator_fixture_local_lock_ledger',
};
const LOCAL_SCOPE = {
  folder: `${FIXTURES}local-lock-scope`,
  ledger: 'migrator_fixture_local_lock_scope_ledger',
};
// Eigenes Ledger über den Migrationen von APPLY: Bliebe etwas angewandt, stünde es hier.
const ROLES = { folder: `${FIXTURES}apply`, ledger: 'migrator_fixture_roles_ledger' };
// Feste Abfragen je Ledger: Schema-Namen werden nie in SQL eingesetzt.
const LEDGER_ROWS: Readonly<Record<string, string>> = {
  drizzle:
    'select created_at::text as created_at from drizzle.__drizzle_migrations order by created_at',
  [APPLY.ledger]:
    'select created_at::text as created_at from migrator_fixture_apply_ledger.__drizzle_migrations order by created_at',
  [LOCK.ledger]:
    'select created_at::text as created_at from migrator_fixture_lock_ledger.__drizzle_migrations order by created_at',
  [SLOW.ledger]:
    'select created_at::text as created_at from migrator_fixture_slow_ledger.__drizzle_migrations order by created_at',
  [DEADLOCK.ledger]:
    'select created_at::text as created_at from migrator_fixture_deadlock_ledger.__drizzle_migrations order by created_at',
  [LOCAL_LOCK.ledger]:
    'select created_at::text as created_at from migrator_fixture_local_lock_ledger.__drizzle_migrations order by created_at',
};
const DROP_FIXTURE_SCHEMAS = `drop schema if exists
  migrator_fixture_apply, migrator_fixture_apply_ledger,
  migrator_fixture_lock, migrator_fixture_lock_ledger,
  migrator_fixture_slow, migrator_fixture_slow_ledger, migrator_fixture_roles_ledger,
  migrator_fixture_deadlock, migrator_fixture_deadlock_ledger,
  migrator_fixture_local_lock, migrator_fixture_local_lock_ledger,
  migrator_fixture_local_lock_scope, migrator_fixture_local_lock_scope_ledger,
  migrator_fixture_role_probe cascade`;

function config(overrides: Readonly<Record<string, string>> = {}) {
  return migrationConnectionConfig({ ...process.env, ...overrides });
}

function journalWhens(folder: string): number[] {
  const journal: unknown = JSON.parse(readFileSync(`${folder}/meta/_journal.json`, 'utf8'));
  if (
    typeof journal !== 'object' ||
    journal === null ||
    !('entries' in journal) ||
    !Array.isArray(journal.entries)
  ) {
    throw new Error('journal without entries');
  }
  return journal.entries.map((entry: unknown) =>
    typeof entry === 'object' && entry !== null && 'when' in entry ? Number(entry.when) : NaN,
  );
}

let migrator: Client;

async function exists(relation: string): Promise<boolean> {
  const result = await migrator.query<{ found: string | null }>(
    'select to_regclass($1)::text as found',
    [relation],
  );
  return result.rows[0]?.found !== null && result.rows[0]?.found !== undefined;
}

async function ledgerCreatedAt(schema: string): Promise<number[]> {
  const query = LEDGER_ROWS[schema];
  if (query === undefined) throw new Error('unknown ledger');
  if (!(await exists(`${schema}.__drizzle_migrations`))) return [];
  const result = await migrator.query<{ created_at: string }>(query);
  return result.rows.map((row) => Number(row.created_at));
}

async function dropFixtureSchemas(): Promise<void> {
  await migrator.query(DROP_FIXTURE_SCHEMAS);
}

beforeAll(async () => {
  migrator = await connectMigrator();
  await dropFixtureSchemas();
});

afterAll(async () => {
  await dropFixtureSchemas().catch(() => undefined);
  await closeQuietly(migrator);
});

describe('migrateDatabase', () => {
  // Das Test-Setup hat alle Migrationen schon über dasselbe Ledger angewandt: Ein Läufer mit eigenem
  // Ledger fände hier alles offen und scheiterte an schon vorhandenen Tabellen.
  it('finds nothing to apply on the migrated test database and leaves the ledger as it is', async () => {
    const before = await ledgerCreatedAt('drizzle');
    expect(before).toEqual(journalWhens(MIGRATIONS));
    await expect(migrateDatabase(config())).resolves.toEqual({ ok: true, applied: 0 });
    expect(await ledgerCreatedAt('drizzle')).toEqual(before);
  });

  it('applies every pending migration once, records it and counts it', async () => {
    const options = { migrationsFolder: APPLY.folder, migrationsSchema: APPLY.ledger };
    await expect(migrateDatabase(config(), options)).resolves.toEqual({ ok: true, applied: 2 });
    const rows = await migrator.query<{ n: number }>(
      'select count(*)::int as n from migrator_fixture_apply.applied',
    );
    expect(rows.rows[0]?.n).toBe(1);
    expect(await ledgerCreatedAt(APPLY.ledger)).toEqual(journalWhens(APPLY.folder));

    await expect(migrateDatabase(config(), options)).resolves.toEqual({ ok: true, applied: 0 });
    expect(await ledgerCreatedAt(APPLY.ledger)).toEqual(journalWhens(APPLY.folder));
  });
});

// Migrationen vergeben Rollen Rechte und Policies, die ein Rollen-Skript anlegt (ADR 0069 A:
// `fluvo_operator`). Fehlt eine solche Rolle, prüft der Läufer das vor dem ersten Schritt und wendet nichts an.
describe('migrateDatabase: required roles', () => {
  const MISSING = 'fluvo_erfunden_fehlende_rolle';

  it('applies nothing and names the missing role when a required role does not exist', async () => {
    await expect(
      migrateDatabase(config(), {
        migrationsFolder: ROLES.folder,
        migrationsSchema: ROLES.ledger,
        requiredRoles: ['fluvo_operator', MISSING],
      }),
    ).resolves.toEqual({ ok: false, error: 'missing_roles', roles: [MISSING] });
    expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
  });

  // Gibt es die Rolle, aber mit Sonderrechten oder Mitgliedschaften, gälten die Policies der Migrationen nicht so,
  // wie sie gemeint sind: Ein Superuser oder BYPASSRLS umgeht sie, über Mitgliedschaften käme die Rolle an fremde
  // Rechte oder andere an ihre. Anmelden darf sie sich oder nicht (die Sicherungs-Probe legt sie ohne Anmeldung
  // an). Geprüft wird an Rollen, die PostgreSQL selbst mitbringt, damit keine echte Rolle verändert werden muss.
  // Der Superuser hat alle Sonderrechte und von sich aus jedes Recht auf jede Relation.
  it.each([
    [
      'the bootstrap superuser',
      'superuser',
      [
        'superuser',
        'bypassrls',
        'replication',
        'createrole',
        'createdb',
        'relation_rights',
        'schema_create',
        'database_create',
      ],
    ],
    ['pg_monitor', 'pg_monitor', ['member_of_roles']],
    ['pg_read_all_stats', 'pg_read_all_stats', ['has_members']],
  ] as const)(
    'applies nothing and names the problems when %s is a required role',
    async (_label, which, problems) => {
      const role = which === 'superuser' ? await bootstrapSuperuser() : which;
      await expect(
        migrateDatabase(config(), {
          migrationsFolder: ROLES.folder,
          migrationsSchema: ROLES.ledger,
          requiredRoles: ['fluvo_operator', role],
        }),
      ).resolves.toEqual({ ok: false, error: 'unsafe_roles', roles: [{ role, problems }] });
      expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
    },
  );
});

// Rechte, die nur die Migrationen vergeben dürfen: Hat die Rolle irgendwo sonst ein Recht auf eine Relation, besitzt
// sie Objekte oder darf sie eine SECURITY-DEFINER-Funktion ausführen, gälten die Policies nicht so, wie sie gemeint
// sind. Die Migrator-Rolle darf keine Rolle anlegen; geprüft wird deshalb an `pg_checkpoint`, einer Rolle, die
// PostgreSQL ohne Mitgliedschaften und ohne Rechte auf Relationen mitbringt, mit Wegwerf-Rechten auf Objekten in
// einem eigenen Schema, das danach samt Rechten wieder verschwindet. Das Schema ist nie für PUBLIC offen: Die
// Betreiber-Rolle bekommt in keinem Moment ein Recht darauf, auch nicht für parallel laufende Tests.
describe('migrateDatabase: rights of a required role', () => {
  const PROBE_ROLE = 'pg_checkpoint';
  const PROBE_SCHEMA = 'migrator_fixture_role_probe';

  async function withProbeSchema(grant: string): Promise<void> {
    await migrator.query('begin');
    try {
      await migrator.query(`create schema ${PROBE_SCHEMA}`);
      await migrator.query(`create table ${PROBE_SCHEMA}.probe (id integer)`);
      await migrator.query(
        `create function ${PROBE_SCHEMA}.probe_definer() returns integer
           language sql security definer as 'select 1'`,
      );
      // Funktionen darf PUBLIC von sich aus ausführen; noch vor dem Commit entzogen.
      await migrator.query(
        `revoke execute on function ${PROBE_SCHEMA}.probe_definer() from public`,
      );
      await migrator.query(grant);
      await migrator.query('commit');
    } catch (error) {
      await migrator.query('rollback');
      throw error;
    }
  }

  afterEach(async () => {
    await migrator.query(`drop schema if exists ${PROBE_SCHEMA} cascade`);
  });

  // Gegenprobe: Ohne Wegwerf-Recht hat die Rolle kein Problem — sonst bewiesen die Fälle unten nichts. Gemeldet
  // wird nur die zweite, unsichere Rolle; deshalb wird auch nichts angewandt.
  it('finds no problem for the probe role before it gets a right', async () => {
    await withProbeSchema(`grant usage on schema ${PROBE_SCHEMA} to ${PROBE_ROLE}`);
    await expect(
      migrateDatabase(config(), {
        migrationsFolder: ROLES.folder,
        migrationsSchema: ROLES.ledger,
        requiredRoles: [PROBE_ROLE, 'pg_monitor'],
      }),
    ).resolves.toEqual({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: 'pg_monitor', problems: ['member_of_roles'] }],
    });
  });

  it.each([
    [
      'a right on a relation outside the positive list',
      `grant select on ${PROBE_SCHEMA}.probe to ${PROBE_ROLE}`,
      'relation_rights',
    ],
    [
      'a right on a single column outside the positive list',
      `grant update (id) on ${PROBE_SCHEMA}.probe to ${PROBE_ROLE}`,
      'relation_rights',
    ],
    [
      'the right to execute a SECURITY DEFINER function',
      `grant execute on function ${PROBE_SCHEMA}.probe_definer() to ${PROBE_ROLE}`,
      'definer_functions',
    ],
  ] as const)('applies nothing and names %s', async (_label, grant, problem) => {
    await withProbeSchema(grant);
    await expect(
      migrateDatabase(config(), {
        migrationsFolder: ROLES.folder,
        migrationsSchema: ROLES.ledger,
        requiredRoles: [PROBE_ROLE],
      }),
    ).resolves.toEqual({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: PROBE_ROLE, problems: [problem] }],
    });
    expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
  });

  // Mit CREATE auf einem Schema legte die Rolle Objekte an, die ein anderer später aufruft. Standardrechte für sie
  // oder für PUBLIC gäben ihr Rechte auf Objekte, die erst noch entstehen, an den Migrationen vorbei.
  it.each([
    [
      'the right to create in a schema',
      `grant create on schema ${PROBE_SCHEMA} to ${PROBE_ROLE}`,
      'schema_create',
    ],
    [
      'a default privilege for the role',
      `alter default privileges in schema ${PROBE_SCHEMA} grant select on tables to ${PROBE_ROLE}`,
      'default_privileges',
    ],
    [
      'a default privilege for PUBLIC',
      `alter default privileges in schema ${PROBE_SCHEMA} grant select on tables to public`,
      'default_privileges',
    ],
  ] as const)('applies nothing and names %s', async (_label, grant, problem) => {
    await withProbeSchema(grant);
    await expect(
      migrateDatabase(config(), {
        migrationsFolder: ROLES.folder,
        migrationsSchema: ROLES.ledger,
        requiredRoles: [PROBE_ROLE],
      }),
    ).resolves.toEqual({
      ok: false,
      error: 'unsafe_roles',
      roles: [{ role: PROBE_ROLE, problems: [problem] }],
    });
    expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
  });

  // Das Rollen-Skript 20 entzieht PUBLIC alle Rechte an der Datenbank; CREATE oder TEMP hätte die Rolle nur von
  // Hand. Das Wegwerf-Recht gilt der Datenbank selbst, nicht dem Probe-Schema, und wird deshalb einzeln entzogen.
  it.each(['create', 'temporary'] as const)(
    'applies nothing and names the right %s on the database',
    async (right) => {
      const database = migrator.escapeIdentifier(await currentDatabase());
      await migrator.query(`grant ${right} on database ${database} to ${PROBE_ROLE}`);
      try {
        await expect(
          migrateDatabase(config(), {
            migrationsFolder: ROLES.folder,
            migrationsSchema: ROLES.ledger,
            requiredRoles: [PROBE_ROLE],
          }),
        ).resolves.toEqual({
          ok: false,
          error: 'unsafe_roles',
          roles: [{ role: PROBE_ROLE, problems: ['database_create'] }],
        });
        expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
      } finally {
        await migrator.query(`revoke ${right} on database ${database} from ${PROBE_ROLE}`);
      }
    },
  );

  // Eigentum: Die Migrator-Rolle besitzt die Tabellen und hat als Eigentümerin jedes Recht auf sie.
  it('applies nothing and names owned objects', async () => {
    const owner = process.env['FLOVU_MIGRATOR_USER'] ?? 'fluvo_migrator';
    const result = await migrateDatabase(config(), {
      migrationsFolder: ROLES.folder,
      migrationsSchema: ROLES.ledger,
      requiredRoles: [owner],
    });
    expect(result).toMatchObject({ ok: false, error: 'unsafe_roles' });
    const problems = result.ok || result.error !== 'unsafe_roles' ? [] : result.roles[0]?.problems;
    expect(problems).toEqual(expect.arrayContaining(['owns_objects', 'relation_rights']));
    expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
  });
});

// Die Betreiber-Tabellen sind nicht pauschal nach Namen ausgenommen: Erlaubt sind dort genau die Rechte aus Migration
// 0055 und der Migration der Anmeldung, jedes weitere ist ein Befund. Geprüft an Wegwerf-Rechten für `pg_checkpoint`
// auf den echten Tabellen, die danach wieder entzogen werden; `fluvo_operator` selbst bleibt unberührt. Gemeldet wird
// in den erlaubten Fällen nur die zweite, unsichere Rolle; deshalb wird nie etwas angewandt.
describe('migrateDatabase: rights of a required role on the operator tables', () => {
  const PROBE_ROLE = 'pg_checkpoint';
  const UNSAFE_PARTNER = { role: 'pg_monitor', problems: ['member_of_roles'] } as const;

  async function withGrant(grant: string, revoke: string, check: () => Promise<void>) {
    await migrator.query(grant);
    try {
      await check();
    } finally {
      await migrator.query(revoke);
    }
  }

  // Mit der Anmeldung (ADR 0071 Punkt 6) darf die Rolle an den Konten die Spalten der Anmeldung ändern und ins
  // Protokoll Handlung, Konto und Weg einfügen.
  it.each([
    [
      'the rights of the sign-in migration on the accounts',
      'operator_accounts',
      'select, insert, update (password_hash, totp_secret_enc, totp_last_step, totp_failures, credentials_changed_at, locked_at, disabled_at)',
    ],
    [
      'the rights on the audit log, with the customer and the changed fields',
      'operator_audit_log',
      'select, insert (action, account_id, via, customer_tenant_id, changed_fields)',
    ],
    // Das Verzeichnis der Restaurants liest die Rolle nur (ADR 0069, Nachtrag 2026-12-10).
    ['the read right on the tenant directory', 'tenant_directory', 'select'],
    [
      'the rights on the price list',
      'operator_price_list_versions',
      'select, insert (valid_from, commission_rate_bp, setup_fee_cents, base_price_cents, kitchen_price_cents, kitchen_station_price_cents, driver_price_cents, website_price_cents, phone_ai_price_cents, whatsapp_price_cents)',
    ],
    // Rechnungsdaten schreibt sie selbst, aber nur spaltenweise (ADR 0069, Nachtrag 2026-12-16).
    [
      'the rights on the billing details',
      'operator_billing_details',
      `select,
       insert (tenant_id, company_name, street, postal_code, city, country, tax_number, vat_id, contact_name, contact_email, contact_phone),
       update (company_name, street, postal_code, city, country, tax_number, vat_id, contact_name, contact_email, contact_phone, version)`,
    ],
    // Vertrags-Fassungen fuegt sie nur an, ohne Anlagezeit (ADR 0069, Nachtrag 2026-12-22).
    [
      'the rights on the contract versions',
      'operator_contract_versions',
      `select,
       insert (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, minimum_cents, base_price_cents, kitchen_price_cents, kitchen_station_price_cents, kitchen_station_count, driver_price_cents, website_price_cents, phone_ai_price_cents, whatsapp_price_cents)`,
    ],
  ])('finds no problem for %s', async (_label, table, rights) => {
    await withGrant(
      `grant ${rights} on ${table} to ${PROBE_ROLE}`,
      `revoke all on ${table} from ${PROBE_ROLE}`,
      async () => {
        await expect(
          migrateDatabase(config(), {
            migrationsFolder: ROLES.folder,
            migrationsSchema: ROLES.ledger,
            requiredRoles: [PROBE_ROLE, UNSAFE_PARTNER.role],
          }),
        ).resolves.toEqual({ ok: false, error: 'unsafe_roles', roles: [UNSAFE_PARTNER] });
      },
    );
  });

  it.each([
    ['operator_accounts', 'update'],
    ['operator_accounts', 'delete'],
    ['operator_accounts', 'truncate'],
    ['operator_accounts', 'references'],
    ['operator_accounts', 'trigger'],
    ['operator_accounts', 'maintain'],
    ['operator_accounts', 'update (created_at)'],
    ['operator_accounts', 'update (login_name)'],
    ['operator_accounts', 'update (id)'],
    ['operator_accounts', 'references (id)'],
    ['operator_audit_log', 'insert'],
    ['operator_audit_log', 'insert (occurred_at)'],
    ['operator_audit_log', 'update (action)'],
    ['operator_audit_log', 'update (changed_fields)'],
    ['operator_audit_log', 'delete'],
    ['operator_audit_log', 'truncate'],
    ['operator_audit_log', 'references'],
    ['operator_audit_log', 'references (action)'],
    ['operator_audit_log', 'trigger'],
    ['operator_audit_log', 'maintain'],
    ['tenant_directory', 'insert'],
    ['tenant_directory', 'insert (tenant_id)'],
    ['tenant_directory', 'update'],
    ['tenant_directory', 'update (name)'],
    ['tenant_directory', 'delete'],
    ['tenant_directory', 'truncate'],
    ['tenant_directory', 'references'],
    ['tenant_directory', 'trigger'],
    ['tenant_directory', 'maintain'],
    ['operator_price_list_versions', 'insert'],
    ['operator_price_list_versions', 'insert (id)'],
    ['operator_price_list_versions', 'insert (seq)'],
    ['operator_price_list_versions', 'insert (created_at)'],
    ['operator_price_list_versions', 'update'],
    ['operator_price_list_versions', 'update (valid_from)'],
    ['operator_price_list_versions', 'update (base_price_cents)'],
    ['operator_price_list_versions', 'delete'],
    ['operator_price_list_versions', 'truncate'],
    ['operator_price_list_versions', 'references'],
    ['operator_price_list_versions', 'trigger'],
    ['operator_price_list_versions', 'maintain'],
    ['operator_billing_details', 'insert'],
    ['operator_billing_details', 'insert (version)'],
    ['operator_billing_details', 'insert (created_at)'],
    ['operator_billing_details', 'update'],
    ['operator_billing_details', 'update (tenant_id)'],
    ['operator_billing_details', 'update (created_at)'],
    ['operator_billing_details', 'delete'],
    ['operator_billing_details', 'truncate'],
    ['operator_billing_details', 'references'],
    ['operator_billing_details', 'trigger'],
    ['operator_billing_details', 'maintain'],
    ['operator_contract_versions', 'insert'],
    ['operator_contract_versions', 'insert (created_at)'],
    ['operator_contract_versions', 'update'],
    ['operator_contract_versions', 'update (status)'],
    ['operator_contract_versions', 'update (tenant_id)'],
    ['operator_contract_versions', 'delete'],
    ['operator_contract_versions', 'truncate'],
    ['operator_contract_versions', 'references'],
    ['operator_contract_versions', 'trigger'],
    ['operator_contract_versions', 'maintain'],
  ])(
    'applies nothing and names a right beyond the operator migrations on %s: %s',
    async (table, right) => {
      await withGrant(
        `grant ${right} on ${table} to ${PROBE_ROLE}`,
        `revoke all on ${table} from ${PROBE_ROLE}`,
        async () => {
          await expect(
            migrateDatabase(config(), {
              migrationsFolder: ROLES.folder,
              migrationsSchema: ROLES.ledger,
              requiredRoles: [PROBE_ROLE],
            }),
          ).resolves.toEqual({
            ok: false,
            error: 'unsafe_roles',
            roles: [{ role: PROBE_ROLE, problems: ['relation_rights'] }],
          });
          expect(await exists(`${ROLES.ledger}.__drizzle_migrations`)).toBe(false);
        },
      );
    },
  );
});

async function currentDatabase(): Promise<string> {
  const result = await migrator.query<{ name: string }>('select current_database() as name');
  const name = result.rows[0]?.name;
  if (name === undefined) throw new Error('current database not found');
  return name;
}

// Der Superuser, mit dem PostgreSQL das Datenverzeichnis angelegt hat, hat immer die OID 10; sein Name hängt von
// der Einrichtung ab.
async function bootstrapSuperuser(): Promise<string> {
  const result = await migrator.query<{ rolname: string }>(
    'select rolname from pg_catalog.pg_roles where oid = 10',
  );
  const name = result.rows[0]?.rolname;
  if (name === undefined) throw new Error('bootstrap superuser not found');
  return name;
}

describe('migrateDatabase: lock timeout', () => {
  let holder: Client | undefined;

  afterEach(async () => {
    await holder?.query('rollback').catch(() => undefined);
    await closeQuietly(holder);
    holder = undefined;
  });

  it('gives up after the lock timeout, rolls back every step and reports lock_timeout', async () => {
    await migrator.query('create schema migrator_fixture_lock');
    await migrator.query('create table migrator_fixture_lock.target (id integer)');
    // Eine zweite Sitzung liest die Tabelle in einer offenen Transaktion: ALTER TABLE muss warten.
    holder = await connectMigrator();
    await holder.query('begin');
    await holder.query('lock table migrator_fixture_lock.target in access share mode');

    const started = Date.now();
    const result = await migrateDatabase(config({ FLOVU_MIGRATE_LOCK_TIMEOUT_MS: '300' }), {
      migrationsFolder: LOCK.folder,
      migrationsSchema: LOCK.ledger,
    });

    expect(result).toEqual({ ok: false, error: 'lock_timeout' });
    // Gescheitert an der Sperrfrist, nicht an einer der viel längeren übrigen Fristen.
    expect(Date.now() - started).toBeLessThan(5_000);
    // Auch der erste, für sich unproblematische Schritt ist zurückgerollt.
    expect(await exists('migrator_fixture_lock.created_before_lock')).toBe(false);
    expect(await ledgerCreatedAt(LOCK.ledger)).toEqual([]);
  });
});

// Ein Umbau, der mit einer anderen Sitzung in eine Verklemmung geraet, bricht PostgreSQL mit 40P01 ab. Wie nach der
// Sperrfrist ist die Transaktion zurueckgerollt, ein neuer Versuch gefahrlos.
//
// Wen PostgreSQL abbricht, haengt an der Reihenfolge: Jede Sitzung prueft je Wartevorgang genau einmal, nach
// `deadlock_timeout`, und bricht sich selbst ab, wenn der Kreis dann geschlossen ist. Der Umbau muss den Kreis deshalb
// als Letzter schliessen, nachdem die Pruefung der anderen Sitzung ohne Befund vorbei ist. Die Testmigration wartet
// dafuer zwischen ihren beiden Tabellen an einer dritten, dem Tor.
describe('migrateDatabase: deadlock', () => {
  // Die Fristen steigen: Wartezeit im Testaufbau, Test, Sperrfrist des Umbaus. So nennt ein haengender Aufbau seinen
  // Grund, und ein `lock_timeout` innerhalb der Testfrist kann nur von der Verklemmung kommen.
  const WAIT_LIMIT_MS = 25_000;
  const TEST_TIMEOUT_MS = 90_000;
  const LOCK_TIMEOUT_MS = '180000';
  let holder: Client | undefined;
  let gatekeeper: Client | undefined;

  afterEach(async () => {
    // Zuerst das Tor: Bricht der Test vorher ab, wartet der Umbau noch dort und `holder` auf den Umbau.
    await gatekeeper?.query('rollback').catch(() => undefined);
    await closeQuietly(gatekeeper);
    gatekeeper = undefined;
    await holder?.query('rollback').catch(() => undefined);
    await closeQuietly(holder);
    holder = undefined;
  });

  // Bis eine Sitzung seit `checks` mal `deadlock_timeout` auf die Tabelle wartet, gemessen an der Uhr der Datenbank.
  async function untilWaitingFor(table: string, checks: number): Promise<void> {
    const deadline = Date.now() + WAIT_LIMIT_MS;
    while (Date.now() < deadline) {
      const res = await migrator.query<{ n: number }>(
        `select count(*)::int as n from pg_locks
          where not granted and relation = to_regclass($1)
            and clock_timestamp() - waitstart >= $2::int * current_setting('deadlock_timeout')::interval`,
        [table, checks],
      );
      if ((res.rows[0]?.n ?? 0) > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    throw new Error(`test: no session waited long enough for ${table}`);
  }

  it(
    'reports a deadlock like the lock timeout and leaves nothing applied',
    async () => {
      await migrator.query('create schema migrator_fixture_deadlock');
      await migrator.query('create table migrator_fixture_deadlock.first (id integer)');
      await migrator.query('create table migrator_fixture_deadlock.gate (id integer)');
      await migrator.query('create table migrator_fixture_deadlock.second (id integer)');
      gatekeeper = await connectMigrator();
      await gatekeeper.query('begin');
      await gatekeeper.query('lock table migrator_fixture_deadlock.gate in access exclusive mode');
      holder = await connectMigrator();
      await holder.query('begin');
      await holder.query('lock table migrator_fixture_deadlock.second in access share mode');

      const running = migrateDatabase(config({ FLOVU_MIGRATE_LOCK_TIMEOUT_MS: LOCK_TIMEOUT_MS }), {
        migrationsFolder: DEADLOCK.folder,
        migrationsSchema: DEADLOCK.ledger,
      });
      // Am Tor haelt der Umbau die erste Tabelle schon und hat die zweite noch nicht verlangt.
      await untilWaitingFor('migrator_fixture_deadlock.gate', 0);
      const holding = holder.query(
        'lock table migrator_fixture_deadlock.first in access share mode',
      );
      // Sofort abgefangen: Bricht der Aufbau danach ab, verdeckt keine unbehandelte Ablehnung seinen Grund.
      const settled = Promise.allSettled([running, holding]);
      // Die Pruefung von `holder` kommt nach einer Frist; die beiden weiteren sind Abstand fuer einen langsamen Rechner.
      await untilWaitingFor('migrator_fixture_deadlock.first', 3);
      // Jetzt verlangt der Umbau die zweite Tabelle und schliesst den Kreis. Nur seine Pruefung steht noch aus.
      await gatekeeper.query('commit');

      const [migration, other] = await settled;
      expect(migration).toEqual({
        status: 'fulfilled',
        value: { ok: false, error: 'lock_timeout' },
      });
      // Die andere Sitzung laeuft weiter und bekommt ihre Sperre.
      expect(other.status).toBe('fulfilled');
      expect(await exists('migrator_fixture_deadlock.created_before_deadlock')).toBe(false);
      expect(await ledgerCreatedAt(DEADLOCK.ledger)).toEqual([]);
    },
    TEST_TIMEOUT_MS,
  );
});

// Eine Migration kann ihre eigene, kuerzere Sperrfrist setzen (`SET LOCAL lock_timeout`), etwa unter der Pruefung auf
// Verklemmung (1 s), damit sie bei einem Konflikt zuerst nachgibt statt eine Anfrage der Laufzeit abbrechen zu lassen.
// Der Laeufer wendet alle offenen Migrationen in einer Transaktion an: Die Frist gilt deshalb auch fuer die folgenden,
// bis eine Migration sie mit `SET LOCAL lock_timeout TO DEFAULT` auf den Wert des Laeufers zuruecksetzt.
describe('migrateDatabase: a lock timeout set by the migration itself', () => {
  let holder: Client | undefined;

  afterEach(async () => {
    await holder?.query('rollback').catch(() => undefined);
    await closeQuietly(holder);
    holder = undefined;
  });

  it('gives up after its own shorter lock timeout, not the one of the runner', async () => {
    await migrator.query('create schema migrator_fixture_local_lock');
    await migrator.query('create table migrator_fixture_local_lock.target (id integer)');
    holder = await connectMigrator();
    await holder.query('begin');
    await holder.query('lock table migrator_fixture_local_lock.target in access share mode');

    const started = Date.now();
    const result = await migrateDatabase(config({ FLOVU_MIGRATE_LOCK_TIMEOUT_MS: '60000' }), {
      migrationsFolder: LOCAL_LOCK.folder,
      migrationsSchema: LOCAL_LOCK.ledger,
    });

    expect(result).toEqual({ ok: false, error: 'lock_timeout' });
    // Die Sperrfrist des Laeufers (60 s) liegt weit ueber der Testfrist: Abgebrochen hat die der Migration.
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await exists('migrator_fixture_local_lock.created_before_lock')).toBe(false);
    expect(await ledgerCreatedAt(LOCAL_LOCK.ledger)).toEqual([]);
  });

  it('holds for the following migrations of the same run until it is set back to the value of the runner', async () => {
    await migrator.query('create schema migrator_fixture_local_lock_scope');

    await expect(
      migrateDatabase(config({ FLOVU_MIGRATE_LOCK_TIMEOUT_MS: '20000' }), {
        migrationsFolder: LOCAL_SCOPE.folder,
        migrationsSchema: LOCAL_SCOPE.ledger,
      }),
    ).resolves.toEqual({ ok: true, applied: 3 });

    const seen = await migrator.query<{ step: string; lock_timeout: string }>(
      'select step, lock_timeout from migrator_fixture_local_lock_scope.seen order by step',
    );
    expect(seen.rows).toEqual([
      { step: 'after_default', lock_timeout: '20s' },
      { step: 'inside', lock_timeout: '500ms' },
      { step: 'next_migration', lock_timeout: '500ms' },
    ]);
  });
});

describe('migrateDatabase: statement timeout', () => {
  it('stops a step that runs longer than the statement limit and leaves nothing applied', async () => {
    await expect(
      migrateDatabase(config({ FLOVU_MIGRATE_STATEMENT_TIMEOUT_MS: '300' }), {
        migrationsFolder: SLOW.folder,
        migrationsSchema: SLOW.ledger,
      }),
    ).rejects.toThrow();
    expect(await exists('migrator_fixture_slow.created_before_slow_step')).toBe(false);
    expect(await ledgerCreatedAt(SLOW.ledger)).toEqual([]);
  });
});
