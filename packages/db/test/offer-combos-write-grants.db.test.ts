import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedCategorySize,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedIncludedTopping,
  seedItem,
  seedMenu,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Schreibrechte der Laufzeitrolle auf Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19) gegen echtes PostgreSQL, als
// fluvo_app in einer Tenant-Transaktion. Wie bei den Gerichten eines Tagespreises (Migration 0043): Bestandteile, ihre
// Gerichte und inklusiven Belaege werden angelegt und nur archiviert; jede andere Spalte bleibt, wie sie angelegt
// wurde. Geloescht wird nie. Jeder Fall mit verbotener Spalte archiviert zuvor dieselbe Zeile — so beweist das 42501
// die Spaltengrenze und nicht das Fehlen jedes Schreibrechts.

describe('combo offer writes by fluvo_app', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let categoryId: string;
  let sizeId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Kombi-Pflege (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    sizeId = await seedCategorySize(migrator, tenant.id, categoryId, { name: '32 cm' });
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza Nr. 50 (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function asApp<T>(fn: () => Promise<T>): Promise<T> {
    return runAsTenant(app, tenant.id, fn);
  }

  it('inserts a combo with a component, a listed dish and an included topping', async () => {
    const created = await asApp(async () => {
      const offer = await app.query<{ id: string }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'combo', 'Pizza-Kombi (erfunden)', 2800, '{5,6}', '{delivery,pickup}')
         returning id`,
        [tenant.id],
      );
      const component = await app.query<{ id: string }>(
        `insert into offer_combo_components
           (tenant_id, offer_id, sort_order, quantity, included_topping_count, category_id, size_id)
         values ($1, $2, 0, 2, 4, $3, $4) returning id`,
        [tenant.id, offer.rows[0]?.id, categoryId, sizeId],
      );
      const componentId = component.rows[0]?.id;
      const item = await app.query(
        `insert into offer_combo_component_items (tenant_id, component_id, item_id, role)
         values ($1, $2, $3, 'exclude')`,
        [tenant.id, componentId, itemId],
      );
      const topping = await app.query(
        `insert into offer_combo_included_toppings (tenant_id, component_id, name)
         values ($1, $2, 'salami')`,
        [tenant.id, componentId],
      );
      return [offer.rowCount, component.rowCount, item.rowCount, topping.rowCount];
    });
    expect(created).toEqual([1, 1, 1, 1]);
  });

  it('rejects fluvo_app inserting a combo with a category (23514)', async () => {
    await expect(
      asApp(() =>
        app.query(
          `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, category_id)
           values ($1, 'combo', 'Kombi (erfunden)', 2800, '{1}', '{pickup}', $2)`,
          [tenant.id, categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514', constraint: 'offers_combo_selection_ck' });
  });

  async function seedRows(): Promise<Record<string, string>> {
    const offerId = await seedComboOffer(migrator, tenant.id);
    const componentId = await seedComboComponent(migrator, tenant.id, {
      offerId,
      categoryId,
      sizeId,
      quantity: 2,
      includedToppingCount: 4,
    });
    const componentItemId = await seedComboComponentItem(migrator, tenant.id, {
      componentId,
      itemId,
      role: 'exclude',
    });
    const toppingId = await seedIncludedTopping(migrator, tenant.id, {
      componentId,
      name: 'salami',
    });
    return {
      offer_combo_components: componentId,
      offer_combo_component_items: componentItemId,
      offer_combo_included_toppings: toppingId,
    };
  }

  it.each([
    'offer_combo_components',
    'offer_combo_component_items',
    'offer_combo_included_toppings',
  ])('lets fluvo_app archive a row of %s', async (table) => {
    const id = (await seedRows())[table];
    const res = await asApp(() =>
      // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
      app.query<{ archived: boolean }>(
        `update ${table} set archived_at = now() where id = $1
         returning archived_at is not null as archived`,
        [id],
      ),
    );
    expect(res.rowCount).toBe(1);
    expect(res.rows[0]?.archived).toBe(true);
  });

  it.each<[string, string, string]>([
    ['offer_combo_components', 'id', 'gen_random_uuid()'],
    ['offer_combo_components', 'tenant_id', 'tenant_id'],
    ['offer_combo_components', 'offer_id', 'offer_id'],
    ['offer_combo_components', 'offer_kind', 'offer_kind'],
    ['offer_combo_components', 'sort_order', '7'],
    ['offer_combo_components', 'quantity', '3'],
    ['offer_combo_components', 'included_topping_count', '5'],
    ['offer_combo_components', 'category_id', 'null'],
    ['offer_combo_components', 'size_id', 'null'],
    ['offer_combo_component_items', 'id', 'gen_random_uuid()'],
    ['offer_combo_component_items', 'tenant_id', 'tenant_id'],
    ['offer_combo_component_items', 'component_id', 'component_id'],
    ['offer_combo_component_items', 'item_id', 'item_id'],
    ['offer_combo_component_items', 'size_id', 'null'],
    ['offer_combo_component_items', 'role', `'include'`],
    ['offer_combo_included_toppings', 'id', 'gen_random_uuid()'],
    ['offer_combo_included_toppings', 'tenant_id', 'tenant_id'],
    ['offer_combo_included_toppings', 'component_id', 'component_id'],
    ['offer_combo_included_toppings', 'name', `'schinken'`],
  ])(
    'lets fluvo_app not change %s.%s while archiving stays possible (42501)',
    async (table, column, value) => {
      const id = (await seedRows())[table];
      const allowed = await asApp(() =>
        // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
        app.query(`update ${table} set archived_at = now() where id = $1`, [id]),
      );
      expect(allowed.rowCount).toBe(1);
      await expect(
        // Tabelle, Spalte und Wert aus einer festen Testliste, kein Nutzer-Input.
        asApp(() => app.query(`update ${table} set ${column} = ${value} where id = $1`, [id])),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it('lets fluvo_app delete no component, component dish or included topping (42501)', async () => {
    const rows = await seedRows();
    for (const [table, id] of Object.entries(rows)) {
      await expect(
        // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
        asApp(() => app.query(`delete from ${table} where id = $1`, [id])),
      ).rejects.toMatchObject({ code: '42501' });
      const left = await asApp(() => app.query(`select id from ${table} where id = $1`, [id]));
      expect(left.rowCount).toBe(1);
    }
  });
});
