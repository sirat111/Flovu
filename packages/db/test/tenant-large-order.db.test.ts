import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Grossbestellung am Telefon an `tenants` (FA-01 9b, Migration 0078): Grenze in Artikeln und Vorlauf in Stunden, Vorgabe
// 30 und 24, zweites Netz hinter der Pruefung im Kern. Die Laufzeitrolle aendert sie nur am eigenen Restaurant (RLS).
// 23514 = check_violation. Erfundene Testdaten.

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

describe('tenant large order settings', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Gross A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Gross B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function settingsOf(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ items: number; hours: number }>(
        `select large_order_threshold_items as items, large_order_lead_hours as hours
           from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  it('starts every restaurant at 30 items and 24 hours', async () => {
    expect(await settingsOf(tenantA.id)).toEqual({ items: 30, hours: 24 });
  });

  it.each([
    ['no item', `update tenants set large_order_threshold_items = 0 where id = $1`],
    ['201 items', `update tenants set large_order_threshold_items = 201 where id = $1`],
    ['no lead time', `update tenants set large_order_lead_hours = 0 where id = $1`],
    ['169 hours', `update tenants set large_order_lead_hours = 169 where id = $1`],
  ])('rejects %s', async (_label, statement) => {
    const code = await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(statement, [tenantA.id]),
    ).then(
      () => undefined,
      (error: unknown) => pgCode(error),
    );
    expect(code).toBe('23514');
    expect(await settingsOf(tenantA.id)).toEqual({ items: 30, hours: 24 });
  });

  it('lets the runtime role change the own restaurant, never another one', async () => {
    const own = await runAsTenant(app, tenantA.id, () =>
      app.query(
        `update tenants set large_order_threshold_items = 40, large_order_lead_hours = 48
          where id = $1`,
        [tenantA.id],
      ),
    );
    expect(own.rowCount).toBe(1);
    const foreign = await runAsTenant(app, tenantA.id, () =>
      app.query(`update tenants set large_order_threshold_items = 1 where id = $1`, [tenantB.id]),
    );
    expect(foreign.rowCount).toBe(0);
    expect(await settingsOf(tenantA.id)).toEqual({ items: 40, hours: 48 });
    expect(await settingsOf(tenantB.id)).toEqual({ items: 30, hours: 24 });
  });
});
