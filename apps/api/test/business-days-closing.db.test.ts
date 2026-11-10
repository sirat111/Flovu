import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { BusinessDayClosingResponseSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// `GET /api/business-days/closing`: Seite Tagesabschluss (FA-16 Schritt b, ADR 0033 — fluvo kassiert nicht; die Summe
// laut Bons ist reine Anzeige). Ohne Datum der laufende Geschäftstag, mit `date` ein Vortag. Nur die Rolle `owner`;
// Tenant aus der Sitzung, die Antwort vor dem Senden gegen das Schema geprüft. Zwei-Tenant auf Routenebene: A sieht
// weder Bestellungen noch den Abschluss von B. Erfundene Testdaten.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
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

  async function get(cookie: string, query = '') {
    const app = buildApp({ deps });
    try {
      return await app.inject({
        method: 'GET',
        url: `/api/business-days/closing${query}`,
        headers: { cookie },
      });
    } finally {
      await app.close();
    }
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
