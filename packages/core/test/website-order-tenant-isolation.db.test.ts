// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createWebsiteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  countOrders,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateWebsiteOrderResult } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { barrieredTx, makeBarrier } from './helpers/barrier.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  acknowledge,
  created,
  largeOrderThreshold,
  limitsWith,
  placeWebsiteOrder,
  refusedWithoutTrace,
  removeTablet,
  seedWebsiteShop,
  silenceTablet,
  websiteKey,
  websitePickup,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Zwei Restaurants (Regel 6): Zaehlungen, Tablet, Grossbestellung, Schluessel und Karte des einen wirken beim anderen
// nicht und sind dort nicht sichtbar, auch nicht gleichzeitig. Je Fall zwei frische Restaurants. Laufzeitrolle,
// erfundene Daten.

const TIGHT = limitsWith({ max_waiting: 1, max_open_per_phone: 1 });

describe('createWebsiteOrder — two restaurants', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: WebsiteShop;
  let b: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  beforeEach(async () => {
    a = await seedWebsiteShop(migrator, 'Zwei A');
    b = await seedWebsiteShop(migrator, 'Zwei B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  it('waiting and open orders of the other restaurant do not count, same number included', async () => {
    created(await placeWebsiteOrder(b.tenantId, websitePickup(b), TIGHT));
    const acknowledged = created(
      await placeWebsiteOrder(b.tenantId, websitePickup(b), limitsWith()),
    );
    await acknowledge(b.tenantId, acknowledged.order_id);
    expect(await placeWebsiteOrder(a.tenantId, websitePickup(a), TIGHT)).toMatchObject({
      ok: true,
    });
    expect(await placeWebsiteOrder(b.tenantId, websitePickup(b), TIGHT)).toEqual({
      ok: false,
      error: 'waiting_limit_reached',
    });
  });

  it('the tablet of the other restaurant does not make one reachable', async () => {
    await removeTablet(migrator, a);
    expect(
      await refusedWithoutTrace(migrator, a.tenantId, () =>
        placeWebsiteOrder(a.tenantId, websitePickup(a)),
      ),
    ).toEqual({ ok: false, error: 'intake_unreachable' });
    expect(await placeWebsiteOrder(b.tenantId, websitePickup(b))).toMatchObject({ ok: true });
  });

  it('a silent tablet of the other restaurant does not stop one', async () => {
    await silenceTablet(migrator, b);
    expect(await placeWebsiteOrder(a.tenantId, websitePickup(a))).toMatchObject({ ok: true });
  });

  it('the large order setting of the other restaurant does not apply', async () => {
    await largeOrderThreshold(b.tenantId, 1);
    expect(await placeWebsiteOrder(a.tenantId, websitePickup(a, { pizzas: 2 }))).toMatchObject({
      ok: true,
    });
    expect(await placeWebsiteOrder(b.tenantId, websitePickup(b, { pizzas: 2 }))).toEqual({
      ok: false,
      error: 'large_order',
    });
  });

  it('the same key in another restaurant creates its own order and never returns the other', async () => {
    const key = websiteKey();
    const inB = created(await placeWebsiteOrder(b.tenantId, websitePickup(b, { key })));
    const inA = created(await placeWebsiteOrder(a.tenantId, websitePickup(a, { key })));
    expect(inA.order_id).not.toBe(inB.order_id);
    expect(await countOrders(reader, a.tenantId)).toBe(1);
    expect(await countOrders(reader, b.tenantId)).toBe(1);
    const seenFromA = await runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ id: string }>(`select id from orders where id = $1`, [
        inB.order_id,
      ]);
      return res.rows;
    });
    expect(seenFromA).toEqual([]);
  });

  it('a repeat in another restaurant with a known key of the other is a new order there', async () => {
    const key = websiteKey();
    const inB = created(await placeWebsiteOrder(b.tenantId, websitePickup(b, { key })));
    // Die Grenze in A ist erreicht: Haette A die Bestellung von B als Wiederholung gefunden, kaeme sie zurueck.
    created(await placeWebsiteOrder(a.tenantId, websitePickup(a), TIGHT));
    const result = await placeWebsiteOrder(a.tenantId, websitePickup(a, { key }), TIGHT);
    expect(result).toEqual({ ok: false, error: 'waiting_limit_reached' });
    expect(JSON.stringify(result)).not.toContain(inB.order_id);
  });

  it('a dish of the other restaurant is unknown', async () => {
    const items = [{ item_id: b.pizza.itemId, variant_id: b.pizza.variantId, quantity: 1 }];
    const result = await refusedWithoutTrace(migrator, a.tenantId, () =>
      placeWebsiteOrder(a.tenantId, websitePickup(a, { items, expected_total_cents: 1200 })),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it('two restaurants at their last free place at once: both orders are created', async () => {
    const barrier = makeBarrier(2);
    const place = (shop: WebsiteShop) =>
      withTenant<CreateWebsiteOrderResult>(shop.tenantId, (tx) =>
        createWebsiteOrder(
          barrieredTx(tx, barrier),
          websitePickup(shop),
          TIGHT,
          fixedDeps(TUESDAY_NOON_BERLIN),
        ),
      );
    const [inA, inB] = await Promise.all([place(a), place(b)]);
    expect(inA).toMatchObject({ ok: true });
    expect(inB).toMatchObject({ ok: true });
    expect(await countOrders(reader, a.tenantId)).toBe(1);
    expect(await countOrders(reader, b.tenantId)).toBe(1);
  });
});
