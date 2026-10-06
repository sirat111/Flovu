import { setMenuItemAvailability } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Kern-Befehl `setMenuItemAvailability` („momentan aus", FA-12 B12). Annahme UND Inhaber duerfen
// umschalten; KEIN automatisches Zuruecksetzen. „Momentan aus" ist kein Archivieren (`archived_at`
// bleibt null). Unbekannte ID → `not_found`, kein Ereignis. Gleicher Wert → wirkungslos
// (`changed:false`, kein Ereignis). Echte Aenderung → `changed:true` + Ereignis.

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW };

describe('setMenuItemAvailability (core command, real PostgreSQL)', () => {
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

  async function seedActiveItem(): Promise<string> {
    const itemId = await seedItem(migrator, tenant.id, categoryId, { available: true });
    await seedVariant(migrator, tenant.id, itemId);
    return itemId;
  }

  async function readRow(itemId: string): Promise<{ available: boolean; archivedAtNull: boolean }> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ available: boolean; archived_at: Date | string | null }>(
        `select available, archived_at from menu_items where id = $1`,
        [itemId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error('item not found (erfunden)');
      return { available: row.available, archivedAtNull: row.archived_at === null };
    });
  }

  async function countAvailabilityEvents(itemId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = 'menu_item.availability_changed' and payload->>'item_id' = $1`,
        [itemId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('annahme may switch an item to momentan aus; it stays off and is not archived', async () => {
    const itemId = await seedActiveItem();
    const result = await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: false, role: 'annahme', actor: annahmeActor },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });

    const row = await readRow(itemId);
    expect(row.available).toBe(false);
    expect(row.archivedAtNull).toBe(true);
    expect((await readRow(itemId)).available).toBe(false);
  });

  it('setting the same availability value again is ineffective (changed:false, no event)', async () => {
    const itemId = await seedActiveItem();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: false, role: 'annahme', actor: annahmeActor },
        deps,
      ),
    );
    const second = await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: false, role: 'annahme', actor: annahmeActor },
        deps,
      ),
    );
    expect(second).toEqual({ ok: true, changed: false });
    expect(await countAvailabilityEvents(itemId)).toBe(1);
  });

  it('an unknown id returns not_found and writes no event', async () => {
    const unknownId = randomUUID();
    const result = await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: unknownId, available: false, role: 'annahme', actor: annahmeActor },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countAvailabilityEvents(unknownId)).toBe(0);
  });

  it('only a manual switch turns it back on (owner re-enables)', async () => {
    const itemId = await seedActiveItem();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: false, role: 'annahme', actor: annahmeActor },
        deps,
      ),
    );
    expect((await readRow(itemId)).available).toBe(false);

    await withTenant<GuardResult>(tenant.id, (tx) =>
      setMenuItemAvailability(
        tx,
        { item_id: itemId, available: true, role: 'owner', actor: ownerActor },
        deps,
      ),
    );
    expect((await readRow(itemId)).available).toBe(true);
  });
});
