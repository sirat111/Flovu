import { createEventRegistry, runDispatchPass } from '@fluvo/core';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  seedEventDispatch,
  seedOrderEvent,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  secondsAfter,
} from './helpers/dispatch.js';

// Ungueltige Log-Zeile (ADR 0056 Punkt 8): Erfuellt ein Ereignis die Form nicht, die der Verteiler den
// Handlern zusagt, kann es kein Handler je verarbeiten. Die Zeile endet deshalb beim ersten Versuch
// sichtbar in `failed` mit dem Code `event_invalid` (`attempts` 1), ohne Wiederholungen und ohne dass
// ein Handler sie sieht. Andere Ereignisse desselben Tenants laufen weiter.
//
// `appendOrderEvent` prueft seine Eingabe und schreibt nie eine solche Zeile; der Seed legt sie deshalb
// als Eigentuemer direkt in `order_events` an (unter dem Tenant-Kontext, RLS bleibt aktiv), dazu die
// Outbox-Zeile. Das bildet einen fehlerhaften Schreibweg oder eine Ereignisart ab, die der Code nicht
// mehr kennt.

const T0 = TUESDAY_NOON_BERLIN;

async function seedEventWithArrayPayload(migrator: DbClient, tenantId: string): Promise<string> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await migrator.query<{ id: string }>(
      `insert into order_events (tenant_id, order_id, type, actor, payload)
       values ($1, null, 'consent.recorded', 'system', '[1, 2]'::jsonb)
       returning id`,
      [tenantId],
    );
    await migrator.query('commit');
    const id = res.rows[0]?.id;
    if (id === undefined) throw new Error('seedEventWithArrayPayload: insert returned no id');
    return id;
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

describe('runDispatchPass ends an invalid log row at once', () => {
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

  it('an unknown event type and a payload that is no object are failed on the first attempt, never retried and never handed to a handler', async () => {
    const tenant = await freshTenant(migrator, 'Ungueltig');
    const unknownType = await seedOrderEvent(migrator, tenant.id, {
      orderId: null,
      type: 'legacy.unknown_kind',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenant.id, unknownType);
    const arrayPayload = await seedEventWithArrayPayload(migrator, tenant.id);
    await seedEventDispatch(migrator, tenant.id, arrayPayload);
    const valid = await recordUnboundEvent(tenant.id);

    const seen: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        seen.push(event.id);
      });
    });

    const first = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

    expect(seen).toEqual([valid]);
    expect(first).toMatchObject({ dispatched: 1 });
    for (const eventId of [unknownType, arrayPayload]) {
      const state = await outboxState(app, tenant.id, eventId);
      expect(state?.status).toBe('failed');
      expect(state?.attempts).toBe(1);
      expect(state?.last_error_code).toBe('event_invalid');
      expect(state?.dispatched_at).toBeNull();
    }

    // Spaeter faellt nichts mehr an: kein zweiter Versuch, keine Aenderung an der Zeile.
    const before = await outboxState(app, tenant.id, unknownType);
    const later = await runDispatchPass(registry, passDeps(secondsAfter(T0, 3600), [tenant.id]));
    expect(later).toMatchObject({ dispatched: 0, errored: 0 });
    expect(seen).toEqual([valid]);
    expect(await outboxState(app, tenant.id, unknownType)).toEqual(before);
  });
});
