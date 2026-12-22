import { randomUUID } from 'node:crypto';
import { createEventRegistry, recordOperatorAccess, runDispatchPass } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { freshTenant, outboxState, passDeps, UNTOUCHED } from './helpers/dispatch.js';

// Beginn und Ende eines Betreiber-Zugriffs (ADR 0075 Punkt 4) gehen wie jedes Ereignis in den Ausgang (ADR 0056), haben
// aber keinen Abnehmer: Kein Modul hört darauf. Ein Verteil-Lauf erledigt sie, ohne einen Handler zu rufen und ohne
// Fehlschlag. Echtes PostgreSQL, gelesen als `fluvo_app`.

const T0 = TUESDAY_NOON_BERLIN;

describe('runDispatchPass with the operator access', () => {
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

  async function operatorEventIds(tenantId: string): Promise<readonly string[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>(
        `select id::text as id from order_events where type like 'operator.%' order by occurred_at, id`,
      );
      return res.rows.map((row) => row.id);
    });
  }

  it('dispatches operator.entered and operator.left without a consumer and without a failure', async () => {
    const tenant = await freshTenant(migrator, 'Zugriff Ausgang');
    const accountId = randomUUID();
    for (const event of ['entered', 'left'] as const) {
      const result = await withTenant(tenant.id, (tx) =>
        recordOperatorAccess(tx, { event, account_id: accountId }),
      );
      expect(result).toMatchObject({ ok: true });
    }
    const ids = await operatorEventIds(tenant.id);
    expect(ids).toHaveLength(2);
    for (const id of ids) expect(await outboxState(app, tenant.id, id)).toEqual(UNTOUCHED);

    // Ein Modul wie der Druck, das nur auf Bestell-Ereignisse hört.
    const calls: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('order.created', async (_tx, event) => {
        calls.push(event.id);
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(calls).toEqual([]);
    expect(summary).toMatchObject({ dispatched: 2, errored: 0 });
    for (const id of ids) {
      const state = await outboxState(app, tenant.id, id);
      expect(state?.status).toBe('dispatched');
      expect(state?.attempts).toBe(0);
      expect(state?.last_error_code).toBeNull();
    }
  });
});
