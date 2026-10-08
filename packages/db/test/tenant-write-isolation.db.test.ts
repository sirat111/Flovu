// Pool-Groesse 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen A und B
// nacheinander ueber DIESELBE Verbindung (Skill fluvo-multi-tenant, Schritt 5: kein Ueberlaufen des
// Tenant-Kontexts). Interne, nicht exportierte Stellschraube.
process.env['FLUVO_PG_POOL_MAX'] = '1';

import { randomUUID } from 'node:crypto';
import { withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from './helpers/db-clients.js';
import {
  seedEventDispatch,
  seedOrder,
  seedOrderEvent,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Zwei-Tenant-Schreibtests als Laufzeitrolle `fluvo_app` ueber den Produktions-`withTenant`
// (Skill fluvo-multi-tenant, Schritte 3 und 5): Schreiben auf einen fremden Tenant schlaegt fehl
// bzw. trifft keine Zeile; und ueber eine einzige Pool-Verbindung laeuft der Tenant-Kontext nicht
// ueber. Verifiziert bestehendes RLS-/withTenant-Verhalten (gruen von Anfang an).

const EVENTS_TABLE = 'order_events';

describe('tenant write isolation via withTenant (fluvo_app)', () => {
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let eventIdB: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    eventIdB = await seedOrderEvent(migrator, tenantB.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenantB.id, eventIdB, 'pending');
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function countEventsOf(tenantId: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where tenant_id = $1`,
        [tenantId],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function dispatchStatusOf(eventId: string, tenantId: string): Promise<string | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from event_dispatch where event_id = $1`,
        [eventId],
      );
      return res.rows[0]?.status;
    });
  }

  it('denies inserting a row for tenant B while acting as tenant A (RLS WITH CHECK, 42501), writes nothing', async () => {
    const beforeCount = await countEventsOf(tenantB.id);
    await expect(
      withTenant(tenantA.id, (tx) =>
        tx.execute(
          sql`insert into ${sql.raw(EVENTS_TABLE)} (tenant_id, order_id, type, actor)
              values (${tenantB.id}::uuid, null, 'consent.recorded', 'system')`,
        ),
      ),
      // withTenant nutzt drizzle; der pg-Fehler steckt in `cause` (SQLSTATE 42501 = RLS WITH CHECK).
    ).rejects.toMatchObject({ cause: { code: '42501' } });
    expect(await countEventsOf(tenantB.id)).toBe(beforeCount);
  });

  it("updating tenant B's event_dispatch while acting as tenant A affects 0 rows and changes nothing", async () => {
    const affected = await withTenant(tenantA.id, async (tx) => {
      const res = await tx.execute(
        sql`update event_dispatch set status = 'dispatched' where event_id = ${eventIdB}`,
      );
      // node-postgres liefert die betroffene Zeilenzahl in rowCount.
      return (res as { rowCount: number | null }).rowCount;
    });
    expect(affected).toBe(0);
    expect(await dispatchStatusOf(eventIdB, tenantB.id)).toBe('pending');
  });

  it('does not overflow the tenant context across A and B over a single pooled connection', async () => {
    const orderA = randomOrder();
    const orderB = randomOrder();
    // Echte Bestellungen je Tenant (FK order_events → orders, AP-022); Verhalten unveraendert.
    await seedOrder(migrator, tenantA.id, orderA);
    await seedOrder(migrator, tenantB.id, orderB);
    await withTenant(tenantA.id, (tx) =>
      tx.execute(
        sql`insert into ${sql.raw(EVENTS_TABLE)} (tenant_id, seq, order_id, type, actor)
            values (current_setting('app.tenant_id')::uuid, 1, ${orderA}, 'order.created', 'system')`,
      ),
    );
    await withTenant(tenantB.id, (tx) =>
      tx.execute(
        sql`insert into ${sql.raw(EVENTS_TABLE)} (tenant_id, seq, order_id, type, actor)
            values (current_setting('app.tenant_id')::uuid, 1, ${orderB}, 'order.created', 'system')`,
      ),
    );
    // Jeder liest ueber DIESELBE (einzige) Verbindung nur die eigenen Zeilen.
    const seenByA = await withTenant(tenantA.id, async (tx) => {
      const res = await tx.execute<{ n: string }>(
        sql`select count(*)::text as n from order_events`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    const seenByB = await withTenant(tenantB.id, async (tx) => {
      const res = await tx.execute<{ n: string }>(
        sql`select count(*)::text as n from order_events`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    // A hat 1 Ereignis (orderA), B hat 2 (Seed consent + orderB) — keiner sieht die des anderen.
    expect(seenByA).toBe(1);
    expect(seenByB).toBe(2);
  });
});

function randomOrder(): string {
  return randomUUID();
}
