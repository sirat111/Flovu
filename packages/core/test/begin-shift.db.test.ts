import { beginShift, businessDateFor } from '@fluvo/core';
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

// Kern-Befehl `beginShift(tx, input, deps)` — eroeffnet eine offene Tresen-Schicht
// (FA-19-T1/T8/T11, K5 `staff_shifts`, ADR 0023 Punkt 9/10). Minimal, OHNE PIN. `started_at` aus der
// hereingereichten Uhr; `business_date` = Geschaeftstag des Beginns. Zwei-Tenant-Isolation Pflicht.

const FIXED_NOW = new Date('2026-10-08T09:00:00.000Z');
const deps = fixedDeps(FIXED_NOW);
const M1 = 'user:0a11ce00-0000-4000-8000-000000000101';

interface ShiftRow {
  readonly status: string;
  readonly business_date: string;
  readonly user_id: string;
}

describe('beginShift — opens an open shift for a person (no PIN)', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function shiftsOf(tenantId: string): Promise<readonly ShiftRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<ShiftRow>(
        `select status, business_date::text as business_date, user_id from staff_shifts`,
      );
      return res.rows;
    });
  }

  it('FA-19-T1: opens an open shift with the business date of its start', async () => {
    const tenant = await seedTenant(migrator);
    const userId = randomUUID();
    const result = await withTenant(tenant.id, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.status).toBe('open');
    expect(result.business_date).toBe(businessDateFor(FIXED_NOW, tenant.timezone, '04:00'));

    const shifts = await shiftsOf(tenant.id);
    expect(shifts).toHaveLength(1);
    expect(shifts[0]?.status).toBe('open');
    expect(shifts[0]?.user_id).toBe(userId);
  });

  it('FA-19-T8: a person starts immediately, no owner present, no Wechselgeld step', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      beginShift(tx, { user_id: randomUUID(), device_id: null, actor: M1 }, deps),
    );
    expect(result.ok).toBe(true);
  });

  it('FA-19-T11: a shift of tenant A is never visible to tenant B (two-tenant)', async () => {
    const tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    const tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    await withTenant(tenantA.id, (tx) =>
      beginShift(tx, { user_id: randomUUID(), device_id: null, actor: M1 }, deps),
    );
    const bShifts = await shiftsOf(tenantB.id);
    expect(bShifts).toHaveLength(0);
  });

  it('a second beginShift for the same person returns the existing open shift (changed:false)', async () => {
    const tenant = await seedTenant(migrator);
    const userId = randomUUID();
    const first = await withTenant(tenant.id, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    expect(first).toMatchObject({ ok: true, changed: true });
    if (!first.ok) return;
    const second = await withTenant(tenant.id, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    // Doppeltipp/Offline-Retry → KEINE zweite offene Schicht, die bestehende mit changed:false.
    expect(second).toMatchObject({ ok: true, changed: false, shift_id: first.shift_id });
    // Genau EINE Schicht fuer diese Person.
    const shifts = await shiftsOf(tenant.id);
    expect(shifts).toHaveLength(1);
  });
});
