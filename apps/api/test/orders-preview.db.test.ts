import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  CreateOrderErrorSchema,
  CreateOrderResultSchema,
  OrderPreviewResponseSchema,
  type OrderPreviewResponse,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  setRequireNameTakeaway,
  type DbClient,
} from '@fluvo/db/testing';
import { seedSignedInSession } from './helpers/auth-fixture.js';
import { searchableFor } from './helpers/control-values.js';
import {
  clockAt,
  PREVIEW_DISTRICT,
  PREVIEW_SPLIT_OTHER,
  PREVIEW_POSTAL,
  PREVIEW_ZONE_NAME,
  seedPreviewFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  TUESDAY_NOON_BERLIN,
  writeState,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// `POST /api/orders/preview` zeigt der Annahme die Rechnung einer Bestellung, bevor sie angelegt wird
// (ADR 0040): dieselbe Rechnung wie `POST /api/orders`, Ablehnungen als Ergebnis mit 200, nichts
// geschrieben. Tenant, Uhr und Zeitzone kommen nur vom Server; der Body kennt weder Strasse noch Name,
// Rufnummer oder Notizen. Ob ein Name erwartet wird, sagt die Antwort als Hinweis
// (`contact_name_expected`); angelegt wird auch ohne Namen (Q62). Eine Lieferung ohne Ort bekommt den
// Warenwert, aber keine Summe (ADR 0040, Nachtrag 2026-11-03).

type Item = { item_id: string; variant_id: string; quantity: number; option_ids?: string[] };

type Case = {
  readonly name: string;
  readonly build: (f: PreviewFixture) => {
    readonly order_type: 'delivery' | 'pickup' | 'takeaway';
    readonly postal_code?: string;
    readonly city_district?: string;
    readonly items: readonly Item[];
    readonly now?: Date;
    readonly expected: string;
  };
};

function one(item: { itemId: string; variantId: string }, quantity = 1): Item {
  return { item_id: item.itemId, variant_id: item.variantId, quantity };
}

const CASES: readonly Case[] = [
  {
    name: 'delivery within a zone, with an extra',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.centre,
      items: [{ ...one(f.pizza, 2), option_ids: [f.basil] }, one(f.drink, 3)],
      expected: 'ok',
    }),
  },
  {
    name: 'delivery to a postal code shared by two zones, by the name of one',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.split,
      city_district: PREVIEW_DISTRICT,
      items: [one(f.pizza, 2)],
      expected: 'ok',
    }),
  },
  {
    name: 'delivery to the same postal code by the name of the other zone',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.split,
      city_district: PREVIEW_SPLIT_OTHER,
      items: [one(f.pizza, 2)],
      expected: 'ok',
    }),
  },
  {
    name: 'pickup',
    build: (f) => ({ order_type: 'pickup', items: [one(f.small)], expected: 'ok' }),
  },
  {
    name: 'takeaway',
    build: (f) => ({ order_type: 'takeaway', items: [one(f.drink, 2)], expected: 'ok' }),
  },
  {
    name: 'delivery outside every zone',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.outside,
      items: [one(f.pizza, 2)],
      expected: 'outside_delivery_area',
    }),
  },
  {
    name: 'delivery to a zone without a fee',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.noFee,
      items: [one(f.pizza, 2)],
      expected: 'delivery_unavailable',
    }),
  },
  {
    name: 'delivery while closed',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.centre,
      items: [one(f.pizza, 2)],
      now: TUESDAY_BEFORE_OPEN_BERLIN,
      expected: 'closed',
    }),
  },
  {
    name: 'unknown item',
    build: (f) => ({
      order_type: 'pickup',
      items: [{ item_id: f.pizza.itemId, variant_id: f.drink.variantId, quantity: 1 }],
      expected: 'not_found',
    }),
  },
  {
    name: 'sold-out item',
    build: (f) => ({
      order_type: 'takeaway',
      items: [one(f.soldOut)],
      expected: 'item_unavailable',
    }),
  },
  {
    name: 'extra without a surcharge',
    build: (f) => ({
      order_type: 'pickup',
      items: [{ ...one(f.priceless), option_ids: [f.pricelessOption] }],
      expected: 'price_missing',
    }),
  },
  {
    name: 'delivery below the minimum order value',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.centre,
      items: [one(f.small)],
      expected: 'below_minimum_order',
    }),
  },
  {
    name: 'unit price above the limit',
    build: (f) => ({ order_type: 'pickup', items: [one(f.overUnit)], expected: 'invalid_input' }),
  },
  {
    name: 'order total above the limit only after the delivery fee',
    build: (f) => ({
      order_type: 'delivery',
      postal_code: PREVIEW_POSTAL.centre,
      items: [one(f.nearLimit, 10)],
      expected: 'invalid_input',
    }),
  },
];

function previewBody(c: ReturnType<Case['build']>): Record<string, unknown> {
  return {
    order_type: c.order_type,
    items: c.items,
    ...(c.postal_code === undefined
      ? {}
      : {
          delivery_address: {
            postal_code: c.postal_code,
            ...(c.city_district === undefined ? {} : { city_district: c.city_district }),
          },
        }),
  };
}

function createBody(c: ReturnType<Case['build']>): Record<string, unknown> {
  return {
    order_type: c.order_type,
    items: c.items,
    idempotency_key: `preview-${randomUUID()}`,
    contact_name: 'Testkunde (erfunden)',
    contact_phone: '+49 30 23125 001',
    ...(c.postal_code === undefined
      ? {}
      : {
          delivery_address: {
            street: 'Teststraße (erfunden)',
            house_number: '7a',
            postal_code: c.postal_code,
            ...(c.city_district === undefined ? {} : { city_district: c.city_district }),
          },
        }),
  };
}

// Fehlercode einer abgelehnten Anlage: 409 traegt das typisierte Ergebnis, 400 und 404 nur den Code.
function rejectionCode(body: unknown): string {
  const error =
    typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;
  return CreateOrderErrorSchema.parse(error);
}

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

type StoredOrder = {
  subtotal_cents: number;
  total_cents: number;
  delivery_fee_cents: number | null;
  delivery_zone_id: string | null;
};

describe('POST /api/orders/preview', () => {
  let migrator: DbClient;
  let f: PreviewFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedPreviewFixture(migrator, 'Vorschau');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function stored(tenantId: string, orderId: string): Promise<StoredOrder | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<StoredOrder>(
        `select subtotal_cents::int as subtotal_cents, total_cents::int as total_cents,
                delivery_fee_cents::int as delivery_fee_cents, delivery_zone_id
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  function preview(
    app: ReturnType<typeof buildApp>,
    cookie: string,
    payload: Record<string, unknown>,
  ) {
    return app.inject({ method: 'POST', url: '/api/orders/preview', headers: { cookie }, payload });
  }

  it.each(CASES)(
    '$name: same outcome as creating the order, nothing written',
    async ({ build }) => {
      const c = build(f);
      const app = buildApp({ deps: clockAt(c.now ?? TUESDAY_NOON_BERLIN) });
      try {
        const before = await writeState(migrator, f.tenantId);
        const res = await preview(app, f.session.cookie, previewBody(c));
        expect(res.statusCode).toBe(200);
        expect(await writeState(migrator, f.tenantId)).toEqual(before);
        const body: OrderPreviewResponse = OrderPreviewResponseSchema.parse(res.json());

        const created = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: f.session.cookie },
          payload: createBody(c),
        });
        if (c.expected !== 'ok') {
          expect(body.verdict).toEqual({ ok: false, error: c.expected });
          expect(rejectionCode(created.json())).toBe(c.expected);
          return;
        }
        expect(body.verdict).toEqual({ ok: true });
        expect(created.statusCode).toBe(201);
        const createdResult = CreateOrderResultSchema.parse(created.json());
        if (!createdResult.ok) throw new Error('test: order expected to be created');
        const order = await stored(f.tenantId, createdResult.order_id);
        const { quote } = body;
        if (quote.charge === null) throw new Error('test: accepted preview without a charge');
        const terms = quote.order_type === 'delivery' ? quote.delivery.terms : null;
        expect(order).toEqual({
          subtotal_cents: quote.goods.subtotal_cents,
          total_cents: quote.charge.computed_total_cents,
          delivery_fee_cents: terms?.delivery_fee_cents ?? null,
          delivery_zone_id: terms?.zone_id ?? null,
        });
      } finally {
        await app.close();
      }
    },
  );

  it('returns zone, name, fee, minimum, delivery time and the shortfall of a delivery', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items: [{ item_id: f.small.itemId, variant_id: f.small.variantId, quantity: 1 }],
        delivery_address: { postal_code: PREVIEW_POSTAL.centre },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({
        quote: {
          open: true,
          order_type: 'delivery',
          delivery: {
            ok: true,
            terms: {
              zone_id: f.zoneCentre,
              zone_name: PREVIEW_ZONE_NAME,
              delivery_fee_cents: 250,
              min_order_cents: 1500,
              delivery_time_minutes: 35,
            },
          },
          goods: { ok: true, subtotal_cents: 795 },
          charge: {
            kind: 'delivery',
            computed_total_cents: 1045,
            minimum_order_shortfall_cents: 705,
          },
        },
        verdict: { ok: false, error: 'below_minimum_order' },
      });
    } finally {
      await app.close();
    }
  });

  it('names the price of one piece and the total per item, the same values as the lines', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [one(f.pizza, 2), one(f.small), one(f.pizza)],
      });
      expect(res.statusCode).toBe(200);
      const { quote } = OrderPreviewResponseSchema.parse(res.json());
      if (!quote.goods.ok) throw new Error('test: expected priced goods');
      const [double, small, single] = quote.goods.lines;
      if (double === undefined || small === undefined || single === undefined) {
        throw new Error('test: expected three lines');
      }

      expect(double.piece_total_cents * 2).toBe(double.line_total_cents);
      expect(quote.goods.item_totals).toEqual([
        {
          item_id: f.pizza.itemId,
          total_cents: double.line_total_cents + single.line_total_cents,
        },
        { item_id: f.small.itemId, total_cents: small.line_total_cents },
      ]);
    } finally {
      await app.close();
    }
  });

  it('includes the extras in the price of one piece', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [{ ...one(f.pizza, 2), option_ids: [f.basil] }, one(f.pizza)],
      });
      expect(res.statusCode).toBe(200);
      const { quote } = OrderPreviewResponseSchema.parse(res.json());
      if (!quote.goods.ok) throw new Error('test: expected priced goods');
      const [withExtra, plain] = quote.goods.lines;
      if (withExtra === undefined || plain === undefined) {
        throw new Error('test: expected two lines');
      }

      expect(withExtra.piece_total_cents).toBeGreaterThan(withExtra.unit_price_cents);
      expect(withExtra.piece_total_cents * 2).toBe(withExtra.line_total_cents);
      expect(plain.piece_total_cents).toBe(plain.unit_price_cents);
    } finally {
      await app.close();
    }
  });

  it('names only the items of the own tenant in the totals per item', async () => {
    const other = await seedPreviewFixture(migrator, 'Vorschau Summe Fremd');
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const own = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [one(f.pizza)],
      });
      const { quote } = OrderPreviewResponseSchema.parse(own.json());
      if (!quote.goods.ok) throw new Error('test: expected priced goods');
      expect(quote.goods.item_totals.map((total) => total.item_id)).toEqual([f.pizza.itemId]);
      expect(own.body).not.toContain(other.pizza.itemId);

      const foreign = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [one(other.pizza)],
      });
      expect(foreign.statusCode).toBe(200);
      expect(foreign.json()).toMatchObject({
        quote: { goods: { ok: false, error: 'not_found', item_index: 0 } },
      });
      expect(foreign.body).not.toContain('item_totals');
      expect(foreign.body).not.toContain(other.pizza.itemId);
    } finally {
      await app.close();
    }
  });

  it('keeps an item of another tenant unknown and its zone outside', async () => {
    const other = await seedPreviewFixture(migrator, 'Vorschau Fremd');
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const foreignItem = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [{ item_id: other.pizza.itemId, variant_id: other.pizza.variantId, quantity: 1 }],
      });
      expect(foreignItem.statusCode).toBe(200);
      expect(foreignItem.json()).toEqual({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'not_found', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'not_found' },
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: expect.anything(),
        manual_total: null,
      });
      expect(foreignItem.body).not.toContain(other.tenantId);

      // Nur B pflegt diese PLZ: fuer A liegt sie ausserhalb, auch mit A's eigenem Artikel.
      const foreignZoneId = await seedDeliveryZone(migrator, other.tenantId, {
        name: 'Nur Fremd (erfunden)',
        postalCode: '99977',
      });
      const foreignZone = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
        delivery_address: { postal_code: '99977' },
      });
      expect(foreignZone.json()).toMatchObject({
        quote: { delivery: { ok: false, error: 'outside_delivery_area' }, charge: null },
        verdict: { ok: false, error: 'outside_delivery_area' },
      });
      expect(foreignZone.body).not.toContain(foreignZoneId);
    } finally {
      await app.close();
    }
  });

  describe('delivery without a place', () => {
    it('answers 200 with the goods value and incomplete, nothing written', async () => {
      const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
      try {
        const before = await writeState(migrator, f.tenantId);
        const res = await preview(app, f.session.cookie, {
          order_type: 'delivery',
          items: [one(f.small)],
        });
        expect(res.statusCode).toBe(200);
        expect(await writeState(migrator, f.tenantId)).toEqual(before);
        expect(OrderPreviewResponseSchema.parse(res.json())).toMatchObject({
          quote: {
            open: true,
            order_type: 'delivery',
            delivery: { awaiting_place: true },
            goods: { ok: true, subtotal_cents: 795 },
            charge: null,
          },
          verdict: { ok: false, incomplete: 'delivery_place_missing' },
          contact_name_expected: true,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: expect.anything(),
          manual_total: null,
        });
      } finally {
        await app.close();
      }
    });

    it('still answers 400 for an address of null', async () => {
      const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
      try {
        const res = await preview(app, f.session.cookie, {
          order_type: 'delivery',
          items: [one(f.small)],
          delivery_address: null,
        });
        expect(res.statusCode).toBe(400);
      } finally {
        await app.close();
      }
    });

    it('prices own items only: a foreign item is unknown, nothing foreign in the answer', async () => {
      const other = await seedPreviewFixture(migrator, 'Vorschau Kein Ort Fremd');
      const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
      try {
        const own = await preview(app, f.session.cookie, {
          order_type: 'delivery',
          items: [one(f.pizza)],
        });
        expect(own.statusCode).toBe(200);
        expect(own.json()).toMatchObject({
          quote: { goods: { ok: true, subtotal_cents: expect.any(Number) } },
          verdict: { ok: false, incomplete: 'delivery_place_missing' },
        });

        // Gegenprobe: Fuer den anderen Tenant ist derselbe Artikel der eigene und bepreist.
        const forOwner = await preview(app, other.session.cookie, {
          order_type: 'delivery',
          items: [one(other.pizza)],
        });
        expect(forOwner.json()).toMatchObject({
          quote: { goods: { ok: true } },
          verdict: { ok: false, incomplete: 'delivery_place_missing' },
        });

        const foreign = await preview(app, f.session.cookie, {
          order_type: 'delivery',
          items: [one(other.pizza)],
        });
        expect(foreign.statusCode).toBe(200);
        expect(foreign.json()).toEqual({
          quote: {
            open: true,
            order_type: 'delivery',
            delivery: { awaiting_place: true },
            goods: { ok: false, error: 'not_found', item_index: 0 },
            charge: null,
          },
          verdict: { ok: false, error: 'not_found' },
          contact_name_expected: true,
          combo_suggestions: [],
          chosen_combos: { ok: true, groups: [] },
          time: expect.anything(),
          manual_total: null,
        });
        for (const id of [other.tenantId, other.pizza.itemId, other.pizza.variantId]) {
          expect(foreign.body).not.toContain(id);
        }
      } finally {
        await app.close();
      }
    });

    it('leaves creating a delivery without an address rejected, nothing written', async () => {
      const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
      try {
        const before = await writeState(migrator, f.tenantId);
        const created = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: f.session.cookie },
          payload: {
            order_type: 'delivery',
            items: [one(f.pizza, 2)],
            idempotency_key: `preview-noplace-${randomUUID()}`,
          },
        });
        expect(created.statusCode).toBe(400);
        expect(await writeState(migrator, f.tenantId)).toEqual(before);
      } finally {
        await app.close();
      }
    });
  });

  it('hints whether a name is expected from the setting of the own tenant only', async () => {
    const strict = await seedPreviewFixture(migrator, 'Vorschau Name Pflicht');
    const relaxed = await seedPreviewFixture(migrator, 'Vorschau Name frei');
    await setRequireNameTakeaway(migrator, strict.tenantId, true);
    await setRequireNameTakeaway(migrator, relaxed.tenantId, false);
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const hint = async (fixture: PreviewFixture, orderType: 'pickup' | 'takeaway') => {
        const res = await preview(app, fixture.session.cookie, {
          order_type: orderType,
          items: [one(fixture.drink)],
        });
        expect(res.statusCode).toBe(200);
        return OrderPreviewResponseSchema.parse(res.json()).contact_name_expected;
      };
      expect(await hint(strict, 'takeaway')).toBe(true);
      expect(await hint(relaxed, 'takeaway')).toBe(false);
      expect(await hint(relaxed, 'pickup')).toBe(true);
    } finally {
      await app.close();
    }
  });

  it('creates the order without a name although the preview expects one', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const cases = [
        { order_type: 'pickup', items: [one(f.pizza)] },
        {
          order_type: 'delivery',
          items: [one(f.pizza, 2)],
          delivery_address: {
            street: 'Teststraße (erfunden)',
            house_number: '7a',
            postal_code: PREVIEW_POSTAL.centre,
          },
        },
      ] as const;
      for (const c of cases) {
        const previewBodyOf =
          c.order_type === 'delivery'
            ? { ...c, delivery_address: { postal_code: c.delivery_address.postal_code } }
            : c;
        const hinted = await preview(app, f.session.cookie, previewBodyOf);
        expect(hinted.json()).toMatchObject({ verdict: { ok: true }, contact_name_expected: true });

        const created = await app.inject({
          method: 'POST',
          url: '/api/orders',
          headers: { cookie: f.session.cookie },
          payload: { ...c, idempotency_key: `preview-noname-${randomUUID()}` },
        });
        expect(created.statusCode).toBe(201);
        expect(CreateOrderResultSchema.parse(created.json())).toMatchObject({ ok: true });
      }
    } finally {
      await app.close();
    }
  });

  it('answers 401 without a session', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        payload: { order_type: 'pickup', items: [] },
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await app.close();
    }
  });

  it.each([
    ['tenant_id', { tenant_id: '00000000-0000-4000-8000-000000000001' }, undefined],
    ['role', { role: 'owner' }, undefined],
    ['timezone', { timezone: 'America/New_York' }, undefined],
    ['street', {}, { street: 'Teststraße (erfunden)' }],
    ['contact_name', { contact_name: 'Testkunde (erfunden)' }, undefined],
  ])('answers 400 for the foreign field %s and writes nothing', async (_name, extra, address) => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const before = await writeState(migrator, f.tenantId);
      const res = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }],
        delivery_address: { postal_code: PREVIEW_POSTAL.centre, ...address },
        ...extra,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
      expect(await writeState(migrator, f.tenantId)).toEqual(before);
    } finally {
      await app.close();
    }
  });

  it('answers 400 for a position note', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [
          { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1, note: 'scharf' },
        ],
      });
      expect(res.statusCode).toBe(400);
      expect(res.body).not.toContain('scharf');
    } finally {
      await app.close();
    }
  });

  it('works the same for the owner', async () => {
    const owner = await seedSignedInSession(migrator, {
      role: 'owner',
      tenant: f.session.tenant,
      now: TUESDAY_BEFORE_OPEN_BERLIN,
    });
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, owner.cookie, {
        order_type: 'takeaway',
        items: [{ item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 }],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ verdict: { ok: true } });
    } finally {
      await app.close();
    }
  });

  it('picks the zone by its name when two zones share the postal code, and none without a name', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const items = [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 2 }];
      const withDistrict = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items,
        delivery_address: { postal_code: PREVIEW_POSTAL.split, city_district: PREVIEW_DISTRICT },
      });
      const withOther = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items,
        delivery_address: { postal_code: PREVIEW_POSTAL.split, city_district: PREVIEW_SPLIT_OTHER },
      });
      const withoutDistrict = await preview(app, f.session.cookie, {
        order_type: 'delivery',
        items,
        delivery_address: { postal_code: PREVIEW_POSTAL.split },
      });
      expect(withDistrict.json()).toMatchObject({
        quote: { delivery: { ok: true, terms: { zone_id: f.zoneSplitDistrict } } },
      });
      expect(withOther.json()).toMatchObject({
        quote: { delivery: { ok: true, terms: { zone_id: f.zoneSplitOther } } },
      });
      // Ohne Namen ist die geteilte PLZ mehrdeutig: nichts raten.
      expect(withoutDistrict.json()).toMatchObject({
        quote: { delivery: { ok: false, error: 'outside_delivery_area' } },
      });
    } finally {
      await app.close();
    }
  });

  it('treats an extra of another tenant on an own item as unknown', async () => {
    const other = await seedPreviewFixture(migrator, 'Vorschau Fremdes Extra');
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, f.session.cookie, {
        order_type: 'pickup',
        items: [
          {
            item_id: f.pizza.itemId,
            variant_id: f.pizza.variantId,
            quantity: 1,
            option_ids: [other.basil],
          },
        ],
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({
        quote: {
          open: true,
          order_type: 'pickup',
          goods: { ok: false, error: 'not_found', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'not_found' },
        contact_name_expected: true,
        combo_suggestions: [],
        chosen_combos: { ok: true, groups: [] },
        time: expect.anything(),
        manual_total: null,
      });
    } finally {
      await app.close();
    }
  });

  it('rejects a foreign Origin like the other state-changing POST routes', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: {
          cookie: f.session.cookie,
          host: 'tablet.erfunden',
          origin: 'https://angreifer.erfunden',
        },
        payload: {
          order_type: 'takeaway',
          items: [{ item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 }],
        },
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('answers 500 and logs only paths and codes when the answer breaks its schema', async () => {
    // Fehlpflege, die die Datenbank zulaesst: eine Zone ohne Namen.
    const broken = await seedPreviewFixture(migrator, 'Vorschau Kaputt');
    const unnamed = await seedDeliveryZone(migrator, broken.tenantId, { name: '' });
    await seedDeliveryZonePostalCode(migrator, broken.tenantId, unnamed, '99905');
    const lines: string[] = [];
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN), log: collectingLog(lines) });
    try {
      const res = await preview(app, broken.session.cookie, {
        order_type: 'delivery',
        items: [{ item_id: broken.pizza.itemId, variant_id: broken.pizza.variantId, quantity: 2 }],
        delivery_address: { postal_code: '99905' },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    } finally {
      await app.close();
    }
    const entries = lines.map((line): unknown => JSON.parse(line));
    const invalid = entries.find(
      (entry) =>
        typeof entry === 'object' &&
        entry !== null &&
        'event' in entry &&
        entry.event === 'invalid_preview_response',
    );
    expect(invalid).toMatchObject({
      level: 50,
      tenant_id: broken.tenantId,
      route: '/api/orders/preview',
      msg: 'order preview: response does not match the schema',
      issues: expect.arrayContaining([{ path: expect.any(String), code: expect.any(String) }]),
    });
    const issues =
      typeof invalid === 'object' && invalid !== null && 'issues' in invalid
        ? invalid.issues
        : undefined;
    expect(Array.isArray(issues)).toBe(true);
    for (const issue of Array.isArray(issues) ? issues : []) {
      expect(Object.keys(issue).sort()).toEqual(['code', 'path']);
    }
    const log = lines.join('\n');
    // Die Ziffern der Postleitzahl stehen auch einmal zufaellig in der Antwortdauer (`12.606890999999905`).
    for (const forbidden of ['99905', broken.session.sessionToken, broken.session.deviceId]) {
      expect(
        searchableFor(log, forbidden),
        `Logzeile enthaelt Verbotenes: ${forbidden}`,
      ).not.toContain(forbidden);
    }
  });

  it('answers 500 when the timezone of the tenant is not usable', async () => {
    const odd = await seedPreviewFixture(
      migrator,
      'Vorschau Zeitzone',
      TUESDAY_BEFORE_OPEN_BERLIN,
      'Erfunden/Nirgendwo',
    );
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const res = await preview(app, odd.session.cookie, {
        order_type: 'delivery',
        items: [{ item_id: odd.pizza.itemId, variant_id: odd.pizza.variantId, quantity: 2 }],
        delivery_address: { postal_code: PREVIEW_POSTAL.centre },
      });
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal_error' });
    } finally {
      await app.close();
    }
  });
});
