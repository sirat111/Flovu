import { amendOrder, createOrder, previewAmendment } from '@fluvo/core';
import type { CreateOrderResult, OrderPreviewResponse } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  type OrderableItem,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Die Vorschau beim Aendern rechnet uebernommene Positionen genauso wie das Speichern: aus der eingefrorenen
// Zeile, nicht aus der Karte (ADR 0022). Sonst nennte die Annahme am Telefon eine andere Summe, als gespeichert
// wird. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000137';

describe('previewAmendment', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    ({ categoryId } = await seedMenuTree(migrator, tenant.id));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function dish(priceCents: number): Promise<OrderableItem> {
    return seedOrderableItem(migrator, tenant.id, categoryId, {
      name: `Gericht ${randomUUID()} (erfunden)`,
      priceCents,
    });
  }

  function full(item: OrderableItem, quantity: number) {
    return { item_id: item.itemId, variant_id: item.variantId, quantity };
  }

  async function order(item: OrderableItem, quantity: number): Promise<string> {
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `preview-carry-${randomUUID()}`,
          items: [full(item, quantity)],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);
    return created.order_id;
  }

  async function onMenu(sqlText: string, values: readonly unknown[]): Promise<void> {
    await runAsTenant(migrator, tenant.id, () => migrator.query(sqlText, [...values]));
  }

  async function totalOf(orderId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ total_cents: number }>(
        `select total_cents from orders where id = $1`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return row.total_cents;
    });
  }

  function preview(
    orderId: string,
    items: readonly ReturnType<typeof full>[],
    carried: readonly { item_index: number; from_position_no: number }[],
    expectedRevision = 1,
  ) {
    return withTenant(tenant.id, (tx) =>
      previewAmendment(
        tx,
        { order_type: 'pickup', items },
        { order_id: orderId, expected_revision: expectedRevision, carried },
        TUESDAY_NOON_BERLIN,
      ),
    );
  }

  function answerOf(result: Awaited<ReturnType<typeof preview>>): OrderPreviewResponse {
    if (!result.ok) throw new Error(`Vorschau abgelehnt: ${result.error}`);
    return result.preview;
  }

  it('preview and save name the same total for carried and new positions together', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order(pizza, 2);
    await onMenu(`update menu_item_variants set price_cents = 1100 where id = $1`, [
      pizza.variantId,
    ]);
    await onMenu(`update menu_items set available = false where id = $1`, [pizza.itemId]);

    const answer = answerOf(
      await preview(
        orderId,
        [full(pizza, 2), full(drink, 1)],
        [{ item_index: 0, from_position_no: 1 }],
      ),
    );
    const saved = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `preview-carry-op-${randomUUID()}`,
          expected_revision: 1,
          items: [{ from_position_no: 1, quantity: 2 }, full(drink, 1)],
        },
        deps,
      ),
    );

    expect(answer.verdict).toEqual({ ok: true });
    expect(answer.quote.charge).toMatchObject({ computed_total_cents: 2050 });
    expect(saved).toMatchObject({ ok: true, revision: 2 });
    expect(await totalOf(orderId)).toBe(2050);
  });

  it('shows the carried line with its frozen amounts, the new one with the current price', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order(pizza, 2);
    await onMenu(`update menu_item_variants set price_cents = 1100 where id = $1`, [
      pizza.variantId,
    ]);

    const { quote } = answerOf(
      await preview(
        orderId,
        [full(pizza, 2), full(drink, 1)],
        [{ item_index: 0, from_position_no: 1 }],
      ),
    );

    if (!quote.goods.ok) throw new Error('Waren abgelehnt');
    expect(quote.goods.lines).toMatchObject([
      { quantity: 2, unit_price_cents: 900, piece_total_cents: 900, line_total_cents: 1800 },
      { quantity: 1, unit_price_cents: 250, line_total_cents: 250 },
    ]);
    expect(quote.goods.item_totals).toEqual([
      { item_id: pizza.itemId, total_cents: 1800 },
      { item_id: drink.itemId, total_cents: 250 },
    ]);
    expect(quote.goods.subtotal_cents).toBe(2050);
  });

  it('a position that is not carried is still rejected while its dish is sold out', async () => {
    const pizza = await dish(900);
    const orderId = await order(pizza, 1);
    await onMenu(`update menu_items set available = false where id = $1`, [pizza.itemId]);

    const answer = answerOf(
      await preview(
        orderId,
        [full(pizza, 1), full(pizza, 1)],
        [{ item_index: 0, from_position_no: 1 }],
      ),
    );

    expect(answer.quote.goods).toEqual({ ok: false, error: 'item_unavailable', item_index: 1 });
    expect(answer.verdict).toEqual({ ok: false, error: 'item_unavailable' });
  });

  it('without a carried position the answer equals the plain rejection', async () => {
    const pizza = await dish(900);
    const orderId = await order(pizza, 1);
    await onMenu(`update menu_items set available = false where id = $1`, [pizza.itemId]);

    const answer = answerOf(await preview(orderId, [full(pizza, 1)], []));

    expect(answer.quote.goods).toEqual({ ok: false, error: 'item_unavailable', item_index: 0 });
  });

  it('an outdated revision is answered as revision_changed', async () => {
    const pizza = await dish(900);
    const orderId = await order(pizza, 1);

    const result = await preview(
      orderId,
      [full(pizza, 1)],
      [{ item_index: 0, from_position_no: 1 }],
      2,
    );

    expect(result).toEqual({ ok: false, error: 'revision_changed' });
  });

  it('a position the revision does not have is answered as invalid_input', async () => {
    const pizza = await dish(900);
    const orderId = await order(pizza, 1);

    const result = await preview(
      orderId,
      [full(pizza, 1)],
      [{ item_index: 0, from_position_no: 4 }],
    );

    expect(result).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('the same position carried twice is answered as invalid_input: a frozen line counts once', async () => {
    const pizza = await dish(900);
    const orderId = await order(pizza, 1);

    const result = await preview(
      orderId,
      [full(pizza, 1), full(pizza, 1)],
      [
        { item_index: 0, from_position_no: 1 },
        { item_index: 1, from_position_no: 1 },
      ],
    );

    expect(result).toEqual({ ok: false, error: 'invalid_input' });
  });

  it('an unknown order is answered as not_found', async () => {
    const pizza = await dish(900);

    const result = await preview(
      randomUUID(),
      [full(pizza, 1)],
      [{ item_index: 0, from_position_no: 1 }],
    );

    expect(result).toEqual({ ok: false, error: 'not_found' });
  });
});
