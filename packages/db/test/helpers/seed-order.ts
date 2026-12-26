import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';
import { seedAlwaysOpen } from './seed-delivery.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from './seed-menu.js';
import { seedTenant } from './seed.js';

// Test-Seeds fuer Bestellungen, aufbauend auf den Karten-Seeds (seed-menu.ts). Alles als
// Eigentuemer-Rolle (`fluvo_migrator`) unter gesetztem Tenant-Kontext (`set_config`), so dass RLS
// aktiv bleibt (FORCE gilt auch fuer den Eigentuemer). Erfundene, erkennbar unechte Testdaten; keine
// Personendaten. `createOrder` selbst schreibt die Bestell-Zeilen — dieser Helper legt nur die Karte
// an, gegen die `createOrder` prueft, und stellt Tenant-Einstellungen ein.

export interface MenuTree {
  readonly menuId: string;
  readonly categoryId: string;
}

// Legt die eine Karte je Tenant samt einer Rubrik an (genau eine Karte je Tenant, [FEST 3]).
export async function seedMenuTree(migrator: Client, tenantId: string): Promise<MenuTree> {
  const menuId = await seedMenu(migrator, tenantId);
  const categoryId = await seedCategory(migrator, tenantId, menuId);
  return { menuId, categoryId };
}

export interface OrderableItem {
  readonly itemId: string;
  readonly variantId: string;
}

// Legt einen bestellbaren Artikel mit genau einer Variante an und gibt die IDs zurueck, die
// `createOrder` in den Positionen referenziert.
export async function seedOrderableItem(
  migrator: Client,
  tenantId: string,
  categoryId: string,
  overrides: {
    readonly name?: string;
    readonly taxRate?: 'standard' | 'reduced';
    readonly available?: boolean;
    readonly archivedAt?: string | null;
    readonly priceCents?: number;
    readonly variantName?: string;
  } = {},
): Promise<OrderableItem> {
  const itemId = await seedItem(migrator, tenantId, categoryId, {
    name: overrides.name ?? 'Pizza Margherita (erfunden)',
    taxRate: overrides.taxRate ?? 'standard',
    available: overrides.available ?? true,
    archivedAt: overrides.archivedAt ?? null,
  });
  const variantId = await seedVariant(migrator, tenantId, itemId, {
    name: overrides.variantName ?? 'klein',
    priceCents: overrides.priceCents ?? 795,
  });
  return { itemId, variantId };
}

export interface OrderableTenant {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

// Frischer Tenant mit Karte und einem bestellbaren Artikel, rund um die Uhr geoeffnet — fuer Tests, die je
// Fall einen eigenen Tenant brauchen, damit sich Zustaende (Schichten, Abschluesse) nicht gegenseitig
// beeinflussen.
export async function seedOrderableTenant(
  migrator: Client,
  label: string,
  itemOverrides: Parameters<typeof seedOrderableItem>[3] = {},
): Promise<OrderableTenant> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(
    migrator,
    tenant.id,
    tree.categoryId,
    itemOverrides,
  );
  return { tenantId: tenant.id, itemId, variantId };
}

// Anzahl der Bestellungen, die der Tenant unter RLS sieht.
export async function countOrders(client: Client, tenantId: string): Promise<number> {
  return runAsTenant(client, tenantId, async () => {
    const res = await client.query<{ n: string }>(`select count(*)::text as n from orders`);
    return Number(res.rows[0]?.n ?? '0');
  });
}

// Stellt `tenants.require_name_takeaway` ein (Standard false). Steuert nur den Hinweis der Vorschau, ob
// bei Mitnehmen ein Name erwartet wird; das Anlegen sperrt sie nie (Q62).
export async function setRequireNameTakeaway(
  migrator: Client,
  tenantId: string,
  value: boolean,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(`update tenants set require_name_takeaway = $2 where id = $1`, [
      tenantId,
      value,
    ]);
  });
}

// Haengt jeder Fassung einer Bestellung (oder nur der genannten) eine Position an: die letzte Zeile noch einmal, ohne
// Groesse, Artikelnummer, Angebot und Kombi, mit den uebergebenen Abweichungen. So entstehen kaputte Zeilen,
// wie sie der Kern nie schreibt. Anfuegen statt aendern, weil die Datenbank das Aendern gespeicherter Positionen mit
// jeder Rolle ablehnt (Migration 0076).
export async function appendOrderItemCopy(
  migrator: Client,
  tenantId: string,
  orderId: string,
  changes: {
    readonly revision?: number;
    // Die Spalten erlauben jedes JSON; der Kern verlangt ein Array bestimmter Form und bricht sonst laut ab.
    readonly optionsSnapshot?: unknown;
    readonly removalsSnapshot?: unknown;
    readonly lineTotalCents?: number;
  },
): Promise<void> {
  const json = (value: unknown) => (value === undefined ? null : JSON.stringify(value));
  await runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(
      `insert into order_items
         (tenant_id, order_id, revision, position_no, item_name_snapshot, quantity, unit_price_cents, tax_rate,
          tax_cents, choices_snapshot, options_snapshot, removals_snapshot, credit_cents, line_total_cents)
       select distinct on (revision)
              tenant_id, order_id, revision, position_no + 1, item_name_snapshot, quantity, unit_price_cents, tax_rate,
              tax_cents, choices_snapshot, coalesce($4::jsonb, options_snapshot),
              coalesce($5::jsonb, removals_snapshot), credit_cents, coalesce($6::int, line_total_cents)
         from order_items
        where tenant_id = $1 and order_id = $2 and ($3::int is null or revision = $3::int)
        order by revision, position_no desc`,
      [
        tenantId,
        orderId,
        changes.revision ?? null,
        json(changes.optionsSnapshot),
        json(changes.removalsSnapshot),
        changes.lineTotalCents ?? null,
      ],
    );
    if ((res.rowCount ?? 0) === 0) throw new Error('setup: no order item to copy');
  });
}
