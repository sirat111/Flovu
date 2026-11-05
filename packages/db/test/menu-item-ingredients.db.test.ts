import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedIngredient,
  seedItem,
  seedMenu,
  seedVariant,
} from './helpers/seed-menu.js';
import { seedOrder, seedOrderItem, seedTenant, type SeededTenant } from './helpers/seed.js';

// Zutaten je Gericht und die eingefrorenen Weglassungen (ADR 0049, Migration 0019) am DB-Boden, gegen
// echtes PostgreSQL. Zwei-Tenant-Fall als `fluvo_app`, weil RLS sonst nicht greift; gesaet wird als
// Eigentuemer unter Tenant-Kontext. Erfundene Testdaten.

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string }).code;
}

interface Side {
  readonly itemId: string;
  readonly ingredientId: string;
}

async function seedSide(migrator: Client, tenantId: string, name: string): Promise<Side> {
  const menuId = await seedMenu(migrator, tenantId);
  const categoryId = await seedCategory(migrator, tenantId, menuId);
  const itemId = await seedItem(migrator, tenantId, categoryId, { name: 'Pizza (erfunden)' });
  await seedVariant(migrator, tenantId, itemId);
  const ingredientId = await seedIngredient(migrator, tenantId, itemId, {
    name,
    creditCents: 50,
  });
  return { itemId, ingredientId };
}

describe('menu_item_ingredients', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let sideA: Side;
  let sideB: Side;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    sideA = await seedSide(migrator, tenantA.id, 'Champignons A (erfunden)');
    sideB = await seedSide(migrator, tenantB.id, 'Champignons B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function insertAs(
    client: Client,
    tenantId: string,
    row: { readonly itemId: string; readonly creditCents?: number },
  ): Promise<string | undefined> {
    return runAsTenant(client, tenantId, () =>
      client.query(
        `insert into menu_item_ingredients (tenant_id, item_id, name, credit_cents)
         values ($1, $2, 'Zutat (erfunden)', $3)`,
        [tenantId, row.itemId, row.creditCents ?? 0],
      ),
    ).then(() => undefined, codeOf);
  }

  it('shows tenant A only its own ingredients, never those of tenant B', async () => {
    const seen = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>('select id from menu_item_ingredients');
      return res.rows.map((row) => row.id);
    });
    expect(seen).toContain(sideA.ingredientId);
    expect(seen).not.toContain(sideB.ingredientId);

    const byForeignId = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query('select id from menu_item_ingredients where id = $1', [
        sideB.ingredientId,
      ]);
      return res.rows.length;
    });
    expect(byForeignId).toBe(0);
  });

  it('denies reading without a tenant context', async () => {
    const fresh = await connectApp();
    try {
      await expect(fresh.query('select id from menu_item_ingredients')).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });

  it('is read-only for the runtime role until the owner page brings its grants', async () => {
    expect(await insertAs(app, tenantA.id, { itemId: sideA.itemId })).toBe('42501');
    const update = runAsTenant(app, tenantA.id, () =>
      app.query('update menu_item_ingredients set credit_cents = 1 where id = $1', [
        sideA.ingredientId,
      ]),
    );
    await expect(update).rejects.toMatchObject({ code: '42501' });
    const remove = runAsTenant(app, tenantA.id, () =>
      app.query('delete from menu_item_ingredients where id = $1', [sideA.ingredientId]),
    );
    await expect(remove).rejects.toMatchObject({ code: '42501' });
  });

  it('accepts a credit of 0 and rejects a negative one (CHECK 23514)', async () => {
    expect(await insertAs(migrator, tenantA.id, { itemId: sideA.itemId, creditCents: 0 })).toBe(
      undefined,
    );
    expect(await insertAs(migrator, tenantA.id, { itemId: sideA.itemId, creditCents: -1 })).toBe(
      '23514',
    );
  });

  it('defaults the credit to 0 when nothing was set', async () => {
    const id = randomUUID();
    const credit = await runAsTenant(migrator, tenantA.id, async () => {
      await migrator.query(
        `insert into menu_item_ingredients (id, tenant_id, item_id, name)
         values ($1, $2, $3, 'Zutat ohne Wert (erfunden)')`,
        [id, tenantA.id, sideA.itemId],
      );
      const res = await migrator.query<{ credit_cents: number }>(
        'select credit_cents from menu_item_ingredients where id = $1',
        [id],
      );
      return res.rows[0]?.credit_cents;
    });
    expect(credit).toBe(0);
  });

  it('rejects an ingredient on an item of another tenant (composite FK 23503)', async () => {
    expect(await insertAs(migrator, tenantA.id, { itemId: sideB.itemId })).toBe('23503');
  });

  it('rejects writing a row of another tenant (RLS 42501)', async () => {
    const code = await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(
        `insert into menu_item_ingredients (tenant_id, item_id, name)
         values ($1, $2, 'Fremde Zutat (erfunden)')`,
        [tenantB.id, sideB.itemId],
      ),
    ).then(() => undefined, codeOf);
    expect(code).toBe('42501');
  });

  it('has a unique over (tenant_id, item_id, id) and an index starting with tenant_id', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'menu_item_ingredients'`,
    );
    const defs = res.rows.map((row) => row.indexdef.toLowerCase());
    expect(
      defs.some((def) => def.includes('unique') && def.includes('(tenant_id, item_id, id)')),
    ).toBe(true);
    expect(defs.some((def) => def.includes('(tenant_id, item_id)'))).toBe(true);
  });
});

describe('order_items frozen removals', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    orderId = await seedOrder(migrator, tenant.id, randomUUID());
    await seedOrderItem(migrator, tenant.id, orderId, { positionNo: 1 });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('defaults an existing position to no removals and no credit', async () => {
    const row = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ removals_snapshot: unknown; credit_cents: number }>(
        'select removals_snapshot, credit_cents from order_items where order_id = $1',
        [orderId],
      );
      return res.rows[0];
    });
    expect(row).toEqual({ removals_snapshot: [], credit_cents: 0 });
  });

  it('rejects a negative credit on a position (CHECK 23514)', async () => {
    const code = await runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_items
           (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity,
            unit_price_cents, tax_rate, line_total_cents, credit_cents)
         values ($1, $2, 1, 2, 'Pizza (erfunden)', 1, 795, 'reduced', 795, -1)`,
        [tenant.id, orderId],
      ),
    ).then(() => undefined, codeOf);
    expect(code).toBe('23514');
  });
});
