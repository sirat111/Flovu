import {
  acknowledgeOrder,
  advanceOrder,
  cancelOrder,
  createOrder,
  readOrderDetail,
  readOrderHistory,
  readOrderTimeOptions,
  rescheduleOrder,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrder,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Die Form der Bestell-ID: Die Leser suchen jede ID, die Postgres als uuid speichert, auch grossgeschrieben
// und ohne RFC-Version; alles andere ist `not_found`, ohne Abfrage. Die Befehle erkennen eine Wiederholung
// auch dann, wenn die ID beim zweiten Mal gross geschrieben ist. Die Grossschreibung oeffnet keinen Weg zu
// einem anderen Restaurant.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
// Geschaeftstag von TUESDAY_NOON_BERLIN in Europe/Berlin.
const TUESDAY = '2026-10-06';
const STAFF = 'user:0a11ce00-0000-4000-8000-0000000001d0';

// Eine ID, die Postgres als uuid speichert, die aber keine RFC-Version und -Variante traegt.
function plainId(): string {
  const raw = randomUUID();
  return `${raw.slice(0, 14)}0${raw.slice(15, 19)}0${raw.slice(20)}`;
}

interface Restaurant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('order id form', () => {
  let migrator: DbClient;
  let a: Restaurant;
  let b: Restaurant;

  async function seedRestaurant(label: string): Promise<Restaurant> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria ID-Form ${label} (erfunden)`,
    });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedRestaurant('A');
    b = await seedRestaurant('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function order(r: Restaurant = a): Promise<string> {
    const input: CreateOrderInput = {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: `id-case-${randomUUID()}`,
      items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
      confirmed_minutes: 20,
      contact_name: 'Testkundin ID-Form (erfunden)',
    };
    const result = await withTenant<CreateOrderResult>(r.tenantId, (tx) =>
      createOrder(tx, input, deps),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  // Liest wie der Betrieb: Laufzeitrolle unter dem Tenant, zusaetzlich an den Tenant gebunden.
  async function eventTypesOf(orderId: string, r: Restaurant = a): Promise<readonly string[]> {
    return withTenant(r.tenantId, async (tx) => {
      const res = await tx.execute<{ type: string }>(sql`
        select type from order_events
         where order_id = ${orderId} and tenant_id = current_setting('app.tenant_id')::uuid
         order by seq
      `);
      return res.rows.map((row) => row.type);
    });
  }

  const readers = {
    detail: (id: string, r: Restaurant = a) =>
      withTenant(r.tenantId, (tx) => readOrderDetail(tx, id)),
    history: (id: string, r: Restaurant = a) =>
      withTenant(r.tenantId, (tx) => readOrderHistory(tx, id)),
    time: (id: string, r: Restaurant = a) =>
      withTenant(r.tenantId, (tx) => readOrderTimeOptions(tx, id, TUESDAY_NOON_BERLIN)),
  };

  const acknowledge = (orderId: string, key: string, r: Restaurant = a) =>
    withTenant(r.tenantId, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, idempotency_key: key },
        deps,
      ),
    );

  describe('the readers', () => {
    it('find an order named in capitals', async () => {
      const id = await order();
      const upper = id.toUpperCase();
      expect(await readers.detail(upper)).toMatchObject({ ok: true, detail: { id } });
      expect(await readers.history(upper)).toMatchObject({ ok: true });
      expect(await readers.time(upper)).toMatchObject({ ok: true });
    });

    it('find a stored id without RFC version', async () => {
      const id = await seedOrder(migrator, a.tenantId, plainId());
      // Die Geruest-Zeile liegt am Tag der Datenbankuhr; fest auf den Tag der hereingereichten Uhr gelegt.
      await runAsTenant(migrator, a.tenantId, () =>
        migrator.query(`update orders set business_date = $2::date where id = $1`, [id, TUESDAY]),
      );
      expect(await readers.detail(id)).toMatchObject({ ok: true, detail: { id } });
      expect(await readers.history(id)).toEqual({
        ok: true,
        history: [],
        skipped: [],
        degraded: [],
      });
      expect(await readers.time(id)).toMatchObject({
        ok: true,
        options: { kind: 'minutes', confirmed_minutes: null },
      });
    });

    it('answer not_found for any other form, even one Postgres would read as the same uuid', async () => {
      const id = await order();
      const forms = ['not-a-uuid', `{${id}}`, ` ${id}`, `${id} `, id.replaceAll('-', '')];
      for (const form of forms) {
        expect(await readers.detail(form), form).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.history(form), form).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.time(form), form).toEqual({ ok: false, reason: 'not_found' });
      }
    });

    it("answer not_found for B's order named in capitals, exactly like an unknown id", async () => {
      const foreign = (await order(b)).toUpperCase();
      const unknown = randomUUID().toUpperCase();
      for (const id of [foreign, unknown]) {
        expect(await readers.detail(id), id).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.history(id), id).toEqual({ ok: false, reason: 'not_found' });
        expect(await readers.time(id), id).toEqual({ ok: false, reason: 'not_found' });
      }
      // Positivkontrolle: B selbst findet sie.
      expect(await readers.detail(foreign, b)).toMatchObject({ ok: true });
    });
  });

  describe('a repetition naming the order in capitals', () => {
    it('advanceOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-advance-${randomUUID()}`;
      const advance = (orderId: string) =>
        withTenant(a.tenantId, (tx) =>
          advanceOrder(
            tx,
            {
              order_id: orderId,
              role: 'annahme',
              actor: STAFF,
              to: 'handed_over',
              idempotency_key: key,
            },
            deps,
          ),
        );
      expect(await advance(id)).toEqual({ ok: true, status: 'handed_over', changed: true });
      expect(await advance(id.toUpperCase())).toEqual({
        ok: true,
        status: 'handed_over',
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.handed_over']);
    });

    it('cancelOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-cancel-${randomUUID()}`;
      const cancel = (orderId: string) =>
        withTenant(a.tenantId, (tx) =>
          cancelOrder(
            tx,
            {
              order_id: orderId,
              role: 'annahme',
              actor: STAFF,
              reason: 'kunde_abgesagt',
              idempotency_key: key,
            },
            deps,
          ),
        );
      expect(await cancel(id)).toEqual({ ok: true, status: 'cancelled', changed: true });
      expect(await cancel(id.toUpperCase())).toEqual({
        ok: true,
        status: 'cancelled',
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.cancelled']);
    });

    it('acknowledgeOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-ack-${randomUUID()}`;
      expect(await acknowledge(id, key)).toEqual({ ok: true, acknowledged: true, changed: true });
      expect(await acknowledge(id.toUpperCase(), key)).toEqual({
        ok: true,
        acknowledged: true,
        changed: false,
      });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.acknowledged']);
    });

    it('rescheduleOrder answers changed:false and writes no second event', async () => {
      const id = await order();
      const key = `id-case-time-${randomUUID()}`;
      const move = (orderId: string) =>
        withTenant(a.tenantId, (tx) =>
          rescheduleOrder(
            tx,
            {
              order_id: orderId,
              role: 'annahme',
              actor: STAFF,
              idempotency_key: key,
              confirmed_minutes: 30,
            },
            deps,
          ),
        );
      expect(await move(id)).toEqual({ ok: true, changed: true });
      expect(await move(id.toUpperCase())).toEqual({ ok: true, changed: false });
      expect(await eventTypesOf(id)).toEqual(['order.created', 'order.time_changed']);
    });
  });

  describe('a key B already used, sent by A with an id in capitals', () => {
    it('is no repetition at A, and B gets no event', async () => {
      const ofB = await order(b);
      const ofA = await order(a);
      const key = `id-case-shared-${randomUUID()}`;
      expect(await acknowledge(ofB, key, b)).toEqual({
        ok: true,
        acknowledged: true,
        changed: true,
      });

      // B's Bestellung bleibt fuer A unsichtbar, auch gross geschrieben.
      expect(await acknowledge(ofB.toUpperCase(), key)).toEqual({ ok: false, error: 'not_found' });
      // Die eigene Bestellung wird mit demselben Schluessel neu quittiert: Er gilt je Restaurant.
      expect(await acknowledge(ofA.toUpperCase(), key)).toEqual({
        ok: true,
        acknowledged: true,
        changed: true,
      });

      expect(await eventTypesOf(ofA)).toEqual(['order.created', 'order.acknowledged']);
      expect(await eventTypesOf(ofB, b)).toEqual(['order.created', 'order.acknowledged']);
    });
  });
});
