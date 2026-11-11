import { readDaySummary } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { DaySummaryResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Tageszahlen der Inhaber-Übersicht (FA-16, ADR 0033): Anzahlen über dieselbe Tagesmenge wie die Seite „Heute“
// (heute angelegt oder heute beendet); dazu der Öffnungsstand aus den Öffnungszeiten. Die Summe laut Bons prüft
// `day-completed-total.db.test.ts`. Mit der Laufzeitrolle über `withTenant`, damit RLS greift. Erfundene Testdaten.

// Dienstag 2026-10-06, 12:00 Europe/Berlin; Geschäftstag 2026-10-06.
const NOW = new Date('2026-10-06T10:00:00.000Z');

type Status = 'received' | 'handed_over' | 'delivered' | 'cancelled' | 'ended_unpaid';

const END_EVENT: Readonly<Record<Exclude<Status, 'received'>, string>> = {
  handed_over: '{"to":"handed_over"}',
  delivered: '{"to":"delivered"}',
  cancelled: '{"to":"cancelled","reason_code":"fehleingabe"}',
  ended_unpaid: '{"to":"ended_unpaid","reason_code":"nicht_abgeholt"}',
};

describe('readDaySummary', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Legt eine Abholung roh an; ein Endzustand bekommt sein Endereignis zur angegebenen Zeit.
  async function insertOrder(
    tenantId: string,
    opts: { readonly status: Status; readonly businessDate: string; readonly endedAt?: string },
  ): Promise<void> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795)`,
        [id, tenantId, id, opts.status, opts.businessDate],
      );
      if (opts.status !== 'received') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, $3, $4::jsonb, 'user:test', $5::timestamptz)`,
          [
            tenantId,
            id,
            `order.${opts.status}`,
            END_EVENT[opts.status],
            opts.endedAt ?? '2026-10-06T09:00:00.000Z',
          ],
        );
      }
    });
  }

  it('counts orders, open, cancelled and ended unpaid over the day set of the today page', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'cancelled', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'ended_unpaid', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'handed_over', businessDate: '2026-10-06' });
    // Gestern angenommen, heute übergeben: zählt heute.
    await insertOrder(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-06T08:00:00.000Z',
    });
    // Offen vom Vortag und gestern beendet: gehören nicht zu heute.
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-05' });
    await insertOrder(tenant.id, {
      status: 'delivered',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:00:00.000Z',
    });

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(summary.business_date).toBe('2026-10-06');
    expect(summary.counts).toEqual({ orders: 6, open: 2, cancelled: 1, ended_unpaid: 1 });
    expect(DaySummaryResponseSchema.safeParse(summary).success).toBe(true);
  });

  it('reports zero counts on a day without orders', async () => {
    const tenant = await seedTenant(migrator);

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(summary.counts).toEqual({ orders: 0, open: 0, cancelled: 0, ended_unpaid: 0 });
  });

  it('two tenants: each counts only its own orders, also with identical rows', async () => {
    const a = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    await insertOrder(a.id, { status: 'received', businessDate: '2026-10-06' });
    await insertOrder(b.id, { status: 'received', businessDate: '2026-10-06' });
    await insertOrder(b.id, { status: 'cancelled', businessDate: '2026-10-06' });
    await insertOrder(b.id, { status: 'ended_unpaid', businessDate: '2026-10-06' });

    const ofA = await withTenant(a.id, (tx) => readDaySummary(tx, NOW));
    const ofB = await withTenant(b.id, (tx) => readDaySummary(tx, NOW));

    expect(ofA.counts).toEqual({ orders: 1, open: 1, cancelled: 0, ended_unpaid: 0 });
    expect(ofB.counts).toEqual({ orders: 3, open: 1, cancelled: 1, ended_unpaid: 1 });
  });

  it('says until when it is open, from the window that carries now', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(summary.opening).toEqual({ open: true, open_until: '22:00' });
  });

  it('a window from the evening before carries past midnight', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 1,
      openTime: '18:00',
      closeTime: '02:00',
    });
    // Dienstag 01:00 Ortszeit.
    const night = new Date('2026-10-05T23:00:00.000Z');

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, night));

    expect(summary.opening).toEqual({ open: true, open_until: '02:00' });
  });

  it('when closed, names the next opening in UTC', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 3,
      openTime: '17:00',
      closeTime: '23:00',
    });

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    // Mittwoch 2026-10-07, 17:00 Berlin (Sommerzeit).
    expect(summary.opening).toEqual({ open: false, reopens_at: '2026-10-07T15:00:00.000Z' });
  });

  it('without any opening hours it is closed with no next opening', async () => {
    const tenant = await seedTenant(migrator);

    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(summary.opening).toEqual({ open: false, reopens_at: null });
  });

  it('two tenants: the opening hours of one never open the other', async () => {
    const a = await seedTenant(migrator);
    const b = await seedTenant(migrator);
    await seedOpeningHours(migrator, a.id, { weekday: 2, openTime: '11:00', closeTime: '22:00' });

    const ofB = await withTenant(b.id, (tx) => readDaySummary(tx, NOW));

    expect(ofB.opening).toEqual({ open: false, reopens_at: null });
  });
});
