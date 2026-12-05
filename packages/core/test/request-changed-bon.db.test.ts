import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  changeOrderNote,
  createOrder,
  isChangedBonRequested,
  readChangedBonRequest,
  requestChangedBon,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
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
  type SeededTenant,
} from '@fluvo/db/testing';
import type { RequestChangedBonInput, RequestChangedBonResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11): `requestChangedBon` protokolliert den Tipp als genau ein
// `order.changed_bon_requested` mit der gespeicherten Fassung in der Payload, nie Personendaten. Status und Kopf
// bleiben, einen Druckauftrag legt der Kern nicht an (Regel 2). Ein Doppeltipp zählt einmal, jede Ablehnung ist
// typisiert und schreibt nichts. Zwei Restaurants: B sieht und erreicht die Bestellung von A nie. Befehle als
// `fluvo_app` unter `withTenant`. Erfundene Daten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000871';
const PRICE = 1200;

interface EventRow {
  readonly order_id: string | null;
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

describe('requestChangedBon — one event per deliberate tap, typed refusals', () => {
  let migrator: DbClient;
  let app: DbClient;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Geaendert (erfunden)' });
    other = await seedTenant(migrator, { name: 'Test-Pizzeria Geaendert B (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    }));
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function makeOrder(acknowledged = true): Promise<string> {
    const result = await withTenant(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          ...(acknowledged
            ? { channel: 'manual' as const, actor: STAFF, acknowledged: true }
            : { channel: 'voice' as const, actor: 'voice' }),
          idempotency_key: `changed-setup-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function amendedOrder(): Promise<string> {
    const orderId = await makeOrder();
    const amended = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: `changed-amend-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    if (!amended.ok || amended.revision !== 2) throw new Error('setup amendment failed');
    return orderId;
  }

  function tap(
    orderId: string,
    revision = 2,
    key = `changed-tap-${randomUUID()}`,
  ): RequestChangedBonInput {
    return { order_id: orderId, actor: STAFF, revision, idempotency_key: key };
  }

  function request(
    input: RequestChangedBonInput,
    tenantId = tenant.id,
  ): Promise<RequestChangedBonResult> {
    return withTenant(tenantId, (tx) => requestChangedBon(tx, input, deps));
  }

  async function eventsOf(orderId: string, tenantId = tenant.id): Promise<readonly EventRow[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<EventRow>(
        `select order_id, actor, payload, idempotency_key from order_events
          where order_id = $1 and type = 'order.changed_bon_requested' order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function headOf(orderId: string): Promise<unknown> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query(
        `select status, current_revision, total_cents from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  it('records the revision, actor and key; the order and its print jobs stay as they were', async () => {
    const orderId = await amendedOrder();
    const before = await headOf(orderId);
    const input = tap(orderId);

    expect(await request(input)).toEqual({ ok: true, changed: true });

    expect(await eventsOf(orderId)).toEqual([
      {
        order_id: orderId,
        actor: STAFF,
        payload: { revision: 2 },
        idempotency_key: input.idempotency_key,
      },
    ]);
    expect(await headOf(orderId)).toEqual(before);
    const jobs = await runAsTenant(app, tenant.id, async () => {
      const res = await app.query(`select 1 from print_jobs where order_id = $1`, [orderId]);
      return res.rowCount;
    });
    expect(jobs).toBe(0);
  });

  it('a double tap with the same key counts once, also after a cancellation', async () => {
    const orderId = await amendedOrder();
    const input = tap(orderId);
    expect(await request(input)).toEqual({ ok: true, changed: true });
    expect(
      await withTenant(tenant.id, (tx) =>
        isChangedBonRequested(tx, { orderId, idempotencyKey: input.idempotency_key }),
      ),
    ).toBe(true);
    const cancelled = await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
        deps,
      ),
    );
    expect(cancelled.ok).toBe(true);

    expect(await request(input)).toEqual({ ok: true, changed: false });
    expect(await eventsOf(orderId)).toHaveLength(1);
  });

  it('a request for the driver copy alone says so; its repetition reads it from the event', async () => {
    const orderId = await amendedOrder();
    const plain = tap(orderId);
    const input: RequestChangedBonInput = { ...plain, only_copy: 'fahrer_kunde' };

    expect(await request(input)).toEqual({ ok: true, changed: true, only_copy: 'fahrer_kunde' });
    expect(await request(plain)).toEqual({ ok: true, changed: false, only_copy: 'fahrer_kunde' });

    expect((await eventsOf(orderId)).map((row) => row.payload)).toEqual([
      { revision: 2, only_copy: 'fahrer_kunde' },
    ]);
  });

  it('two deliberate taps with their own keys are two events', async () => {
    const orderId = await amendedOrder();

    await request(tap(orderId));
    await request(tap(orderId));

    expect(await eventsOf(orderId)).toHaveLength(2);
  });

  describe('refusals are typed and write nothing', () => {
    it('a revision that is no longer current is revision_changed', async () => {
      const orderId = await amendedOrder();

      expect(await request(tap(orderId, 1))).toEqual({ ok: false, error: 'revision_changed' });
      expect(await request(tap(orderId, 3))).toEqual({ ok: false, error: 'revision_changed' });
      expect(await eventsOf(orderId)).toEqual([]);
    });

    it('a cancelled order is order_cancelled', async () => {
      const orderId = await amendedOrder();
      await withTenant(tenant.id, (tx) =>
        cancelOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      );

      expect(await request(tap(orderId))).toEqual({ ok: false, error: 'order_cancelled' });
      expect(await eventsOf(orderId)).toEqual([]);
    });

    it('an order handed over is order_ended: a changed bon only for an open order', async () => {
      const orderId = await amendedOrder();
      const ended = await withTenant(tenant.id, (tx) =>
        advanceOrder(
          tx,
          { order_id: orderId, role: 'annahme', actor: STAFF, to: 'handed_over' },
          deps,
        ),
      );
      if (!ended.ok) throw new Error(`setup advanceOrder failed: ${ended.error}`);

      expect(await request(tap(orderId))).toEqual({ ok: false, error: 'order_ended' });
      expect(await eventsOf(orderId)).toEqual([]);
    });

    it('an order nobody acknowledged yet is not_acknowledged', async () => {
      const orderId = await makeOrder(false);

      expect(await request(tap(orderId, 1))).toEqual({ ok: false, error: 'not_acknowledged' });
      expect(await eventsOf(orderId)).toEqual([]);
    });

    it('the same key for another revision is replay_mismatch', async () => {
      const orderId = await amendedOrder();
      const key = `changed-tap-${randomUUID()}`;
      expect(await request(tap(orderId, 2, key))).toEqual({ ok: true, changed: true });

      expect(await request(tap(orderId, 1, key))).toEqual({ ok: false, error: 'replay_mismatch' });
      expect(await eventsOf(orderId)).toHaveLength(1);
    });

    it('a key used by another command is idempotency_key_reused', async () => {
      const orderId = await amendedOrder();
      const key = `changed-tap-${randomUUID()}`;
      await withTenant(tenant.id, (tx) =>
        changeOrderNote(
          tx,
          {
            order_id: orderId,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: key,
            note: 'bitte klingeln (erfunden)',
          },
          deps,
        ),
      );

      expect(await request(tap(orderId, 2, key))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await eventsOf(orderId)).toEqual([]);
    });

    it('an unknown order is not_found, an input outside the schema invalid_input', async () => {
      expect(await request(tap(randomUUID()))).toEqual({ ok: false, error: 'not_found' });
      const orderId = await amendedOrder();
      expect(await request({ ...tap(orderId), revision: 0 })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await eventsOf(orderId)).toEqual([]);
    });
  });

  it('a request stored under the key whose payload cannot be read is an error, never „not requested“', async () => {
    const orderId = await amendedOrder();
    const key = `changed-unreadable-${randomUUID()}`;
    // Ein Ereignis, das der Kern so nie schreibt: ohne Fassung.
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at, idempotency_key)
         values ($1, (select coalesce(max(seq), 0) + 1 from order_events where tenant_id = $1), $2,
                 'order.changed_bon_requested', '{}'::jsonb, 'system', now(), $3)`,
        [tenant.id, orderId, key],
      );
    });

    await expect(
      withTenant(tenant.id, (tx) => readChangedBonRequest(tx, { orderId, idempotencyKey: key })),
    ).rejects.toThrow();
  });

  it('two restaurants: B cannot request a changed bon for the order of A, and sees no event of A', async () => {
    const orderId = await amendedOrder();
    const input = tap(orderId);

    expect(await request(input, other.id)).toEqual({ ok: false, error: 'not_found' });
    expect(await eventsOf(orderId)).toEqual([]);

    expect(await request(input)).toEqual({ ok: true, changed: true });
    expect(await eventsOf(orderId, other.id)).toEqual([]);
  });
});
