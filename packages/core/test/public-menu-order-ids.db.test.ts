import { createOrder, readPublicMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedDeliveryZone,
  seedItem,
  seedMenu,
  seedOpeningHours,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput, CreateOrderResult } from '@fluvo/schemas';
import type { PublicMenu, PublicMenuItem } from '@fluvo/schemas/site';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Die oeffentliche Karte traegt die Kennungen, die eine Bestellung braucht (ADR 0081 Punkt 4): Mit Gericht, Groesse,
// Extra und Wahl aus der Karte und einem Liefergebiet aus `delivery_areas` nimmt derselbe `createOrder` wie fuer
// Telefon und Hand eine Website-Bestellung an (Regel 3). Die erwartete Summe wird allein aus den Preisen der Karte
// gerechnet; der Kern rechnet sie neu und muss auf denselben Betrag kommen (`expected_total_cents`, ADR 0070).
// Gegen echtes PostgreSQL als Laufzeitrolle. Erfundene Namen, Adressen und Rufnummern.

const NOW = TUESDAY_NOON_BERLIN;
const deps = fixedDeps(NOW);
const PHONE = '+49 30 23125 482';
const DISH = 'Calzone Probelauf (erfunden)';
const AREA = 'Testviertel-West (erfunden)';

type Seeded = {
  readonly tenantId: string;
  readonly calzone: string;
  readonly small: string;
  readonly large: string;
  readonly cheese: string;
  readonly dough: string;
  readonly thick: string;
  readonly zone: string;
};

async function seedShop(migrator: DbClient): Promise<Seeded> {
  const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Website-Karte (erfunden)' });
  const t = tenant.id;
  // Dienstag 11:00 bis 22:00: Zur Uhr der Tests ist geoeffnet.
  await seedOpeningHours(migrator, t, { weekday: 2, openTime: '11:00', closeTime: '22:00' });
  const menuId = await seedMenu(migrator, t);
  const category = await seedCategory(migrator, t, menuId, { name: 'Calzone (erfunden)' });
  const calzone = await seedItem(migrator, t, category, { name: DISH });
  const small = await seedVariant(migrator, t, calzone, {
    name: 'klein',
    priceCents: 750,
    sortOrder: 0,
  });
  const large = await seedVariant(migrator, t, calzone, {
    name: 'groß',
    priceCents: 1050,
    sortOrder: 1,
  });
  const cheese = await seedOption(migrator, t, calzone, { name: 'Extra Testkäse (erfunden)' });
  for (const [variantId, cents] of [
    [small, 100],
    [large, 150],
  ] as const) {
    await seedOptionVariantPrice(migrator, t, {
      itemId: calzone,
      optionId: cheese,
      variantId,
      surchargeCents: cents,
    });
  }
  const dough = await seedChoiceGroup(migrator, t, calzone, { name: 'Teig (erfunden)' });
  await seedChoice(migrator, t, {
    itemId: calzone,
    groupId: dough,
    name: 'dünn (erfunden)',
    sortOrder: 0,
  });
  const thick = await seedChoice(migrator, t, {
    itemId: calzone,
    groupId: dough,
    name: 'dick (erfunden)',
    surchargeCents: 50,
    sortOrder: 1,
  });
  const zone = await seedDeliveryZone(migrator, t, {
    name: AREA,
    postalCode: '99931',
    deliveryFeeCents: 300,
    minOrderCents: 1500,
  });
  return { tenantId: t, calzone, small, large, cheese, dough, thick, zone };
}

function found<T>(value: T | undefined, what: string): T {
  if (value === undefined) throw new Error(`test: ${what} not on the public menu`);
  return value;
}

// Was der Gast waehlt, nur aus der oeffentlichen Karte: groß, mit Extra Testkaese, Teig dick.
function choiceFrom(menu: PublicMenu) {
  const dish: PublicMenuItem = found(
    menu.categories.flatMap((c) => c.items).find((i) => i.name === DISH),
    'dish',
  );
  const size = found(
    dish.variants.find((v) => v.name === 'groß'),
    'size',
  );
  const extra = found(
    dish.options.find((o) => o.name === 'Extra Testkäse (erfunden)'),
    'extra',
  );
  const group = found(
    dish.choice_groups.find((g) => g.name === 'Teig (erfunden)'),
    'group',
  );
  const choice = found(
    group.choices.find((c) => c.name === 'dick (erfunden)'),
    'choice',
  );
  const surcharge = found(
    extra.surcharges.find((s) => s.variant_id === size.id),
    'surcharge of the extra for this size',
  );
  return {
    dish,
    size,
    extra,
    group,
    choice,
    // Warenwert einer Position, allein aus den Preisen der Karte.
    unitCents: size.price_cents + surcharge.surcharge_cents + choice.surcharge_cents,
  };
}

type OrderRow = {
  channel: string;
  order_type: string;
  delivery_zone_id: string | null;
  delivery_fee_cents: string | number | null;
  subtotal_cents: string | number;
  total_cents: string | number;
};

describe('public menu ids lead to an order from the website', () => {
  let migrator: DbClient;
  let shop: Seeded;

  beforeAll(async () => {
    migrator = await connectMigrator();
    shop = await seedShop(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function publicMenu(): Promise<PublicMenu> {
    return withTenant(shop.tenantId, (tx) => readPublicMenu(tx, { now: NOW }));
  }

  async function orderRow(orderId: string): Promise<OrderRow | undefined> {
    return runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<OrderRow>(
        `select channel, order_type, delivery_zone_id, delivery_fee_cents, subtotal_cents, total_cents
           from orders where id = $1`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  function websiteOrder(
    picked: ReturnType<typeof choiceFrom>,
    quantity: number,
  ): Pick<CreateOrderInput, 'channel' | 'actor' | 'idempotency_key' | 'items' | 'contact_phone'> {
    return {
      channel: 'website',
      actor: 'website',
      idempotency_key: `website-${randomUUID()}`,
      items: [
        {
          item_id: picked.dish.id,
          variant_id: picked.size.id,
          quantity,
          option_ids: [picked.extra.id],
          choice_ids: [picked.choice.id],
        },
      ],
      contact_phone: PHONE,
    };
  }

  it('names the dish, size, extra, group and choice by the ids the order desk uses', async () => {
    const picked = choiceFrom(await publicMenu());
    expect({
      dish: picked.dish.id,
      size: picked.size.id,
      extra: picked.extra.id,
      group: picked.group.id,
      choice: picked.choice.id,
    }).toEqual({
      dish: shop.calzone,
      size: shop.large,
      extra: shop.cheese,
      group: shop.dough,
      choice: shop.thick,
    });
  });

  it('accepts a pickup order built from the public menu, at the total the menu shows', async () => {
    const picked = choiceFrom(await publicMenu());
    // 2 × (1050 groß + 150 Extra bei groß + 50 dick): Die Karte rechnet auf den gepflegten Preis.
    const expectedGoods = 2 * picked.unitCents;
    expect(expectedGoods).toBe(2500);

    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...websiteOrder(picked, 2),
          order_type: 'pickup',
          expected_total_cents: expectedGoods,
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) return;
    const row = await orderRow(result.order_id);
    expect(row).toMatchObject({ channel: 'website', order_type: 'pickup', delivery_zone_id: null });
    expect(Number(row?.subtotal_cents)).toBe(expectedGoods);
    expect(Number(row?.total_cents)).toBe(expectedGoods);
  });

  it('accepts a delivery into an area of the public menu, with the fee and total the menu shows', async () => {
    const menu = await publicMenu();
    expect(menu.delivery_areas).toEqual([
      { name: AREA, postal_code: '99931', delivery_fee_cents: 300, min_order_cents: 1500 },
    ]);
    const area = found(
      menu.delivery_areas.find((a) => a.name === AREA),
      'delivery area',
    );
    const picked = choiceFrom(menu);
    const expectedGoods = 2 * picked.unitCents;
    expect(expectedGoods).toBeGreaterThanOrEqual(area.min_order_cents);
    const expectedTotal = expectedGoods + area.delivery_fee_cents;
    expect(expectedTotal).toBe(2800);

    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...websiteOrder(picked, 2),
          order_type: 'delivery',
          // Bestellt wird mit PLZ und Name als Ortsteil, die Zone bestimmt der Server (ADR 0053).
          delivery_address: {
            street: 'Probeweg (erfunden)',
            house_number: '12',
            postal_code: area.postal_code,
            city_district: area.name,
          },
          expected_total_cents: expectedTotal,
        },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, status: 'received' });
    if (!result.ok) return;
    const row = await orderRow(result.order_id);
    expect(row).toMatchObject({
      channel: 'website',
      order_type: 'delivery',
      delivery_zone_id: shop.zone,
    });
    expect(Number(row?.delivery_fee_cents)).toBe(area.delivery_fee_cents);
    expect(Number(row?.subtotal_cents)).toBe(expectedGoods);
    expect(Number(row?.total_cents)).toBe(expectedTotal);
  });

  it('turns down a delivery below the minimum order the area shows', async () => {
    const menu = await publicMenu();
    const area = found(
      menu.delivery_areas.find((a) => a.name === AREA),
      'delivery area',
    );
    const picked = choiceFrom(menu);
    // Eine Position (1250) liegt unter dem Mindestbestellwert des Gebiets (1500).
    expect(picked.unitCents).toBeLessThan(area.min_order_cents);

    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...websiteOrder(picked, 1),
          order_type: 'delivery',
          delivery_address: {
            street: 'Probeweg (erfunden)',
            house_number: '12',
            postal_code: area.postal_code,
            city_district: area.name,
          },
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'below_minimum_order' });
  });
});
