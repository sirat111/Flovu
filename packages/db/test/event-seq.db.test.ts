import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Der Event-Writer und der einzige DB-Zugang kommen aus `@fluvo/db`.
import { appendOrderEvent, withTenant } from '@fluvo/db';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// `seq` je `(tenant_id, order_id)` ist lueckenlos 1..N — auch bei N parallelen Inserts
// (max(seq)+1 in der Transaktion, partieller Unique, SAVEPOINT-Retry).
// Geprueft ueber den Writer `appendOrderEvent` innerhalb `withTenant`, gelesen als `fluvo_app`.
// `order_events` traegt den FK (tenant_id, order_id) → orders: die Bestellungen werden vorher per
// `seedOrder` angelegt.

describe('order_events seq is gapless per order', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function readSeqs(orderId: string): Promise<readonly number[]> {
    return runAsTenant(app, tenant.id, async () => {
      const res = await app.query<{ seq: string }>(
        `select seq from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows.map((r) => Number(r.seq));
    });
  }

  it('assigns seq 1..N for sequential appends to the same order', async () => {
    const orderId = randomUUID();
    await seedOrder(migrator, tenant.id, orderId);
    await withTenant(tenant.id, async (tx) => {
      for (let i = 0; i < 5; i += 1) {
        await appendOrderEvent(tx, { order_id: orderId, type: 'order.created', actor: 'system' });
      }
    });
    expect(await readSeqs(orderId)).toEqual([1, 2, 3, 4, 5]);
  });

  it('stays gapless under concurrent appends to the same order', async () => {
    const orderId = randomUUID();
    await seedOrder(migrator, tenant.id, orderId);
    const N = 10;
    await Promise.all(
      Array.from({ length: N }, () =>
        withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { order_id: orderId, type: 'order.created', actor: 'system' }),
        ),
      ),
    );
    const seqs = await readSeqs(orderId);
    expect([...seqs].sort((a, b) => a - b)).toEqual(Array.from({ length: N }, (_, i) => i + 1));
  });
});
