import { randomUUID } from 'node:crypto';
import { createMenuItem, type CreateMenuItemResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedCategory,
  seedMenu,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// AP-032, Schritt 2: optionale Artikelnummer `item_number` ueber den Kern-Befehl `createMenuItem`
// gegen echtes PostgreSQL. Abnahmekriterium: Nummer optional, EINDEUTIG je Tenant OHNE Gross/klein
// („23A" = „23a", E1), aber zwei Restaurants duerfen dieselbe Nummer tragen (Zwei-Tenant). Eine
// doppelte Nummer im selben Tenant gibt ein TYPISIERTES Ergebnis `item_number_taken` zurueck (nicht
// werfen) und legt KEINEN Artikel und KEIN Ereignis an.
//
// Uhr/ID werden hereingereicht (ADR 0020). Lesezugriffe zur Verifikation als Eigentuemer-Rolle
// unter Tenant-Kontext (`runAsTenant`); geschrieben wird allein durch den Kern-Befehl als `fluvo_app`.

// Die eine Definition des Ergebnisses kommt aus dem Kern (inkl. `item_number_taken`).
type CreateResult = CreateMenuItemResult;

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
// Uhr fest, IDs echt zufaellig: jede Anlage braucht neue IDs (Artikel + Standardvariante).
const deps = { now: () => TUESDAY_NOON_BERLIN, newId: () => randomUUID() };

async function create(
  tenantId: string,
  categoryId: string,
  overrides: { name: string; item_number?: string },
): Promise<CreateResult> {
  return withTenant<CreateResult>(tenantId, (tx) =>
    createMenuItem(
      tx,
      {
        role: 'owner',
        actor: OWNER,
        category_id: categoryId,
        name: overrides.name,
        tax_rate: 'standard',
        variants: [{ name: 'klein', price_cents: 795 }],
        ...(overrides.item_number === undefined ? {} : { item_number: overrides.item_number }),
      },
      deps,
    ),
  );
}

describe('createMenuItem — optional item_number, unique per tenant (case-insensitive, E1)', () => {
  let migrator: DbClient;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let categoryA: string;
  let categoryB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    const menuA = await seedMenu(migrator, tenantA.id);
    categoryA = await seedCategory(migrator, tenantA.id, menuA);
    const menuB = await seedMenu(migrator, tenantB.id);
    categoryB = await seedCategory(migrator, tenantB.id, menuB, { name: 'Pizza B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function itemNumberOf(tenantId: string, itemId: string): Promise<string | null> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ item_number: string | null }>(
        `select item_number from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0]?.item_number ?? null;
    });
  }

  async function itemCount(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from menu_items`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('creates an item with a text number and stores it', async () => {
    const result = await create(tenantA.id, categoryA, {
      name: 'Pizza Salami (erfunden)',
      item_number: '23a',
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await itemNumberOf(tenantA.id, result.itemId)).toBe('23a');
  });

  it('rejects a duplicate number in the same tenant with item_number_taken (no row, no event)', async () => {
    const before = await itemCount(tenantA.id);
    // Gleiche Nummer wie oben (23a) in demselben Tenant → abgelehnt.
    const result = await create(tenantA.id, categoryA, {
      name: 'Pizza Funghi (erfunden)',
      item_number: '23a',
    });
    expect(result).toEqual({ ok: false, error: 'item_number_taken' });
    expect(await itemCount(tenantA.id)).toBe(before);
  });

  it('treats 23A and 23a as the same number (case-insensitive uniqueness, E1)', async () => {
    const first = await create(tenantA.id, categoryA, {
      name: 'Pizza Napoli (erfunden)',
      item_number: 'P7B',
    });
    expect(first.ok).toBe(true);
    const clash = await create(tenantA.id, categoryA, {
      name: 'Pizza Tonno (erfunden)',
      item_number: 'p7b',
    });
    expect(clash).toEqual({ ok: false, error: 'item_number_taken' });
  });

  it('lets two restaurants carry the same number', async () => {
    const inA = await create(tenantA.id, categoryA, {
      name: 'Pizza Hawaii (erfunden)',
      item_number: 'X1',
    });
    const inB = await create(tenantB.id, categoryB, {
      name: 'Doener (B, erfunden)',
      item_number: 'X1',
    });
    expect(inA.ok).toBe(true);
    expect(inB.ok).toBe(true);
  });

  it('still allows an item without a number (optional)', async () => {
    const result = await create(tenantA.id, categoryA, { name: 'Tagesangebot (erfunden)' });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await itemNumberOf(tenantA.id, result.itemId)).toBeNull();
  });
});
