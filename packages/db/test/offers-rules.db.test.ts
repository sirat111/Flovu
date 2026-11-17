import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedCategorySize,
  seedDailyPriceOffer,
  seedItem,
  seedMenu,
  seedOfferItem,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Form der Angebote (ADR 0065 Punkt 2): Tagespreis per CHECK beim Anlegen und beim Aendern, ein Gericht hoechstens
// einmal je Angebot und Groesse unter den aktiven Zeilen, passende Indizes. Geschrieben wird hier ueber den Seed-Weg
// (Eigentuemer in einer Tenant-Transaktion, FORCE RLS gilt auch dort), weil die Laufzeitrolle Angebote bis zu den
// Befehlen zum Pflegen nur liest; dass sie nicht schreiben darf, prueft der letzte Fall. Die reinen Rechte stehen in
// grants-matrix.db.test.ts, die Mandantentrennung in offers-tenant-isolation.db.test.ts.

interface OfferRow {
  readonly kind?: string;
  readonly name?: string;
  readonly priceCents?: number;
  readonly weekdays?: unknown;
  readonly orderTypes?: unknown;
  readonly categoryId?: string | null;
  readonly sizeId?: string | null;
}

describe('offers and offer_items rules', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let categoryId: string;
  let sizeId: string;
  let itemId: string;
  let otherItemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Angebot (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    sizeId = await seedCategorySize(migrator, tenant.id, categoryId, { name: '28 cm' });
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza Nr. 10 (erfunden)' });
    otherItemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza Nr. 21 (erfunden)',
    });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  // Schreibt wie der Seed-Weg: als Eigentuemer unter dem Tenant-Kontext.
  function asOwner<T>(fn: () => Promise<T>): Promise<T> {
    return runAsTenant(migrator, tenant.id, fn);
  }

  function insertOffer(row: OfferRow = {}) {
    return asOwner(() =>
      migrator.query<{ id: string }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, category_id, size_id)
         values ($1, $2, $3, $4, $5::integer[], $6::text[], $7, $8)
         returning id`,
        [
          tenant.id,
          row.kind ?? 'daily_price',
          row.name ?? 'Pizzatag (erfunden)',
          row.priceCents ?? 700,
          row.weekdays ?? [1],
          row.orderTypes ?? ['delivery'],
          row.categoryId ?? null,
          row.sizeId ?? null,
        ],
      ),
    );
  }

  function insertOfferItem(offerId: string, item: string, size: string | null, role = 'include') {
    return asOwner(() =>
      migrator.query(
        `insert into offer_items (tenant_id, offer_id, item_id, size_id, role)
         values ($1, $2, $3, $4, $5)`,
        [tenant.id, offerId, item, size, role],
      ),
    );
  }

  it('accepts a daily price on every weekday for every order type, in both selection modes', async () => {
    const everyDay = {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      orderTypes: ['delivery', 'pickup', 'takeaway'],
    };
    const byCategory = await insertOffer({ ...everyDay, categoryId, sizeId });
    const byList = await insertOffer({ ...everyDay, name: 'Lieblingsgerichte (erfunden)' });
    expect(byCategory.rowCount).toBe(1);
    expect(byList.rowCount).toBe(1);
    const offerId = byCategory.rows[0]?.id ?? '';
    expect((await insertOfferItem(offerId, itemId, null, 'exclude')).rowCount).toBe(1);
    const listId = byList.rows[0]?.id ?? '';
    expect((await insertOfferItem(listId, itemId, sizeId)).rowCount).toBe(1);
  });

  it.each<[string, OfferRow, string]>([
    ['weekday 7', { weekdays: [1, 7] }, 'offers_weekdays_ck'],
    ['weekday -1', { weekdays: [-1] }, 'offers_weekdays_ck'],
    ['no weekday', { weekdays: [] }, 'offers_weekdays_ck'],
    ['a weekday twice', { weekdays: [2, 2] }, 'offers_weekdays_ck'],
    ['a missing weekday', { weekdays: [1, null] }, 'offers_weekdays_ck'],
    ['two-dimensional weekdays', { weekdays: '{{1,2},{3,4}}' }, 'offers_weekdays_ck'],
    ['no order type', { orderTypes: [] }, 'offers_order_types_ck'],
    ['an unknown order type', { orderTypes: ['dine_in'] }, 'offers_order_types_ck'],
    ['an order type twice', { orderTypes: ['pickup', 'pickup'] }, 'offers_order_types_ck'],
    ['a missing order type', { orderTypes: ['pickup', null] }, 'offers_order_types_ck'],
    [
      'two-dimensional order types',
      { orderTypes: '{{delivery},{pickup}}' },
      'offers_order_types_ck',
    ],
    ['price 0', { priceCents: 0 }, 'offers_price_cents_ck'],
    ['a negative price', { priceCents: -100 }, 'offers_price_cents_ck'],
    ['an unknown kind', { kind: 'combo' }, 'offers_kind_ck'],
    ['a blank name', { name: '   ' }, 'offers_name_ck'],
  ])('rejects an offer with %s (23514)', async (_case, row, constraint) => {
    await expect(insertOffer(row)).rejects.toMatchObject({ code: '23514', constraint });
  });

  it.each<[string, string, string]>([
    ['no weekday', `weekdays = '{}'`, 'offers_weekdays_ck'],
    ['weekday 7', `weekdays = '{7}'`, 'offers_weekdays_ck'],
    ['no order type', `order_types = '{}'`, 'offers_order_types_ck'],
    ['an unknown order type', `order_types = '{dine_in}'`, 'offers_order_types_ck'],
    ['price 0', 'price_cents = 0', 'offers_price_cents_ck'],
    ['a blank name', `name = ' '`, 'offers_name_ck'],
  ])('rejects changing an offer to %s (23514)', async (_case, assignment, constraint) => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    await expect(
      // Zuweisung aus einer festen Testliste, kein Nutzer-Input.
      asOwner(() => migrator.query(`update offers set ${assignment} where id = $1`, [offerId])),
    ).rejects.toMatchObject({ code: '23514', constraint });
  });

  it('rejects a size without a category (23514)', async () => {
    await expect(insertOffer({ sizeId })).rejects.toMatchObject({
      code: '23514',
      constraint: 'offers_size_needs_category_ck',
    });
  });

  it('rejects an offer item with an unknown role (23514)', async () => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    await expect(insertOfferItem(offerId, itemId, null, 'maybe')).rejects.toMatchObject({
      code: '23514',
      constraint: 'offer_items_role_ck',
    });
  });

  it('lists a dish at most once per offer and size among active rows, freed again when archived', async () => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    await insertOfferItem(offerId, itemId, null);
    await expect(insertOfferItem(offerId, itemId, null)).rejects.toMatchObject({ code: '23505' });
    await insertOfferItem(offerId, itemId, sizeId);
    await expect(insertOfferItem(offerId, itemId, sizeId)).rejects.toMatchObject({
      code: '23505',
    });
    expect((await insertOfferItem(offerId, otherItemId, null)).rowCount).toBe(1);
    await asOwner(() =>
      migrator.query(
        `update offer_items set archived_at = now()
          where offer_id = $1 and item_id = $2 and size_id is null`,
        [offerId, itemId],
      ),
    );
    expect((await insertOfferItem(offerId, itemId, null)).rowCount).toBe(1);
  });

  it('indexes the active dishes of an offer for reading', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'offer_items' and indexname = 'offer_items_tenant_offer_idx'`,
    );
    expect(res.rows[0]?.indexdef).toBe(
      'CREATE INDEX offer_items_tenant_offer_idx ON public.offer_items USING btree (tenant_id, offer_id) WHERE (archived_at IS NULL)',
    );
  });

  it('lets fluvo_app read offers but not insert, change or delete them (42501)', async () => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id, { categoryId });
    const offerItemId = await seedOfferItem(migrator, tenant.id, {
      offerId,
      itemId,
      role: 'exclude',
    });
    const seen = await runAsTenant(app, tenant.id, async () => {
      const offer = await app.query(`select id from offers where id = $1`, [offerId]);
      const item = await app.query(`select id from offer_items where id = $1`, [offerItemId]);
      return [offer.rowCount, item.rowCount];
    });
    expect(seen).toEqual([1, 1]);

    const denied: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      [
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'daily_price', 'Pizzatag (erfunden)', 700, '{1}', '{pickup}')`,
        [tenant.id],
      ],
      [
        `insert into offer_items (tenant_id, offer_id, item_id, role) values ($1, $2, $3, 'exclude')`,
        [tenant.id, offerId, otherItemId],
      ],
      ['update offers set price_cents = 650 where id = $1', [offerId]],
      ['update offers set archived_at = now() where id = $1', [offerId]],
      ['update offer_items set archived_at = now() where id = $1', [offerItemId]],
      ['delete from offers where id = $1', [offerId]],
      ['delete from offer_items where id = $1', [offerItemId]],
    ];
    for (const [statement, params] of denied) {
      await expect(
        runAsTenant(app, tenant.id, () => app.query(statement, [...params])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });
});
