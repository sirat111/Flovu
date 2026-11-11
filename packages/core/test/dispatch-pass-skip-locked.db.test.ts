import { createEventRegistry, runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  secondsAfter,
  seedOrderWithEvents,
  UNTOUCHED,
} from './helpers/dispatch.js';

// Zwei Verteiler gleichzeitig (ADR 0056 Punkt 2, z. B. Deploy-Ueberlappung): Der Durchlauf beansprucht
// seine Zeilen mit `FOR UPDATE SKIP LOCKED`. Haelt eine andere Transaktion eine Zeile, ueberspringt er
// sie, ohne zu warten und ohne Fehler; nach der Freigabe wird sie zugestellt. Eine gesperrte, aeltere
// Zeile einer Bestellung ist eine offene Luecke: die juengeren derselben Bestellung warten mit.
//
// Die Sperre haelt eine zweite Verbindung als `fluvo_app` unter dem Tenant in einer offenen
// Transaktion. Ohne SKIP LOCKED liefe der Durchlauf in das Sperr-Limit der Verbindung und scheiterte.

const T0 = TUESDAY_NOON_BERLIN;
// Laenger als das Sperr-Limit des Pools, damit ein wartender Durchlauf als Fehler sichtbar wird statt
// als Zeitueberschreitung des Tests.
const LOCK_TEST_TIMEOUT_MS = 20_000;

describe('runDispatchPass skips rows another transaction holds', () => {
  let app: DbClient;
  let migrator: DbClient;
  let locker: DbClient;
  let lockOpen = false;

  async function lockRow(tenantId: string, eventId: string): Promise<void> {
    await locker.query('begin');
    lockOpen = true;
    await locker.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await locker.query(
      `select event_id from event_dispatch where tenant_id = $1 and event_id = $2 for update`,
      [tenantId, eventId],
    );
    expect(res.rowCount).toBe(1);
  }

  async function releaseLock(): Promise<void> {
    if (!lockOpen) return;
    lockOpen = false;
    await locker.query('rollback');
  }

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    locker = await connectApp();
  });

  afterEach(async () => {
    await releaseLock();
  });

  afterAll(async () => {
    await closeQuietly(locker);
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it(
    'skips a locked row without waiting or failing, and delivers it once the lock is gone',
    async () => {
      const tenant = await freshTenant(migrator, 'Gesperrt');
      const lockedId = await recordUnboundEvent(tenant.id);
      const freeId = await recordUnboundEvent(tenant.id);

      const calls: string[] = [];
      const registry = createEventRegistry();
      registry.module('printing', (ctx) => {
        ctx.events.on('*', async (_tx, event) => {
          calls.push(event.id);
        });
      });

      await lockRow(tenant.id, lockedId);
      const whileLocked = await runDispatchPass(registry, passDeps(T0, [tenant.id]));

      expect(calls).toEqual([freeId]);
      expect(whileLocked).toMatchObject({ dispatched: 1, errored: 0 });
      // Uebersprungen ist kein Fehlschlag: kein Versuch gezaehlt, keine Wartezeit gesetzt.
      expect(await outboxState(app, tenant.id, lockedId)).toEqual(UNTOUCHED);

      await releaseLock();
      const afterRelease = await runDispatchPass(
        registry,
        passDeps(secondsAfter(T0, 1), [tenant.id]),
      );

      expect(calls).toEqual([freeId, lockedId]);
      expect(afterRelease).toMatchObject({ dispatched: 1, errored: 0 });
      expect((await outboxState(app, tenant.id, lockedId))?.status).toBe('dispatched');
    },
    LOCK_TEST_TIMEOUT_MS,
  );

  it(
    'a locked older event of an order holds back its younger events, another order goes through',
    async () => {
      const tenant = await freshTenant(migrator, 'Gesperrte Luecke');
      const x = await seedOrderWithEvents(migrator, tenant.id, [
        'order.created',
        'order.amended',
        'order.note_changed',
      ]);
      const y = await seedOrderWithEvents(migrator, tenant.id, ['order.created']);

      const arrivals: { readonly orderId: string | null; readonly seq: number | null }[] = [];
      const registry = createEventRegistry();
      registry.module('printing', (ctx) => {
        ctx.events.on('*', async (_tx, event) => {
          arrivals.push({ orderId: event.order_id, seq: event.seq });
        });
      });

      await lockRow(tenant.id, x.eventIds[0] ?? '');
      await runDispatchPass(registry, passDeps(T0, [tenant.id]));

      expect(arrivals).toEqual([{ orderId: y.orderId, seq: 1 }]);
      for (const eventId of x.eventIds.slice(1)) {
        expect(await outboxState(app, tenant.id, eventId)).toEqual(UNTOUCHED);
      }

      await releaseLock();
      await runDispatchPass(registry, passDeps(secondsAfter(T0, 1), [tenant.id]));

      expect(arrivals.filter((a) => a.orderId === x.orderId).map((a) => a.seq)).toEqual([1, 2, 3]);
    },
    LOCK_TEST_TIMEOUT_MS,
  );
});
