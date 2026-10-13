import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectOrFail,
  newMigratorClient,
  runAsTenant,
} from '../../../packages/db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../../packages/db/test/helpers/seed-order.js';
import { seedSignedInSession } from './helpers/auth-fixture.js';

// AP-026, Plan B4 · `POST /orders` → createOrder hinter der Sitzung.
//  - gueltige Sitzung + gueltiger Body → 201 mit Bestellergebnis
//  - Q40: Body mit zusaetzlichem `role`/`actor`/`tenant_id`/`tenantId` → 400 (strict) UND es wird KEINE
//    Bestellung angelegt
//  - FA-19-T2: die angelegte Bestellung traegt den Akteur = `user:<Sitzungs-user_id>`
//  - Zwei-Tenant: Sitzung A, Body verweist auf einen Artikel von B → 404 (RLS: fremd == unbekannt), ohne
//    jeden Hinweis auf B
//
// Routenform (Vorschlag der Vorlage uebernommen): der Body ist die ENGERE Projektion der createOrder-
// Eingabe OHNE `actor` (und ohne tenant/role) — `actor` setzt die Route aus `request.auth`.
// Review AP-026 R1 (C2): auch `channel` ist aus dem Body genommen — diese Route IST die manuelle Annahme,
// der Server setzt `channel='manual'` selbst. Die Bodies hier senden deshalb kein `channel` mehr; ein
// mitgeschicktes `channel` ist ein Fremdfeld → 400.
//
// ROT AUS DEM RICHTIGEN GRUND: `/orders` noch nicht registriert (→ 404); Auth-Tabellen fehlen (Phase 3).

async function orderCount(
  migrator: Awaited<ReturnType<typeof connectOrFail>>,
  tenantId: string,
): Promise<number> {
  return runAsTenant(migrator, tenantId, async () => {
    const r = await migrator.query<{ n: string }>(`select count(*)::text as n from orders`);
    return Number(r.rows[0]?.n ?? '0');
  });
}

describe('POST /orders — createOrder behind the session', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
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
        url: '/orders',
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

  // Review AP-026 R1 (C2): Der Kanal kommt vom Server, nie vom Client. Ein Body mit `channel: 'voice'`
  // ist ein Fremdfeld (400) und legt nichts an; eine gueltige Bestellung traegt `channel='manual'`.
  it("C2: a body carrying channel is rejected with 400; the created order's event says channel=manual", async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const { itemId, variantId } = await itemFor(session.tenantId);
    const base = {
      order_type: 'takeaway',
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: 'Testkunde (erfunden)',
    };
    const app = buildApp();
    try {
      const before = await orderCount(migrator, session.tenantId);
      const spoofed = await app.inject({
        method: 'POST',
        url: '/orders',
        headers: { cookie: session.cookie },
        payload: { ...base, idempotency_key: `api-${randomUUID()}`, channel: 'voice' },
      });
      expect(spoofed.statusCode).toBe(400);
      expect(await orderCount(migrator, session.tenantId)).toBe(before);

      const ok = await app.inject({
        method: 'POST',
        url: '/orders',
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
      const before = await orderCount(migrator, session.tenantId);
      for (const extra of forbiddenExtras) {
        const res = await app.inject({
          method: 'POST',
          url: '/orders',
          headers: { cookie: session.cookie },
          payload: { ...base, idempotency_key: `api-${randomUUID()}`, ...extra },
        });
        expect(res.statusCode).toBe(400);
      }
      // Kein einziger dieser Versuche hat eine Bestellung angelegt.
      expect(await orderCount(migrator, session.tenantId)).toBe(before);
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
      // Positivkontrolle (macht den Test rot-zuerst, nicht durch die fehlende Route): A kann mit dem
      // EIGENEN Artikel bestellen — die Route existiert und antwortet 201.
      const own = await app.inject({
        method: 'POST',
        url: '/orders',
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
        url: '/orders',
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
