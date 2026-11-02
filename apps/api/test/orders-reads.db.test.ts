import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import {
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
} from '@fluvo/schemas';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// Feste Uhr wie in logger-no-pii.db.test.ts: Geschaeftstag und Sitzungsablauf deterministisch.
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

// Lese-Routen der Bestelluebersicht (ADR 0025/0035, hinter der Sitzung):
//   GET /api/orders?view=open|done  — `view` Pflicht, fehlend/ungueltig → 400.
//   GET /api/orders/:id             — Detail; fremde/unbekannte/ungueltige ID → identisches 404.
// Ohne Sitzung 401. Annahme und Inhaber lesen gleich. Zwei-Tenant auf Routenebene: A sieht nie B.
// Die Antwort wird gegen das Lese-Schema geprueft.
//
// Entscheidung (begruendet): eine ungueltige UUID im Pfad gibt 404, nicht 400 — eine Lese-Route soll
// nicht verraten, ob eine ID wohlgeformt-aber-unbekannt oder fehlerhaft ist; fremd, unbekannt und
// fehlerhaft sehen gleich aus (kein Orakel), wie `fremd == unbekannt` bei der Mandantentrennung.

interface OrderableSession {
  readonly cookie: string;
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('GET /api/orders and GET /api/orders/:id — overview read routes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function signedInWithItem(
    role: 'owner' | 'annahme',
    now: Date = FIXED_NOW,
  ): Promise<OrderableSession> {
    const session = await seedSignedInSession(migrator, { role, now });
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    return { cookie: session.cookie, tenantId: session.tenantId, itemId, variantId };
  }

  // Die DB stempelt `occurred_at` echt; „erledigt heute" wird mit genau dieser zurueckgelesenen Zeit
  // gelesen (Uhr hereingereicht, kein `new Date()` beim Lesen).
  async function latestEndOccurredAt(tenantId: string, orderId: string): Promise<Date> {
    return runAsTenant(migrator, tenantId, async () => {
      const r = await migrator.query<{ occurred_at: Date | string }>(
        `select occurred_at from order_events
          where order_id = $1
            and type in ('order.delivered', 'order.handed_over', 'order.ended_unpaid', 'order.cancelled')
          order by seq desc limit 1`,
        [orderId],
      );
      const at = r.rows[0]?.occurred_at;
      if (at === undefined) throw new Error('latestEndOccurredAt: kein Endereignis');
      return at instanceof Date ? at : new Date(at);
    });
  }

  async function createOrder(
    app: ReturnType<typeof buildApp>,
    s: OrderableSession,
  ): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: s.cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `rd-${randomUUID()}`,
        items: [{ item_id: s.itemId, variant_id: s.variantId, quantity: 1 }],
        contact_name: 'Testkunde (erfunden)',
      },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { order_id: string }).order_id;
  }

  it('lists open orders for an annahme session and the response matches the schema', async () => {
    const s = await signedInWithItem('annahme');
    const app = buildApp({ deps });
    try {
      const orderId = await createOrder(app, s);
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = OpenOrdersResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.orders.map((o) => o.id)).toContain(orderId);
    } finally {
      await app.close();
    }
  });

  it('owner reads the same lists as annahme', async () => {
    const s = await signedInWithItem('owner');
    const app = buildApp({ deps });
    try {
      await createOrder(app, s);
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=done',
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      expect(DoneOrdersResponseSchema.safeParse(res.json()).success).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('rejects a missing or invalid view with 400', async () => {
    const s = await signedInWithItem('annahme');
    const app = buildApp({ deps });
    try {
      const missing = await app.inject({
        method: 'GET',
        url: '/api/orders',
        headers: { cookie: s.cookie },
      });
      expect(missing.statusCode).toBe(400);
      const invalid = await app.inject({
        method: 'GET',
        url: '/api/orders?view=all',
        headers: { cookie: s.cookie },
      });
      expect(invalid.statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('returns the detail for an own order and matches the schema', async () => {
    const s = await signedInWithItem('annahme');
    const app = buildApp({ deps });
    try {
      const orderId = await createOrder(app, s);
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = OrderDetailSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      expect(parsed.data.id).toBe(orderId);
    } finally {
      await app.close();
    }
  });

  it('returns an identical 404 for a foreign, an unknown and an invalid-UUID id', async () => {
    const a = await signedInWithItem('annahme');
    const b = await signedInWithItem('annahme');
    const app = buildApp({ deps });
    try {
      // Positivkontrolle: A liest die EIGENE Bestellung → 200 (sonst waere „alles 404" trivial gruen).
      const aOrder = await createOrder(app, a);
      const own = await app.inject({
        method: 'GET',
        url: `/api/orders/${aOrder}`,
        headers: { cookie: a.cookie },
      });
      expect(own.statusCode).toBe(200);

      const bOrder = await createOrder(app, b);
      const foreign = await app.inject({
        method: 'GET',
        url: `/api/orders/${bOrder}`,
        headers: { cookie: a.cookie },
      });
      const unknown = await app.inject({
        method: 'GET',
        url: `/api/orders/${randomUUID()}`,
        headers: { cookie: a.cookie },
      });
      const malformed = await app.inject({
        method: 'GET',
        url: '/api/orders/not-a-uuid',
        headers: { cookie: a.cookie },
      });
      expect(foreign.statusCode).toBe(404);
      expect(unknown.statusCode).toBe(404);
      expect(malformed.statusCode).toBe(404);
      // Keine Auskunft ueber die fremde Bestellung.
      expect(foreign.body).not.toContain(bOrder);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: session A never sees B orders in the list', async () => {
    const a = await signedInWithItem('annahme');
    const b = await signedInWithItem('annahme');
    const app = buildApp({ deps });
    try {
      const aOrder = await createOrder(app, a);
      const bOrder = await createOrder(app, b);
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: a.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = OpenOrdersResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      const ids = parsed.data.orders.map((o) => o.id);
      expect(ids).toContain(aOrder);
      expect(ids).not.toContain(bOrder);
      expect(res.body).not.toContain(bOrder);
    } finally {
      await app.close();
    }
  });

  it('returns 401 without a session for both read routes', async () => {
    const app = buildApp({ deps });
    try {
      const list = await app.inject({ method: 'GET', url: '/api/orders?view=open' });
      expect(list.statusCode).toBe(401);
      const detail = await app.inject({ method: 'GET', url: `/api/orders/${randomUUID()}` });
      expect(detail.statusCode).toBe(401);
      // Auch mit einem Cookie einer nicht existierenden Sitzung bleibt es 401.
      const stale = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: unknownSessionCookie() },
      });
      expect(stale.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('an inconsistent order (delivery without address) makes the detail route answer 500 without a detail body', async () => {
    const s = await signedInWithItem('annahme');
    // Inkonsistenter Beleg direkt über die Eigentuemer-Rolle: Lieferung ohne Kundendaten/Adresse.
    const orderId = randomUUID();
    await runAsTenant(migrator, s.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', $4::date, 'manual', 795, 795)`,
        [orderId, s.tenantId, orderId, '2026-10-06'],
      );
    });
    const app = buildApp({ deps });
    try {
      const res = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: s.cookie },
      });
      expect(res.statusCode).toBe(500);
      // Generische Antwort, kein Detail, keine Invarianten-Meldung im Body.
      expect(res.body).toBe(JSON.stringify({ error: 'internal_error' }));
    } finally {
      await app.close();
    }
  });

  it('two-tenant: the done list for A never shows B (positive control included)', async () => {
    // Anlage + Übergabe laufen echtzeitnah (die DB stempelt `occurred_at`); die „erledigt heute"-
    // Lesung bekommt dann die ECHTE Endzeit aus der DB als `now` hereingereicht (kein `new Date()`
    // beim Lesen) — wie in den Kern-Tests.
    const setupNow = new Date();
    let readClock = setupNow;
    const clockDeps: ApiDeps = {
      now: () => readClock,
      newId: () => randomUUID(),
      randomBytes: (size: number) => randomBytes(size),
    };
    const a = await signedInWithItem('annahme', setupNow);
    const b = await signedInWithItem('annahme', setupNow);
    const app = buildApp({ deps: clockDeps });
    try {
      const aOrderId = await createOrder(app, a);
      const bOrderId = await createOrder(app, b);
      // Beide übergeben → beide sind „erledigt heute" in IHREM Restaurant.
      for (const [cookie, id] of [
        [a.cookie, aOrderId],
        [b.cookie, bOrderId],
      ] as const) {
        const adv = await app.inject({
          method: 'POST',
          url: `/api/orders/${id}/advance`,
          headers: { cookie },
          payload: { to: 'handed_over' },
        });
        expect(adv.statusCode).toBe(200);
      }
      // Uhr hereingereicht: die echte Endzeit von A zurücklesen und als `now` der Lesung setzen.
      readClock = await latestEndOccurredAt(a.tenantId, aOrderId);
      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=done',
        headers: { cookie: a.cookie },
      });
      expect(res.statusCode).toBe(200);
      const parsed = DoneOrdersResponseSchema.safeParse(res.json());
      expect(parsed.success).toBe(true);
      if (!parsed.success) return;
      const ids = parsed.data.orders.map((o) => o.id);
      expect(ids).toContain(aOrderId); // Positivkontrolle
      expect(ids).not.toContain(bOrderId);
      expect(res.body).not.toContain(bOrderId);
    } finally {
      await app.close();
    }
  });
});
