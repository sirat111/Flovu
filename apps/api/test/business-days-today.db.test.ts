import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { DaySummaryResponseSchema } from '@fluvo/schemas';
import { connectMigrator, closeQuietly, type DbClient, runAsTenant } from '@fluvo/db/testing';
import { seedSignedInSession, unknownSessionCookie } from './helpers/auth-fixture.js';

// `GET /api/business-days/today`: Tageszahlen und Öffnungsstand der Inhaber-Übersicht (FA-16), Anzahlen und die
// Summe laut Bons als reine Anzeige (fluvo kassiert nicht, ADR 0033). Nur die Rolle `owner`; Tenant aus der Sitzung.
// Zwei-Tenant auf Routenebene: Die Zahlen von A enthalten nie Bestellungen von B. Erfundene Testdaten.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschäftstag 2026-10-06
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

  async function get(cookie: string) {
    const app = buildApp({ deps });
    try {
      return await app.inject({
        method: 'GET',
        url: '/api/business-days/today',
        headers: { cookie },
      });
    } finally {
      await app.close();
    }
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
