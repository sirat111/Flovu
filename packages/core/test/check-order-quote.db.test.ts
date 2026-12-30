import { checkMenuItem, checkOrderQuote, previewOrder, type OrderPreview } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedChoice,
  runAsTenant,
  seedCategory,
  seedChoiceGroup,
  seedDeliveryZone,
  seedIngredient,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import type { OrderQuoteCheck, OrderQuoteDraft } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  orderTableCounts,
  POSTAL,
  seedQuoteFixture,
  TUESDAY_BEFORE_OPEN_BERLIN,
  ZONE_CENTRE_NAME,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Angebot rechnen fuer eine KI: dieselbe Summe und dasselbe Urteil wie die Vorschau der Annahme mit dem Akteur
// `voice`, beides in derselben Datenbank gerechnet. Eine abgelehnte Position kommt mit ihrer Stelle zurueck.
// Als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht. Erfundene Daten.

const POSTAL_SHARED = '99904';
const SHARED_NORTH = 'Angebotsviertel-Nord (erfunden)';
const TWIN_BRIDGE = 'Angebotsbrücke (erfunden)';
const SHARED_SOUTH = 'Angebotsviertel-Süd (erfunden)';

let migrator: DbClient;
let withChoice: OrderableItem & {
  readonly groupId: string;
  readonly first: string;
  readonly second: string;
};
let f: QuoteFixture;
// Zutat der Pizza mit Ausgleich und ein Extra am Gericht mit Pflichtwahl.
let pizzaOlives: string;
let bowlExtra: string;

function one(item: { itemId: string; variantId: string }, quantity = 1) {
  return { item_id: item.itemId, variant_id: item.variantId, quantity };
}

async function both(
  args: OrderQuoteDraft & { readonly requested_time?: undefined },
  now: Date = TUESDAY_NOON_BERLIN,
): Promise<{ readonly check: OrderQuoteCheck; readonly preview: OrderPreview }> {
  const check = await withTenant(f.tenantId, (tx) => checkOrderQuote(tx, args, { now }));
  const preview = await withTenant(f.tenantId, (tx) =>
    previewOrder(tx, args, now, { actor: 'voice' }),
  );
  return { check, preview };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  f = await seedQuoteFixture(migrator, 'Angebotsprüfung');
  const dish = await seedOrderableItem(migrator, f.tenantId, f.categoryId, {
    name: 'Bowl nach Wahl (erfunden)',
    priceCents: 1100,
  });
  const groupId = await seedChoiceGroup(migrator, f.tenantId, dish.itemId, { name: 'Basis' });
  const first = await seedChoice(migrator, f.tenantId, {
    itemId: dish.itemId,
    groupId,
    name: 'Reis',
    sortOrder: 0,
  });
  const second = await seedChoice(migrator, f.tenantId, {
    itemId: dish.itemId,
    groupId,
    name: 'Quinoa',
    sortOrder: 1,
  });
  withChoice = { ...dish, groupId, first, second };
  pizzaOlives = await seedIngredient(migrator, f.tenantId, f.pizza.itemId, {
    name: 'Oliven (erfunden)',
    creditCents: 40,
  });
  bowlExtra = await seedOption(migrator, f.tenantId, dish.itemId, { name: 'Avocado (erfunden)' });
  await seedOptionVariantPrice(migrator, f.tenantId, {
    itemId: dish.itemId,
    optionId: bowlExtra,
    variantId: dish.variantId,
    surchargeCents: 200,
  });
  // Zwei Zonen auf einer PLZ: ohne Ortsteil ist die Zone nicht bestimmt.
  // Zwei Zonen gleichen Namens (nur die Unicode-Form unterscheidet sich) neben zwei anderen.
  for (const name of [TWIN_BRIDGE, TWIN_BRIDGE.normalize('NFD'), SHARED_NORTH, SHARED_SOUTH]) {
    await seedDeliveryZone(migrator, f.tenantId, {
      name,
      postalCode: POSTAL_SHARED,
      deliveryFeeCents: 300,
      minOrderCents: 0,
    });
  }
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('checkOrderQuote: same total as the preview', () => {
  it('names the total with delivery fee of an accepted delivery', async () => {
    const { check, preview } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2), one(f.drink, 3)],
      delivery_address: { postal_code: POSTAL.centre, city_district: ZONE_CENTRE_NAME },
    });
    expect(preview.verdict).toEqual({ ok: true });
    if (preview.quote.charge === null || !preview.quote.goods.ok) throw new Error('no charge');
    expect(check).toEqual({
      outcome: 'ok',
      next_step: 'proceed',
      order_type: 'delivery',
      lines: [
        {
          item_index: 0,
          item_name: 'Pizza Testfall (erfunden)',
          variant_name: 'gross',
          quantity: 2,
          line_total_cents: preview.quote.goods.lines[0]?.line_total_cents,
        },
        {
          item_index: 1,
          item_name: 'Limonade (erfunden)',
          variant_name: preview.quote.goods.lines[1]?.variant_name,
          quantity: 3,
          line_total_cents: preview.quote.goods.lines[1]?.line_total_cents,
        },
      ],
      subtotal_cents: preview.quote.goods.subtotal_cents,
      delivery_fee_cents: 250,
      total_cents: preview.quote.charge.computed_total_cents,
    });
  });

  it('names the total without a fee for pickup', async () => {
    const { check, preview } = await both({ order_type: 'pickup', items: [one(f.small, 2)] });
    expect(preview.verdict).toEqual({ ok: true });
    if (preview.quote.charge === null) throw new Error('no charge');
    expect(check).toMatchObject({
      outcome: 'ok',
      next_step: 'proceed',
      order_type: 'pickup',
      delivery_fee_cents: null,
      total_cents: preview.quote.charge.computed_total_cents,
    });
  });
});

describe('checkOrderQuote: same verdict as the preview', () => {
  it('says closed with the next opening when the restaurant is closed', async () => {
    const { check, preview } = await both(
      { order_type: 'pickup', items: [one(f.pizza)] },
      TUESDAY_BEFORE_OPEN_BERLIN,
    );
    expect(preview.verdict).toEqual({ ok: false, error: 'closed' });
    if (preview.quote.open) throw new Error('expected closed');
    expect(check).toEqual({
      outcome: 'closed',
      next_step: 'inform_closed',
      reopens_at: preview.quote.reopens_at,
      timezone: 'Europe/Berlin',
    });
  });

  it('names the shortfall below the minimum order of the zone', async () => {
    const { check, preview } = await both({
      order_type: 'delivery',
      items: [one(f.small)],
      delivery_address: { postal_code: POSTAL.centre },
    });
    expect(preview.verdict).toEqual({ ok: false, error: 'below_minimum_order' });
    expect(check).toEqual({
      outcome: 'below_minimum_order',
      next_step: 'offer_alternative',
      subtotal_cents: 795,
      min_order_cents: 1500,
      shortfall_cents: 705,
    });
  });

  it('says outside the delivery area for a postal code without a zone', async () => {
    const { check, preview } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: { postal_code: POSTAL.outside },
    });
    expect(preview.verdict).toEqual({ ok: false, error: 'outside_delivery_area' });
    expect(check).toEqual({ outcome: 'outside_area', next_step: 'offer_alternative' });
  });

  it('hands over to a person when the zone is not fully set up, like the address check', async () => {
    const { check, preview } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: { postal_code: POSTAL.noFee },
    });
    expect(preview.verdict).toEqual({ ok: false, error: 'delivery_unavailable' });
    expect(check).toEqual({
      outcome: 'zone_unavailable',
      next_step: 'hand_to_human',
      reason: 'zone_incomplete',
    });
  });

  it('asks for the district when several zones share the postal code', async () => {
    const { check, preview } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: { postal_code: POSTAL_SHARED },
    });
    expect(preview.verdict).toEqual({ ok: false, error: 'outside_delivery_area' });
    expect(check.outcome).toBe('ambiguous');
    if (check.outcome !== 'ambiguous') return;
    expect(check.next_step).toBe('ask_district');
    expect(check).not.toHaveProperty('reason');
    expect(new Set(check.candidates)).toEqual(
      new Set([
        { postal_code: POSTAL_SHARED, city_district: SHARED_NORTH },
        { postal_code: POSTAL_SHARED, city_district: SHARED_SOUTH },
      ]),
    );
    const chosen = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: { postal_code: POSTAL_SHARED, city_district: SHARED_NORTH },
    });
    expect(chosen.check).toMatchObject({ outcome: 'ok', delivery_fee_cents: 300 });
  });

  it('returns a rejected position with its index', async () => {
    const { check, preview } = await both({
      order_type: 'pickup',
      items: [one(f.pizza), one(f.soldOut)],
    });
    expect(preview.verdict).toEqual({ ok: false, error: 'item_unavailable' });
    expect(preview.quote.goods).toMatchObject({ ok: false, item_index: 1 });
    expect(check).toEqual({
      outcome: 'item_rejected',
      next_step: 'offer_alternative',
      error: 'item_unavailable',
      item_index: 1,
      item_name: 'Ausverkauft (erfunden)',
    });
  });

  // Der Gast hat das Gericht mit der Kategorie bestaetigt; ohne sie wuesste er nicht, welches fehlt.
  it('names a sold-out dish with its category when another one has the same name', async () => {
    const dish = 'Rustica (erfunden)';
    const menuId = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ id: string }>('select id from menus');
      return res.rows[0]?.id ?? '';
    });
    const [trays, salads] = [
      await seedCategory(migrator, f.tenantId, menuId, { name: 'Bleche', sortOrder: 8 }),
      await seedCategory(migrator, f.tenantId, menuId, { name: 'Salate', sortOrder: 9 }),
    ];
    const gone = await seedOrderableItem(migrator, f.tenantId, trays, {
      name: dish,
      available: false,
    });
    await seedOrderableItem(migrator, f.tenantId, salads, { name: dish });

    const { check } = await both({ order_type: 'pickup', items: [one(gone)] });

    expect(check).toMatchObject({ outcome: 'item_rejected', error: 'item_unavailable' });
    expect(check).toMatchObject({ item_name: expect.stringMatching(/Blech.*Rustica/) });
  });

  it('hands over to a person for a district that fits twins', async () => {
    const { check } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: { postal_code: POSTAL_SHARED, city_district: TWIN_BRIDGE },
    });
    expect(check).toEqual({
      outcome: 'zone_unavailable',
      next_step: 'hand_to_human',
      reason: 'name_not_unique',
    });
  });

  // FA-01 7b: einmal nachfragen und die Orte nennen, wie die Adresspruefung; wie oft, zaehlt das Gespraech.
  it('asks for the district for a district that fits no zone, and says it is unknown', async () => {
    const { check } = await both({
      order_type: 'delivery',
      items: [one(f.pizza, 2)],
      delivery_address: {
        postal_code: POSTAL_SHARED,
        city_district: 'Gibtsnichtviertel (erfunden)',
      },
    });
    expect(check).toMatchObject({
      outcome: 'ambiguous',
      next_step: 'ask_district',
      reason: 'district_unknown',
    });
    if (check.outcome !== 'ambiguous') return;
    expect(new Set(check.candidates)).toEqual(
      new Set([
        { postal_code: POSTAL_SHARED, city_district: SHARED_NORTH },
        { postal_code: POSTAL_SHARED, city_district: SHARED_SOUTH },
      ]),
    );
  });

  it('asks for a missing choice with the IDs to answer with', async () => {
    const { check } = await both({ order_type: 'pickup', items: [one(withChoice)] });
    expect(check).toEqual({
      outcome: 'item_rejected',
      next_step: 'ask_choice',
      error: 'choice_missing',
      item_index: 0,
      groups: [
        {
          group_id: withChoice.groupId,
          name: 'Basis',
          choices: [
            { choice_id: withChoice.first, name: 'Reis' },
            { choice_id: withChoice.second, name: 'Quinoa' },
          ],
        },
      ],
    });
    const answered = await both({
      order_type: 'pickup',
      items: [{ ...one(withChoice), choice_ids: [withChoice.second] }],
    });
    expect(answered.check).toMatchObject({ outcome: 'ok', total_cents: 1100 });
  });

  it('hands over to a person for a part ID of another item, the same as the item check', async () => {
    const foreignSize = { itemId: f.pizza.itemId, variantId: f.drink.variantId };
    const { check } = await both({ order_type: 'pickup', items: [one(f.drink), one(foreignSize)] });
    expect(check).toEqual({
      outcome: 'part_not_on_item',
      next_step: 'hand_to_human',
      item_index: 1,
    });
    const item = await withTenant(f.tenantId, (tx) =>
      checkMenuItem(
        tx,
        { item_id: foreignSize.itemId, variant_id: foreignSize.variantId },
        { now: TUESDAY_NOON_BERLIN },
      ),
    );
    expect(item).toEqual({ outcome: 'part_not_on_item', next_step: 'hand_to_human' });

    const foreignChoice = await both({
      order_type: 'pickup',
      items: [{ ...one(withChoice), choice_ids: ['00000000-0000-4000-8000-000000000000'] }],
    });
    expect(foreignChoice.check).toEqual({
      outcome: 'part_not_on_item',
      next_step: 'hand_to_human',
      item_index: 0,
    });
  });

  it('puts a foreign part ID before a switched-off item, in both checks', async () => {
    const foreignChoice = '00000000-0000-4000-8000-000000000000';
    const cases = [
      { variant_id: f.drink.variantId },
      { variant_id: f.soldOut.variantId, choice_ids: [foreignChoice] },
    ];
    for (const parts of cases) {
      const position = { item_id: f.soldOut.itemId, quantity: 1, ...parts };
      const { check } = await both({ order_type: 'pickup', items: [position] });
      expect(check, JSON.stringify(parts)).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
        item_index: 0,
      });
      const item = await withTenant(f.tenantId, (tx) =>
        checkMenuItem(tx, { item_id: f.soldOut.itemId, ...parts }, { now: TUESDAY_NOON_BERLIN }),
      );
      expect(item, JSON.stringify(parts)).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
      });
    }
  });

  it('asks for the postal code when a delivery has no address yet', async () => {
    const { check, preview } = await both({ order_type: 'delivery', items: [one(f.pizza, 2)] });
    expect(preview.verdict).toEqual({ ok: false, incomplete: 'delivery_place_missing' });
    expect(check).toEqual({ outcome: 'address_missing', next_step: 'ask_postal_code' });
  });

  it('hands over to a person when a limit of the order is exceeded', async () => {
    const { check, preview } = await both({ order_type: 'pickup', items: [one(f.overUnit)] });
    expect(preview.verdict).toEqual({ ok: false, error: 'invalid_input' });
    expect(check).toEqual({
      outcome: 'rejected',
      next_step: 'hand_to_human',
      error: 'invalid_input',
    });
  });
});

describe('checkOrderQuote: extras and removed ingredients', () => {
  it('names the total with extras and removed ingredients, the same as the preview', async () => {
    const { basil, onion } = f.pizzaOptions;
    const { check, preview } = await both({
      order_type: 'pickup',
      items: [
        { ...one(f.pizza, 2), option_ids: [basil, onion], removed_ingredient_ids: [pizzaOlives] },
      ],
    });
    expect(preview.verdict).toEqual({ ok: true });
    if (preview.quote.charge === null) throw new Error('no charge');
    // Zwei Pizzen zu 1200 mit Basilikum 50 und Zwiebeln 150, ohne Oliven 40.
    expect(check).toMatchObject({
      outcome: 'ok',
      lines: [{ item_index: 0, quantity: 2, line_total_cents: 2 * (1200 + 50 + 150 - 40) }],
      total_cents: preview.quote.charge.computed_total_cents,
    });
    expect(check).toMatchObject({ total_cents: 2720 });
  });

  it('hands over to a person for an extra or ingredient of another dish, before „not available“', async () => {
    for (const position of [
      { ...one(f.pizza), option_ids: [f.pricelessOption] },
      { ...one(f.pizza), removed_ingredient_ids: ['00000000-0000-4000-8000-000000000000'] },
      { ...one(f.drink), removed_ingredient_ids: [pizzaOlives] },
      { ...one(f.soldOut), option_ids: [f.pizzaOptions.basil] },
      { ...one(f.soldOut), removed_ingredient_ids: [pizzaOlives] },
    ]) {
      const { check } = await both({ order_type: 'pickup', items: [one(f.drink), position] });
      expect(check, JSON.stringify(position)).toEqual({
        outcome: 'part_not_on_item',
        next_step: 'hand_to_human',
        item_index: 1,
      });
    }
  });

  it('hands over to a person for an extra without a price for the size', async () => {
    const { check } = await both({
      order_type: 'pickup',
      items: [{ ...one(f.priceless), option_ids: [f.pricelessOption] }],
    });
    expect(check).toEqual({
      outcome: 'item_rejected',
      next_step: 'hand_to_human',
      error: 'price_missing',
      item_index: 0,
    });
  });

  it('asks for a missing choice first when the position also has an extra', async () => {
    const { check } = await both({
      order_type: 'pickup',
      items: [{ ...one(withChoice), option_ids: [bowlExtra] }],
    });
    expect(check).toMatchObject({
      outcome: 'item_rejected',
      next_step: 'ask_choice',
      error: 'choice_missing',
    });
    const answered = await both({
      order_type: 'pickup',
      items: [{ ...one(withChoice), choice_ids: [withChoice.first], option_ids: [bowlExtra] }],
    });
    expect(answered.check).toMatchObject({ outcome: 'ok', total_cents: 1300 });
  });
});

describe('checkOrderQuote: reads only', () => {
  it('writes no order, no event and no counter', async () => {
    const before = await orderTableCounts(migrator, f.tenantId);
    await withTenant(f.tenantId, (tx) =>
      checkOrderQuote(
        tx,
        {
          order_type: 'delivery',
          items: [one(f.pizza, 2)],
          delivery_address: { postal_code: POSTAL.centre },
        },
        { now: TUESDAY_NOON_BERLIN },
      ),
    );
    expect(await orderTableCounts(migrator, f.tenantId)).toEqual(before);
  });
});
