import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Grenzen fuer unbezahlte Website-Bestellungen an `tenants` (ADR 0081 Punkt 6, Migration 0081): Hoechstbetrag, offene
// Bestellungen je Rufnummer und wartende je Restaurant, zweites Netz hinter der Pruefung im Kern. Die Laufzeitrolle
// aendert sie nur am eigenen Restaurant (RLS). 23514 = check_violation. Erfundene Testdaten.

const START = { total: 10_000, per_phone: 3, waiting: 10 };

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

describe('tenant website limits', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Webgrenze A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Webgrenze B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function limitsOf(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ total: number; per_phone: number; waiting: number }>(
        `select website_max_total_cents as total, website_max_open_per_guest as per_phone,
                website_max_waiting as waiting
           from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  it('starts every restaurant at 100 euros, 3 per phone and 10 waiting', async () => {
    expect(await limitsOf(tenantA.id)).toEqual(START);
  });

  it.each([
    ['no amount', `update tenants set website_max_total_cents = 0 where id = $1`],
    ['more than 10000 euros', `update tenants set website_max_total_cents = 1000001 where id = $1`],
    ['no order per phone', `update tenants set website_max_open_per_guest = 0 where id = $1`],
    ['101 orders per phone', `update tenants set website_max_open_per_guest = 101 where id = $1`],
    ['no waiting order', `update tenants set website_max_waiting = 0 where id = $1`],
    ['101 waiting orders', `update tenants set website_max_waiting = 101 where id = $1`],
  ])('rejects %s', async (_label, statement) => {
    const code = await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(statement, [tenantA.id]),
    ).then(
      () => undefined,
      (error: unknown) => pgCode(error),
    );
    expect(code).toBe('23514');
    expect(await limitsOf(tenantA.id)).toEqual(START);
  });

  it('lets the runtime role change the own restaurant, never another one', async () => {
    const own = await runAsTenant(app, tenantA.id, () =>
      app.query(
        `update tenants set website_max_total_cents = 5000, website_max_open_per_guest = 1,
                website_max_waiting = 4
          where id = $1`,
        [tenantA.id],
      ),
    );
    expect(own.rowCount).toBe(1);
    const foreign = await runAsTenant(app, tenantA.id, () =>
      app.query(`update tenants set website_max_waiting = 1 where id = $1`, [tenantB.id]),
    );
    expect(foreign.rowCount).toBe(0);
    expect(await limitsOf(tenantA.id)).toEqual({ total: 5000, per_phone: 1, waiting: 4 });
    expect(await limitsOf(tenantB.id)).toEqual(START);
  });
});
