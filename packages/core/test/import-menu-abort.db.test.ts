import { importMenu } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedMenu,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { templatePlan } from './helpers/menu-import-template.js';

// Abbruch mittendrin: Ein Kern-Befehl lehnt ab, nachdem schon Kategorien, Größen, ein Gericht, Zutaten und ein Extra
// geschrieben sind. Das Plan-Schema lässt keinen Plan durch, an dem ein echter Befehl scheitern müsste; deshalb lehnt
// hier ein Ersatz für `createMenuOption` das zweite Extra ab, wie die Kartenpflege es bei einem Namenskonflikt täte.
// Alles andere läuft über die echten Befehle gegen PostgreSQL als `fluvo_app`. Erfundene Daten aus der Vorlage.

const REFUSED_EXTRA = 'Oliven';

vi.mock('../src/menu-option-commands.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../src/menu-option-commands.js')>();
  return {
    ...original,
    createMenuOption: (...args: Parameters<typeof original.createMenuOption>) =>
      args[1].name === REFUSED_EXTRA
        ? Promise.resolve({ ok: false, error: 'name_taken' } as const)
        : original.createMenuOption(...args),
  };
});

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const TABLES = [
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

describe('importMenu, refused in the middle', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function rowCounts(tenantId: string): Promise<Record<string, number>> {
    return runAsTenant(migrator, tenantId, async () => {
      const counts: Record<string, number> = {};
      for (const table of TABLES) {
        const res = await migrator.query<{ n: string }>(
          `select count(*) as n from ${table} where tenant_id = $1`,
          [tenantId],
        );
        counts[table] = Number(res.rows[0]?.n ?? 0);
      }
      return counts;
    });
  }

  it('rolls everything back and names the source, in the dry run as well', async () => {
    const tenant = await seedTenant(migrator, { name: 'Testpizzeria Abbruch (erfunden)' });
    await seedMenu(migrator, tenant.id);
    for (const apply of [true, false]) {
      const result = await withTenant(tenant.id, (tx) =>
        importMenu(tx, templatePlan(), deps, { apply }),
      );
      expect(result).toEqual({
        ok: false,
        error: 'name_taken',
        source: { sheet: 'extras.csv', row: 3 },
      });
      expect(await rowCounts(tenant.id)).toEqual(Object.fromEntries(TABLES.map((t) => [t, 0])));
    }
  });
});
