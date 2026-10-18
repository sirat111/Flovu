import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedOrderItem, seedTenant, type SeededTenant } from './helpers/seed.js';

// AP-032, Migration 0013: Eine Positionsnotiz gehoert zu genau einer Position einer Fassung. Der
// zusammengesetzte FK (tenant_id, order_id, revision, position_no) → order_items verhindert eine
// Notiz ohne Position (verwaiste Klasse-a-Daten). Gesaet und geschrieben als Eigentuemer unter
// Tenant-Kontext (RLS bleibt aktiv); der FK gilt fuer jede Rolle.

describe('order_item_notes references an existing order position (composite FK, 0013)', () => {
  let migrator: Client;
  let tenant: SeededTenant;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    orderId = await seedOrder(migrator, tenant.id, randomUUID());
    await seedOrderItem(migrator, tenant.id, orderId, { revision: 1, positionNo: 1 });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function insertNote(revision: number, positionNo: number): Promise<unknown> {
    return runAsTenant(migrator, tenant.id, () =>
      migrator.query(
        `insert into order_item_notes (tenant_id, order_id, revision, position_no, note)
         values ($1, $2, $3, $4, 'ohne Zwiebeln (erfunden)')`,
        [tenant.id, orderId, revision, positionNo],
      ),
    );
  }

  it('accepts a note for an existing position', async () => {
    await expect(insertNote(1, 1)).resolves.toBeDefined();
  });

  it('rejects a note for a position that does not exist (23503)', async () => {
    await expect(insertNote(1, 2)).rejects.toMatchObject({ code: '23503' });
  });

  it('rejects a note for a revision that does not exist (23503)', async () => {
    await expect(insertNote(2, 1)).rejects.toMatchObject({ code: '23503' });
  });
});
