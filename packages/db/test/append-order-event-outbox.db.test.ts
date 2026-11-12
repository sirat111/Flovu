import { randomUUID } from 'node:crypto';
import { appendOrderEvent, type AppendOrderEventResult, withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Outbox im selben Commit wie das Ereignis (ADR 0056 Punkt 1): `appendOrderEvent` ist der einzige
// Schreibweg ins Log. Jedes neu aufgezeichnete Ereignis (`recorded`) bekommt in derselben
// Transaktion genau eine `event_dispatch`-Zeile (`pending`, attempts 0, ohne Fehlercode), mit und
// ohne Bestellbezug. Eine Wiederholung (`already_recorded`) und ein fremd vergebener Schluessel
// (`idempotency_key_reused`) schreiben keine — es gibt kein neues Ereignis. Rollt die aeussere
// Transaktion zurueck, verschwinden Ereignis und Outbox-Zeile gemeinsam.
//
// Geschrieben wird ueber den Produktions-`withTenant` (Laufzeitrolle `fluvo_app`), gelesen als
// `fluvo_app` unter dem Tenant-Kontext (RLS greift, nie Eigentuemer). Jeder Fall, der die Zeilen
// eines Tenants zaehlt, nimmt einen frischen Tenant, damit fremde Faelle nicht mitzaehlen.

interface DispatchRow {
  readonly tenant_id: string;
  readonly event_id: string;
  readonly status: string;
  readonly attempts: number;
  readonly last_error_code: string | null;
  readonly next_attempt_at: Date | null;
  readonly dispatched_at: Date | null;
}

type Written = Exclude<AppendOrderEventResult, { status: 'idempotency_key_reused' }>;
function written(result: AppendOrderEventResult): Written {
  if (result.status === 'idempotency_key_reused')
    throw new Error('Schluessel unerwartet fremd vergeben');
  return result;
}

describe('appendOrderEvent writes the outbox row in the same transaction', () => {
  let app: Client;
  let migrator: Client;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  function freshTenant(): Promise<SeededTenant> {
    return seedTenant(migrator, { name: `Test-Pizzeria Outbox ${randomUUID()} (erfunden)` });
  }

  // Alle Outbox-Zeilen, die `fluvo_app` unter dem Tenant sieht.
  async function dispatchRowsOf(tenantId: string): Promise<DispatchRow[]> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<DispatchRow>(
        `select tenant_id, event_id, status, attempts, last_error_code, next_attempt_at, dispatched_at
           from event_dispatch order by event_id`,
      );
      return res.rows;
    });
  }

  async function eventCountOf(tenantId: string, eventId: string): Promise<number> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ n: string }>(
        `select count(*)::text as n from order_events where id = $1`,
        [eventId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  function pendingRowFor(tenantId: string, eventId: string): DispatchRow {
    return {
      tenant_id: tenantId,
      event_id: eventId,
      status: 'pending',
      attempts: 0,
      last_error_code: null,
      next_attempt_at: null,
      dispatched_at: null,
    };
  }

  describe('recorded: exactly one pending row for the new event', () => {
    it('an event without order reference gets one pending row with attempts 0 and no error', async () => {
      const tenant = await freshTenant();
      const result = await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
      );
      const recorded = written(result);
      expect(recorded.status).toBe('recorded');
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, recorded.id)]);
    });

    it('an event of an order gets one pending row with attempts 0 and no error', async () => {
      const tenant = await freshTenant();
      const order = randomUUID();
      await seedOrder(migrator, tenant.id, order);
      const recorded = written(
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: order }),
        ),
      );
      expect(recorded.status).toBe('recorded');
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, recorded.id)]);
    });

    it('two events of the same order get one row each, keyed by their own event id', async () => {
      const tenant = await freshTenant();
      const order = randomUUID();
      await seedOrder(migrator, tenant.id, order);
      const first = written(
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: order }),
        ),
      );
      const second = written(
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { type: 'order.created', actor: 'system', order_id: order }),
        ),
      );
      const rows = await dispatchRowsOf(tenant.id);
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.event_id))).toEqual(new Set([first.id, second.id]));
      expect(rows.every((r) => r.status === 'pending' && r.attempts === 0)).toBe(true);
    });
  });

  describe('already_recorded: a repeated key adds no second row', () => {
    it('without order reference: still exactly one row, for the first event', async () => {
      const tenant = await freshTenant();
      const key = `outbox-idem-${randomUUID()}`;
      const input = {
        type: 'consent.recorded' as const,
        actor: 'system' as const,
        idempotency_key: key,
      };
      const first = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
      const again = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
      expect(first.status).toBe('recorded');
      expect(again).toMatchObject({ status: 'already_recorded', id: first.id });
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, first.id)]);
    });

    it('with order reference: still exactly one row, for the first event', async () => {
      const tenant = await freshTenant();
      const order = randomUUID();
      await seedOrder(migrator, tenant.id, order);
      const key = `outbox-idem-order-${randomUUID()}`;
      const input = {
        type: 'order.created' as const,
        actor: 'system' as const,
        order_id: order,
        idempotency_key: key,
      };
      const first = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
      const again = written(await withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)));
      expect(again).toMatchObject({ status: 'already_recorded', id: first.id });
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, first.id)]);
    });

    it('two concurrent appends with the same key leave exactly one row', async () => {
      const tenant = await freshTenant();
      const key = `outbox-idem-concur-${randomUUID()}`;
      const input = {
        type: 'consent.recorded' as const,
        actor: 'system' as const,
        idempotency_key: key,
      };
      const [a, b] = await Promise.all([
        withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)),
        withTenant(tenant.id, (tx) => appendOrderEvent(tx, input)),
      ]);
      const id = written(a).id;
      expect(written(b).id).toBe(id);
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, id)]);
    });
  });

  describe('idempotency_key_reused: no row for the rejected append', () => {
    it('reusing a key for a different type leaves only the row of the original event', async () => {
      const tenant = await freshTenant();
      const key = `outbox-reused-${randomUUID()}`;
      const original = written(
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system', idempotency_key: key }),
        ),
      );
      const reused = await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, { type: 'order.created', actor: 'system', idempotency_key: key }),
      );
      expect(reused).toEqual({ status: 'idempotency_key_reused' });
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, original.id)]);
    });

    it('reusing a key for a different order leaves only the row of the original event', async () => {
      const tenant = await freshTenant();
      const orderA = randomUUID();
      const orderB = randomUUID();
      await seedOrder(migrator, tenant.id, orderA);
      await seedOrder(migrator, tenant.id, orderB);
      const key = `outbox-reused-order-${randomUUID()}`;
      const original = written(
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, {
            type: 'order.created',
            actor: 'system',
            order_id: orderA,
            idempotency_key: key,
          }),
        ),
      );
      const reused = await withTenant(tenant.id, (tx) =>
        appendOrderEvent(tx, {
          type: 'order.created',
          actor: 'system',
          order_id: orderB,
          idempotency_key: key,
        }),
      );
      expect(reused).toEqual({ status: 'idempotency_key_reused' });
      expect(await dispatchRowsOf(tenant.id)).toEqual([pendingRowFor(tenant.id, original.id)]);
    });
  });

  describe('atomic with the event', () => {
    it('the row is visible inside the transaction, and a rollback removes event and row together', async () => {
      const tenant = await freshTenant();
      const rollback = new Error('rollback requested by test');
      let eventId: string | undefined;
      let rowsInside: number | undefined;
      await expect(
        withTenant(tenant.id, async (tx) => {
          eventId = written(
            await appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
          ).id;
          const res = await tx.execute<{ n: string }>(
            sql`select count(*)::text as n from event_dispatch where event_id = ${eventId} and status = 'pending'`,
          );
          rowsInside = Number(res.rows[0]?.n ?? '0');
          throw rollback;
        }),
      ).rejects.toBe(rollback);

      expect(rowsInside).toBe(1);
      if (eventId === undefined) throw new Error('kein Ereignis geschrieben');
      expect(await eventCountOf(tenant.id, eventId)).toBe(0);
      expect(await dispatchRowsOf(tenant.id)).toEqual([]);
    });
  });

  describe('two tenants', () => {
    it('an event of tenant A gets a row carrying A, and tenant B sees no row of it', async () => {
      const tenantA = await freshTenant();
      const tenantB = await freshTenant();
      const recorded = written(
        await withTenant(tenantA.id, (tx) =>
          appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
        ),
      );
      expect(await dispatchRowsOf(tenantA.id)).toEqual([pendingRowFor(tenantA.id, recorded.id)]);
      expect(await dispatchRowsOf(tenantB.id)).toEqual([]);
    });

    it('an event of tenant B gets its own row carrying B, independent of A', async () => {
      const tenantA = await freshTenant();
      const tenantB = await freshTenant();
      const inA = written(
        await withTenant(tenantA.id, (tx) =>
          appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
        ),
      );
      const inB = written(
        await withTenant(tenantB.id, (tx) =>
          appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
        ),
      );
      expect(await dispatchRowsOf(tenantA.id)).toEqual([pendingRowFor(tenantA.id, inA.id)]);
      expect(await dispatchRowsOf(tenantB.id)).toEqual([pendingRowFor(tenantB.id, inB.id)]);
    });
  });
});
