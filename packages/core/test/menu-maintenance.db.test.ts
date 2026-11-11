import { createMenuItem, readMenuMaintenance } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
  type SeededTenant,
} from '@fluvo/db/testing';
import { MenuMaintenanceSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Lesung der Kartenpflege und wiederholbares Anlegen gegen echtes PostgreSQL. Die Pflege braucht, was die Karte der
// Annahme nicht zeigt: alle Kategorien (auch leere, zum Anlegen) und die von der Karte genommenen Gerichte mit ihren
// Größen und Preisen in Cent (zum Wiederherstellen). Anlegen mit Schlüssel ist wiederholbar: Dieselbe Anfrage noch
// einmal liefert dasselbe Gericht, statt ein zweites anzulegen. Erfundene Testdaten.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const deps = { now: () => TUESDAY_NOON_BERLIN, newId: () => randomUUID() };

describe('readMenuMaintenance (real PostgreSQL)', () => {
  let migrator: DbClient;
  let a: SeededTenant;
  let b: SeededTenant;
  let pizza: string;
  let drinks: string;
  let hawaii: string;
  let hawaiiSmall: string;
  let hawaiiLarge: string;
  let margherita: string;
  let foreignArchived: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Pflege-Lesung A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Pflege-Lesung B (erfunden)' });
    const menuA = await seedMenu(migrator, a.id);
    pizza = await seedCategory(migrator, a.id, menuA, { name: 'Pizza (erfunden)', sortOrder: 0 });
    // Ohne ein Gericht: Die Karte der Annahme zeigt sie nicht, die Pflege braucht sie zum Anlegen.
    drinks = await seedCategory(migrator, a.id, menuA, {
      name: 'Getränke (erfunden)',
      sortOrder: 1,
    });
    margherita = await seedItem(migrator, a.id, pizza, { name: 'Pizza Margherita (erfunden)' });
    await seedVariant(migrator, a.id, margherita, { name: 'Standard', priceCents: 800 });
    hawaii = await seedItem(migrator, a.id, pizza, {
      name: 'Pizza Hawaii (erfunden)',
      itemNumber: '31',
      archivedAt: '2026-11-03T18:00:00.000Z',
    });
    // Absichtlich umgekehrt angelegt: Die Reihenfolge kommt aus `sort_order`, nicht aus der Anlage.
    hawaiiLarge = await seedVariant(migrator, a.id, hawaii, {
      name: 'groß',
      priceCents: 1100,
      sortOrder: 1,
    });
    hawaiiSmall = await seedVariant(migrator, a.id, hawaii, {
      name: 'klein',
      priceCents: 800,
      sortOrder: 0,
    });

    // Gleicher Name bei B: Verwechslung wäre sichtbar.
    const menuB = await seedMenu(migrator, b.id);
    const pizzaB = await seedCategory(migrator, b.id, menuB, { name: 'Pizza (erfunden)' });
    foreignArchived = await seedItem(migrator, b.id, pizzaB, {
      name: 'Pizza Hawaii (erfunden)',
      archivedAt: '2026-11-03T18:00:00.000Z',
    });
    await seedVariant(migrator, b.id, foreignArchived, { name: 'Standard', priceCents: 990 });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('lists every category of the tenant in menu order, also one without a dish', async () => {
    const read = await withTenant(a.id, (tx) => readMenuMaintenance(tx));
    // Die Zahl zaehlt auch das von der Karte genommene Gericht mit (nur eine leere Kategorie laesst sich entfernen).
    expect(read.categories).toEqual([
      {
        id: pizza,
        name: 'Pizza (erfunden)',
        item_count: 2,
        // Die Groessen der Kategorie (ADR 0054); ihr einziger Preis haengt am von der Karte genommenen Gericht.
        sizes: [
          { id: expect.any(String), name: 'klein', priced_items: 1, sole_items: 0 },
          { id: expect.any(String), name: 'groß', priced_items: 1, sole_items: 0 },
        ],
      },
      { id: drinks, name: 'Getränke (erfunden)', item_count: 0, sizes: [] },
    ]);
  });

  it('lists only dishes taken off the menu, with sizes in order and prices in cents', async () => {
    const read = await withTenant(a.id, (tx) => readMenuMaintenance(tx));
    expect(read.archived).toEqual([
      {
        id: hawaii,
        name: 'Pizza Hawaii (erfunden)',
        item_number: '31',
        category_id: pizza,
        archived_at: '2026-11-03T18:00:00.000Z',
        variants: [
          { id: hawaiiSmall, name: 'klein', price_cents: 800 },
          { id: hawaiiLarge, name: 'groß', price_cents: 1100 },
        ],
        options: [],
      },
    ]);
    expect(read.archived.map((i) => i.id)).not.toContain(margherita);
    expect(MenuMaintenanceSchema.safeParse(read).success).toBe(true);
  });

  it('never shows the dishes of another tenant', async () => {
    const read = await withTenant(a.id, (tx) => readMenuMaintenance(tx));
    expect(read.archived.map((i) => i.id)).not.toContain(foreignArchived);
    const readB = await withTenant(b.id, (tx) => readMenuMaintenance(tx));
    expect(readB.archived.map((i) => i.id)).toEqual([foreignArchived]);
    expect(readB.categories.map((c) => c.id)).not.toContain(pizza);
  });
});

describe('createMenuItem with an idempotency key (real PostgreSQL)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let categoryId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator, { name: 'Anlegen mit Schlüssel A (erfunden)' });
    other = await seedTenant(migrator, { name: 'Anlegen mit Schlüssel B (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    categoryId = await seedCategory(migrator, tenant.id, menuId);
    const otherMenu = await seedMenu(migrator, other.id);
    await seedCategory(migrator, other.id, otherMenu);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function input(key: string, name = `Pizza Spezial ${key.slice(0, 8)} (erfunden)`) {
    return {
      role: 'owner' as const,
      actor: OWNER,
      category_id: categoryId,
      name,
      tax_rate: 'reduced' as const,
      default_price_cents: 850,
      idempotency_key: key,
    };
  }

  async function itemsNamed(name: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from menu_items where name = $1`,
        [name],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function eventsWithKey(key: string): Promise<{ type: string; actor: string }[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ type: string; actor: string }>(
        `select type, actor from order_events where idempotency_key = $1`,
        [key],
      );
      return res.rows;
    });
  }

  it('answers a repeat with the same dish and writes neither a second dish nor a second event', async () => {
    const key = randomUUID();
    const first = await withTenant(tenant.id, (tx) => createMenuItem(tx, input(key), deps));
    const again = await withTenant(tenant.id, (tx) => createMenuItem(tx, input(key), deps));
    expect(first.ok).toBe(true);
    expect(again).toEqual(first);
    expect(await itemsNamed(input(key).name)).toBe(1);
    expect(await eventsWithKey(key)).toEqual([{ type: 'menu_item.created', actor: OWNER }]);
  });

  it('rejects a key already used for another kind of event and writes nothing', async () => {
    const key = randomUUID();
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(
        `insert into order_events (tenant_id, type, actor, idempotency_key, payload)
         values ($1, 'menu_item.archived', $2, $3, '{}'::jsonb)`,
        [tenant.id, OWNER, key],
      );
    });
    const result = await withTenant(tenant.id, (tx) => createMenuItem(tx, input(key), deps));
    expect(result).toEqual({ ok: false, error: 'idempotency_key_reused' });
    expect(await itemsNamed(input(key).name)).toBe(0);
  });

  it('treats the same key of another tenant as unused', async () => {
    const key = randomUUID();
    const first = await withTenant(tenant.id, (tx) => createMenuItem(tx, input(key), deps));
    expect(first.ok).toBe(true);
    const otherCategory = await runAsTenant(migrator, other.id, async () => {
      const res = await migrator.query<{ id: string }>(`select id from menu_categories limit 1`);
      return res.rows[0]?.id ?? '';
    });
    const atOther = await withTenant(other.id, (tx) =>
      createMenuItem(tx, { ...input(key), category_id: otherCategory }, deps),
    );
    expect(atOther.ok).toBe(true);
    if (first.ok && atOther.ok) expect(atOther.itemId).not.toBe(first.itemId);
  });

  it('still checks the role before it looks at the key', async () => {
    const key = randomUUID();
    await withTenant(tenant.id, (tx) => createMenuItem(tx, input(key), deps));
    const asAnnahme = await withTenant(tenant.id, (tx) =>
      createMenuItem(tx, { ...input(key), role: 'annahme' }, deps),
    );
    expect(asAnnahme).toEqual({ ok: false, error: 'forbidden' });
  });
});
