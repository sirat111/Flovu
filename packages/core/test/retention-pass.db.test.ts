import { eraseCustomerData, RetentionPassError, runRetentionPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { phoneKeyOf } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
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
  receiptOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Loeschfrist als taegliche Durchsicht (ADR 0066 Abschnitt 6 und Entscheidung vom 2026-11-19): je Restaurant in eigenem `withTenant`,
// tabellen-scharf — der Kundeneintrag nach seiner Frist ab letzter Bestellung, die Kundendaten einer Bestellung
// (Kundendaten, Positionsnotizen) nach ihrer Frist ab Bestelldatum. Geloescht wird nur ueber `eraseCustomerData`, also mit
// Register und Ereignissen, Akteur `system`. Offene Bestellungen bleiben. Ein zweiter Lauf aendert nichts. Die Uhr wird
// hereingereicht: dieselben Daten, zwei Uhren, zwei Ergebnisse. Die Durchsicht bekommt hier ihre Restaurants von Hand,
// damit sie die Daten der uebrigen Tests nie beruehrt. Erfundene Rufnummern aus +49 30 23125 xxx.

// Alle Bestellungen der Helfer entstehen am 2026-10-06 um 10:00 UTC.
const BEFORE_24_MONTHS = new Date('2028-10-06T09:00:00.000Z');
const AFTER_24_MONTHS = new Date('2028-10-06T11:00:00.000Z');
const AFTER_13_MONTHS = new Date('2027-11-06T10:00:00.000Z');

function keyOf(phone: string): string {
  const key = phoneKeyOf(phone);
  if (key === null) throw new Error('Testrufnummer ohne Schluessel');
  return key;
}

function pass(tenants: readonly string[], now: Date) {
  return runRetentionPass({ now: () => now, listTenants: () => Promise.resolve(tenants) });
}

describe('runRetentionPass', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function setMonths(shop: ErasureShop, customer: number, order: number): Promise<void> {
    await runAsTenant(migrator, shop.tenantId, () =>
      migrator.query(
        `update tenants set customer_entry_retention_months = $2, order_customer_data_retention_months = $3
          where id = $1`,
        [shop.tenantId, customer, order],
      ),
    );
  }

  // Eine gelieferte Bestellung mit gemerktem Kundeneintrag und einer Positionsnotiz.
  async function rememberedDelivery(shop: ErasureShop, phone: string): Promise<string> {
    const orderId = await createDelivery(shop, {
      phone,
      remember: 'yes',
      positionNote: 'ohne Zwiebeln (erfunden)',
    });
    await deliver(shop, orderId);
    return orderId;
  }

  describe('with the default of 24 months', () => {
    const PHONE = '+49 30 23125 411';
    let shop: ErasureShop;
    let orderId: string;

    beforeAll(async () => {
      shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist (erfunden)');
      orderId = await rememberedDelivery(shop, PHONE);
    });

    it('keeps customer entry and order data that are not expired yet', async () => {
      expect(await pass([shop.tenantId], BEFORE_24_MONTHS)).toEqual({
        tenants: 1,
        customer_entries: 0,
        orders: 0,
        callback_tickets: 0,
        skipped: 0,
        kept_open: [],
        open_tickets_erased: [],
      });
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toHaveLength(1);
      const data = await personalDataOf(reader, shop.tenantId, orderId);
      expect(data.details).toHaveLength(1);
      expect(data.notes).toHaveLength(1);
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual([]);
    });

    it('erases what is expired through the erasure path, with register and events by the system', async () => {
      const [customerId] = await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE));
      const receiptBefore = await receiptOf(reader, shop.tenantId, orderId);

      expect(await pass([shop.tenantId], AFTER_24_MONTHS)).toEqual({
        tenants: 1,
        customer_entries: 1,
        orders: 1,
        callback_tickets: 0,
        skipped: 0,
        kept_open: [],
        open_tickets_erased: [],
      });

      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([]);
      expect(await personalDataOf(reader, shop.tenantId, orderId)).toEqual({
        details: [],
        notes: [],
      });
      const receiptAfter = await receiptOf(reader, shop.tenantId, orderId);
      expect(receiptAfter.order).toEqual(receiptBefore.order);
      expect(receiptAfter.items).toEqual(receiptBefore.items);

      const log = await deletionLogOf(migrator, shop.tenantId);
      expect(log.map((entry) => [entry.target_kind, entry.target_id]).sort()).toEqual(
        [
          ['customer', customerId],
          ['order_details', orderId],
          ['order_notes', orderId],
        ].sort(),
      );

      expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(
        expect.arrayContaining([
          {
            type: 'consent.revoked',
            order_id: null,
            actor: 'system',
            payload: { customer_id: customerId, scope: 'expired_entry' },
          },
          {
            type: 'customer_data.erased',
            order_id: orderId,
            actor: 'system',
            payload: { scope: 'order', erased: ['order_details', 'order_notes'] },
          },
        ]),
      );
      expect(await erasureEventsOf(reader, shop.tenantId)).toHaveLength(2);
    });

    it('changes nothing on a second pass', async () => {
      const logBefore = await deletionLogOf(migrator, shop.tenantId);
      expect(await pass([shop.tenantId], AFTER_24_MONTHS)).toEqual({
        tenants: 1,
        customer_entries: 0,
        orders: 0,
        callback_tickets: 0,
        skipped: 0,
        kept_open: [],
        open_tickets_erased: [],
      });
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
      expect(await erasureEventsOf(reader, shop.tenantId)).toHaveLength(2);
    });
  });

  describe('each table follows its own setting', () => {
    it('erases an expired customer entry and keeps the order data that are still within their time', async () => {
      const PHONE = '+49 30 23125 412';
      const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Eintrag (erfunden)');
      await setMonths(shop, 12, 24);
      const orderId = await rememberedDelivery(shop, PHONE);

      expect(await pass([shop.tenantId], AFTER_13_MONTHS)).toMatchObject({
        customer_entries: 1,
        orders: 0,
      });
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([]);
      const data = await personalDataOf(reader, shop.tenantId, orderId);
      expect(data.details).toHaveLength(1);
      expect(data.details[0]).toMatchObject({ customer_id: null });
      expect(data.notes).toHaveLength(1);
    });

    it('erases expired order data and keeps the customer entry that is still within its time', async () => {
      const PHONE = '+49 30 23125 413';
      const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Bestellung (erfunden)');
      await setMonths(shop, 24, 12);
      const orderId = await rememberedDelivery(shop, PHONE);

      expect(await pass([shop.tenantId], AFTER_13_MONTHS)).toMatchObject({
        customer_entries: 0,
        orders: 1,
      });
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toHaveLength(1);
      expect(await personalDataOf(reader, shop.tenantId, orderId)).toEqual({
        details: [],
        notes: [],
      });
    });
  });

  it('never erases an open order and names it as kept', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist offen (erfunden)');
    const open = await createDelivery(shop, { phone: '+49 30 23125 414', remember: 'no' });
    const done = await createDelivery(shop, { phone: '+49 30 23125 415', remember: 'no' });
    await deliver(shop, done);

    expect(await pass([shop.tenantId], AFTER_24_MONTHS)).toEqual({
      tenants: 1,
      customer_entries: 0,
      orders: 1,
      callback_tickets: 0,
      skipped: 0,
      kept_open: [{ tenantId: shop.tenantId, orders: 1 }],
      open_tickets_erased: [],
    });
    expect((await personalDataOf(reader, shop.tenantId, open)).details).toHaveLength(1);
    expect((await personalDataOf(reader, shop.tenantId, done)).details).toEqual([]);
  });

  it('works through more expired rows than fit in one batch', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist viele (erfunden)');
    const orders: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const orderId = await createDelivery(shop, {
        phone: `+49 30 23125 42${index}`,
        remember: 'yes',
      });
      await deliver(shop, orderId);
      orders.push(orderId);
    }

    const summary = await runRetentionPass({
      now: () => AFTER_24_MONTHS,
      listTenants: () => Promise.resolve([shop.tenantId]),
      batchSize: 2,
    });
    expect(summary).toMatchObject({ customer_entries: 5, orders: 5 });
    for (const orderId of orders) {
      expect((await personalDataOf(reader, shop.tenantId, orderId)).details).toEqual([]);
    }
  });

  it('goes on with the other restaurants when one fails, and throws the failure without personal data', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Fehler (erfunden)');
    const orderId = await rememberedDelivery(shop, '+49 30 23125 416');
    // Ein Restaurant, das es nicht gibt: seine Einstellungen sind nicht lesbar.
    const missing = randomUUID();

    const error: unknown = await pass([missing, shop.tenantId], AFTER_24_MONTHS).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(RetentionPassError);
    if (!(error instanceof RetentionPassError)) return;
    expect(error.summary).toMatchObject({ tenants: 2, customer_entries: 1, orders: 1 });
    expect(error.tenantFailures).toEqual([
      { tenantId: missing, steps: ['customer_data'], errorClass: 'other' },
    ]);
    expect((await personalDataOf(reader, shop.tenantId, orderId)).details).toEqual([]);
  });

  describe('the trigger of a customer entry is its last order', () => {
    it('keeps an entry created long ago whose last order is within the time', async () => {
      const PHONE = '+49 30 23125 417';
      const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Ausloeser (erfunden)');
      await rememberedDelivery(shop, PHONE);
      await runAsTenant(migrator, shop.tenantId, () =>
        migrator.query(`update customers set created_at = '2020-01-01T00:00:00Z'`),
      );

      expect(await pass([shop.tenantId], BEFORE_24_MONTHS)).toMatchObject({ customer_entries: 0 });
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toHaveLength(1);
    });

    it('does not erase an entry by its id when it is not expired before the given point in time', async () => {
      const PHONE = '+49 30 23125 418';
      const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Stichtag (erfunden)');
      await rememberedDelivery(shop, PHONE);
      const [customerId] = await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE));
      if (customerId === undefined) throw new Error('Kundeneintrag fehlt');

      const result = await withTenant(shop.tenantId, (tx) =>
        eraseCustomerData(
          tx,
          {
            scope: 'expired_entry',
            customer_id: customerId,
            expired_before: new Date('2026-10-06T09:00:00.000Z'),
            actor: 'system',
          },
          { now: () => AFTER_24_MONTHS },
        ),
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([customerId]);
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual([]);
    });

    it('keeps an entry that a concurrent order refreshes while the pass waits for it', async () => {
      const PHONE = '+49 30 23125 419';
      const shop = await seedErasureShop(migrator, 'Test-Pizzeria Frist Wettlauf (erfunden)');
      await rememberedDelivery(shop, PHONE);
      const [customerId] = await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE));
      if (customerId === undefined) throw new Error('Kundeneintrag fehlt');

      // Eine zweite Verbindung frischt den Eintrag auf wie eine Bestellung mit „merken = ja" und haelt die Sperre.
      const refresher = await connectApp();
      try {
        const pidRes = await refresher.query<{ pid: number }>('select pg_backend_pid() as pid');
        const refresherPid = pidRes.rows[0]?.pid;
        if (refresherPid === undefined) throw new Error('pg_backend_pid lieferte keine Zeile');
        await refresher.query('begin');
        await refresher.query(`select set_config('app.tenant_id', $1, true)`, [shop.tenantId]);
        await refresher.query(`update customers set last_order_at = $2 where id = $1`, [
          customerId,
          AFTER_24_MONTHS,
        ]);

        const passing = pass([shop.tenantId], AFTER_24_MONTHS);
        await untilBlockedBy(refresherPid);
        await refresher.query('commit');

        expect(await passing).toMatchObject({ customer_entries: 0 });
      } finally {
        await refresher.query('rollback').catch(() => {});
        await closeQuietly(refresher);
      }
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([customerId]);
    });
  });

  // Wartet, bis eine Verbindung auf die Sperre von `pid` wartet: Dann steht die Durchsicht an der gesperrten Zeile.
  // Nur diese eine Verbindung zaehlt; Sperren paralleler Tests bleiben aussen vor.
  async function untilBlockedBy(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const res = await migrator.query<{ blocked: boolean }>(
        `select exists (select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))) as blocked`,
        [pid],
      );
      if (res.rows[0]?.blocked === true) return;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error('Die Durchsicht hat nie auf die Sperre gewartet');
  }
});
