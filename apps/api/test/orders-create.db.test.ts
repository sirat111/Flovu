import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { CreateOrderResultSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  countOrders,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// `POST /orders` → createOrder hinter der Sitzung.
//  - gueltige Sitzung + gueltiger Body → 201 mit Bestellergebnis
//  - Q40: Body mit zusaetzlichem `role`/`actor`/`tenant_id`/`tenantId` → 400 (strict) UND es wird KEINE
//    Bestellung angelegt
//  - FA-19-T2: die angelegte Bestellung traegt den Akteur = `user:<Sitzungs-user_id>`
//  - Zwei-Tenant: Sitzung A, Body verweist auf einen Artikel von B → 404 (RLS: fremd == unbekannt), ohne
//    jeden Hinweis auf B
//
// Routenform: der Body ist die ENGERE Projektion der createOrder-
// Eingabe OHNE `actor` (und ohne tenant/role) — `actor` setzt die Route aus `request.auth`.
// Auch `channel` steht nicht im Body — diese Route IST die manuelle Annahme, der Server setzt
// `channel='manual'` selbst. Die Bodies hier senden deshalb kein `channel`; ein mitgeschicktes
// `channel` ist ein Fremdfeld → 400.

describe('POST /orders — createOrder behind the session', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function itemFor(tenantId: string): Promise<{ itemId: string; variantId: string }> {
    const tree = await seedMenuTree(migrator, tenantId);
    return seedOrderableItem(migrator, tenantId, tree.categoryId);
  }

  it('creates an order with a valid session (201) and stamps the actor from the session (FA-19-T2)', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'takeaway',
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
      });
      expect(res.statusCode).toBe(201);
      const json = res.json() as { order_id: string };
      expect(typeof json.order_id).toBe('string');

      // Das Ereignis der Bestellung traegt den Akteur der Sitzung, nie einen Client-Wert.
      const actors = await runAsTenant(migrator, session.tenantId, async () => {
        const r = await migrator.query<{ actor: string }>(
          `select actor from order_events where order_id = $1`,
          [json.order_id],
        );
        return r.rows.map((row) => row.actor);
      });
      expect(actors.length).toBeGreaterThan(0);
      for (const actor of actors) expect(actor).toBe(session.actor);
    } finally {
      await app.close();
    }
  });

  // Der Kanal kommt vom Server, nie vom Client. Ein Body mit `channel: 'voice'`
  // ist ein Fremdfeld (400) und legt nichts an; eine gueltige Bestellung traegt `channel='manual'`.
  it("a body carrying channel is rejected with 400; the created order's event says channel=manual", async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const base = {
      order_type: 'takeaway',
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde (erfunden)',
    };
    const app = buildApp();
    try {
      const before = await countOrders(migrator, session.tenantId);
      const spoofed = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: { ...base, idempotency_key: `api-${randomUUID()}`, channel: 'voice' },
      });
      expect(spoofed.statusCode).toBe(400);
      expect(await countOrders(migrator, session.tenantId)).toBe(before);

      const ok = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: { ...base, idempotency_key: `api-${randomUUID()}` },
      });
      expect(ok.statusCode).toBe(201);
      const json = ok.json() as { order_id: string };
      const channels = await runAsTenant(migrator, session.tenantId, async () => {
        const r = await migrator.query<{ channel: string }>(
          `select payload->>'channel' as channel from order_events
            where order_id = $1 and type = 'order.created'`,
          [json.order_id],
        );
        return r.rows.map((row) => row.channel);
      });
      expect(channels).toEqual(['manual']);
    } finally {
      await app.close();
    }
  });

  it('Q40: a body carrying role/actor/tenant_id/tenantId is rejected with 400 and creates no order', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const base = {
      order_type: 'takeaway',
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde (erfunden)',
    };
    const forbiddenExtras: ReadonlyArray<Record<string, unknown>> = [
      { role: 'owner' },
      { actor: `user:${randomUUID()}` },
      { tenant_id: randomUUID() },
      { tenantId: randomUUID() },
    ];
    const app = buildApp();
    try {
      const before = await countOrders(migrator, session.tenantId);
      for (const extra of forbiddenExtras) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie },
          payload: { ...base, idempotency_key: `api-${randomUUID()}`, ...extra },
        });
        expect(res.statusCode).toBe(400);
      }
      // Kein einziger dieser Versuche hat eine Bestellung angelegt.
      expect(await countOrders(migrator, session.tenantId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  // Die manuelle Annahme legt direkt quittiert an: wer die Bestellung eintippt, hat sie gesehen. Das
  // Merkmal setzt der Server, ohne dass es ein `order.acknowledged` braucht.
  it('a manual order is created acknowledged, without a separate order.acknowledged event', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: session.cookie },
        payload: {
          order_type: 'takeaway',
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
      });
      expect(res.statusCode).toBe(201);
      const json = CreateOrderResultSchema.parse(res.json());
      if (!json.ok) throw new Error(`createOrder failed: ${json.error}`);
      const stored = await runAsTenant(migrator, session.tenantId, async () => {
        const head = await migrator.query<{ acknowledged: boolean }>(
          `select acknowledged from orders where id = $1`,
          [json.order_id],
        );
        const events = await migrator.query<{ type: string }>(
          `select type from order_events where order_id = $1 order by seq`,
          [json.order_id],
        );
        return { acknowledged: head.rows[0]?.acknowledged, types: events.rows.map((e) => e.type) };
      });
      expect(stored).toEqual({ acknowledged: true, types: ['order.created'] });
    } finally {
      await app.close();
    }
  });

  // Das Merkmal ist eine Tatsache der Eingangsschicht, kein Client-Wunsch: ein `acknowledged` im Body
  // ist ein Fremdfeld (400), in beide Richtungen, und legt nichts an.
  it('a body carrying acknowledged (true or false) is rejected with 400 and creates no order', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const app = buildApp();
    try {
      const before = await countOrders(migrator, session.tenantId);
      for (const acknowledged of [true, false]) {
        const res = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: session.cookie },
          payload: {
            order_type: 'takeaway',
            idempotency_key: `api-${randomUUID()}`,
            items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
            contact_name: 'Testkunde (erfunden)',
            acknowledged,
          },
        });
        expect(res.statusCode).toBe(400);
      }
      expect(await countOrders(migrator, session.tenantId)).toBe(before);
    } finally {
      await app.close();
    }
  });

  it("two-tenant: session A ordering B's item returns 404 without any hint of B", async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const a = await itemFor(sessionA.tenantId);
    const b = await itemFor((await seedSignedInSession(migrator, { role: 'annahme' })).tenantId);
    const app = buildApp();
    try {
      // Positivkontrolle: A kann mit dem EIGENEN Artikel bestellen — die Route existiert und
      // antwortet 201.
      const own = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: sessionA.cookie },
        payload: {
          order_type: 'takeaway',
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
      });
      expect(own.statusCode).toBe(201);

      // Negativfall: derselbe Aufruf mit dem Artikel von B → 404 (RLS: fremd == unbekannt).
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: sessionA.cookie },
        payload: {
          order_type: 'takeaway',
          idempotency_key: `api-${randomUUID()}`,
          items: [{ item_id: b.itemId, variant_id: b.variantId, quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
      });
      expect(res.statusCode).toBe(404);
      // Keine Auskunft ueber den fremden Tenant / dessen IDs.
      expect(res.body).not.toContain(b.itemId);
    } finally {
      await app.close();
    }
  });
});
