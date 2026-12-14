import { runRetentionPass } from '@fluvo/core';
import { phoneKeyOf } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
} from '@fluvo/db/testing';
import {
  createDelivery,
  customerIdsWithKey,
  deletionLogOf,
  deliver,
  erasureEventsOf,
  type ErasureShop,
  personalDataOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Zwei-Tenant-Test der Loeschfrist (Regel 6, ADR 0066 Abschnitt 6): Jedes Restaurant wird mit seiner eigenen Frist und
// in seinem eigenen `withTenant` durchgesehen. Die kurze Frist von A loescht nie etwas bei B, und ein Restaurant, das die
// Durchsicht nicht nennt, bleibt unberuehrt, auch wenn seine Frist abgelaufen waere. Erfundene Testdaten.

const AFTER_2_MONTHS = new Date('2026-12-07T10:00:00.000Z');
const SAME_PHONE = '+49 30 23125 431';

function keyOf(phone: string): string {
  const key = phoneKeyOf(phone);
  if (key === null) throw new Error('Testrufnummer ohne Schluessel');
  return key;
}

describe('runRetentionPass across two restaurants', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shopA: ErasureShop;
  let shopB: ErasureShop;
  let shopC: ErasureShop;
  let orderA: string;
  let orderB: string;
  let orderC: string;

  async function setMonths(shop: ErasureShop, months: number): Promise<void> {
    await runAsTenant(migrator, shop.tenantId, () =>
      migrator.query(
        `update tenants set customer_entry_retention_months = $2, order_customer_data_retention_months = $2
          where id = $1`,
        [shop.tenantId, months],
      ),
    );
  }

  async function rememberedDelivery(shop: ErasureShop): Promise<string> {
    const orderId = await createDelivery(shop, { phone: SAME_PHONE, remember: 'yes' });
    await deliver(shop, orderId);
    return orderId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shopA = await seedErasureShop(migrator, 'Test-Pizzeria Frist A (erfunden)');
    shopB = await seedErasureShop(migrator, 'Test-Pizzeria Frist B (erfunden)');
    shopC = await seedErasureShop(migrator, 'Test-Pizzeria Frist C (erfunden)');
    await setMonths(shopA, 1);
    await setMonths(shopB, 24);
    await setMonths(shopC, 1);
    orderA = await rememberedDelivery(shopA);
    orderB = await rememberedDelivery(shopB);
    orderC = await rememberedDelivery(shopC);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('erases at A by its own short time and leaves B with its long time untouched', async () => {
    expect(
      await runRetentionPass({
        now: () => AFTER_2_MONTHS,
        listTenants: () => Promise.resolve([shopA.tenantId, shopB.tenantId]),
      }),
    ).toEqual({
      tenants: 2,
      customer_entries: 1,
      orders: 1,
      callback_tickets: 0,
      skipped: 0,
      kept_open: [],
      open_tickets_erased: [],
    });

    expect(await customerIdsWithKey(reader, shopA.tenantId, keyOf(SAME_PHONE))).toEqual([]);
    expect((await personalDataOf(reader, shopA.tenantId, orderA)).details).toEqual([]);

    expect(await customerIdsWithKey(reader, shopB.tenantId, keyOf(SAME_PHONE))).toHaveLength(1);
    expect((await personalDataOf(reader, shopB.tenantId, orderB)).details).toHaveLength(1);
    expect(await deletionLogOf(migrator, shopB.tenantId)).toEqual([]);
    expect(await erasureEventsOf(reader, shopB.tenantId)).toEqual([]);
  });

  it('leaves a restaurant the pass does not name untouched, even if its time is over', async () => {
    expect(await customerIdsWithKey(reader, shopC.tenantId, keyOf(SAME_PHONE))).toHaveLength(1);
    expect((await personalDataOf(reader, shopC.tenantId, orderC)).details).toHaveLength(1);
    expect(await deletionLogOf(migrator, shopC.tenantId)).toEqual([]);
  });
});
