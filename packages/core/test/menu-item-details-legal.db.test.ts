import { changeMenuItemDetails, changeMenuItemLegal, readMenuMaintenance } from '@fluvo/core';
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
import type { ChangeMenuItemDetailsInput, ChangeMenuItemLegalInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Name, Nummer, Kategorie, Allergene und Steuersatz eines Gerichts gegen echtes PostgreSQL (FA-12). Nur der Inhaber;
// jede wirksame Änderung schreibt ein Ereignis mit der Person, ohne Name oder Nummer im Klartext. Allergene und
// Steuersatz nur mit bestätigter Warnung: Weicht der gespeicherte Stand von dem ab, den die Warnung gezeigt hat, gilt
// die Bestätigung nicht. Fremdes sieht aus wie „gibt es nicht“. Erfundene Testdaten.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000001';
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000002';
const deps = { now: () => TUESDAY_NOON_BERLIN };

describe('changeMenuItemDetails and changeMenuItemLegal (real PostgreSQL)', () => {
  let migrator: DbClient;
  let a: SeededTenant;
  let b: SeededTenant;
  let pizza: string;
  let pasta: string;
  let foreignCategory: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Gericht ändern A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Gericht ändern B (erfunden)' });
    const menuA = await seedMenu(migrator, a.id);
    pizza = await seedCategory(migrator, a.id, menuA, { name: 'Pizza (erfunden)', sortOrder: 0 });
    pasta = await seedCategory(migrator, a.id, menuA, { name: 'Pasta (erfunden)', sortOrder: 1 });
    const menuB = await seedMenu(migrator, b.id);
    foreignCategory = await seedCategory(migrator, b.id, menuB, { name: 'Pizza (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function dish(
    tenant: SeededTenant,
    category: string,
    extra: { itemNumber?: string; allergens?: string[]; taxRate?: 'standard' | 'reduced' } = {},
  ): Promise<string> {
    const item = await seedItem(migrator, tenant.id, category, {
      name: `Pizza Test ${randomUUID().slice(0, 8)} (erfunden)`,
      ...extra,
    });
    await seedVariant(migrator, tenant.id, item, { name: 'Standard', priceCents: 900 });
    return item;
  }

  async function stored(tenant: SeededTenant, itemId: string) {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{
        name: string;
        item_number: string | null;
        category_id: string;
        tax_rate: string;
        allergens: string[];
      }>(
        `select name, item_number, category_id, tax_rate, allergens from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0];
    });
  }

  async function events(tenant: SeededTenant, itemId: string) {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ type: string; actor: string; payload: unknown }>(
        `select type, actor, payload from order_events where payload->>'item_id' = $1
          order by occurred_at, id`,
        [itemId],
      );
      return res.rows;
    });
  }

  type Role = 'owner' | 'annahme';
  const who = (role: Role) => ({ role, actor: role === 'owner' ? OWNER : ANNAHME });

  const details = (
    itemId: string,
    change: Omit<ChangeMenuItemDetailsInput, 'role' | 'actor' | 'item_id'>,
    role: Role = 'owner',
  ): ChangeMenuItemDetailsInput => ({ ...who(role), item_id: itemId, ...change });

  describe('changeMenuItemDetails', () => {
    it('renames a dish and writes one event with the person, without the name', async () => {
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { name: 'Pizza Neu (erfunden)' }), deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await stored(a, item))?.name).toBe('Pizza Neu (erfunden)');
      const written = await events(a, item);
      expect(written).toEqual([
        {
          type: 'menu_item.details_changed',
          actor: OWNER,
          payload: {
            item_id: item,
            name_changed: true,
            item_number_changed: false,
            category_changed: false,
          },
        },
      ]);
      expect(JSON.stringify(written)).not.toContain('Pizza Neu');
    });

    it('gives a dish a number, changes it and removes it', async () => {
      const item = await dish(a, pizza);
      const number = `9${randomUUID().slice(0, 4)}`;
      await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { item_number: number }), deps),
      );
      expect((await stored(a, item))?.item_number).toBe(number);
      await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { item_number: null }), deps),
      );
      expect((await stored(a, item))?.item_number).toBeNull();
      expect((await events(a, item)).map((e) => e.payload)).toEqual([
        { item_id: item, name_changed: false, item_number_changed: true, category_changed: false },
        { item_id: item, name_changed: false, item_number_changed: true, category_changed: false },
      ]);
    });

    it('rejects a number another dish has, also in other case, and changes nothing', async () => {
      const number = `7${randomUUID().slice(0, 4)}a`;
      await dish(a, pizza, { itemNumber: number });
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(
          tx,
          details(item, { name: 'Umbenannt (erfunden)', item_number: number.toUpperCase() }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'item_number_taken' });
      const after = await stored(a, item);
      expect(after?.item_number).toBeNull();
      expect(after?.name).not.toBe('Umbenannt (erfunden)');
      expect(await events(a, item)).toEqual([]);
    });

    it('lets a dish take a number that only another tenant uses', async () => {
      const number = `6${randomUUID().slice(0, 4)}`;
      await dish(b, foreignCategory, { itemNumber: number });
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { item_number: number }), deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await stored(a, item))?.item_number).toBe(number);
    });

    it('moves a dish into another category, naming both categories in the event', async () => {
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { category_id: pasta }), deps),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await stored(a, item))?.category_id).toBe(pasta);
      expect((await events(a, item))[0]?.payload).toEqual({
        item_id: item,
        name_changed: false,
        item_number_changed: false,
        category_changed: true,
        category_from: pizza,
        category_to: pasta,
        // Bei jedem Wechsel der Kategorie, auch ohne Groessenpreise (ADR 0054 Nachtrag).
        variants_moved: [],
        variants_archived: [],
      });
    });

    it('answers changed:false for the stored values and writes no event', async () => {
      const number = `5${randomUUID().slice(0, 4)}`;
      const item = await dish(a, pizza, { itemNumber: number });
      const name = (await stored(a, item))?.name ?? '';
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(
          tx,
          details(item, { name, item_number: number, category_id: pizza.toUpperCase() }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: false });
      expect(await events(a, item)).toEqual([]);
    });

    it('answers not_found for a category of another tenant and changes nothing', async () => {
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(
          tx,
          details(item, { name: 'Fremd (erfunden)', category_id: foreignCategory }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect((await stored(a, item))?.category_id).toBe(pizza);
      expect(await events(a, item)).toEqual([]);
    });

    it('answers not_found for a dish of another tenant and changes nothing there', async () => {
      const foreign = await dish(b, foreignCategory);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(foreign, { name: 'Gekapert (erfunden)' }), deps),
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect((await stored(b, foreign))?.name).not.toBe('Gekapert (erfunden)');
      expect(await events(b, foreign)).toEqual([]);
    });

    it('forbids the annahme role and changes nothing', async () => {
      const item = await dish(a, pizza);
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemDetails(tx, details(item, { name: 'Annahme (erfunden)' }, 'annahme'), deps),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect(await events(a, item)).toEqual([]);
    });
  });

  describe('changeMenuItemLegal', () => {
    const legal = (
      itemId: string,
      change: Omit<ChangeMenuItemLegalInput, 'role' | 'actor' | 'item_id'>,
      role: Role = 'owner',
    ): ChangeMenuItemLegalInput => ({ ...who(role), item_id: itemId, ...change });

    it('changes allergens after the confirmed warning and logs before, after and the confirmation', async () => {
      const item = await dish(a, pizza, { allergens: ['gluten', 'milk'] });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(item, {
            allergens: ['gluten', 'milk', 'mustard'],
            warning: { confirmed: true, allergens_before: ['milk', 'gluten'] },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await stored(a, item))?.allergens).toEqual(['gluten', 'milk', 'mustard']);
      expect(await events(a, item)).toEqual([
        {
          type: 'menu_item.allergens_changed',
          actor: OWNER,
          payload: {
            item_id: item,
            from: ['gluten', 'milk'],
            to: ['gluten', 'milk', 'mustard'],
            warning_confirmed: true,
          },
        },
      ]);
    });

    it('changes the tax rate after the confirmed warning', async () => {
      const item = await dish(a, pizza, { taxRate: 'reduced' });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(item, {
            tax_rate: 'standard',
            warning: { confirmed: true, tax_rate_before: 'reduced' },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: true });
      expect((await stored(a, item))?.tax_rate).toBe('standard');
      expect(await events(a, item)).toEqual([
        {
          type: 'menu_item.tax_rate_changed',
          actor: OWNER,
          payload: { item_id: item, from: 'reduced', to: 'standard', warning_confirmed: true },
        },
      ]);
    });

    it('refuses a confirmation of another stand: nothing is written, not even the matching part', async () => {
      const item = await dish(a, pizza, { allergens: ['gluten'], taxRate: 'reduced' });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(item, {
            allergens: [],
            tax_rate: 'standard',
            // Der Steuersatz stimmt, die Allergene hat inzwischen jemand anderes geändert.
            warning: { confirmed: true, allergens_before: ['milk'], tax_rate_before: 'reduced' },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'confirmation_stale' });
      const after = await stored(a, item);
      expect(after?.allergens).toEqual(['gluten']);
      expect(after?.tax_rate).toBe('reduced');
      expect(await events(a, item)).toEqual([]);
    });

    it('answers changed:false when the target is already stored, e.g. after a lost answer', async () => {
      const item = await dish(a, pizza, { allergens: ['gluten'] });
      const body = legal(item, {
        allergens: ['gluten', 'eggs'],
        warning: { confirmed: true, allergens_before: ['gluten'] },
      });
      await withTenant(a.id, (tx) => changeMenuItemLegal(tx, body, deps));
      const again = await withTenant(a.id, (tx) => changeMenuItemLegal(tx, body, deps));
      expect(again).toEqual({ ok: true, changed: false });
      expect(await events(a, item)).toHaveLength(1);
    });

    it('compares allergens as a set: the same members in another order change nothing', async () => {
      const item = await dish(a, pizza, { allergens: ['gluten', 'milk'] });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(item, {
            allergens: ['milk', 'gluten'],
            warning: { confirmed: true, allergens_before: ['gluten', 'milk'] },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: false });
      expect(await events(a, item)).toEqual([]);
    });

    it('answers changed:false for the stored tax rate and writes no event', async () => {
      const item = await dish(a, pizza, { taxRate: 'standard' });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(item, {
            tax_rate: 'standard',
            warning: { confirmed: true, tax_rate_before: 'standard' },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: false });
      expect(await events(a, item)).toEqual([]);
    });

    it('rejects a body without the confirmed warning as invalid input', async () => {
      const item = await dish(a, pizza, { taxRate: 'reduced' });
      // Bewusst an der Typprüfung vorbei: Der Kern prüft seine Eingabe selbst, auch ohne Warnung.
      const unconfirmed = { ...who('owner'), item_id: item, tax_rate: 'standard' };
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(tx, unconfirmed as unknown as ChangeMenuItemLegalInput, deps),
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect((await stored(a, item))?.tax_rate).toBe('reduced');
    });

    it('forbids the annahme role even with a confirmed warning', async () => {
      const item = await dish(a, pizza, { allergens: [] });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(
            item,
            { allergens: ['gluten'], warning: { confirmed: true, allergens_before: [] } },
            'annahme',
          ),
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect((await stored(a, item))?.allergens).toEqual([]);
      expect(await events(a, item)).toEqual([]);
    });

    it('answers not_found for a dish of another tenant and changes nothing there', async () => {
      const foreign = await dish(b, foreignCategory, { allergens: [] });
      const result = await withTenant(a.id, (tx) =>
        changeMenuItemLegal(
          tx,
          legal(foreign, {
            allergens: ['gluten'],
            warning: { confirmed: true, allergens_before: [] },
          }),
          deps,
        ),
      );
      expect(result).toEqual({ ok: false, error: 'not_found' });
      expect((await stored(b, foreign))?.allergens).toEqual([]);
      expect(await events(b, foreign)).toEqual([]);
    });
  });

  describe('readMenuMaintenance', () => {
    it('lists tax rate and allergens of the dishes on the menu, not of archived or foreign ones', async () => {
      const onMenu = await dish(a, pasta, { allergens: ['gluten', 'eggs'], taxRate: 'reduced' });
      const archived = await seedItem(migrator, a.id, pasta, {
        name: 'Lasagne (erfunden)',
        archivedAt: '2026-11-03T18:00:00.000Z',
      });
      const foreign = await dish(b, foreignCategory, { allergens: ['fish'] });
      const read = await withTenant(a.id, (tx) => readMenuMaintenance(tx));
      expect(read.items.find((i) => i.id === onMenu)).toEqual({
        id: onMenu,
        tax_rate: 'reduced',
        allergens: ['gluten', 'eggs'],
        removed_options: [],
        sizes: [],
      });
      expect(read.items.map((i) => i.id)).not.toContain(archived);
      expect(read.items.map((i) => i.id)).not.toContain(foreign);
    });
  });
});
