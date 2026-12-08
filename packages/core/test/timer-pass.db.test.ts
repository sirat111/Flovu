import { createEventRegistry, runTimerPass, type TenantScope } from '@fluvo/core';
import { sql } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Zwei-Tenant-Nachweis fuer die Takte (Regel 6, ADR 0056 Punkt 5): Der Zugang, den ein Restaurant-Lauf bekommt, oeffnet
// Transaktionen unter `withTenant` genau dieses Restaurants, als `fluvo_app`. Das Modul setzt keinen Tenant-Kontext
// selbst und sieht ueber den Zugang nie ein anderes Restaurant. Erfundene Namen.

const T0 = new Date('2026-12-04T09:00:00.000Z');

describe('runTimerPass: the scope of a restaurant run', () => {
  let migrator: DbClient;
  let a: string;
  let b: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = (await seedTenant(migrator, { name: 'Test-Pizzeria Takt A (erfunden)' })).id;
    b = (await seedTenant(migrator, { name: 'Test-Pizzeria Takt B (erfunden)' })).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('runs each transaction under the tenant of the restaurant, which sees only itself', async () => {
    const seen: { scope: string; tenant: string | undefined; visible: readonly string[] }[] = [];
    const registry = createEventRegistry();
    registry.module('alpha', (ctx) => {
      ctx.timers.every({
        name: 'alpha_sync',
        intervalMs: 30_000,
        listTenants: () => Promise.resolve([a, b]),
        runTenant: async (scope: TenantScope) => {
          const read = await scope.transaction(async (tx) => {
            const setting = await tx.execute<{ tenant: string }>(
              sql`select current_setting('app.tenant_id') as tenant`,
            );
            const tenants = await tx.execute<{ id: string }>(
              sql`select id from tenants where id in (${a}, ${b}) order by id`,
            );
            return {
              tenant: setting.rows[0]?.tenant,
              visible: tenants.rows.map((row) => row.id),
            };
          });
          seen.push({ scope: scope.tenantId, ...read });
          return {};
        },
      });
    });

    const summary = await runTimerPass(registry, { now: () => T0 });

    expect(summary.failures).toEqual([]);
    expect(seen).toEqual([
      { scope: a, tenant: a, visible: [a] },
      { scope: b, tenant: b, visible: [b] },
    ]);
  });

  it('a transaction that fails in one restaurant leaves the run of the other untouched', async () => {
    const committed: string[] = [];
    const registry = createEventRegistry();
    registry.module('alpha', (ctx) => {
      ctx.timers.every({
        name: 'alpha_sync',
        intervalMs: 30_000,
        listTenants: () => Promise.resolve([a, b]),
        runTenant: async (scope) => {
          await scope.transaction(async (tx) => {
            if (scope.tenantId === a) {
              // Ein Datenbankfehler mitten im Lauf von A.
              await tx.execute(sql`select 1 / 0`);
            }
          });
          committed.push(scope.tenantId);
          return {};
        },
      });
    });

    const summary = await runTimerPass(registry, { now: () => T0 });

    expect(committed).toEqual([b]);
    expect(summary.failures).toEqual([
      {
        reason: 'tenant_failed',
        moduleKey: 'alpha',
        timer: 'alpha_sync',
        tenantId: a,
        errorClass: 'database',
        sqlstate: '22012',
      },
    ]);
  });
});
