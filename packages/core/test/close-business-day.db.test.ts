import { advanceOrder, closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';

// Kern-Befehl `closeBusinessDay(tx, input, deps)` — der Inhaber schliesst den Geschaeftstag
// (FA-16-T25/T27, K3-T23, ADR 0023 Punkt 5/6). Seit ADR 0033 (fluvo kassiert vorerst nicht) prueft der
// Abschluss nur noch DAS EINE TOR: keine an diesem `business_date` faellige Bestellung mehr in `received`;
// sonst `day_not_closable` mit `open_due_orders` (nie stumm, FA-16). Die frueheren Bedingungen zu Schicht
// und Mitarbeiter-Abschluss sind entfallen — eine offene Schicht oder ein gemeldeter, aber unbestaetigter
// Abschluss blockieren NICHT mehr. Erfolg schreibt `business_day_closings` + Ereignis `business_day.closed`
// (order_id null, Payload { business_date, closing_id }). Wiederholung → `changed:false`.

const FIXED_NOW = new Date('2026-10-09T09:00:00.000Z');
const deps = fixedDeps(FIXED_NOW);
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000601';
const OWNER = `user:${OWNER_UUID}`;
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000602';
const DAY = '2026-10-08';

describe('closeBusinessDay — owner closes the day only when nothing due is open (ADR 0033: just the gate)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Raw-Seed einer Bestellung mit explizitem Geschaeftstag/Status (Eigentuemer, Tenant-Kontext). Die
  // Faelligkeit haengt am `business_date`; `createOrder` kann keinen Vortag setzen, darum hier direkt.
  async function seedOrder(
    tenantId: string,
    businessDate: string,
    status: string,
  ): Promise<string> {
    const orderId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795)`,
        [orderId, tenantId, orderId, status, businessDate],
      );
    });
    return orderId;
  }

  async function seedOpenShift(tenantId: string, businessDate: string): Promise<string> {
    const shiftId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into staff_shifts
           (id, tenant_id, user_id, device_id, started_at, ended_at, status, business_date)
         values ($1, $2, $3, null, now(), null, 'open', $4::date)`,
        [shiftId, tenantId, randomUUID(), businessDate],
      );
    });
    return shiftId;
  }

  async function seedSettlement(tenantId: string, shiftId: string): Promise<string> {
    const settlementId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into cash_settlements
           (id, tenant_id, shift_id, user_id, expected_cash_cents, expected_voucher_cents,
            voucher_count, reported_cash_cents, comment, settled_at, reported_by)
         values ($1, $2, $3, $4, 0, 0, 0, 0, null, now(), $4)`,
        [settlementId, tenantId, shiftId, randomUUID()],
      );
    });
    return settlementId;
  }

  async function closingRows(tenantId: string, businessDate: string): Promise<number> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*)::text as n from business_day_closings where business_date = $1::date`,
        [businessDate],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function closedEvent(
    tenantId: string,
  ): Promise<{ payload: Record<string, unknown> | null; order_id: string | null } | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        payload: Record<string, unknown> | null;
        order_id: string | null;
      }>(`select payload, order_id from order_events where type = 'business_day.closed'`);
      return res.rows[0];
    });
  }

  it('the annahme may not close the day (forbidden)', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'annahme', actor: ANNAHME, closed_by: randomUUID() },
        deps,
      ),
    );
    expect(result).toEqual({ ok: false, error: 'forbidden' });
  });

  it('FA-16-T25/K3-T23: a due received order blocks the close (day_not_closable, open_due_orders)', async () => {
    const tenant = await seedTenant(migrator);
    const orderId = await seedOrder(tenant.id, DAY, 'received');
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toBe('day_not_closable');
    if (result.error !== 'day_not_closable') return;
    expect(result.open_due_orders).toContain(orderId);
    // ADR 0033: Das Ergebnis traegt nur noch das eine Tor, keine Schicht-/Abschluss-Listen mehr.
    expect(Object.keys(result).sort()).toEqual(['error', 'ok', 'open_due_orders']);
  });

  it('FA-16-T26/K3-T11: a preorder due TOMORROW does not block today', async () => {
    const tenant = await seedTenant(migrator);
    // Bestellung mit Geschaeftstag Folgetag — gehoert nicht zum Abschluss von DAY.
    await seedOrder(tenant.id, '2026-10-09', 'received');
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, business_date: DAY, changed: true });
  });

  it('ADR 0033: an open shift does NOT block the close — the day closes (ok:true, closing_id)', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpenShift(tenant.id, DAY);
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, business_date: DAY, changed: true });
    if (!result.ok) return;
    expect(typeof result.closing_id).toBe('string');
    expect(await closingRows(tenant.id, DAY)).toBe(1);
  });

  it('ADR 0033: a settled-but-unconfirmed settlement does NOT block the close — the day closes (ok:true, closing_id)', async () => {
    const tenant = await seedTenant(migrator);
    const shiftId = await seedOpenShift(tenant.id, DAY);
    await seedSettlement(tenant.id, shiftId);
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, business_date: DAY, changed: true });
    if (!result.ok) return;
    expect(typeof result.closing_id).toBe('string');
    expect(await closingRows(tenant.id, DAY)).toBe(1);
  });

  it('FA-16-T25: after the due order is ended, the day closes -> business_day_closings + business_day.closed (order_id null)', async () => {
    const tenant = await seedTenant(migrator);
    const orderId = await seedOrder(tenant.id, DAY, 'received');
    await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, business_date: DAY, changed: true });
    expect(await closingRows(tenant.id, DAY)).toBe(1);
    const event = await closedEvent(tenant.id);
    expect(event?.order_id).toBeNull();
    expect(event?.payload).toMatchObject({ business_date: DAY });
  });

  it('closing the same day twice is a no-op (changed:false, one closing per day)', async () => {
    const tenant = await seedTenant(migrator);
    const first = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(first).toMatchObject({ ok: true, changed: true });
    const second = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(second).toMatchObject({ ok: true, changed: false });
    expect(await closingRows(tenant.id, DAY)).toBe(1);
  });

  it("two-tenant: B's open due order and unsettled shift never block A's close (tenant-scoped lock)", async () => {
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    // Seit ADR 0033 ist nur noch EIN Tor offen: keine offene faellige Bestellung. B haelt auf demselben
    // Geschaeftstag eine offene faellige Bestellung (das Tor) und zusaetzlich eine offene Schicht (die nach
    // ADR 0033 ohnehin nicht mehr blockiert) — beides darf A's Abschluss nie beruehren.
    await seedOrder(tenantB.id, DAY, 'received');
    await seedOpenShift(tenantB.id, DAY);
    // A hat an DAY nichts Faelliges offen → A schliesst, ungeachtet B's Bestellung (RLS + tenant-scoped Lock-Key).
    const result = await withTenant(tenantA.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: true, changed: true });
    expect(await closingRows(tenantA.id, DAY)).toBe(1);
    // B bleibt offen (A hat nichts bei B geschrieben).
    expect(await closingRows(tenantB.id, DAY)).toBe(0);
  });
});
