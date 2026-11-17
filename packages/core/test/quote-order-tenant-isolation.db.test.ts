import { quoteOrder } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';

// Mandantentrennung der Rechnung (Skill fluvo-multi-tenant): Artikel und Zonen von B sind fuer A
// unsichtbar (RLS) und verhalten sich wie unbekannt. Ohne Tenant-Kontext liest die Rechnung nichts.

const TZ = 'Europe/Berlin';
const POSTAL_ONLY_B = '99977';

describe('quoteOrder — tenant isolation', () => {
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;
  let zoneOnlyB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'A');
    b = await seedQuoteFixture(migrator, 'B');
    zoneOnlyB = await seedDeliveryZone(migrator, b.tenantId, { name: 'Nur-B (erfunden)' });
    await seedDeliveryZonePostalCode(migrator, b.tenantId, zoneOnlyB, POSTAL_ONLY_B);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('names only own items in the totals per item', async () => {
    const q = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        {
          order_type: 'pickup',
          items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
        },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    if (!q.goods.ok) throw new Error('test: expected priced goods');

    expect(q.goods.item_totals.map((total) => total.item_id)).toEqual([a.pizza.itemId]);
    expect(JSON.stringify(q)).not.toContain(b.pizza.itemId);
  });

  it('treats an item of tenant B as not_found for tenant A', async () => {
    const q = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        {
          order_type: 'delivery',
          items: [{ item_id: b.pizza.itemId, variant_id: b.pizza.variantId, quantity: 1 }],
          delivery_address: { postal_code: POSTAL.centre },
        },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    // Die Zone ist die von A, nie die Zone von B mit derselben PLZ.
    expect(q).toMatchObject({
      delivery: { ok: true, terms: { zone_id: a.zoneCentre } },
      goods: { ok: false, error: 'not_found', item_index: 0 },
      charge: null,
    });
  });

  it('treats a zone that only tenant B maintains as outside_delivery_area for tenant A', async () => {
    const draft = {
      order_type: 'delivery',
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
      delivery_address: { postal_code: POSTAL_ONLY_B },
    } as const;
    const forA = await withTenant(a.tenantId, (tx) =>
      quoteOrder(tx, draft, TZ, TUESDAY_NOON_BERLIN, '04:00'),
    );
    expect(forA).toMatchObject({
      delivery: { ok: false, error: 'outside_delivery_area' },
      goods: { ok: true, subtotal_cents: 1200 },
      charge: null,
    });

    // Gegenprobe: fuer B selbst ist die Zone bekannt.
    const forB = await withTenant(b.tenantId, (tx) =>
      quoteOrder(
        tx,
        {
          ...draft,
          items: [{ item_id: b.pizza.itemId, variant_id: b.pizza.variantId, quantity: 1 }],
        },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    expect(forB).toMatchObject({ delivery: { ok: true, terms: { zone_id: zoneOnlyB } } });
  });

  it('treats an extra of tenant B on an item of tenant A as not_found, without a charge', async () => {
    const q = await withTenant(a.tenantId, (tx) =>
      quoteOrder(
        tx,
        {
          order_type: 'pickup',
          items: [
            {
              item_id: a.pizza.itemId,
              variant_id: a.pizza.variantId,
              quantity: 1,
              option_ids: [b.pizzaOptions.basil],
            },
          ],
        },
        TZ,
        TUESDAY_NOON_BERLIN,
        '04:00',
      ),
    );
    expect(q).toEqual({
      open: true,
      order_type: 'pickup',
      goods: { ok: false, error: 'not_found', item_index: 0 },
      charge: null,
    });
  });

  it('treats a mixed pair of item and variant across tenants as not_found', async () => {
    const mixed = [
      { item_id: b.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 },
      { item_id: a.pizza.itemId, variant_id: b.pizza.variantId, quantity: 1 },
    ];
    for (const item of mixed) {
      const q = await withTenant(a.tenantId, (tx) =>
        quoteOrder(tx, { order_type: 'takeaway', items: [item] }, TZ, TUESDAY_NOON_BERLIN, '04:00'),
      );
      expect(q).toEqual({
        open: true,
        order_type: 'takeaway',
        goods: { ok: false, error: 'not_found', item_index: 0 },
        charge: null,
      });
    }
  });

  it('reads nothing without a tenant context and fails loudly instead', async () => {
    await expect(
      withTenant(a.tenantId, async (tx) => {
        // Tenant-Kontext innerhalb der Transaktion leeren: RLS-Policies werten '' als uuid aus.
        await tx.execute(sql`select set_config('app.tenant_id', '', true)`);
        return quoteOrder(
          tx,
          {
            order_type: 'delivery',
            items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
            delivery_address: { postal_code: POSTAL.centre },
          },
          TZ,
          TUESDAY_NOON_BERLIN,
          '04:00',
        );
      }),
    ).rejects.toMatchObject({ cause: { code: '22P02' } });
  });
});
