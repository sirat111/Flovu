// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOrder, createWebsiteOrder } from '@fluvo/core';
import { isLockConflict, sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  countOrders,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult, CreateWebsiteOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { barrieredTx, makeBarrier } from './helpers/barrier.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  limitsWith,
  ordersWithKey,
  placeWebsiteOrder,
  removeTablet,
  seedWebsiteShop,
  STAFF,
  websiteKey,
  websitePickup,
  writtenState,
  type WebsiteShop,
} from './helpers/website-orders.js';

// Zaehlen und Anlegen der Website laufen je Restaurant nacheinander (ADR 0081 Punkt 6): Eine Transaktionssperre je
// Restaurant ist die erste Sperre, gewartet wird hoechstens 2 Sekunden, danach geht der Sperrkonflikt hinaus und es
// entsteht nichts. Telefon, Annahme von Hand und andere Restaurants nehmen diese Sperre nie. Die Gleichzeitigkeit
// steuern eine Schranke und eine von einer eigenen Verbindung gehaltene Sperre, nie eine Wartezeit. Der Schluessel der
// Sperre ist `website_intake:<Restaurant>` (wie die Gespraechssperre in `hashtextextended(…, 0)`).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);

describe('createWebsiteOrder — at the same time', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let holder: DbClient;
  let a: WebsiteShop;
  let b: WebsiteShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  beforeEach(async () => {
    a = await seedWebsiteShop(migrator, 'Gleichzeitig A');
    b = await seedWebsiteShop(migrator, 'Gleichzeitig B');
    holder = await connectApp();
  });

  afterEach(async () => {
    await holder.query('rollback').catch(() => undefined);
    await closeQuietly(holder);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function together(
    tenantId: string,
    inputs: readonly ReturnType<typeof websitePickup>[],
    limits = limitsWith(),
  ): Promise<CreateWebsiteOrderResult[]> {
    const barrier = makeBarrier(inputs.length);
    return Promise.all(
      inputs.map((input) =>
        withTenant<CreateWebsiteOrderResult>(tenantId, (tx) =>
          createWebsiteOrder(barrieredTx(tx, barrier), input, limits, deps),
        ),
      ),
    );
  }

  // Haelt die Sperre der Website eines Restaurants auf einer eigenen Verbindung, bis `afterEach` zurueckrollt.
  async function holdWebsiteLock(tenantId: string): Promise<void> {
    await holder.query('begin');
    await holder.query(
      `select pg_advisory_xact_lock(hashtextextended('website_intake:' || $1::uuid::text, 0))`,
      [tenantId],
    );
  }

  it('one free place and two orders at once: exactly one is created', async () => {
    const limits = limitsWith({ max_waiting: 1 });
    const results = await together(
      a.tenantId,
      [
        websitePickup(a, { phone: '+49 30 23125 631' }),
        websitePickup(a, { phone: '+49 30 23125 632' }),
      ],
      limits,
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'waiting_limit_reached' }]);
    expect(await countOrders(reader, a.tenantId)).toBe(1);
  });

  it('one free place for a number and two orders of it at once: exactly one is created', async () => {
    const limits = limitsWith({ max_open_per_phone: 1 });
    const results = await together(
      a.tenantId,
      [websitePickup(a), websitePickup(a, { phone: '030 23125611' })],
      limits,
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'phone_limit_reached' }]);
    expect(await countOrders(reader, a.tenantId)).toBe(1);
  });

  it('the same key twice at once: one order, both callers get it', async () => {
    const input = websitePickup(a, { key: websiteKey() });
    const [first, second] = await together(a.tenantId, [input, input]);
    expect(first).toMatchObject({ ok: true });
    expect(second).toEqual(first);
    expect(await ordersWithKey(reader, a.tenantId, input.idempotency_key)).toBe(1);
  });

  it('a held website lock lets the order fail after the wait and creates nothing', async () => {
    await holdWebsiteLock(a.tenantId);
    const before = await writtenState(migrator, a.tenantId);
    const attempt = placeWebsiteOrder(a.tenantId, websitePickup(a), limitsWith());
    await expect(attempt).rejects.toSatisfy(isLockConflict);
    expect(await writtenState(migrator, a.tenantId)).toEqual(before);
  });

  // Eine Bestellung von Hand oder per Telefon in A, die auf keine Sperre warten darf.
  function otherChannel(channel: 'manual' | 'voice'): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(a.tenantId, async (tx) => {
      // Waere eine Sperre der Website auch hier im Weg, scheiterte der Aufruf sofort statt zu warten.
      await tx.execute(sql`set local lock_timeout = '200ms'`);
      return createOrder(
        tx,
        {
          order_type: 'pickup',
          channel,
          actor: channel === 'voice' ? 'voice' : STAFF,
          idempotency_key: `${channel}-${randomUUID()}`,
          items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
          contact_phone: '+49 30 23125 633',
        },
        deps,
      );
    });
  }

  // Haelt eine Website-Transaktion von `shop` offen, bis `release` sie beendet. Ohne Tablet lehnt sie ab und schreibt
  // nichts, haelt aber jede Sperre, die der Bestellweg bis dahin genommen hat, gleich unter welchem Schluessel.
  async function openWebsiteTransaction(shop: WebsiteShop): Promise<() => Promise<void>> {
    await removeTablet(migrator, shop);
    let release!: () => void;
    const gate = new Promise<void>((done) => {
      release = done;
    });
    let entered!: () => void;
    const inside = new Promise<void>((done) => {
      entered = done;
    });
    const finished = withTenant(shop.tenantId, async (tx) => {
      const result = await createWebsiteOrder(tx, websitePickup(shop), limitsWith(), deps);
      expect(result).toEqual({ ok: false, error: 'intake_unreachable' });
      entered();
      await gate;
    });
    await Promise.race([inside, finished]);
    return async () => {
      release();
      await finished;
    };
  }

  it('a held website lock does not hold up an order by hand or by voice', async () => {
    await holdWebsiteLock(a.tenantId);
    for (const channel of ['manual', 'voice'] as const) {
      expect(await otherChannel(channel)).toMatchObject({ ok: true, status: 'received' });
    }
  });

  it('an open website transaction does not hold up an order by hand or by voice', async () => {
    const release = await openWebsiteTransaction(a);
    try {
      for (const channel of ['manual', 'voice'] as const) {
        expect(await otherChannel(channel)).toMatchObject({ ok: true, status: 'received' });
      }
    } finally {
      await release();
    }
  });

  it('a held website lock of one restaurant does not hold up another', async () => {
    await holdWebsiteLock(a.tenantId);
    expect(await placeWebsiteOrder(b.tenantId, websitePickup(b), limitsWith())).toMatchObject({
      ok: true,
    });
  });

  it('an open website transaction of one restaurant does not hold up another', async () => {
    const release = await openWebsiteTransaction(a);
    try {
      expect(await placeWebsiteOrder(b.tenantId, websitePickup(b), limitsWith())).toMatchObject({
        ok: true,
      });
    } finally {
      await release();
    }
  });

  it('an open website transaction holds up the next website order of the same restaurant', async () => {
    const release = await openWebsiteTransaction(a);
    try {
      await expect(placeWebsiteOrder(a.tenantId, websitePickup(a), limitsWith())).rejects.toSatisfy(
        isLockConflict,
      );
    } finally {
      await release();
    }
  });

  it('the website lock is taken in the canonical form of the restaurant id', async () => {
    await holdWebsiteLock(a.tenantId);
    const upper = a.tenantId.toUpperCase();
    await expect(placeWebsiteOrder(upper, websitePickup(a), limitsWith())).rejects.toSatisfy(
      isLockConflict,
    );
  });
});
