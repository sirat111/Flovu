import { amendOrder, createOrder } from '@fluvo/core';
import type { AmendOrderInput, AmendOrderResult, CreateOrderResult } from '@fluvo/schemas';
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
  seedItem,
  seedMenuTree,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  seedTenant,
  seedVariant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Beim Aendern bleiben unveraenderte Positionen eingefroren (ADR 0022): Ein Verweis uebernimmt die Zeile der
// gueltigen Fassung wortgleich, ohne die Karte zu lesen. Nur volle Positionen werden gegen die aktuelle Karte
// aufgeloest. Erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000136';

// Offene Fachfrage: Darf die Menge einer uebernommenen Position steigen, wenn ihr Gericht inzwischen „momentan aus“
// ist? Faellt die Entscheidung anders, aendert sich hier nur dieser eine Wert.
const RAISING_AN_UNAVAILABLE_DISH_IS_ALLOWED = false;

interface LineRow {
  readonly revision: number;
  readonly position_no: number;
  readonly item_name_snapshot: string;
  readonly item_number_snapshot: string | null;
  readonly variant_name_snapshot: string | null;
  readonly quantity: number;
  readonly unit_price_cents: number;
  readonly tax_rate: string;
  readonly tax_cents: number | null;
  readonly options_snapshot: unknown;
  readonly credit_cents: number;
  readonly line_total_cents: number;
}

type AmendItems = NonNullable<AmendOrderInput['items']>;

describe('amendOrder keeps untouched positions frozen', () => {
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

  // Jeder Fall bekommt eigene Gerichte mit eigenem Namen: Die Karte eines Falls stoert keinen anderen.
  function dish(priceCents: number): Promise<OrderableItem> {
    return seedOrderableItem(migrator, tenant.id, categoryId, {
      name: `Gericht ${randomUUID()} (erfunden)`,
      priceCents,
    });
  }

  async function order(items: readonly { item: OrderableItem; quantity: number }[]) {
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `carry-${randomUUID()}`,
          items: items.map(({ item, quantity }) => ({
            item_id: item.itemId,
            variant_id: item.variantId,
            quantity,
          })),
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);
    return created.order_id;
  }

  function amend(
    orderId: string,
    items: AmendItems,
    extra: Partial<Pick<AmendOrderInput, 'expected_revision' | 'idempotency_key'>> = {
      expected_revision: 1,
    },
  ): Promise<AmendOrderResult> {
    return withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `carry-op-${randomUUID()}`,
          items,
          ...extra,
        },
        deps,
      ),
    );
  }

  function full(item: OrderableItem, quantity: number) {
    return { item_id: item.itemId, variant_id: item.variantId, quantity };
  }

  async function asOwner<T>(run: () => Promise<T>): Promise<T> {
    return runAsTenant(migrator, tenant.id, run);
  }

  async function setUnavailable(item: OrderableItem): Promise<void> {
    await asOwner(() =>
      migrator.query(`update menu_items set available = false where id = $1`, [item.itemId]),
    );
  }

  async function archive(item: OrderableItem): Promise<void> {
    await asOwner(() =>
      migrator.query(`update menu_items set archived_at = now() where id = $1`, [item.itemId]),
    );
  }

  async function setPrice(item: OrderableItem, priceCents: number): Promise<void> {
    await asOwner(() =>
      migrator.query(`update menu_item_variants set price_cents = $2 where id = $1`, [
        item.variantId,
        priceCents,
      ]),
    );
  }

  async function lines(orderId: string, revision: number): Promise<readonly LineRow[]> {
    return asOwner(async () => {
      const res = await migrator.query<LineRow>(
        `select revision, position_no, item_name_snapshot, item_number_snapshot,
                variant_name_snapshot, quantity, unit_price_cents, tax_rate, tax_cents,
                options_snapshot, credit_cents, line_total_cents
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  async function head(orderId: string) {
    return asOwner(async () => {
      const res = await migrator.query<{
        current_revision: number;
        subtotal_cents: number;
        total_cents: number;
      }>(`select current_revision, subtotal_cents, total_cents from orders where id = $1`, [
        orderId,
      ]);
      const row = res.rows[0];
      if (row === undefined) throw new Error('Bestellung fehlt');
      return row;
    });
  }

  async function counts(orderId: string) {
    return asOwner(async () => {
      const res = await migrator.query<{ items: string; revisions: string; events: string }>(
        `select (select count(*) from order_items where order_id = $1)::text as items,
                (select count(*) from order_revisions where order_id = $1)::text as revisions,
                (select count(*) from order_events where order_id = $1)::text as events`,
        [orderId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('Zählung fehlt');
      return {
        items: Number(row.items),
        revisions: Number(row.revisions),
        events: Number(row.events),
      };
    });
  }

  // Was eine uebernommene Zeile traegt: alles ausser Fassung und Positionsnummer.
  function content(row: LineRow | undefined) {
    if (row === undefined) throw new Error('Zeile fehlt');
    const { revision: _revision, position_no: _positionNo, ...rest } = row;
    return rest;
  }

  it('a position can be added although a dish of the order is sold out by now', async () => {
    const soldOut = await dish(900);
    const extra = await dish(350);
    const orderId = await order([{ item: soldOut, quantity: 2 }]);
    await setUnavailable(soldOut);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 2 }, full(extra, 1)]);

    expect(result).toMatchObject({ ok: true, revision: 2, changed: true });
    const [before] = await lines(orderId, 1);
    const [kept, added] = await lines(orderId, 2);
    expect(content(kept)).toEqual(content(before));
    expect(added).toMatchObject({ position_no: 2, quantity: 1, unit_price_cents: 350 });
    expect(await head(orderId)).toMatchObject({ current_revision: 2, total_cents: 2150 });
  });

  it('a carried position keeps its price after the menu price changed; the total adds up', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([{ item: pizza, quantity: 2 }]);
    await setPrice(pizza, 1100);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 2 }, full(drink, 1)]);

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [kept] = await lines(orderId, 2);
    expect(kept).toMatchObject({ unit_price_cents: 900, line_total_cents: 1800 });
    // 2 × 900 uebernommen + 1 × 250 neu.
    expect(await head(orderId)).toMatchObject({ subtotal_cents: 2050, total_cents: 2050 });
  });

  it('a new position is priced from the current menu', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await setPrice(drink, 300);

    await amend(orderId, [{ from_position_no: 1, quantity: 1 }, full(drink, 2)]);

    const [, added] = await lines(orderId, 2);
    expect(added).toMatchObject({ unit_price_cents: 300, line_total_cents: 600 });
    expect(await head(orderId)).toMatchObject({ total_cents: 1500 });
  });

  it('a changed position sent in full is priced from the current menu', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await setPrice(pizza, 1100);

    const result = await amend(orderId, [full(pizza, 1)]);

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [changed] = await lines(orderId, 2);
    expect(changed).toMatchObject({ unit_price_cents: 1100, line_total_cents: 1100 });
  });

  it('a changed position sent in full is rejected while its dish is sold out', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await setUnavailable(pizza);
    const before = await counts(orderId);

    const result = await amend(orderId, [full(pizza, 1)]);

    expect(result).toEqual({ ok: false, error: 'item_unavailable' });
    expect(await counts(orderId)).toEqual(before);
  });

  it('a carried position goes through although its dish left the menu', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await archive(pizza);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 1 }, full(drink, 1)]);

    expect(result).toMatchObject({ ok: true, revision: 2 });
    expect(await head(orderId)).toMatchObject({ total_cents: 1150 });
  });

  it('a reference yields exactly the referenced line, in the place it is sent', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([
      { item: pizza, quantity: 1 },
      { item: drink, quantity: 3 },
    ]);
    await setPrice(pizza, 1100);
    await setPrice(drink, 100);

    await amend(orderId, [
      { from_position_no: 2, quantity: 3 },
      { from_position_no: 1, quantity: 1 },
    ]);

    const [oldPizza, oldDrink] = await lines(orderId, 1);
    const [first, second] = await lines(orderId, 2);
    expect(content(first)).toEqual(content(oldDrink));
    expect(content(second)).toEqual(content(oldPizza));
    expect([first?.position_no, second?.position_no]).toEqual([1, 2]);
  });

  it('extras of a carried position stay frozen with their surcharge', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: `Gericht ${randomUUID()} (erfunden)`,
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, { priceCents: 1000 });
    const optionId = await seedOption(migrator, tenant.id, itemId, { name: 'Käse (erfunden)' });
    await seedOptionVariantPrice(migrator, tenant.id, {
      itemId,
      optionId,
      variantId,
      surchargeCents: 150,
    });
    const created = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `carry-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2, option_ids: [optionId] }],
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error(`setup failed: ${created.error}`);
    await asOwner(() =>
      migrator.query(
        `update menu_option_variant_prices set surcharge_cents = 400 where option_id = $1`,
        [optionId],
      ),
    );

    await amend(created.order_id, [{ from_position_no: 1, quantity: 1 }]);

    const [kept] = await lines(created.order_id, 2);
    expect(kept).toMatchObject({
      quantity: 1,
      unit_price_cents: 1000,
      options_snapshot: [{ name: 'Käse (erfunden)', surcharge_cents: 150 }],
      line_total_cents: 1150,
    });
  });

  it('fewer of a carried position keeps the frozen piece price, also for a sold-out dish', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 3 }]);
    await setUnavailable(pizza);
    await setPrice(pizza, 1100);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 2 }]);

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [kept] = await lines(orderId, 2);
    // 19 % enthaltene Steuer auf 1800: 287.
    expect(kept).toMatchObject({
      quantity: 2,
      unit_price_cents: 900,
      line_total_cents: 1800,
      tax_cents: 287,
    });
  });

  it('more of a carried position costs the frozen piece price while the dish is available', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await setPrice(pizza, 1100);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 3 }]);

    expect(result).toMatchObject({ ok: true, revision: 2 });
    const [kept] = await lines(orderId, 2);
    expect(kept).toMatchObject({ quantity: 3, unit_price_cents: 900, line_total_cents: 2700 });
  });

  it('more of a carried position whose dish is sold out follows the open rule', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await setUnavailable(pizza);
    const before = await counts(orderId);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 2 }]);

    expect(result.ok).toBe(RAISING_AN_UNAVAILABLE_DISH_IS_ALLOWED);
    if (!result.ok) expect(result.error).toBe('item_unavailable');
    const after = await counts(orderId);
    expect(after.revisions - before.revisions).toBe(RAISING_AN_UNAVAILABLE_DISH_IS_ALLOWED ? 1 : 0);
    expect(after.events - before.events).toBe(RAISING_AN_UNAVAILABLE_DISH_IS_ALLOWED ? 1 : 0);
  });

  it('a reference to a position the revision does not have is rejected, nothing is written', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    const before = await counts(orderId);

    const result = await amend(orderId, [{ from_position_no: 2, quantity: 1 }]);

    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await counts(orderId)).toEqual(before);
    expect(await head(orderId)).toMatchObject({ current_revision: 1 });
  });

  it('a reference without the revision it rests on is rejected, nothing is written', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    const before = await counts(orderId);

    const result = await amend(orderId, [{ from_position_no: 1, quantity: 1 }], {});

    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await counts(orderId)).toEqual(before);
  });

  it('a reference into an outdated revision is rejected as revision_changed', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    await amend(orderId, [{ from_position_no: 1, quantity: 1 }, full(drink, 1)]);
    const before = await counts(orderId);

    // Position 2 gibt es nur in Fassung 2; die Eingabe beruht noch auf Fassung 1.
    const result = await amend(orderId, [{ from_position_no: 2, quantity: 1 }]);

    expect(result).toEqual({ ok: false, error: 'revision_changed' });
    expect(await counts(orderId)).toEqual(before);
  });

  it('the note of a carried position is the one sent with the reference', async () => {
    const pizza = await dish(900);
    const orderId = await order([{ item: pizza, quantity: 1 }]);

    await amend(orderId, [{ from_position_no: 1, quantity: 1, note: 'gut durch' }]);

    const notes = await asOwner(async () => {
      const res = await migrator.query<{ position_no: number; note: string }>(
        `select position_no, note from order_item_notes where order_id = $1 and revision = 2`,
        [orderId],
      );
      return res.rows;
    });
    expect(notes).toEqual([{ position_no: 1, note: 'gut durch' }]);
  });

  it('the same key again changes nothing and answers changed:false', async () => {
    const pizza = await dish(900);
    const drink = await dish(250);
    const orderId = await order([{ item: pizza, quantity: 1 }]);
    const key = `carry-replay-${randomUUID()}`;
    const items: AmendItems = [{ from_position_no: 1, quantity: 1 }, full(drink, 1)];
    const first = await amend(orderId, items, { expected_revision: 1, idempotency_key: key });
    const before = await counts(orderId);

    const again = await amend(orderId, items, { expected_revision: 1, idempotency_key: key });

    expect(first).toMatchObject({ ok: true, revision: 2, changed: true, warnings: [] });
    expect(again).toMatchObject({ ok: true, revision: 2, changed: false, warnings: [] });
    expect(await counts(orderId)).toEqual(before);
  });
});
