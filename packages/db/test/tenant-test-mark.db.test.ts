import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Testmarke am Restaurant (ADR 0069 Messvorgabe, ADR 0070 Punkt 6): Ein Test-Restaurant traegt `tenants.is_test`;
// Bestellungen und Anrufe dort zaehlen als Test, nicht fuer Provision und Kennzahlen. Ein neues Restaurant ist nie
// eines. Die Laufzeitrolle `fluvo_app` liest die Marke, setzt oder loescht sie aber nie — sonst koennte sich ein
// Restaurant selbst aus der Abrechnung nehmen. Gesetzt wird sie nur ausserhalb der Laufzeit (Eigentuemer-Rolle).
// Erfundene Daten.

describe('tenants.is_test', () => {
  let migrator: Client;
  let app: Client;
  let a: SeededTenant;
  let b: SeededTenant;

  async function isTestOf(client: Client, asTenant: string, tenantId: string) {
    return runAsTenant(client, asTenant, async () => {
      const res = await client.query<{ is_test: boolean }>(
        'select is_test from tenants where id = $1',
        [tenantId],
      );
      return res.rows[0]?.is_test;
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Testmarke A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Testmarke B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('is a boolean column that is never empty', async () => {
    const res = await migrator.query<{
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `select data_type, is_nullable, column_default from information_schema.columns
        where table_schema = 'public' and table_name = 'tenants' and column_name = 'is_test'`,
    );
    expect(res.rows).toEqual([
      { data_type: 'boolean', is_nullable: 'NO', column_default: 'false' },
    ]);
  });

  it('a new restaurant is not a test restaurant', async () => {
    expect(await isTestOf(app, a.id, a.id)).toBe(false);
  });

  it('the owner role marks a restaurant as a test restaurant; fluvo_app reads the mark', async () => {
    await runAsTenant(migrator, b.id, () =>
      migrator.query('update tenants set is_test = true where id = $1', [b.id]),
    );
    expect(await isTestOf(app, b.id, b.id)).toBe(true);
  });

  it('fluvo_app cannot set the mark (42501)', async () => {
    await expect(
      runAsTenant(app, a.id, () =>
        app.query('update tenants set is_test = true where id = $1', [a.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await isTestOf(app, a.id, a.id)).toBe(false);
  });

  it('fluvo_app cannot clear the mark of a test restaurant (42501)', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Testmarke C (erfunden)' });
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query('update tenants set is_test = true where id = $1', [tenant.id]),
    );
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query('update tenants set is_test = false where id = $1', [tenant.id]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await isTestOf(app, tenant.id, tenant.id)).toBe(true);
  });

  it('A does not see the mark of B', async () => {
    expect(await isTestOf(app, a.id, b.id)).toBeUndefined();
  });
});
