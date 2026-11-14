import { createEventRegistry, runDispatchPass, type DispatchedEvent } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  type OutboxState,
  passDeps,
  recordUnboundEvent,
  retrySchedule,
  secondsAfter,
  seedOrderWithEvents,
  UNTOUCHED,
} from './helpers/dispatch.js';

// Reihenfolge je Bestellung (ADR 0056 Punkt 2): Je Tenant wird nach `seq` aufsteigend zugestellt. Ein
// noch offenes aelteres Ereignis derselben Bestellung haelt die juengeren zurueck, auch solange es
// auf seinen naechsten Versuch wartet; keine `dispatched`-Markierung springt ueber eine offene Luecke.
// Ist das aeltere endgueltig `failed`, enden die juengeren derselben Bestellung im naechsten Durchlauf
// ebenfalls `failed` mit `blocked_by_failed`, ohne Versuch und ohne Handler. Andere Bestellungen
// desselben Tenants laufen weiter; Ereignisse ohne Bestellbezug werden einzeln zugestellt.

const T0 = TUESDAY_NOON_BERLIN;

const FIVE_STEPS = [
  'order.created',
  'order.acknowledged',
  'order.amended',
  'order.note_changed',
  'order.time_changed',
] as const;

interface Arrival {
  readonly orderId: string | null;
  readonly seq: number | null;
  readonly id: string;
}

function arrivalOf(event: DispatchedEvent): Arrival {
  return { orderId: event.order_id, seq: event.seq, id: event.id };
}

function seqsOf(arrivals: readonly Arrival[], orderId: string): (number | null)[] {
  return arrivals.filter((a) => a.orderId === orderId).map((a) => a.seq);
}

describe('runDispatchPass keeps the order of each order’s events', () => {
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

  it('delivers the events of one order in ascending seq', async () => {
    const tenant = await freshTenant(migrator, 'Reihenfolge');
    const x = await seedOrderWithEvents(migrator, tenant.id, FIVE_STEPS);
    const y = await seedOrderWithEvents(migrator, tenant.id, FIVE_STEPS);

    const arrivals: Arrival[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        arrivals.push(arrivalOf(event));
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(seqsOf(arrivals, x.orderId)).toEqual([1, 2, 3, 4, 5]);
    expect(seqsOf(arrivals, y.orderId)).toEqual([1, 2, 3, 4, 5]);
    expect(summary).toMatchObject({ dispatched: 10, errored: 0 });
  });

  it('a failing older event holds back the younger events of the same order, while another order goes through', async () => {
    const tenant = await freshTenant(migrator, 'Luecke');
    const x = await seedOrderWithEvents(migrator, tenant.id, FIVE_STEPS);
    const y = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    const failingId = x.eventIds[0] ?? '';

    const arrivals: Arrival[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === failingId) throw new Error('printer queue unavailable');
        arrivals.push(arrivalOf(event));
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(seqsOf(arrivals, x.orderId)).toEqual([]);
    expect(seqsOf(arrivals, y.orderId)).toEqual([1, 2]);
    expect(summary).toMatchObject({ dispatched: 2, errored: 1 });

    // Die juengeren Ereignisse von X sind nicht einmal versucht worden: unveraendert offen.
    for (const eventId of x.eventIds.slice(1)) {
      expect(await outboxState(app, tenant.id, eventId)).toEqual(UNTOUCHED);
    }
    expect((await outboxState(app, tenant.id, failingId))?.status).toBe('pending');
    for (const eventId of y.eventIds) {
      expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
    }
  });

  it('the younger events stay back while the older one waits for its retry, and follow it in seq order once it succeeds', async () => {
    const tenant = await freshTenant(migrator, 'Rueckzug');
    const x = await seedOrderWithEvents(migrator, tenant.id, FIVE_STEPS);
    const failingId = x.eventIds[0] ?? '';

    let healed = false;
    const arrivals: Arrival[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === failingId && !healed) throw new Error('printer queue unavailable');
        arrivals.push(arrivalOf(event));
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));
    healed = true;

    // Vor Ablauf der Wartezeit: weder das aeltere noch ein juengeres Ereignis.
    const early = await runDispatchPass(registry, passDeps(secondsAfter(T0, 5), [tenant.id]));
    expect(arrivals).toEqual([]);
    expect(early).toMatchObject({ dispatched: 0, errored: 0 });
    for (const eventId of x.eventIds.slice(1)) {
      expect(await outboxState(app, tenant.id, eventId)).toEqual(UNTOUCHED);
    }

    const due = await runDispatchPass(registry, passDeps(secondsAfter(T0, 10), [tenant.id]));
    expect(seqsOf(arrivals, x.orderId)).toEqual([1, 2, 3, 4, 5]);
    expect(due).toMatchObject({ dispatched: 5, errored: 0 });
    for (const eventId of x.eventIds) {
      expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
    }
  });

  it('events without an order are delivered one by one: a failing one holds back no other', async () => {
    const tenant = await freshTenant(migrator, 'Ohne Bestellbezug');
    const failingId = await recordUnboundEvent(tenant.id);
    const laterId = await recordUnboundEvent(tenant.id);

    const arrivals: Arrival[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === failingId) throw new Error('printer queue unavailable');
        arrivals.push(arrivalOf(event));
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(arrivals.map((a) => a.id)).toEqual([laterId]);
    expect(summary).toMatchObject({ dispatched: 1, errored: 1 });
    expect((await outboxState(app, tenant.id, laterId))?.status).toBe('dispatched');
    expect((await outboxState(app, tenant.id, failingId))?.status).toBe('pending');
  });

  it('once the older event has failed for good, the younger events of its order end failed as blocked, unseen by any handler, while another order runs on', async () => {
    const tenant = await freshTenant(migrator, 'Festhaengender Schwanz');
    const x = await seedOrderWithEvents(migrator, tenant.id, [
      'order.created',
      'order.amended',
      'order.note_changed',
    ]);
    const y = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    const failingId = x.eventIds[0] ?? '';
    const younger = x.eventIds.slice(1);

    const arrivals: Arrival[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === failingId) throw new Error('printer queue unavailable');
        arrivals.push(arrivalOf(event));
      });
    });

    // Vier Fehlschlaege, jeder Versuch genau bei Faelligkeit: das aeltere ist noch offen, die juengeren
    // warten unveraendert.
    const schedule = retrySchedule(T0);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await runDispatchPass(registry, passDeps(schedule[attempt - 1] ?? T0, [tenant.id]));
      for (const eventId of younger) {
        expect(await outboxState(app, tenant.id, eventId)).toEqual(UNTOUCHED);
      }
    }
    const fifth = schedule[4] ?? T0;
    await runDispatchPass(registry, passDeps(fifth, [tenant.id]));
    const failed = await outboxState(app, tenant.id, failingId);
    expect(failed?.status).toBe('failed');
    expect(failed?.last_error_code).toBe('printing:handler_failed');

    // Im naechsten Durchlauf enden die juengeren sichtbar; die andere Bestellung laeuft weiter.
    const later = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    await runDispatchPass(registry, passDeps(secondsAfter(fifth, 10), [tenant.id]));

    for (const eventId of younger) {
      const state = await outboxState(app, tenant.id, eventId);
      expect(state?.status).toBe('failed');
      expect(state?.last_error_code).toBe('blocked_by_failed');
      expect(state?.attempts).toBe(0);
      expect(state?.dispatched_at).toBeNull();
    }
    expect(seqsOf(arrivals, x.orderId)).toEqual([]);
    expect(seqsOf(arrivals, y.orderId)).toEqual([1]);
    expect(seqsOf(arrivals, later.orderId)).toEqual([1]);
    for (const eventId of [...y.eventIds, ...later.eventIds]) {
      expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
    }

    // Endzustand: weitere Durchlaeufe aendern nichts mehr an der Bestellung.
    const statesOfX = async (): Promise<(OutboxState | undefined)[]> => {
      const states: (OutboxState | undefined)[] = [];
      for (const eventId of x.eventIds) states.push(await outboxState(app, tenant.id, eventId));
      return states;
    };
    const settled = await statesOfX();
    await runDispatchPass(registry, passDeps(secondsAfter(T0, 3600), [tenant.id]));
    expect(await statesOfX()).toEqual(settled);
    expect(seqsOf(arrivals, x.orderId)).toEqual([]);
  });
});
