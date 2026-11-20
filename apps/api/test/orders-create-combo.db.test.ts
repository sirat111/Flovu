import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  CreateOrderResultSchema,
  OrderDetailSchema,
  OrderPreviewResponseSchema,
  OutageOrdersResponseSchema,
} from '@fluvo/schemas';
import {
  closeQuietly,
  connectMigrator,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  type DbClient,
} from '@fluvo/db/testing';
import { buildApp } from '../src/app.js';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';

// Kombi waehlen ueber `POST /api/orders` und `POST /api/orders/preview` (ADR 0065 Punkt 6): Der Body nennt nur Angebot
// und Positionen, nie einen Betrag. Angelegt ist die Bestellung mit verteilten Anteilen, die Vorschau nennt dieselben,
// und Detail, Liste und Stand fuer den Internetausfall lesen sie. Eine Kombi von Restaurant A ist fuer Restaurant B
// unbekannt. Erfundene Namen; die Uhr steht auf Dienstagmittag.

const TUESDAY = 2;
const COMBO_NAME = 'Dienstags-Duo (erfunden)';
const COMBO_PRICE = 2400;
// Zwei Pizzen zu 1200 und eine Limonade zu 250: 2400 im Verhaeltnis 1086,79 / 1086,79 / 226,42; die zwei fehlenden
// Cent gehen an die beiden Pizzen mit dem groessten Rest.
const SHARES = [1087, 1087, 226];

describe('choosing a combo through the order routes', () => {
  let migrator: DbClient;
  let a: PreviewFixture;
  let b: PreviewFixture;
  let comboId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPreviewFixture(migrator, 'Kombi-Wahl-Route A');
    b = await seedPreviewFixture(migrator, 'Kombi-Wahl-Route B');
    comboId = await seedComboOffer(migrator, a.tenantId, {
      name: COMBO_NAME,
      priceCents: COMBO_PRICE,
      weekdays: [TUESDAY],
    });
    const parts: readonly (readonly [number, string])[] = [
      [2, a.pizza.itemId],
      [1, a.drink.itemId],
    ];
    for (const [sortOrder, [quantity, itemId]] of parts.entries()) {
      const componentId = await seedComboComponent(migrator, a.tenantId, {
        offerId: comboId,
        sortOrder,
        quantity,
      });
      await seedComboComponentItem(migrator, a.tenantId, { componentId, itemId });
    }
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const items = (f: PreviewFixture) => [
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
    { item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 },
    { item_id: f.drink.itemId, variant_id: f.drink.variantId, quantity: 1 },
  ];
  const combos = () => [{ offer_id: comboId, item_indexes: [0, 1, 2] }];

  async function withApp<T>(run: (app: ReturnType<typeof buildApp>) => Promise<T>): Promise<T> {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      return await run(app);
    } finally {
      await app.close();
    }
  }

  function post(app: ReturnType<typeof buildApp>, f: PreviewFixture, payload: object) {
    return app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: f.session.cookie },
      payload,
    });
  }

  const order = (f: PreviewFixture, change: Record<string, unknown> = {}) => ({
    order_type: 'pickup',
    items: items(f),
    combos: combos(),
    idempotency_key: `combo-route-${randomUUID()}`,
    ...change,
  });

  it('creates the order with the shares, and the detail, list and outage state read it', async () => {
    await withApp(async (app) => {
      const created = await post(app, a, order(a));
      expect(created.statusCode).toBe(201);
      const result = CreateOrderResultSchema.parse(created.json());
      if (!result.ok) throw new Error('test: order not created');

      const detail = await app.inject({
        method: 'GET',
        url: `/api/orders/${result.order_id}`,
        headers: { cookie: a.session.cookie },
      });
      expect(detail.statusCode).toBe(200);
      const read = OrderDetailSchema.parse(detail.json());
      expect(read.positions.map((p) => p.unit_price_cents)).toEqual(SHARES);
      expect(read.positions.map((p) => p.offer)).toEqual([null, null, null]);
      expect(read.subtotal_cents).toBe(COMBO_PRICE);
      expect(read.combo_groups).toEqual([
        {
          group_no: 1,
          offer_id: comboId,
          name: COMBO_NAME,
          combo_price_cents: COMBO_PRICE,
          list_price_sum_cents: 2650,
          positions: [
            { position_no: 1, share_cents: SHARES[0], list_price_cents: 1200, on_top_cents: 0 },
            { position_no: 2, share_cents: SHARES[1], list_price_cents: 1200, on_top_cents: 0 },
            { position_no: 3, share_cents: SHARES[2], list_price_cents: 250, on_top_cents: 0 },
          ],
        },
      ]);

      const outage = await app.inject({
        method: 'GET',
        url: '/api/orders/outage-snapshot',
        headers: { cookie: a.session.cookie },
      });
      const stand = OutageOrdersResponseSchema.parse(outage.json());
      expect(stand.orders.find((o) => o.id === result.order_id)?.combo_groups).toEqual([
        { group_no: 1, name: COMBO_NAME, position_nos: [1, 2, 3] },
      ]);

      for (const url of ['/api/orders?view=open', '/api/orders/outage-snapshot']) {
        const listed = await app.inject({
          method: 'GET',
          url,
          headers: { cookie: a.session.cookie },
        });
        expect(listed.statusCode).toBe(200);
        expect(listed.body).toContain(result.order_id);
      }
    });
  });

  it('two-tenant: B reads neither the detail nor the combo group of an order of A', async () => {
    await withApp(async (app) => {
      const created = CreateOrderResultSchema.parse((await post(app, a, order(a))).json());
      if (!created.ok) throw new Error('test: order not created');

      const foreign = await app.inject({
        method: 'GET',
        url: `/api/orders/${created.order_id}`,
        headers: { cookie: b.session.cookie },
      });
      const outage = await app.inject({
        method: 'GET',
        url: '/api/orders/outage-snapshot',
        headers: { cookie: b.session.cookie },
      });

      expect(foreign.statusCode).toBe(404);
      expect(foreign.body).not.toContain(COMBO_NAME);
      expect(outage.statusCode).toBe(200);
      expect(outage.body).not.toContain(COMBO_NAME);
      expect(outage.body).not.toContain(created.order_id);
    });
  });

  it('shows in the preview the shares the order freezes', async () => {
    await withApp(async (app) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: a.session.cookie },
        payload: { order_type: 'pickup', items: items(a), combos: combos() },
      });
      expect(res.statusCode).toBe(200);
      const preview = OrderPreviewResponseSchema.parse(res.json());
      if (!preview.quote.goods.ok) throw new Error('test: goods rejected');
      expect(preview.quote.goods.lines.map((line) => line.unit_price_cents)).toEqual(SHARES);
      expect(preview.chosen_combos).toMatchObject({
        ok: true,
        groups: [{ offer_id: comboId, name: COMBO_NAME, combo_price_cents: COMBO_PRICE }],
      });
    });
  });

  it('names in the preview what each bound line carries on top of its share', async () => {
    await withApp(async (app) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: a.session.cookie },
        payload: { order_type: 'pickup', items: items(a), combos: combos() },
      });
      const preview = OrderPreviewResponseSchema.parse(res.json());
      if (!preview.chosen_combos.ok) throw new Error('test: choice rejected');
      expect(preview.chosen_combos.groups[0]?.pieces.map((piece) => piece.on_top_cents)).toEqual([
        0, 0, 0,
      ]);
    });
  });

  it('names a paid extra on a bound line on top of its share, in the preview and in the detail alike', async () => {
    await withApp(async (app) => {
      const [first, ...rest] = items(a);
      if (first === undefined) throw new Error('test: positions missing');
      // Basilikum kostet 50 Cent; diese Kombi hat keine inklusiven Beläge.
      const dressed = [{ ...first, option_ids: [a.basil] }, ...rest];
      const shown = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: a.session.cookie },
        payload: { order_type: 'pickup', items: dressed, combos: combos() },
      });
      const preview = OrderPreviewResponseSchema.parse(shown.json());
      if (!preview.chosen_combos.ok) throw new Error('test: choice rejected');
      expect(preview.chosen_combos.groups[0]?.pieces.map((piece) => piece.on_top_cents)).toEqual([
        50, 0, 0,
      ]);

      const created = CreateOrderResultSchema.parse(
        (await post(app, a, order(a, { items: dressed }))).json(),
      );
      if (!created.ok) throw new Error('test: order not created');
      const detail = await app.inject({
        method: 'GET',
        url: `/api/orders/${created.order_id}`,
        headers: { cookie: a.session.cookie },
      });
      const read = OrderDetailSchema.parse(detail.json());
      expect(read.combo_groups[0]?.positions.map((part) => part.on_top_cents)).toEqual([50, 0, 0]);
      expect(read.positions[0]?.line_total_cents).toBe((SHARES[0] ?? 0) + 50);
    });
  });

  it('rejects an amount in the choice before doing anything', async () => {
    await withApp(async (app) => {
      const res = await post(
        app,
        a,
        order(a, { combos: [{ ...combos()[0], combo_price_cents: 1 }] }),
      );
      expect(res.statusCode).toBe(400);
      expect(res.json()).toMatchObject({ error: 'invalid_input' });
    });
  });

  it('two-tenant: B choosing the combo of A gets combo_not_found and learns nothing about it', async () => {
    await withApp(async (app) => {
      const res = await post(app, b, order(b));
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({
        ok: false,
        error: 'combo_not_found',
        combo_index: 0,
        item_index: null,
      });
      expect(res.body).not.toContain(COMBO_NAME);
    });
  });

  it('rejects carrying part of a group on amend and in its preview with the same position', async () => {
    await withApp(async (app) => {
      const created = await post(app, a, order(a));
      const result = CreateOrderResultSchema.parse(created.json());
      if (!result.ok) throw new Error('test: order not created');
      const rejection = { ok: false, error: 'combo_partially_carried', item_index: 0 };

      const amended = await app.inject({
        method: 'POST',
        url: `/api/orders/${result.order_id}/amend`,
        headers: { cookie: a.session.cookie },
        payload: {
          idempotency_key: `combo-route-amend-${randomUUID()}`,
          expected_revision: 1,
          items: [
            { from_position_no: 1, quantity: 1 },
            { from_position_no: 2, quantity: 1 },
          ],
        },
      });
      expect(amended.statusCode).toBe(409);
      expect(amended.json()).toEqual(rejection);

      const [pizza, secondPizza] = items(a);
      const previewed = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: a.session.cookie },
        payload: {
          order_type: 'pickup',
          items: [pizza, secondPizza],
          amend: {
            order_id: result.order_id,
            expected_revision: 1,
            carried: [
              { item_index: 0, from_position_no: 1 },
              { item_index: 1, from_position_no: 2 },
            ],
          },
        },
      });
      expect(previewed.statusCode).toBe(409);
      expect(previewed.json()).toEqual(rejection);
    });
  });

  it('two-tenant: B choosing the combo of A when amending gets combo_not_found, saving and previewing', async () => {
    await withApp(async (app) => {
      const created = await post(app, b, order(b, { combos: [] }));
      const result = CreateOrderResultSchema.parse(created.json());
      if (!result.ok) throw new Error('test: order not created');

      const amended = await app.inject({
        method: 'POST',
        url: `/api/orders/${result.order_id}/amend`,
        headers: { cookie: b.session.cookie },
        payload: {
          idempotency_key: `combo-route-foreign-${randomUUID()}`,
          expected_revision: 1,
          items: items(b),
          combos: combos(),
        },
      });
      expect(amended.statusCode).toBe(409);
      expect(amended.json()).toEqual({
        ok: false,
        error: 'combo_not_found',
        combo_index: 0,
        item_index: null,
      });
      expect(amended.body).not.toContain(COMBO_NAME);

      const previewed = await app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: b.session.cookie },
        payload: {
          order_type: 'pickup',
          items: items(b),
          combos: combos(),
          amend: { order_id: result.order_id, expected_revision: 1, carried: [] },
        },
      });
      expect(previewed.statusCode).toBe(200);
      const preview = OrderPreviewResponseSchema.parse(previewed.json());
      expect(preview.verdict).toEqual({ ok: false, error: 'combo_not_found' });
      expect(preview.chosen_combos).toEqual({
        ok: false,
        error: 'combo_not_found',
        combo_index: 0,
        item_index: null,
      });
      expect(previewed.body).not.toContain(COMBO_NAME);
    });
  });
});
