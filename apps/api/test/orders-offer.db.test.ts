import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  CreateOrderResultSchema,
  OrderDetailSchema,
  OrderPreviewResponseSchema,
  type OfferSnapshot,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  seedDailyPriceOffer,
  seedOfferItem,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Angebotsstand je Position ueber die Routen (ADR 0065 Punkt 4): `POST /api/orders/preview` nennt ihn je Zeile, das
// Detail `GET /api/orders/:id` liest ihn eingefroren, beide mit demselben Wert. Ein Angebot von Restaurant A wirkt nie
// bei Restaurant B. Erfundene Namen; die Uhr steht auf Dienstagmittag.

const TUESDAY = 2;
const OFFER_PRICE = 800;
// Kartenpreis der Pizza der Vorschau-Karte.
const PIZZA_PRICE = 1200;

describe('offer on each position through the order routes', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;
  let offerId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Angebot A');
    b = await seedPreviewFixture(migrator, 'Angebot B');
    offerId = await seedDailyPriceOffer(migrator, a.tenantId, {
      name: 'Dienstagspizza (erfunden)',
      priceCents: OFFER_PRICE,
      weekdays: [TUESDAY],
    });
    await seedOfferItem(migrator, a.tenantId, { offerId, itemId: a.pizza.itemId });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const items = (f: PreviewFixture) => [
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 },
    { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 },
  ];

  async function previewLines(app: ReturnType<typeof buildApp>, f: PreviewFixture) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders/preview',
      headers: { cookie: f.session.cookie },
      payload: { order_type: 'pickup', items: items(f) },
    });
    expect(res.statusCode).toBe(200);
    const { quote } = OrderPreviewResponseSchema.parse(res.json());
    if (!quote.goods.ok) throw new Error('test: goods rejected');
    return quote.goods.lines;
  }

  async function createdDetail(app: ReturnType<typeof buildApp>, f: PreviewFixture) {
    const created = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: f.session.cookie },
      payload: {
        order_type: 'pickup',
        items: items(f),
        idempotency_key: `offer-${randomUUID()}`,
        contact_name: 'Testkunde (erfunden)',
      },
    });
    expect(created.statusCode).toBe(201);
    const result = CreateOrderResultSchema.parse(created.json());
    if (!result.ok) throw new Error('test: order not created');
    const res = await app.inject({
      method: 'GET',
      url: `/api/orders/${result.order_id}`,
      headers: { cookie: f.session.cookie },
    });
    expect(res.statusCode).toBe(200);
    return OrderDetailSchema.parse(res.json());
  }

  const expectedOffer = (): OfferSnapshot => ({
    offer_id: offerId,
    name: 'Dienstagspizza (erfunden)',
    list_price_cents: PIZZA_PRICE,
  });

  it('names the offer on the preview line it prices, null on the other line', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const lines = await previewLines(app, a);
      expect(lines.map((line) => [line.unit_price_cents, line.offer])).toEqual([
        [OFFER_PRICE, expectedOffer()],
        [250, null],
      ]);
    } finally {
      await app.close();
    }
  });

  it('reads the same offer in the detail of the created order as the preview named', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const previewed = await previewLines(app, a);
      const detail = await createdDetail(app, a);
      expect(detail.positions.map((position) => position.offer)).toEqual(
        previewed.map((line) => line.offer),
      );
      expect(detail.positions.map((position) => position.offer)).toEqual([expectedOffer(), null]);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: B asking for the order of A with an offer gets 404, without offer id or name', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const detail = await createdDetail(app, a);
      const url = `/api/orders/${detail.id}`;
      // Dieselbe Adresse liefert A das Angebot: Das 404 fuer B liegt am Restaurant, nicht an der Adresse.
      const own = await app.inject({ method: 'GET', url, headers: { cookie: a.session.cookie } });
      expect(own.statusCode).toBe(200);
      expect(own.body).toContain('Dienstagspizza (erfunden)');

      const foreign = await app.inject({
        method: 'GET',
        url,
        headers: { cookie: b.session.cookie },
      });

      expect(foreign.statusCode).toBe(404);
      expect(foreign.json()).toEqual({ error: 'not_found' });
      expect(foreign.body).not.toContain(offerId);
      expect(foreign.body).not.toContain('Dienstagspizza');
    } finally {
      await app.close();
    }
  });

  it('never applies the offer of restaurant A to restaurant B, in preview or detail', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const lines = await previewLines(app, b);
      expect(lines.map((line) => [line.unit_price_cents, line.offer])).toEqual([
        [PIZZA_PRICE, null],
        [250, null],
      ]);
      const detail = await createdDetail(app, b);
      expect(detail.positions.map((position) => position.offer)).toEqual([null, null]);
      expect(JSON.stringify(detail)).not.toContain(offerId);
    } finally {
      await app.close();
    }
  });
});
