import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { z } from 'zod';
import { DaySummaryResponseSchema, IncompleteOrderListItemSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';
import {
  BROKEN_NAME,
  BROKEN_STREET,
  insertBrokenDelivery,
  checkedOrders,
} from './helpers/incomplete-order-fixture.js';

// `GET /api/business-days/today`: Tageszahlen und Öffnungsstand der Inhaber-Übersicht (FA-16), Anzahlen und die
// Summe laut Bons als reine Anzeige (fluvo kassiert nicht, ADR 0033). Nur die Rolle `owner`; Tenant aus der Sitzung.
// Zwei-Tenant auf Routenebene: Die Zahlen von A enthalten nie Bestellungen von B. Erfundene Testdaten.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
const TODAY = '2026-10-06';
// Nur das, was hier zählt: die ausgesonderten Einträge der Listen der Annahme.
const IncompleteListSchema = z.object({ incomplete: z.array(IncompleteOrderListItemSchema) });
const deps: ApiDeps = {
  now: () => FIXED_NOW,
  newId: () => randomUUID(),
  randomBytes: (size: number) => randomBytes(size),
};

describe('GET /api/business-days/today', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function insertOrder(
    tenantId: string,
    status: 'received' | 'cancelled' | 'handed_over' = 'received',
  ): Promise<void> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', $4, '2026-10-06'::date, 'manual', 795, 795)`,
        [id, tenantId, id, status],
      );
      if (status === 'cancelled') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.cancelled',
                   '{"to":"cancelled","reason_code":"fehleingabe"}'::jsonb, 'user:test',
                   '2026-10-06T09:00:00.000Z'::timestamptz)`,
          [tenantId, id],
        );
      }
      if (status === 'handed_over') {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'user:test',
                   '2026-10-06T09:00:00.000Z'::timestamptz)`,
          [tenantId, id],
        );
      }
    });
  }

  async function getUrl(url: string, cookie: string) {
    const app = buildApp({ deps });
    try {
      return await app.inject({ method: 'GET', url, headers: { cookie } });
    } finally {
      await app.close();
    }
  }

  async function get(cookie: string) {
    return getUrl('/api/business-days/today', cookie);
  }

  it('gives the owner the day counts and the opening state, matching the schema', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await insertOrder(owner.tenantId);
    await insertOrder(owner.tenantId, 'cancelled');

    const res = await get(owner.cookie);

    expect(res.statusCode).toBe(200);
    const parsed = DaySummaryResponseSchema.safeParse(res.json());
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.business_date).toBe('2026-10-06');
    expect(parsed.data.counts).toEqual({ orders: 2, open: 1, cancelled: 1, ended_unpaid: 0 });
    // Der Test-Tenant ist rund um die Uhr offen.
    expect(parsed.data.opening.open).toBe(true);
  });

  it('carries the total of handed over orders in whole cents, without open or cancelled ones', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await insertOrder(owner.tenantId);
    await insertOrder(owner.tenantId, 'cancelled');
    await insertOrder(owner.tenantId, 'handed_over');

    const res = await get(owner.cookie);

    expect(res.json()).toMatchObject({ completed_total_cents: 795 });
  });

  it('is 403 for an annahme session', async () => {
    const annahme = await seedSignedInSession(migrator, { role: 'annahme', now: FIXED_NOW });

    const res = await get(annahme.cookie);

    expect(res.statusCode).toBe(403);
    expect(res.body).not.toContain('counts');
  });

  it('is 401 without a valid session', async () => {
    const res = await get(unknownSessionCookie());

    expect(res.statusCode).toBe(401);
  });

  it('names an open order saved incompletely by number, day and problem only, as still open', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const broken = await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: TODAY });

    const res = await get(owner.cookie);

    expect(res.statusCode).toBe(200);
    const summary = DaySummaryResponseSchema.parse(res.json());
    expect(checkedOrders(summary.incomplete)).toEqual([
      {
        id: broken,
        order_number: broken,
        business_date: TODAY,
        problem: 'delivery_without_address',
        open: true,
      },
    ]);
    expect(res.body).not.toContain(BROKEN_NAME);
    expect(res.body).not.toContain(BROKEN_STREET);
  });

  it('names an incompletely saved order that is already ended as no longer open', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ended = await insertBrokenDelivery(migrator, owner.tenantId, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    const summary = DaySummaryResponseSchema.parse((await get(owner.cookie)).json());

    expect(checkedOrders(summary.incomplete).map((item) => [item.id, item.open])).toEqual([
      [ended, false],
    ]);
  });

  it('loses nothing: every order the order lists and the outage snapshot set aside is named', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const broken = [
      await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: TODAY }),
      await insertBrokenDelivery(migrator, owner.tenantId, { businessDate: '2026-10-05' }),
      await insertBrokenDelivery(migrator, owner.tenantId, {
        state: 'cancelled_with_event',
        businessDate: TODAY,
      }),
      await insertBrokenDelivery(migrator, owner.tenantId, {
        state: 'cancelled_without_event',
        businessDate: TODAY,
      }),
    ];
    await insertOrder(owner.tenantId);

    const setAside = new Set<string>();
    for (const url of [
      '/api/orders?view=open',
      '/api/orders?view=done',
      '/api/orders?view=day',
      '/api/orders/outage-snapshot',
    ]) {
      const res = await getUrl(url, owner.cookie);
      expect(res.statusCode, url).toBe(200);
      for (const item of IncompleteListSchema.parse(res.json()).incomplete) setAside.add(item.id);
    }
    const summary = DaySummaryResponseSchema.parse((await get(owner.cookie)).json());

    for (const id of broken) expect(setAside).toContain(id);
    expect(new Set(checkedOrders(summary.incomplete).map((item) => item.id))).toEqual(setAside);
  });

  it('two tenants: A is never told about an incompletely saved order of B', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ofA = await insertBrokenDelivery(migrator, ownerA.tenantId, { businessDate: TODAY });
    const ofB = await insertBrokenDelivery(migrator, ownerB.tenantId, { businessDate: TODAY });
    await insertBrokenDelivery(migrator, ownerB.tenantId, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    const ofTenantA = DaySummaryResponseSchema.parse((await get(ownerA.cookie)).json());
    const ofTenantB = DaySummaryResponseSchema.parse((await get(ownerB.cookie)).json());

    expect(checkedOrders(ofTenantA.incomplete).map((item) => item.id)).toEqual([ofA]);
    expect(checkedOrders(ofTenantB.incomplete).map((item) => item.id)).toContain(ofB);
    expect(checkedOrders(ofTenantB.incomplete).map((item) => item.id)).not.toContain(ofA);
  });

  it('two tenants: the counts of A never include orders of B', async () => {
    const ownerA = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: FIXED_NOW });
    await insertOrder(ownerA.tenantId);
    await insertOrder(ownerB.tenantId);
    await insertOrder(ownerB.tenantId);
    await insertOrder(ownerB.tenantId, 'cancelled');
    await insertOrder(ownerB.tenantId, 'handed_over');

    const ofA = DaySummaryResponseSchema.parse((await get(ownerA.cookie)).json());
    const ofB = DaySummaryResponseSchema.parse((await get(ownerB.cookie)).json());

    expect(ofA.counts).toEqual({ orders: 1, open: 1, cancelled: 0, ended_unpaid: 0 });
    expect(ofA.completed_total_cents).toBe(0);
    expect(ofB.counts).toEqual({ orders: 4, open: 2, cancelled: 1, ended_unpaid: 0 });
    expect(ofB.completed_total_cents).toBe(795);
  });
});
