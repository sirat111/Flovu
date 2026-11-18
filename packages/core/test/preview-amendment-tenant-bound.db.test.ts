import { createOrder, previewAmendment } from '@fluvo/core';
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
  seedAlwaysOpen,
  seedDailyPriceOffer,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  tenantBindingOf,
  tenantTableNames,
} from '@fluvo/db/testing';

// Regel 6: Auch die Vorschau beim Aendern bindet jede gelesene Tenant-Tabelle im Text der Abfrage selbst an den
// Tenant, nicht nur ueber RLS: die Bestellung samt Geschaeftstag (orders), die eingefrorenen Zeilen (order_items) und
// die Tagespreis-Angebote (offers, offer_items). Die Form wird geprueft, weil RLS fremde Zeilen ohnehin ausblendet und
// das Verhalten allein die fehlende Bindung nicht zeigt. Erfundene Testdaten.

// Die Oeffnungszeiten liest die gemeinsame Vorschau der Annahme (`resolveOpeningState`), nicht die Aenderung; ihre
// Abfragen sind heute nur ueber RLS gebunden. Das betrifft jede Vorschau und wird hier nicht mitgeprueft.
const OPENING_TABLES: ReadonlySet<string> = new Set(['opening_hours', 'closures']);

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000178';

describe('previewAmendment binds every tenant table it reads, not only through RLS', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let tenantTables: ReadonlySet<string>;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Vorschau gebunden (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 900,
    }));
    await seedDailyPriceOffer(migrator, tenant.id, {
      name: 'Tagespreis gebunden (erfunden)',
      priceCents: 700,
      categoryId: tree.categoryId,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carried and new positions: the order, its frozen lines and the offers are bound', async () => {
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `preview-bound-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);

    const { result, statements } = await withTenant(tenant.id, async (tx) => {
      const recorded = recordStatements(tx);
      const answer = await previewAmendment(
        recorded.tx,
        {
          order_type: 'pickup',
          items: [
            { item_id: itemId, variant_id: variantId, quantity: 1 },
            { item_id: itemId, variant_id: variantId, quantity: 2 },
          ],
        },
        {
          order_id: created.order_id,
          expected_revision: 1,
          carried: [{ item_index: 0, from_position_no: 1 }],
        },
        TUESDAY_NOON_BERLIN,
      );
      return { result: answer, statements: recorded.statements };
    });

    expect(result).toMatchObject({ ok: true });
    const bindings = statements.map((statement) => tenantBindingOf(statement, tenantTables));
    const read = bindings.flatMap((binding) => binding.reads.map((r) => r.table));
    const unbound = bindings
      .flatMap((binding) => binding.unbound.map((r) => r.table))
      .filter((table) => !OPENING_TABLES.has(table));
    expect(read).toEqual(expect.arrayContaining(['orders', 'order_items', 'offers']));
    expect(unbound).toEqual([]);
  });
});
