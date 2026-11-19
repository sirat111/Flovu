// Pool-Groesse 1, bevor das erste withTenant den Pool erzeugt: A und B laufen nacheinander ueber dieselbe Verbindung
// (Skill fluvo-multi-tenant, Schritt 5).
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { eraseCustomerData } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { phoneKeyOf } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createDelivery,
  customerIdsWithKey,
  deliver,
  ERASURE_OWNER,
  erasureDeps,
  type ErasureShop,
  type PersonalData,
  personalDataOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Die Tabellen, aus denen `fluvo_app` loeschen darf (Migration 0048), verlieren ohne gesetztes Restaurant nichts
// (Regel 6, Skill fluvo-multi-tenant Schritte 4 und 5): Auf einer frischen Verbindung fehlt `app.tenant_id` (42704), auf
// einer benutzten ist der Wert am Ende der Transaktion verfallen (22P02). Und ueber dieselbe Verbindung nacheinander
// als A und B laeuft der Kontext nicht ueber: B loescht nichts von A. Gezaehlt wird als Eigentuemer unter dem jeweiligen
// Restaurant (FORCE RLS gilt auch fuer ihn).

const PHONE_ERASED = '+49 30 23125 371';
const PHONE_KEPT = '+49 30 23125 372';
const PHONE_OF_B = '+49 30 23125 373';

const ERASABLE_TABLES = ['customers', 'order_customer_details', 'order_item_notes'] as const;

function keyOf(phone: string): string {
  const key = phoneKeyOf(phone);
  if (key === null) throw new Error('Testrufnummer ohne Schluessel');
  return key;
}

describe('erasable tables without a tenant context (fluvo_app)', () => {
  let migrator: DbClient;
  let shopA: ErasureShop;
  let shopB: ErasureShop;
  let erasedOrderOfA: string;
  let keptOrderOfA: string;
  let orderOfB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    shopA = await seedErasureShop(migrator, 'Test-Pizzeria Ohne Kontext A (erfunden)');
    shopB = await seedErasureShop(migrator, 'Test-Pizzeria Ohne Kontext B (erfunden)');
    erasedOrderOfA = await createDelivery(shopA, {
      phone: PHONE_ERASED,
      remember: 'yes',
      positionNote: 'A ohne Zwiebeln (erfunden)',
    });
    await deliver(shopA, erasedOrderOfA);
    keptOrderOfA = await createDelivery(shopA, {
      phone: PHONE_KEPT,
      remember: 'yes',
      positionNote: 'A extra scharf (erfunden)',
    });
    await deliver(shopA, keptOrderOfA);
    orderOfB = await createDelivery(shopB, {
      phone: PHONE_OF_B,
      remember: 'yes',
      positionNote: 'B ohne Oliven (erfunden)',
    });
    await deliver(shopB, orderOfB);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  interface Snapshot {
    readonly a: PersonalData;
    readonly b: PersonalData;
    readonly customersOfA: readonly string[];
    readonly customersOfB: readonly string[];
  }

  async function snapshot(): Promise<Snapshot> {
    return {
      a: await personalDataOf(migrator, shopA.tenantId, keptOrderOfA),
      b: await personalDataOf(migrator, shopB.tenantId, orderOfB),
      customersOfA: await customerIdsWithKey(migrator, shopA.tenantId, keyOf(PHONE_KEPT)),
      customersOfB: await customerIdsWithKey(migrator, shopB.tenantId, keyOf(PHONE_OF_B)),
    };
  }

  it.each(ERASABLE_TABLES)(
    'a fresh connection without a tenant deletes nothing from %s (SQLSTATE 42704)',
    async (table) => {
      const before = await snapshot();
      expect(before.a.details).toHaveLength(1);
      expect(before.a.notes).toHaveLength(1);
      expect(before.customersOfA).toHaveLength(1);

      const fresh = await connectApp();
      try {
        await expect(fresh.query(`delete from ${table}`)).rejects.toMatchObject({
          code: '42704',
        });
      } finally {
        await closeQuietly(fresh);
      }
      expect(await snapshot()).toEqual(before);
    },
  );

  it.each(ERASABLE_TABLES)(
    'a used connection whose tenant has expired deletes nothing from %s (SQLSTATE 22P02)',
    async (table) => {
      const before = await snapshot();
      const used = await connectApp();
      try {
        await used.query('begin');
        await used.query(`select set_config('app.tenant_id', $1, true)`, [shopA.tenantId]);
        await used.query('commit');
        await expect(used.query(`delete from ${table}`)).rejects.toMatchObject({
          code: '22P02',
        });
      } finally {
        await closeQuietly(used);
      }
      expect(await snapshot()).toEqual(before);
    },
  );

  it('does not carry the tenant over when A and then B erase over the same pooled connection', async () => {
    const before = await snapshot();
    const keptCustomerOfA = before.customersOfA[0];
    if (keptCustomerOfA === undefined) throw new Error('Kundeneintrag von A fehlt');

    const byA = await withTenant(shopA.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'all_by_phone', phone: PHONE_ERASED, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(byA).toEqual({ ok: true, customer_entries: 1, orders: 1 });

    const deletedByB = await withTenant(shopB.tenantId, async (tx) => {
      const counts: number[] = [];
      for (const res of [
        await tx.execute(sql`delete from customers where id = ${keptCustomerOfA}`),
        await tx.execute(sql`delete from order_customer_details where order_id = ${keptOrderOfA}`),
        await tx.execute(sql`delete from order_item_notes where order_id = ${keptOrderOfA}`),
      ]) {
        counts.push(res.rowCount ?? 0);
      }
      return counts;
    });
    expect(deletedByB).toEqual([0, 0, 0]);

    const commandByB = await withTenant(shopB.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'order', order_id: keptOrderOfA, actor: ERASURE_OWNER },
        erasureDeps,
      ),
    );
    expect(commandByB).toEqual({ ok: false, error: 'not_found' });

    expect(await snapshot()).toEqual(before);
    expect(await personalDataOf(migrator, shopA.tenantId, erasedOrderOfA)).toEqual({
      details: [],
      notes: [],
    });
  });
});
