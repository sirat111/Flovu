import { amendOrder, createOrder, previewAmendment, previewOrder, quoteOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedCategorySize,
  seedDailyPriceOffer,
  seedItem,
  seedMenu,
  seedOfferHoliday,
  seedTenant,
  seedVariant,
  tenantBindingOf,
  tenantTableNames,
  type DbClient,
} from '@fluvo/db/testing';
import type {
  AmendOrderResult,
  CreateOrderInput,
  CreateOrderItem,
  CreateOrderResult,
  OrderQuote,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readOwnerOffers } from '../src/offer-owner-reads.js';
import { readDailyPriceOffers } from '../src/offer-reads.js';
import { fixedDeps } from './helpers/clock.js';

// Feiertage in der einen Rechnung (ADR 0065, Variante B): Ein Angebot mit Feiertags-Geltung gilt zusaetzlich an einem
// Geschaeftstag, den der Inhaber als Feiertag eingetragen hat. Massgeblich ist der Geschaeftstag der Bestellung, auch
// bei Vorbestellungen und nach Mitternacht. Angelegte Bestellungen bleiben eingefroren; beim Aendern behalten
// uebernommene Positionen ihren Stand, neue rechnen gegen den heutigen Eintrag fuer den Geschaeftstag der Bestellung.
// Alles als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht. Erfundene Namen und Daten.

const TZ = 'Europe/Berlin';
// Tagesgrenze, wie `seedTenant` sie per Vorgabe der Spalte bekommt.
const CUTOFF = '04:00';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000181';

// November und Dezember in Europe/Berlin sind UTC+1. 2026-11-22 ist ein Sonntag, 2026-11-25 und 2026-12-02 sind
// Mittwoche, 2026-11-26 ein Donnerstag.
const HOLIDAY = '2026-11-25';
const ORDINARY_WEDNESDAY = '2026-12-02';
const SUNDAY_BEFORE_NOON = new Date('2026-11-22T11:00:00.000Z');
const HOLIDAY_NOON = new Date('2026-11-25T11:00:00.000Z');
const AFTER_HOLIDAY_0030 = new Date('2026-11-25T23:30:00.000Z');
const AFTER_HOLIDAY_0430 = new Date('2026-11-26T03:30:00.000Z');
const ORDINARY_WEDNESDAY_NOON = new Date('2026-12-02T11:00:00.000Z');
const ORDINARY_WEDNESDAY_EVENING = new Date('2026-12-02T18:00:00.000Z');

const MARGHERITA_28 = 950;
const HOLIDAY_PRICE = 700;
const OFFER_NAME = 'Feiertagspreis (erfunden)';

interface Shop {
  readonly tenantId: string;
  readonly categoryId: string;
  readonly size28: string;
  readonly itemId: string;
  readonly variantId: string;
}

type StoredLine = {
  readonly unit_price_cents: number;
  readonly offer_name_snapshot: string | null;
};

describe('daily-price offers on holidays', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let tenantTables: ReadonlySet<string>;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    tenantTables = await tenantTableNames(migrator);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  // Rund um die Uhr offen, eine Pizza in 28 cm; das Angebot gilt nur an Feiertagen fuer jede Pizza in 28 cm.
  async function seedShop(label: string): Promise<Shop> {
    const tenant = await seedTenant(migrator, {
      name: `Test-Pizzeria Feiertag ${label} (erfunden)`,
    });
    const tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const menuId = await seedMenu(migrator, tenantId);
    const categoryId = await seedCategory(migrator, tenantId, menuId, { name: 'Pizza (erfunden)' });
    const size28 = await seedCategorySize(migrator, tenantId, categoryId, { name: '28 cm' });
    const itemId = await seedItem(migrator, tenantId, categoryId, {
      name: 'Pizza Margherita (erfunden)',
    });
    const variantId = await seedVariant(migrator, tenantId, itemId, {
      name: '28 cm',
      priceCents: MARGHERITA_28,
    });
    await seedDailyPriceOffer(migrator, tenantId, {
      name: OFFER_NAME,
      priceCents: HOLIDAY_PRICE,
      weekdays: [],
      holidays: true,
      categoryId,
      sizeId: size28,
    });
    return { tenantId, categoryId, size28, itemId, variantId };
  }

  const pizza = (shop: Shop, quantity = 1): CreateOrderItem => ({
    item_id: shop.itemId,
    variant_id: shop.variantId,
    quantity,
  });

  function input(
    shop: Shop,
    requested?: { readonly date: string; readonly time: string },
  ): CreateOrderInput {
    return {
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `holiday-${randomUUID()}`,
      items: [pizza(shop)],
      ...(requested === undefined ? {} : { requested_time: requested }),
    };
  }

  async function create(shop: Shop, order: CreateOrderInput, now: Date): Promise<string> {
    const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
      createOrder(tx, order, fixedDeps(now)),
    );
    if (!result.ok) throw new Error(`test: order not created (${result.error})`);
    return result.order_id;
  }

  async function storedLines(
    shop: Shop,
    orderId: string,
    revision = 1,
  ): Promise<readonly StoredLine[]> {
    return runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<StoredLine>(
        `select unit_price_cents::int as unit_price_cents, offer_name_snapshot
           from order_items where order_id = $1 and revision = $2 order by position_no`,
        [orderId, revision],
      );
      return res.rows;
    });
  }

  async function archiveHoliday(shop: Shop, holidayId: string): Promise<void> {
    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update offer_holidays set archived_at = now() where id = $1`, [
        holidayId,
      ]);
    });
  }

  function amend(shop: Shop, orderId: string, now: Date): Promise<AmendOrderResult> {
    return withTenant(shop.tenantId, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          idempotency_key: `holiday-amend-${randomUUID()}`,
          expected_revision: 1,
          items: [{ from_position_no: 1, quantity: 1 }, pizza(shop)],
        },
        fixedDeps(now),
      ),
    );
  }

  const unitPrices = (q: OrderQuote): readonly number[] => {
    if (!q.goods.ok) throw new Error(`test: goods rejected (${q.goods.error})`);
    return q.goods.lines.map((line) => line.unit_price_cents);
  };

  const offered = { unit_price_cents: HOLIDAY_PRICE, offer_name_snapshot: OFFER_NAME };
  const menuPriced = { unit_price_cents: MARGHERITA_28, offer_name_snapshot: null };

  describe('the business day of the order counts', () => {
    let shop: Shop;
    beforeAll(async () => {
      shop = await seedShop('Tag');
      await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY, label: 'Buß- und Bettag' });
    });

    it('previews and creates a pre-order for a future holiday at the offer price', async () => {
      const previewFor = (date: string) =>
        withTenant(shop.tenantId, (tx) =>
          previewOrder(
            tx,
            { order_type: 'pickup', items: [pizza(shop)], requested_time: { date, time: '12:00' } },
            SUNDAY_BEFORE_NOON,
          ),
        );
      expect(unitPrices((await previewFor(HOLIDAY)).quote)).toEqual([HOLIDAY_PRICE]);
      expect(unitPrices((await previewFor('2026-11-26')).quote)).toEqual([MARGHERITA_28]);

      const id = await create(
        shop,
        input(shop, { date: HOLIDAY, time: '12:00' }),
        SUNDAY_BEFORE_NOON,
      );
      expect(await storedLines(shop, id)).toEqual([offered]);
    });

    it('still counts 00:30 after the holiday to the holiday, not 04:30', async () => {
      const quoteAt = (now: Date) =>
        withTenant(shop.tenantId, (tx) =>
          quoteOrder(tx, { order_type: 'pickup', items: [pizza(shop)] }, TZ, now, CUTOFF),
        );
      expect(unitPrices(await quoteAt(AFTER_HOLIDAY_0030))).toEqual([HOLIDAY_PRICE]);
      expect(unitPrices(await quoteAt(AFTER_HOLIDAY_0430))).toEqual([MARGHERITA_28]);
      expect(await storedLines(shop, await create(shop, input(shop), AFTER_HOLIDAY_0030))).toEqual([
        offered,
      ]);
    });

    it('does not apply on an ordinary day', async () => {
      const id = await create(shop, input(shop), ORDINARY_WEDNESDAY_NOON);
      expect(await storedLines(shop, id)).toEqual([menuPriced]);
    });
  });

  describe('a created order stays frozen', () => {
    it('when a holiday is entered for its day later', async () => {
      const shop = await seedShop('Nachtraeglich');
      const id = await create(shop, input(shop), ORDINARY_WEDNESDAY_NOON);
      await seedOfferHoliday(migrator, shop.tenantId, { date: ORDINARY_WEDNESDAY });
      expect(await storedLines(shop, id)).toEqual([menuPriced]);
    });

    it('when its holiday is archived later', async () => {
      const shop = await seedShop('Archiviert');
      const holidayId = await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY });
      const id = await create(shop, input(shop), HOLIDAY_NOON);
      await archiveHoliday(shop, holidayId);
      expect(await storedLines(shop, id)).toEqual([offered]);
    });
  });

  describe('amending: carried positions keep their price, new ones follow the entry of today', () => {
    it('a holiday archived after the order: the carried line keeps the offer, a new one pays the menu price', async () => {
      const shop = await seedShop('Aendern archiviert');
      const holidayId = await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY });
      const id = await create(shop, input(shop), HOLIDAY_NOON);
      await archiveHoliday(shop, holidayId);
      expect(await amend(shop, id, AFTER_HOLIDAY_0430)).toMatchObject({ ok: true, revision: 2 });
      expect(await storedLines(shop, id, 2)).toEqual([offered, menuPriced]);
    });

    it('the day after, past the day boundary: a new line still gets the holiday price of the order', async () => {
      const shop = await seedShop('Aendern Folgetag');
      await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY });
      const id = await create(shop, input(shop), HOLIDAY_NOON);
      expect(await amend(shop, id, AFTER_HOLIDAY_0430)).toMatchObject({ ok: true, revision: 2 });
      expect(await storedLines(shop, id, 2)).toEqual([offered, offered]);
    });

    it('a holiday entered after the order: the carried line keeps the menu price, a new one gets the offer', async () => {
      const shop = await seedShop('Aendern eingetragen');
      const id = await create(shop, input(shop), ORDINARY_WEDNESDAY_NOON);
      await seedOfferHoliday(migrator, shop.tenantId, { date: ORDINARY_WEDNESDAY });

      const preview = await withTenant(shop.tenantId, (tx) =>
        previewAmendment(
          tx,
          { order_type: 'pickup', items: [pizza(shop), pizza(shop)] },
          { order_id: id, expected_revision: 1, carried: [{ item_index: 0, from_position_no: 1 }] },
          ORDINARY_WEDNESDAY_EVENING,
        ),
      );
      if (!preview.ok) throw new Error(`test: preview rejected (${preview.error})`);
      expect(unitPrices(preview.preview.quote)).toEqual([MARGHERITA_28, HOLIDAY_PRICE]);

      expect(await amend(shop, id, ORDINARY_WEDNESDAY_EVENING)).toMatchObject({ ok: true });
      expect(await storedLines(shop, id, 2)).toEqual([menuPriced, offered]);
    });
  });

  describe('two restaurants', () => {
    it('never applies a holiday of one restaurant to an order of another', async () => {
      const a = await seedShop('Mandant A');
      const b = await seedShop('Mandant B');
      await seedOfferHoliday(migrator, a.tenantId, { date: HOLIDAY });

      expect(await storedLines(a, await create(a, input(a), HOLIDAY_NOON))).toEqual([offered]);
      expect(await storedLines(b, await create(b, input(b), HOLIDAY_NOON))).toEqual([menuPriced]);
      const readAs = (shop: Shop) =>
        withTenant(shop.tenantId, (tx) => readDailyPriceOffers(tx, HOLIDAY));
      expect((await readAs(a)).is_holiday).toBe(true);
      expect((await readAs(b)).is_holiday).toBe(false);
    });

    it('binds the holidays it reads to the tenant in the text of the query', async () => {
      const shop = await seedShop('Gebunden');
      await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY });
      const id = await create(shop, input(shop), HOLIDAY_NOON);
      const statements = await withTenant(shop.tenantId, async (tx) => {
        const recording = recordStatements(tx);
        await quoteOrder(
          recording.tx,
          { order_type: 'pickup', items: [pizza(shop)] },
          TZ,
          HOLIDAY_NOON,
          CUTOFF,
        );
        await amendOrder(
          recording.tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `holiday-bound-${randomUUID()}`,
            expected_revision: 1,
            items: [{ from_position_no: 1, quantity: 1 }, pizza(shop)],
          },
          fixedDeps(HOLIDAY_NOON),
        );
        await readOwnerOffers(recording.tx, HOLIDAY_NOON);
        return recording.statements;
      });
      const bindings = statements.map((s) => tenantBindingOf(s, tenantTables));
      const holidayReads = bindings.flatMap((b) =>
        b.reads.filter((r) => r.table === 'offer_holidays'),
      );
      expect(holidayReads.length).toBeGreaterThanOrEqual(3);
      // Oeffnungszeiten und Schliesstage liest die Pruefung der Oeffnung nur ueber RLS gebunden; das ist ihr eigener
      // Weg und nicht Teil der Angebote.
      const unbound = bindings
        .flatMap((b) => b.unbound.map((r) => r.table))
        .filter((table) => table !== 'opening_hours' && table !== 'closures');
      expect(unbound).toEqual([]);
    });
  });

  describe('the owner page says whether an offer applies today', () => {
    it('applies today on a day entered as a holiday, with holidays named on the offer', async () => {
      const shop = await seedShop('Heute');
      await seedOfferHoliday(migrator, shop.tenantId, { date: HOLIDAY });
      const read = (now: Date) => withTenant(shop.tenantId, (tx) => readOwnerOffers(tx, now));

      const onHoliday = await read(HOLIDAY_NOON);
      expect(onHoliday.offers.map((o) => [o.weekdays, o.holidays, o.applies_today])).toEqual([
        [[], true, true],
      ]);
      expect((await read(AFTER_HOLIDAY_0030)).offers.map((o) => o.applies_today)).toEqual([true]);
      expect((await read(ORDINARY_WEDNESDAY_NOON)).offers.map((o) => o.applies_today)).toEqual([
        false,
      ]);
    });

    it('a holiday of another restaurant does not make an offer apply today', async () => {
      const a = await seedShop('Heute A');
      const b = await seedShop('Heute B');
      await seedOfferHoliday(migrator, a.tenantId, { date: HOLIDAY });
      const appliesFor = async (shop: Shop) =>
        (await withTenant(shop.tenantId, (tx) => readOwnerOffers(tx, HOLIDAY_NOON))).offers.map(
          (o) => o.applies_today,
        );
      expect(await appliesFor(a)).toEqual([true]);
      expect(await appliesFor(b)).toEqual([false]);
    });
  });
});
