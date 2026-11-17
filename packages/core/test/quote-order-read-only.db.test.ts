import { quoteOrder } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Die Rechnung liest nur: keine Bestellung, keine Position, kein Ereignis, kein Zaehler — auch nicht
// die Zaehlerzeile, die `createOrder` beim ersten Mal anlegt. Sie laeuft dazu in einer
// Nur-Lese-Transaktion, in der PostgreSQL jeden Schreibversuch auf jeder Tabelle ablehnt (25006).

const TZ = 'Europe/Berlin';

// Nach dem Tenant-Kontext darf die Transaktion noch auf „nur lesen" umgestellt werden (nur die
// Gegenrichtung ist nach der ersten Abfrage verboten).
async function readOnly(tx: Tx): Promise<void> {
  await tx.execute(sql`set transaction read only`);
}

describe('quoteOrder — writes nothing', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Nur-Lesen');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('leaves orders, items, revisions, details, events and counters untouched', async () => {
    const before = await orderTableCounts(migrator, f.tenantId);
    const pizza = { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 };
    const centre: Parameters<typeof quoteOrder>[1] = {
      order_type: 'delivery',
      items: [pizza],
      delivery_address: { postal_code: POSTAL.centre },
    };
    const drafts: Parameters<typeof quoteOrder>[1][] = [
      centre,
      { order_type: 'delivery', items: [pizza], delivery_address: { postal_code: POSTAL.outside } },
      { order_type: 'pickup', items: [pizza] },
      {
        order_type: 'takeaway',
        items: [{ item_id: f.soldOut.itemId, variant_id: f.soldOut.variantId, quantity: 1 }],
      },
    ];
    for (const draft of drafts) {
      await withTenant(f.tenantId, async (tx) => {
        await readOnly(tx);
        return quoteOrder(tx, draft, TZ, TUESDAY_NOON_BERLIN, '04:00');
      });
    }
    await withTenant(f.tenantId, async (tx) => {
      await readOnly(tx);
      return quoteOrder(tx, centre, TZ, TUESDAY_BEFORE_OPEN_BERLIN, '04:00');
    });

    expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
    expect(before.order_counters).toBe(0);
  });

  it('runs under a read-only transaction that really rejects writes', async () => {
    // Gegenprobe: ohne diese Sperre bewiese der Test oben nichts.
    await expect(
      withTenant(f.tenantId, async (tx) => {
        await readOnly(tx);
        await tx.execute(sql`insert into order_counters (tenant_id) values (${f.tenantId})`);
      }),
    ).rejects.toMatchObject({ cause: { code: '25006' } });
  });
});
