// Pool-Groesse >= 2 ERZWINGEN, BEVOR das erste withTenant den (lazy) Pool erzeugt (Muster
// advance-order-concurrency.db.test.ts) — sonst liefen die beiden withTenant-Transaktionen seriell und
// das Rennen zwischen Kassierung und Abschluss waere nie belastet.
process.env['FLUVO_PG_POOL_MAX'] = '2';

import { beginShift, createOrder, recordCollection, settleShift } from '@fluvo/core';
import type { BeginShiftResult, CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant } from '../../db/test/helpers/seed.js';

// AP-024, Review P2-1 (TOCTOU): `recordCollection` und `settleShift` laufen gleichzeitig auf derselben
// Schicht. Beide sperren die Schichtzeile (`for update`); daher gilt immer: ENTWEDER landet die neue
// Kassierung im Soll (sie committete vor dem Abschluss), ODER sie wird mit `no_active_shift` abgelehnt
// (der Abschluss schloss die Schicht zuerst). NIE „Kassierung existiert, fehlt aber im Soll". Zeitabhaengig
// — flackert er, bitte als Luecke melden statt die Erwartung aufzuweichen.

const FIXED_NOW = new Date('2026-10-08T18:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const M1 = 'user:0a11ce00-0000-4000-8000-0000000000f1';

describe('recordCollection vs. settleShift — no collection outside the soll', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    const tenant = await seedTenant(migrator);
    tenantId = tenant.id;
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  async function makeOrder(): Promise<string> {
    const res = await withTenant<CreateOrderResult>(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: M1,
          idempotency_key: `rcc-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!res.ok) throw new Error('setup createOrder failed');
    return res.order_id;
  }

  it('a concurrent collection and settlement never leave a collection out of the soll', async () => {
    const userId = randomUUID();
    const shift = await withTenant<BeginShiftResult>(tenantId, (tx) =>
      beginShift(tx, { user_id: userId, device_id: null, actor: M1 }, deps),
    );
    if (!shift.ok) throw new Error('setup beginShift failed');
    // Eine bereits committete Kassierung (2200) — fester Grundstock im Soll.
    const first = await makeOrder();
    const firstColl = await withTenant(tenantId, (tx) =>
      recordCollection(
        tx,
        {
          order_id: first,
          shift_id: shift.shift_id,
          collected_by: userId,
          cash_cents: 2200,
          voucher_cents: 0,
          actor: M1,
        },
        deps,
      ),
    );
    if (!firstColl.ok) throw new Error('setup recordCollection failed');

    // Das Rennen: eine zweite Kassierung (500) GLEICHZEITIG mit dem Abschluss derselben Schicht.
    const racer = await makeOrder();
    const [collRes] = await Promise.all([
      withTenant(tenantId, (tx) =>
        recordCollection(
          tx,
          {
            order_id: racer,
            shift_id: shift.shift_id,
            collected_by: userId,
            cash_cents: 500,
            voucher_cents: 0,
            actor: M1,
          },
          deps,
        ),
      ),
      withTenant(tenantId, (tx) =>
        settleShift(
          tx,
          {
            shift_id: shift.shift_id,
            reported_cash_cents: 0,
            comment: 'Rennen-Beleg (erfunden)',
            reported_by: userId,
            actor: M1,
          },
          deps,
        ),
      ),
    ]);

    const state = await runAsTenant(migrator, tenantId, async () => {
      const coll = await migrator.query<{ n: string }>(
        `select count(*)::text as n from order_collections where order_id = $1`,
        [racer],
      );
      const soll = await migrator.query<{ expected_cash_cents: string }>(
        `select expected_cash_cents from cash_settlements where shift_id = $1`,
        [shift.shift_id],
      );
      return {
        racerCollected: Number(coll.rows[0]?.n ?? '0') > 0,
        expectedCash: Number(soll.rows[0]?.expected_cash_cents ?? '0'),
      };
    });

    if (collRes.ok) {
      // Kassierung committete vor dem Abschluss → sie MUSS im Soll stehen (2200 + 500).
      expect(state.racerCollected).toBe(true);
      expect(state.expectedCash).toBe(2700);
    } else {
      // Abschluss war zuerst → Kassierung abgelehnt, fehlt im System, Soll ohne sie.
      expect(collRes).toEqual({ ok: false, error: 'no_active_shift' });
      expect(state.racerCollected).toBe(false);
      expect(state.expectedCash).toBe(2200);
    }
    // Die verbotene Kombination darf NIE auftreten.
    expect(state.racerCollected && state.expectedCash === 2200).toBe(false);
  });
});
