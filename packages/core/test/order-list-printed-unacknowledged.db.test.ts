import { acknowledgeOrder, readTodayOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedOrderableTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { OpenOrderListItem } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  afterPlaced,
  placeOrder,
  PRINT_STAFF,
  recordPrint,
} from './helpers/unacknowledged-print.js';

// Die offene Liste sagt je Bestellung, ob ihr Bon ohne Quittieren gedruckt wurde (`printed_unacknowledged`), damit die
// Annahme es in der Zeile nennt. Das Merkmal kommt aus dem Ereignis `order.printed_unacknowledged`, nicht aus einer
// Spalte, und bleibt nach einem spaeten Quittieren stehen. Fehlt es, wurde nicht so gedruckt.

const DUE = afterPlaced(120_000);

describe('readTodayOrders names an order whose bon printed without an acknowledgement', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function openOrders(tenantId: string): Promise<ReadonlyMap<string, OpenOrderListItem>> {
    const page = await withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', DUE));
    expect(page.incomplete).toEqual([]);
    return new Map(page.orders.map((order) => [order.id, order]));
  }

  it('only the printed order carries the flag, the others have no such field', async () => {
    const shop = await seedOrderableTenant(migrator, 'Liste unquittiert gedruckt');
    const printed = await placeOrder(shop);
    const waiting = await placeOrder(shop);
    const byHand = await placeOrder(shop, { channel: 'manual', acknowledged: true });
    expect(await recordPrint(shop.tenantId, printed, DUE)).toEqual({ ok: true, changed: true });

    const orders = await openOrders(shop.tenantId);

    expect(orders.size).toBe(3);
    expect(orders.get(printed)).toMatchObject({
      printed_unacknowledged: true,
      acknowledged: false,
    });
    expect(orders.get(waiting)).not.toHaveProperty('printed_unacknowledged');
    expect(orders.get(byHand)).not.toHaveProperty('printed_unacknowledged');
  });

  it('the flag stays after a late acknowledgement', async () => {
    const shop = await seedOrderableTenant(migrator, 'Liste spaet quittiert');
    const orderId = await placeOrder(shop);
    await recordPrint(shop.tenantId, orderId, DUE);
    const acknowledged = await withTenant(shop.tenantId, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: PRINT_STAFF },
        fixedDeps(DUE),
      ),
    );
    expect(acknowledged).toMatchObject({ ok: true, changed: true });

    expect((await openOrders(shop.tenantId)).get(orderId)).toMatchObject({
      printed_unacknowledged: true,
      acknowledged: true,
    });
  });

  it('two restaurants: the print in A marks nothing in B, and neither lists the other', async () => {
    const a = await seedOrderableTenant(migrator, 'Liste Mandant A');
    const b = await seedOrderableTenant(migrator, 'Liste Mandant B');
    const orderA = await placeOrder(a);
    const orderB = await placeOrder(b);
    await recordPrint(a.tenantId, orderA, DUE);

    const ordersA = await openOrders(a.tenantId);
    const ordersB = await openOrders(b.tenantId);

    expect([...ordersA.keys()]).toEqual([orderA]);
    expect([...ordersB.keys()]).toEqual([orderB]);
    expect(ordersA.get(orderA)).toMatchObject({ printed_unacknowledged: true });
    expect(ordersB.get(orderB)).not.toHaveProperty('printed_unacknowledged');
  });
});
