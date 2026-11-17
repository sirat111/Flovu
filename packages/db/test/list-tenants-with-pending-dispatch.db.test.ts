// Eine einzige Pool-Verbindung, damit die Lesung nach dem Scan nachweislich auf derselben Verbindung
// laeuft wie der Scan. Gesetzt, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { randomUUID } from 'node:crypto';
import { appendOrderEvent, listTenantsWithPendingDispatch, withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPool, runInTransaction, type Tx } from '../src/pool.js';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import {
  seedEventDispatch,
  seedOrderEvent,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Scan des Verteilers ueber alle Tenants (ADR 0056 Punkt 3): `listTenantsWithPendingDispatch()` ist
// tenant-agnostisch wie die Auth-Resolver. Es liest in einer eigenen kurzen Transaktion mit
// transaktionslokalem `app.dispatch_scan = 'on'` (nie `app.tenant_id`) nur die Kennungen der Tenants
// mit offenen Outbox-Zeilen. Die eigentliche Verarbeitung laeuft danach je Tenant unter `withTenant`.
//
// Echtes PostgreSQL ueber den Produktions-Pool als Laufzeitrolle `fluvo_app` (RLS greift). Seeds als
// `fluvo_migrator` unter dem Tenant-Kontext der Zeile; erfundene Testdaten. Andere Testdateien legen in
// der geteilten Datenbank weitere offene Zeilen an — geprueft wird deshalb auf Enthalten und
// Nicht-Enthalten, nie auf die exakte Gesamtliste.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  // drizzle legt den Treiberfehler in `cause`.
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

async function backendPid(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('pg_backend_pid lieferte keine Zeile');
  return pid;
}

describe('listTenantsWithPendingDispatch — tenants with open outbox work, tenant-agnostic', () => {
  let migrator: Client;
  // A: offene Zeile ueber den echten Schreibweg (`appendOrderEvent` unter `withTenant`).
  let tenantA: SeededTenant;
  // B: eine offene und eine erledigte Zeile.
  let tenantB: SeededTenant;
  // C: nur erledigte und gescheiterte Zeilen.
  let tenantC: SeededTenant;
  // D: ein Ereignis, aber keine Outbox-Zeile.
  let tenantD: SeededTenant;
  // E: ohne jedes Ereignis.
  let tenantE: SeededTenant;

  async function seedEvent(tenantId: string): Promise<string> {
    return seedOrderEvent(migrator, tenantId, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
  }

  async function setStatusAsOwner(
    tenantId: string,
    eventId: string,
    status: 'dispatched' | 'failed',
  ): Promise<void> {
    await migrator.query('begin');
    try {
      await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await migrator.query(
        `update event_dispatch set status = $3, dispatched_at = case when $3 = 'dispatched' then now() end
          where tenant_id = $1 and event_id = $2`,
        [tenantId, eventId, status],
      );
      await migrator.query('commit');
    } catch (error) {
      await migrator.query('rollback').catch(() => {});
      throw error;
    }
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    const name = (label: string): string => `Test-Pizzeria ${label} ${randomUUID()} (erfunden)`;
    tenantA = await seedTenant(migrator, { name: name('Scan A') });
    tenantB = await seedTenant(migrator, { name: name('Scan B') });
    tenantC = await seedTenant(migrator, { name: name('Scan C') });
    tenantD = await seedTenant(migrator, { name: name('Scan D') });
    tenantE = await seedTenant(migrator, { name: name('Scan E') });

    await withTenant(tenantA.id, (tx) =>
      appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
    );

    const pendingB = await seedEvent(tenantB.id);
    const dispatchedB = await seedEvent(tenantB.id);
    await seedEventDispatch(migrator, tenantB.id, pendingB, 'pending');
    await seedEventDispatch(migrator, tenantB.id, dispatchedB, 'dispatched');

    const dispatchedC = await seedEvent(tenantC.id);
    const failedC = await seedEvent(tenantC.id);
    await seedEventDispatch(migrator, tenantC.id, dispatchedC, 'dispatched');
    await seedEventDispatch(migrator, tenantC.id, failedC, 'failed');

    await seedEvent(tenantD.id);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  describe('which tenants are listed', () => {
    it('lists tenants A and B, which have pending rows', async () => {
      const tenants = await listTenantsWithPendingDispatch();
      expect(tenants).toEqual(expect.arrayContaining([tenantA.id, tenantB.id]));
    });

    it('does not list tenant C, which only has dispatched and failed rows', async () => {
      const tenants = await listTenantsWithPendingDispatch();
      expect(tenants).not.toContain(tenantC.id);
    });

    it('does not list a tenant whose event has no outbox row, nor a tenant without any event', async () => {
      const tenants = await listTenantsWithPendingDispatch();
      expect(tenants).not.toContain(tenantD.id);
      expect(tenants).not.toContain(tenantE.id);
    });

    it('a tenant drops out once its only pending row is dispatched, and stays out when it fails', async () => {
      const tenant = await seedTenant(migrator, {
        name: `Test-Pizzeria Scan F ${randomUUID()} (erfunden)`,
      });
      const eventId = await seedEvent(tenant.id);
      await seedEventDispatch(migrator, tenant.id, eventId, 'pending');
      expect(await listTenantsWithPendingDispatch()).toContain(tenant.id);

      await setStatusAsOwner(tenant.id, eventId, 'dispatched');
      expect(await listTenantsWithPendingDispatch()).not.toContain(tenant.id);

      await setStatusAsOwner(tenant.id, eventId, 'failed');
      expect(await listTenantsWithPendingDispatch()).not.toContain(tenant.id);
    });

    it('lists a tenant with several pending rows exactly once', async () => {
      const tenant = await seedTenant(migrator, {
        name: `Test-Pizzeria Scan G ${randomUUID()} (erfunden)`,
      });
      for (let i = 0; i < 3; i += 1) {
        await withTenant(tenant.id, (tx) =>
          appendOrderEvent(tx, { type: 'consent.recorded', actor: 'system' }),
        );
      }
      const tenants = await listTenantsWithPendingDispatch();
      expect(tenants.filter((id) => id === tenant.id)).toHaveLength(1);
    });
  });

  describe('shape of the result', () => {
    it('returns only tenant ids: an array of distinct UUID strings', async () => {
      const tenants = await listTenantsWithPendingDispatch();
      expect(Array.isArray(tenants)).toBe(true);
      expect(tenants.length).toBeGreaterThan(0);
      for (const id of tenants) {
        expect(typeof id).toBe('string');
        expect(id).toMatch(UUID);
      }
      expect(new Set(tenants).size).toBe(tenants.length);
    });

    it('returns the ids in ascending order', async () => {
      const tenants = await listTenantsWithPendingDispatch();
      expect(tenants.length).toBeGreaterThan(1);
      expect(tenants).toEqual([...tenants].sort());
    });
  });

  describe('nothing of the scan remains on the pooled connection', () => {
    it('afterwards the same pool connection carries no scan value', async () => {
      const before = await runInTransaction(backendPid);
      await listTenantsWithPendingDispatch();
      const after = await runInTransaction(async (tx) => {
        const res = await tx.execute<{ scan: string | null; tenant: string | null }>(
          sql`select current_setting('app.dispatch_scan', true) as scan,
                     current_setting('app.tenant_id', true) as tenant`,
        );
        return { pid: await backendPid(tx), setting: res.rows[0] };
      });
      // Gleiche Server-Prozess-ID: es ist dieselbe Verbindung, die eben den Scan ausgefuehrt hat.
      expect(after.pid).toBe(before);
      expect(getPool().totalCount).toBe(1);
      // Ein einmal transaktionslokal gesetzter Wert liest sich danach als leerer Text, nie als 'on'.
      expect(after.setting?.scan ?? '').toBe('');
      expect(after.setting?.tenant ?? '').toBe('');
    });

    it('afterwards a read of event_dispatch without tenant on the same connection fails loudly and returns no row', async () => {
      await listTenantsWithPendingDispatch();
      let code: string | undefined;
      let rows: unknown[] | undefined;
      try {
        rows = await runInTransaction(async (tx) => {
          const res = await tx.execute(sql`select tenant_id from event_dispatch`);
          return res.rows;
        });
      } catch (error) {
        code = pgCode(error);
      }
      expect(rows).toBeUndefined();
      // 42704: `app.tenant_id` war auf der Verbindung nie gesetzt. 22P02: Ein frueheres `withTenant`
      // hat die Variable als leeren Platzhalter hinterlassen, die Tenant-Policy scheitert an `''::uuid`.
      // Beides ist das laute Scheitern der Tenant-Policy; ein uebriger Scan-Wert lieferte stattdessen
      // Zeilen.
      expect(['42704', '22P02']).toContain(code);
    });
  });
});
