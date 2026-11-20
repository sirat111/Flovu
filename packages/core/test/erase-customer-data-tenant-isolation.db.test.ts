import { eraseCustomerData } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { phoneKeyOf } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createDelivery,
  customerIdsWithKey,
  deletionLogOf,
  deliver,
  ERASURE_OWNER,
  erasureDeps,
  erasureEventsOf,
  type ErasureShop,
  personalDataOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Mandantentrennung des Loeschwegs (Regel 6): Zwei Restaurants kennen dieselbe Rufnummer. Loescht A alles zu ihr,
// bleiben Kundeneintrag und Kundendaten von B; B kann eine Bestellung von A nicht loeschen und erfaehrt nicht, dass es
// sie gibt; jedes Restaurant sieht nur seine Registereintraege und Ereignisse. Als `fluvo_app` unter RLS.

const PHONE = '+49 30 23125 361';

describe('eraseCustomerData — two tenants', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shopA: ErasureShop;
  let shopB: ErasureShop;
  let orderOfA: string;
  let orderOfB: string;
  let laterOrderOfA: string;
  let key: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shopA = await seedErasureShop(migrator, 'Test-Pizzeria Loeschweg A (erfunden)');
    shopB = await seedErasureShop(migrator, 'Test-Pizzeria Loeschweg B (erfunden)');
    const phoneKey = phoneKeyOf(PHONE);
    if (phoneKey === null) throw new Error('Testrufnummer ohne Schluessel');
    key = phoneKey;
    orderOfA = await createDelivery(shopA, {
      phone: PHONE,
      remember: 'yes',
      positionNote: 'A ohne Pilze (erfunden)',
    });
    await deliver(shopA, orderOfA);
    orderOfB = await createDelivery(shopB, {
      phone: PHONE,
      remember: 'yes',
      positionNote: 'B ohne Pilze (erfunden)',
    });
    await deliver(shopB, orderOfB);
    laterOrderOfA = await createDelivery(shopA, {
      phone: '+49 30 23125 362',
      positionNote: 'A extra Basilikum (erfunden)',
    });
    await deliver(shopA, laterOrderOfA);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('erases only the data of the tenant that asks, even for the same phone number', async () => {
    const bBefore = await personalDataOf(reader, shopB.tenantId, orderOfB);

    const result = await withTenant(shopA.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'all_by_phone', phone: PHONE, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(result).toEqual({ ok: true, customer_entries: 1, orders: 1 });

    expect(await customerIdsWithKey(reader, shopA.tenantId, key)).toEqual([]);
    expect(await customerIdsWithKey(reader, shopB.tenantId, key)).toHaveLength(1);
    expect(await personalDataOf(reader, shopB.tenantId, orderOfB)).toEqual(bBefore);
    expect(await deletionLogOf(migrator, shopB.tenantId)).toEqual([]);
    expect(await erasureEventsOf(reader, shopB.tenantId)).toEqual([]);
    expect(await deletionLogOf(migrator, shopA.tenantId)).not.toEqual([]);
  });

  it('does not let tenant A erase an expired customer entry of tenant B by its id', async () => {
    const [entryOfB] = await customerIdsWithKey(reader, shopB.tenantId, key);
    if (entryOfB === undefined) throw new Error('Kundeneintrag von B fehlt');
    const logOfA = await deletionLogOf(migrator, shopA.tenantId);
    const eventsOfA = await erasureEventsOf(reader, shopA.tenantId);

    const result = await withTenant(shopA.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        {
          scope: 'expired_entry',
          customer_id: entryOfB,
          expired_before: new Date('2099-01-01T00:00:00.000Z'),
          actor: 'system',
        },
        erasureDeps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });

    expect(await customerIdsWithKey(reader, shopB.tenantId, key)).toEqual([entryOfB]);
    expect(await deletionLogOf(migrator, shopA.tenantId)).toEqual(logOfA);
    expect(await erasureEventsOf(reader, shopA.tenantId)).toEqual(eventsOfA);
    expect(
      (await erasureEventsOf(reader, shopB.tenantId)).filter(
        (event) => event.type === 'consent.revoked',
      ),
    ).toEqual([]);
  });

  it('does not let tenant B erase an order of tenant A and answers as if it did not exist', async () => {
    const aBefore = await personalDataOf(reader, shopA.tenantId, laterOrderOfA);
    const logOfA = await deletionLogOf(migrator, shopA.tenantId);

    const result = await withTenant(shopB.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'order', order_id: laterOrderOfA, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await personalDataOf(reader, shopA.tenantId, laterOrderOfA)).toEqual(aBefore);
    expect(await deletionLogOf(migrator, shopA.tenantId)).toEqual(logOfA);
    expect(await deletionLogOf(migrator, shopB.tenantId)).toEqual([]);
  });
});
