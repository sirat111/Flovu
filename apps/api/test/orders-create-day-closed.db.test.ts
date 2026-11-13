import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  countOrders,
  seedMenuTree,
  seedOrderableItem,
} from '@fluvo/db/testing';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';
import { movableClock } from './helpers/clock.js';

// `POST /orders` in einen abgeschlossenen Geschaeftstag (Q50): 409 mit `day_closed`, nichts wird angelegt.
// Der Abschluss gilt je Restaurant.

// Sonntag 2026-11-08, 20:00 Europe/Berlin.
const NOW = new Date('2026-11-08T19:00:00.000Z');
const TODAY = '2026-11-08';

describe('POST /orders — into a closed business day', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function orderBodyFor(tenantId: string): Promise<Record<string, unknown>> {
    const tree = await seedMenuTree(migrator, tenantId);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId);
    return {
      order_type: 'takeaway',
      idempotency_key: `api-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
    };
  }

  it('answers 409 day_closed and creates nothing', async () => {
    const owner = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const annahme = await seedSignedInSession(migrator, {
      role: 'annahme',
      tenant: owner.tenant,
      now: NOW,
    });
    const body = await orderBodyFor(owner.tenantId);
    const app = buildApp({ deps: movableClock(NOW).deps });
    try {
      const closed = await app.inject({
        method: 'POST',
        url: '/api/business-days/close',
        headers: { cookie: owner.cookie },
        payload: { business_date: TODAY },
      });
      expect(closed.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: annahme.cookie },
        payload: body,
      });
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error: 'day_closed' });
      expect(await countOrders(migrator, owner.tenantId)).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('two-tenant: B closing its day leaves the orders of A untouched (201)', async () => {
    const ownerB = await seedSignedInSession(migrator, { role: 'owner', now: NOW });
    const annahmeA: SessionFixture = await seedSignedInSession(migrator, {
      role: 'annahme',
      now: NOW,
    });
    const body = await orderBodyFor(annahmeA.tenantId);
    const app = buildApp({ deps: movableClock(NOW).deps });
    try {
      const closedB = await app.inject({
        method: 'POST',
        url: '/api/business-days/close',
        headers: { cookie: ownerB.cookie },
        payload: { business_date: TODAY },
      });
      expect(closedB.statusCode).toBe(200);

      const res = await app.inject({
        method: 'POST',
        url: '/api/orders',
        headers: { cookie: annahmeA.cookie },
        payload: body,
      });
      expect(res.statusCode).toBe(201);
      expect(await countOrders(migrator, annahmeA.tenantId)).toBe(1);
      expect(await countOrders(migrator, ownerB.tenantId)).toBe(0);
    } finally {
      await app.close();
    }
  });
});
