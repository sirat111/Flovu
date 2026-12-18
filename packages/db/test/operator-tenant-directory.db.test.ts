import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { clearTenantDirectoryName, createTenant } from '@fluvo/db/maintenance';
import { listTenantDirectory, withOperator } from '@fluvo/db/operator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { seedTenant } from './helpers/seed.js';

// Verzeichnis der Restaurants im Betreiber-Teil (ADR 0069, Nachtrag 2026-12-10): je Restaurant eine Zeile mit
// Kennung, Anzeigename und Anlagedatum. Sie entsteht in derselben Transaktion wie das Restaurant (Wartungsrolle in
// `createTenant`) oder gar nicht; bestehende Restaurants trägt die Migration einmal nach. `fluvo_operator` liest über
// alle Restaurants und schreibt nie, `fluvo_app` hat keinerlei Recht, niemand löscht. Die einzige Änderung ist das
// Leeren des Namens durch die Wartungsrolle für das Restaurant ihres Kontexts. Ohne Fremdschlüssel
// auf `tenants`: Die Zeile bleibt als Abrechnungsunterlage, wenn das Restaurant verschwindet. Erfundene Namen.

const NOW = new Date('2026-12-10T09:00:00.000Z');
const deps = { now: () => NOW, newId: () => randomUUID() };
const INPUT = {
  name: '  Test-Pizzeria Verzeichnis (erfunden)  ',
  timezone: 'Europe/Berlin',
  business_day_cutoff: '05:00',
  transfer_phone: '+49 30 23125 912',
};

const MIGRATION = fileURLToPath(
  new URL('../migrations/0060_tenant_directory.sql', import.meta.url),
);

// Eine einzelne Anweisung aus der Migration, gefunden über ein Stück ihres Textes.
function migrationStatement(marker: string): string {
  const statements = readFileSync(MIGRATION, 'utf8').split('--> statement-breakpoint');
  const statement = statements.find((candidate) => candidate.includes(marker));
  if (statement === undefined)
    throw new Error(`Migration 0060 traegt keine Anweisung zu ${marker}.`);
  return statement;
}

const NAME_CHECK = 'tenant_directory_name_ck';
const nameCheckStatement = (): string => migrationStatement(`ADD CONSTRAINT "${NAME_CHECK}"`);

// Der einmalige Nachtrag bestehender Restaurants in der Reihenfolge der Migration: Der CHECK gegen einen leeren Namen
// entsteht erst danach. In der Test-Datenbank besteht er schon; er fällt in der umgebenden Transaktion deshalb vorher
// weg und kommt mit der Anweisung der Migration wieder.
async function replayBackfill(migrator: DbClient): Promise<void> {
  await migrator.query(`alter table tenant_directory drop constraint ${NAME_CHECK}`);
  await migrator.query(migrationStatement('INSERT INTO "tenant_directory"'));
  await migrator.query(nameCheckStatement());
}

async function directoryRows(
  operator: DbClient,
  tenantIds: readonly string[],
): Promise<{ tenant_id: string; name: string | null; created_at: Date }[]> {
  const result = await operator.query<{ tenant_id: string; name: string | null; created_at: Date }>(
    `select tenant_id, name, created_at from tenant_directory
      where tenant_id = any($1::uuid[]) order by name, tenant_id`,
    [tenantIds],
  );
  return result.rows;
}

async function createOrFail(migrator: DbClient, name: string): Promise<string> {
  const result = await createTenant(migrator, randomUUID(), { ...INPUT, name }, deps);
  if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
  return result.tenantId;
}

describe('tenant directory: created with the restaurant', () => {
  let migrator: DbClient;
  let operator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it('writes one row with id, trimmed name and the creation time of the restaurant', async () => {
    const result = await createTenant(migrator, randomUUID(), INPUT, deps);
    if (!result.ok) throw new Error(result.error);
    expect(await directoryRows(operator, [result.tenantId])).toEqual([
      { tenant_id: result.tenantId, name: 'Test-Pizzeria Verzeichnis (erfunden)', created_at: NOW },
    ]);
  });

  // Dieselbe Transaktion: Scheitert ein späterer Schritt (hier eine schon vergebene Karten-id, 23505), bleibt auch
  // keine Verzeichniszeile zurück.
  it('leaves no row behind when creating the restaurant fails', async () => {
    const first = await createTenant(migrator, randomUUID(), INPUT, deps);
    if (!first.ok) throw new Error(first.error);
    const tenantId = randomUUID();
    await expect(
      createTenant(migrator, tenantId, INPUT, { now: () => NOW, newId: () => first.menuId }),
    ).rejects.toMatchObject({ code: '23505' });
    expect(await directoryRows(operator, [tenantId])).toEqual([]);
  });

  it('leaves no row behind when writing the directory row itself fails', async () => {
    const tenantId = randomUUID();
    const failingOnDirectory = {
      query: async (text: string, values?: unknown[]) => {
        if (/insert\s+into\s+tenant_directory/i.test(text)) throw new Error('simulated failure');
        return migrator.query(text, values);
      },
    };
    await expect(createTenant(failingOnDirectory, tenantId, INPUT, deps)).rejects.toThrow(
      'simulated failure',
    );
    const left = await runAsTenant(migrator, tenantId, () =>
      migrator.query(`select 1 from tenants where id = $1`, [tenantId]),
    );
    expect(left.rowCount).toBe(0);
    expect(await directoryRows(operator, [tenantId])).toEqual([]);
  });
});

describe('tenant directory: backfill of existing restaurants', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Ein Restaurant ohne Verzeichniszeile, wie es vor der Migration bestand. Der Nachtrag läuft in einer Transaktion,
  // die zurückgerollt wird; gelesen wird darin als Eigentümer mit kurz aufgehobenem FORCE.
  it('gives every existing restaurant one row with its name and creation time', async () => {
    const existing = await seedTenant(migrator, { name: 'Test-Imbiss Bestand (erfunden)' });
    const created = await runAsTenant(migrator, existing.id, () =>
      migrator.query<{ created_at: Date }>(`select created_at from tenants where id = $1`, [
        existing.id,
      ]),
    );
    await migrator.query('begin');
    try {
      await replayBackfill(migrator);
      await migrator.query('alter table tenant_directory no force row level security');
      const rows = await migrator.query(
        `select tenant_id, name, created_at from tenant_directory where tenant_id = $1`,
        [existing.id],
      );
      expect(rows.rows).toEqual([
        {
          tenant_id: existing.id,
          name: 'Test-Imbiss Bestand (erfunden)',
          created_at: created.rows[0]?.created_at,
        },
      ]);
    } finally {
      await migrator.query('rollback');
    }
  });

  // `tenants.name` hat keinen CHECK gegen einen leeren Namen. Der Nachtrag übernimmt ihn, wie er ist, und bricht die
  // Migration nicht ab: Der CHECK des Verzeichnisses gilt nur für neue und geänderte Zeilen (NOT VALID).
  it('takes over an empty name of an existing restaurant without failing', async () => {
    const tenantId = randomUUID();
    await migrator.query('begin');
    try {
      await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await migrator.query(
        `insert into tenants (id, name, timezone) values ($1, '', 'Europe/Berlin')`,
        [tenantId],
      );
      await replayBackfill(migrator);
      await migrator.query('alter table tenant_directory no force row level security');
      const rows = await migrator.query(`select name from tenant_directory where tenant_id = $1`, [
        tenantId,
      ]);
      expect(rows.rows).toEqual([{ name: '' }]);
    } finally {
      await migrator.query('rollback');
    }
  });

  it('keeps row level security forced on tenants and the directory after the backfill', async () => {
    await migrator.query('begin');
    try {
      await replayBackfill(migrator);
      const forced = await migrator.query<{ relname: string; relforcerowsecurity: boolean }>(
        `select relname, relforcerowsecurity from pg_class
          where relname in ('tenants', 'tenant_directory') and relnamespace = 'public'::regnamespace
          order by relname`,
      );
      expect(forced.rows).toEqual([
        { relname: 'tenant_directory', relforcerowsecurity: true },
        { relname: 'tenants', relforcerowsecurity: true },
      ]);
    } finally {
      await migrator.query('rollback');
    }
  });
});

describe('tenant directory: two restaurants', () => {
  let migrator: DbClient;
  let operator: DbClient;
  let app: DbClient;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
    app = await connectApp();
    tenantA = await createOrFail(migrator, 'Test-Pizzeria Alpha (erfunden)');
    tenantB = await createOrFail(migrator, 'Test-Pizzeria Beta (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it('the operator reads both rows through its own read path', async () => {
    const { entries } = await withOperator((tx) => listTenantDirectory(tx));
    expect(entries.filter((e) => e.tenantId === tenantA || e.tenantId === tenantB)).toEqual([
      {
        tenantId: tenantA,
        name: 'Test-Pizzeria Alpha (erfunden)',
        createdAt: NOW.toISOString(),
      },
      { tenantId: tenantB, name: 'Test-Pizzeria Beta (erfunden)', createdAt: NOW.toISOString() },
    ]);
  });

  it.each([
    [
      'insert a row',
      `insert into tenant_directory (tenant_id, name, created_at) values (gen_random_uuid(), 'x', now())`,
    ],
    ['change a row', `update tenant_directory set name = 'Umbenannt (erfunden)'`],
    ['delete a row', `delete from tenant_directory`],
    ['empty the directory', `truncate tenant_directory`],
  ])('the operator cannot %s (SQLSTATE 42501)', async (_verb, statement) => {
    await expect(operator.query(statement)).rejects.toMatchObject({ code: '42501' });
    expect(await directoryRows(operator, [tenantA, tenantB])).toHaveLength(2);
  });

  it('the operator still cannot read tenants (SQLSTATE 42501)', async () => {
    await expect(operator.query(`select 1 from tenants limit 1`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it.each([
    ['read', `select tenant_id from tenant_directory`],
    [
      'insert',
      `insert into tenant_directory (tenant_id, name, created_at)
       values (current_setting('app.tenant_id')::uuid, 'Eindringling (erfunden)', now())`,
    ],
    ['change', `update tenant_directory set name = 'Umbenannt (erfunden)'`],
    ['delete', `delete from tenant_directory`],
  ])(
    'fluvo_app cannot %s the directory, also under the context of a restaurant (SQLSTATE 42501)',
    async (_verb, statement) => {
      await expect(runAsTenant(app, tenantA, () => app.query(statement))).rejects.toMatchObject({
        code: '42501',
      });
    },
  );

  it('fluvo_app cannot read the directory without a restaurant context (SQLSTATE 42501)', async () => {
    await expect(app.query(`select tenant_id from tenant_directory`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  // Die Wartungsrolle schreibt nur die Zeile des Restaurants, dessen Kontext gesetzt ist.
  it('the maintenance role cannot write the row of another restaurant (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(migrator, tenantA, () =>
        migrator.query(
          `insert into tenant_directory (tenant_id, name, created_at) values ($1, $2, now())`,
          [randomUUID(), 'Fremd (erfunden)'],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it.each([
    ['rename a row in', `update tenant_directory set name = 'Umbenannt (erfunden)'`],
    ['delete', `delete from tenant_directory`],
    ['empty', `truncate tenant_directory`],
  ])('the maintenance role cannot %s the directory (SQLSTATE 42501)', async (_verb, statement) => {
    await expect(
      runAsTenant(migrator, tenantA, () => migrator.query(statement)),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual([
      { tenant_id: tenantA, name: 'Test-Pizzeria Alpha (erfunden)', created_at: NOW },
      { tenant_id: tenantB, name: 'Test-Pizzeria Beta (erfunden)', created_at: NOW },
    ]);
  });
});

// `tenants.name` hat keinen CHECK gegen einen leeren Namen; der Nachtrag übernimmt ihn, wie er ist, und der CHECK des
// Verzeichnisses prüft solche Bestandszeilen nicht (NOT VALID). Eine solche Zeile macht die Liste nicht unbrauchbar und
// verschwindet nicht still: Sie steht mit ihrer Kennung, nie mit dem Namen, bei den ungültigen Zeilen. Ein geleerter
// Name ist dagegen ein gültiger Eintrag.
describe('tenant directory: a row that does not pass the check', () => {
  let migrator: DbClient;
  let valid: string;
  let cleared: string;
  let blank: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    valid = await createOrFail(migrator, 'Test-Pizzeria Gamma (erfunden)');
    cleared = await createOrFail(migrator, 'Test-Pizzeria Delta (erfunden)');
    expect(await clearTenantDirectoryName(migrator, cleared)).toEqual({ ok: true });
    // Eine Bestandszeile mit leerem Namen, wie sie der Nachtrag hinterlassen kann: ohne den CHECK geschrieben, der
    // danach so wiederkommt, wie die Migration ihn anlegt.
    blank = randomUUID();
    await runAsTenant(migrator, blank, async () => {
      await migrator.query(`alter table tenant_directory drop constraint ${NAME_CHECK}`);
      await migrator.query(
        `insert into tenant_directory (tenant_id, name, created_at) values ($1, '', $2)`,
        [blank, NOW],
      );
      await migrator.query(nameCheckStatement());
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists the valid and the cleared rows and names the invalid one by its id only', async () => {
    const listing = await withOperator((tx) => listTenantDirectory(tx));
    expect(listing.entries.map((e) => e.tenantId)).toContain(valid);
    expect(listing.entries.find((e) => e.tenantId === cleared)).toEqual({
      tenantId: cleared,
      name: null,
      createdAt: NOW.toISOString(),
    });
    expect(listing.entries.map((e) => e.tenantId)).not.toContain(blank);
    expect(listing.invalidTenantIds).toContain(blank);
    expect(listing.invalidTenantIds).not.toContain(cleared);
    expect(listing.invalidTenantIds.every((id) => /^[0-9a-f-]{36}$/.test(id))).toBe(true);
  });
});

describe('tenant directory: no new row with an empty name', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('refuses an empty name for a new row (SQLSTATE 23514)', async () => {
    const tenantId = randomUUID();
    await expect(
      runAsTenant(migrator, tenantId, () =>
        migrator.query(
          `insert into tenant_directory (tenant_id, name, created_at) values ($1, '', $2)`,
          [tenantId, NOW],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});

// Der Anzeigename lässt sich leeren (ADR 0069): Nach dem Löschen eines Restaurants braucht die Abrechnung ihn nicht
// mehr, und er gilt vorsichtshalber als Personendatum. Kennung und Anlagedatum bleiben für immer. Leeren ist die einzige
// erlaubte Änderung, nur durch die Wartungsrolle und nur für das Restaurant ihres Kontexts.
describe('tenant directory: clearing the name', () => {
  let migrator: DbClient;
  let operator: DbClient;
  let app: DbClient;
  let tenantA: string;
  let tenantB: string;
  const NAME_A = 'Test-Pizzeria Leeren A (erfunden)';
  const NAME_B = 'Test-Pizzeria Leeren B (erfunden)';

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
    app = await connectApp();
  });

  beforeEach(async () => {
    tenantA = await createOrFail(migrator, NAME_A);
    tenantB = await createOrFail(migrator, NAME_B);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  const untouched = () => [
    { tenant_id: tenantA, name: NAME_A, created_at: NOW },
    { tenant_id: tenantB, name: NAME_B, created_at: NOW },
  ];

  it('clears the name of the restaurant and keeps id and creation time', async () => {
    expect(await clearTenantDirectoryName(migrator, tenantA)).toEqual({ ok: true });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual([
      { tenant_id: tenantB, name: NAME_B, created_at: NOW },
      { tenant_id: tenantA, name: null, created_at: NOW },
    ]);
  });

  it('is harmless when cleared twice', async () => {
    expect(await clearTenantDirectoryName(migrator, tenantA)).toEqual({ ok: true });
    expect(await clearTenantDirectoryName(migrator, tenantA)).toEqual({ ok: true });
    expect(await directoryRows(operator, [tenantA])).toEqual([
      { tenant_id: tenantA, name: null, created_at: NOW },
    ]);
  });

  it('reports an id without a row as unknown and writes nothing', async () => {
    expect(await clearTenantDirectoryName(migrator, randomUUID())).toEqual({
      ok: false,
      error: 'unknown_tenant',
    });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual(untouched());
  });

  it('refuses an id that is no uuid', async () => {
    expect(await clearTenantDirectoryName(migrator, 'pizzeria-erfunden')).toEqual({
      ok: false,
      error: 'invalid_input',
    });
  });

  it('the operator reads the cleared row through its own read path', async () => {
    await clearTenantDirectoryName(migrator, tenantA);
    const { entries, invalidTenantIds } = await withOperator((tx) => listTenantDirectory(tx));
    expect(entries.filter((e) => e.tenantId === tenantA)).toEqual([
      { tenantId: tenantA, name: null, createdAt: NOW.toISOString() },
    ]);
    expect(invalidTenantIds).not.toContain(tenantA);
  });

  it('the maintenance role clears only the row of the restaurant of its context', async () => {
    const result = await runAsTenant(migrator, tenantA, () =>
      migrator.query(`update tenant_directory set name = null`),
    );
    expect(result.rowCount).toBe(1);
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual([
      { tenant_id: tenantB, name: NAME_B, created_at: NOW },
      { tenant_id: tenantA, name: null, created_at: NOW },
    ]);
  });

  it('the maintenance role cannot clear the name of another restaurant', async () => {
    const result = await runAsTenant(migrator, tenantA, () =>
      migrator.query(`update tenant_directory set name = null where tenant_id = $1`, [tenantB]),
    );
    expect(result.rowCount).toBe(0);
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual(untouched());
  });

  it.each([
    [
      'rename the restaurant (SQLSTATE 42501)',
      `update tenant_directory set name = 'Umbenannt (erfunden)'`,
    ],
    ['set an empty name (SQLSTATE 42501)', `update tenant_directory set name = ''`],
    ['change the id (SQLSTATE 42501)', `update tenant_directory set tenant_id = gen_random_uuid()`],
    ['change the creation time (SQLSTATE 42501)', `update tenant_directory set created_at = now()`],
    [
      'clear the name and change the creation time at once (SQLSTATE 42501)',
      `update tenant_directory set name = null, created_at = now()`,
    ],
    ['delete the row (SQLSTATE 42501)', `delete from tenant_directory`],
  ])('the maintenance role cannot %s', async (_verb, statement) => {
    await expect(
      runAsTenant(migrator, tenantA, () => migrator.query(statement)),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual(untouched());
  });

  it('the operator cannot clear a name (SQLSTATE 42501)', async () => {
    await expect(operator.query(`update tenant_directory set name = null`)).rejects.toMatchObject({
      code: '42501',
    });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual(untouched());
  });

  it('fluvo_app cannot clear a name, also under the context of the restaurant (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA, () => app.query(`update tenant_directory set name = null`)),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await directoryRows(operator, [tenantA, tenantB])).toEqual(untouched());
  });
});

describe('tenant directory: outlives the restaurant', () => {
  let migrator: DbClient;
  let operator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  it('has no foreign key to tenants', async () => {
    const result = await migrator.query<{ conname: string }>(
      `select conname from pg_constraint
        where conrelid = 'public.tenant_directory'::regclass and contype = 'f'`,
    );
    expect(result.rows).toEqual([]);
  });

  it('carries only id, name and creation time', async () => {
    const result = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'tenant_directory' order by column_name`,
    );
    expect(result.rows.map((row) => row.column_name)).toEqual(['created_at', 'name', 'tenant_id']);
  });

  // Einen Löschweg für Restaurants gibt es noch nicht. Gelöscht wird deshalb als Eigentümer unter dem Kontext des
  // Restaurants; die Verzeichniszeile schreibt dieselbe Rolle so, wie `createTenant` es tut.
  it('keeps the row when the restaurant is deleted', async () => {
    const gone = await seedTenant(migrator, { name: 'Test-Imbiss Geschlossen (erfunden)' });
    await runAsTenant(migrator, gone.id, async () => {
      await migrator.query(
        `insert into tenant_directory (tenant_id, name, created_at) values ($1, $2, $3)`,
        [gone.id, gone.name, NOW],
      );
    });
    const deleted = await runAsTenant(migrator, gone.id, () =>
      migrator.query(`delete from tenants where id = $1`, [gone.id]),
    );
    expect(deleted.rowCount).toBe(1);
    expect(await directoryRows(operator, [gone.id])).toEqual([
      { tenant_id: gone.id, name: 'Test-Imbiss Geschlossen (erfunden)', created_at: NOW },
    ]);
  });
});
