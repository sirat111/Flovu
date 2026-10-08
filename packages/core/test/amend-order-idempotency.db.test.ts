import { amendOrder, createOrder, type CreateOrderResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-023, Plan B4 (FA-11-T13): Dieselbe Aenderung zweimal mit demselben `idempotency_key` → EINE
// Fassung, EIN `order.amended`-Ereignis; der zweite Aufruf liefert `changed:false` (wirkungslos, kein
// Fehler). `orders.current_revision` bleibt bei 2, `order_revisions` hat zwei Zeilen (nicht drei).
//
// ROT AUS DEM RICHTIGEN GRUND, solange `amendOrder` ein Stub ist (wirft „not implemented").

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000026';

describe('amendOrder — idempotency (FA-11-T13: same key twice = one revision, one event)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeReceivedOrder(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amend-idem-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function currentRevision(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ current_revision: number }>(
        `select current_revision from orders where id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.current_revision ?? 0);
    });
  }
  async function amendedCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where order_id = $1 and type = 'order.amended'`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }
  async function revisionCount(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_revisions where order_id = $1`,
        [orderId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('replaying the same amend key yields changed:false and no second revision/event', async () => {
    const orderId = await makeReceivedOrder();
    const key = `amend-idem-op-${randomUUID()}`;
    const input = {
      order_id: orderId,
      role: 'annahme' as const,
      actor: ANNAHME,
      idempotency_key: key,
      payment_recorded: false,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 3 }],
    };

    const first = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(first).toMatchObject({ ok: true, revision: 2, changed: true });

    const second = await withTenant(tenant.id, (tx) => amendOrder(tx, input, deps));
    expect(second).toMatchObject({ ok: true, revision: 2, changed: false });

    expect(await currentRevision(orderId)).toBe(2);
    expect(await amendedCount(orderId)).toBe(1);
    // Zwei Fassungen insgesamt (Fassung 1 bei Anlage, Fassung 2 bei der Aenderung) — nicht drei.
    expect(await revisionCount(orderId)).toBe(2);
  });

  // Pruefrunde 1 SOLLTE 2: Der Idempotenz-Schluessel gehoert zu EINER Aktion auf EINER Bestellung —
  // nicht tenant-weit „schon mal gesehen". Wird derselbe Schluessel fuer eine ANDERE Bestellung benutzt,
  // ist das ein Programmierfehler: laut werfen (wie appendOrderEvent.findExisting), NICHT still
  // `changed:false`. Die andere Bestellung bleibt unveraendert (Transaktion rollt zurueck).
  it('reusing an amend key for a DIFFERENT order throws and changes nothing', async () => {
    const orderA = await makeReceivedOrder();
    const orderB = await makeReceivedOrder();
    const key = `amend-idem-cross-${randomUUID()}`;

    const first = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderA,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: key,
          payment_recorded: false,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    expect(first).toMatchObject({ ok: true, changed: true });

    await expect(
      withTenant(tenant.id, (tx) =>
        amendOrder(
          tx,
          {
            order_id: orderB,
            role: 'annahme',
            actor: ANNAHME,
            idempotency_key: key,
            payment_recorded: false,
            items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
          },
          deps,
        ),
      ),
    ).rejects.toThrow();

    // orderB ist unveraendert (keine zweite Fassung, kein Ereignis).
    expect(await currentRevision(orderB)).toBe(1);
    expect(await amendedCount(orderB)).toBe(0);
  });
});
