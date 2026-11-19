import { normalizeToppingName } from '@fluvo/schemas';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedCategorySize,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedDailyPriceOffer,
  seedIncludedTopping,
  seedItem,
  seedMenu,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Form der Kombi-Angebote (ADR 0065, Nachtrag 2026-11-19) per CHECK, Fremdschluessel und eindeutigem Index.
// Geschrieben wird ueber den Seed-Weg (Eigentuemer in einer Tenant-Transaktion, FORCE RLS gilt auch dort), damit jede
// Spalte frei belegbar ist. Was die Laufzeitrolle schreiben darf, steht in offer-combos-write-grants.db.test.ts, die
// reinen Rechte in grants-matrix.db.test.ts, die Mandantentrennung in offer-combos-tenant-isolation.db.test.ts.

interface ComboOfferRow {
  readonly kind?: string;
  readonly priceCents?: number;
  readonly categoryId?: string | null;
  readonly sizeId?: string | null;
}

interface ComponentRow {
  readonly offerId: string;
  readonly sortOrder?: number;
  readonly quantity?: number;
  readonly includedToppingCount?: number;
  readonly categoryId?: string | null;
  readonly sizeId?: string | null;
}

describe('combo offers: offers, components, component items and included toppings', () => {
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
    tenant = await seedTenant(migrator, { name: 'Pizzeria Kombi (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pizza' });
    sizeId = await seedCategorySize(migrator, tenant.id, categoryId, { name: '32 cm' });
    itemId = await seedItem(migrator, tenant.id, categoryId, { name: 'Pizza Nr. 40 (erfunden)' });
    otherItemId = await seedItem(migrator, tenant.id, categoryId, {
      name: 'Pizza Nr. 41 (erfunden)',
    });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function asOwner<T>(fn: () => Promise<T>): Promise<T> {
    return runAsTenant(migrator, tenant.id, fn);
  }

  function insertOffer(row: ComboOfferRow = {}) {
    return asOwner(() =>
      migrator.query<{ id: string }>(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, category_id, size_id)
         values ($1, $2, 'Kombi (erfunden)', $3, '{1}', '{delivery}', $4, $5)
         returning id`,
        [
          tenant.id,
          row.kind ?? 'combo',
          row.priceCents ?? 2800,
          row.categoryId ?? null,
          row.sizeId ?? null,
        ],
      ),
    );
  }

  function insertComponent(row: ComponentRow) {
    return asOwner(() =>
      migrator.query<{ id: string }>(
        `insert into offer_combo_components
           (tenant_id, offer_id, sort_order, quantity, included_topping_count, category_id, size_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         returning id`,
        [
          tenant.id,
          row.offerId,
          row.sortOrder ?? 0,
          row.quantity ?? 1,
          row.includedToppingCount ?? 0,
          row.categoryId ?? null,
          row.sizeId ?? null,
        ],
      ),
    );
  }

  function insertComponentItem(
    componentId: string,
    item: string,
    size: string | null,
    role = 'include',
  ) {
    return asOwner(() =>
      migrator.query(
        `insert into offer_combo_component_items (tenant_id, component_id, item_id, size_id, role)
         values ($1, $2, $3, $4, $5)`,
        [tenant.id, componentId, item, size, role],
      ),
    );
  }

  function insertTopping(componentId: string, name: string) {
    return asOwner(() =>
      migrator.query(
        `insert into offer_combo_included_toppings (tenant_id, component_id, name) values ($1, $2, $3)`,
        [tenant.id, componentId, name],
      ),
    );
  }

  describe('offers of kind combo', () => {
    it('accepts a combo without category and size; its price_cents is the combo price', async () => {
      const res = await insertOffer({ priceCents: 2000 });
      expect(res.rowCount).toBe(1);
      const stored = await asOwner(() =>
        migrator.query<{ kind: string; price_cents: number }>(
          `select kind, price_cents from offers where id = $1`,
          [res.rows[0]?.id],
        ),
      );
      expect(stored.rows[0]).toEqual({ kind: 'combo', price_cents: 2000 });
    });

    it.each<[string, ComboOfferRow, string]>([
      ['a category', { categoryId: 'category' }, 'offers_combo_selection_ck'],
      [
        'a category and size',
        { categoryId: 'category', sizeId: 'size' },
        'offers_combo_selection_ck',
      ],
      ['price 0', { priceCents: 0 }, 'offers_price_cents_ck'],
      ['an unknown kind', { kind: 'bundle' }, 'offers_kind_ck'],
    ])('rejects a combo with %s (23514)', async (_case, row, constraint) => {
      const resolved = {
        ...row,
        categoryId: row.categoryId === 'category' ? categoryId : null,
        sizeId: row.sizeId === 'size' ? sizeId : null,
      };
      await expect(insertOffer(resolved)).rejects.toMatchObject({ code: '23514', constraint });
    });

    it('keeps the daily price as it was: by category with size, or as a list', async () => {
      const byCategory = await insertOffer({ kind: 'daily_price', categoryId, sizeId });
      const byList = await insertOffer({ kind: 'daily_price' });
      expect([byCategory.rowCount, byList.rowCount]).toEqual([1, 1]);
      await expect(insertOffer({ kind: 'daily_price', sizeId })).rejects.toMatchObject({
        code: '23514',
        constraint: 'offers_size_needs_category_ck',
      });
    });

    it('rejects turning a daily price by category into a combo (23514)', async () => {
      const offerId = await seedDailyPriceOffer(migrator, tenant.id, { categoryId });
      await expect(
        asOwner(() => migrator.query(`update offers set kind = 'combo' where id = $1`, [offerId])),
      ).rejects.toMatchObject({ code: '23514', constraint: 'offers_combo_selection_ck' });
    });
  });

  describe('offer_combo_components', () => {
    it('accepts components by category, by category and size, and as a list', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const pizzas = await insertComponent({
        offerId,
        sortOrder: 0,
        quantity: 2,
        includedToppingCount: 4,
        categoryId,
        sizeId,
      });
      const anySize = await insertComponent({ offerId, sortOrder: 1, categoryId });
      const list = await insertComponent({ offerId, sortOrder: 2, includedToppingCount: 0 });
      expect([pizzas.rowCount, anySize.rowCount, list.rowCount]).toEqual([1, 1, 1]);
    });

    it.each<[string, Partial<ComponentRow>, string]>([
      ['quantity 0', { quantity: 0 }, 'offer_combo_components_quantity_ck'],
      ['a negative quantity', { quantity: -1 }, 'offer_combo_components_quantity_ck'],
      [
        'a negative number of included toppings',
        { includedToppingCount: -1 },
        'offer_combo_components_included_topping_count_ck',
      ],
      ['a negative sort order', { sortOrder: -1 }, 'offer_combo_components_sort_order_ck'],
      [
        'a size without a category',
        { sizeId: 'size' },
        'offer_combo_components_size_needs_category_ck',
      ],
    ])('rejects a component with %s (23514)', async (_case, row, constraint) => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      await expect(
        insertComponent({ ...row, offerId, sizeId: row.sizeId === 'size' ? sizeId : null }),
      ).rejects.toMatchObject({ code: '23514', constraint });
    });

    it('rejects a component of a daily price offer (23503)', async () => {
      const offerId = await seedDailyPriceOffer(migrator, tenant.id);
      await expect(insertComponent({ offerId })).rejects.toMatchObject({
        code: '23503',
        constraint: 'offer_combo_components_tenant_offer_fk',
      });
    });

    it('rejects a component that claims another offer kind (23514)', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      await expect(
        asOwner(() =>
          migrator.query(
            `insert into offer_combo_components (tenant_id, offer_id, offer_kind, sort_order, quantity)
             values ($1, $2, 'daily_price', 0, 1)`,
            [tenant.id, offerId],
          ),
        ),
      ).rejects.toMatchObject({
        code: '23514',
        constraint: 'offer_combo_components_offer_kind_ck',
      });
    });

    it('holds each position once per combo among active components, freed again when archived', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const first = await seedComboComponent(migrator, tenant.id, { offerId, sortOrder: 0 });
      await expect(insertComponent({ offerId, sortOrder: 0 })).rejects.toMatchObject({
        code: '23505',
      });
      await asOwner(() =>
        migrator.query(`update offer_combo_components set archived_at = now() where id = $1`, [
          first,
        ]),
      );
      expect((await insertComponent({ offerId, sortOrder: 0 })).rowCount).toBe(1);
    });
  });

  describe('offer_combo_component_items', () => {
    it('accepts an excluded dish of a category and listed dishes in one or any size', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const byCategory = await seedComboComponent(migrator, tenant.id, { offerId, categoryId });
      const byList = await seedComboComponent(migrator, tenant.id, { offerId, sortOrder: 1 });
      expect((await insertComponentItem(byCategory, itemId, null, 'exclude')).rowCount).toBe(1);
      expect((await insertComponentItem(byList, itemId, sizeId)).rowCount).toBe(1);
      expect((await insertComponentItem(byList, otherItemId, null)).rowCount).toBe(1);
    });

    it('rejects an unknown role (23514)', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const componentId = await seedComboComponent(migrator, tenant.id, { offerId });
      await expect(insertComponentItem(componentId, itemId, null, 'maybe')).rejects.toMatchObject({
        code: '23514',
        constraint: 'offer_combo_component_items_role_ck',
      });
    });

    it('lists a dish at most once per component and size among active rows, freed again when archived', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const componentId = await seedComboComponent(migrator, tenant.id, { offerId });
      const other = await seedComboComponent(migrator, tenant.id, { offerId, sortOrder: 1 });
      const anySize = await seedComboComponentItem(migrator, tenant.id, { componentId, itemId });
      await expect(insertComponentItem(componentId, itemId, null)).rejects.toMatchObject({
        code: '23505',
      });
      await insertComponentItem(componentId, itemId, sizeId);
      await expect(insertComponentItem(componentId, itemId, sizeId)).rejects.toMatchObject({
        code: '23505',
      });
      expect((await insertComponentItem(other, itemId, null)).rowCount).toBe(1);
      await asOwner(() =>
        migrator.query(`update offer_combo_component_items set archived_at = now() where id = $1`, [
          anySize,
        ]),
      );
      expect((await insertComponentItem(componentId, itemId, null)).rowCount).toBe(1);
    });
  });

  describe('offer_combo_included_toppings', () => {
    // Was der Kern als denselben Belag ansieht (trim, NFC, klein), steht genau so in der Datenbank: Jede Ausgabe von
    // `normalizeToppingName` nimmt der CHECK an.
    it.each([
      'Salami',
      '  Peperoni scharf ',
      'KÄSE',
      'Käse',
      'GROẞE OLIVEN',
      'İnci',
      'ΣΟΣ',
      ' Rucola　',
      'Thunfisch\t',
    ])('accepts the normalized name of %j', async (raw) => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const componentId = await seedComboComponent(migrator, tenant.id, { offerId });
      expect((await insertTopping(componentId, normalizeToppingName(raw))).rowCount).toBe(1);
    });

    it.each([
      ['an empty name', ''],
      ['only spaces', '   '],
      ['upper case', 'Salami'],
      ['a leading space', ' salami'],
      ['a trailing space', 'salami '],
      ['a leading tab', '\tsalami'],
      ['a trailing line break', 'salami\n'],
      ['a leading no-break space', ' salami'],
      ['a trailing ideographic space', 'salami　'],
      ['a leading byte order mark', '﻿salami'],
      ['a decomposed umlaut (NFD)', 'käse'],
      ['an upper-case umlaut', 'kÄse'],
      ['a capital sigma', 'σοΣ'],
    ])('rejects a name with %s (23514)', async (_case, name) => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const componentId = await seedComboComponent(migrator, tenant.id, { offerId });
      await expect(insertTopping(componentId, name)).rejects.toMatchObject({
        code: '23514',
        constraint: 'offer_combo_included_toppings_name_ck',
      });
    });

    it('holds a name once per component among active rows, freed again when archived', async () => {
      const offerId = await seedComboOffer(migrator, tenant.id);
      const componentId = await seedComboComponent(migrator, tenant.id, { offerId });
      const other = await seedComboComponent(migrator, tenant.id, { offerId, sortOrder: 1 });
      const name = normalizeToppingName('Salami');
      const first = await seedIncludedTopping(migrator, tenant.id, { componentId, name });
      await expect(
        insertTopping(componentId, normalizeToppingName(' SALAMI')),
      ).rejects.toMatchObject({ code: '23505' });
      expect((await insertTopping(other, name)).rowCount).toBe(1);
      expect((await insertTopping(componentId, normalizeToppingName('Schinken'))).rowCount).toBe(1);
      await asOwner(() =>
        migrator.query(
          `update offer_combo_included_toppings set archived_at = now() where id = $1`,
          [first],
        ),
      );
      expect((await insertTopping(componentId, name)).rowCount).toBe(1);
    });
  });

  it('lets fluvo_app read components, their dishes and included toppings, but never delete them (42501)', async () => {
    const offerId = await seedComboOffer(migrator, tenant.id);
    const componentId = await seedComboComponent(migrator, tenant.id, { offerId, categoryId });
    const componentItemId = await seedComboComponentItem(migrator, tenant.id, {
      componentId,
      itemId,
      role: 'exclude',
    });
    const toppingId = await seedIncludedTopping(migrator, tenant.id, {
      componentId,
      name: 'salami',
    });
    const tables: ReadonlyArray<readonly [string, string]> = [
      ['offer_combo_components', componentId],
      ['offer_combo_component_items', componentItemId],
      ['offer_combo_included_toppings', toppingId],
    ];
    for (const [table, id] of tables) {
      const seen = await runAsTenant(app, tenant.id, () =>
        // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
        app.query(`select id from ${table} where id = $1`, [id]),
      );
      expect(seen.rowCount).toBe(1);
      await expect(
        runAsTenant(app, tenant.id, () => app.query(`delete from ${table} where id = $1`, [id])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });
});
