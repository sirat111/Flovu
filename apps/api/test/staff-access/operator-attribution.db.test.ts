import { randomUUID } from 'node:crypto';
import type { LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { STAFF_ACCESS_NAME_HEADER } from '@fluvo/schemas';
import { seedSignedInSession, type SessionFixture } from '../helpers/auth-fixture.js';
import { amendQuantity } from '../helpers/changed-bon-fixture.js';
import { insertBrokenDelivery } from '../helpers/incomplete-order-fixture.js';
import { favouritesBody, pizzaEveningBody, seedOfferFixture } from '../helpers/offer-fixture.js';
import {
  buildAppWithOperatorAccess,
  eventsOf,
  eventsSince,
  openOperatorAccess,
  postAs,
  rowCountOf,
  type OperatorAccess,
  type OperatorAccessApp,
  type StoredEvent,
} from '../helpers/operator-access-fixture.js';
import { POSTAL } from '../helpers/printing-fixture.js';
import {
  NOW,
  printedOrder,
  reprintBody,
  seedReprintRestaurant,
} from '../helpers/reprint-route-fixture.js';

// Der Betreiber handelt im Betrieb eines Restaurants wie der Inhaber und steht dabei als er selbst im Event-Log
// (ADR 0075 Punkt 3): Jede freigeschaltete Handlung schreibt ihre Ereignisse mit `operator:<Konto-ID>`, nie mit
// `user:…` einer Person des Restaurants. Je Bestell-Handlung ein Test, je Pflege-Datei mindestens einer. Suche und
// Vorschau gehen durch und schreiben nichts. Zwei Restaurants: Der Zugriff für A schreibt nie in B (Regel 6).
//
// Gegen echtes PostgreSQL; nachgelesen mit der Laufzeitrolle `fluvo_app` unter dem Tenant (RLS greift), gesät als
// Eigentümer. Die Zugriffs-Sitzung entsteht direkt im Speicher der App (`operator-access-fixture.ts`). Dienstag,
// 12:00 Berlin, wie die Helfer des Drucks. Erfundene, erkennbar unechte Testdaten.

const TODAY = '2026-10-06';
const DISTRICT = 'Betreiberviertel (erfunden)';
const STREET = 'Betreibergasse (erfunden)';
const HOUSE = '75B';
const CONTACT_NAME = 'Testkundin Betreiber (erfunden)';
const CONTACT_PHONE = '+49 30 23125 475';
const LATER = new Date(NOW.getTime() + 5 * 60_000);

interface Restaurant {
  readonly owner: SessionFixture;
  readonly tenantId: string;
  readonly categoryId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('the operator acts in a restaurant and is named as the operator', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let h: OperatorAccessApp;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    h = buildAppWithOperatorAccess(NOW);
    await h.app.ready();
  });

  afterAll(async () => {
    await h.app.close();
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function restaurant(): Promise<Restaurant> {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const tree = await seedMenuTree(migrator, owner.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      owner.tenantId,
      tree.categoryId,
      { priceCents: 1500 },
    );
    const zoneId = await seedDeliveryZone(migrator, owner.tenantId, {
      name: 'Zone Betreiber (erfunden)',
      deliveryFeeCents: 300,
      minOrderCents: 1500,
    });
    await seedDeliveryZonePostalCode(migrator, owner.tenantId, zoneId, POSTAL);
    return { owner, tenantId: owner.tenantId, categoryId: tree.categoryId, itemId, variantId };
  }

  const items = (r: Restaurant, quantity = 1) => [
    { item_id: r.itemId, variant_id: r.variantId, quantity },
  ];

  // Eine Mitnahme-Bestellung, noch nicht quittiert, wie sie die Telefon-KI anlegt.
  async function receivedOrder(r: Restaurant): Promise<string> {
    const created = await withTenant(r.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `operator-seed-${randomUUID()}`,
          items: items(r),
          contact_name: CONTACT_NAME,
        },
        { now: () => NOW, newId: () => randomUUID() },
      ),
    );
    if (!created.ok) throw new Error(`test setup: order not created (${created.error})`);
    return created.order_id;
  }

  // Eine Bestellung, die die Inhaberin am Tresen anlegt.
  async function orderByOwner(r: Restaurant, body: Record<string, unknown>): Promise<string> {
    const res = await postAs(h, r.owner.cookie, '/api/orders', {
      idempotency_key: `operator-seed-${randomUUID()}`,
      items: items(r),
      ...body,
    });
    if (res.statusCode !== 201)
      throw new Error(`test setup: order not created (${res.statusCode})`);
    const id: unknown = Reflect.get(res.json(), 'order_id');
    if (typeof id !== 'string') throw new Error('test setup: no order id');
    return id;
  }

  // Ruft die Route als Betreiber und liefert, was sie an Ereignissen geschrieben hat.
  async function actAs(
    access: OperatorAccess,
    url: string,
    payload: Record<string, unknown> = {},
  ): Promise<{ readonly res: LightMyRequestResponse; readonly written: readonly StoredEvent[] }> {
    const before = await eventsOf(reader, access.tenantId);
    const res = await postAs(h, access.cookie, url, payload);
    return { res, written: await eventsSince(reader, access.tenantId, before) };
  }

  // Jedes neue Ereignis trägt den Betreiber; mindestens eines hat die erwartete Art.
  function expectOperatorWrote(
    written: readonly StoredEvent[],
    access: OperatorAccess,
    types: readonly string[],
  ): void {
    expect(written.map((event) => event.type)).toEqual(expect.arrayContaining([...types]));
    expect(written.map((event) => event.actor)).toEqual(written.map(() => access.actor));
    expect(written.filter((event) => event.actor.startsWith('user:'))).toEqual([]);
  }

  describe('orders', () => {
    it('creating an order: order.created carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/orders', {
        order_type: 'takeaway',
        idempotency_key: `operator-create-${randomUUID()}`,
        items: items(r),
        contact_name: CONTACT_NAME,
      });
      expect(res.statusCode).toBe(201);
      expectOperatorWrote(written, access, ['order.created']);
    });

    it('advancing an order: the step carries the operator', async () => {
      const r = await restaurant();
      const orderId = await receivedOrder(r);
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/advance`, {
        to: 'handed_over',
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.handed_over']);
    });

    it('acknowledging an order: order.acknowledged carries the operator', async () => {
      const r = await restaurant();
      const orderId = await receivedOrder(r);
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/acknowledge`, {});
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.acknowledged']);
    });

    it('completing a delivery address: the completion carries the operator', async () => {
      const r = await restaurant();
      const orderId = await orderByOwner(r, {
        order_type: 'delivery',
        delivery_address: { postal_code: POSTAL, city_district: DISTRICT },
        contact_name: CONTACT_NAME,
        contact_phone: CONTACT_PHONE,
      });
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/delivery-address`, {
        idempotency_key: `operator-address-${randomUUID()}`,
        street: STREET,
        house_number: HOUSE,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.delivery_address_completed']);
    });

    it('changing the note: order.note_changed carries the operator', async () => {
      const r = await restaurant();
      const orderId = await receivedOrder(r);
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/note`, {
        idempotency_key: `operator-note-${randomUUID()}`,
        note: 'Klingel defekt (erfunden)',
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.note_changed']);
    });

    it('changing the time: order.time_changed carries the operator', async () => {
      const r = await restaurant();
      const orderId = await orderByOwner(r, { order_type: 'pickup', confirmed_minutes: 20 });
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/time`, {
        idempotency_key: `operator-time-${randomUUID()}`,
        confirmed_minutes: 40,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.time_changed']);
    });

    it('cancelling an order: order.cancelled carries the operator', async () => {
      const r = await restaurant();
      const orderId = await receivedOrder(r);
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/cancel`, {
        reason: 'kunde_abgesagt',
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.cancelled']);
    });

    it('amending an order: order.amended carries the operator, and so does the new revision', async () => {
      const r = await restaurant();
      const orderId = await receivedOrder(r);
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/amend`, {
        idempotency_key: `operator-amend-${randomUUID()}`,
        items: items(r, 2),
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.amended']);
      const createdBy = await runAsTenant(reader, r.tenantId, async () => {
        const rows = await reader.query<{ created_by: string }>(
          `select created_by from order_revisions where order_id = $1 and revision = 2`,
          [orderId],
        );
        return rows.rows.map((row) => row.created_by);
      });
      expect(createdBy).toEqual([access.actor]);
    });
  });

  describe('maintenance', () => {
    it('menu: creating a category carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/menu/categories', {
        name: `Salate Betreiber ${randomUUID().slice(0, 8)} (erfunden)`,
        idempotency_key: `operator-category-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(201);
      expectOperatorWrote(written, access, ['menu_category.created']);
    });

    it('dishes: switching a dish off carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, `/api/menu/items/${r.itemId}/availability`, {
        available: false,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['menu_item.availability_changed']);
    });

    it('delivery area: setting the pickup time carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/pickup-time', {
        pickup_time_minutes: 30,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['pickup_time.changed']);
    });

    it('offers: creating a daily price carries the operator', async () => {
      const f = await seedOfferFixture(migrator, 'Betreiber Tagespreis', NOW);
      const access = openOperatorAccess(h, f.tenantId);
      const { res, written } = await actAs(access, '/api/offers', favouritesBody(f));
      expect(res.statusCode).toBe(201);
      expectOperatorWrote(written, access, ['menu_offer.created']);
    });

    it('combos: creating a combo carries the operator', async () => {
      const f = await seedOfferFixture(migrator, 'Betreiber Kombi', NOW);
      const access = openOperatorAccess(h, f.tenantId);
      const { res, written } = await actAs(access, '/api/offers/combos', pizzaEveningBody(f));
      expect(res.statusCode).toBe(201);
      expectOperatorWrote(written, access, ['menu_offer.created']);
    });

    it('opening hours: changing a weekday carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/opening-hours/3', {
        windows: [{ open: '11:00', close: '22:00' }],
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['opening_hours.changed']);
    });

    it('closing days: entering a holiday carries the operator and leaves created_by empty', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/closures', {
        kind: 'feiertag',
        date_from: '2026-12-24',
        date_to: '2026-12-24',
      });
      expect(res.statusCode).toBe(201);
      expectOperatorWrote(written, access, ['closure.added']);
      const createdBy = await runAsTenant(reader, r.tenantId, async () => {
        const rows = await reader.query<{ created_by: string | null }>(
          `select created_by::text as created_by from closures where date_from = '2026-12-24'::date`,
        );
        return rows.rows.map((row) => row.created_by);
      });
      expect(createdBy).toEqual([null]);
    });

    it('contact data: saving the restaurant contact carries the operator', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/tenant-profile', {
        street_line: 'Musterweg 75 (erfunden)',
        postal_code: '99975',
        city: 'Neudorf (erfunden)',
        phone: '+49 30 23125 476',
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['tenant.contact_changed']);
    });

    it('incomplete orders: marking one as seen carries the operator', async () => {
      const r = await restaurant();
      const broken = await insertBrokenDelivery(migrator, r.tenantId, {
        state: 'cancelled_with_event',
        businessDate: TODAY,
      });
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, '/api/incomplete-orders/review', {
        order_ids: [broken],
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.incomplete_reviewed']);
    });
  });

  describe('bons', () => {
    it('reprint: order.reprinted carries the operator', async () => {
      const f = await seedReprintRestaurant(migrator, { role: 'owner' });
      const orderId = await printedOrder(f, 'takeaway');
      const access = openOperatorAccess(h, f.tenantId);
      const { res, written } = await actAs(
        access,
        `/api/orders/${orderId}/reprint`,
        reprintBody('single'),
      );
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.reprinted']);
    });

    it('reprint decision: order.reprint_decision carries the operator', async () => {
      const f = await seedReprintRestaurant(migrator, { role: 'owner' });
      const orderId = await printedOrder(f, 'delivery');
      await amendQuantity(f.restaurant, orderId, 2, LATER);
      const access = openOperatorAccess(h, f.tenantId);
      // Den Hinweis liest der Betreiber wie die App aus dem Detail; lesen durfte er schon vorher.
      const detail = await h.app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: access.cookie, [STAFF_ACCESS_NAME_HEADER]: access.name },
      });
      expect(detail.statusCode).toBe(200);
      const notice: unknown = Reflect.get(detail.json(), 'reprint_notice');
      const noticeSeq: unknown =
        typeof notice === 'object' && notice !== null ? Reflect.get(notice, 'notice_seq') : null;
      expect(typeof noticeSeq).toBe('number');

      const { res, written } = await actAs(access, `/api/orders/${orderId}/reprint-decision`, {
        decision: 'driver_informed',
        idempotency_key: `operator-decision-${randomUUID()}`,
        notice_seq: noticeSeq,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.reprint_decision']);
    });

    it('changed bon: order.changed_bon_requested carries the operator', async () => {
      const f = await seedReprintRestaurant(migrator, { role: 'owner' });
      const orderId = await printedOrder(f, 'takeaway');
      await amendQuantity(f.restaurant, orderId, 2, LATER);
      const access = openOperatorAccess(h, f.tenantId);
      const { res, written } = await actAs(access, `/api/orders/${orderId}/changed-bon`, {
        revision: 2,
        idempotency_key: `operator-changed-${randomUUID()}`,
      });
      expect(res.statusCode).toBe(200);
      expectOperatorWrote(written, access, ['order.changed_bon_requested']);
    });
  });

  describe('searches and the preview', () => {
    it.each([
      ['order search', '/api/orders/search', () => ({ phone_suffix: '475' })],
      ['menu search', '/api/menu/search', () => ({ query: 'piz' })],
      ['street search', '/api/streets/search', () => ({ prefix: 'lind' })],
    ] as const)('%s answers the operator and writes nothing', async (_label, url, body) => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const { res, written } = await actAs(access, url, body());
      expect(res.statusCode).toBe(200);
      expect(written).toEqual([]);
    });

    it('the preview answers the operator and writes neither order nor event', async () => {
      const r = await restaurant();
      const access = openOperatorAccess(h, r.tenantId);
      const ordersBefore = await rowCountOf(reader, r.tenantId, 'orders');
      const { res, written } = await actAs(access, '/api/orders/preview', {
        order_type: 'takeaway',
        items: items(r),
      });
      expect(res.statusCode).toBe(200);
      expect(written).toEqual([]);
      expect(await rowCountOf(reader, r.tenantId, 'orders')).toBe(ordersBefore);
    });
  });

  // Regel 6: Der Restaurant-Bezug kommt allein aus der Zugriffs-Sitzung; RLS trennt A von B auch für den Betreiber.
  describe('two restaurants', () => {
    it('an order created with access to A appears in A only, B gets neither order nor event', async () => {
      const a = await restaurant();
      const b = await restaurant();
      const access = openOperatorAccess(h, a.tenantId);
      const eventsB = await eventsOf(reader, b.tenantId);
      const ordersB = await rowCountOf(reader, b.tenantId, 'orders');
      const ordersA = await rowCountOf(reader, a.tenantId, 'orders');

      const res = await postAs(h, access.cookie, '/api/orders', {
        order_type: 'takeaway',
        idempotency_key: `operator-two-${randomUUID()}`,
        // Gerichte von B in einer Anfrage für A finden sich in A nicht; hier die eigenen von A.
        items: items(a),
        contact_name: CONTACT_NAME,
      });

      expect(res.statusCode).toBe(201);
      expect(await rowCountOf(reader, a.tenantId, 'orders')).toBe(ordersA + 1);
      expect(await rowCountOf(reader, b.tenantId, 'orders')).toBe(ordersB);
      expect(await eventsSince(reader, b.tenantId, eventsB)).toEqual([]);
    });

    it('an order of B cannot be changed with access to A: 404, no event in B', async () => {
      const a = await restaurant();
      const b = await restaurant();
      const orderA = await receivedOrder(a);
      const orderB = await receivedOrder(b);
      const access = openOperatorAccess(h, a.tenantId);

      // Gegenprobe: Die eigene Bestellung von A lässt sich stornieren.
      const own = await postAs(h, access.cookie, `/api/orders/${orderA}/cancel`, {
        reason: 'kunde_abgesagt',
      });
      expect(own.statusCode).toBe(200);

      const eventsB = await eventsOf(reader, b.tenantId);
      for (const [url, payload] of [
        [`/api/orders/${orderB}/cancel`, { reason: 'kunde_abgesagt' }],
        [`/api/orders/${orderB}/advance`, { to: 'handed_over' }],
        [
          `/api/orders/${orderB}/note`,
          { idempotency_key: `operator-foreign-${randomUUID()}`, note: 'Fremd (erfunden)' },
        ],
        [
          `/api/orders/${orderB}/amend`,
          { idempotency_key: `operator-foreign-${randomUUID()}`, items: items(b, 2) },
        ],
      ] as const) {
        const res = await postAs(h, access.cookie, url, payload);
        expect(res.statusCode, url).toBe(404);
      }
      expect(await eventsSince(reader, b.tenantId, eventsB)).toEqual([]);
    });

    it('an order of B cannot be read with access to A: 404 like an unknown order, nothing of B', async () => {
      const a = await restaurant();
      const b = await restaurant();
      const orderA = await receivedOrder(a);
      const orderB = await receivedOrder(b);
      const access = openOperatorAccess(h, a.tenantId);
      const getAs = (url: string): Promise<LightMyRequestResponse> =>
        h.app.inject({
          method: 'GET',
          url,
          headers: { cookie: access.cookie, [STAFF_ACCESS_NAME_HEADER]: access.name },
        });

      for (const path of ['', '/history']) {
        // Gegenprobe: Die eigene Bestellung von A liest der Betreiber.
        const own = await getAs(`/api/orders/${orderA}${path}`);
        expect(own.statusCode, `eigene ${path}`).toBe(200);

        const foreign = await getAs(`/api/orders/${orderB}${path}`);
        const unknown = await getAs(`/api/orders/${randomUUID()}${path}`);
        expect({ status: foreign.statusCode, body: foreign.body }, `fremde ${path}`).toEqual({
          status: unknown.statusCode,
          body: unknown.body,
        });
        expect(foreign.statusCode).toBe(404);
        expect(foreign.json()).toEqual({ error: 'not_found' });
        for (const secret of [orderB, b.tenantId, b.itemId]) {
          expect(foreign.body).not.toContain(secret);
        }
      }
    });
  });
});
