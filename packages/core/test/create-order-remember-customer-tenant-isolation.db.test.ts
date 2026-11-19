import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrder,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// FA-05-T14 fuer den Kundeneintrag (Skill fluvo-multi-tenant): Restaurant A und B nehmen dieselbe Testrufnummer an,
// beide mit „Adresse merken? = Ja". Jedes hat seinen eigenen Eintrag; B sieht den von A nie — weder in der Liste
// noch ueber die Kennung — und kann ihn auch nicht an eine eigene Bestellung haengen (zusammengesetzter
// Fremdschluessel ueber `tenant_id`). Ohne Tenant-Kontext scheitert jeder Zugriff. Als `fluvo_app`, erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const POSTAL = '99Q02';
const PHONE_KEY = '493023125202';

interface Side {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

function sqlState(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

describe('customer entries are separated by tenant', () => {
  let migrator: DbClient;
  let app: DbClient;
  let a: Side;
  let b: Side;
  let customerA: string;
  let customerB: string;

  async function seedSide(name: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1500,
    });
    const zoneId = await seedDeliveryZone(migrator, tenant.id, { minOrderCents: 1500 });
    await seedDeliveryZonePostalCode(migrator, tenant.id, zoneId, POSTAL);
    return { tenantId: tenant.id, itemId: item.itemId, variantId: item.variantId };
  }

  async function rememberedOrder(side: Side, phone: string): Promise<string> {
    const result = await withTenant<CreateOrderResult>(side.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: 'user:0a11ce00-0000-4000-8000-000000000202',
          idempotency_key: `remember-two-${randomUUID()}`,
          items: [{ item_id: side.itemId, variant_id: side.variantId, quantity: 1 }],
          contact_name: 'Testkunde Zwei Restaurants (erfunden)',
          contact_phone: phone,
          delivery_address: {
            street: 'Wandweg (erfunden)',
            house_number: '2Q',
            postal_code: POSTAL,
          },
          remember_customer: 'yes',
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  async function visibleCustomerIds(tenantId: string): Promise<readonly string[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>(`select id from customers`);
      return res.rows.map((row) => row.id);
    });
  }

  async function customerIdOfKey(tenantId: string): Promise<string> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>(`select id from customers where phone_key = $1`, [
        PHONE_KEY,
      ]);
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('Kundeneintrag fehlt');
      return id;
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    a = await seedSide('Pizzeria A Merken (erfunden)');
    b = await seedSide('Pizzeria B Merken (erfunden)');
    await rememberedOrder(a, '+49 30 23125 202');
    await rememberedOrder(b, '030 23125 202');
    customerA = await customerIdOfKey(a.tenantId);
    customerB = await customerIdOfKey(b.tenantId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('gives each tenant its own entry for the same number', () => {
    expect(customerA).not.toBe(customerB);
  });

  it("tenant B lists only its own entry, never A's (and the other way round)", async () => {
    expect(await visibleCustomerIds(a.tenantId)).toEqual([customerA]);
    expect(await visibleCustomerIds(b.tenantId)).toEqual([customerB]);
  });

  it("tenant B does not find A's entry by its id", async () => {
    const rows = await runAsTenant(app, b.tenantId, async () => {
      const res = await app.query(`select id from customers where id = $1`, [customerA]);
      return res.rowCount;
    });
    expect(rows).toBe(0);
  });

  it("tenant B cannot link one of its orders to A's entry", async () => {
    const orderB = await seedOrder(migrator, b.tenantId, randomUUID());
    const code = await runAsTenant(app, b.tenantId, () =>
      app.query(
        `insert into order_customer_details (order_id, tenant_id, customer_id) values ($1, $2, $3)`,
        [orderB, b.tenantId, customerA],
      ),
    ).then(() => undefined, sqlState);
    expect(code).toBe('23503');
  });

  it('tenant B cannot write an entry for tenant A', async () => {
    const code = await runAsTenant(app, b.tenantId, () =>
      app.query(
        `insert into customers (id, tenant_id, phone_display, phone_key, consent_logged_at)
         values ($1, $2, '030 23125 299', '493023125299', now())`,
        [randomUUID(), a.tenantId],
      ),
    ).then(() => undefined, sqlState);
    expect(code).toBe('42501');
  });

  it('a fresh connection without a tenant set reads nothing (SQLSTATE 42704)', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query(`select id from customers`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });
});
