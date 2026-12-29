import { createOrder, readOrderDetail, readTodayOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Die Website ist ein dritter Kanal und ein eigener Akteur (ADR 0081 Punkt 1). Sie legt ueber denselben
// `createOrder` an wie Telefon und Hand: unquittiert, `received`, Kanal und Ereignis-Akteur `website`. Gelesen wird
// sie wie jede andere Bestellung, aber nur vom eigenen Restaurant. Alles als Laufzeitrolle gegen echtes PostgreSQL.
// Erfundene Namen und Rufnummern.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const NAME = 'Testgast Website (erfunden)';
const PHONE = '+49 30 23125 481';

describe('createOrder from the website', () => {
  let migrator: DbClient;
  let shop: SeededTenant;
  let other: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    shop = await seedTenant(migrator, { name: 'Pizzeria Website A (erfunden)' });
    await seedAlwaysOpen(migrator, shop.id);
    other = await seedTenant(migrator, { name: 'Pizzeria Website B (erfunden)' });
    await seedAlwaysOpen(migrator, other.id);
    const tree = await seedMenuTree(migrator, shop.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, shop.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function websiteOrder(): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'website',
      actor: 'website',
      idempotency_key: `website-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: NAME,
      contact_phone: PHONE,
    };
  }

  async function created(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(shop.id, (tx) =>
      createOrder(tx, websiteOrder(), deps),
    );
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  type StoredOrder = { status: string; channel: string; acknowledged: boolean };
  function storedOrder(orderId: string): Promise<StoredOrder | undefined> {
    return runAsTenant(migrator, shop.id, async () => {
      const res = await migrator.query<StoredOrder>(
        `select status, channel, acknowledged from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  type StoredEvent = { type: string; actor: string; payload: Record<string, unknown> };
  function eventsOf(orderId: string): Promise<readonly StoredEvent[]> {
    return runAsTenant(migrator, shop.id, async () => {
      const res = await migrator.query<StoredEvent>(
        `select type, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('creates an unacknowledged order in received with the channel website', async () => {
    const orderId = await created();
    expect(await storedOrder(orderId)).toEqual({
      status: 'received',
      channel: 'website',
      acknowledged: false,
    });
  });

  it('writes order.created with the actor website and keeps the payload free of personal data', async () => {
    const orderId = await created();
    const events = await eventsOf(orderId);
    expect(events.map((e) => [e.type, e.actor])).toEqual([['order.created', 'website']]);
    expect(events[0]?.payload).toMatchObject({ channel: 'website', acknowledged: false });
    const serialized = JSON.stringify(events[0]?.payload);
    expect(serialized).not.toContain(NAME);
    expect(serialized).not.toContain(PHONE);
  });

  it('shows the order in the open list and the detail of its own restaurant', async () => {
    const orderId = await created();
    const list = await withTenant(shop.id, (tx) =>
      readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
    );
    expect(list.incomplete.map((entry) => entry.id)).not.toContain(orderId);
    expect(list.orders.find((order) => order.id === orderId)).toMatchObject({
      channel: 'website',
      acknowledged: false,
    });
    const detail = await withTenant(shop.id, (tx) => readOrderDetail(tx, orderId));
    expect(detail).toMatchObject({ ok: true, detail: { id: orderId, channel: 'website' } });
  });

  it('two-tenant: the other restaurant sees the website order neither in its list nor in the detail', async () => {
    const orderId = await created();
    const list = await withTenant(other.id, (tx) =>
      readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
    );
    expect(list.orders.map((order) => order.id)).not.toContain(orderId);
    expect(list.incomplete.map((entry) => entry.id)).not.toContain(orderId);
    expect(await withTenant(other.id, (tx) => readOrderDetail(tx, orderId))).toEqual({
      ok: false,
      reason: 'not_found',
    });
  });
});
