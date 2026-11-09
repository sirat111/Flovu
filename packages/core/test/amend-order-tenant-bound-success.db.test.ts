import { amendOrder, createOrder } from '@fluvo/core';
import type { AmendOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  recordStatements,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  tenantBindingOf,
  tenantTableNames,
} from '@fluvo/db/testing';

// Regel 6: Auch im Erfolgsweg von `amendOrder` ist jede gelesene Tenant-Tabelle im Text der Abfrage selbst
// an den Tenant gebunden, nicht nur ueber RLS: die gueltige Fassung (order_items), die Fassungszeile der
// Wiederholung (order_revisions), der Mindestbestellwert der Zone (delivery_zones) und die Kassierung
// (order_collections). Die Form wird geprueft, weil RLS fremde Zeilen ohnehin ausblendet und das
// Verhalten allein die fehlende Bindung nicht zeigt.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-00000000004a';
const PRICE = 700;
const IN_ZONE = '99902';
const ADDRESS = {
  street: 'Teststraße',
  house_number: '9b',
  postal_code: IN_ZONE,
  city_district: 'Testviertel-Süd (erfunden)',
} as const;

describe('amendOrder binds every tenant table it reads on success, not only through RLS', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let tenantTables: ReadonlySet<string>;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantTables = await tenantTableNames(migrator);
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Erfolgsweg (erfunden)' });
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Testviertel-Süd (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zoneId, { postalCode: IN_ZONE });
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function deliveryOrder(): Promise<string> {
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `amend-bound-${randomUUID()}`,
          contact_name: 'Testkunde (erfunden)',
          items: [{ item_id: itemId, variant_id: variantId, quantity: 3 }],
          delivery_address: ADDRESS,
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    return created.order_id;
  }

  async function amendRecorded(input: AmendOrderInput) {
    return withTenant(tenant.id, async (tx) => {
      const recorded = recordStatements(tx);
      const result = await amendOrder(recorded.tx, input, deps);
      return { result, statements: recorded.statements };
    });
  }

  function bindingsOf(statements: readonly string[]) {
    const bindings = statements.map((statement) => tenantBindingOf(statement, tenantTables));
    return {
      read: bindings.flatMap((binding) => binding.reads.map((read) => read.table)),
      unbound: bindings.flatMap((binding) => binding.unbound.map((read) => read.table)),
    };
  }

  it('new positions on a delivery: the payment fact and the zone minimum are bound', async () => {
    const orderId = await deliveryOrder();

    const { result, statements } = await amendRecorded({
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `amend-bound-items-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    });

    expect(result).toMatchObject({ ok: true, changed: true });
    const { read, unbound } = bindingsOf(statements);
    expect(read).toEqual(expect.arrayContaining(['order_collections', 'delivery_zones']));
    expect(unbound).toEqual([]);
  });

  it('a pure type change: the copied revision lines are bound', async () => {
    const orderId = await deliveryOrder();

    const { result, statements } = await amendRecorded({
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `amend-bound-type-${randomUUID()}`,
      order_type: 'pickup',
    });

    expect(result).toMatchObject({ ok: true, changed: true });
    const { read, unbound } = bindingsOf(statements);
    expect(read).toContain('order_items');
    expect(unbound).toEqual([]);
  });

  it('a repeat: the stored revision behind the warnings is bound', async () => {
    const orderId = await deliveryOrder();
    const input: AmendOrderInput = {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `amend-bound-repeat-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
    };
    const first = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(first).toMatchObject({ ok: true, changed: true });

    const { result, statements } = await amendRecorded(input);

    expect(result).toMatchObject({ ok: true, changed: false, warnings: ['below_minimum_order'] });
    const { read, unbound } = bindingsOf(statements);
    expect(read).toEqual(expect.arrayContaining(['order_revisions', 'delivery_zones']));
    expect(unbound).toEqual([]);
  });
});
