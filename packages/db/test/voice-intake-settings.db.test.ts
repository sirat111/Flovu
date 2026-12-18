import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';

// Schalter der KI-Annahme je Restaurant (`voice_intake_settings`, FA-13) als `fluvo_app` gegen echtes PostgreSQL:
//  - Eine Zeile je Restaurant, nur der Schalter und wann er zuletzt geschrieben wurde; der Schalter ist ohne Angabe
//    aus und nie leer. Fehlt die Zeile, gilt „aus" (das prueft die Lesefunktion im Modul voice).
//  - Unter dem eigenen Tenant lesen, anlegen und nur Schalter und Zeit fortschreiben; nie die Zeile eines anderen
//    Restaurants; nie loeschen; das Restaurant einer Zeile bleibt.
// Seeds als `fluvo_migrator` unter dem Tenant der Zeile; erfundene Restaurants.

let migrator: Client;
let a: string;
let b: string;

// Schreibt als `fluvo_app` unter dem Tenant und uebernimmt die Aenderung.
async function asApp<T>(tenantId: string, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    await fresh.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const result = await fn(fresh);
    await fresh.query('commit');
    return result;
  } catch (error) {
    await fresh.query('rollback').catch(() => {});
    throw error;
  } finally {
    await fresh.end().catch(() => {});
  }
}

// Liest als `fluvo_app` ohne gesetzten Tenant.
async function withoutTenant<T>(fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    try {
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

async function ownerRows(tenantId: string): Promise<ReadonlyArray<{ enabled: boolean }>> {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ enabled: boolean }>(
      'select enabled from voice_intake_settings where tenant_id = $1',
      [tenantId],
    );
    return res.rows;
  });
}

function insertAs(actingTenant: string, rowTenant: string, enabled: boolean) {
  return asApp(actingTenant, (c) =>
    c.query('insert into voice_intake_settings (tenant_id, enabled) values ($1, $2)', [
      rowTenant,
      enabled,
    ]),
  );
}

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Schalter A (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Schalter B (erfunden)' })).id;
  await insertAs(a, a, true);
  await insertAs(b, b, false);
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('voice_intake_settings: one switch per restaurant (fluvo_app)', () => {
  it('has exactly the columns tenant_id, enabled and updated_at', async () => {
    const res = await migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `select column_name, data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_intake_settings' order by column_name`,
    );
    expect(res.rows).toEqual([
      { column_name: 'enabled', data_type: 'boolean', is_nullable: 'NO' },
      { column_name: 'tenant_id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'updated_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ]);
  });

  it('is off when a row is created without a value, and never empty', async () => {
    const c = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Schalter C (erfunden)' })).id;
    await asApp(c, (client) =>
      client.query('insert into voice_intake_settings (tenant_id) values ($1)', [c]),
    );
    expect(await ownerRows(c)).toEqual([{ enabled: false }]);

    const d = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Schalter D (erfunden)' })).id;
    await expect(
      asApp(d, (client) =>
        client.query('insert into voice_intake_settings (tenant_id, enabled) values ($1, null)', [
          d,
        ]),
      ),
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('refuses a second row for the same restaurant', async () => {
    await expect(insertAs(a, a, false)).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses a row for a restaurant that does not exist', async () => {
    const unknown = randomUUID();
    await expect(insertAs(unknown, unknown, true)).rejects.toMatchObject({ code: '23503' });
  });

  it('A reads only its own row, never the row of B', async () => {
    const seen = await asApp(a, async (c) => {
      const res = await c.query<{ tenant_id: string }>(
        'select tenant_id from voice_intake_settings where tenant_id = any($1::uuid[])',
        [[a, b]],
      );
      return res.rows.map((row) => row.tenant_id);
    });
    expect(seen).toEqual([a]);
  });

  it('A can neither insert a row for B nor change the row of B', async () => {
    const other = (await seedTenant(migrator, { name: 'Test-Pizzeria KI-Schalter E (erfunden)' }))
      .id;
    await expect(insertAs(a, other, true)).rejects.toMatchObject({ code: '42501' });
    expect(await ownerRows(other)).toEqual([]);

    const changed = await asApp(a, async (c) => {
      const res = await c.query(
        'update voice_intake_settings set enabled = true where tenant_id = $1',
        [b],
      );
      return res.rowCount;
    });
    expect(changed).toBe(0);
    expect(await ownerRows(b)).toEqual([{ enabled: false }]);
  });

  it('the runtime role switches its own row and writes the time, but never deletes it', async () => {
    const changed = await asApp(a, async (c) => {
      const res = await c.query(
        'update voice_intake_settings set enabled = false, updated_at = now() where tenant_id = $1',
        [a],
      );
      return res.rowCount;
    });
    expect(changed).toBe(1);
    expect(await ownerRows(a)).toEqual([{ enabled: false }]);

    await expect(
      asApp(a, (c) => c.query('delete from voice_intake_settings where tenant_id = $1', [a])),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await ownerRows(a)).toHaveLength(1);
  });

  it('the runtime role cannot move a row to another restaurant', async () => {
    await expect(
      asApp(a, (c) =>
        c.query('update voice_intake_settings set tenant_id = $2 where tenant_id = $1', [a, b]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('without a tenant, reading fails loudly', async () => {
    await expect(
      withoutTenant((c) => c.query('select tenant_id from voice_intake_settings')),
    ).rejects.toMatchObject({ code: '42704' });
  });
});
