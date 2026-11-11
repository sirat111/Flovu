import { createEventRegistry, runDispatchPass } from '@fluvo/core';
import { sql, type Tx } from '@fluvo/db';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  freshTenant,
  outboxState,
  passDeps,
  recordUnboundEvent,
  seedOrderWithEvents,
  tenantOfTx,
} from './helpers/dispatch.js';

// Zwei-Tenant-Nachweis fuer den Verteiler (ADR 0056 Punkt 3, Regel 6): Ereignisse von A und B werden
// je unter ihrem eigenen Tenant zugestellt. Ein Handler sieht in seiner Transaktion nur Zeilen seines
// Tenants — weder Ereignisse noch Outbox-Zeilen des anderen, auch nicht, wenn er gezielt danach fragt.
// Ein Fehler in A haelt B nicht auf, und die Fehlerbuchfuehrung von A landet nur bei A.

const T0 = TUESDAY_NOON_BERLIN;

type TenantIdRow = { tenant_id: string };
type CountRow = { n: number };

async function visibleTenants(tx: Tx, table: 'order_events' | 'event_dispatch'): Promise<string[]> {
  const res =
    table === 'order_events'
      ? await tx.execute<TenantIdRow>(sql`select distinct tenant_id from order_events`)
      : await tx.execute<TenantIdRow>(sql`select distinct tenant_id from event_dispatch`);
  return res.rows.map((row) => row.tenant_id).sort();
}

async function foreignEventCount(tx: Tx, otherTenantId: string): Promise<number> {
  const res = await tx.execute<CountRow>(
    sql`select count(*)::int as n from order_events where tenant_id = ${otherTenantId}`,
  );
  return res.rows[0]?.n ?? -1;
}

interface Observation {
  readonly eventId: string;
  readonly eventTenant: string;
  readonly txTenant: string | null;
  readonly eventTenants: readonly string[];
  readonly outboxTenants: readonly string[];
  readonly foreignEvents: number;
}

describe('runDispatchPass keeps two tenants apart', () => {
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

  it('delivers each event under its own tenant, and a handler sees nothing of the other tenant', async () => {
    const tenantA = await freshTenant(migrator, 'Mandant A');
    const tenantB = await freshTenant(migrator, 'Mandant B');
    const orderA = await seedOrderWithEvents(migrator, tenantA.id, ['order.created']);
    const orderB = await seedOrderWithEvents(migrator, tenantB.id, ['order.created']);
    const unboundA = await recordUnboundEvent(tenantA.id);
    const unboundB = await recordUnboundEvent(tenantB.id);
    const otherOf = new Map([
      [tenantA.id, tenantB.id],
      [tenantB.id, tenantA.id],
    ]);

    const observations: Observation[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (tx, event) => {
        const other = otherOf.get(event.tenant_id);
        if (other === undefined) return;
        observations.push({
          eventId: event.id,
          eventTenant: event.tenant_id,
          txTenant: await tenantOfTx(tx),
          eventTenants: await visibleTenants(tx, 'order_events'),
          outboxTenants: await visibleTenants(tx, 'event_dispatch'),
          foreignEvents: await foreignEventCount(tx, other),
        });
      });
    });

    const summary = await runDispatchPass(registry, passDeps(T0, [tenantA.id, tenantB.id]));

    expect(summary).toMatchObject({ dispatched: 4, errored: 0 });
    expect(observations.map((o) => o.eventId).sort()).toEqual(
      [...orderA.eventIds, ...orderB.eventIds, unboundA, unboundB].sort(),
    );
    for (const o of observations) {
      expect(o.txTenant).toBe(o.eventTenant);
      expect(o.eventTenants).toEqual([o.eventTenant]);
      expect(o.outboxTenants).toEqual([o.eventTenant]);
      expect(o.foreignEvents).toBe(0);
    }
  });

  it('a failing handler in tenant A does not stop tenant B, and the failure is booked only in A', async () => {
    const tenantA = await freshTenant(migrator, 'Mandant A Fehler');
    const tenantB = await freshTenant(migrator, 'Mandant B Fehler');
    const eventA = await recordUnboundEvent(tenantA.id);
    const eventB = await recordUnboundEvent(tenantB.id);

    const delivered: string[] = [];
    const registry = createEventRegistry();
    registry.module('printing', (ctx) => {
      ctx.events.on('*', async (_tx, event) => {
        if (event.tenant_id === tenantA.id) throw new Error('printer queue unavailable');
        delivered.push(event.id);
      });
    });

    // A zuerst: der Fehler dort darf den Durchlauf fuer B nicht abbrechen.
    const summary = await runDispatchPass(registry, passDeps(T0, [tenantA.id, tenantB.id]));

    expect(delivered).toEqual([eventB]);
    expect(summary).toMatchObject({ dispatched: 1, errored: 1 });

    const stateA = await outboxState(app, tenantA.id, eventA);
    expect(stateA?.status).toBe('pending');
    expect(stateA?.attempts).toBe(1);

    const stateB = await outboxState(app, tenantB.id, eventB);
    expect(stateB?.status).toBe('dispatched');
    expect(stateB?.attempts).toBe(0);
    expect(stateB?.last_error_code).toBeNull();
  });
});
