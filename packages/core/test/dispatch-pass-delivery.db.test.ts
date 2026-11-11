import { createEventRegistry, runDispatchPass, type DispatchedEvent } from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordEvent,
  recordUnboundEvent,
  secondsAfter,
  seedOrderWithEvents,
  tenantOfTx,
  UNTOUCHED,
} from './helpers/dispatch.js';

// Zustellung durch den Verteiler (ADR 0056 Punkt 2 und 4): Ein Durchlauf uebergibt jedes offene
// Ereignis allen passenden Handlern (Typfilter und '*'), innerhalb der Tenant-Transaktion, und setzt
// die Outbox-Zeile danach auf `dispatched` mit `dispatched_at` = hereingereichte Uhr. Mindestens
// einmal: erledigte Zeilen werden nie erneut zugestellt, auch nicht nach einem Neustart (frische
// Registrierung). Echtes PostgreSQL, gelesen als `fluvo_app`.

const T0 = TUESDAY_NOON_BERLIN;

// `tx.execute` liefert timestamptz als rohen Text (node-postgres-Typparser von drizzle).
type OccurredRow = { occurred_at: string };

async function occurredAtOf(tx: Tx, eventId: string): Promise<Date | undefined> {
  const res = await tx.execute<OccurredRow>(
    sql`select occurred_at from order_events where id = ${eventId}`,
  );
  const raw = res.rows[0]?.occurred_at;
  return raw === undefined ? undefined : new Date(raw);
}

describe('runDispatchPass delivers pending events to the registered handlers', () => {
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

  it('hands each event to the handlers of its type and to the catch-all handlers, then marks it dispatched at the injected time', async () => {
    const tenant = await freshTenant(migrator, 'Zustellung');
    const { eventIds } = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    const createdId = eventIds[0] ?? '';
    const consentId = await recordUnboundEvent(tenant.id);

    const typed: string[] = [];
    const all: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('order.created', async (_tx, event) => {
        typed.push(event.id);
      });
      ctx.events.on('*', async (_tx, event) => {
        all.push(event.id);
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(typed).toEqual([createdId]);
    expect([...all].sort()).toEqual([createdId, consentId].sort());
    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    for (const eventId of [createdId, consentId]) {
      const state = await outboxState(app, tenant.id, eventId);
      expect(state?.status).toBe('dispatched');
      expect(state?.dispatched_at?.getTime()).toBe(T0.getTime());
      expect(state?.attempts).toBe(0);
      expect(state?.last_error_code).toBeNull();
    }
  });

  it('a handler for another type is not called, and the row is dispatched all the same', async () => {
    const tenant = await freshTenant(migrator, 'Fremder Typ');
    const consentId = await recordUnboundEvent(tenant.id);

    const calls: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('order.created', async (_tx, event) => {
        calls.push(event.id);
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(calls).toEqual([]);
    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect((await outboxState(app, tenant.id, consentId))?.status).toBe('dispatched');
  });

  it('the handler receives the event as recorded in the log: id, tenant, type, order, seq, payload, actor, time', async () => {
    const tenant = await freshTenant(migrator, 'Ereignisform');
    const { orderId, eventIds } = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    const amended = await recordEvent(tenant.id, {
      type: 'order.amended',
      order_id: orderId,
      actor: 'system',
      payload: { revision: 2 },
    });

    const received: DispatchedEvent[] = [];
    const occurred = new Map<string, Date | undefined>();
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('order.amended', async (tx, event) => {
        received.push(event);
        occurred.set(event.id, await occurredAtOf(tx, event.id));
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(eventIds).toHaveLength(1);
    expect(received).toHaveLength(1);
    const event = received[0];
    expect(event).toMatchObject({
      id: amended.id,
      tenant_id: tenant.id,
      type: 'order.amended',
      order_id: orderId,
      seq: 2,
      payload: { revision: 2 },
      actor: 'system',
    });
    const loggedAt = occurred.get(amended.id);
    expect(loggedAt).toBeInstanceOf(Date);
    expect(new Date(event?.occurred_at ?? Number.NaN).getTime()).toBe(loggedAt?.getTime());
  });

  it('an event without an order arrives with order and seq null', async () => {
    const tenant = await freshTenant(migrator, 'Ohne Bestellung');
    const consentId = await recordUnboundEvent(tenant.id);

    const received: DispatchedEvent[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('consent.recorded', async (_tx, event) => {
        received.push(event);
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      id: consentId,
      tenant_id: tenant.id,
      type: 'consent.recorded',
      order_id: null,
      seq: null,
      payload: null,
      actor: 'system',
    });
  });

  it('the handler runs inside the transaction of the event tenant', async () => {
    const tenant = await freshTenant(migrator, 'Transaktion');
    await recordUnboundEvent(tenant.id);

    const txTenants: (string | null)[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (tx) => {
        txTenants.push(await tenantOfTx(tx));
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(txTenants).toEqual([tenant.id]);
  });

  it('a second pass does not deliver dispatched rows again', async () => {
    const tenant = await freshTenant(migrator, 'Zweiter Durchlauf');
    const consentId = await recordUnboundEvent(tenant.id);

    const calls: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        calls.push(event.id);
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));
    const second = await runDispatchPass(registry, passDeps(secondsAfter(T0, 60), [tenant.id]));

    expect(calls).toEqual([consentId]);
    expect(second).toMatchObject({ dispatched: 0, errored: 0 });
    // Die erste Zustellung bleibt massgeblich, der zweite Durchlauf fasst die Zeile nicht an.
    expect((await outboxState(app, tenant.id, consentId))?.dispatched_at?.getTime()).toBe(
      T0.getTime(),
    );
  });

  it('after a restart a fresh registry delivers what is still pending, and only that', async () => {
    const tenant = await freshTenant(migrator, 'Neustart');
    const before = await recordUnboundEvent(tenant.id);

    const firstRun: string[] = [];
    const firstRegistry = createEventRegistry();
    firstRegistry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        firstRun.push(event.id);
      });
    });
    await runDispatchPass(firstRegistry, passDeps(T0, [tenant.id]));

    // Waehrend der Server steht, entsteht ein weiteres Ereignis.
    const during = await recordUnboundEvent(tenant.id);
    expect(await outboxState(app, tenant.id, during)).toEqual(UNTOUCHED);

    const secondRun: string[] = [];
    const restarted = createEventRegistry();
    restarted.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        secondRun.push(event.id);
      });
    });
    await runDispatchPass(restarted, passDeps(secondsAfter(T0, 30), [tenant.id]));

    expect(firstRun).toEqual([before]);
    expect(secondRun).toEqual([during]);
    expect((await outboxState(app, tenant.id, during))?.status).toBe('dispatched');
  });

  it('a pass over a tenant without pending rows delivers nothing and fails nothing', async () => {
    const tenant = await freshTenant(migrator, 'Leer');

    const calls: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        calls.push(event.id);
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(calls).toEqual([]);
    expect(summary).toMatchObject({ dispatched: 0, errored: 0 });
  });
});
