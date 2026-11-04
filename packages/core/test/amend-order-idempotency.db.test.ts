import { amendOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createReceivedOrder } from './helpers/received-order.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// FA-11-T13: Dieselbe Aenderung zweimal mit demselben `idempotency_key` → EINE
// Fassung, EIN `order.amended`-Ereignis; der zweite Aufruf liefert `changed:false` (wirkungslos, kein
// Fehler). `orders.current_revision` bleibt bei 2, `order_revisions` hat zwei Zeilen (nicht drei).

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000026';

describe('amendOrder — idempotency (FA-11-T13: same key twice = one revision, one event)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 795,
    }));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function makeReceivedOrder(): Promise<string> {
    return createReceivedOrder(
      {
        tenantId: tenant.id,
        itemId: itemId,
        variantId: variantId,
        actor: ANNAHME,
        keyPrefix: 'amend-idem',
      },
      deps,
    );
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

  // Der Idempotenz-Schluessel gehoert zu EINER Aktion auf EINER Bestellung —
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
