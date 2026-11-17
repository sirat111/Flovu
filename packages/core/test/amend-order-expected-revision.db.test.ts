// Zwei Verbindungen ERZWINGEN, bevor das erste withTenant den (lazy) Pool erzeugt: Sonst liefen die parallelen
// Aenderungen seriell und traefen nie auf dieselbe Zeilensperre.
process.env['FLOVU_PG_POOL_MAX'] = '2';

import { advanceOrder, amendOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { AmendOrderInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei Geraete aendern dieselbe Bestellung: Wer die Fassung nennt, auf der sein Zettel beruht, ueberschreibt
// keine inzwischen gespeicherte Aenderung still (FA-11: „nichts wird ueberschrieben“). Die Pruefung laeuft
// unter der Zeilensperre der Bestellung und nach der Wiederholungs-Pruefung: Eine Wiederholung mit demselben
// Schluessel bleibt wirkungslos, auch wenn genau dieser Aufruf die Fassung erhoeht hat.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000731';
const PRICE = 1000;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('amendOrder with an expected revision', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A');
    b = await seedFixture('B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Fassung ${label} (erfunden)`,
    });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function order(f: Fixture = a): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `revision-order-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    quantity: number,
    extra: Partial<AmendOrderInput> = {},
  ): AmendOrderInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `revision-${randomUUID()}`,
      items: [{ item_id: a.itemId, variant_id: a.variantId, quantity }],
      ...extra,
    };
  }

  function amend(input: AmendOrderInput, f: Fixture = a) {
    return withTenant(f.tenantId, (tx) => amendOrder(tx, input, deps));
  }

  async function stateOf(orderId: string, f: Fixture = a) {
    return runAsTenant(reader, f.tenantId, async () => {
      const head = await reader.query<{ revision: string; total: string }>(
        `select current_revision::text as revision, total_cents::text as total
           from orders where id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      const items = await reader.query<{ revision: string }>(
        `select distinct revision::text from order_items where order_id = $1 order by 1`,
        [orderId],
      );
      return {
        revision: head.rows[0]?.revision,
        total: head.rows[0]?.total,
        events: events.rows.map((event) => event.type),
        revisions: items.rows.map((row) => row.revision),
      };
    });
  }

  it('a matching revision saves as usual', async () => {
    const id = await order();

    const result = await amend(command(id, 2, { expected_revision: 1 }));

    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });
    expect((await stateOf(id)).total).toBe(String(2 * PRICE));
  });

  it('another device saved in between: revision_changed, nothing is written', async () => {
    const id = await order();
    await amend(command(id, 2, { expected_revision: 1 }));
    const before = await stateOf(id);

    const result = await amend(command(id, 5, { expected_revision: 1 }));

    expect(result).toEqual({ ok: false, error: 'revision_changed' });
    expect(await stateOf(id)).toEqual(before);
  });

  it('without an expected revision the last one wins as before', async () => {
    const id = await order();
    await amend(command(id, 2));

    const result = await amend(command(id, 5));

    expect(result).toMatchObject({ ok: true, revision: 3, changed: true });
  });

  it('a repeat with the same key stays without effect, although this very call raised the revision', async () => {
    const id = await order();
    const input = command(id, 2, { expected_revision: 1 });

    expect(await amend(input)).toMatchObject({ ok: true, revision: 2, changed: true });
    expect(await amend(input)).toMatchObject({ ok: true, revision: 2, changed: false });

    expect((await stateOf(id)).events).toEqual(['order.created', 'order.amended']);
  });

  it('a repeat stays without effect also after another device saved in between', async () => {
    const id = await order();
    const input = command(id, 2, { expected_revision: 1 });
    await amend(input);
    await amend(command(id, 3, { expected_revision: 2 }));

    expect(await amend(input)).toMatchObject({ ok: true, changed: false });
    expect((await stateOf(id)).revision).toBe('3');
  });

  it('a revision ahead of the order is rejected as well', async () => {
    const id = await order();

    expect(await amend(command(id, 2, { expected_revision: 9 }))).toEqual({
      ok: false,
      error: 'revision_changed',
    });
  });

  it('an ended order stays not_amendable: there is nothing to reload into', async () => {
    const id = await order();
    await withTenant(a.tenantId, (tx) =>
      advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'handed_over' }, deps),
    );

    expect(await amend(command(id, 2, { expected_revision: 7 }))).toEqual({
      ok: false,
      error: 'not_amendable',
    });
  });

  it('a change of order type with an outdated revision is rejected before anything else', async () => {
    const id = await order();
    await amend(command(id, 2));

    const result = await amend({
      order_id: id,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `revision-${randomUUID()}`,
      order_type: 'takeaway',
      expected_revision: 1,
    });

    expect(result).toEqual({ ok: false, error: 'revision_changed' });
    expect((await stateOf(id)).revision).toBe('2');
  });

  it('two devices at the same moment: exactly one wins, the other is told', async () => {
    const id = await order();

    const results = await Promise.all([
      amend(command(id, 2, { expected_revision: 1 })),
      amend(command(id, 3, { expected_revision: 1 })),
    ]);

    expect(results.filter((result) => result.ok && result.changed)).toHaveLength(1);
    expect(results.filter((result) => !result.ok)).toEqual([
      { ok: false, error: 'revision_changed' },
    ]);
    const state = await stateOf(id);
    expect(state.revision).toBe('2');
    expect(state.revisions).toEqual(['1', '2']);
  });

  it("B on A's order stays not_found, whatever revision it names", async () => {
    const orderA = await order();
    const before = await stateOf(orderA);

    for (const expected_revision of [1, 2]) {
      const foreign = await amend(
        {
          order_id: orderA,
          role: 'owner',
          actor: STAFF,
          idempotency_key: `revision-${randomUUID()}`,
          items: [{ item_id: b.itemId, variant_id: b.variantId, quantity: 2 }],
          expected_revision,
        },
        b,
      );
      expect(foreign).toEqual({ ok: false, error: 'not_found' });
    }
    expect(await stateOf(orderA)).toEqual(before);
  });
});
