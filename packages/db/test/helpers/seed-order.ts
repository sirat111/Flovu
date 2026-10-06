import type { Client } from 'pg';
import { runAsTenant } from './db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from './seed-menu.js';

// Test-Seeds fuer den Bestell-Durchstich (AP-019), aufbauend auf den Karten-Seeds (seed-menu.ts).
// Alles als Eigentuemer-Rolle (`fluvo_migrator`) unter gesetztem Tenant-Kontext (`set_config`), so
// dass RLS aktiv bleibt (FORCE gilt auch fuer den Eigentuemer). Erfundene, erkennbar unechte
// Testdaten; keine Personendaten. `createOrder` selbst schreibt die Bestell-Zeilen — dieser Helper
// legt nur die Karte an, gegen die `createOrder` prueft, und stellt Tenant-Einstellungen ein.
//
// In Phase 2 existieren weder die Bestell-Tabellen noch die neuen `tenants`-Spalten; die Aufrufe, die
// sie brauchen (setRequireNameTakeaway), scheitern dann aus dem richtigen Grund (fehlende Spalte).
// Die Karten-Seeds laufen gegen die bereits vorhandenen AP-018-Tabellen.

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

// Stellt `tenants.require_name_takeaway` ein (Standard false). Fuer FA-05-T16: Pflichtname bei
// Mitnehmen nur, wenn diese Einstellung aktiv ist.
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
