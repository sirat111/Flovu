import { eraseCustomerData } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  type EraseCustomerDataInput,
  type EraseCustomerDataResult,
  phoneKeyOf,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  amendWithNote,
  createDelivery,
  customerIdsWithKey,
  deletionLogOf,
  deliver,
  ERASURE_OWNER,
  erasureDeps,
  erasureEventsOf,
  type ErasureShop,
  personalDataOf,
  receiptOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Loeschweg fuer Personendaten (ADR 0066 Abschnitt 4 und Entscheidung vom 2026-11-19): drei Wege — nur der Kundeneintrag
// zu einer Rufnummer, alles zu einer Rufnummer, die Kundendaten einer Bestellung. Geloescht wird hart und nur Klasse a
// (ADR 0016); der Beleg (Kopf, Positionen, Fassungen, Summen, Ereignisse) bleibt unveraendert. Im selben Schritt stehen
// je geloeschtem Ziel ein Eintrag im Loeschregister und die Ereignisse `customer_data.erased` je Bestellung und
// `consent.revoked` je Kundeneintrag. Offene Bestellungen werden nicht geloescht: alles oder nichts. Geschrieben als
// `fluvo_app` ueber `withTenant`, gelesen als `fluvo_app` unter RLS. Erfundene Rufnummern aus +49 30 23125 xxx.

describe('eraseCustomerData', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: ErasureShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Loeschweg (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function erase(input: EraseCustomerDataInput): Promise<EraseCustomerDataResult> {
    return withTenant(shop.tenantId, (tx) => eraseCustomerData(tx, input, erasureDeps));
  }

  function keyOf(phone: string): string {
    const key = phoneKeyOf(phone);
    if (key === null) throw new Error('Testrufnummer ohne Schluessel');
    return key;
  }

  describe('everything for a phone number', () => {
    const PHONE = '+49 30 23125 311';
    const OTHER_PHONE = '+49 30 23125 312';
    let first: string;
    let second: string;
    let other: string;

    beforeAll(async () => {
      first = await createDelivery(shop, {
        phone: PHONE,
        remember: 'yes',
        positionNote: 'ohne Zwiebeln (erfunden)',
      });
      await amendWithNote(shop, first, 'extra scharf (erfunden)');
      await deliver(shop, first);
      // Dieselbe Rufnummer in anderer Schreibweise, ohne Einwilligung.
      second = await createDelivery(shop, { phone: '030 23125 311', remember: 'no' });
      await deliver(shop, second);
      other = await createDelivery(shop, {
        phone: OTHER_PHONE,
        remember: 'yes',
        positionNote: 'ohne Oliven (erfunden)',
      });
      await deliver(shop, other);
    });

    it('removes customer entry, customer details and position notes of every revision, and keeps the receipt', async () => {
      const receiptsBefore = [
        await receiptOf(reader, shop.tenantId, first),
        await receiptOf(reader, shop.tenantId, second),
      ];
      const [customerId] = await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE));
      expect((await personalDataOf(reader, shop.tenantId, first)).notes).toHaveLength(2);

      const result = await erase({ scope: 'all_by_phone', phone: PHONE, actor: ERASURE_OWNER });
      expect(result).toEqual({ ok: true, customer_entries: 1, orders: 2 });

      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([]);
      for (const orderId of [first, second]) {
        expect(await personalDataOf(reader, shop.tenantId, orderId)).toEqual({
          details: [],
          notes: [],
        });
      }

      // Beleg unveraendert; die frueheren Ereignisse stehen unveraendert vorn.
      for (const [index, orderId] of [first, second].entries()) {
        const before = receiptsBefore[index];
        const after = await receiptOf(reader, shop.tenantId, orderId);
        expect(after.order).toEqual(before?.order);
        expect(after.items).toEqual(before?.items);
        expect(after.revisions).toEqual(before?.revisions);
        expect(after.events.slice(0, before?.events.length)).toEqual(before?.events);
        expect(after.events.slice(before?.events.length).map((event) => event.type)).toEqual([
          'customer_data.erased',
        ]);
      }

      const events = await erasureEventsOf(reader, shop.tenantId);
      const erased = events.filter((event) => event.type === 'customer_data.erased');
      expect(erased.map((event) => event.order_id).sort()).toEqual([first, second].sort());
      for (const event of erased) {
        expect(event.actor).toBe(ERASURE_OWNER);
        expect(event.payload).toMatchObject({ scope: 'all_by_phone' });
      }
      expect(erased.find((event) => event.order_id === first)?.payload).toEqual({
        scope: 'all_by_phone',
        erased: ['order_details', 'order_notes'],
      });
      expect(erased.find((event) => event.order_id === second)?.payload).toEqual({
        scope: 'all_by_phone',
        erased: ['order_details'],
      });
      expect(events.filter((event) => event.type === 'consent.revoked')).toEqual([
        {
          type: 'consent.revoked',
          order_id: null,
          actor: ERASURE_OWNER,
          payload: { customer_id: customerId, scope: 'all_by_phone' },
        },
      ]);

      const log = await deletionLogOf(migrator, shop.tenantId);
      expect(log.map((entry) => `${entry.target_kind}:${entry.target_id}`).sort()).toEqual(
        [
          `customer:${customerId}`,
          `order_details:${first}`,
          `order_details:${second}`,
          `order_notes:${first}`,
        ].sort(),
      );
    });

    it('leaves the data of another phone number untouched', async () => {
      const remaining = await personalDataOf(reader, shop.tenantId, other);
      expect(remaining.details).toHaveLength(1);
      expect(remaining.notes).toHaveLength(1);
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(OTHER_PHONE))).toHaveLength(1);
    });

    it('finds nothing the second time and writes no second entry or event', async () => {
      const logBefore = await deletionLogOf(migrator, shop.tenantId);
      const eventsBefore = await erasureEventsOf(reader, shop.tenantId);
      const result = await erase({
        scope: 'all_by_phone',
        phone: '0049 30 23125 311',
        actor: ERASURE_OWNER,
      });
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
      expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(eventsBefore);
    });
  });

  describe('only the customer entry of a phone number', () => {
    const PHONE = '+49 30 23125 321';

    it('removes the entry, keeps the order data and unlinks it from the entry', async () => {
      const orderId = await createDelivery(shop, {
        phone: PHONE,
        remember: 'yes',
        positionNote: 'gut durch (erfunden)',
      });
      await deliver(shop, orderId);
      const [customerId] = await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE));
      const before = await personalDataOf(reader, shop.tenantId, orderId);
      const receiptBefore = await receiptOf(reader, shop.tenantId, orderId);
      const logBefore = await deletionLogOf(migrator, shop.tenantId);

      const result = await erase({ scope: 'customer_entry', phone: PHONE, actor: ERASURE_OWNER });
      expect(result).toEqual({ ok: true, customer_entries: 1, orders: 0 });

      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(PHONE))).toEqual([]);
      const after = await personalDataOf(reader, shop.tenantId, orderId);
      expect(after.notes).toEqual(before.notes);
      expect(after.details).toEqual([{ ...before.details[0], customer_id: null }]);
      expect(await receiptOf(reader, shop.tenantId, orderId)).toEqual(receiptBefore);

      const events = await erasureEventsOf(reader, shop.tenantId);
      expect(events).toContainEqual({
        type: 'consent.revoked',
        order_id: null,
        actor: ERASURE_OWNER,
        payload: { customer_id: customerId, scope: 'customer_entry' },
      });
      expect(events.filter((event) => event.order_id === orderId)).toEqual([]);
      expect((await deletionLogOf(migrator, shop.tenantId)).slice(logBefore.length)).toEqual([
        expect.objectContaining({ target_kind: 'customer', target_id: customerId }),
      ]);

      expect(await erase({ scope: 'customer_entry', phone: PHONE, actor: ERASURE_OWNER })).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('also works while an order of that number is still open, without touching it', async () => {
      const phone = '+49 30 23125 322';
      const open = await createDelivery(shop, { phone, remember: 'yes' });
      const before = await personalDataOf(reader, shop.tenantId, open);

      const result = await erase({ scope: 'customer_entry', phone, actor: ERASURE_OWNER });
      expect(result).toEqual({ ok: true, customer_entries: 1, orders: 0 });
      expect((await personalDataOf(reader, shop.tenantId, open)).details).toEqual([
        { ...before.details[0], customer_id: null },
      ]);
    });
  });

  describe('the customer details of one order', () => {
    it('removes details and notes of that order only and keeps the customer entry', async () => {
      const phone = '+49 30 23125 331';
      const target = await createDelivery(shop, {
        phone,
        remember: 'yes',
        positionNote: 'ohne Knoblauch (erfunden)',
      });
      await deliver(shop, target);
      const sibling = await createDelivery(shop, { phone, remember: 'yes' });
      await deliver(shop, sibling);
      const receiptBefore = await receiptOf(reader, shop.tenantId, target);
      const logBefore = await deletionLogOf(migrator, shop.tenantId);

      const result = await erase({ scope: 'order', order_id: target, actor: ERASURE_OWNER });
      expect(result).toEqual({ ok: true, customer_entries: 0, orders: 1 });

      expect(await personalDataOf(reader, shop.tenantId, target)).toEqual({
        details: [],
        notes: [],
      });
      expect((await personalDataOf(reader, shop.tenantId, sibling)).details).toHaveLength(1);
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(phone))).toHaveLength(1);

      const after = await receiptOf(reader, shop.tenantId, target);
      expect(after.order).toEqual(receiptBefore.order);
      expect(after.items).toEqual(receiptBefore.items);
      expect(after.events.slice(0, receiptBefore.events.length)).toEqual(receiptBefore.events);
      expect(after.events.slice(receiptBefore.events.length)).toEqual([
        expect.objectContaining({
          type: 'customer_data.erased',
          payload: { scope: 'order', erased: ['order_details', 'order_notes'] },
        }),
      ]);
      expect(
        (await deletionLogOf(migrator, shop.tenantId))
          .slice(logBefore.length)
          .map((entry) => `${entry.target_kind}:${entry.target_id}`)
          .sort(),
      ).toEqual([`order_details:${target}`, `order_notes:${target}`]);

      expect(await erase({ scope: 'order', order_id: target, actor: ERASURE_OWNER })).toEqual({
        ok: false,
        error: 'not_found',
      });
    });

    it('treats an unknown order as not found', async () => {
      expect(await erase({ scope: 'order', order_id: randomUUID(), actor: ERASURE_OWNER })).toEqual(
        { ok: false, error: 'not_found' },
      );
    });
  });

  describe('open orders', () => {
    it('does not erase the customer details of an open order', async () => {
      const open = await createDelivery(shop, {
        phone: '+49 30 23125 341',
        positionNote: 'in Scheiben (erfunden)',
      });
      const before = await personalDataOf(reader, shop.tenantId, open);
      const logBefore = await deletionLogOf(migrator, shop.tenantId);

      expect(await erase({ scope: 'order', order_id: open, actor: ERASURE_OWNER })).toEqual({
        ok: false,
        error: 'order_open',
      });
      expect(await personalDataOf(reader, shop.tenantId, open)).toEqual(before);
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
    });

    it('erases nothing for a phone number if one of its orders is still open', async () => {
      const phone = '+49 30 23125 342';
      const done = await createDelivery(shop, {
        phone,
        remember: 'yes',
        positionNote: 'kalt (erfunden)',
      });
      await deliver(shop, done);
      const open = await createDelivery(shop, { phone: '030 23125 342' });
      const doneBefore = await personalDataOf(reader, shop.tenantId, done);
      const openBefore = await personalDataOf(reader, shop.tenantId, open);
      const logBefore = await deletionLogOf(migrator, shop.tenantId);
      const eventsBefore = await erasureEventsOf(reader, shop.tenantId);

      expect(await erase({ scope: 'all_by_phone', phone, actor: ERASURE_OWNER })).toEqual({
        ok: false,
        error: 'order_open',
      });
      expect(await personalDataOf(reader, shop.tenantId, done)).toEqual(doneBefore);
      expect(await personalDataOf(reader, shop.tenantId, open)).toEqual(openBefore);
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(phone))).toHaveLength(1);
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
      expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(eventsBefore);
    });
  });

  describe('one step', () => {
    it('rolls back erasure, register entry and events together when the step fails afterwards', async () => {
      const phone = '+49 30 23125 351';
      const orderId = await createDelivery(shop, {
        phone,
        remember: 'yes',
        positionNote: 'extra Kaese (erfunden)',
      });
      await deliver(shop, orderId);
      const before = await personalDataOf(reader, shop.tenantId, orderId);
      const logBefore = await deletionLogOf(migrator, shop.tenantId);
      const eventsBefore = await erasureEventsOf(reader, shop.tenantId);

      const failure = new Error('erzwungener Fehler nach dem Loeschen');
      await expect(
        withTenant(shop.tenantId, async (tx) => {
          const result = await eraseCustomerData(
            tx,
            { scope: 'all_by_phone', phone, actor: ERASURE_OWNER },
            erasureDeps,
          );
          expect(result).toEqual({ ok: true, customer_entries: 1, orders: 1 });
          throw failure;
        }),
      ).rejects.toBe(failure);

      expect(await personalDataOf(reader, shop.tenantId, orderId)).toEqual(before);
      expect(await customerIdsWithKey(reader, shop.tenantId, keyOf(phone))).toHaveLength(1);
      expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
      expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(eventsBefore);
    });
  });

  describe('input', () => {
    it('finds nothing for a phone number without digits', async () => {
      expect(
        await erase({ scope: 'all_by_phone', phone: 'keine Angabe', actor: ERASURE_OWNER }),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('rejects a malformed order id without touching the database', async () => {
      const malformed = { scope: 'order', order_id: 'nicht-eine-id', actor: ERASURE_OWNER };
      expect(
        await withTenant(shop.tenantId, (tx) =>
          // @ts-expect-error -- Absichtlich falsche Form: Der Kern prueft jede Eingabe selbst (Zod).
          eraseCustomerData(tx, malformed, erasureDeps),
        ),
      ).toEqual({ ok: false, error: 'invalid_input' });
    });
  });
});
