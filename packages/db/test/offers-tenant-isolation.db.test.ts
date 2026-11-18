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

// Zwei-Tenant-Test der Angebote (Regel 6, Skill fluvo-multi-tenant) gegen echtes PostgreSQL: Restaurant A liest als
// fluvo_app nie Angebote von B. Seit fluvo_app Angebote anlegen und spaltenweise aendern darf (ADR 0065 Punkt 2,
// Migration 0043), prueft dieser Test das Schreiben auch als Laufzeitrolle: A erreicht keine Zeile von B, und ein
// Einfuegen unter der tenant_id von B scheitert an der Policy, nicht an fehlenden Rechten. Die Faelle ueber den
// Seed-Weg (Eigentuemer unter dem Tenant-Kontext von A, FORCE RLS gilt auch dort) bleiben: ein Angebot von A kann auf
// kein Gericht, keine Kategorie und keine Groesse von B zeigen (zusammengesetzte Fremdschluessel ueber `tenant_id`).

interface SeededSide {
  readonly categoryId: string;
  readonly sizeId: string;
  readonly itemId: string;
  readonly offerId: string;
  readonly offerItemId: string;
}

async function seedSide(migrator: Client, tenantId: string): Promise<SeededSide> {
  const menuId = await seedMenu(migrator, tenantId);
  const categoryId = await seedCategory(migrator, tenantId, menuId, { name: 'Pizza' });
  const sizeId = await seedCategorySize(migrator, tenantId, categoryId, { name: '28 cm' });
  const itemId = await seedItem(migrator, tenantId, categoryId, { name: 'Pizza (erfunden)' });
  const offerId = await seedDailyPriceOffer(migrator, tenantId, { categoryId, sizeId });
  const offerItemId = await seedOfferItem(migrator, tenantId, { offerId, itemId, role: 'exclude' });
  return { categoryId, sizeId, itemId, offerId, offerItemId };
}

describe('offers tenant isolation (fluvo_app)', () => {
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

  async function idsAs(tenantId: string, table: 'offers' | 'offer_items'): Promise<string[]> {
    return runAsTenant(app, tenantId, async () => {
      // Tabellenname aus einer festen Testliste, kein Nutzer-Input.
      const res = await app.query<{ id: string }>(`select id from ${table}`);
      return res.rows.map((row) => row.id);
    });
  }

  it('A sees only its own offers and offer items, never those of B', async () => {
    expect(await idsAs(tenantA.id, 'offers')).toEqual([sideA.offerId]);
    expect(await idsAs(tenantA.id, 'offer_items')).toEqual([sideA.offerItemId]);
    expect(await idsAs(tenantB.id, 'offers')).toEqual([sideB.offerId]);
    expect(await idsAs(tenantB.id, 'offer_items')).toEqual([sideB.offerItemId]);
  });

  it("A cannot change B's offer or offer item (no row reached)", async () => {
    const changed = await runAsTenant(migrator, tenantA.id, async () => {
      const offer = await migrator.query(`update offers set active = false where id = $1`, [
        sideB.offerId,
      ]);
      const item = await migrator.query(
        `update offer_items set archived_at = now() where id = $1`,
        [sideB.offerItemId],
      );
      return [offer.rowCount, item.rowCount];
    });
    expect(changed).toEqual([0, 0]);
  });

  it("A cannot insert an offer or offer item under B's tenant_id (RLS, 42501)", async () => {
    const attempts: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      [
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'daily_price', 'Schmuggel (erfunden)', 500, '{1}', '{pickup}')`,
        [tenantB.id],
      ],
      [
        `insert into offer_items (tenant_id, offer_id, item_id, role) values ($1, $2, $3, 'include')`,
        [tenantB.id, sideB.offerId, sideB.itemId],
      ],
    ];
    for (const [query, params] of attempts) {
      await expect(
        runAsTenant(migrator, tenantA.id, () => migrator.query(query, [...params])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  it('fluvo_app in A changes no offer or offer item of B (0 rows), but its own', async () => {
    const changed = await runAsTenant(app, tenantA.id, async () => {
      const offer = await app.query(`update offers set active = false where id = $1`, [
        sideB.offerId,
      ]);
      const item = await app.query(`update offer_items set archived_at = now() where id = $1`, [
        sideB.offerItemId,
      ]);
      const own = await app.query(`update offers set price_cents = 690 where id = $1`, [
        sideA.offerId,
      ]);
      return [offer.rowCount, item.rowCount, own.rowCount];
    });
    expect(changed).toEqual([0, 0, 1]);
    const untouched = await runAsTenant(app, tenantB.id, async () => {
      const offer = await app.query<{ active: boolean }>(
        `select active from offers where id = $1`,
        [sideB.offerId],
      );
      const item = await app.query<{ archived: boolean }>(
        `select archived_at is not null as archived from offer_items where id = $1`,
        [sideB.offerItemId],
      );
      return [offer.rows[0]?.active, item.rows[0]?.archived];
    });
    expect(untouched).toEqual([true, false]);
  });

  it("fluvo_app in A inserts under its own tenant_id, never under B's (RLS policy, 42501)", async () => {
    const own = await runAsTenant(app, tenantA.id, () =>
      app.query(
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'daily_price', 'Eigenes Angebot (erfunden)', 500, '{1}', '{pickup}')`,
        [tenantA.id],
      ),
    );
    expect(own.rowCount).toBe(1);

    const attempts: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      [
        `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types)
         values ($1, 'daily_price', 'Schmuggel (erfunden)', 500, '{1}', '{pickup}')`,
        [tenantB.id],
      ],
      [
        `insert into offer_items (tenant_id, offer_id, item_id, role) values ($1, $2, $3, 'include')`,
        [tenantB.id, sideB.offerId, sideB.itemId],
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

  it("A cannot point an offer at B's category or size (23503)", async () => {
    const insertOffer = (categoryId: string, sizeId: string | null) =>
      runAsTenant(migrator, tenantA.id, () =>
        migrator.query(
          `insert into offers (tenant_id, kind, name, price_cents, weekdays, order_types, category_id, size_id)
           values ($1, 'daily_price', 'Fremdgriff (erfunden)', 500, '{1}', '{pickup}', $2, $3)`,
          [tenantA.id, categoryId, sizeId],
        ),
      );
    await expect(insertOffer(sideB.categoryId, null)).rejects.toMatchObject({ code: '23503' });
    await expect(insertOffer(sideA.categoryId, sideB.sizeId)).rejects.toMatchObject({
      code: '23503',
    });
  });

  it("A cannot point an offer item at B's offer, dish or size (23503)", async () => {
    const insertOfferItem = (offerId: string, itemId: string, sizeId: string | null) =>
      runAsTenant(migrator, tenantA.id, () =>
        migrator.query(
          `insert into offer_items (tenant_id, offer_id, item_id, size_id, role)
           values ($1, $2, $3, $4, 'include')`,
          [tenantA.id, offerId, itemId, sizeId],
        ),
      );
    await expect(insertOfferItem(sideB.offerId, sideA.itemId, null)).rejects.toMatchObject({
      code: '23503',
    });
    await expect(insertOfferItem(sideA.offerId, sideB.itemId, null)).rejects.toMatchObject({
      code: '23503',
    });
    await expect(insertOfferItem(sideA.offerId, sideA.itemId, sideB.sizeId)).rejects.toMatchObject({
      code: '23503',
    });
  });

  it.each(['offers', 'offer_items'])(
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
