import { archiveMenuItem, listMenuForOrdering, restoreMenuItem } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedCategory, seedItem, seedMenu, seedVariant } from '../../db/test/helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Kern-Befehle `archiveMenuItem`/`restoreMenuItem` und die Karten-Leseabfrage `listMenuForOrdering`
// gegen echtes PostgreSQL (AP-018, FA-12 Runde 59). „Entfernen" = Archivieren: `archived_at` wird
// gesetzt, Groessen/Preise bleiben. Leseabfrage filtert Archiviertes. Wiederherstellen nur Inhaber.
// Unbekannte ID → typisiertes `not_found`, KEIN Ereignis. Doppelte Aktion ist WIRKUNGSLOS
// (`changed:false`, kein neues Ereignis, Zeitstempel bleibt der erste); echte Aenderung → `changed:true`.
// Uhr hereingereicht (deterministisch).

type GuardResult =
  | { readonly ok: true; readonly changed: boolean }
  | { readonly ok: false; readonly error: 'forbidden' | 'not_found' | 'invalid_input' };

const OWNER_ID = '0a11ce00-0000-4000-8000-000000000001';
const ANNAHME_ID = '0a22ce00-0000-4000-8000-000000000002';
const ownerActor = `user:${OWNER_ID}`;
const annahmeActor = `user:${ANNAHME_ID}`;
const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const LATER = new Date('2026-10-07T12:00:00.000Z');

describe('archiveMenuItem / restoreMenuItem / listMenuForOrdering (core commands, real PostgreSQL)', () => {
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

  async function seedItemWithTwoVariants(): Promise<{
    itemId: string;
    variantIds: readonly string[];
  }> {
    const itemId = await seedItem(migrator, tenant.id, categoryId);
    const v1 = await seedVariant(migrator, tenant.id, itemId, { name: 'klein', priceCents: 790 });
    const v2 = await seedVariant(migrator, tenant.id, itemId, { name: 'groß', priceCents: 990 });
    return { itemId, variantIds: [v1, v2] };
  }

  async function readArchivedAt(itemId: string): Promise<Date | string | null> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ archived_at: Date | string | null }>(
        `select archived_at from menu_items where id = $1`,
        [itemId],
      );
      return res.rows[0]?.archived_at ?? null;
    });
  }

  async function readVariantIds(itemId: string): Promise<readonly string[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from menu_item_variants where item_id = $1 order by sort_order`,
        [itemId],
      );
      return res.rows.map((r) => r.id);
    });
  }

  async function countEvents(type: string, itemId: string): Promise<number> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = $1 and payload->>'item_id' = $2`,
        [type, itemId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  it('archiving sets archived_at (injected clock), keeps variants, reports changed:true', async () => {
    const { itemId, variantIds } = await seedItemWithTwoVariants();
    const result = await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    expect(result).toEqual({ ok: true, changed: true });

    const archivedAt = await readArchivedAt(itemId);
    if (archivedAt === null) throw new Error('archived_at was not set (erfunden)');
    expect(new Date(archivedAt).getTime()).toBe(FIXED_NOW.getTime());
    expect(new Set(await readVariantIds(itemId))).toEqual(new Set(variantIds));
    expect(await countEvents('menu_item.archived', itemId)).toBe(1);
  });

  it('archiving an already archived item is ineffective (changed:false, no new event, timestamp kept)', async () => {
    const { itemId } = await seedItemWithTwoVariants();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    const second = await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => LATER },
      ),
    );
    expect(second).toEqual({ ok: true, changed: false });
    const archivedAt = await readArchivedAt(itemId);
    if (archivedAt === null) throw new Error('archived_at was not set (erfunden)');
    // Zeitstempel bleibt der ERSTE (nicht LATER) — die doppelte Aktion hat nichts geaendert.
    expect(new Date(archivedAt).getTime()).toBe(FIXED_NOW.getTime());
    expect(await countEvents('menu_item.archived', itemId)).toBe(1);
  });

  it('archiving an unknown id returns not_found and writes no event', async () => {
    const unknownId = randomUUID();
    const result = await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: unknownId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await countEvents('menu_item.archived', unknownId)).toBe(0);
  });

  it('the ordering read excludes archived items but keeps active ones', async () => {
    const { itemId: archivedId } = await seedItemWithTwoVariants();
    const { itemId: activeId } = await seedItemWithTwoVariants();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: archivedId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    const ids = await withTenant<ReadonlyArray<{ id: string }>>(tenant.id, (tx) =>
      listMenuForOrdering(tx),
    ).then((items) => items.map((i) => i.id));
    expect(ids).toContain(activeId);
    expect(ids).not.toContain(archivedId);
  });

  it('restore is denied for annahme and allowed for the owner (archived_at back to null)', async () => {
    const { itemId } = await seedItemWithTwoVariants();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    const denied = await withTenant<GuardResult>(tenant.id, (tx) =>
      restoreMenuItem(
        tx,
        { item_id: itemId, role: 'annahme', actor: annahmeActor },
        { now: () => FIXED_NOW },
      ),
    );
    expect(denied).toEqual({ ok: false, error: 'forbidden' });
    expect(await readArchivedAt(itemId)).not.toBeNull();

    const allowed = await withTenant<GuardResult>(tenant.id, (tx) =>
      restoreMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    expect(allowed).toEqual({ ok: true, changed: true });
    expect(await readArchivedAt(itemId)).toBeNull();
  });

  it('restoring an active (non-archived) item is ineffective (changed:false, no event)', async () => {
    const { itemId } = await seedItemWithTwoVariants();
    const result = await withTenant<GuardResult>(tenant.id, (tx) =>
      restoreMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    expect(result).toEqual({ ok: true, changed: false });
    expect(await countEvents('menu_item.restored', itemId)).toBe(0);
  });

  it('listMenuForOrdering returns a deterministic order (sort_order, then id)', async () => {
    // Gleiche sort_order, verschiedene IDs: die Reihenfolge entscheidet dann die id (stabil).
    const hiId = 'ffffffff-0000-4000-8000-000000000002';
    const loId = 'ffffffff-0000-4000-8000-000000000001';
    // In „falscher" Reihenfolge angelegt (erst hoch, dann niedrig).
    await seedItem(migrator, tenant.id, categoryId, { id: hiId, sortOrder: 5 });
    await seedVariant(migrator, tenant.id, hiId);
    await seedItem(migrator, tenant.id, categoryId, { id: loId, sortOrder: 5 });
    await seedVariant(migrator, tenant.id, loId);

    const ids = await withTenant<ReadonlyArray<{ id: string }>>(tenant.id, (tx) =>
      listMenuForOrdering(tx),
    ).then((items) => items.map((i) => i.id).filter((id) => id === hiId || id === loId));
    expect(ids).toEqual([loId, hiId]);
  });

  it('restore reactivates the existing prices instead of recreating them', async () => {
    const { itemId, variantIds } = await seedItemWithTwoVariants();
    await withTenant<GuardResult>(tenant.id, (tx) =>
      archiveMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    await withTenant<GuardResult>(tenant.id, (tx) =>
      restoreMenuItem(
        tx,
        { item_id: itemId, role: 'owner', actor: ownerActor },
        { now: () => FIXED_NOW },
      ),
    );
    const after = await readVariantIds(itemId);
    expect(after).toHaveLength(2);
    expect(new Set(after)).toEqual(new Set(variantIds));
  });
});
