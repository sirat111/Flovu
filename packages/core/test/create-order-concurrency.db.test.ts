// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen zwei
// Transaktionen wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant, type Tx } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  countOrders,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Nebenlaeufigkeit (Risiken „doppelte Bestellung" / „Bestellnummer-Wettlauf"):
//  - zwei gleichzeitige `createOrder` mit GLEICHEM Schluessel → genau EINE Bestellung,
//  - zwei gleichzeitige mit VERSCHIEDENEN Schluesseln → ZWEI Bestellungen mit VERSCHIEDENEN Nummern.
// Deterministisch ohne sleep: eine Barriere (ueber einen `tx`-Proxy) laesst beide Befehle ihre ERSTE
// Abfrage gemeinsam abschicken — das Rennen ist maximal, die Serialisierung (Unique-Key + SAVEPOINT
// bzw. Zaehler-UPDATE) muss es auffangen.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);

interface Barrier {
  arrive(): Promise<void>;
}
function makeBarrier(parties: number): Barrier {
  let count = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => {
    release = r;
  });
  return {
    arrive() {
      count += 1;
      if (count >= parties) release();
      return gate;
    },
  };
}

// Haengt eine Barriere an die ERSTE `execute`-Abfrage des Befehls; alle anderen Aufrufe unveraendert.
function barrieredTx(tx: Tx, barrier: Barrier): Tx {
  let first = true;
  return new Proxy(tx, {
    get(target, prop, receiver) {
      if (prop === 'execute') {
        return async (...args: unknown[]) => {
          if (first) {
            first = false;
            await barrier.arrive();
          }
          // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
          return target.execute(...args);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

describe('createOrder — concurrency (idempotency and order-number race)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function orderCount(): Promise<number> {
    return countOrders(migrator, tenant.id);
  }

  function input(key: string) {
    return {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: key,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde',
    } as const;
  }

  it('two concurrent calls with the SAME key create exactly one order', async () => {
    const key = `concurrent-same-${randomUUID()}`;
    const before = await orderCount();
    const barrier = makeBarrier(2);
    const [a, b] = await Promise.all([
      withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(barrieredTx(tx, barrier), input(key), deps),
      ),
      withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(barrieredTx(tx, barrier), input(key), deps),
      ),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    // Beide Aufrufer sehen dieselbe Bestellung; nur eine neue Zeile entstand.
    expect(a.order_id).toBe(b.order_id);
    expect(a.order_number).toBe(b.order_number);
    expect(await orderCount()).toBe(before + 1);
  });

  it('two concurrent calls with DIFFERENT keys create two orders with different numbers', async () => {
    const before = await orderCount();
    const barrier = makeBarrier(2);
    const [a, b] = await Promise.all([
      withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(barrieredTx(tx, barrier), input(`concurrent-a-${randomUUID()}`), deps),
      ),
      withTenant<CreateOrderResult>(tenant.id, (tx) =>
        createOrder(barrieredTx(tx, barrier), input(`concurrent-b-${randomUUID()}`), deps),
      ),
    ]);
    expect(a.ok).toBe(true);
    expect(b.ok).toBe(true);
    if (!a.ok || !b.ok) return;
    expect(a.order_id).not.toBe(b.order_id);
    // Bestellnummer je Tenant fortlaufend und eindeutig → keine Kollision trotz Wettlauf.
    expect(a.order_number).not.toBe(b.order_number);
    expect(await orderCount()).toBe(before + 2);
  });
});
