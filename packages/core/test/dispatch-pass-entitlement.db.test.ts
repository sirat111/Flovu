import { createEventRegistry, hasEntitlement, runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  tenantOfTx,
} from './helpers/dispatch.js';

// Entitlement am Verteiler (ADR 0056 Punkt 7): Jedes Modul meldet sich mit einem Entitlement-Schluessel
// an; vor dem Lauf seiner Handler fragt der Verteiler `hasEntitlement(tx, tenant, schluessel)` in der
// Transaktion des Tenants. Ist das Modul fuer den Tenant aus, laufen seine Handler nicht — die Zeile
// gilt trotzdem als zugestellt, denn das Ereignis betrifft das Modul fuer diesen Tenant nicht (wie
// „Handler tut nichts" im Skill new-module); spaeteres Einschalten traegt nichts nach. Heute gehoeren
// alle Module zur Grundausstattung: `hasEntitlement` liefert `true`.

const T0 = TUESDAY_NOON_BERLIN;

describe('runDispatchPass asks for the module entitlement before running its handlers', () => {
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

  it('every module is part of the basic package today', async () => {
    const tenant = await freshTenant(migrator, 'Grundausstattung');
    const granted = await withTenant(tenant.id, (tx) => hasEntitlement(tx, tenant.id, 'printing'));
    expect(granted).toBe(true);
  });

  it('a module switched off for one tenant does not run there, other modules and tenants do, and the rows are dispatched', async () => {
    const tenantA = await freshTenant(migrator, 'Ohne Druck');
    const tenantB = await freshTenant(migrator, 'Mit Druck');
    const eventA = await recordUnboundEvent(tenantA.id);
    const eventB = await recordUnboundEvent(tenantB.id);

    const calls: { readonly module: string; readonly eventId: string }[] = [];
    const questions: {
      readonly tenantId: string;
      readonly key: string;
      readonly txTenant: string | null;
    }[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        calls.push({ module: 'printing', eventId: event.id });
      });
    });
    registry.module('kitchen', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        calls.push({ module: 'kitchen', eventId: event.id });
      });
    });

    const summary = await runDispatchPass(
      registry,
      passDeps(T0, [tenantA.id, tenantB.id], {
        hasEntitlement: async (tx, tenantId, key) => {
          questions.push({ tenantId, key, txTenant: await tenantOfTx(tx) });
          return !(tenantId === tenantA.id && key === 'printing');
        },
      }),
    );

    expect(calls).not.toContainEqual({ module: 'printing', eventId: eventA });
    expect(calls).toContainEqual({ module: 'kitchen', eventId: eventA });
    expect(calls).toContainEqual({ module: 'printing', eventId: eventB });
    expect(calls).toContainEqual({ module: 'kitchen', eventId: eventB });
    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    expect((await outboxState(app, tenantA.id, eventA))?.status).toBe('dispatched');
    expect((await outboxState(app, tenantB.id, eventB))?.status).toBe('dispatched');

    // Gefragt wird in der Transaktion des Tenants, um den es geht.
    expect(questions).toContainEqual({
      tenantId: tenantA.id,
      key: 'printing',
      txTenant: tenantA.id,
    });
    for (const q of questions) expect(q.txTenant).toBe(q.tenantId);
  });
});
