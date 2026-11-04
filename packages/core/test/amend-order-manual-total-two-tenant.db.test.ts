import { amendOrder, createOrder } from '@fluvo/core';
import type { AmendOrderResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Mandantentrennung beim Aendern einer Bestellung mit gesetztem Gesamtpreis (ADR 0046): B kann die
// Bestellung von A nicht aendern und damit auch ihren gesetzten Preis nicht wegraeumen. Unter dem
// Kontext von B sieht RLS die Zeile von A nicht → `not_found`. A liest danach mit der Laufzeitrolle
// `fluvo_app`: gesetzter und zahlbarer Betrag unveraendert, keine neue Fassung, kein `order.amended`.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000078a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000078b';

describe('amendOrder on an order with a set total honours tenant isolation (B cannot amend A)', () => {
  let migrator: DbClient;
  let app: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let itemA: string;
  let variantA: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Preis A (erfunden)' });
    await seedAlwaysOpen(migrator, tenantA.id);
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Preis B (erfunden)' });
    await seedAlwaysOpen(migrator, tenantB.id);
    const tree = await seedMenuTree(migrator, tenantA.id);
    ({ itemId: itemA, variantId: variantA } = await seedOrderableItem(
      migrator,
      tenantA.id,
      tree.categoryId,
      { priceCents: 1200 },
    ));
    const created = await withTenant<CreateOrderResult>(tenantA.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF_A,
          idempotency_key: `amend-manual-iso-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 1 }],
          manual_total_cents: 1000,
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup createOrder failed: ${created.error}`);
    orderA = created.order_id;
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function stateOfA(): Promise<{
    readonly head: unknown;
    readonly revisions: number;
    readonly amended: number;
  }> {
    return runAsTenant(app, tenantA.id, async () => {
      const head = await app.query<{
        current_revision: number;
        total_cents: number;
        manual_total_cents: number | null;
      }>(
        `select current_revision::int as current_revision, total_cents::int as total_cents,
                manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderA],
      );
      const revisions = await app.query<{ n: number }>(
        `select count(*)::int as n from order_revisions where order_id = $1`,
        [orderA],
      );
      const amended = await app.query<{ n: number }>(
        `select count(*)::int as n from order_events
          where order_id = $1 and type = 'order.amended'`,
        [orderA],
      );
      return {
        head: head.rows[0],
        revisions: revisions.rows[0]?.n ?? -1,
        amended: amended.rows[0]?.n ?? -1,
      };
    });
  }

  it("B's amendOrder on A's order returns not_found", async () => {
    const result = await withTenant<AmendOrderResult>(tenantB.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderA,
          role: 'owner',
          actor: STAFF_B,
          idempotency_key: `amend-manual-iso-op-${randomUUID()}`,
          items: [{ item_id: itemA, variant_id: variantA, quantity: 3 }],
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
  });

  it("A's set total, payable total and revision stay unchanged; no order.amended", async () => {
    expect(await stateOfA()).toEqual({
      head: { current_revision: 1, total_cents: 1000, manual_total_cents: 1000 },
      revisions: 1,
      amended: 0,
    });
  });

  it('B sees nothing of the order of A', async () => {
    const asB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query(`select id from orders where id = $1`, [orderA]);
      return res.rows;
    });
    expect(asB).toEqual([]);
  });
});
