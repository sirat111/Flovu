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

// Schreibrechte der Laufzeitrolle auf Angebote (ADR 0065 Punkt 2, Migration 0043) gegen echtes PostgreSQL, als
// fluvo_app in einer Tenant-Transaktion: Anlegen gelingt, geaendert werden nur Name, Preis, Geltung, aktiv/aus und
// Archiv; Art, Auswahl, Tenant, ID und Anlagezeit bleiben. Ein Eintrag wird nur archiviert. Geloescht wird nie.
// Jeder Fall mit verbotener Spalte aendert zuvor eine erlaubte Spalte derselben Zeile — so beweist das 42501 die
// Spaltengrenze und nicht das Fehlen jedes Schreibrechts. Die Katalog-Sicht steht in grants-matrix.db.test.ts, die
// Mandantentrennung beim Schreiben in offers-tenant-isolation.db.test.ts.

describe('offers and offer_items writes by fluvo_app', () => {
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
    tenant = await seedTenant(migrator, { name: 'Pizzeria Pflege (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    sizeId = await seedCategorySize(migrator, tenant.id, categoryId, { name: '32 cm' });
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza Nr. 30 (erfunden)' });
    otherItemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza Nr. 31 (erfunden)',
    });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function asApp<T>(fn: () => Promise<T>): Promise<T> {
    return runAsTenant(app, tenant.id, fn);
  }

  it('inserts an offer by category and an offer item in its own restaurant', async () => {
    const offer = await asApp(() =>
      app.query<{ id: string; active: boolean }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, category_id, size_id)
         values ($1, 'daily_price', 'Pizzatag (erfunden)', 700, '{2}', '{delivery,pickup}', $2, $3)
         returning id, active`,
        [tenant.id, categoryId, sizeId],
      ),
    );
    expect(offer.rowCount).toBe(1);
    expect(offer.rows[0]?.active).toBe(true);
    const offerId = offer.rows[0]?.id ?? '';

    const item = await asApp(() =>
      app.query<{ id: string }>(
        `insert into offer_items (tenant_id, offer_id, item_id, role)
         values ($1, $2, $3, 'exclude') returning id`,
        [tenant.id, offerId, itemId],
      ),
    );
    expect(item.rowCount).toBe(1);
  });

  it('inserts an offer by list with its dishes', async () => {
    const offer = await asApp(() =>
      app.query<{ id: string }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'daily_price', 'Lieblingsgerichte (erfunden)', 800, '{0,6}', '{takeaway}')
         returning id`,
        [tenant.id],
      ),
    );
    const offerId = offer.rows[0]?.id ?? '';
    const items = await asApp(() =>
      app.query(
        `insert into offer_items (tenant_id, offer_id, item_id, size_id, role)
         values ($1, $2, $3, $4, 'include'), ($1, $2, $5, null, 'include')`,
        [tenant.id, offerId, itemId, sizeId, otherItemId],
      ),
    );
    expect(items.rowCount).toBe(2);
  });

  // Erlaubte Spalten von `offers`, jeweils mit einem gueltigen Wert, der vom Seed abweicht.
  it.each<[string, string]>([
    ['name', `'Pizzatag neu (erfunden)'`],
    ['price_cents', '650'],
    ['weekdays', `'{3,4}'`],
    ['order_types', `'{pickup,takeaway}'`],
    ['active', 'false'],
    ['archived_at', `'2026-01-05T10:00:00Z'`],
  ])('lets fluvo_app change offers.%s', async (column, value) => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id, { categoryId });
    const res = await asApp(() =>
      // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
      app.query<{ matches: boolean }>(
        `update offers set ${column} = ${value} where id = $1
         returning ${column} = ${value} as matches`,
        [offerId],
      ),
    );
    expect(res.rowCount).toBe(1);
    expect(res.rows[0]?.matches).toBe(true);
  });

  it.each<[string, string]>([
    ['id', 'gen_random_uuid()'],
    ['tenant_id', 'tenant_id'],
    ['kind', `'daily_price'`],
    ['category_id', 'null'],
    ['size_id', 'null'],
    ['created_at', 'now()'],
  ])(
    'lets fluvo_app not change offers.%s while the allowed columns stay changeable (42501)',
    async (column, value) => {
      const offerId = await seedDailyPriceOffer(migrator, tenant.id, { categoryId, sizeId });
      const allowed = await asApp(() =>
        app.query(`update offers set price_cents = 600, active = false where id = $1`, [offerId]),
      );
      expect(allowed.rowCount).toBe(1);
      await expect(
        // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
        asApp(() => app.query(`update offers set ${column} = ${value} where id = $1`, [offerId])),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it('lets fluvo_app archive an offer item', async () => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    const offerItemId = await seedOfferItem(migrator, tenant.id, { offerId, itemId });
    const res = await asApp(() =>
      app.query<{ archived: boolean }>(
        `update offer_items set archived_at = now() where id = $1
         returning archived_at is not null as archived`,
        [offerItemId],
      ),
    );
    expect(res.rowCount).toBe(1);
    expect(res.rows[0]?.archived).toBe(true);
  });

  it.each<[string, string]>([
    ['id', 'gen_random_uuid()'],
    ['tenant_id', 'tenant_id'],
    ['offer_id', 'offer_id'],
    ['item_id', 'item_id'],
    ['size_id', 'null'],
    ['role', `'include'`],
  ])(
    'lets fluvo_app not change offer_items.%s while archiving stays possible (42501)',
    async (column, value) => {
      const offerId = await seedDailyPriceOffer(migrator, tenant.id);
      const offerItemId = await seedOfferItem(migrator, tenant.id, { offerId, itemId, sizeId });
      const allowed = await asApp(() =>
        app.query(`update offer_items set archived_at = now() where id = $1`, [offerItemId]),
      );
      expect(allowed.rowCount).toBe(1);
      await expect(
        asApp(() =>
          // Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
          app.query(`update offer_items set ${column} = ${value} where id = $1`, [offerItemId]),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it('lets fluvo_app delete neither an offer nor an offer item (42501)', async () => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    const offerItemId = await seedOfferItem(migrator, tenant.id, { offerId, itemId });
    await expect(
      asApp(() => app.query(`delete from offer_items where id = $1`, [offerItemId])),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      asApp(() => app.query(`delete from offers where id = $1`, [offerId])),
    ).rejects.toMatchObject({ code: '42501' });
    const left = await asApp(async () => {
      const offer = await app.query(`select id from offers where id = $1`, [offerId]);
      const item = await app.query(`select id from offer_items where id = $1`, [offerItemId]);
      return [offer.rowCount, item.rowCount];
    });
    expect(left).toEqual([1, 1]);
  });

  it.each<[string, string, string]>([
    ['no weekday', `weekdays = '{}'`, 'offers_weekdays_ck'],
    ['weekday 7', `weekdays = '{7}'`, 'offers_weekdays_ck'],
    ['no order type', `order_types = '{}'`, 'offers_order_types_ck'],
    ['an unknown order type', `order_types = '{dine_in}'`, 'offers_order_types_ck'],
    ['price 0', 'price_cents = 0', 'offers_price_cents_ck'],
    ['a blank name', `name = ' '`, 'offers_name_ck'],
  ])('rejects fluvo_app changing an offer to %s (23514)', async (_case, assignment, constraint) => {
    const offerId = await seedDailyPriceOffer(migrator, tenant.id);
    await expect(
      // Zuweisung aus einer festen Testliste, kein Nutzer-Input.
      asApp(() => app.query(`update offers set ${assignment} where id = $1`, [offerId])),
    ).rejects.toMatchObject({ code: '23514', constraint });
  });

  it('rejects fluvo_app inserting an offer that breaks a CHECK (23514)', async () => {
    await expect(
      asApp(() =>
        app.query(
          `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
           values ($1, 'combo', 'Kombi (erfunden)', 900, '{1}', '{pickup}')`,
          [tenant.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'offers_kind_ck' });
  });
});
