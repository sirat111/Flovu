import { amendOrder, createOrder, readOutageOrders, readTodayOrders } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedDailyPriceOffer,
  seedIngredient,
  seedItem,
  seedMenu,
  seedOfferItem,
  seedOption,
  seedOptionVariantPrice,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import { OutageOrdersResponseSchema, type CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { searchableFor } from './helpers/control-values.js';

// Leseweg des Stands für den Internetausfall (ADR 0013, Q10) gegen echtes PostgreSQL als `fluvo_app`: alle
// offenen Bestellungen mit ihren Gerichten und Notizen in einem Aufruf, ohne Name, Rufnummer und PLZ. Ein
// kaputter Beleg kippt die Liste nicht. Uhr hereingereicht, erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000092';
const SECRET_NAME = 'Vertrauliche Kundin (erfunden)';
const SECRET_PHONE = '+49 30 23125 092';
const ORDER_NOTE = 'Bitte zweimal klingeln (erfunden)';
const LINE_NOTE = 'Ohne Salz (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
  readonly cheese: string;
  readonly mushrooms: string;
}

async function seedFixture(migrator: DbClient, label: string): Promise<Fixture> {
  const tenant = await seedTenant(migrator, { name: `Pizzeria ${label} (erfunden)` });
  const t = tenant.id;
  await seedAlwaysOpen(migrator, t);
  const menuId = await seedMenu(migrator, t);
  const categoryId = await seedCategory(migrator, t, menuId);
  const itemId = await seedItem(migrator, t, categoryId, {
    name: 'Pizza Funghi (erfunden)',
    itemNumber: '23',
  });
  const variantId = await seedVariant(migrator, t, itemId, { name: 'groß', priceCents: 1150 });
  const cheese = await seedOption(migrator, t, itemId, { name: 'Extra Käse (erfunden)' });
  await seedOptionVariantPrice(migrator, t, {
    itemId,
    optionId: cheese,
    variantId,
    surchargeCents: 150,
  });
  const mushrooms = await seedIngredient(migrator, t, itemId, {
    name: 'Champignons (erfunden)',
    creditCents: 50,
  });
  return { tenantId: t, itemId, variantId, cheese, mushrooms };
}

describe('readOutageOrders', () => {
  let migrator: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedFixture(migrator, 'Stand A');
    b = await seedFixture(migrator, 'Stand B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function place(fixture: Fixture, quantity = 2, now = TUESDAY_NOON_BERLIN): Promise<string> {
    const result = await withTenant<CreateOrderResult>(fixture.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `stand-${randomUUID()}`,
          contact_name: SECRET_NAME,
          contact_phone: SECRET_PHONE,
          note: ORDER_NOTE,
          items: [
            {
              item_id: fixture.itemId,
              variant_id: fixture.variantId,
              quantity,
              option_ids: [fixture.cheese],
              removed_ingredient_ids: [fixture.mushrooms],
              note: LINE_NOTE,
            },
          ],
        },
        fixedDeps(now),
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function read(fixture: Fixture, limit = 500) {
    return withTenant(fixture.tenantId, (tx) =>
      readOutageOrders(tx, TUESDAY_NOON_BERLIN, { limit }),
    );
  }

  it('returns the frozen dishes of an open order in the checked answer form', async () => {
    const fixture = await seedFixture(migrator, 'Stand Gerichte');
    const id = await place(fixture);

    const page = await read(fixture);

    // Den Tenant setzt die Route aus der Sitzung.
    expect(
      OutageOrdersResponseSchema.safeParse({ ...page, tenant_id: fixture.tenantId }).success,
    ).toBe(true);
    const order = page.orders.find((candidate) => candidate.id === id);
    expect(order?.positions).toEqual([
      {
        position_no: 1,
        quantity: 2,
        item_number: '23',
        item_name: 'Pizza Funghi (erfunden)',
        variant_name: 'groß',
        choices: [],
        extras: ['Extra Käse (erfunden)'],
        included_extras: [],
        removals: ['Champignons (erfunden)'],
        note: LINE_NOTE,
        offer_name: null,
      },
    ]);
    expect(order?.note).toBe(ORDER_NOTE);
  });

  it('never carries the name or the phone number', async () => {
    const fixture = await seedFixture(migrator, 'Stand Personendaten');
    await place(fixture);

    const text = JSON.stringify(await read(fixture));

    for (const secret of [SECRET_NAME, SECRET_PHONE]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain('contact_name');
  });

  it('carries the notes of the current revision only', async () => {
    const fixture = await seedFixture(migrator, 'Stand Notiz-Fassung');
    const id = await place(fixture);
    const amended = await withTenant(fixture.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: id,
          expected_revision: 1,
          actor: ANNAHME,
          role: 'annahme',
          idempotency_key: `stand-${randomUUID()}`,
          items: [{ item_id: fixture.itemId, variant_id: fixture.variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(amended.ok).toBe(true);

    const order = (await read(fixture)).orders.find((candidate) => candidate.id === id);

    expect(order?.positions.map((position) => position.note)).toEqual([null]);
  });

  it('takes the amount and the manual mark from the server row as they are', async () => {
    const fixture = await seedFixture(migrator, 'Stand Betrag');
    const id = await place(fixture, 1);

    const [outage, open] = await withTenant(fixture.tenantId, async (tx) => [
      await readOutageOrders(tx, TUESDAY_NOON_BERLIN, { limit: 500 }),
      await readTodayOrders(tx, 'open', TUESDAY_NOON_BERLIN),
    ]);

    const row = open.orders.find((candidate) => candidate.id === id);
    const order = outage.orders.find((candidate) => candidate.id === id);
    expect(order?.total_cents).toBe(row?.total_cents);
    expect(order?.manual_total).toBe(row?.manual_total);
    expect(order?.acknowledged).toBe(row?.acknowledged);
    expect(order?.received_at).toBe(row?.received_at);
    expect(order?.business_date).toBe(row?.business_date);
  });

  it('shows only the current revision of an amended order', async () => {
    const fixture = await seedFixture(migrator, 'Stand Fassung');
    const id = await place(fixture);
    const amended = await withTenant(fixture.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: id,
          expected_revision: 1,
          actor: ANNAHME,
          role: 'annahme',
          idempotency_key: `stand-${randomUUID()}`,
          items: [{ item_id: fixture.itemId, variant_id: fixture.variantId, quantity: 5 }],
        },
        deps,
      ),
    );
    expect(amended.ok).toBe(true);

    const page = await read(fixture);

    const order = page.orders.find((candidate) => candidate.id === id);
    expect(order?.positions.map((position) => position.quantity)).toEqual([5]);
  });

  it('lists oldest first and keeps the newest when the limit is reached', async () => {
    const fixture = await seedFixture(migrator, 'Stand Grenze');
    const first = await place(fixture, 1, new Date('2026-10-06T09:00:00.000Z'));
    const second = await place(fixture, 1, new Date('2026-10-06T09:30:00.000Z'));
    const third = await place(fixture, 1, new Date('2026-10-06T09:45:00.000Z'));

    const all = await read(fixture);
    expect(all.orders.map((order) => order.id)).toEqual([first, second, third]);
    expect(all.truncated).toBe(false);

    const limited = await read(fixture, 2);
    expect(limited.orders.map((order) => order.id)).toEqual([second, third]);
    expect(limited.truncated).toBe(true);
  });

  it('asks the database once for the orders, however many there are', async () => {
    const fixture = await seedFixture(migrator, 'Stand Abfragen');
    await place(fixture);
    await place(fixture);
    await place(fixture);

    const statementsFor = async (limit: number): Promise<number> =>
      withTenant(fixture.tenantId, async (tx) => {
        let statements = 0;
        const counting = new Proxy(tx, {
          get(target, property, receiver): unknown {
            const value: unknown = Reflect.get(target, property, receiver);
            if (property !== 'execute' || typeof value !== 'function') return value;
            return (...args: unknown[]): unknown => {
              statements += 1;
              return Reflect.apply(value, target, args);
            };
          },
        });
        // Der Proxy zählt nur; er hat dieselbe Form wie die Transaktion.
        await readOutageOrders(counting satisfies Tx, TUESDAY_NOON_BERLIN, { limit });
        return statements;
      });

    expect(await statementsFor(1)).toBe(await statementsFor(3));
  });

  it('excludes ended orders', async () => {
    const fixture = await seedFixture(migrator, 'Stand Ende');
    const ended = randomUUID();
    await runAsTenant(migrator, fixture.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'handed_over', '2026-10-06'::date, 'manual', 795, 795)`,
        [ended, fixture.tenantId, ended],
      );
    });

    const page = await read(fixture);

    expect(page.orders.map((order) => order.id)).not.toContain(ended);
    expect(page.incomplete.map((item) => item.id)).not.toContain(ended);
  });

  it('marks a delivery without an address as incomplete, without personal data', async () => {
    const fixture = await seedFixture(migrator, 'Stand Adresse');
    const intact = await place(fixture);
    const broken = randomUUID();
    await runAsTenant(migrator, fixture.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'delivery', 'received', '2026-10-06'::date, 'manual', 795, 795)`,
        [broken, fixture.tenantId, broken],
      );
    });

    const page = await read(fixture);

    expect(page.orders.map((order) => order.id)).toEqual([intact]);
    expect(page.incomplete).toEqual([
      {
        id: broken,
        order_number: broken,
        business_date: '2026-10-06',
        problem: 'delivery_without_address',
      },
    ]);
  });

  it('marks an order without dishes as incomplete and names only path and code', async () => {
    const fixture = await seedFixture(migrator, 'Stand Leer');
    const intact = await place(fixture);
    const empty = randomUUID();
    await runAsTenant(migrator, fixture.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', '2026-10-06'::date, 'manual', 795, 795)`,
        [empty, fixture.tenantId, empty],
      );
    });
    const invalid: { readonly id: string; readonly issues: readonly unknown[] }[] = [];

    const page = await withTenant(fixture.tenantId, (tx) =>
      readOutageOrders(tx, TUESDAY_NOON_BERLIN, {
        limit: 500,
        onInvalidRow: (id, issues) => invalid.push({ id, issues }),
      }),
    );

    expect(page.orders.map((order) => order.id)).toEqual([intact]);
    expect(page.incomplete.map((item) => [item.id, item.problem])).toEqual([
      [empty, 'invalid_list_row'],
    ]);
    expect(invalid).toEqual([{ id: empty, issues: [{ path: 'positions', code: 'too_small' }] }]);
  });

  it('names the business day of the server and when it ends', async () => {
    const fixture = await seedFixture(migrator, 'Stand Tag');

    const page = await read(fixture);

    expect(page.business_date).toBe('2026-10-06');
    expect(new Date(page.business_day_ends_at).getTime()).toBeGreaterThan(
      TUESDAY_NOON_BERLIN.getTime(),
    );
  });

  // Tagespreis an jedem Tag fuer das eine Gericht; die Karte kostet 11,50 €.
  async function seedPizzaDay(fixture: Fixture, name: string): Promise<string> {
    const offerId = await seedDailyPriceOffer(migrator, fixture.tenantId, {
      name,
      priceCents: 700,
    });
    await seedOfferItem(migrator, fixture.tenantId, { offerId, itemId: fixture.itemId });
    return offerId;
  }

  it('carries the frozen offer name of a position, without amounts', async () => {
    const fixture = await seedFixture(migrator, 'Stand Angebot');
    const offerId = await seedPizzaDay(fixture, 'Pizzatag Stand (erfunden)');
    const id = await place(fixture);

    const page = await read(fixture);

    const order = page.orders.find((candidate) => candidate.id === id);
    expect(order?.positions.map((position) => position.offer_name)).toEqual([
      'Pizzatag Stand (erfunden)',
    ]);
    const text = JSON.stringify(order);
    expect(text).not.toContain(offerId);
    expect(searchableFor(text, '1150')).not.toContain('1150');
    expect(text).not.toContain('list_price');
  });

  it('keeps the frozen name after the offer is renamed', async () => {
    const fixture = await seedFixture(migrator, 'Stand Angebot umbenannt');
    const offerId = await seedPizzaDay(fixture, 'Pizzatag vorher (erfunden)');
    const id = await place(fixture);
    await runAsTenant(migrator, fixture.tenantId, async () => {
      await migrator.query(`update offers set name = 'Pizzatag nachher (erfunden)' where id = $1`, [
        offerId,
      ]);
    });

    const order = (await read(fixture)).orders.find((candidate) => candidate.id === id);

    expect(order?.positions[0]?.offer_name).toBe('Pizzatag vorher (erfunden)');
  });

  it('two-tenant: the offer name of B never appears in the snapshot of A', async () => {
    const left = await seedFixture(migrator, 'Stand Angebot A');
    const right = await seedFixture(migrator, 'Stand Angebot B');
    await seedPizzaDay(right, 'Geheimtag B (erfunden)');
    const leftOrder = await place(left);
    const rightOrder = await place(right);

    const leftPage = await read(left);
    const rightPage = await read(right);

    expect(
      leftPage.orders.find((order) => order.id === leftOrder)?.positions[0]?.offer_name,
    ).toBeNull();
    expect(JSON.stringify(leftPage)).not.toContain('Geheimtag B');
    expect(
      rightPage.orders.find((order) => order.id === rightOrder)?.positions[0]?.offer_name,
    ).toBe('Geheimtag B (erfunden)');
  });

  it('two-tenant: A never sees the orders of B and B never those of A', async () => {
    const aOrder = await place(a);
    const bOrder = await place(b);

    const aPage = await read(a);
    const bPage = await read(b);

    expect(aPage.orders.map((order) => order.id)).toContain(aOrder);
    expect(aPage.orders.map((order) => order.id)).not.toContain(bOrder);
    expect(bPage.orders.map((order) => order.id)).toContain(bOrder);
    expect(bPage.orders.map((order) => order.id)).not.toContain(aOrder);
  });
});
