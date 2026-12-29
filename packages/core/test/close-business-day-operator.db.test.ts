import { closeBusinessDay, createOrder, reopenBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Der Betreiber schliesst keinen Tag ab und oeffnet keinen wieder, auch nicht im Kern (ADR 0082 Punkt 4). Seine Sitzung
// traegt im Betrieb die Rolle „Inhaber“ (ADR 0075); die Rolle allein haelt ihn also nicht auf. Seit Abschluss und
// Oeffnen im Inhaber-Protokoll stehen, weist ihn auch `appendOrderEvent` nicht mehr ab: Es bleibt der Kern, der am
// Akteur `operator:<uuid>` erkennt, wer handelt. Abgewiesen heisst: `forbidden`, nichts geschrieben.
//
// Gegen echtes PostgreSQL, nachgelesen mit `fluvo_app` unter dem Tenant. Erfundene Kennungen.

const SATURDAY = '2026-11-07';
const SAT_2200 = new Date('2026-11-07T21:00:00.000Z'); // 22:00 Europe/Berlin
const SAT_2230 = new Date('2026-11-07T21:30:00.000Z');
const OPERATOR_ACCOUNT = '0a11ce00-0000-4000-8000-000000000d01';
const OPERATOR = `operator:${OPERATOR_ACCOUNT}`;
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000d02';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000d03';

describe('the operator closes and reopens no business day, also in the core', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string) {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, ...item };
  }

  async function countOf(tenantId: string, query: string): Promise<number> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ n: string }>(query);
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  const closings = (tenantId: string) =>
    countOf(tenantId, 'select count(*)::text as n from business_day_closings');
  const reopenings = (tenantId: string) =>
    countOf(tenantId, 'select count(*)::text as n from business_day_reopenings');
  const dayEvents = (tenantId: string) =>
    countOf(
      tenantId,
      `select count(*)::text as n from order_events
        where type in ('business_day.closed', 'business_day.reopened')`,
    );

  const close = (tenantId: string, actor: string, closedBy: string) =>
    withTenant(tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: SATURDAY, role: 'owner', actor, closed_by: closedBy },
        fixedDeps(SAT_2200),
      ),
    );

  it('closing as the operator with the role of the owner is forbidden and writes nothing', async () => {
    const f = await seedFixture('Betreiber Abschluss');

    expect(await close(f.tenantId, OPERATOR, OPERATOR_ACCOUNT)).toEqual({
      ok: false,
      error: 'forbidden',
    });
    expect(await closings(f.tenantId)).toBe(0);
    expect(await dayEvents(f.tenantId)).toBe(0);
  });

  it('reopening as the operator with the role of the owner is forbidden, writes nothing and the day stays closed', async () => {
    const f = await seedFixture('Betreiber Oeffnen');
    const closed = await close(f.tenantId, `user:${OWNER_UUID}`, OWNER_UUID);
    if (!closed.ok) throw new Error('test setup: day was not closed');

    const result = await withTenant(f.tenantId, (tx) =>
      reopenBusinessDay(
        tx,
        {
          closing_id: closed.closing_id,
          reason: 'closed_by_mistake',
          role: 'owner',
          actor: OPERATOR,
          reopened_by: OPERATOR_ACCOUNT,
        },
        fixedDeps(SAT_2230),
      ),
    );

    expect(result).toEqual({ ok: false, error: 'forbidden' });
    expect(await reopenings(f.tenantId)).toBe(0);
    expect(await dayEvents(f.tenantId)).toBe(1);
    const order = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `operator-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        },
        fixedDeps(SAT_2230),
      ),
    );
    expect(order).toEqual({ ok: false, error: 'day_closed' });
  });
});
