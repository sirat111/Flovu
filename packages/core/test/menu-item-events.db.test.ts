import { archiveMenuItem, createMenuItem, setMenuItemAvailability } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { ActorSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Karten-Aenderungen werden protokolliert (AP-018, architect-Entscheidung 3). Jeder Kern-Befehl
// schreibt genau ein `menu_item.*`-Ereignis ins unveraenderliche Log. Diese Ereignisse haben KEINEN
// Bestellbezug: `order_id` null → `seq` null (DB-Invariante CHECK, AP-017). Der `actor` ist eine
// reine ID (kein Name, keine Personendaten).

type CreateResult =
  | { readonly ok: true; readonly itemId: string; readonly variantIds: readonly string[] }
  | {
      readonly ok: false;
      readonly error: 'price_missing' | 'forbidden' | 'invalid_input' | 'not_found';
    };
type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');

const ITEM_ID = 'd0d0d0d0-0000-4000-8000-000000000021';
const VARIANT_ID = 'd0d0d0d0-0000-4000-8000-000000000022';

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

interface EventRow {
  readonly order_id: string | null;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
}

describe('menu_item.* events are logged without order binding and with an id actor', () => {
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

  async function latestEvent(type: string): Promise<EventRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select order_id, seq, actor, payload from order_events where type = $1 order by occurred_at desc, id desc limit 1`,
        [type],
      );
      return res.rows[0];
    });
  }

  function expectMenuEvent(row: EventRow | undefined, expectedActor: string): void {
    expect(row).toBeDefined();
    expect(row?.order_id).toBeNull();
    expect(row?.seq).toBeNull();
    expect(row?.actor).toBe(expectedActor);
    expect(ActorSchema.safeParse(row?.actor).success).toBe(true);
  }

  it('createMenuItem logs menu_item.created with initial tax_rate and allergens in the payload', async () => {
    const result = await withTenant<CreateResult>(tenant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: ownerActor,
          category_id: categoryId,
          name: 'Protokoll-Pizza (erfunden)',
          tax_rate: 'standard',
          allergens: ['gluten'],
          variants: [],
          default_price_cents: 800,
        },
        makeDeps([ITEM_ID, VARIANT_ID]),
      ),
    );
    expect(result.ok).toBe(true);
    const row = await latestEvent('menu_item.created');
    expectMenuEvent(row, ownerActor);
    expect(row?.payload?.['item_id']).toBe(ITEM_ID);
    expect(row?.payload?.['tax_rate']).toBe('standard');
    expect(row?.payload?.['allergens']).toEqual(['gluten']);
  });

  it('archiveMenuItem by annahme logs menu_item.archived (order_id/seq null, actor as id)', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId);
    await seedVariant(migrator, tenant.id, itemId);
    await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'annahme', actor: annahmeActor },
        { now: () => FIXED_NOW },
      ),
    );
    expectMenuEvent(await latestEvent('menu_item.archived'), annahmeActor);
  });

  it('setMenuItemAvailability logs menu_item.availability_changed (order_id/seq null)', async () => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { available: true });
    await seedVariant(migrator, tenant.id, itemId);
    await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: false, role: 'annahme', actor: annahmeActor },
        { now: () => FIXED_NOW },
      ),
    );
    expectMenuEvent(await latestEvent('menu_item.availability_changed'), annahmeActor);
  });
});
