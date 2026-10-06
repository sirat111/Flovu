import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// RLS und Rechte je neuer Karten-Tabelle (AP-018, architect-Entscheidung 5/6). Jede Tabelle hat
// ENABLE **und** FORCE ROW LEVEL SECURITY. Die Laufzeitrolle `fluvo_app` hat SELECT/INSERT/UPDATE,
// aber KEIN DELETE (Entfernen = Archivieren, Runde 59 — endgueltig geloescht wird nichts).
// `menus` hat `unique (tenant_id)` (genau eine Karte je Tenant, [FEST 3]).
// Rot aus dem richtigen Grund, solange Migration 0001 die Tabellen/RLS/Grants nicht angelegt hat.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const TABLES = ['menus', 'menu_categories', 'menu_items', 'menu_item_variants'] as const;

describe('menu tables RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it.each(TABLES)('table %s has RLS enabled and forced', async (table) => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    expect(row).toBeDefined();
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  async function priv(table: string, privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, $2, $3) as has`,
      [APP_ROLE, `public.${table}`, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  it.each(TABLES)('grants fluvo_app SELECT/INSERT/UPDATE but never DELETE on %s', async (table) => {
    expect(await priv(table, 'SELECT')).toBe(true);
    expect(await priv(table, 'INSERT')).toBe(true);
    expect(await priv(table, 'UPDATE')).toBe(true);
    expect(await priv(table, 'DELETE')).toBe(false);
  });
});

describe('menu tables — no DELETE at runtime, unique menu per tenant', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let menuId: string;
  let categoryId: string;
  let itemId: string;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId);
    await seedVariant(migrator, tenant.id, itemId);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('denies DELETE on menu_items (SQLSTATE 42501 — archiving instead of deleting)', async () => {
    await expect(
      runAsTenant(app, tenant.id, () =>
        app.query(`delete from menu_items where id = $1`, [itemId]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('enforces exactly one menu per tenant (unique (tenant_id), 23505)', async () => {
    await expect(seedMenu(migrator, tenant.id)).rejects.toMatchObject({ code: '23505' });
  });

  it('rejects an unknown tax_rate via the DB CHECK (defence in depth, 23514)', async () => {
    await expect(
      runAsTenant(migrator, tenant.id, () =>
        migrator.query(
          `insert into menu_items (tenant_id, category_id, name, tax_rate, allergens, available)
           values ($1, $2, 'Falschsteuer (erfunden)', '16', '[]'::jsonb, true)`,
          [tenant.id, categoryId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23514' });
  });
});
