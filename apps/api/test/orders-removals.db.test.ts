import { randomUUID } from 'node:crypto';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedIngredient,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OrderDetailSchema,
  OrderHistoryResponseSchema,
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedMenuFixture, type MenuFixture } from './helpers/menu-fixture.js';
import {
  clockAt,
  seedPreviewFixture,
  TUESDAY_NOON_BERLIN,
  type PreviewFixture,
} from './helpers/preview-fixture.js';
import { searchableFor } from './helpers/control-values.js';

// „Ohne“ über die Routen (ADR 0049): Der Body nennt nur Zutaten, nie einen Betrag; Vorschau und Anlegen
// rechnen gleich, die Karte liefert die Zutaten des Gerichts. Tenant nur aus der Sitzung. Erfundene Testdaten.

const MUSHROOMS = 'Champignons (erfunden)';
const SECRET_NAME = 'Testkunde Route (erfunden)';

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

interface Priced extends PreviewFixture {
  readonly mushrooms: string;
  readonly otherDishIngredient: string;
}

async function seedPriced(migrator: DbClient, label: string): Promise<Priced> {
  const fixture = await seedPreviewFixture(migrator, label, TUESDAY_NOON_BERLIN);
  const mushrooms = await seedIngredient(migrator, fixture.tenantId, fixture.pizza.itemId, {
    name: MUSHROOMS,
    creditCents: 50,
  });
  const otherDishIngredient = await seedIngredient(
    migrator,
    fixture.tenantId,
    fixture.small.itemId,
    { name: 'Rucola (erfunden)', creditCents: 50 },
  );
  return { ...fixture, mushrooms, otherDishIngredient };
}

describe('removals over the order routes', () => {
  let migrator: DbClient;
  let a: Priced;
  let b: Priced;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedPriced(migrator, 'Ohne A');
    b = await seedPriced(migrator, 'Ohne B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const position = (fixture: Priced, extra: Record<string, unknown> = {}) => ({
    item_id: fixture.pizza.itemId,
    variant_id: fixture.pizza.variantId,
    quantity: 1,
    option_ids: [fixture.basil],
    ...extra,
  });

  function preview(fixture: Priced, items: readonly unknown[]) {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    return {
      app,
      response: app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie: fixture.session.cookie },
        payload: { order_type: 'pickup', items },
      }),
    };
  }

  function createRequest(fixture: Priced, items: readonly unknown[]) {
    return {
      method: 'POST' as const,
      url: '/api/orders',
      headers: { cookie: fixture.session.cookie },
      payload: {
        order_type: 'pickup',
        idempotency_key: randomUUID(),
        contact_name: SECRET_NAME,
        items,
      },
    };
  }

  it('previews the offset and creates the very same amounts', async () => {
    const items = [position(a, { removed_ingredient_ids: [a.mushrooms] })];
    const { app, response } = preview(a, items);
    try {
      const res = await response;
      expect(res.statusCode).toBe(200);
      const { quote } = OrderPreviewResponseSchema.parse(res.json());
      if (!quote.goods.ok) throw new Error('rejected');
      expect(quote.goods.lines[0]).toMatchObject({
        credit_cents: 50,
        piece_total_cents: 1200,
        line_total_cents: 1200,
        removals_snapshot: [{ name: MUSHROOMS, credit_cents: 50 }],
      });

      const created = await app.inject(createRequest(a, items));
      expect(created.statusCode).toBe(201);
      const { order_id: orderId } = created.json<{ order_id: string }>();

      const detail = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: a.session.cookie },
      });
      expect(detail.statusCode).toBe(200);
      const parsed = OrderDetailSchema.parse(detail.json());
      expect(parsed.total_cents).toBe(1200);
      expect(parsed.positions[0]).toMatchObject({
        removals: [{ name: MUSHROOMS, credit_cents: 50 }],
        credit_cents: 50,
        line_total_cents: 1200,
      });

      const history = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}/history`,
        headers: { cookie: a.session.cookie },
      });
      expect(history.statusCode).toBe(200);
      const { entries } = OrderHistoryResponseSchema.parse(history.json());
      expect(entries[0]).toMatchObject({
        type: 'order.created',
        removed_ingredients: [MUSHROOMS],
      });
      expect(history.body).not.toContain(SECRET_NAME);
    } finally {
      await app.close();
    }
  });

  it('breaks loudly on a frozen line that does not add up, and names no amount', async () => {
    const app = buildApp({ deps: clockAt(TUESDAY_NOON_BERLIN) });
    try {
      const created = await app.inject(
        createRequest(a, [position(a, { removed_ingredient_ids: [a.mushrooms] })]),
      );
      expect(created.statusCode).toBe(201);
      const { order_id: orderId } = created.json<{ order_id: string }>();
      await runAsTenant(migrator, a.tenantId, () =>
        migrator.query(`update order_items set line_total_cents = 424242 where order_id = $1`, [
          orderId,
        ]),
      );

      const detail = await app.inject({
        method: 'GET',
        url: `/api/orders/${orderId}`,
        headers: { cookie: a.session.cookie },
      });
      expect(detail.statusCode).toBe(500);
      expect(searchableFor(detail.body, '424242')).not.toContain('424242');
    } finally {
      await app.close();
    }
  });

  it('answers 400 when a client sends an amount with a position', async () => {
    const items = [position(a, { removed_ingredient_ids: [a.mushrooms], credit_cents: 9000 })];
    const { app, response } = preview(a, items);
    try {
      expect((await response).statusCode).toBe(400);
      expect((await app.inject(createRequest(a, items))).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it('answers 400 for the same ingredient twice', async () => {
    const items = [position(a, { removed_ingredient_ids: [a.mushrooms, a.mushrooms] })];
    const { app, response } = preview(a, items);
    try {
      expect((await response).statusCode).toBe(400);
    } finally {
      await app.close();
    }
  });

  it.each([
    ['of another tenant', () => b.mushrooms],
    ['of another dish', () => a.otherDishIngredient],
  ])('rejects an ingredient %s as not_found, in the preview and when creating', async (_n, id) => {
    const items = [position(a, { removed_ingredient_ids: [id()] })];
    const { app, response } = preview(a, items);
    try {
      const res = await response;
      expect(res.statusCode).toBe(200);
      const parsed = OrderPreviewResponseSchema.parse(res.json());
      expect(parsed.verdict).toEqual({ ok: false, error: 'not_found' });
      expect(res.body).not.toContain('Champignons');

      const created = await app.inject(createRequest(a, items));
      expect(created.statusCode).toBe(404);
      expect(created.json()).toMatchObject({ error: 'not_found' });
    } finally {
      await app.close();
    }
  });
});

describe('ingredients on GET /api/menu', () => {
  let migrator: DbClient;
  let a: MenuFixture;
  let b: MenuFixture;
  let ingredientA: string;
  let ingredientB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedMenuFixture(migrator, 'Zutaten A');
    b = await seedMenuFixture(migrator, 'Zutaten B');
    ingredientA = await seedIngredient(migrator, a.tenantId, a.margherita, {
      name: MUSHROOMS,
      creditCents: 50,
    });
    ingredientB = await seedIngredient(migrator, b.tenantId, b.margherita, {
      name: MUSHROOMS,
      creditCents: 70,
    });
    // Das Extra zeigt, dass Zutat und Extra unabhängig gepflegt sind (ADR 0049 Punkt 1).
    const sameName = await seedOption(migrator, a.tenantId, a.margherita, { name: MUSHROOMS });
    await seedOptionVariantPrice(migrator, a.tenantId, {
      itemId: a.margherita,
      optionId: sameName,
      variantId: a.small,
      surchargeCents: 500,
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists the own ingredients in the schema form, never those of another tenant', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'GET',
        url: '/api/menu',
        headers: { cookie: a.session.cookie },
      });
      expect(res.statusCode).toBe(200);
      const menu = OrderingMenuSchema.parse(res.json());
      const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === a.margherita);
      expect(item?.ingredients).toEqual([{ id: ingredientA, name: MUSHROOMS, credit_cents: 50 }]);
      expect(res.body).not.toContain(ingredientB);
    } finally {
      await app.close();
    }
  });

  it('leaves a badly kept ingredient out and warns once with ids, never its values', async () => {
    const broken = await seedMenuFixture(migrator, 'Zutaten kaputt');
    const unnamed = await seedIngredient(migrator, broken.tenantId, broken.margherita, {
      name: '',
      creditCents: 424242,
    });
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      for (let i = 0; i < 2; i += 1) {
        const res = await app.inject({
          method: 'GET',
          url: '/api/menu',
          headers: { cookie: broken.session.cookie },
        });
        expect(res.statusCode).toBe(200);
        const menu = OrderingMenuSchema.parse(res.json());
        expect(menu.incomplete).toContainEqual({
          item_id: broken.margherita,
          ingredient_id: unnamed,
          problem: 'invalid_ingredient',
        });
        expect(searchableFor(res.body, '424242')).not.toContain('424242');
      }
    } finally {
      await app.close();
    }
    const skipped = lines
      .map((line): unknown => JSON.parse(line))
      .filter(
        (entry) =>
          typeof entry === 'object' &&
          entry !== null &&
          'msg' in entry &&
          entry.msg === 'menu: ingredient skipped',
      );
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({
      tenant_id: broken.tenantId,
      item_id: broken.margherita,
      ingredient_id: unnamed,
      problem: 'invalid_ingredient',
    });
    const log = lines
      .map((line) => line.replace(/"time":\d+,?/, '').replace(/"responseTime":[\d.e+-]+,?/, ''))
      .join('\n');
    expect(searchableFor(log, '424242')).not.toContain('424242');
  });
});
