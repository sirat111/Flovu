import { randomUUID } from 'node:crypto';
import { createEventRegistry, dispatchRetryDelayMs, runDispatchPass } from '@fluvo/core';
import { appendOrderEvent } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { DispatchErrorCodeSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  retrySchedule,
  secondsAfter,
} from './helpers/dispatch.js';

// Fehlerbuchfuehrung des Verteilers (ADR 0056 Punkt 2 und 8): Wirft ein Handler, rollt die
// Tenant-Transaktion zurueck — seine Wirkungen verschwinden, die Zeile bleibt `pending`. In einer
// eigenen, kurzen Transaktion danach steigen `attempts`, `last_error_code` (`<modul>:handler_failed`
// fuer das erste gescheiterte Modul in Anmeldereihenfolge, nie Meldung oder Fehlername) und
// `next_attempt_at` = jetzt + ansteigende Wartezeit (10 s nach dem ersten Fehlschlag, dann doppelt so
// lang). Vorher wird nicht erneut versucht. Nach dem fuenften
// Fehlschlag ist die Zeile `failed`, wird nicht mehr versucht und bleibt sichtbar. `dispatched` erst,
// wenn alle Handler eines Ereignisses erfolgreich waren. Die Uhr wird hereingereicht, keine Wartezeit.

const T0 = TUESDAY_NOON_BERLIN;

async function eventCountWithKey(
  app: DbClient,
  tenantId: string,
  idempotencyKey: string,
): Promise<number> {
  return runAsTenant(app, tenantId, async () => {
    const res = await app.query<{ n: number }>(
      `select count(*)::int as n from order_events where idempotency_key = $1`,
      [idempotencyKey],
    );
    return res.rows[0]?.n ?? -1;
  });
}

describe('runDispatchPass books handler failures without losing them', () => {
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

  it('a throwing handler leaves no trace of its own writes, and its row stays pending', async () => {
    const tenant = await freshTenant(migrator, 'Rollback');
    const eventId = await recordUnboundEvent(tenant.id);
    const sideEffectKey = `dispatch-side-effect-${randomUUID()}`;

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('consent.recorded', async (tx, event) => {
        if (event.id !== eventId) return;
        await appendOrderEvent(tx, {
          type: 'consent.recorded',
          actor: 'system',
          idempotency_key: sideEffectKey,
        });
        throw new Error('printer queue unavailable');
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(summary).toMatchObject({ dispatched: 0, errored: 1 });
    expect(await eventCountWithKey(app, tenant.id, sideEffectKey)).toBe(0);
    const state = await outboxState(app, tenant.id, eventId);
    expect(state?.status).toBe('pending');
    expect(state?.dispatched_at).toBeNull();
  });

  it('the failure is counted after the rollback: one attempt, the code of the failing module, the next attempt ten seconds later', async () => {
    const tenant = await freshTenant(migrator, 'Zaehlung');
    const eventId = await recordUnboundEvent(tenant.id);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        throw new Error('printer queue unavailable');
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    const state = await outboxState(app, tenant.id, eventId);
    expect(state?.status).toBe('pending');
    expect(state?.attempts).toBe(1);
    expect(state?.last_error_code).toBe('printing:handler_failed');
    expect(state?.next_attempt_at?.getTime()).toBe(secondsAfter(T0, 10).getTime());
    expect(state?.dispatched_at).toBeNull();
  });

  it('a failed row is not tried again before its next attempt is due, and is tried exactly then', async () => {
    const tenant = await freshTenant(migrator, 'Wartezeit');
    const eventId = await recordUnboundEvent(tenant.id);

    let calls = 0;
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        calls += 1;
        if (calls === 1) throw new Error('printer queue unavailable');
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));
    expect(calls).toBe(1);

    const justBefore = new Date(secondsAfter(T0, 10).getTime() - 1);
    const early = await runDispatchPass(registry, passDeps(justBefore, [tenant.id]));
    expect(calls).toBe(1);
    expect(early).toMatchObject({ dispatched: 0, errored: 0 });
    expect((await outboxState(app, tenant.id, eventId))?.attempts).toBe(1);

    const due = await runDispatchPass(registry, passDeps(secondsAfter(T0, 10), [tenant.id]));
    expect(calls).toBe(2);
    expect(due).toMatchObject({ dispatched: 1, errored: 0 });
    const state = await outboxState(app, tenant.id, eventId);
    expect(state?.status).toBe('dispatched');
    expect(state?.dispatched_at?.getTime()).toBe(secondsAfter(T0, 10).getTime());
  });

  it('after the fifth failure the row is failed, is never tried again and stays visible', async () => {
    const tenant = await freshTenant(migrator, 'Grenze');
    const eventId = await recordUnboundEvent(tenant.id);

    let calls = 0;
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        calls += 1;
        throw new Error('printer queue unavailable');
      });
    });

    // Jeder Versuch genau dann, wenn die ansteigende Wartezeit um ist: 0, 10, 30, 70, 150 s.
    const schedule = [0, 10, 30, 70, 150].map((s) => secondsAfter(T0, s));
    expect(retrySchedule(T0)).toEqual(schedule);
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      const at = schedule[attempt - 1] ?? T0;
      await runDispatchPass(registry, passDeps(at, [tenant.id]));
      const state = await outboxState(app, tenant.id, eventId);
      expect(state?.status).toBe('pending');
      expect(state?.attempts).toBe(attempt);
      expect(state?.next_attempt_at?.getTime()).toBe(at.getTime() + dispatchRetryDelayMs(attempt));
    }

    const fifth = schedule[4] ?? T0;
    await runDispatchPass(registry, passDeps(fifth, [tenant.id]));
    expect(calls).toBe(5);
    const failed = await outboxState(app, tenant.id, eventId);
    expect(failed?.status).toBe('failed');
    expect(failed?.attempts).toBe(5);
    expect(failed?.last_error_code).toBe('printing:handler_failed');
    expect(failed?.dispatched_at).toBeNull();

    // Auch wenn ein sechster Versuch faellig waere: keiner mehr.
    const later = await runDispatchPass(
      registry,
      passDeps(new Date(fifth.getTime() + dispatchRetryDelayMs(5)), [tenant.id]),
    );
    await runDispatchPass(registry, passDeps(secondsAfter(T0, 3600), [tenant.id]));
    expect(calls).toBe(5);
    expect(later).toMatchObject({ dispatched: 0, errored: 0 });
    expect(await outboxState(app, tenant.id, eventId)).toEqual(failed);
  });

  it('a row is dispatched only when every handler succeeded; after a failure all handlers run again', async () => {
    const tenant = await freshTenant(migrator, 'Alle Handler');
    const eventId = await recordUnboundEvent(tenant.id);

    let kitchenHealed = false;
    let printingCalls = 0;
    let kitchenCalls = 0;
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        printingCalls += 1;
      });
    });
    registry.module('kitchen', (ctx) => {
      ctx.events.on('*', async () => {
        kitchenCalls += 1;
        if (!kitchenHealed) throw new Error('display unavailable');
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));
    expect((await outboxState(app, tenant.id, eventId))?.status).toBe('pending');

    kitchenHealed = true;
    await runDispatchPass(registry, passDeps(secondsAfter(T0, 10), [tenant.id]));

    // Mindestens einmal: der schon erfolgreiche Handler laeuft beim neuen Versuch ein zweites Mal.
    expect(printingCalls).toBe(2);
    expect(kitchenCalls).toBe(2);
    expect((await outboxState(app, tenant.id, eventId))?.status).toBe('dispatched');
  });

  it('the error code never carries the handler’s message', async () => {
    const tenant = await freshTenant(migrator, 'Keine Personendaten');
    const withMessage = await recordUnboundEvent(tenant.id);
    const withCodeLikeMessage = await recordUnboundEvent(tenant.id);
    const withThrownString = await recordUnboundEvent(tenant.id);

    // Erfundene Personendaten; keine davon darf in der Outbox landen.
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === withMessage) {
          throw new Error('Bon fuer Erika Mustermann, +49 30 23125 999, Musterweg 1');
        }
        if (event.id === withCodeLikeMessage) {
          throw new Error('Erika_Mustermann_4930231250999');
        }
        if (event.id === withThrownString) {
          // Absichtlich kein Error-Objekt: auch ein geworfener Text darf nicht durchrutschen.
          throw 'Erika Mustermann +49 30 23125 999';
        }
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    for (const eventId of [withMessage, withCodeLikeMessage, withThrownString]) {
      const state = await outboxState(app, tenant.id, eventId);
      expect(state?.attempts).toBe(1);
      const code = state?.last_error_code ?? '';
      expect(DispatchErrorCodeSchema.safeParse(code).success).toBe(true);
      expect(code).toBe('printing:handler_failed');
      for (const fragment of ['Erika', 'Mustermann', '23125', 'Musterweg', '4930']) {
        expect(code).not.toContain(fragment);
      }
    }
  });

  it('the code names the first failing module in registration order', async () => {
    const tenant = await freshTenant(migrator, 'Modul im Code');
    const secondFails = await recordUnboundEvent(tenant.id);
    const bothFail = await recordUnboundEvent(tenant.id);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.id === bothFail) throw new Error('printer queue unavailable');
      });
    });
    registry.module('kitchen', (ctx) => {
      ctx.events.on('*', async () => {
        throw new Error('display unavailable');
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect((await outboxState(app, tenant.id, secondFails))?.last_error_code).toBe(
      'kitchen:handler_failed',
    );
    expect((await outboxState(app, tenant.id, bothFail))?.last_error_code).toBe(
      'printing:handler_failed',
    );
  });

  it('the code carries neither the message nor the name of the error', async () => {
    const tenant = await freshTenant(migrator, 'Fehlername');
    const eventId = await recordUnboundEvent(tenant.id);

    // Ein Fehlername, der wie ein gueltiger Code aussieht und doch einen erfundenen Namen traegt.
    class ErikaMustermannError extends Error {
      override name = 'ErikaMustermannError';
    }
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        throw new ErikaMustermannError('printer_offline');
      });
    });

    await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    const code = (await outboxState(app, tenant.id, eventId))?.last_error_code ?? '';
    expect(code).toBe('printing:handler_failed');
    expect(code).not.toContain('Erika');
    expect(code).not.toContain('printer_offline');
  });
});
