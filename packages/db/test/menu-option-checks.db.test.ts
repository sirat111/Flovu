import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from './helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedOption, seedVariant } from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Invarianten der Options-Aufpreise am DB-Boden (AP-021, Migration 0004), nicht nur im Kern:
//  - `surcharge_cents >= 0` (CHECK, 23514) — 0 ist erlaubt (kostenloses Extra bewusst gepflegt);
//  - `unique (tenant_id, option_id, variant_id)` — EIN Satz je Paar (23505, Runde 54);
//  - die dreispaltigen Fremdschluessel `(tenant_id, item_id, option_id)` und
//    `(tenant_id, item_id, variant_id)` binden Extra UND Groesse an DENSELBEN Artikel und denselben
//    Tenant → eine Option/Variante aus einem anderen Artikel ODER einem anderen Tenant scheitert mit
//    23503 (foreign_key_violation).
// Gesaet als Eigentuemer (`fluvo_migrator`) unter Tenant-Kontext (FORCE RLS bleibt aktiv). ROT aus dem
// richtigen Grund, solange Migration 0004 die Tabellen/CHECKs/FKs nicht angelegt hat (seedOption
// scheitert dann bereits mit „relation does not exist").

async function insertPriceCode(
  migrator: Client,
  tenantId: string,
  row: {
    readonly itemId: string;
    readonly optionId: string;
    readonly variantId: string;
    readonly surchargeCents: number;
  },
): Promise<string | undefined> {
  return runAsTenant(migrator, tenantId, () =>
    migrator.query(
      `insert into menu_option_variant_prices
         (id, tenant_id, item_id, option_id, variant_id, surcharge_cents)
       values ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), tenantId, row.itemId, row.optionId, row.variantId, row.surchargeCents],
    ),
  ).then(
    () => undefined,
    (e: unknown) => (e as { code?: string }).code,
  );
}

describe('menu_option_variant_prices CHECK / UNIQUE / composite FK', () => {
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let itemA: string;
  let variantA1: string;
  let variantA2: string;
  let optionA1: string;
  let optionA2: string;
  let itemB: string; // zweiter Artikel IM SELBEN Tenant (artikelfremd)
  let variantB: string;
  let optionB: string;
  let foreignOption: string; // Option eines ANDEREN Tenants
  let foreignVariant: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Pruef-A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Pruef-B (erfunden)' });

    const menuA = await seedMenu(migrator, tenantA.id);
    const catA = await seedCategory(migrator, tenantA.id, menuA);
    itemA = await seedItem(migrator, tenantA.id, catA, { name: 'Pizza A (erfunden)' });
    variantA1 = await seedVariant(migrator, tenantA.id, itemA, { name: 'klein', priceCents: 795 });
    variantA2 = await seedVariant(migrator, tenantA.id, itemA, { name: 'gross', priceCents: 1195 });
    optionA1 = await seedOption(migrator, tenantA.id, itemA, { name: 'extra Zwiebeln (erfunden)' });
    optionA2 = await seedOption(migrator, tenantA.id, itemA, { name: 'extra Kaese (erfunden)' });

    itemB = await seedItem(migrator, tenantA.id, catA, { name: 'Salat A (erfunden)' });
    variantB = await seedVariant(migrator, tenantA.id, itemB, {
      name: 'Standard',
      priceCents: 650,
    });
    optionB = await seedOption(migrator, tenantA.id, itemB, { name: 'extra Dressing (erfunden)' });

    const menuB = await seedMenu(migrator, tenantB.id);
    const catB = await seedCategory(migrator, tenantB.id, menuB);
    const itemFB = await seedItem(migrator, tenantB.id, catB, { name: 'Pizza B (erfunden)' });
    foreignVariant = await seedVariant(migrator, tenantB.id, itemFB, { name: 'klein' });
    foreignOption = await seedOption(migrator, tenantB.id, itemFB, {
      name: 'extra Pilze (erfunden)',
    });
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('rejects surcharge_cents = -1 (CHECK 23514)', async () => {
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA1,
      variantId: variantA1,
      surchargeCents: -1,
    });
    expect(code).toBe('23514');
  });

  it('accepts surcharge_cents = 0 (a deliberately free extra)', async () => {
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA2,
      variantId: variantA2,
      surchargeCents: 0,
    });
    expect(code).toBeUndefined();
  });

  it('rejects a second rate for the same (option_id, variant_id) pair (UNIQUE 23505)', async () => {
    const first = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA1,
      variantId: variantA1,
      surchargeCents: 100,
    });
    expect(first).toBeUndefined();
    const second = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA1,
      variantId: variantA1,
      surchargeCents: 200,
    });
    expect(second).toBe('23505');
  });

  it('rejects a variant that belongs to another item (composite FK 23503)', async () => {
    // item_id = itemA, aber variant_id gehoert zu itemB → (tenant, itemA, variantB) existiert nicht.
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA2,
      variantId: variantB,
      surchargeCents: 100,
    });
    expect(code).toBe('23503');
  });

  it('rejects an option that belongs to another item (composite FK 23503)', async () => {
    // item_id = itemA, aber option_id gehoert zu itemB → (tenant, itemA, optionB) existiert nicht.
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionB,
      variantId: variantA2,
      surchargeCents: 100,
    });
    expect(code).toBe('23503');
  });

  it('rejects an option from another tenant (composite FK includes tenant_id, 23503)', async () => {
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: foreignOption,
      variantId: variantA1,
      surchargeCents: 100,
    });
    expect(code).toBe('23503');
  });

  it('rejects a variant from another tenant (composite FK includes tenant_id, 23503)', async () => {
    const code = await insertPriceCode(migrator, tenantA.id, {
      itemId: itemA,
      optionId: optionA2,
      variantId: foreignVariant,
      surchargeCents: 100,
    });
    expect(code).toBe('23503');
  });
});
