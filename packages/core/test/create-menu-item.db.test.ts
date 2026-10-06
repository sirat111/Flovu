import { createMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedMenu } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Kern-Befehl `createMenuItem` gegen echtes PostgreSQL (AP-018, ADR 0020: `tx`, Uhr und ID-Erzeuger
// werden hereingereicht, `withTenant` ruft der Aufrufer). Eingabe ist snake_case (AP-017-Konvention)
// und wird am Eingang voll mit Zod geprueft. Domaenenregeln am Datensatz: ohne Preis → `price_missing`
// und KEIN Datensatz; Annahme darf nicht anlegen (`forbidden`); ungueltige Eingabe → `invalid_input`
// und nichts geschrieben; variantenloser Artikel → genau EINE Standardvariante; ID aus dem Erzeuger.
//
// Lesezugriffe zur Verifikation ueber die Eigentuemer-Rolle (`runAsTenant`); geschrieben wird allein
// durch den Kern-Befehl als `fluvo_app` ueber den hereingereichten `tx`.

type CreateResult =
  | { readonly ok: true; readonly itemId: string; readonly variantIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error: 'price_missing' | 'forbidden' | 'invalid_input' | 'not_found';
    };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');

const ITEM_ID = 'c0ffee00-0000-4000-8000-000000000011';
const VARIANT_ID = 'c0ffee00-0000-4000-8000-000000000012';

function makeDeps(ids: readonly string[]) {
  let i = 0;
  return {
    now: () => FIXED_NOW,
    newId: () => {
      const id = ids[i++];
      if (id === undefined) throw new Error('id generator exhausted (erfunden)');
      return id;
    },
  };
}

describe('createMenuItem (core command, real PostgreSQL)', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function countItems(): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from menu_items`);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function countMenuEvents(): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type like 'menu_item.%'`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function variantPrices(itemId: string): Promise<number[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ price_cents: string }>(
        `select price_cents from menu_item_variants where item_id = $1 order by sort_order`,
        [itemId],
      );
      return res.rows.map((r) => Number(r.price_cents));
    });
  }

  it('rejects an item without a price (price_missing), writes no row and no event', async () => {
    const before = await countItems();
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          category_id: categoryId,
          name: 'Ware ohne Preis (erfunden)',
          tax_rate: 'standard',
          allergens: [],
          variants: [],
          default_price_cents: null,
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'price_missing' });
    expect(await countItems()).toBe(before);
    expect(await countMenuEvents()).toBe(0);
  });

  it('rejects creation by annahme (forbidden) and writes nothing', async () => {
    const before = await countItems();
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'annahme',
          actor: annahmeActor,
          category_id: categoryId,
          name: 'Annahme-Ware (erfunden)',
          tax_rate: 'standard',
          allergens: [],
          variants: [{ name: 'klein', price_cents: 500 }],
          default_price_cents: null,
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await countItems()).toBe(before);
  });

  it('rejects invalid input (negative price) with invalid_input and writes nothing', async () => {
    const before = await countItems();
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          category_id: categoryId,
          name: 'Negativ (erfunden)',
          tax_rate: 'standard',
          allergens: [],
          variants: [{ name: 'klein', price_cents: -5 }],
          default_price_cents: null,
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'invalid_input' });
    expect(await countItems()).toBe(before);
  });

  it('rejects an unknown/foreign category_id with not_found and writes nothing', async () => {
    const before = await countItems();
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          category_id: randomUUID(),
          name: 'Falsche Rubrik (erfunden)',
          tax_rate: 'standard',
          allergens: [],
          variants: [{ name: 'klein', price_cents: 500 }],
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countItems()).toBe(before);
    expect(await countMenuEvents()).toBe(0);
  });

  it('creates exactly one standard variant for a sizeless item, using the injected id', async () => {
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          category_id: categoryId,
          name: 'Cola (erfunden)',
          tax_rate: 'reduced',
          allergens: [],
          variants: [],
          default_price_cents: 250,
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.itemId).toBe(ITEM_ID);
    }
    expect(await variantPrices(ITEM_ID)).toEqual([250]);
  });
});
