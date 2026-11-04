import { readTodayOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { createReceivedOrder } from './helpers/received-order.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  seedItem,
  seedMenuTree,
  seedTenant,
  seedVariant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Obergrenze der offenen Liste: die Ausgabe ist „aeltester Geschaeftstag zuerst, innerhalb des Tages
// nach Eingang". Werden mehr offene Bestellungen gefunden als die (hereingereichte) Obergrenze, bleiben
// die NEUESTEN erhalten — eine eben angenommene Bestellung darf in der Uebersicht nie fehlen; abgeschnitten
// werden die aeltesten, und `truncated` zeigt das an. Die Obergrenze zaehlt nur Bestellungen des eigenen
// Tenants (RLS).
//
// Eingangszeiten kommen aus der hereingereichten Uhr (`createOrder` schreibt `created_at = now`), so ist
// die Reihenfolge deterministisch.

// Montag 2026-10-05 und Dienstag 2026-10-06, Mittag Europe/Berlin.
const YESTERDAY_NOON = new Date('2026-10-05T10:00:00.000Z');
const TODAY_NOON = new Date('2026-10-06T10:00:00.000Z');
const MINUTE_MS = 60 * 1000;
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000028';

function minutesAfter(base: Date, minutes: number): Date {
  return new Date(base.getTime() + minutes * MINUTE_MS);
}

interface OrderableTenant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('readTodayOrders open view — limit keeps the newest orders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedOrderableTenant(label: string): Promise<OrderableTenant> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const { categoryId } = await seedMenuTree(migrator, tenant.id);
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza Margherita (erfunden)',
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 795 });
    return { tenantId: tenant.id, itemId, variantId };
  }

  // Legt nacheinander je Zeitpunkt eine offene Mitnahme-Bestellung an; Rueckgabe in Eingangsreihenfolge.
  async function placeOpenOrdersAt(t: OrderableTenant, times: readonly Date[]): Promise<string[]> {
    const ids: string[] = [];
    for (const at of times) {
      ids.push(
        await createReceivedOrder(
          {
            tenantId: t.tenantId,
            itemId: t.itemId,
            variantId: t.variantId,
            actor: ANNAHME,
            keyPrefix: 'lim',
          },
          fixedDeps(at),
        ),
      );
    }
    return ids;
  }

  // Legt Bestellungen mit GLEICHER Eingangszeit und vorgegebener Bestell-ID an (die erste `newId()` in
  // `createOrder` ist die Bestell-ID), in der gegebenen Reihenfolge.
  async function placeTiedOrders(t: OrderableTenant, ids: readonly string[]): Promise<void> {
    for (const orderId of ids) {
      let first = true;
      const deps = {
        now: () => TODAY_NOON,
        newId: (): string => {
          if (!first) return randomUUID();
          first = false;
          return orderId;
        },
      };
      await createReceivedOrder(
        {
          tenantId: t.tenantId,
          itemId: t.itemId,
          variantId: t.variantId,
          actor: ANNAHME,
          keyPrefix: 'tie',
        },
        deps,
      );
    }
  }

  async function readOpen(tenantId: string, limit: number) {
    return withTenant(tenantId, (tx) => readTodayOrders(tx, 'open', TODAY_NOON, limit));
  }

  it('with one order more than the limit, the oldest is dropped and truncated is true', async () => {
    const t = await seedOrderableTenant('limit-n-plus-1');
    const [oldest, middle, newest] = await placeOpenOrdersAt(t, [
      TODAY_NOON,
      minutesAfter(TODAY_NOON, 1),
      minutesAfter(TODAY_NOON, 2),
    ]);

    const page = await readOpen(t.tenantId, 2);

    expect(page.truncated).toBe(true);
    expect(page.orders.map((o) => o.id)).not.toContain(oldest);
    // Die beiden neuesten, weiterhin aelteste zuerst.
    expect(page.orders.map((o) => o.id)).toEqual([middle, newest]);
  });

  it('across business days the oldest day is dropped first and the output stays oldest first', async () => {
    const t = await seedOrderableTenant('limit-days');
    const [yesterday, todayFirst, todaySecond] = await placeOpenOrdersAt(t, [
      YESTERDAY_NOON,
      TODAY_NOON,
      minutesAfter(TODAY_NOON, 5),
    ]);

    const page = await readOpen(t.tenantId, 2);

    expect(page.truncated).toBe(true);
    expect(page.orders.map((o) => o.id)).toEqual([todayFirst, todaySecond]);
    expect(page.orders.map((o) => o.id)).not.toContain(yesterday);
  });

  it('keeps the newest N in oldest-first order when several orders exceed the limit', async () => {
    const t = await seedOrderableTenant('limit-several');
    const ids = await placeOpenOrdersAt(t, [
      YESTERDAY_NOON,
      minutesAfter(YESTERDAY_NOON, 1),
      TODAY_NOON,
      minutesAfter(TODAY_NOON, 1),
      minutesAfter(TODAY_NOON, 2),
    ]);

    const page = await readOpen(t.tenantId, 3);

    expect(page.truncated).toBe(true);
    expect(page.orders.map((o) => o.id)).toEqual(ids.slice(2));
  });

  it('with at most the limit, all orders are returned oldest first and truncated is false', async () => {
    const t = await seedOrderableTenant('limit-exact');
    const ids = await placeOpenOrdersAt(t, [
      YESTERDAY_NOON,
      TODAY_NOON,
      minutesAfter(TODAY_NOON, 1),
    ]);

    const exact = await readOpen(t.tenantId, 3);
    expect(exact.truncated).toBe(false);
    expect(exact.orders.map((o) => o.id)).toEqual(ids);

    const roomy = await readOpen(t.tenantId, 4);
    expect(roomy.truncated).toBe(false);
    expect(roomy.orders.map((o) => o.id)).toEqual(ids);
  });

  it('with equal receipt times the id decides: highest ids are kept, output ascending by id', async () => {
    const t = await seedOrderableTenant('limit-tie');
    const ascending = [randomUUID(), randomUUID(), randomUUID()].sort();
    // Absichtlich in absteigender ID-Reihenfolge angelegt, damit die Einfuegereihenfolge nicht zufaellig
    // die erwartete Ordnung liefert.
    await placeTiedOrders(t, [...ascending].reverse());

    const all = await readOpen(t.tenantId, 3);
    expect(all.truncated).toBe(false);
    expect(all.orders.map((o) => o.id)).toEqual(ascending);

    const limited = await readOpen(t.tenantId, 2);
    expect(limited.truncated).toBe(true);
    expect(limited.orders.map((o) => o.id)).toEqual(ascending.slice(1));
  });

  it('two-tenant: newer orders of another tenant neither count toward the limit nor push out own orders', async () => {
    const a = await seedOrderableTenant('limit-iso-A');
    const b = await seedOrderableTenant('limit-iso-B');
    const aIds = await placeOpenOrdersAt(a, [
      TODAY_NOON,
      minutesAfter(TODAY_NOON, 1),
      minutesAfter(TODAY_NOON, 2),
    ]);
    // B hat mehr und neuere offene Bestellungen als A.
    const bIds = await placeOpenOrdersAt(b, [
      minutesAfter(TODAY_NOON, 10),
      minutesAfter(TODAY_NOON, 11),
      minutesAfter(TODAY_NOON, 12),
      minutesAfter(TODAY_NOON, 13),
    ]);

    // A mit Obergrenze 2: A's zwei neueste, keine von B.
    const limited = await readOpen(a.tenantId, 2);
    expect(limited.truncated).toBe(true);
    expect(limited.orders.map((o) => o.id)).toEqual(aIds.slice(1));
    for (const id of bIds) expect(limited.orders.map((o) => o.id)).not.toContain(id);

    // A mit Obergrenze 3: genau A's drei, nicht gekuerzt — B zaehlt nicht mit.
    const full = await readOpen(a.tenantId, 3);
    expect(full.truncated).toBe(false);
    expect(full.orders.map((o) => o.id)).toEqual(aIds);
  });
});
