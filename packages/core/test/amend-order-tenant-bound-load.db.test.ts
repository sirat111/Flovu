import { amendOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  recordStatements,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  tenantBindingOf,
  tenantTableNames,
} from '@fluvo/db/testing';

// Regel 6: Das Laden der Bestellung in `amendOrder` (unter Zeilensperre) ist zusaetzlich zur RLS an den
// Tenant gebunden. Tenant B versucht, eine Bestellung von A zu aendern: Ergebnis `not_found`, A bleibt
// unveraendert — und die Lade-Abfrage, die B dabei sendet, traegt selbst die Tenant-Bindung. Die Form
// wird geprueft, weil RLS die fremde Zeile ohnehin ausblendet und das Verhalten allein sie nicht zeigt.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000003a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000003b';

describe('amendOrder loads the order bound to the tenant, not only through RLS', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let tenantTables: ReadonlySet<string>;
  let orderA: string;
  let itemA: string;
  let variantA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Laden A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Laden B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    const tree = await seedMenuTree(migrator, tenantA.id);
    ({ itemId: itemA, variantId: variantA } = await seedOrderableItem(
      migrator,
      tenantA.id,
      tree.categoryId,
      { priceCents: 795 },
    ));
    const created = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF_A,
          idempotency_key: `amend-load-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    orderA = created.order_id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function stateOfA(): Promise<{ revision: number; events: number }> {
    return runAsTenant(migrator, tenantA.id, async () => {
      const head = await migrator.query<{ current_revision: number }>(
        `select current_revision from orders where id = $1`,
        [orderA],
      );
      const events = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1`,
        [orderA],
      );
      return {
        revision: Number(head.rows[0]?.current_revision),
        events: Number(events.rows[0]?.n ?? '0'),
      };
    });
  }

  it("B amending A's order gets not_found, A is unchanged, and the load query is bound to the tenant", async () => {
    const { result, statements } = await withTenant(tenantB.id, async (tx) => {
      const recorded = recordStatements(tx);
      const outcome = await amendOrder(
        recorded.tx,
        {
          order_id: orderA,
          role: 'annahme',
          actor: STAFF_B,
          idempotency_key: `amend-load-op-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 4 }],
        },
        deps,
      );
      return { result: outcome, statements: recorded.statements };
    });

    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await stateOfA()).toEqual({ revision: 1, events: 1 });

    const bindings = statements.map((statement) => tenantBindingOf(statement, tenantTables));
    expect(bindings.flatMap((binding) => binding.reads.map((read) => read.table))).toContain(
      'orders',
    );
    expect(bindings.flatMap((binding) => binding.unbound)).toEqual([]);
  });
});
