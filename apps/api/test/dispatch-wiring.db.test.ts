import {
  createEventRegistry,
  DISPATCH_MAX_ATTEMPTS,
  DISPATCH_RETRY_MAX_DELAY_MS,
  dispatchRetryDelayMs,
  type EventRegistry,
} from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock, type MovableClock } from './helpers/clock.js';
import { manualTicker, type ManualTicker } from './helpers/manual-ticker.js';

// Vom Anlegen ueber die echte Route bis zur Zustellung durch den Verteiler-Takt im Server (ADR 0056
// Punkt 2, 3, 4). Der Takt wird von Hand ausgeloest, die Uhr der App von Hand vorgestellt: keine
// Wartezeit. Ein Pruef-Modul meldet, was es bekommt und unter welchem Tenant seine Transaktion laeuft.
// Andere Testdateien schreiben gleichzeitig offene Outbox-Zeilen; der Durchlauf bleibt deshalb ueber
// `listTenants` in den eigenen, frischen Tenants. Gelesen wird als `fluvo_app` unter RLS.

const INTERVAL_MS = 1_000;

interface Delivery {
  readonly eventId: string;
  readonly orderId: string | null;
  readonly eventTenant: string;
  readonly txTenant: string | null;
}

interface OutboxRow {
  readonly event_id: string;
  readonly status: string;
  readonly attempts: number;
}

async function tenantOfTx(tx: Tx): Promise<string | null> {
  const res = await tx.execute<{ tenant: string | null }>(
    sql`select nullif(current_setting('app.tenant_id', true), '') as tenant`,
  );
  return res.rows[0]?.tenant ?? null;
}

// Pruef-Modul: merkt sich jedes `order.created`, das es bekommt, oder scheitert absichtlich.
function probeRegistry(
  delivered: Delivery[],
  behaviour: 'record' | 'fail' = 'record',
): EventRegistry {
  const registry = createEventRegistry();
  registry.module('probe', (ctx) => {
    ctx.events.on('order.created', async (tx, event) => {
      if (behaviour === 'fail') throw new Error('probe handler fails on purpose');
      delivered.push({
        eventId: event.id,
        orderId: event.order_id,
        eventTenant: event.tenant_id,
        txTenant: await tenantOfTx(tx),
      });
    });
  });
  return registry;
}

describe('dispatch loop in the server delivers events of orders created over the route', () => {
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

  async function createOrderOverRoute(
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
        idempotency_key: `dispatch-${randomUUID()}`,
        items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        contact_name: 'Testkunde Verteiler (erfunden)',
      },
    });
    expect(res.statusCode).toBe(201);
    const body: unknown = res.json();
    const orderId =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'order_id') : undefined;
    if (typeof orderId !== 'string') throw new Error('order response without order_id');
    return orderId;
  }

  async function createdEventOutbox(
    tenantId: string,
    orderId: string,
  ): Promise<OutboxRow | undefined> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<OutboxRow>(
        `select d.event_id, d.status, d.attempts
           from event_dispatch d
           join order_events e on e.tenant_id = d.tenant_id and e.id = d.event_id
          where e.order_id = $1 and e.type = 'order.created'`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  function appWith(
    registry: EventRegistry,
    tenantIds: readonly string[],
    clock: MovableClock,
    ticks: ManualTicker,
  ): ReturnType<typeof buildApp> {
    return buildApp({
      deps: clock.deps,
      dispatch: {
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        registry,
        listTenants: () => Promise.resolve(tenantIds),
      },
    });
  }

  it('delivers the order of each tenant once, under its own tenant, and a second pass has no effect', async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const delivered: Delivery[] = [];
    const ticks = manualTicker();
    const app = appWith(
      probeRegistry(delivered),
      [sessionA.tenantId, sessionB.tenantId],
      movableClock(new Date()),
      ticks,
    );
    try {
      await app.ready();
      const orderA = await createOrderOverRoute(app, sessionA);
      const orderB = await createOrderOverRoute(app, sessionB);
      expect((await createdEventOutbox(sessionA.tenantId, orderA))?.status).toBe('pending');

      await ticks.fire();

      const ofA = delivered.filter((d) => d.orderId === orderA);
      const ofB = delivered.filter((d) => d.orderId === orderB);
      expect(ofA).toHaveLength(1);
      expect(ofB).toHaveLength(1);
      expect(ofA[0]).toMatchObject({ eventTenant: sessionA.tenantId, txTenant: sessionA.tenantId });
      expect(ofB[0]).toMatchObject({ eventTenant: sessionB.tenantId, txTenant: sessionB.tenantId });
      expect((await createdEventOutbox(sessionA.tenantId, orderA))?.status).toBe('dispatched');
      expect((await createdEventOutbox(sessionB.tenantId, orderB))?.status).toBe('dispatched');

      // Zweiter Durchlauf: nichts mehr offen, keine zweite Wirkung.
      await ticks.fire();
      expect(delivered.filter((d) => d.orderId === orderA)).toHaveLength(1);
      expect(delivered.filter((d) => d.orderId === orderB)).toHaveLength(1);
    } finally {
      await app.close();
    }
  });

  it('a pass over tenant B leaves the order of tenant A untouched', async () => {
    const sessionA = await seedSignedInSession(migrator, { role: 'annahme' });
    const sessionB = await seedSignedInSession(migrator, { role: 'annahme' });
    const delivered: Delivery[] = [];
    const ticks = manualTicker();
    const app = appWith(
      probeRegistry(delivered),
      [sessionB.tenantId],
      movableClock(new Date()),
      ticks,
    );
    try {
      await app.ready();
      const orderA = await createOrderOverRoute(app, sessionA);

      await ticks.fire();

      expect(delivered.filter((d) => d.orderId === orderA)).toEqual([]);
      expect(delivered.filter((d) => d.eventTenant === sessionA.tenantId)).toEqual([]);
      expect(await createdEventOutbox(sessionA.tenantId, orderA)).toMatchObject({
        status: 'pending',
        attempts: 0,
      });
    } finally {
      await app.close();
    }
  });

  it('retries a failing handler on the clock of the app and ends the row as failed after the limit', async () => {
    const session = await seedSignedInSession(migrator, { role: 'annahme' });
    const clock = movableClock(new Date());
    const ticks = manualTicker();
    const app = appWith(probeRegistry([], 'fail'), [session.tenantId], clock, ticks);
    try {
      await app.ready();
      const orderId = await createOrderOverRoute(app, session);

      await ticks.fire();
      expect(await createdEventOutbox(session.tenantId, orderId)).toMatchObject({
        status: 'pending',
        attempts: 1,
      });

      // Ohne vorgestellte Uhr ist der naechste Versuch noch nicht faellig.
      await ticks.fire();
      expect((await createdEventOutbox(session.tenantId, orderId))?.attempts).toBe(1);

      // Die Wartezeit steigt nach jedem Fehlschlag; die Uhr springt genau auf den naechsten Versuch.
      for (let attempt = 2; attempt <= DISPATCH_MAX_ATTEMPTS; attempt += 1) {
        clock.advance(dispatchRetryDelayMs(attempt - 1));
        await ticks.fire();
        expect((await createdEventOutbox(session.tenantId, orderId))?.attempts).toBe(attempt);
      }
      expect(await createdEventOutbox(session.tenantId, orderId)).toMatchObject({
        status: 'failed',
        attempts: DISPATCH_MAX_ATTEMPTS,
      });

      // Danach bleibt die Zeile sichtbar `failed`, auch nach weiteren Durchlaeufen.
      clock.advance(DISPATCH_RETRY_MAX_DELAY_MS);
      await ticks.fire();
      expect(await createdEventOutbox(session.tenantId, orderId)).toMatchObject({
        status: 'failed',
        attempts: DISPATCH_MAX_ATTEMPTS,
      });
    } finally {
      await app.close();
    }
  });
});
