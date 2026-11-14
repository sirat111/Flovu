import { randomUUID } from 'node:crypto';
import { createEventRegistry, requeueFailedDispatch, runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { RequeueFailedDispatchInputSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  failForGood,
  freshTenant,
  outboxState,
  passDeps,
  recordEvent,
  secondsAfter,
  seedOrderWithEvents,
  UNTOUCHED,
  type OutboxState,
} from './helpers/dispatch.js';

// Rueckweg aus `failed` (ADR 0056 Punkt 8): `requeueFailedDispatch` setzt unter dem Tenant alle
// `failed`-Zeilen einer Bestellung — die gescheiterte und die dahinter blockierten — wieder auf
// `pending`, mit `attempts` 0 und ohne Wartezeit; `last_error_code` bleibt als Spur stehen. Danach stellt
// der Verteiler sie in `seq`-Reihenfolge zu. `order_events` bleibt unberuehrt (Regel 7); andere Zeilen
// derselben Bestellung und andere Bestellungen bleiben, wie sie sind. Gelesen wird als `fluvo_app`
// unter RLS. Erfundene Testdaten.

const T0 = TUESDAY_NOON_BERLIN;

type EventRow = Record<string, unknown>;

async function orderEventsOf(app: DbClient, tenantId: string): Promise<EventRow[]> {
  return runAsTenant(app, tenantId, async () => {
    const res = await app.query<EventRow>(`select * from order_events order by id`);
    return res.rows;
  });
}

async function statesOf(
  app: DbClient,
  tenantId: string,
  eventIds: readonly string[],
): Promise<(OutboxState | undefined)[]> {
  const states: (OutboxState | undefined)[] = [];
  for (const eventId of eventIds) states.push(await outboxState(app, tenantId, eventId));
  return states;
}

describe('requeueFailedDispatch puts the failed deliveries of one order back in line', () => {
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

  it('requeues the failed event and the ones blocked behind it, and the next pass delivers them in seq order', async () => {
    const tenant = await freshTenant(migrator, 'Wieder anstossen');
    const x = await seedOrderWithEvents(migrator, tenant.id, [
      'order.created',
      'order.acknowledged',
      'order.amended',
      'order.note_changed',
    ]);
    const [deliveredId = '', headId = '', ...blockedIds] = x.eventIds;
    const afterFailure = await failForGood(tenant.id, [headId], T0);

    expect((await outboxState(app, tenant.id, deliveredId))?.status).toBe('dispatched');
    expect((await outboxState(app, tenant.id, headId))?.status).toBe('failed');
    for (const eventId of blockedIds) {
      expect((await outboxState(app, tenant.id, eventId))?.last_error_code).toBe(
        'blocked_by_failed',
      );
    }
    // Ein juengeres Ereignis, das erst nach dem Scheitern geschrieben wurde: noch nie versucht.
    const fresh = await recordEvent(tenant.id, {
      type: 'order.time_changed',
      order_id: x.orderId,
      actor: 'system',
    });
    const deliveredBefore = await outboxState(app, tenant.id, deliveredId);

    const result = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: x.orderId }),
    );

    expect(result).toEqual({
      ok: true,
      requeued: 3,
      byCode: { 'printing:handler_failed': 1, blocked_by_failed: 2 },
    });
    expect(await outboxState(app, tenant.id, headId)).toEqual({
      status: 'pending',
      attempts: 0,
      last_error_code: 'printing:handler_failed',
      next_attempt_at: null,
      dispatched_at: null,
    });
    for (const eventId of blockedIds) {
      expect(await outboxState(app, tenant.id, eventId)).toEqual({
        status: 'pending',
        attempts: 0,
        last_error_code: 'blocked_by_failed',
        next_attempt_at: null,
        dispatched_at: null,
      });
    }
    // Zugestellte und noch offene Zeilen derselben Bestellung bleiben, wie sie sind.
    expect(await outboxState(app, tenant.id, deliveredId)).toEqual(deliveredBefore);
    expect(await outboxState(app, tenant.id, fresh.id)).toEqual(UNTOUCHED);

    // Der Handler ist wieder heil: Der naechste Durchlauf stellt alles in `seq`-Reihenfolge zu.
    const seqs: (number | null)[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.order_id === x.orderId) seqs.push(event.seq);
      });
    });
    const summary = await runDispatchPass(registry, passDeps(afterFailure, [tenant.id]));

    expect(seqs).toEqual([2, 3, 4, 5]);
    expect(summary).toMatchObject({ dispatched: 4, errored: 0 });
    for (const eventId of [headId, ...blockedIds, fresh.id]) {
      expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
    }
  });

  it('leaves failed rows of another order of the same tenant alone', async () => {
    const tenant = await freshTenant(migrator, 'Andere Bestellung');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    const y = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    await failForGood(tenant.id, [x.eventIds[0] ?? '', y.eventIds[0] ?? ''], T0);
    const yBefore = await statesOf(app, tenant.id, y.eventIds);
    expect(yBefore.map((s) => s?.status)).toEqual(['failed', 'failed']);

    const result = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: x.orderId }),
    );

    expect(result).toMatchObject({ ok: true, requeued: 2 });
    expect((await statesOf(app, tenant.id, x.eventIds)).map((s) => s?.status)).toEqual([
      'pending',
      'pending',
    ]);
    expect(await statesOf(app, tenant.id, y.eventIds)).toEqual(yBefore);
  });

  it('changes no row of the event log', async () => {
    const tenant = await freshTenant(migrator, 'Log unveraendert');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    await failForGood(tenant.id, [x.eventIds[0] ?? ''], T0);
    const before = await orderEventsOf(app, tenant.id);
    expect(before.length).toBeGreaterThanOrEqual(2);

    const result = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: x.orderId }),
    );

    expect(result).toMatchObject({ ok: true, requeued: 2 });
    expect(await orderEventsOf(app, tenant.id)).toEqual(before);
  });

  it('answers an unknown order with order_not_found', async () => {
    const tenant = await freshTenant(migrator, 'Unbekannte Bestellung');

    const result = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: randomUUID() }),
    );

    expect(result).toEqual({ ok: false, error: 'order_not_found' });
  });

  it('an order without failed deliveries is fine and nothing changes', async () => {
    const tenant = await freshTenant(migrator, 'Nichts gescheitert');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    const before = await statesOf(app, tenant.id, x.eventIds);

    const result = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: x.orderId }),
    );

    expect(result).toEqual({ ok: true, requeued: 0, byCode: {} });
    expect(await statesOf(app, tenant.id, x.eventIds)).toEqual(before);
  });

  it('rejects an input that is not a single order id', async () => {
    const tenant = await freshTenant(migrator, 'Ungueltige Eingabe');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    await failForGood(tenant.id, [x.eventIds[0] ?? ''], T0);
    const before = await statesOf(app, tenant.id, x.eventIds);

    const notAnId = await withTenant(tenant.id, (tx) =>
      requeueFailedDispatch(tx, { order_id: 'keine-bestell-id' }),
    );
    // Ein Feld zu viel: Die Eingabe ist streng, auch ein fremder Tenant laesst sich so nicht einschmuggeln.
    const extra = { order_id: x.orderId, tenant_id: randomUUID() };
    const withExtra = await withTenant(tenant.id, (tx) => requeueFailedDispatch(tx, extra));

    expect(notAnId).toEqual({ ok: false, error: 'invalid_input' });
    expect(withExtra).toEqual({ ok: false, error: 'invalid_input' });
    expect(await statesOf(app, tenant.id, x.eventIds)).toEqual(before);
  });

  it('the input schema takes exactly one order id', () => {
    const orderId = randomUUID();
    expect(RequeueFailedDispatchInputSchema.safeParse({ order_id: orderId }).success).toBe(true);
    expect(RequeueFailedDispatchInputSchema.safeParse({ order_id: 'x' }).success).toBe(false);
    expect(RequeueFailedDispatchInputSchema.safeParse({}).success).toBe(false);
    expect(
      RequeueFailedDispatchInputSchema.safeParse({ order_id: orderId, status: 'pending' }).success,
    ).toBe(false);
  });

  it('a younger row is held, not ended, when the older event is requeued while the pass is running', async () => {
    const tenant = await freshTenant(migrator, 'Wettlauf Rueckweg');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created', 'order.amended']);
    const [headId = '', blockedId = ''] = x.eventIds;
    const afterFailure = await failForGood(tenant.id, [headId], T0);
    // Erst nach dem Scheitern geschrieben: offen, aber hinter einem endgueltig gescheiterten Ereignis.
    const fresh = await recordEvent(tenant.id, {
      type: 'order.time_changed',
      order_id: x.orderId,
      actor: 'system',
    });

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => undefined);
    });
    // Die Entitlement-Frage laeuft nach dem Beanspruchen und vor dem Beenden der Zeilen. Genau dort stoesst
    // ein Betreiber in einer eigenen Transaktion die Bestellung wieder an. Das sperrt nicht gegen den
    // Verteiler: der Rueckweg aendert nur `failed`-Zeilen, der Verteiler haelt nur `pending`-Zeilen.
    let requeued = false;
    const summary = await runDispatchPass(
      registry,
      passDeps(afterFailure, [tenant.id], {
        hasEntitlement: async () => {
          if (!requeued) {
            requeued = true;
            const result = await withTenant(tenant.id, (tx) =>
              requeueFailedDispatch(tx, { order_id: x.orderId }),
            );
            expect(result).toMatchObject({ ok: true, requeued: 2 });
          }
          return true;
        },
      }),
    );

    expect(requeued).toBe(true);
    // Das aeltere Ereignis ist nicht mehr `failed`: die juengere Zeile bleibt gehalten und offen.
    expect(await outboxState(app, tenant.id, fresh.id)).toEqual(UNTOUCHED);
    expect(summary.failures.find((f) => f.eventId === fresh.id)).toBeUndefined();
    expect(summary).toMatchObject({ dispatched: 0, errored: 0 });

    // Der naechste Durchlauf stellt Kopf, blockierte und juengere Zeile in `seq`-Reihenfolge zu.
    const seqs: (number | null)[] = [];
    const healthy = createEventRegistry();
    healthy.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.order_id === x.orderId) seqs.push(event.seq);
      });
    });
    const next = await runDispatchPass(
      healthy,
      passDeps(secondsAfter(afterFailure, 1), [tenant.id]),
    );

    expect(seqs).toEqual([1, 2, 3]);
    expect(next).toMatchObject({ dispatched: 3, errored: 0 });
    for (const eventId of [headId, blockedId, fresh.id]) {
      expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
    }
  });

  it('a requeued row is due at once, before the time of its last attempt has come round again', async () => {
    const tenant = await freshTenant(migrator, 'Sofort faellig');
    const x = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);
    await failForGood(tenant.id, [x.eventIds[0] ?? ''], T0);
    await withTenant(tenant.id, (tx) => requeueFailedDispatch(tx, { order_id: x.orderId }));

    const seen: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        seen.push(event.id);
      });
    });
    // Frueher als jeder Durchlauf, der die Zeile scheitern liess.
    await runDispatchPass(registry, passDeps(secondsAfter(T0, -60), [tenant.id]));

    expect(seen).toEqual([x.eventIds[0]]);
  });
});
