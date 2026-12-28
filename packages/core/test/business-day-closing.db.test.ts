import { closeBusinessDay, readBusinessDayClosing, readDaySummary } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedOpeningHours,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { BusinessDayClosingResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Leseweg der Seite Tagesabschluss (FA-16 Schritt b, ADR 0033 — ohne Geld): je Geschäftstag die offenen
// Bestellungen, die Tageszahlen über dieselbe Tagesmenge wie Übersicht und „Heute“, Storno und Nicht abgeholt je
// Person (FA-16-T28) und ob der Tag abgeschlossen ist; dazu die nicht abgeschlossenen Vortage (FA-16-T33). Mit der
// Laufzeitrolle über `withTenant`, damit RLS greift. Erfundene Testdaten.

// Dienstag 2026-10-06, 12:00 Europe/Berlin; Geschäftstag 2026-10-06.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = fixedDeps(NOW);

type Status = 'received' | 'handed_over' | 'delivered' | 'cancelled' | 'ended_unpaid';

const END_PAYLOAD: Readonly<Record<Exclude<Status, 'received'>, string>> = {
  handed_over: '{"to":"handed_over"}',
  delivered: '{"to":"delivered"}',
  cancelled: '{"to":"cancelled","reason_code":"fehleingabe"}',
  ended_unpaid: '{"to":"ended_unpaid","reason_code":"nicht_abgeholt"}',
};

interface SeedOrder {
  readonly status: Status;
  readonly businessDate: string;
  readonly endedAt?: string;
  readonly actor?: string;
  readonly number?: string;
  readonly name?: string | null;
  readonly createdAt?: string;
}

describe('readBusinessDayClosing', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(tenantId: string, opts: SeedOrder): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795,
                 coalesce($6::timestamptz, now()))`,
        [id, tenantId, opts.number ?? id, opts.status, opts.businessDate, opts.createdAt ?? null],
      );
      if (opts.name !== undefined) {
        await migrator.query(
          `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
           values ($1, $2, $3, '+49 30 23125 001')`,
          [id, tenantId, opts.name],
        );
      }
      if (opts.status !== 'received') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, $3, $4::jsonb, $5, $6::timestamptz)`,
          [
            tenantId,
            id,
            `order.${opts.status}`,
            END_PAYLOAD[opts.status],
            opts.actor ?? 'system',
            opts.endedAt ?? '2026-10-06T09:00:00.000Z',
          ],
        );
      }
    });
    return id;
  }

  async function seedClosing(
    tenantId: string,
    businessDate: string,
    closedBy: string,
  ): Promise<string> {
    const closingId = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, '2026-10-05T21:41:00.000Z'::timestamptz)`,
        [closingId, tenantId, businessDate, closedBy],
      );
    });
    return closingId;
  }

  async function read(tenantId: string, date: string | null) {
    const result = await withTenant(tenantId, (tx) => readBusinessDayClosing(tx, NOW, date));
    if (!result.ok) throw new Error(`readBusinessDayClosing: ${result.error}`);
    return result.closing;
  }

  it('lists only the open orders of the day, oldest first, with number, type, receipt and name', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, {
      status: 'received',
      businessDate: '2026-10-06',
      number: '0418',
      name: 'Gast Test (erfunden)',
      createdAt: '2026-10-06T09:40:00.000Z',
    });
    await insertOrder(tenant.id, {
      status: 'received',
      businessDate: '2026-10-06',
      number: '0414',
      createdAt: '2026-10-06T09:10:00.000Z',
    });
    await insertOrder(tenant.id, { status: 'handed_over', businessDate: '2026-10-06' });
    // Offen vom Vortag: gehört zum Abschluss des Vortags, nicht zu heute.
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-05' });

    const closing = await read(tenant.id, null);

    expect(closing.business_date).toBe('2026-10-06');
    expect(closing.is_today).toBe(true);
    expect(closing.closed).toBeNull();
    expect(closing.open_orders.map((o) => o.order_number)).toEqual(['0414', '0418']);
    expect(closing.open_orders[0]).toEqual({
      id: expect.any(String),
      order_number: '0414',
      order_type: 'pickup',
      received_at: '2026-10-06T09:10:00.000Z',
      contact_name: null,
    });
    expect(closing.open_orders[1]?.contact_name).toBe('Gast Test (erfunden)');
    expect(closing.open_orders_truncated).toBe(false);
    expect(BusinessDayClosingResponseSchema.safeParse(closing).success).toBe(true);
  });

  it('counts the same day set as the overview', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'cancelled', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'ended_unpaid', businessDate: '2026-10-06' });
    await insertOrder(tenant.id, { status: 'delivered', businessDate: '2026-10-06' });
    // Gestern angenommen, heute übergeben: zählt heute.
    await insertOrder(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-06T08:00:00.000Z',
    });

    const closing = await read(tenant.id, null);
    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(closing.counts).toEqual({ orders: 5, open: 1, cancelled: 1, ended_unpaid: 1 });
    expect(closing.counts).toEqual(summary.counts);
  });

  it('FA-16-T28: counts cancelled and ended unpaid per person, with the staff name', async () => {
    const tenant = await seedTenant(migrator);
    const jana = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana Test (erfunden)',
    });
    const mehmet = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Mehmet Test (erfunden)',
    });
    const day = '2026-10-06';
    await insertOrder(tenant.id, {
      status: 'ended_unpaid',
      businessDate: day,
      actor: `user:${jana}`,
    });
    await insertOrder(tenant.id, {
      status: 'ended_unpaid',
      businessDate: day,
      actor: `user:${jana}`,
    });
    await insertOrder(tenant.id, { status: 'cancelled', businessDate: day, actor: `user:${jana}` });
    await insertOrder(tenant.id, {
      status: 'cancelled',
      businessDate: day,
      actor: `user:${mehmet}`,
    });
    // Übergeben zählt in keiner Spalte je Person.
    await insertOrder(tenant.id, {
      status: 'handed_over',
      businessDate: day,
      actor: `user:${mehmet}`,
    });

    const closing = await read(tenant.id, null);

    const byName = new Map(
      closing.by_person.map((row) => [row.who.kind === 'staff' ? row.who.name : row.who.kind, row]),
    );
    expect(byName.get('Jana Test (erfunden)')).toMatchObject({ cancelled: 1, ended_unpaid: 2 });
    expect(byName.get('Mehmet Test (erfunden)')).toMatchObject({ cancelled: 1, ended_unpaid: 0 });
    expect(closing.by_person).toHaveLength(2);
    const sum = (key: 'cancelled' | 'ended_unpaid') =>
      closing.by_person.reduce((total, row) => total + row[key], 0);
    expect(sum('cancelled')).toBe(closing.counts.cancelled);
    expect(sum('ended_unpaid')).toBe(closing.counts.ended_unpaid);
  });

  it('names who acted without a staff name for system actors and unknown people', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, {
      status: 'cancelled',
      businessDate: '2026-10-06',
      actor: 'system',
    });
    await insertOrder(tenant.id, {
      status: 'cancelled',
      businessDate: '2026-10-06',
      actor: `user:${randomUUID()}`,
    });

    const closing = await read(tenant.id, null);

    expect(
      closing.by_person.map((row) => row.who).sort((a, b) => a.kind.localeCompare(b.kind)),
    ).toEqual([{ kind: 'staff', name: null }, { kind: 'system' }]);
  });

  it('reads a past business day over its own day set and open orders', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, {
      status: 'received',
      businessDate: '2026-10-05',
      number: '0301',
    });
    await insertOrder(tenant.id, {
      status: 'delivered',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:00:00.000Z',
    });
    await insertOrder(tenant.id, {
      status: 'received',
      businessDate: '2026-10-06',
      number: '0401',
    });

    const closing = await read(tenant.id, '2026-10-05');

    expect(closing.business_date).toBe('2026-10-05');
    expect(closing.is_today).toBe(false);
    expect(closing.open_orders.map((o) => o.order_number)).toEqual(['0301']);
    expect(closing.counts).toEqual({ orders: 2, open: 1, cancelled: 0, ended_unpaid: 0 });
  });

  it('says when and by whom a closed day was closed', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Inhaber Test (erfunden)',
    });
    await insertOrder(tenant.id, {
      status: 'handed_over',
      businessDate: '2026-10-05',
      endedAt: '2026-10-05T18:00:00.000Z',
    });
    const closingId = await seedClosing(tenant.id, '2026-10-05', owner);

    const closing = await read(tenant.id, '2026-10-05');

    // Mit der Kennung des Abschlusses: Nur sie oeffnet ihn wieder (ADR 0082 Punkt 5).
    expect(closing.closed).toEqual({
      closing_id: closingId,
      closed_at: '2026-10-05T21:41:00.000Z',
      closed_by_name: 'Inhaber Test (erfunden)',
    });
    expect(closing.unclosed_earlier).toBeNull();
  });

  it('reads the closing just written by closeBusinessDay', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Inhaber Test (erfunden)',
    });
    await insertOrder(tenant.id, { status: 'handed_over', businessDate: '2026-10-06' });

    const result = await withTenant(tenant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: '2026-10-06', role: 'owner', actor: `user:${owner}`, closed_by: owner },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    const closing = await read(tenant.id, null);

    expect(closing.closed?.closed_by_name).toBe('Inhaber Test (erfunden)');
    expect(closing.closed?.closed_at).toBe(NOW.toISOString());
  });

  it('rejects a day after today', async () => {
    const tenant = await seedTenant(migrator);

    const result = await withTenant(tenant.id, (tx) =>
      readBusinessDayClosing(tx, NOW, '2026-10-07'),
    );

    expect(result).toEqual({ ok: false, error: 'future_day' });
  });

  it('FA-16-T33: names how many earlier days are not closed and the oldest of them', async () => {
    const tenant = await seedTenant(migrator);
    const owner = await seedUser(migrator, tenant.id, { role: 'owner', pinHash: null });
    await insertOrder(tenant.id, { status: 'handed_over', businessDate: '2026-10-02' });
    await insertOrder(tenant.id, { status: 'handed_over', businessDate: '2026-10-03' });
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-05' });
    await seedClosing(tenant.id, '2026-10-03', owner);

    const closing = await read(tenant.id, null);
    const summary = await withTenant(tenant.id, (tx) => readDaySummary(tx, NOW));

    expect(closing.unclosed_earlier).toEqual({ count: 2, oldest: '2026-10-02' });
    expect(summary.unclosed_earlier).toEqual({ count: 2, oldest: '2026-10-02' });
  });

  it('carries no amount per order, only the total of the day', async () => {
    const tenant = await seedTenant(migrator);
    await insertOrder(tenant.id, { status: 'received', businessDate: '2026-10-06' });

    const closing = await read(tenant.id, null);

    const { completed_total_cents: total, ...rest } = closing;
    expect(total).toBe(0);
    expect(JSON.stringify(rest)).not.toMatch(/cents|total|sum/i);
  });

  it('two tenants: each sees only its own day, also with identical rows', async () => {
    const a = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const staffB = await seedUser(migrator, b.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana Test (erfunden)',
    });
    await insertOrder(a.id, {
      status: 'received',
      businessDate: '2026-10-06',
      number: '0418',
      name: 'Gast Test (erfunden)',
    });
    await insertOrder(b.id, {
      status: 'received',
      businessDate: '2026-10-06',
      number: '0418',
      name: 'Gast Test (erfunden)',
    });
    await insertOrder(b.id, {
      status: 'cancelled',
      businessDate: '2026-10-06',
      actor: `user:${staffB}`,
    });
    await insertOrder(b.id, { status: 'received', businessDate: '2026-10-04' });
    await seedClosing(b.id, '2026-10-05', staffB);

    const ofA = await read(a.id, null);
    const ofB = await read(b.id, null);
    const pastOfA = await read(a.id, '2026-10-05');

    expect(ofA.open_orders).toHaveLength(1);
    expect(ofA.counts).toEqual({ orders: 1, open: 1, cancelled: 0, ended_unpaid: 0 });
    expect(ofA.by_person).toEqual([]);
    expect(ofA.unclosed_earlier).toBeNull();
    expect(pastOfA.closed).toBeNull();
    expect(ofB.open_orders).toHaveLength(1);
    expect(ofB.open_orders[0]?.id).not.toBe(ofA.open_orders[0]?.id);
    expect(ofB.counts).toEqual({ orders: 2, open: 1, cancelled: 1, ended_unpaid: 0 });
    expect(ofB.by_person).toHaveLength(1);
    expect(ofB.unclosed_earlier).toEqual({ count: 1, oldest: '2026-10-04' });
  });

  // Fuer den Hinweis vor dem Abschliessen: Wer mitten in den Oeffnungszeiten abschliesst, tut es oft aus Versehen.
  it('says until when the running day is open, from the window that carries now', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '22:00',
    });

    expect((await read(tenant.id, null)).open_until).toBe('22:00');
    // Ein vergangener Tag ist nie „noch offen", auch wenn das Restaurant gerade geoeffnet hat.
    expect((await read(tenant.id, '2026-10-05')).open_until).toBeNull();
  });

  it('names no time outside the opening hours', async () => {
    const tenant = await seedTenant(migrator);
    await seedOpeningHours(migrator, tenant.id, {
      weekday: 2,
      openTime: '17:00',
      closeTime: '22:00',
    });

    expect((await read(tenant.id, null)).open_until).toBeNull();
  });

  it('two tenants: the opening hours of one say nothing about the other', async () => {
    const a = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    await seedOpeningHours(migrator, b.id, {
      weekday: 2,
      openTime: '11:00',
      closeTime: '23:00',
    });

    expect((await read(a.id, null)).open_until).toBeNull();
    expect((await read(b.id, null)).open_until).toBe('23:00');
  });

  it('two tenants: per-person counts stay apart, also for people with the same name', async () => {
    const a = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Test-Pizzeria Gleich (erfunden)' });
    const janaA = await seedUser(migrator, a.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana Test (erfunden)',
    });
    const janaB = await seedUser(migrator, b.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana Test (erfunden)',
    });
    const day = '2026-10-06';
    await insertOrder(a.id, { status: 'cancelled', businessDate: day, actor: `user:${janaA}` });
    await insertOrder(b.id, { status: 'cancelled', businessDate: day, actor: `user:${janaB}` });
    await insertOrder(b.id, { status: 'cancelled', businessDate: day, actor: `user:${janaB}` });
    await insertOrder(b.id, { status: 'ended_unpaid', businessDate: day, actor: `user:${janaB}` });
    // Ein Ereignis in B, das die ID einer Person aus A trägt: B darf deren Namen nie erfahren.
    await insertOrder(b.id, { status: 'cancelled', businessDate: day, actor: `user:${janaA}` });

    const ofA = await read(a.id, null);
    const ofB = await read(b.id, null);

    expect(ofA.by_person).toEqual([
      { who: { kind: 'staff', name: 'Jana Test (erfunden)' }, cancelled: 1, ended_unpaid: 0 },
    ]);
    expect(ofB.by_person).toEqual([
      { who: { kind: 'staff', name: 'Jana Test (erfunden)' }, cancelled: 2, ended_unpaid: 1 },
      { who: { kind: 'staff', name: null }, cancelled: 1, ended_unpaid: 0 },
    ]);
  });
});
