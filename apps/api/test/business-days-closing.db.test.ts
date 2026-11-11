import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { BusinessDayClosingResponseSchema, DaySummaryResponseSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';
import {
  BROKEN_STREET,
  checkedOrders,
  insertBrokenDelivery,
} from './helpers/incomplete-order-fixture.js';

// `GET /api/business-days/closing`: Seite Tagesabschluss (FA-16 Schritt b, ADR 0033 — fluvo kassiert nicht; die Summe
// laut Bons ist reine Anzeige). Ohne Datum der laufende Geschäftstag, mit `date` ein Vortag. Nur die Rolle `owner`;
// Tenant aus der Sitzung, die Antwort vor dem Senden gegen das Schema geprüft. Zwei-Tenant auf Routenebene: A sieht
// weder Bestellungen noch den Abschluss von B. Erfundene Testdaten.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
const TODAY = '2026-10-06';
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

describe('GET /api/business-days/closing', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(
    tenantId: string,
    opts: {
      readonly status?: 'received' | 'cancelled' | 'handed_over';
      readonly businessDate?: string;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    const status = opts.status ?? 'received';
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795)`,
        [id, tenantId, id, status, opts.businessDate ?? '2026-10-06'],
      );
      if (status === 'cancelled') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.cancelled',
                   '{"to":"cancelled","reason_code":"fehleingabe"}'::jsonb, 'system',
                   '2026-10-06T09:00:00.000Z'::timestamptz)`,
          [tenantId, id],
        );
      }
      if (status === 'handed_over') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'system',
                   '2026-10-06T09:00:00.000Z'::timestamptz)`,
          [tenantId, id],
        );
      }
    });
    return id;
  }

  async function getUrl(url: string, cookie: string) {
    const app = buildApp({ deps });
    try {
      return await app.inject({ method: 'GET', url, headers: { cookie } });
    } finally {
      await app.close();
    }
  }

  async function postUrl(url: string, cookie: string, payload: Record<string, string>) {
    const app = buildApp({ deps });
    try {
      return await app.inject({ method: 'POST', url, headers: { cookie }, payload });
    } finally {
      await app.close();
    }
  }

  async function get(cookie: string, query = '') {
    return getUrl(`/api/business-days/closing${query}`, cookie);
  }

  it('gives the owner the running business day, matching the schema', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const open = await insertOrder(owner.tenantId);
    await insertOrder(owner.tenantId, { status: 'cancelled' });

    const res = await get(owner.cookie);

    expect(res.statusCode).toBe(200);
    const parsed = BusinessDayClosingResponseSchema.safeParse(res.json());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.business_date).toBe('2026-10-06');
    expect(parsed.data.is_today).toBe(true);
    expect(parsed.data.open_orders.map((o) => o.id)).toEqual([open]);
    expect(parsed.data.counts).toEqual({ orders: 2, open: 1, cancelled: 1, ended_unpaid: 0 });
    expect(parsed.data.by_person).toEqual([
      { who: { kind: 'system' }, cancelled: 1, ended_unpaid: 0 },
    ]);
  });

  it('reads an earlier business day by its date', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const yesterday = await insertOrder(owner.tenantId, { businessDate: '2026-10-05' });

    const res = await get(owner.cookie, '?date=2026-10-05');

    expect(res.statusCode).toBe(200);
    const closing = BusinessDayClosingResponseSchema.parse(res.json());
    expect(closing.business_date).toBe('2026-10-05');
    expect(closing.is_today).toBe(false);
    expect(closing.open_orders.map((o) => o.id)).toEqual([yesterday]);
  });

  it('is 404 for a day after today', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });

    const res = await get(owner.cookie, '?date=2026-10-07');

    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: 'not_found' });
  });

  it.each(['?date=6.10.2026', '?date=2026-02-30', '?day=2026-10-05'])(
    'is 400 for the query %s',
    async (query) => {
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });

      const res = await get(owner.cookie, query);

      expect(res.statusCode).toBe(400);
    },
  );

  it('carries the total of handed over orders in whole cents, without open or cancelled ones', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await insertOrder(owner.tenantId);
    await insertOrder(owner.tenantId, { status: 'cancelled' });
    await insertOrder(owner.tenantId, { status: 'handed_over' });

    const res = await get(owner.cookie);

    expect(res.json()).toMatchObject({ completed_total_cents: 795 });
  });

  it('is 403 for an annahme session', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });
    await insertOrder(annahme.tenantId);

    const res = await get(annahme.cookie);

    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('open_orders');
  });

  it('is 401 without a valid session', async () => {
    const res = await get(unknownSessionCookie());

    expect(res.statusCode).toBe(401);
  });

  it('names the incompletely saved orders of the shown day; the open one also stands under open orders', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const open = await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: TODAY });
    const ended = await insertBrokenDelivery(migrator, owner.tenantId, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const yesterday = await insertBrokenDelivery(migrator, owner.tenantId, {
      businessDate: '2026-10-05',
    });

    const res = await get(owner.cookie);
    const closing = BusinessDayClosingResponseSchema.parse(res.json());
    const earlier = BusinessDayClosingResponseSchema.parse(
      (await get(owner.cookie, '?date=2026-10-05')).json(),
    );

    expect(closing.open_orders.map((o) => o.id)).toEqual([open]);
    expect(new Map(checkedOrders(closing.incomplete).map((i) => [i.id, i.open]))).toEqual(
      new Map([
        [open, true],
        [ended, false],
      ]),
    );
    expect(checkedOrders(earlier.incomplete).map((i) => [i.id, i.open])).toEqual([
      [yesterday, true],
    ]);
    expect(res.body).not.toContain(BROKEN_STREET);
  });

  it('every incompletely saved order of the overview stands in the closing of its business day', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: TODAY });
    await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: '2026-10-04' });
    await insertBrokenDelivery(migrator, owner.tenantId, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
    });

    const summary = DaySummaryResponseSchema.parse(
      (await getUrl('/api/business-days/today', owner.cookie)).json(),
    );

    expect(checkedOrders(summary.incomplete)).toHaveLength(3);
    for (const item of checkedOrders(summary.incomplete)) {
      const query = item.business_date === TODAY ? '' : `?date=${item.business_date}`;
      const closing = BusinessDayClosingResponseSchema.parse(
        (await get(owner.cookie, query)).json(),
      );
      expect(checkedOrders(closing.incomplete)).toContainEqual(item);
      if (item.open) expect(closing.open_orders.map((o) => o.id)).toContain(item.id);
    }
  });

  it.each([
    ['cancel', { reason: 'kunde_abgesagt' }],
    ['advance', { to: 'delivered' }],
  ] as const)(
    'the owner ends an incompletely saved open order through the %s command',
    async (command, payload) => {
      const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
      const broken = await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: TODAY });

      const ended = await postUrl(`/api/orders/${broken}/${command}`, owner.cookie, payload);
      const closing = BusinessDayClosingResponseSchema.parse((await get(owner.cookie)).json());

      expect(ended.statusCode).toBe(200);
      expect(closing.open_orders).toEqual([]);
      expect(closing.counts.open).toBe(0);
      expect(checkedOrders(closing.incomplete).map((i) => [i.id, i.open])).toEqual([
        [broken, false],
      ]);
    },
  );

  it('names an order of an earlier day that was ended that day in the closing of that day, days later', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ended = await insertBrokenDelivery(migrator, owner.tenantId, {
      state: 'cancelled_with_event',
      businessDate: '2026-10-04',
    });

    const closing = BusinessDayClosingResponseSchema.parse(
      (await get(owner.cookie, '?date=2026-10-04')).json(),
    );

    expect(checkedOrders(closing.incomplete).map((i) => [i.id, i.open])).toEqual([[ended, false]]);
  });

  it('shows an open order of an already closed day and lets the owner end it', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await runAsTenant(migrator, owner.tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, '2026-10-05'::date, $3, now())`,
        [randomUUID(), owner.tenantId, owner.userId],
      );
    });
    const late = await insertBrokenDelivery(migrator, owner.tenantId, {
      businessDate: '2026-10-05',
    });

    const before = BusinessDayClosingResponseSchema.parse(
      (await get(owner.cookie, '?date=2026-10-05')).json(),
    );
    const ended = await postUrl(`/api/orders/${late}/cancel`, owner.cookie, {
      reason: 'kunde_abgesagt',
    });
    const after = BusinessDayClosingResponseSchema.parse(
      (await get(owner.cookie, '?date=2026-10-05')).json(),
    );

    expect(before.closed).not.toBeNull();
    expect(before.open_orders.map((o) => o.id)).toEqual([late]);
    expect(checkedOrders(before.incomplete).map((i) => [i.id, i.open])).toEqual([[late, true]]);
    expect(ended.statusCode).toBe(200);
    expect(after.open_orders).toEqual([]);
  });

  it('two tenants: A is never told about an incompletely saved order of B', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ofA = await insertBrokenDelivery(migrator, ownerA.tenantId, { businessDate: TODAY });
    const ofB = await insertBrokenDelivery(migrator, ownerB.tenantId, { businessDate: TODAY });

    const closingA = BusinessDayClosingResponseSchema.parse((await get(ownerA.cookie)).json());
    const closingB = BusinessDayClosingResponseSchema.parse((await get(ownerB.cookie)).json());

    expect(checkedOrders(closingA.incomplete).map((i) => i.id)).toEqual([ofA]);
    expect(checkedOrders(closingB.incomplete).map((i) => i.id)).toEqual([ofB]);
  });

  it('two tenants: A never sees the orders or the closing of B', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ofA = await insertOrder(ownerA.tenantId);
    const ofB = await insertOrder(ownerB.tenantId);
    await insertOrder(ownerB.tenantId, { status: 'cancelled' });
    await insertOrder(ownerB.tenantId, { businessDate: '2026-10-04' });
    await insertOrder(ownerB.tenantId, { status: 'handed_over' });
    await runAsTenant(migrator, ownerB.tenantId, async () => {
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, '2026-10-05'::date, $3, now())`,
        [randomUUID(), ownerB.tenantId, ownerB.userId],
      );
    });

    const todayA = BusinessDayClosingResponseSchema.parse((await get(ownerA.cookie)).json());
    const todayB = BusinessDayClosingResponseSchema.parse((await get(ownerB.cookie)).json());
    const pastA = BusinessDayClosingResponseSchema.parse(
      (await get(ownerA.cookie, '?date=2026-10-05')).json(),
    );

    expect(todayA.open_orders.map((o) => o.id)).toEqual([ofA]);
    expect(todayA.counts).toEqual({ orders: 1, open: 1, cancelled: 0, ended_unpaid: 0 });
    expect(todayA.by_person).toEqual([]);
    expect(todayA.completed_total_cents).toBe(0);
    expect(todayA.unclosed_earlier).toBeNull();
    expect(pastA.closed).toBeNull();
    expect(todayB.open_orders.map((o) => o.id)).toEqual([ofB]);
    expect(todayB.unclosed_earlier).toEqual({ count: 1, oldest: '2026-10-04' });
    expect(todayB.completed_total_cents).toBe(795);
  });
});
