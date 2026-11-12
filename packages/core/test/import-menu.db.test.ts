import { importMenu, readOwnerLog, type ImportMenuResult } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedCategory,
  seedMenu,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { MenuImportPlan } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { templatePlan } from './helpers/menu-import-template.js';

// Der Speisekarten-Import gegen echtes PostgreSQL als `fluvo_app` (ADR 0057): nur in eine leere Karte, nur ueber die
// Kern-Befehle der Kartenpflege, alles oder nichts in einer Transaktion. Der Probelauf hinterlaesst nichts. Akteur ist
// `system`; dazu genau ein Sammel-Ereignis `menu.imported` mit Anzahlen. Daten aus der erfundenen Vorlage.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const TEMPLATE_COUNTS = {
  categories: 3,
  sizes: 4,
  items: 6,
  ingredients: 4,
  extras: 7,
  choice_groups: 2,
  choices: 5,
};

const MENU_TABLES = [
  'menu_categories',
  'menu_category_sizes',
  'menu_items',
  'menu_item_variants',
  'menu_item_ingredients',
  'menu_options',
  'menu_option_variant_prices',
  'menu_item_choice_groups',
  'menu_item_choices',
  'order_events',
  'event_dispatch',
] as const;

interface EventRow {
  readonly type: string;
  readonly order_id: string | null;
  readonly actor: string;
  readonly payload: Record<string, unknown>;
}

describe('importMenu', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function emptyRestaurant(label: string): Promise<string> {
    const tenant = await seedTenant(migrator, { name: `Testpizzeria Import ${label} (erfunden)` });
    await seedMenu(migrator, tenant.id);
    return tenant.id;
  }

  function run(
    tenantId: string,
    plan: MenuImportPlan,
    apply: boolean,
    sourceSha256?: string,
  ): Promise<ImportMenuResult> {
    return withTenant(tenantId, (tx) =>
      importMenu(tx, plan, deps, {
        apply,
        ...(sourceSha256 === undefined ? {} : { sourceSha256 }),
      }),
    );
  }

  async function importedEntries(tenantId: string) {
    const read = await withTenant(tenantId, (tx) => readOwnerLog(tx, { area: 'menu', limit: 50 }));
    return read.page.entries.filter((e) => e.change.type === 'menu.imported');
  }

  async function rowCounts(tenantId: string): Promise<Record<string, number>> {
    return runAsTenant(migrator, tenantId, async () => {
      const counts: Record<string, number> = {};
      for (const table of MENU_TABLES) {
        const res = await migrator.query<{ n: string }>(
          `select count(*) as n from ${table} where tenant_id = $1`,
          [tenantId],
        );
        counts[table] = Number(res.rows[0]?.n ?? 0);
      }
      return counts;
    });
  }

  const nothing = Object.fromEntries(MENU_TABLES.map((t) => [t, 0]));

  async function query<T extends object>(tenantId: string, text: string, params: unknown[] = []) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<T>(text, [tenantId, ...params]);
      return res.rows;
    });
  }

  function eventsOf(tenantId: string): Promise<EventRow[]> {
    return query<EventRow>(
      tenantId,
      'select type, order_id, actor, payload from order_events where tenant_id = $1',
    );
  }

  function typeCounts(events: readonly EventRow[]): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const e of events) counts[e.type] = (counts[e.type] ?? 0) + 1;
    return counts;
  }

  // Preise eines Gerichts nach Groesse (Name der Groesse, beim Einheitspreis null).
  function pricesOf(tenantId: string, itemNumber: string) {
    return query<{ size: string | null; price_cents: number }>(
      tenantId,
      `select s.name as size, v.price_cents
         from menu_item_variants v
         join menu_items i on i.id = v.item_id and i.tenant_id = v.tenant_id
         left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
        where v.tenant_id = $1 and i.item_number = $2
        order by s.sort_order nulls first`,
      [itemNumber],
    );
  }

  function surchargesOf(tenantId: string, itemNumber: string, option: string) {
    return query<{ size: string | null; surcharge_cents: number }>(
      tenantId,
      `select s.name as size, p.surcharge_cents
         from menu_option_variant_prices p
         join menu_options o on o.id = p.option_id and o.tenant_id = p.tenant_id
         join menu_items i on i.id = o.item_id and i.tenant_id = o.tenant_id
         join menu_item_variants v on v.id = p.variant_id and v.tenant_id = p.tenant_id
         left join menu_category_sizes s on s.id = v.size_id and s.tenant_id = v.tenant_id
        where p.tenant_id = $1 and i.item_number = $2 and o.name = $3
        order by s.sort_order nulls first`,
      [itemNumber, option],
    );
  }

  describe('the template', () => {
    let tenantId: string;
    let result: ImportMenuResult;

    beforeAll(async () => {
      tenantId = await emptyRestaurant('Vorlage');
      result = await run(tenantId, templatePlan(), true);
    });

    it('writes everything and reports the counts', async () => {
      expect(result).toEqual({ ok: true, applied: true, counts: TEMPLATE_COUNTS });
      const counts = await rowCounts(tenantId);
      expect(counts).toMatchObject({
        menu_categories: 3,
        menu_category_sizes: 4,
        menu_items: 6,
        menu_item_ingredients: 4,
        menu_options: 7,
        menu_item_choice_groups: 2,
        menu_item_choices: 5,
      });
    });

    it('keeps the order of the categories from the file', async () => {
      const rows = await query<{ name: string }>(
        tenantId,
        'select name from menu_categories where tenant_id = $1 order by sort_order',
      );
      expect(rows.map((r) => r.name)).toEqual(['Pizza', 'Nudeln', 'Getränke']);
    });

    it('puts every price into its own size', async () => {
      expect(await pricesOf(tenantId, '2')).toEqual([
        { size: '26 cm', price_cents: 850 },
        { size: '32 cm', price_cents: 1050 },
      ]);
      expect(await pricesOf(tenantId, '50')).toEqual([{ size: '1,0 l', price_cents: 250 }]);
      expect(await pricesOf(tenantId, '10')).toEqual([{ size: null, price_cents: 990 }]);
    });

    it('gives every extra its surcharge per size of the item', async () => {
      expect(await surchargesOf(tenantId, '2', 'Extra Käse')).toEqual([
        { size: '26 cm', surcharge_cents: 100 },
        { size: '32 cm', surcharge_cents: 150 },
      ]);
      expect(await surchargesOf(tenantId, '2a', 'Oliven')).toEqual([
        { size: '26 cm', surcharge_cents: 80 },
      ]);
    });

    it('writes ingredients with credit and the choice groups', async () => {
      const ingredients = await query<{ name: string; credit_cents: number }>(
        tenantId,
        `select g.name, g.credit_cents from menu_item_ingredients g
           join menu_items i on i.id = g.item_id and i.tenant_id = g.tenant_id
          where g.tenant_id = $1 and i.item_number = '2' order by g.sort_order`,
      );
      expect(ingredients).toEqual([
        { name: 'Testsalami', credit_cents: 100 },
        { name: 'Mozzarella', credit_cents: 100 },
      ]);
      const choices = await query<{ grp: string; name: string; surcharge_cents: number }>(
        tenantId,
        `select g.name as grp, c.name, c.surcharge_cents from menu_item_choices c
           join menu_item_choice_groups g on g.id = c.group_id and g.tenant_id = c.tenant_id
          where c.tenant_id = $1 order by g.sort_order, c.sort_order`,
      );
      expect(choices).toEqual([
        { grp: 'Nudelsorte', name: 'Spaghetti', surcharge_cents: 0 },
        { grp: 'Nudelsorte', name: 'Penne', surcharge_cents: 0 },
        { grp: 'Nudelsorte', name: 'Vollkorn-Penne', surcharge_cents: 50 },
        { grp: 'Soße', name: 'Tomate', surcharge_cents: 0 },
        { grp: 'Soße', name: 'Arrabbiata', surcharge_cents: 80 },
      ]);
    });

    it('writes the same events as maintenance by hand, all by the system, plus one summary', async () => {
      const events = await eventsOf(tenantId);
      expect(typeCounts(events)).toEqual({
        'menu.imported': 1,
        'menu_category.created': 3,
        'menu_category_size.created': 4,
        'menu_item.created': 6,
        'menu_ingredient.created': 4,
        'menu_option.created': 7,
        'menu_choice_group.created': 2,
      });
      expect(events.every((e) => e.actor === 'system' && e.order_id === null)).toBe(true);
      expect(events.find((e) => e.type === 'menu.imported')?.payload).toEqual(TEMPLATE_COUNTS);
      // Jedes Ereignis geht ueber denselben Schreibweg und damit in die Outbox.
      expect((await rowCounts(tenantId)).event_dispatch).toBe(events.length);
    });

    it('records tax rate and allergens at each new item', async () => {
      const [salami] = await query<{ payload: Record<string, unknown> }>(
        tenantId,
        `select e.payload from order_events e
           join menu_items i on i.id = (e.payload->>'item_id')::uuid and i.tenant_id = e.tenant_id
          where e.tenant_id = $1 and e.type = 'menu_item.created' and i.item_number = '2'`,
      );
      expect(salami?.payload).toMatchObject({ tax_rate: 'reduced', allergens: ['gluten', 'milk'] });
    });

    it('shows the import in the owner log by fluvo', async () => {
      const read = await withTenant(tenantId, (tx) =>
        readOwnerLog(tx, { area: 'menu', limit: 50 }),
      );
      const imported = read.page.entries.filter((e) => e.change.type === 'menu.imported');
      expect(imported).toHaveLength(1);
      expect(imported[0]?.change).toEqual({ type: 'menu.imported', ...TEMPLATE_COUNTS });
      expect(imported[0]?.actor).toEqual({ kind: 'system', name: null, role: null });
      expect(read.brokenEventIds).toEqual([]);
    });

    it('refuses a second import into the filled menu', async () => {
      expect(await run(tenantId, templatePlan(), true)).toEqual({
        ok: false,
        error: 'menu_not_empty',
      });
      expect(typeCounts(await eventsOf(tenantId))['menu.imported']).toBe(1);
    });
  });

  it('leaves nothing behind after a dry run', async () => {
    const tenantId = await emptyRestaurant('Probelauf');
    expect(await run(tenantId, templatePlan(), false)).toEqual({
      ok: true,
      applied: false,
      counts: TEMPLATE_COUNTS,
    });
    expect(await rowCounts(tenantId)).toEqual(nothing);
    // Die Karte bleibt leer und nimmt danach den echten Import an.
    expect((await run(tenantId, templatePlan(), true)).ok).toBe(true);
  });

  // Den Abbruch mittendrin durch einen ablehnenden Kern-Befehl belegt import-menu-abort.db.test.ts.
  it('refuses a plan with a doubled item number before writing anything', async () => {
    const tenantId = await emptyRestaurant('Doppelte Nummer');
    const plan = templatePlan();
    const [pizza, ...rest] = plan.categories;
    if (pizza === undefined) throw new Error('Testaufbau: Vorlage ohne Kategorie');
    const [first, second, ...others] = pizza.items;
    if (first === undefined || second === undefined) throw new Error('Testaufbau');
    const doubled: MenuImportPlan = {
      categories: [
        { ...pizza, items: [first, { ...second, item_number: first.item_number }, ...others] },
        ...rest,
      ],
    };
    await expect(run(tenantId, doubled, true)).rejects.toThrow();
    expect(await rowCounts(tenantId)).toEqual(nothing);
  });

  it('refuses a menu that only holds a removed category', async () => {
    const tenant = await seedTenant(migrator, { name: 'Testpizzeria Entfernt (erfunden)' });
    const menuId = await seedMenu(migrator, tenant.id);
    const categoryId = await seedCategory(migrator, tenant.id, menuId, { name: 'Alt' });
    await runAsTenant(migrator, tenant.id, () =>
      migrator.query(`update menu_categories set archived_at = now() where id = $1`, [categoryId]),
    );
    expect(await run(tenant.id, templatePlan(), true)).toEqual({
      ok: false,
      error: 'menu_not_empty',
    });
    expect((await rowCounts(tenant.id)).order_events).toBe(0);
  });

  it('refuses a restaurant without a menu and an unknown one', async () => {
    const withoutMenu = await seedTenant(migrator, { name: 'Testpizzeria ohne Karte (erfunden)' });
    expect(await run(withoutMenu.id, templatePlan(), true)).toEqual({
      ok: false,
      error: 'menu_not_found',
    });
    expect(await run(randomUUID(), templatePlan(), true)).toEqual({
      ok: false,
      error: 'menu_not_found',
    });
  });

  describe('two restaurants', () => {
    it('an import into A leaves B unchanged, and B filled refuses a second import', async () => {
      const a = await emptyRestaurant('A');
      const b = await emptyRestaurant('B');
      expect((await run(b, templatePlan(), true)).ok).toBe(true);
      const bBefore = { rows: await rowCounts(b), events: typeCounts(await eventsOf(b)) };

      expect((await run(a, templatePlan(), true)).ok).toBe(true);

      expect({ rows: await rowCounts(b), events: typeCounts(await eventsOf(b)) }).toEqual(bBefore);
      expect(await importedEntries(a)).toHaveLength(1);
      expect(await importedEntries(b)).toHaveLength(1);
      const aRows = await rowCounts(a);
      expect(aRows.event_dispatch).toBe(aRows.order_events);
      expect(await run(b, templatePlan(), true)).toEqual({ ok: false, error: 'menu_not_empty' });
      expect(await rowCounts(b)).toEqual(bBefore.rows);
      expect(typeCounts(await eventsOf(a))['menu.imported']).toBe(1);
    });
  });

  it('records the hash of the source files with the summary', async () => {
    const tenantId = await emptyRestaurant('Herkunft');
    const hash = 'ab'.repeat(32);
    expect((await run(tenantId, templatePlan(), true, hash)).ok).toBe(true);
    const imported = (await eventsOf(tenantId)).find((e) => e.type === 'menu.imported');
    expect(imported?.payload).toEqual({ ...TEMPLATE_COUNTS, source_sha256: hash });
    expect(await importedEntries(tenantId)).toHaveLength(1);
  });

  it('rejects a hash that is not one, before writing anything', async () => {
    const tenantId = await emptyRestaurant('Falscher Hash');
    await expect(run(tenantId, templatePlan(), true, 'gerichte.csv')).rejects.toThrow();
    expect(await rowCounts(tenantId)).toEqual(nothing);
  });
});
