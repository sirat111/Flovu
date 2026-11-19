import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDailyPriceOffer,
  seedIngredient,
  seedOfferItem,
  type DbClient,
} from '@fluvo/db/testing';
import { OutageOrdersResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';
import {
  clockAt,
  PREVIEW_DISTRICT,
  PREVIEW_POSTAL,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';
import { movableClock } from './helpers/clock.js';

// `GET /api/orders/outage-snapshot`: der Stand für den Internetausfall (ADR 0013, Q10). Alle offenen
// Bestellungen mit Gerichten und Notizen in einem Aufruf, hinter der Sitzung, ohne Name, Rufnummer und PLZ. Die
// Notizen sind Freitext und stehen deshalb nie im Log. Tenant nur aus der Sitzung. Eigene Drossel wie die Vorschau (ADR 0036 D2), die Uhr
// wird von Hand vorgestellt. Erfundene, erkennbar unechte Testdaten.

const SECRET_NAME = 'Vertrauliche Route (erfunden)';
const SECRET_PHONE = '+49 30 23125 492';
const ORDER_NOTE = 'Klingeln bei Route (erfunden)';
const LINE_NOTE = 'Für Route ohne Salz (erfunden)';
const STREET = 'Standgasse (erfunden)';
const HOUSE = '77Q';
const FLOOR = 'Drittes OG Stand (erfunden)';
const SECRETS = [SECRET_NAME, SECRET_PHONE, FLOOR, PREVIEW_POSTAL.centre];
const WINDOW_MS = 60_000;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('GET /api/orders/outage-snapshot', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Stand Route A', TUESDAY_NOON_BERLIN);
    b = await seedPreviewFixture(migrator, 'Stand Route B', TUESDAY_NOON_BERLIN);
    for (const fixture of [a, b]) {
      await seedIngredient(migrator, fixture.tenantId, fixture.pizza.itemId, {
        name: 'Champignons (erfunden)',
        creditCents: 50,
      });
    }
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function ingredientOf(fixture: PreviewFixture): Promise<string> {
    return runAsTenant(migrator, fixture.tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from menu_item_ingredients where item_id = $1 limit 1`,
        [fixture.pizza.itemId],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('Zutat nicht gefunden');
      return id;
    });
  }

  async function placeDelivery(
    app: ReturnType<typeof buildApp>,
    fixture: PreviewFixture,
  ): Promise<string> {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: fixture.session.cookie },
      payload: {
        order_type: 'delivery',
        idempotency_key: `stand-${randomUUID()}`,
        contact_name: SECRET_NAME,
        contact_phone: SECRET_PHONE,
        note: ORDER_NOTE,
        delivery_address: {
          street: STREET,
          house_number: HOUSE,
          postal_code: PREVIEW_POSTAL.centre,
          city_district: PREVIEW_DISTRICT,
          floor: FLOOR,
        },
        items: [
          {
            item_id: fixture.pizza.itemId,
            variant_id: fixture.pizza.variantId,
            quantity: 2,
            option_ids: [fixture.basil],
            removed_ingredient_ids: [await ingredientOf(fixture)],
            note: LINE_NOTE,
          },
        ],
      },
    });
    expect(res.statusCode).toBe(201);
    return (res.json() as { order_id: string }).order_id;
  }

  function snapshot(app: ReturnType<typeof buildApp>, cookie: string) {
    return app.inject({
      method: 'GET',
      url: '/api/orders/outage-snapshot',
      headers: { cookie },
    });
  }

  it('answers with the open orders and their dishes in the checked form', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const id = await placeDelivery(app, a);

      const res = await snapshot(app, a.session.cookie);

      expect(res.statusCode).toBe(200);
      const body = OutageOrdersResponseSchema.parse(res.json());
      expect(body.tenant_id).toBe(a.tenantId);
      const order = body.orders.find((candidate) => candidate.id === id);
      expect(order?.delivery_address).toEqual({
        street: STREET,
        house_number: HOUSE,
        city_district: PREVIEW_DISTRICT,
      });
      expect(order?.positions).toEqual([
        {
          position_no: 1,
          quantity: 2,
          item_number: null,
          item_name: 'Pizza Vorschau (erfunden)',
          variant_name: expect.any(String) as string,
          choices: [],
          extras: ['Basilikum (erfunden)'],
          included_extras: [],
          removals: ['Champignons (erfunden)'],
          note: LINE_NOTE,
          offer_name: null,
        },
      ]);
      expect(order?.note).toBe(ORDER_NOTE);
    } finally {
      await app.close();
    }
  });

  it('names the frozen offer of a position, only to its own restaurant and without amounts', async () => {
    const offered = await seedPreviewFixture(migrator, 'Stand Route Angebot', TUESDAY_NOON_BERLIN);
    await seedIngredient(migrator, offered.tenantId, offered.pizza.itemId, {
      name: 'Champignons (erfunden)',
      creditCents: 50,
    });
    const offerId = await seedDailyPriceOffer(migrator, offered.tenantId, {
      name: 'Routentag (erfunden)',
      // Knapp unter dem Kartenpreis von 12,00 €: Die Lieferung bleibt ueber dem Mindestbestellwert der Zone.
      priceCents: 1100,
    });
    await seedOfferItem(migrator, offered.tenantId, { offerId, itemId: offered.pizza.itemId });
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const id = await placeDelivery(app, offered);

      const own = await snapshot(app, offered.session.cookie);
      const other = await snapshot(app, b.session.cookie);

      expect(own.statusCode).toBe(200);
      const order = OutageOrdersResponseSchema.parse(own.json()).orders.find(
        (candidate) => candidate.id === id,
      );
      expect(order?.positions.map((position) => position.offer_name)).toEqual([
        'Routentag (erfunden)',
      ]);
      expect(own.body).not.toContain(offerId);
      expect(own.body).not.toContain('list_price');
      expect(other.statusCode).toBe(200);
      expect(other.body).not.toContain('Routentag');
    } finally {
      await app.close();
    }
  });

  it('carries neither name, phone number, postal code, floor nor free text, in the answer or the log', async () => {
    const lines: string[] = [];
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN), log: collectingLog(lines) });
    try {
      await placeDelivery(app, a);
      lines.length = 0;

      const res = await snapshot(app, a.session.cookie);

      expect(res.statusCode).toBe(200);
      // Die gemessene Antwortzeit ist eine Kommazahl mit vielen Stellen und kann zufaellig die Ziffern
      // einer Postleitzahl enthalten; sie traegt keine Personendaten und bleibt deshalb aussen vor.
      const logText = lines.map((line) => line.replace(/"responseTime":[0-9.]+/g, '')).join('\n');
      for (const secret of SECRETS) {
        expect(res.body).not.toContain(secret);
        expect(logText).not.toContain(secret);
      }
      // Die Notizen gehören in die Antwort, nie ins Log; ebenso die Adresse.
      expect(res.body).toContain(ORDER_NOTE);
      for (const free of [ORDER_NOTE, LINE_NOTE, STREET]) {
        expect(logText).not.toContain(free);
      }
    } finally {
      await app.close();
    }
  });

  it('leaves the existing open list unchanged: no dishes there', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      await placeDelivery(app, a);

      const res = await app.inject({
        method: 'GET',
        url: '/api/orders?view=open',
        headers: { cookie: a.session.cookie },
      });

      expect(res.statusCode).toBe(200);
      expect(res.body).not.toContain('positions');
      expect(res.body).toContain('contact_name');
    } finally {
      await app.close();
    }
  });

  it('refuses without a session or with an unknown one', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const none = await app.inject({ method: 'GET', url: '/api/orders/outage-snapshot' });
      expect(none.statusCode).toBe(401);
      expect((await snapshot(app, unknownSessionCookie())).statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it('serves the owner working in the order intake too: the area is not a right', async () => {
    const owner = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: a.session.tenant,
      now: TUESDAY_NOON_BERLIN,
    });
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      expect((await snapshot(app, owner.cookie)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: A never gets the orders of B, and a query parameter does not change the tenant', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const aOrder = await placeDelivery(app, a);
      const bOrder = await placeDelivery(app, b);

      const asA = await snapshot(app, a.session.cookie);
      const asB = await snapshot(app, b.session.cookie);
      const foreign = await app.inject({
        method: 'GET',
        url: `/api/orders/outage-snapshot?tenant_id=${b.tenantId}`,
        headers: { cookie: a.session.cookie },
      });

      expect(asA.body).toContain(aOrder);
      expect(asA.body).not.toContain(bOrder);
      expect(asB.body).toContain(bOrder);
      expect(asB.body).not.toContain(aOrder);
      expect(foreign.body).not.toContain(bOrder);
    } finally {
      await app.close();
    }
  });

  it('logs an incomplete order without personal data, once', async () => {
    const fixture = await seedPreviewFixture(migrator, 'Stand Route Log', TUESDAY_NOON_BERLIN);
    const broken = randomUUID();
    await runAsTenant(migrator, fixture.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', '2026-10-06'::date, 'manual', 795, 795)`,
        [broken, fixture.tenantId, broken],
      );
    });
    const lines: string[] = [];
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN), log: collectingLog(lines) });
    try {
      const first = await snapshot(app, fixture.session.cookie);
      await snapshot(app, fixture.session.cookie);

      expect(OutageOrdersResponseSchema.parse(first.json()).incomplete).toEqual([
        {
          id: broken,
          order_number: broken,
          business_date: '2026-10-06',
          problem: 'invalid_list_row',
        },
      ]);
      const warnings = lines.filter((line) => line.includes(broken));
      expect(warnings.filter((line) => line.includes('invalid_list_row'))).toHaveLength(1);
      expect(warnings.join('\n')).toContain('too_small');
    } finally {
      await app.close();
    }
  });

  it('allows 60 reads per minute and device; then 429 with Retry-After and no echo', async () => {
    const clock = movableClock(TUESDAY_NOON_BERLIN);
    const session = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: a.session.tenant,
      now: TUESDAY_NOON_BERLIN,
    });
    const app = buildApp({ deps: clock.deps });
    try {
      for (let i = 0; i < 60; i += 1) {
        expect((await snapshot(app, session.cookie)).statusCode).toBe(200);
      }
      const limited = await snapshot(app, session.cookie);
      expect(limited.statusCode).toBe(429);
      expect(limited.json()).toEqual({ error: 'too_many_requests' });
      expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);

      clock.advance(WINDOW_MS);
      expect((await snapshot(app, session.cookie)).statusCode).toBe(200);
    } finally {
      await app.close();
    }
    // 62 Abrufe gegen die echte Datenbank brauchen unter Volllast mehr als die voreingestellten 5 Sekunden.
  }, 30_000);

  it('has its own budget, separate from the order preview', async () => {
    const clock = movableClock(TUESDAY_NOON_BERLIN);
    const app = buildApp({
      deps: clock.deps,
      outageSnapshotThrottle: { limit: 2, windowMs: WINDOW_MS, maxKeys: 100, globalLimit: 1_000 },
    });
    try {
      expect((await snapshot(app, a.session.cookie)).statusCode).toBe(200);
      expect((await snapshot(app, a.session.cookie)).statusCode).toBe(200);
      expect((await snapshot(app, a.session.cookie)).statusCode).toBe(429);
      const preview = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: a.session.cookie },
        payload: {
          order_type: 'pickup',
          items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
        },
      });
      expect(preview.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
