import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// Der Event-Writer und der einzige DB-Zugang kommen aus `@fluvo/db` (Phase 3, Bauschritt B3).
// Rot aus dem richtigen Grund, solange diese Exporte fehlen: der Import schlaegt zur Ladezeit fehl.
import { appendOrderEvent, withTenant } from '@fluvo/db';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// `seq` je `(tenant_id, order_id)` ist lueckenlos 1..N — auch bei N parallelen Inserts
// (architect-Entscheidung 1: max(seq)+1 in der Transaktion, partieller Unique, SAVEPOINT-Retry).
// Geprueft ueber den Writer `appendOrderEvent` innerhalb `withTenant`, gelesen als `fluvo_app`.
// Seit AP-022 traegt `order_events` den FK (tenant_id, order_id) → orders: die Bestellungen werden
// vorher per `seedOrder` angelegt (Verhalten unveraendert, nur echtes Setup statt erfundener order_id).

describe('order_events seq is gapless per order', () => {
  let app: Client;
  let migrator: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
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
