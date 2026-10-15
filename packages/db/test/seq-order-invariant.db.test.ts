import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// DB-Invariante: seq und order_id sind gekoppelt — entweder beide
// gesetzt oder beide null (CHECK ((order_id IS NULL) = (seq IS NULL))). Damit kann keine Zeile mit
// Bestellbezug ohne laufende Nummer (oder umgekehrt) entstehen, egal über welchen Pfad. Geprüft über
// Roh-Inserts als Eigentümer-Rolle. SQLSTATE 23514 = check_violation.

async function insertRaw(
  migrator: Client,
  tenantId: string,
  orderId: string | null,
  seq: number | null,
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into order_events (tenant_id, seq, order_id, type, actor) values ($1, $2, $3, 'order.created', 'system')`,
      [tenantId, seq, orderId],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

describe('order_events seq <-> order_id invariant (CHECK)', () => {
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('rejects an order-bound event with a null seq (23514)', async () => {
    // Echte Bestellung (FK), damit NUR der CHECK (seq null bei gesetzter order_id) verletzt ist.
    const orderId = await seedOrder(migrator, tenant.id, randomUUID());
    await expect(insertRaw(migrator, tenant.id, orderId, null)).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('rejects an event without order_id but with a seq (23514)', async () => {
    await expect(insertRaw(migrator, tenant.id, null, 1)).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('allows both null (event without order) and both set (order-bound event)', async () => {
    await expect(insertRaw(migrator, tenant.id, null, null)).resolves.toBeUndefined();
    const orderId = await seedOrder(migrator, tenant.id, randomUUID());
    await expect(insertRaw(migrator, tenant.id, orderId, 1)).resolves.toBeUndefined();
  });
});
