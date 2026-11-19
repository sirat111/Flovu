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

// Zwei-Tenant-Test der Kombi-Angebote (Regel 6, Skill fluvo-multi-tenant) gegen echtes PostgreSQL als fluvo_app:
// Restaurant A liest und erreicht nie Bestandteile, Gerichte der Auswahl oder inklusive Belaege von B, und ein Einfuegen
// unter der tenant_id von B scheitert an der Policy. Die zusammengesetzten Fremdschluessel ueber `tenant_id` lassen
// keinen Verweis von A auf ein Angebot, einen Bestandteil, eine Kategorie, eine Groesse oder ein Gericht von B zu.

const TABLES = [
  'offer_combo_components',
  'offer_combo_component_items',
  'offer_combo_included_toppings',
] as const;
type ComboTable = (typeof TABLES)[number];

interface SeededSide {
  readonly categoryId: string;
  readonly sizeId: string;
  readonly itemId: string;
  readonly offerId: string;
  readonly ids: Readonly<Record<ComboTable, string>>;
}

async function seedSide(migrator: Client, tenantId: string): Promise<SeededSide> {
  const menuId = await seedMenu(migrator, tenantId);
  const categoryId = await seedCategory(migrator, tenantId, menuId, { name: 'Pizza' });
  const sizeId = await seedCategorySize(migrator, tenantId, categoryId, { name: '32 cm' });
  const itemId = await seedItem(migrator, tenantId, categoryId, { name: 'Pizza (erfunden)' });
  const offerId = await seedComboOffer(migrator, tenantId);
  const componentId = await seedComboComponent(migrator, tenantId, {
    offerId,
    categoryId,
    sizeId,
    quantity: 2,
    includedToppingCount: 4,
  });
  const componentItemId = await seedComboComponentItem(migrator, tenantId, {
    componentId,
    itemId,
    role: 'exclude',
  });
  const toppingId = await seedIncludedTopping(migrator, tenantId, { componentId, name: 'salami' });
  return {
    categoryId,
    sizeId,
    itemId,
    offerId,
    ids: {
      offer_combo_components: componentId,
      offer_combo_component_items: componentItemId,
      offer_combo_included_toppings: toppingId,
    },
  };
}

describe('combo offers tenant isolation (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let sideA: SeededSide;
  let sideB: SeededSide;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    sideA = await seedSide(migrator, tenantA.id);
    sideB = await seedSide(migrator, tenantB.id);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function idsAs(tenantId: string, table: ComboTable): Promise<string[]> {
    return runAsTenant(app, tenantId, async () => {
      // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
      const res = await app.query<{ id: string }>(`select id from ${table}`);
      return res.rows.map((row) => row.id);
    });
  }

  it.each(TABLES)('A sees only its own rows of %s, B only its own', async (table) => {
    expect(await idsAs(tenantA.id, table)).toEqual([sideA.ids[table]]);
    expect(await idsAs(tenantB.id, table)).toEqual([sideB.ids[table]]);
  });

  it.each(TABLES)(
    'fluvo_app in A archives no row of %s of B (0 rows), but its own',
    async (table) => {
      const changed = await runAsTenant(app, tenantA.id, async () => {
        // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
        const foreign = await app.query(`update ${table} set archived_at = now() where id = $1`, [
          sideB.ids[table],
        ]);
        const own = await app.query(`update ${table} set archived_at = now() where id = $1`, [
          sideA.ids[table],
        ]);
        await app.query(`update ${table} set archived_at = null where id = $1`, [sideA.ids[table]]);
        return [foreign.rowCount, own.rowCount];
      });
      expect(changed).toEqual([0, 1]);
      const untouched = await runAsTenant(app, tenantB.id, () =>
        app.query<{ archived: boolean }>(
          `select archived_at is not null as archived from ${table} where id = $1`,
          [sideB.ids[table]],
        ),
      );
      expect(untouched.rows[0]?.archived).toBe(false);
    },
  );

  it("fluvo_app in A inserts no row under B's tenant_id (RLS policy, 42501)", async () => {
    const attempts: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      [
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'combo', 'Schmuggel (erfunden)', 2000, '{1}', '{pickup}')`,
        [tenantB.id],
      ],
      [
        `insert into offer_combo_components (tenant_id, offer_id, sort_order, quantity)
         values ($1, $2, 5, 1)`,
        [tenantB.id, sideB.offerId],
      ],
      [
        `insert into offer_combo_component_items (tenant_id, component_id, item_id, role)
         values ($1, $2, $3, 'include')`,
        [tenantB.id, sideB.ids.offer_combo_components, sideB.itemId],
      ],
      [
        `insert into offer_combo_included_toppings (tenant_id, component_id, name)
         values ($1, $2, 'schinken')`,
        [tenantB.id, sideB.ids.offer_combo_components],
      ],
    ];
    for (const [query, params] of attempts) {
      await expect(
        runAsTenant(app, tenantA.id, () => app.query(query, [...params])),
      ).rejects.toMatchObject({
        code: '42501',
        message: expect.stringContaining('row-level security policy'),
      });
    }
  });

  it("A cannot point a component at B's combo, category or size (23503)", async () => {
    const insertComponent = (offerId: string, categoryId: string | null, sizeId: string | null) =>
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into offer_combo_components (tenant_id, offer_id, sort_order, quantity, category_id, size_id)
           values ($1, $2, 9, 1, $3, $4)`,
          [tenantA.id, offerId, categoryId, sizeId],
        ),
      );
    await expect(insertComponent(sideB.offerId, null, null)).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_components_tenant_offer_fk',
    });
    await expect(insertComponent(sideA.offerId, sideB.categoryId, null)).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_components_tenant_category_fk',
    });
    await expect(
      insertComponent(sideA.offerId, sideA.categoryId, sideB.sizeId),
    ).rejects.toMatchObject({ code: '23503', constraint: 'offer_combo_components_tenant_size_fk' });
  });

  it("A cannot point a component dish at B's component, dish or size (23503)", async () => {
    const insertItem = (componentId: string, itemId: string, sizeId: string | null) =>
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into offer_combo_component_items (tenant_id, component_id, item_id, size_id, role)
           values ($1, $2, $3, $4, 'include')`,
          [tenantA.id, componentId, itemId, sizeId],
        ),
      );
    const ownComponent = sideA.ids.offer_combo_components;
    await expect(
      insertItem(sideB.ids.offer_combo_components, sideA.itemId, null),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_component_items_tenant_component_fk',
    });
    await expect(insertItem(ownComponent, sideB.itemId, null)).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_component_items_tenant_item_fk',
    });
    await expect(insertItem(ownComponent, sideA.itemId, sideB.sizeId)).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_component_items_tenant_size_fk',
    });
  });

  it("A cannot point an included topping at B's component (23503)", async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into offer_combo_included_toppings (tenant_id, component_id, name)
           values ($1, $2, 'schinken')`,
          [tenantA.id, sideB.ids.offer_combo_components],
        ),
      ),
    ).rejects.toMatchObject({
      code: '23503',
      constraint: 'offer_combo_included_toppings_tenant_component_fk',
    });
  });

  it.each(TABLES)(
    'a fresh connection without a tenant reads no row from %s (42704)',
    async (table) => {
      const fresh = await connectApp();
      try {
        // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
        await expect(fresh.query(`select id from ${table}`)).rejects.toMatchObject({
          code: '42704',
        });
      } finally {
        await closeQuietly(fresh);
      }
    },
  );
});
