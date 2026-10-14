// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt (Muster
// advance-order-concurrency.db.test.ts) — sonst liefen die beiden withTenant-Transaktionen seriell.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import {
  beginShift,
  confirmSettlement,
  createOrder,
  recordCollection,
  settleShift,
} from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult, SettleShiftResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Review 4: Zwei gleichzeitige `confirmSettlement` auf DENSELBEN Abschluss duerfen GENAU eine
// Bestaetigung und genau ein Ereignis erzeugen. Der Verlierer der Unique-Kollision (23505 auf
// `cash_settlement_confirmations_tenant_settlement_uq`) wird im SAVEPOINT gefangen und liefert — bei
// gleichen Werten — `changed:false` (Muster appendOrderEvent.findExisting). Nebenlaeufigkeit ist
// zeitabhaengig; flackert der Test, bitte als Luecke melden statt die Erwartung aufzuweichen.

const FIXED_NOW = new Date('2026-10-08T19:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const OWNER_UUID = '0a11ce00-0000-4000-8000-0000000000e1';
const OWNER = `user:${OWNER_UUID}`;
const ANNAHME = 'user:0a11ce00-0000-4000-8000-0000000000e2';

describe('confirmSettlement under concurrency — exactly one confirmation wins', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    const tenant = await seedTenant(migrator);
    tenantId = tenant.id;
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 2200,
    }));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two parallel confirmations yield one row, one event and a consistent result', async () => {
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: ANNAHME }, deps),
    );
    if (!shift.ok) throw new Error('setup beginShift failed');
    const order = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `cc-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!order.ok) throw new Error('setup createOrder failed');
    const coll = await withTenant(tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: order.order_id,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!coll.ok) throw new Error('setup recordCollection failed');
    const settled = await withTenant<SettleShiftResult>(tenantId, (tx) =>
      settleShift(
        tx,
        {
          shift_id: shift.shift_id,
          reported_cash_cents: 2200,
          reported_by: userId,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!settled.ok) throw new Error('setup settleShift failed');

    const confirm = () =>
      withTenant(tenantId, (tx) =>
        confirmSettlement(
          tx,
          {
            settlement_id: settled.settlement_id,
            role: 'owner',
            actor: OWNER,
            confirmed_by: OWNER_UUID,
          },
          deps,
        ),
      );
    const both = await Promise.all([confirm(), confirm()]);

    // Beide melden Erfolg (gleiche Werte), aber genau einer hat tatsaechlich geschrieben.
    const changedCount = both.filter(
      (r) => typeof r === 'object' && r !== null && 'changed' in r && r.changed === true,
    ).length;
    expect(changedCount).toBe(1);
    expect(both.every((r) => r.ok)).toBe(true);

    const rows = await runAsTenant(migrator, tenantId, async () => {
      const confirmations = await migrator.query<{ n: string }>(
        `select count(*)::text as n from cash_settlement_confirmations where settlement_id = $1`,
        [settled.settlement_id],
      );
      const events = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = 'counter.settlement_confirmed'`,
      );
      return {
        confirmations: Number(confirmations.rows[0]?.n ?? '0'),
        events: Number(events.rows[0]?.n ?? '0'),
      };
    });
    expect(rows.confirmations).toBe(1);
    expect(rows.events).toBe(1);
  });
});
