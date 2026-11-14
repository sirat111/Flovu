import { createEventRegistry, DispatchPassError, runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  secondsAfter,
  seedOrderWithEvents,
  UNTOUCHED,
} from './helpers/dispatch.js';

// Ein Tenant, der unerwartet scheitert, laesst die Fehlschlaege der anderen nicht verschwinden (ADR 0056
// Punkt 8): `runDispatchPass` wirft dann einen `DispatchPassError` — weiterhin ein `AggregateError` mit
// den rohen Fehlern —, der zusaetzlich alles traegt, was in diesem Durchlauf gebucht und zugestellt
// wurde, und je gescheitertem Tenant nur ID, Fehlerklasse und hoechstens einen SQLSTATE, in der
// Reihenfolge der Tenants. Meldungen stehen darin nicht (Regel 8). Erfundene Personendaten.

const T0 = TUESDAY_NOON_BERLIN;
const FAKE_NAME = 'Erika Beispielfrau (erfunden)';
const FAKE_PHONE = '+49 30 23125 042';

describe('runDispatchPass keeps the failures of other tenants when one tenant fails unexpectedly', () => {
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

  it('throws a DispatchPassError with the booked failures and one entry per failed tenant', async () => {
    const tenantA = await freshTenant(migrator, 'Handler wirft');
    const tenantB = await freshTenant(migrator, 'Entitlement Datenbank');
    const tenantC = await freshTenant(migrator, 'Entitlement sonstig');
    const orderA = await seedOrderWithEvents(migrator, tenantA.id, ['order.created']);
    const orderB = await seedOrderWithEvents(migrator, tenantB.id, ['order.created']);
    const orderC = await seedOrderWithEvents(migrator, tenantC.id, ['order.created']);
    const eventA = orderA.eventIds[0] ?? '';

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        throw new Error(`printer queue unavailable for ${FAKE_NAME}`);
      });
    });

    const thrown = await runDispatchPass(
      registry,
      passDeps(T0, [tenantA.id, tenantB.id, tenantC.id], {
        hasEntitlement: async (_tx, tenantId) => {
          if (tenantId === tenantB.id) {
            throw Object.assign(new Error(`connection lost near ${FAKE_PHONE}`), {
              code: '57P01',
            });
          }
          if (tenantId === tenantC.id) throw new Error(`entitlement lookup for ${FAKE_NAME}`);
          return true;
        },
      }),
    ).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(thrown).toBeInstanceOf(AggregateError);
    expect(thrown).toHaveProperty('tenantFailures', [
      { tenantId: tenantB.id, errorClass: 'database', sqlstate: '57P01' },
      { tenantId: tenantC.id, errorClass: 'other' },
    ]);
    expect(thrown).toBeInstanceOf(DispatchPassError);
    if (!(thrown instanceof DispatchPassError)) return;

    // Die rohen Fehler bleiben fuer den Aufrufer erhalten, je gescheitertem Tenant einer.
    expect(thrown.errors).toHaveLength(2);
    expect(thrown.summary).toEqual({
      dispatched: 0,
      errored: 1,
      failures: [
        {
          tenantId: tenantA.id,
          eventId: eventA,
          orderId: orderA.orderId,
          eventType: 'order.created',
          moduleKey: 'printing',
          reason: 'handler_failed',
          errorClass: 'other',
          attempts: 1,
          final: false,
          retryAt: secondsAfter(T0, 10),
          booked: true,
        },
      ],
    });
    const reported = JSON.stringify({
      summary: thrown.summary,
      tenantFailures: thrown.tenantFailures,
    });
    for (const fragment of ['Erika', 'Beispielfrau', '23125', 'printer queue', 'connection lost']) {
      expect(reported).not.toContain(fragment);
    }

    // Der Fehlschlag von A ist gebucht; die Zeilen von B und C bleiben unveraendert offen.
    const stateA = await outboxState(app, tenantA.id, eventA);
    expect(stateA?.status).toBe('pending');
    expect(stateA?.attempts).toBe(1);
    expect(stateA?.last_error_code).toBe('printing:handler_failed');
    expect(await outboxState(app, tenantB.id, orderB.eventIds[0] ?? '')).toEqual(UNTOUCHED);
    expect(await outboxState(app, tenantC.id, orderC.eventIds[0] ?? '')).toEqual(UNTOUCHED);
  });

  it('the summary also counts what was dispatched before another tenant failed', async () => {
    const tenantA = await freshTenant(migrator, 'Zugestellt vor Fehler');
    const tenantB = await freshTenant(migrator, 'Fehler nach Zustellung');
    await seedOrderWithEvents(migrator, tenantA.id, ['order.created', 'order.amended']);
    await seedOrderWithEvents(migrator, tenantB.id, ['order.created']);

    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => undefined);
    });

    const thrown = await runDispatchPass(
      registry,
      passDeps(T0, [tenantA.id, tenantB.id], {
        hasEntitlement: async (_tx, tenantId) => {
          if (tenantId === tenantB.id) throw new Error('entitlement lookup failed');
          return true;
        },
      }),
    ).then(
      () => undefined,
      (error: unknown) => error,
    );

    expect(thrown).toHaveProperty('summary', { dispatched: 2, errored: 0, failures: [] });
    expect(thrown).toHaveProperty('tenantFailures', [
      { tenantId: tenantB.id, errorClass: 'other' },
    ]);
  });
});
