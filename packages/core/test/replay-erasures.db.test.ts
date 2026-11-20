import { replayErasures } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { phoneKeyOf, type ReplayErasuresInput, type ReplayErasuresResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createDelivery,
  customerIdsWithKey,
  deletionLogOf,
  deliver,
  erasureDeps,
  erasureEventsOf,
  type ErasureShop,
  personalDataOf,
  receiptOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';

// Nachholen aus dem Loeschregister nach einem Rueckspielen (ADR 0066 Abschnitt 7): Der zurueckgespielte Stand enthaelt
// Personendaten, die laut Register schon einmal geloescht wurden. Je Ziel-ID wird geloescht, was noch da ist, und
// uebersprungen, was fehlt — ohne Fehler, beliebig oft. Wie beim Loeschweg bleibt der Beleg, und je Ziel entstehen ein
// neuer Registereintrag und die Ereignisse, damit die Lesewege die Bestellung als „geloescht" erkennen (Q84).
// Geschrieben als `fluvo_app` ueber `withTenant`. Erfundene Rufnummern aus +49 30 23125 xxx.

describe('replayErasures', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: ErasureShop;
  let otherShop: ErasureShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Nachholen (erfunden)');
    otherShop = await seedErasureShop(migrator, 'Test-Grill Nachholen (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function replay(tenantId: string, input: ReplayErasuresInput): Promise<ReplayErasuresResult> {
    return withTenant(tenantId, (tx) => replayErasures(tx, input, erasureDeps));
  }

  async function customerOf(tenantId: string, phone: string): Promise<string> {
    const key = phoneKeyOf(phone);
    if (key === null) throw new Error('Testrufnummer ohne Schluessel');
    const [id] = await customerIdsWithKey(reader, tenantId, key);
    if (id === undefined) throw new Error('Kein Kundeneintrag angelegt');
    return id;
  }

  it('erases what the register names, keeps the receipt and records register entries and events', async () => {
    const phone = '+49 30 23125 411';
    const orderId = await createDelivery(shop, {
      phone,
      remember: 'yes',
      positionNote: 'ohne Zwiebeln (erfunden)',
    });
    await deliver(shop, orderId);
    const customerId = await customerOf(shop.tenantId, phone);
    const receiptBefore = await receiptOf(reader, shop.tenantId, orderId);
    const logBefore = await deletionLogOf(migrator, shop.tenantId);

    const result = await replay(shop.tenantId, {
      targets: [
        { target_kind: 'order_details', target_id: orderId },
        { target_kind: 'order_notes', target_id: orderId },
        { target_kind: 'customer', target_id: customerId },
      ],
      actor: 'system',
    });

    expect(result).toEqual({ ok: true, customer_entries: 1, orders: 1 });
    expect(await personalDataOf(reader, shop.tenantId, orderId)).toEqual({
      details: [],
      notes: [],
    });
    expect(await customerIdsWithKey(reader, shop.tenantId, phoneKeyOf(phone) ?? '')).toEqual([]);

    const receiptAfter = await receiptOf(reader, shop.tenantId, orderId);
    expect(receiptAfter.order).toEqual(receiptBefore.order);
    expect(receiptAfter.items).toEqual(receiptBefore.items);
    expect(receiptAfter.events.slice(0, receiptBefore.events.length)).toEqual(receiptBefore.events);

    const logAfter = await deletionLogOf(migrator, shop.tenantId);
    expect(
      logAfter
        .slice(logBefore.length)
        .map((entry) => [entry.target_kind, entry.target_id])
        .sort(),
    ).toEqual(
      [
        ['customer', customerId],
        ['order_details', orderId],
        ['order_notes', orderId],
      ].sort(),
    );

    const events = (await erasureEventsOf(reader, shop.tenantId)).filter(
      (event) => event.order_id === orderId || event.payload !== null,
    );
    expect(events.filter((event) => event.order_id === orderId)).toEqual([
      {
        type: 'customer_data.erased',
        order_id: orderId,
        actor: 'system',
        payload: { scope: 'register_replay', erased: ['order_details', 'order_notes'] },
      },
    ]);
    expect(
      events.filter(
        (event) =>
          event.type === 'consent.revoked' && JSON.stringify(event.payload).includes(customerId),
      ),
    ).toEqual([
      {
        type: 'consent.revoked',
        order_id: null,
        actor: 'system',
        payload: { customer_id: customerId, scope: 'register_replay' },
      },
    ]);
  });

  it('skips targets that are already gone, so a second run changes nothing', async () => {
    const phone = '+49 30 23125 412';
    const orderId = await createDelivery(shop, { phone, remember: 'yes' });
    await deliver(shop, orderId);
    const customerId = await customerOf(shop.tenantId, phone);
    const input: ReplayErasuresInput = {
      targets: [
        { target_kind: 'order_details', target_id: orderId },
        { target_kind: 'customer', target_id: customerId },
      ],
      actor: 'system',
    };
    expect(await replay(shop.tenantId, input)).toEqual({
      ok: true,
      customer_entries: 1,
      orders: 1,
    });
    const logBefore = await deletionLogOf(migrator, shop.tenantId);
    const eventsBefore = await erasureEventsOf(reader, shop.tenantId);

    expect(await replay(shop.tenantId, input)).toEqual({
      ok: true,
      customer_entries: 0,
      orders: 0,
    });

    expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
    expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(eventsBefore);
  });

  it('skips IDs the restored state never had, without an error', async () => {
    const logBefore = await deletionLogOf(migrator, shop.tenantId);
    expect(
      await replay(shop.tenantId, {
        targets: [
          { target_kind: 'customer', target_id: randomUUID() },
          { target_kind: 'order_details', target_id: randomUUID() },
          { target_kind: 'order_notes', target_id: randomUUID() },
        ],
        actor: 'system',
      }),
    ).toEqual({ ok: true, customer_entries: 0, orders: 0 });
    expect(await deletionLogOf(migrator, shop.tenantId)).toEqual(logBefore);
  });

  it('erases the details of an order that the restored state still shows as open', async () => {
    // Im Register steht die Loeschung, also war die Bestellung damals beendet; offen ist sie nur im alten Stand.
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 413' });

    expect(
      await replay(shop.tenantId, {
        targets: [{ target_kind: 'order_details', target_id: orderId }],
        actor: 'system',
      }),
    ).toEqual({ ok: true, customer_entries: 0, orders: 1 });
    expect((await personalDataOf(reader, shop.tenantId, orderId)).details).toEqual([]);
  });

  it('never reaches into another restaurant', async () => {
    const phone = '+49 30 23125 414';
    const orderId = await createDelivery(otherShop, { phone, remember: 'yes' });
    await deliver(otherShop, orderId);
    const customerId = await customerOf(otherShop.tenantId, phone);

    expect(
      await replay(shop.tenantId, {
        targets: [
          { target_kind: 'order_details', target_id: orderId },
          { target_kind: 'customer', target_id: customerId },
        ],
        actor: 'system',
      }),
    ).toEqual({ ok: true, customer_entries: 0, orders: 0 });
    expect((await personalDataOf(reader, otherShop.tenantId, orderId)).details).toHaveLength(1);
    expect(await customerOf(otherShop.tenantId, phone)).toBe(customerId);
  });

  it('rejects an empty list or a malformed ID as invalid input', async () => {
    expect(await replay(shop.tenantId, { targets: [], actor: 'system' })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(
      await replay(shop.tenantId, {
        targets: [{ target_kind: 'customer', target_id: 'kein-uuid' }],
        actor: 'system',
      }),
    ).toEqual({ ok: false, error: 'invalid_input' });
  });
});
