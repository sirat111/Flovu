import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import {
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedItem,
  seedMenu,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Laufzeit-Verhalten der Pflicht-Auswahl am Gericht (fluvo_app, Migration 0032, ADR 0055): Gruppenname je Gericht,
// Optionsname je Gruppe eindeutig ohne Gross/klein unter den aktiven; Aufpreis nie negativ; nie DELETE; ohne
// Tenant-Kontext keine Zeile. Die reinen Rechte stehen in grants-matrix.db.test.ts.

describe('menu_item_choice_groups and menu_item_choices at runtime (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;
  let itemId: string;
  let otherItemId: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId);
    itemId = await seedItem(migrator, tenant.id, categoryId);
    otherItemId = await seedItem(migrator, tenant.id, categoryId);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  const asApp = (statement: string, params: readonly unknown[]) =>
    runAsTenant(app, tenant.id, () => app.query(statement, [...params]));

  it('keeps a group name unique per dish regardless of case, and frees it when archived', async () => {
    const insert = (dish: string, name: string) =>
      asApp(
        `insert into menu_item_choice_groups (tenant_id, item_id, name) values ($1, $2, $3) returning id`,
        [tenant.id, dish, name],
      );
    const first = await insert(itemId, 'Sauce');
    await expect(insert(itemId, 'SAUCE')).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_item_choice_groups_tenant_item_name_uq',
    });
    expect((await insert(otherItemId, 'Sauce')).rowCount).toBe(1);
    await asApp(`update menu_item_choice_groups set archived_at = now() where id = $1`, [
      first.rows[0]?.id,
    ]);
    expect((await insert(itemId, 'Sauce')).rowCount).toBe(1);
  });

  it('keeps a choice name unique per group, and refuses a negative surcharge (23514)', async () => {
    const groupId = await seedChoiceGroup(migrator, tenant.id, itemId, { name: 'Brot' });
    const insert = (name: string, cents: number) =>
      asApp(
        `insert into menu_item_choices (tenant_id, item_id, group_id, name, surcharge_cents)
         values ($1, $2, $3, $4, $5)`,
        [tenant.id, itemId, groupId, name, cents],
      );
    await insert('Weißbrot', 0);
    await expect(insert('Weißbrot', 0)).rejects.toMatchObject({
      code: '23505',
      constraint: 'menu_item_choices_tenant_group_name_uq',
    });
    await expect(insert('Vollkorn', -1)).rejects.toMatchObject({ code: '23514' });
  });

  // Seit Migration 0033 benennt der Inhaber Gruppe und Option um (ADR 0055); Gericht, Gruppe und Reihenfolge bleiben.
  it('denies DELETE and keeps dish, group and order of a choice fixed (42501), but allows a new name', async () => {
    const groupId = await seedChoiceGroup(migrator, tenant.id, itemId, { name: 'Nudeln' });
    const choiceId = await seedChoice(migrator, tenant.id, { itemId, groupId, name: 'Penne' });
    for (const [statement, id] of [
      ['delete from menu_item_choices where id = $1', choiceId],
      ['delete from menu_item_choice_groups where id = $1', groupId],
      ['update menu_item_choices set group_id = id where id = $1', choiceId],
      ['update menu_item_choices set sort_order = 9 where id = $1', choiceId],
      ['update menu_item_choice_groups set sort_order = 9 where id = $1', groupId],
    ] as const) {
      await expect(asApp(statement, [id])).rejects.toMatchObject({ code: '42501' });
    }
    for (const [statement, id] of [
      ['update menu_item_choices set surcharge_cents = 50 where id = $1', choiceId],
      ["update menu_item_choices set name = 'Fusilli' where id = $1", choiceId],
      ["update menu_item_choice_groups set name = 'Sorte' where id = $1", groupId],
    ] as const) {
      expect((await asApp(statement, [id])).rowCount).toBe(1);
    }
  });

  it('shows no group and no choice without a tenant context', async () => {
    for (const table of ['menu_item_choice_groups', 'menu_item_choices']) {
      await expect(app.query(`select id from ${table}`)).rejects.toMatchObject({
        code: expect.stringMatching(/^(42704|22P02)$/),
      });
    }
  });
});
