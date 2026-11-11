import {
  archiveMenuChoice,
  archiveMenuChoiceGroup,
  copyMenuChoiceGroups,
  createMenuChoice,
  createMenuChoiceGroup,
  createOrder,
  readOrderingMenu,
  readOwnerLog,
  renameMenuChoiceGroup,
  updateMenuChoice,
  type CopyMenuChoiceGroupsResult,
  type CreateMenuChoiceGroupResult,
  type CreateMenuChoiceResult,
  type MenuChoiceCommandResult,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedItem,
  seedMenu,
  seedTenant,
  seedVariant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult, NewMenuChoice } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Pflicht-Auswahl pflegen (ADR 0055) im Kern gegen echtes PostgreSQL als `fluvo_app`: Wahlgruppen und Optionen
// anlegen, umbenennen, Aufpreis aendern, entfernen (archivieren) und von einem anderen Gericht uebernehmen. Nur der
// Inhaber schreibt; jede echte Aenderung steht genau einmal im Protokoll, nur mit IDs und Cent. Die letzte Option einer
// Gruppe bleibt (`last_choice`), hoechstens 5 Gruppen je Gericht und 20 Optionen je Gruppe. Ein fremdes Restaurant
// erreicht nichts. Uhr und IDs hereingereicht, erfundene Testdaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000155';
const ANNAHME = 'user:0a22ce00-0000-4000-8000-000000000155';
const ARCHIVED = '2026-10-01T00:00:00.000Z';

interface Who {
  readonly role: 'owner' | 'annahme';
  readonly actor: string;
}
const owner: Who = { role: 'owner', actor: OWNER };
const annahme: Who = { role: 'annahme', actor: ANNAHME };

interface Side {
  readonly tenantId: string;
  readonly categoryId: string;
}

interface Dish {
  readonly itemId: string;
  readonly variantId: string;
}

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly actor: string;
  readonly idempotency_key: string | null;
  readonly payload: Record<string, unknown>;
}

const SPAGHETTI: NewMenuChoice = { name: 'Spaghetti', surcharge_cents: 0 };
const RIGATONI: NewMenuChoice = { name: 'Rigatoni', surcharge_cents: 50 };

describe('choice group maintenance', () => {
  let migrator: DbClient;
  let a: Side;
  let b: Side;

  async function seedSide(label: string): Promise<Side> {
    const tenant = await seedTenant(migrator, { name: `Test-Trattoria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Pasta' });
    return { tenantId: tenant.id, categoryId };
  }

  // Je Test ein frisches Gericht: Die Grenze von 5 Gruppen gilt je Gericht.
  async function dish(side: Side, options: { readonly archived?: boolean } = {}): Promise<Dish> {
    const itemId = await seedItem(migrator, side.tenantId, side.categoryId, {
      name: `Pasta ${randomUUID().slice(0, 8)} (erfunden)`,
      ...(options.archived === true ? { archivedAt: ARCHIVED } : {}),
    });
    const variantId = await seedVariant(migrator, side.tenantId, itemId, {
      name: 'Standard',
      priceCents: 990,
    });
    return { itemId, variantId };
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedSide('A');
    b = await seedSide('B');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function createGroup(
    side: Side,
    itemId: string,
    fields: {
      readonly name: string;
      readonly choices: readonly NewMenuChoice[];
      readonly idempotency_key?: string;
    },
    who: Who = owner,
  ): Promise<CreateMenuChoiceGroupResult> {
    return withTenant(side.tenantId, (tx) =>
      createMenuChoiceGroup(
        tx,
        { ...who, item_id: itemId, ...fields, choices: [...fields.choices] },
        deps,
      ),
    );
  }

  async function groupId(
    side: Side,
    itemId: string,
    name = 'Nudelsorte',
    choices: readonly NewMenuChoice[] = [SPAGHETTI, RIGATONI],
  ): Promise<string> {
    const result = await createGroup(side, itemId, { name, choices });
    if (!result.ok) throw new Error(`Testaufbau: ${result.error}`);
    return result.groupId;
  }

  function renameGroup(side: Side, id: string, name: string, who: Who = owner) {
    return withTenant(side.tenantId, (tx) =>
      renameMenuChoiceGroup(tx, { ...who, group_id: id, name }, deps),
    );
  }

  function archiveGroup(side: Side, id: string, who: Who = owner) {
    return withTenant(side.tenantId, (tx) =>
      archiveMenuChoiceGroup(tx, { ...who, group_id: id }, deps),
    );
  }

  function createChoice(
    side: Side,
    group: string,
    fields: NewMenuChoice & { readonly idempotency_key?: string },
    who: Who = owner,
  ): Promise<CreateMenuChoiceResult> {
    return withTenant(side.tenantId, (tx) =>
      createMenuChoice(tx, { ...who, group_id: group, ...fields }, deps),
    );
  }

  function updateChoice(
    side: Side,
    choice: string,
    fields: { readonly name?: string; readonly surcharge_cents?: number },
    who: Who = owner,
  ): Promise<MenuChoiceCommandResult> {
    return withTenant(side.tenantId, (tx) =>
      updateMenuChoice(tx, { ...who, choice_id: choice, ...fields }, deps),
    );
  }

  function archiveChoice(side: Side, choice: string, who: Who = owner) {
    return withTenant(side.tenantId, (tx) =>
      archiveMenuChoice(tx, { ...who, choice_id: choice }, deps),
    );
  }

  function copyGroups(
    side: Side,
    itemId: string,
    fromItemId: string,
    who: Who = owner,
    key?: string,
  ): Promise<CopyMenuChoiceGroupsResult> {
    return withTenant(side.tenantId, (tx) =>
      copyMenuChoiceGroups(
        tx,
        {
          ...who,
          item_id: itemId,
          from_item_id: fromItemId,
          ...(key === undefined ? {} : { idempotency_key: key }),
        },
        deps,
      ),
    );
  }

  async function groupsOf(side: Side, itemId: string) {
    const menu = await withTenant(side.tenantId, (tx) => readOrderingMenu(tx));
    const item = menu.categories.flatMap((c) => c.items).find((i) => i.id === itemId);
    return item?.choice_groups;
  }

  async function choiceIdsOf(side: Side, itemId: string, group: string) {
    return (await groupsOf(side, itemId))?.find((g) => g.id === group)?.choices.map((c) => c.id);
  }

  async function eventsWhere(side: Side, key: string, id: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, order_id, actor, idempotency_key, payload from order_events
          where payload->>'${key}' = $1 order by occurred_at, id`,
        [id],
      );
      return res.rows;
    });
  }

  async function choiceEventCount(side: Side): Promise<number> {
    return runAsTenant(migrator, side.tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type like 'menu_choice%'`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  describe('createMenuChoiceGroup', () => {
    it('adds the group with its options in the given order, and the menu requires the choice at once', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId);
      const groups = await groupsOf(a, d.itemId);
      expect(groups).toEqual([
        {
          id,
          name: 'Nudelsorte',
          choices: [
            { id: expect.any(String), name: 'Spaghetti', surcharge_cents: 0 },
            { id: expect.any(String), name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
      ]);
    });

    it('logs one event with ids and cents only, with the person and without a name', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId, 'Geheimsorte');
      const events = await eventsWhere(a, 'group_id', id);
      expect(events).toHaveLength(1);
      const event = events[0];
      expect(event?.type).toBe('menu_choice_group.created');
      expect(event?.order_id).toBeNull();
      expect(event?.actor).toBe(OWNER);
      const choiceIds = await choiceIdsOf(a, d.itemId, id);
      expect(event?.payload).toEqual({
        item_id: d.itemId,
        group_id: id,
        choices: [
          { choice_id: choiceIds?.[0], surcharge_cents: 0 },
          { choice_id: choiceIds?.[1], surcharge_cents: 50 },
        ],
      });
      expect(JSON.stringify(event)).not.toContain('Geheimsorte');
      expect(JSON.stringify(event)).not.toContain('Spaghetti');
    });

    it('appends a new group behind the existing ones', async () => {
      const d = await dish(a);
      const first = await groupId(a, d.itemId, 'Nudelsorte');
      const second = await groupId(a, d.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      expect((await groupsOf(a, d.itemId))?.map((g) => g.id)).toEqual([first, second]);
    });

    it('creates once for a repeated key and answers idempotency_key_reused for a key of another change', async () => {
      const d = await dish(a);
      const key = `choice-${randomUUID()}`;
      const fields = { name: 'Nudelsorte', choices: [SPAGHETTI], idempotency_key: key };
      const first = await createGroup(a, d.itemId, fields);
      const again = await createGroup(a, d.itemId, fields);
      expect(first.ok).toBe(true);
      expect(again).toEqual(first);
      if (!first.ok) return;
      expect(await eventsWhere(a, 'group_id', first.groupId)).toHaveLength(1);

      const other = await dish(a);
      expect(await createGroup(a, other.itemId, { ...fields, name: 'Sauce' })).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await groupsOf(a, other.itemId)).toEqual([]);
    });

    it('answers name_taken for an active group of the same name in another spelling, and frees the name after removal', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId, 'Nudelsorte');
      expect(
        await createGroup(a, d.itemId, { name: '  NUDELSORTE ', choices: [SPAGHETTI] }),
      ).toEqual({ ok: false, error: 'name_taken' });
      expect((await groupsOf(a, d.itemId))?.map((g) => g.id)).toEqual([id]);
      expect(await archiveGroup(a, id)).toEqual({ ok: true, changed: true });
      expect(
        (await createGroup(a, d.itemId, { name: 'Nudelsorte', choices: [SPAGHETTI] })).ok,
      ).toBe(true);
    });

    it('allows five active groups per dish and answers too_many_groups for the sixth', async () => {
      const d = await dish(a);
      const ids: string[] = [];
      for (const n of [1, 2, 3, 4, 5]) ids.push(await groupId(a, d.itemId, `Gruppe ${n}`));
      expect(await createGroup(a, d.itemId, { name: 'Gruppe 6', choices: [SPAGHETTI] })).toEqual({
        ok: false,
        error: 'too_many_groups',
      });
      // Eine entfernte zaehlt nicht mit.
      await archiveGroup(a, ids[0] ?? '');
      expect((await createGroup(a, d.itemId, { name: 'Gruppe 6', choices: [SPAGHETTI] })).ok).toBe(
        true,
      );
    });

    it.each([
      ['no option', []],
      ['two options of the same name', [SPAGHETTI, { name: 'spaghetti', surcharge_cents: 10 }]],
      ['a negative surcharge', [{ name: 'Penne', surcharge_cents: -1 }]],
      ['a fraction of a cent', [{ name: 'Penne', surcharge_cents: 1.5 }]],
      [
        'more than twenty options',
        Array.from({ length: 21 }, (_, n) => ({ name: `Sorte ${n}`, surcharge_cents: 0 })),
      ],
    ])('answers invalid_input for %s and writes nothing', async (_label, choices) => {
      const d = await dish(a);
      expect(await createGroup(a, d.itemId, { name: 'Nudelsorte', choices })).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await groupsOf(a, d.itemId)).toEqual([]);
    });

    it('answers not_found for a dish taken off the menu or unknown', async () => {
      const off = await dish(a, { archived: true });
      expect(
        await createGroup(a, off.itemId, { name: 'Nudelsorte', choices: [SPAGHETTI] }),
      ).toEqual({ ok: false, error: 'not_found' });
      expect(
        await createGroup(a, randomUUID(), { name: 'Nudelsorte', choices: [SPAGHETTI] }),
      ).toEqual({ ok: false, error: 'not_found' });
    });

    it('answers forbidden for the annahme and writes nothing', async () => {
      const d = await dish(a);
      expect(
        await createGroup(a, d.itemId, { name: 'Nudelsorte', choices: [SPAGHETTI] }, annahme),
      ).toEqual({ ok: false, error: 'forbidden' });
      expect(await groupsOf(a, d.itemId)).toEqual([]);
    });
  });

  describe('renameMenuChoiceGroup and archiveMenuChoiceGroup', () => {
    it('renames the group once and logs it without the name', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId, 'Nudelsorte');
      expect(await renameGroup(a, id, 'Nudeln')).toEqual({ ok: true, changed: true });
      expect(await renameGroup(a, id, 'Nudeln')).toEqual({ ok: true, changed: false });
      expect((await groupsOf(a, d.itemId))?.[0]?.name).toBe('Nudeln');
      const events = await eventsWhere(a, 'group_id', id);
      expect(events.map((e) => e.type)).toEqual([
        'menu_choice_group.created',
        'menu_choice_group.renamed',
      ]);
      expect(events[1]?.payload).toEqual({ item_id: d.itemId, group_id: id });
    });

    it('answers name_taken for the name of another active group of the dish', async () => {
      const d = await dish(a);
      await groupId(a, d.itemId, 'Nudelsorte');
      const sauce = await groupId(a, d.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      expect(await renameGroup(a, sauce, 'nudelsorte')).toEqual({
        ok: false,
        error: 'name_taken',
      });
    });

    it('removes the group by archiving it: the dish stays on the menu without the choice', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId);
      expect(await archiveGroup(a, id)).toEqual({ ok: true, changed: true });
      expect(await archiveGroup(a, id)).toEqual({ ok: true, changed: false });
      expect(await groupsOf(a, d.itemId)).toEqual([]);
      const row = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query<{ archived_at: Date | null }>(
          'select archived_at from menu_item_choice_groups where id = $1',
          [id],
        );
        return res.rows[0];
      });
      expect(row?.archived_at).toEqual(TUESDAY_NOON_BERLIN);
      expect((await eventsWhere(a, 'group_id', id)).map((e) => e.type)).toEqual([
        'menu_choice_group.created',
        'menu_choice_group.archived',
      ]);
      expect(await renameGroup(a, id, 'Anders')).toEqual({ ok: false, error: 'not_found' });
    });

    it('answers forbidden for the annahme', async () => {
      const d = await dish(a);
      const id = await groupId(a, d.itemId);
      expect(await renameGroup(a, id, 'Nudeln', annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
      expect(await archiveGroup(a, id, annahme)).toEqual({ ok: false, error: 'forbidden' });
    });
  });

  describe('createMenuChoice', () => {
    it('adds an option behind the existing ones and logs ids and cents only', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const result = await createChoice(a, group, { name: 'Tagliatelle', surcharge_cents: 70 });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      const groups = await groupsOf(a, d.itemId);
      expect(groups?.[0]?.choices.at(-1)).toEqual({
        id: result.choiceId,
        name: 'Tagliatelle',
        surcharge_cents: 70,
      });
      const events = await eventsWhere(a, 'choice_id', result.choiceId);
      expect(events).toHaveLength(1);
      expect(events[0]?.type).toBe('menu_choice.created');
      expect(events[0]?.payload).toEqual({
        item_id: d.itemId,
        group_id: group,
        choice_id: result.choiceId,
        surcharge_cents: 70,
      });
      expect(JSON.stringify(events[0])).not.toContain('Tagliatelle');
    });

    it('answers name_taken within the group, but allows the same name in another group', async () => {
      const d = await dish(a);
      const noodles = await groupId(a, d.itemId, 'Nudelsorte');
      const extra = await groupId(a, d.itemId, 'Beilage', [{ name: 'Brot', surcharge_cents: 0 }]);
      expect(await createChoice(a, noodles, { name: 'RIGATONI', surcharge_cents: 0 })).toEqual({
        ok: false,
        error: 'name_taken',
      });
      expect((await createChoice(a, extra, { name: 'Rigatoni', surcharge_cents: 0 })).ok).toBe(
        true,
      );
    });

    it('allows twenty active options and answers too_many_choices for the next', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId, 'Nudelsorte', [SPAGHETTI]);
      for (let n = 2; n <= 20; n += 1) {
        const added = await createChoice(a, group, { name: `Sorte ${n}`, surcharge_cents: 0 });
        expect(added.ok).toBe(true);
      }
      expect(await createChoice(a, group, { name: 'Sorte 21', surcharge_cents: 0 })).toEqual({
        ok: false,
        error: 'too_many_choices',
      });
    });

    it('creates once for a repeated key', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const fields = { name: 'Penne', surcharge_cents: 0, idempotency_key: `c-${randomUUID()}` };
      const first = await createChoice(a, group, fields);
      expect(await createChoice(a, group, fields)).toEqual(first);
      expect(await choiceIdsOf(a, d.itemId, group)).toHaveLength(3);
    });

    it('answers not_found for a removed group or a dish taken off the menu', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      await archiveGroup(a, group);
      expect(await createChoice(a, group, { name: 'Penne', surcharge_cents: 0 })).toEqual({
        ok: false,
        error: 'not_found',
      });
      const off = await dish(a, { archived: true });
      const offGroup = await seedChoiceGroup(migrator, a.tenantId, off.itemId, { name: 'Sorte' });
      expect(await createChoice(a, offGroup, { name: 'Penne', surcharge_cents: 0 })).toEqual({
        ok: false,
        error: 'not_found',
      });
    });
  });

  describe('updateMenuChoice', () => {
    it('renames an option and changes its surcharge; the menu shows the new stand at once', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [spaghetti] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (spaghetti === undefined) throw new Error('Testaufbau');
      expect(
        await updateChoice(a, spaghetti, { name: 'Spaghettoni', surcharge_cents: 30 }),
      ).toEqual({ ok: true, changed: true });
      expect((await groupsOf(a, d.itemId))?.[0]?.choices[0]).toEqual({
        id: spaghetti,
        name: 'Spaghettoni',
        surcharge_cents: 30,
      });
      const events = await eventsWhere(a, 'choice_id', spaghetti);
      expect(events.map((e) => e.type)).toEqual(['menu_choice.updated']);
      expect(events[0]?.payload).toEqual({
        item_id: d.itemId,
        group_id: group,
        choice_id: spaghetti,
        name_changed: true,
        surcharge_from: 0,
        surcharge_to: 30,
      });
      expect(JSON.stringify(events[0])).not.toContain('Spaghettoni');
    });

    it('writes nothing when nothing changes, and allows 0 as surcharge', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [, rigatoni] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (rigatoni === undefined) throw new Error('Testaufbau');
      expect(await updateChoice(a, rigatoni, { name: 'Rigatoni', surcharge_cents: 50 })).toEqual({
        ok: true,
        changed: false,
      });
      expect(await updateChoice(a, rigatoni, { surcharge_cents: 0 })).toEqual({
        ok: true,
        changed: true,
      });
      expect((await groupsOf(a, d.itemId))?.[0]?.choices[1]?.surcharge_cents).toBe(0);
    });

    it('answers name_taken for the name of another option in the group', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [, rigatoni] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      expect(await updateChoice(a, rigatoni ?? '', { name: 'spaghetti' })).toEqual({
        ok: false,
        error: 'name_taken',
      });
    });

    it('answers invalid_input without a change and forbidden for the annahme', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [spaghetti] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      expect(await updateChoice(a, spaghetti ?? '', {})).toEqual({
        ok: false,
        error: 'invalid_input',
      });
      expect(await updateChoice(a, spaghetti ?? '', { surcharge_cents: 10 }, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
    });
  });

  describe('archiveMenuChoice', () => {
    it('removes an option by archiving it; the order taking no longer offers it', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [spaghetti, rigatoni] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (spaghetti === undefined || rigatoni === undefined) throw new Error('Testaufbau');
      expect(await archiveChoice(a, spaghetti)).toEqual({ ok: true, changed: true });
      expect(await archiveChoice(a, spaghetti)).toEqual({ ok: true, changed: false });
      expect(await choiceIdsOf(a, d.itemId, group)).toEqual([rigatoni]);
      expect((await eventsWhere(a, 'choice_id', spaghetti)).map((e) => e.type)).toEqual([
        'menu_choice.archived',
      ]);
    });

    it('keeps the last option of an active group: last_choice, nothing written', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId, 'Nudelsorte', [SPAGHETTI]);
      const [only] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (only === undefined) throw new Error('Testaufbau');
      const before = await choiceEventCount(a);
      expect(await archiveChoice(a, only)).toEqual({ ok: false, error: 'last_choice' });
      expect(await choiceEventCount(a)).toBe(before);
      expect(await choiceIdsOf(a, d.itemId, group)).toEqual([only]);
    });

    it('lets only one of two simultaneous removals of the last two options through', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [spaghetti, rigatoni] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (spaghetti === undefined || rigatoni === undefined) throw new Error('Testaufbau');
      const results = await Promise.all([archiveChoice(a, spaghetti), archiveChoice(a, rigatoni)]);
      expect(results).toContainEqual({ ok: true, changed: true });
      expect(results).toContainEqual({ ok: false, error: 'last_choice' });
      expect(await choiceIdsOf(a, d.itemId, group)).toHaveLength(1);
    });

    it('answers not_found for an option of a removed group', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [spaghetti] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      await archiveGroup(a, group);
      expect(await archiveChoice(a, spaghetti ?? '')).toEqual({ ok: false, error: 'not_found' });
      expect(await updateChoice(a, spaghetti ?? '', { surcharge_cents: 5 })).toEqual({
        ok: false,
        error: 'not_found',
      });
    });
  });

  describe('copyMenuChoiceGroups', () => {
    it('copies the active groups with their active options in order, as a copy and not a link', async () => {
      const source = await dish(a);
      const noodles = await groupId(a, source.itemId, 'Nudelsorte');
      await groupId(a, source.itemId, 'Sauce', [
        { name: 'Tomate', surcharge_cents: 0 },
        { name: 'Sahne', surcharge_cents: 40 },
      ]);
      const gone = await groupId(a, source.itemId, 'Alt', [{ name: 'Weg', surcharge_cents: 0 }]);
      await archiveGroup(a, gone);
      const extra = await createChoice(a, noodles, { name: 'Penne', surcharge_cents: 0 });
      if (!extra.ok) throw new Error('Testaufbau');
      await archiveChoice(a, extra.choiceId);

      const target = await dish(a);
      const copied = await copyGroups(a, target.itemId, source.itemId);
      expect(copied.ok).toBe(true);
      if (!copied.ok) return;
      const groups = await groupsOf(a, target.itemId);
      expect(groups?.map((g) => g.id)).toEqual(copied.groupIds);
      expect(
        groups?.map((g) => ({ name: g.name, choices: g.choices.map(({ id: _id, ...c }) => c) })),
      ).toEqual([
        {
          name: 'Nudelsorte',
          choices: [
            { name: 'Spaghetti', surcharge_cents: 0 },
            { name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
        {
          name: 'Sauce',
          choices: [
            { name: 'Tomate', surcharge_cents: 0 },
            { name: 'Sahne', surcharge_cents: 40 },
          ],
        },
      ]);
      // Eine Kopie: Aendern der Quelle aendert das Ziel nicht.
      await renameGroup(a, noodles, 'Nudeln');
      expect((await groupsOf(a, target.itemId))?.[0]?.name).toBe('Nudelsorte');

      const events = await eventsWhere(a, 'item_id', target.itemId);
      expect(events.map((e) => e.type)).toEqual([
        'menu_choice_group.created',
        'menu_choice_group.created',
      ]);
      expect(events[0]?.payload['from_item_id']).toBe(source.itemId);
    });

    it('refuses a name that the dish already has and copies nothing', async () => {
      const source = await dish(a);
      await groupId(a, source.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      await groupId(a, source.itemId, 'Nudelsorte');
      const target = await dish(a);
      const own = await groupId(a, target.itemId, 'NUDELSORTE', [SPAGHETTI]);
      const before = await choiceEventCount(a);
      expect(await copyGroups(a, target.itemId, source.itemId)).toEqual({
        ok: false,
        error: 'name_taken',
      });
      expect((await groupsOf(a, target.itemId))?.map((g) => g.id)).toEqual([own]);
      expect(await choiceEventCount(a)).toBe(before);
    });

    it('refuses to go beyond five groups and copies nothing', async () => {
      const source = await dish(a);
      await groupId(a, source.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      await groupId(a, source.itemId, 'Nudelsorte');
      const target = await dish(a);
      for (const n of [1, 2, 3, 4]) await groupId(a, target.itemId, `Gruppe ${n}`);
      expect(await copyGroups(a, target.itemId, source.itemId)).toEqual({
        ok: false,
        error: 'too_many_groups',
      });
      expect(await groupsOf(a, target.itemId)).toHaveLength(4);
    });

    it('copies once for a repeated key and returns the same groups, nothing twice', async () => {
      const source = await dish(a);
      await groupId(a, source.itemId, 'Nudelsorte');
      await groupId(a, source.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      const target = await dish(a);
      const key = `copy-${randomUUID()}`;
      const first = await copyGroups(a, target.itemId, source.itemId, owner, key);
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      const before = await choiceEventCount(a);
      expect(await copyGroups(a, target.itemId, source.itemId, owner, key)).toEqual(first);
      expect(await choiceEventCount(a)).toBe(before);
      expect((await groupsOf(a, target.itemId))?.map((g) => g.id)).toEqual(first.groupIds);
      const keyed = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query<{ n: string }>(
          'select count(*)::text as n from order_events where idempotency_key = $1',
          [key],
        );
        return Number(res.rows[0]?.n ?? '0');
      });
      expect(keyed).toBe(1);
    });

    it('answers idempotency_key_reused for a key of another change and copies nothing', async () => {
      const source = await dish(a);
      await groupId(a, source.itemId, 'Nudelsorte');
      const target = await dish(a);
      const key = `copy-${randomUUID()}`;
      expect((await copyGroups(a, target.itemId, source.itemId, owner, key)).ok).toBe(true);
      const other = await dish(a);
      expect(await copyGroups(a, other.itemId, source.itemId, owner, key)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect(await groupsOf(a, other.itemId)).toEqual([]);
      // Auch am selben Gericht ist eine Anlage mit dem Schluessel der Kopie keine Wiederholung.
      const created = await createGroup(a, target.itemId, {
        name: 'Sauce',
        choices: [{ name: 'Tomate', surcharge_cents: 0 }],
        idempotency_key: key,
      });
      expect(created).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it('answers idempotency_key_reused for the key of a new group, and for the same key with another source', async () => {
      const source = await dish(a);
      await groupId(a, source.itemId, 'Nudelsorte');
      const otherSource = await dish(a);
      await groupId(a, otherSource.itemId, 'Sauce', [{ name: 'Tomate', surcharge_cents: 0 }]);
      const target = await dish(a);
      const createKey = `group-${randomUUID()}`;
      const created = await createGroup(a, target.itemId, {
        name: 'Beilage',
        choices: [{ name: 'Brot', surcharge_cents: 0 }],
        idempotency_key: createKey,
      });
      expect(created.ok).toBe(true);
      expect(await copyGroups(a, target.itemId, source.itemId, owner, createKey)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      const copyKey = `copy-${randomUUID()}`;
      expect((await copyGroups(a, target.itemId, source.itemId, owner, copyKey)).ok).toBe(true);
      expect(await copyGroups(a, target.itemId, otherSource.itemId, owner, copyKey)).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });
      expect((await groupsOf(a, target.itemId))?.map((g) => g.name)).toEqual([
        'Beilage',
        'Nudelsorte',
      ]);
    });

    it('answers nothing_to_copy for a dish without groups and invalid_input for the dish itself', async () => {
      const source = await dish(a);
      const target = await dish(a);
      expect(await copyGroups(a, target.itemId, source.itemId)).toEqual({
        ok: false,
        error: 'nothing_to_copy',
      });
      await groupId(a, target.itemId);
      expect(await copyGroups(a, target.itemId, target.itemId)).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    });

    it('answers not_found for a source dish taken off the menu, and forbidden for the annahme', async () => {
      const off = await dish(a, { archived: true });
      const offGroup = await seedChoiceGroup(migrator, a.tenantId, off.itemId, { name: 'Sorte' });
      await seedChoice(migrator, a.tenantId, { itemId: off.itemId, groupId: offGroup });
      const target = await dish(a);
      expect(await copyGroups(a, target.itemId, off.itemId)).toEqual({
        ok: false,
        error: 'not_found',
      });
      const source = await dish(a);
      await groupId(a, source.itemId);
      expect(await copyGroups(a, target.itemId, source.itemId, annahme)).toEqual({
        ok: false,
        error: 'forbidden',
      });
    });
  });

  describe('order taking keeps the required choice (ADR 0055)', () => {
    function order(itemId: string, variantId: string, choiceIds?: readonly string[]) {
      return withTenant(a.tenantId, (tx): Promise<CreateOrderResult> =>
        createOrder(
          tx,
          {
            order_type: 'pickup',
            channel: 'manual',
            actor: OWNER,
            idempotency_key: `order-${randomUUID()}`,
            contact_name: 'Testkunde',
            items: [
              {
                item_id: itemId,
                variant_id: variantId,
                quantity: 1,
                ...(choiceIds === undefined ? {} : { choice_ids: [...choiceIds] }),
              },
            ],
          },
          deps,
        ),
      );
    }

    it('refuses a dish with a maintained group without the choice and adds the surcharge with it', async () => {
      const d = await dish(a);
      const group = await groupId(a, d.itemId);
      const [, rigatoni] = (await choiceIdsOf(a, d.itemId, group)) ?? [];
      if (rigatoni === undefined) throw new Error('Testaufbau');
      expect(await order(d.itemId, d.variantId)).toEqual({ ok: false, error: 'choice_missing' });
      const taken = await order(d.itemId, d.variantId, [rigatoni]);
      expect(taken.ok).toBe(true);
      if (!taken.ok) return;
      const line = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query<{ line_total_cents: string | number }>(
          'select line_total_cents from order_items where order_id = $1',
          [taken.order_id],
        );
        return res.rows[0];
      });
      expect(Number(line?.line_total_cents)).toBe(990 + 50);
    });
  });

  describe('owner log', () => {
    it('lists every change with the names as they are now, under the menu', async () => {
      const source = await dish(a);
      const group = await groupId(a, source.itemId, 'Protokollsorte');
      const added = await createChoice(a, group, { name: 'Penne', surcharge_cents: 20 });
      if (!added.ok) throw new Error('Testaufbau');
      await updateChoice(a, added.choiceId, { surcharge_cents: 30 });
      await archiveChoice(a, added.choiceId);
      await renameGroup(a, group, 'Protokollnudeln');
      const target = await dish(a);
      await copyGroups(a, target.itemId, source.itemId);
      await archiveGroup(a, group);

      const read = await withTenant(a.tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      expect(read.brokenEventIds).toEqual([]);
      // Die Kopie entsteht nach dem Umbenennen und heisst darum wie die Quelle jetzt.
      const mine = read.page.entries.filter(
        (e) => 'group' in e.change && e.change.group === 'Protokollnudeln',
      );
      expect(mine.every((e) => e.area === 'menu' && e.actor.kind === 'staff')).toBe(true);
      expect(mine.map((e) => e.change).reverse()).toEqual([
        {
          type: 'menu_choice_group.created',
          item: expect.any(String),
          group: 'Protokollnudeln',
          choices: [
            { choice: 'Spaghetti', surcharge_cents: 0 },
            { choice: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
        {
          type: 'menu_choice.created',
          item: expect.any(String),
          group: 'Protokollnudeln',
          choice: 'Penne',
          surcharge_cents: 20,
        },
        {
          type: 'menu_choice.updated',
          item: expect.any(String),
          group: 'Protokollnudeln',
          choice: 'Penne',
          name_changed: false,
          surcharge_from_cents: 20,
          surcharge_to_cents: 30,
        },
        {
          type: 'menu_choice.archived',
          item: expect.any(String),
          group: 'Protokollnudeln',
          choice: 'Penne',
        },
        { type: 'menu_choice_group.renamed', item: expect.any(String), group: 'Protokollnudeln' },
        {
          type: 'menu_choice_group.created',
          item: expect.any(String),
          group: 'Protokollnudeln',
          choices: [
            { choice: 'Spaghetti', surcharge_cents: 0 },
            { choice: 'Rigatoni', surcharge_cents: 50 },
          ],
          from_item: expect.any(String),
        },
        { type: 'menu_choice_group.archived', item: expect.any(String), group: 'Protokollnudeln' },
      ]);
    });
  });

  describe('two restaurants', () => {
    it('lets A reach no group, option or dish of B, and writes nothing in either', async () => {
      const dishB = await dish(b);
      const groupB = await groupId(b, dishB.itemId);
      const [choiceB] = (await choiceIdsOf(b, dishB.itemId, groupB)) ?? [];
      if (choiceB === undefined) throw new Error('Testaufbau');
      const dishA = await dish(a);
      const beforeA = await choiceEventCount(a);
      const beforeB = await choiceEventCount(b);
      const notFound = { ok: false, error: 'not_found' };

      expect(await createGroup(a, dishB.itemId, { name: 'Fremd', choices: [SPAGHETTI] })).toEqual(
        notFound,
      );
      expect(await renameGroup(a, groupB, 'Fremd')).toEqual(notFound);
      expect(await archiveGroup(a, groupB)).toEqual(notFound);
      expect(await createChoice(a, groupB, { name: 'Fremd', surcharge_cents: 0 })).toEqual(
        notFound,
      );
      expect(await updateChoice(a, choiceB, { name: 'Fremd', surcharge_cents: 1 })).toEqual(
        notFound,
      );
      expect(await archiveChoice(a, choiceB)).toEqual(notFound);
      expect(await copyGroups(a, dishA.itemId, dishB.itemId)).toEqual(notFound);
      expect(await copyGroups(a, dishB.itemId, dishA.itemId)).toEqual(notFound);

      expect(await choiceEventCount(a)).toBe(beforeA);
      expect(await choiceEventCount(b)).toBe(beforeB);
      expect(await groupsOf(b, dishB.itemId)).toEqual([
        {
          id: groupB,
          name: 'Nudelsorte',
          choices: [
            { id: choiceB, name: 'Spaghetti', surcharge_cents: 0 },
            { id: expect.any(String), name: 'Rigatoni', surcharge_cents: 50 },
          ],
        },
      ]);
      expect(await groupsOf(a, dishA.itemId)).toEqual([]);
    });
  });
});
