import { createEventRegistry, runDispatchPass } from '@fluvo/core';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  secondsAfter,
  seedOrderWithEvents,
} from './helpers/dispatch.js';

// Obergrenze je Durchlauf und Tenant (`deps.batchSize`, Vorgabe 100): Ein Tenant mit vielen offenen
// Zeilen haelt seine Transaktion und die Sperren nicht beliebig lange und laesst die anderen Tenants im
// selben Takt nicht warten. Was ueber der Grenze liegt, bleibt offen und folgt im naechsten Durchlauf —
// in der Reihenfolge je Bestellung.

const T0 = TUESDAY_NOON_BERLIN;

describe('runDispatchPass takes at most batchSize rows per tenant and pass', () => {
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

  it('with batchSize 2 three events without an order go out as two, then one', async () => {
    const tenant = await freshTenant(migrator, 'Obergrenze');
    const eventIds = [
      await recordUnboundEvent(tenant.id),
      await recordUnboundEvent(tenant.id),
      await recordUnboundEvent(tenant.id),
    ];

    const seen: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        seen.push(event.id);
      });
    });

    const first = await runDispatchPass(registry, passDeps(T0, [tenant.id], { batchSize: 2 }));
    expect(first).toMatchObject({ dispatched: 2, errored: 0 });
    expect(seen).toHaveLength(2);

    const rest = eventIds.filter((id) => !seen.includes(id));
    expect(rest).toHaveLength(1);
    expect((await outboxState(app, tenant.id, rest[0] ?? ''))?.status).toBe('pending');

    const second = await runDispatchPass(
      registry,
      passDeps(secondsAfter(T0, 1), [tenant.id], { batchSize: 2 }),
    );
    expect(second).toMatchObject({ dispatched: 1, errored: 0 });
    expect([...seen].sort()).toEqual([...eventIds].sort());
  });

  it('with batchSize 2 an order of three events keeps its seq order across two passes', async () => {
    const tenant = await freshTenant(migrator, 'Obergrenze Reihenfolge');
    const x = await seedOrderWithEvents(migrator, tenant.id, [
      'order.created',
      'order.amended',
      'order.note_changed',
    ]);

    const seqs: (number | null)[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        seqs.push(event.seq);
      });
    });

    const first = await runDispatchPass(registry, passDeps(T0, [tenant.id], { batchSize: 2 }));
    expect(first).toMatchObject({ dispatched: 2, errored: 0 });
    expect(seqs).toEqual([1, 2]);
    expect((await outboxState(app, tenant.id, x.eventIds[2] ?? ''))?.status).toBe('pending');

    const second = await runDispatchPass(
      registry,
      passDeps(secondsAfter(T0, 1), [tenant.id], { batchSize: 2 }),
    );
    expect(second).toMatchObject({ dispatched: 1, errored: 0 });
    expect(seqs).toEqual([1, 2, 3]);
  });

  it('without batchSize a pass takes up to 100 rows of a tenant', async () => {
    const tenant = await freshTenant(migrator, 'Vorgabe Obergrenze');
    for (let i = 0; i < 101; i += 1) await recordUnboundEvent(tenant.id);

    let calls = 0;
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async () => {
        calls += 1;
      });
    });

    const first = await runDispatchPass(registry, passDeps(T0, [tenant.id]));
    expect(first).toMatchObject({ dispatched: 100, errored: 0 });
    const second = await runDispatchPass(registry, passDeps(secondsAfter(T0, 1), [tenant.id]));
    expect(second).toMatchObject({ dispatched: 1, errored: 0 });
    expect(calls).toBe(101);
  });
});
