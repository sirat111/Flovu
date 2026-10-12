// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt — sonst liefen die
// beiden withTenant-Transaktionen seriell und der Advisory-Lock (Tenant, Geschaeftstag) wuerde nie
// belastet (Muster advance-order-concurrency.db.test.ts).
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { cancelOrder, closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Plan B5 / Rennen (ADR 0023 Punkt 6): Endzustands-Storno und Tagesabschluss laufen gleichzeitig.
// Beide nehmen `pg_advisory_xact_lock` auf (Tenant, Geschaeftstag) — es gewinnt GENAU einer, NIE beides:
// schliesst der Abschluss zuerst, lehnt der Storno mit `day_closed` ab (die Bestellung bleibt im
// Endzustand); storniert der Inhaber zuerst, ist die Bestellung storniert und der Tag schliesst trotzdem
// (ein storniertes/geliefertes Ende ist keine faellige `received`-Bestellung). Nach dem Abschluss ist ein
// Endzustands-Storno immer `day_closed` (K3-T13, FA-16-T35).
//
// REFORMULIERUNG IN PHASE 3 (B3): `cancelOrder` traegt in Phase 2 noch `payment_recorded` (das Schema
// verlangt es); Phase 3 entfernt es. Fuer ein `delivered` haengt das Storno-Recht ohnehin am Zustand.
//
// ROT AUS DEM RICHTIGEN GRUND: `closeBusinessDay` ist ein Phase-2-Stub (wirft), `business_day_closings`
// hat noch keinen INSERT-Grant — die nebenlaeufigen/sequentiellen Ablaeufe sind rot.

const FIXED_NOW = new Date('2026-10-09T09:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000701';
const OWNER = `user:${OWNER_UUID}`;
const DAY = '2026-10-08';

describe('closeBusinessDay vs. end-state cancel — exactly one wins, never both', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function seedDeliveredOrder(tenantId: string): Promise<string> {
    const orderId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'delivered', $4::date, 'manual', 795, 795)`,
        [orderId, tenantId, orderId, DAY],
      );
    });
    return orderId;
  }

  async function statusOf(tenantId: string, orderId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  async function closingExists(tenantId: string): Promise<boolean> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from business_day_closings where business_date = $1::date`,
        [DAY],
      );
      return Number(res.rows[0]?.n ?? '0') > 0;
    });
  }

  it('a concurrent end-state cancel and close end in a consistent, serialized state', async () => {
    const tenant = await seedTenant(migrator);
    const orderId = await seedDeliveredOrder(tenant.id);

    const [cancelRes, closeRes] = await Promise.all([
      withTenant(tenant.id, (tx) =>
        cancelOrder(
          tx,
          {
            order_id: orderId,
            role: 'owner',
            actor: OWNER,
            reason: 'reklamation',
          },
          deps,
        ),
      ),
      withTenant(tenant.id, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
          deps,
        ),
      ),
    ]);

    // Der Abschluss gelingt in jedem Fall (ein geliefertes/storniertes Ende ist keine faellige
    // `received`-Bestellung) und hinterlaesst genau eine Abschluss-Zeile.
    expect(closeRes.ok).toBe(true);
    expect(await closingExists(tenant.id)).toBe(true);

    const status = await statusOf(tenant.id, orderId);
    if (cancelRes.ok) {
      // Storno hat zuerst committet → Bestellung storniert (konsistent).
      expect(status).toBe('cancelled');
    } else {
      // Abschluss war zuerst → Storno abgelehnt, Bestellung bleibt im Endzustand.
      expect(cancelRes.error).toBe('day_closed');
      expect(status).toBe('delivered');
    }
    // NIE beides: eine Bestellung wird nie storniert, nachdem der Tag bereits zu war.
    expect(cancelRes.ok === false && status === 'cancelled').toBe(false);
  });

  it('FA-16-T35/K3-T13: once the day is closed, an end-state cancel is rejected (day_closed)', async () => {
    const tenant = await seedTenant(migrator);
    const orderId = await seedDeliveredOrder(tenant.id);
    const closeRes = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(closeRes.ok).toBe(true);
    const cancelRes = await withTenant(tenant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: OWNER,
          reason: 'reklamation',
        },
        deps,
      ),
    );
    expect(cancelRes).toEqual({ ok: false, error: 'day_closed' });
    expect(await statusOf(tenant.id, orderId)).toBe('delivered');
  });
});
