import { requeueFailedDispatch } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  failForGood,
  freshTenant,
  outboxState,
  seedOrderWithEvents,
  type OutboxState,
} from './helpers/dispatch.js';

// Zwei-Tenant-Nachweis fuer den Rueckweg aus `failed` (ADR 0056 Punkt 8, Regel 6): Unter Tenant A
// beruehrt `requeueFailedDispatch` nur Zeilen von A. Eine Bestellung von B ist unter A unsichtbar und
// wird wie eine unbekannte beantwortet; die Zeilen von B bleiben in jedem Feld, wie sie waren. Der
// Befehl laeuft ueber `withTenant` als Laufzeitrolle `fluvo_app` (RLS greift), gelesen wird ebenso.

const T0 = TUESDAY_NOON_BERLIN;

async function statesOf(
  app: DbClient,
  tenantId: string,
  eventIds: readonly string[],
): Promise<(OutboxState | undefined)[]> {
  const states: (OutboxState | undefined)[] = [];
  for (const eventId of eventIds) states.push(await outboxState(app, tenantId, eventId));
  return states;
}

describe('requeueFailedDispatch keeps two tenants apart', () => {
  let app: DbClient;
  let migrator: DbClient;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function twoTenantsWithFailedOrders() {
    const tenantA = await freshTenant(migrator, 'Mandant A Rueckweg');
    const tenantB = await freshTenant(migrator, 'Mandant B Rueckweg');
    const orderA = await seedOrderWithEvents(migrator, tenantA.id, [
      'order.created',
      'order.amended',
    ]);
    const orderB = await seedOrderWithEvents(migrator, tenantB.id, [
      'order.created',
      'order.amended',
    ]);
    await failForGood(tenantA.id, [orderA.eventIds[0] ?? ''], T0);
    await failForGood(tenantB.id, [orderB.eventIds[0] ?? ''], T0);
    return { tenantA, tenantB, orderA, orderB };
  }

  it('under tenant A with an order of A: only the rows of A are requeued', async () => {
    const { tenantA, tenantB, orderA, orderB } = await twoTenantsWithFailedOrders();
    const bBefore = await statesOf(app, tenantB.id, orderB.eventIds);
    expect(bBefore.map((s) => s?.status)).toEqual(['failed', 'failed']);

    const result = await withTenant(tenantA.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: orderA.orderId }),
    );

    expect(result).toMatchObject({ ok: true, requeued: 2 });
    expect((await statesOf(app, tenantA.id, orderA.eventIds)).map((s) => s?.status)).toEqual([
      'pending',
      'pending',
    ]);
    expect(await statesOf(app, tenantB.id, orderB.eventIds)).toEqual(bBefore);
  });

  it('under tenant A with an order of B: order_not_found, and B stays unchanged in every field', async () => {
    const { tenantA, tenantB, orderA, orderB } = await twoTenantsWithFailedOrders();
    const aBefore = await statesOf(app, tenantA.id, orderA.eventIds);
    const bBefore = await statesOf(app, tenantB.id, orderB.eventIds);

    const result = await withTenant(tenantA.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: orderB.orderId }),
    );

    expect(result).toEqual({ ok: false, error: 'order_not_found' });
    expect(await statesOf(app, tenantB.id, orderB.eventIds)).toEqual(bBefore);
    expect(await statesOf(app, tenantA.id, orderA.eventIds)).toEqual(aBefore);
  });
});
