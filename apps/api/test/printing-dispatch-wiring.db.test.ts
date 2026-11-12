import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { createModuleRegistry } from '../src/modules.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';
import { manualTicker } from './helpers/manual-ticker.js';
import { printJobsOf, seedPrinter } from './helpers/printing-fixture.js';

// Ende-zu-Ende vom Anlegen ueber die echte Route bis zum Druckauftrag (FA-06, ADR 0056 Punkt 2 und 4):
// Die Annahme legt von Hand an (gilt als quittiert, ADR 0010), der Verteiler-Takt des Servers stellt
// `order.created` an die Module des Servers zu, das Druck-Modul legt den Auftrag an. Ein zweiter Takt
// legt nichts nach. Der Takt wird von Hand ausgeloest: keine Wartezeit. Der Durchlauf bleibt ueber
// `listTenants` im eigenen, frischen Tenant; gelesen wird als `fluvo_app` unter RLS.

describe('an order created by hand over the route reaches the print queue', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function createTakeaway(
    app: ReturnType<typeof buildApp>,
    session: SessionFixture,
  ): Promise<string> {
    const tree = await seedMenuTree(migrator, session.tenantId);
    const { itemId, variantId } = await seedOrderableItem(
      migrator,
      session.tenantId,
      tree.categoryId,
    );
    const res = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: session.cookie },
      payload: {
        order_type: 'takeaway',
        idempotency_key: `print-route-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde Druckweg (erfunden)',
      },
    });
    expect(res.statusCode).toBe(201);
    const body: unknown = res.json();
    const orderId =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'order_id') : undefined;
    if (typeof orderId !== 'string') throw new Error('order response without order_id');
    return orderId;
  }

  it('queues one job on the printer of the restaurant, and a second tick adds none', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const printer = await seedPrinter(migrator, session.tenantId, {
      createdAt: new Date('2026-09-01T08:00:00.000Z'),
    });
    const ticks = manualTicker();
    const app = buildApp({
      deps: movableClock(new Date()).deps,
      dispatch: {
        intervalMs: 1_000,
        ticker: ticks.ticker,
        registry: createModuleRegistry(),
        listTenants: () => Promise.resolve([session.tenantId]),
      },
    });
    try {
      await app.ready();
      const orderId = await createTakeaway(app, session);
      expect(await printJobsOf(reader, session.tenantId, orderId)).toEqual([]);

      await ticks.fire();

      const jobs = await printJobsOf(reader, session.tenantId, orderId);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]).toMatchObject({
        tenant_id: session.tenantId,
        order_id: orderId,
        device_id: printer,
        copy_label: 'single',
        bon_type: 'initial',
        revision: 1,
        status: 'queued',
        triggered_by: 'ack',
      });

      await ticks.fire();
      expect(await printJobsOf(reader, session.tenantId, orderId)).toEqual(jobs);
    } finally {
      await app.close();
    }
  });
});
