// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen Anlage und
// Abschluss wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '2';

import { closeBusinessDay, closingLockKey, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Rennen zwischen Anlage und Tagesabschluss (Q50, ADR 0023): Beide nehmen die Sperre auf (Tenant,
// Geschaeftstag). Am Ende liegt nie eine Bestellung in einem abgeschlossenen Tag — entweder ist die Bestellung
// zuerst da und haelt den Tag offen, oder der Tag ist zu und die Anlage wird abgelehnt.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000921';
const OWNER_UUID = '0a11ce00-0000-4000-8000-000000000922';
const OWNER = `user:${OWNER_UUID}`;
const DAY = '2026-11-07';
const NOW = new Date('2026-11-07T19:00:00.000Z'); // Sa 20:00 Europe/Berlin
const deps = fixedDeps(NOW);

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('createOrder vs. closeBusinessDay — no order ever lands in a closed day', () => {
  let migrator: DbClient;
  // Zweite Eigentuemer-Verbindung nur zum Beobachten: `migrator` haelt im Sperr-Test eine offene Transaktion.
  let observer: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    observer = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(observer);
    await closeQuietly(migrator);
  });

  async function seedFixture(): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Rennen (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  // `tenantId` eigens: `withTenant` nimmt die Kennung auch in Grossbuchstaben an.
  const create = (f: Fixture, tenantId = f.tenantId): Promise<CreateOrderResult> =>
    withTenant(tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `race-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
        },
        deps,
      ),
    );

  async function ordersInDay(f: Fixture): Promise<number> {
    return runAsTenant(observer, f.tenantId, async () => {
      const res = await observer.query<{ n: string }>(
        `select count(*)::text as n from orders where business_date = $1::date`,
        [DAY],
      );
      return Number(res.rows[0]?.n ?? '0');
    });
  }

  async function dayIsClosed(f: Fixture): Promise<boolean> {
    return runAsTenant(observer, f.tenantId, async () => {
      const res = await observer.query(
        `select 1 from business_day_closings where business_date = $1::date`,
        [DAY],
      );
      return res.rows.length > 0;
    });
  }

  // Wartet eine Sitzung auf genau diese Sperre? Der 64-Bit-Schluessel steht in `pg_locks` in zwei Haelften.
  async function someoneWaitsFor(lockKey: string): Promise<boolean> {
    const res = await observer.query(
      `select 1 from pg_locks
        where locktype = 'advisory' and not granted
          and ((classid::bigint << 32) | objid::bigint) = hashtextextended($1, 0)`,
      [lockKey],
    );
    return res.rows.length > 0;
  }

  it('an order that arrives while the day is being closed waits for the closing and is then rejected', async () => {
    const f = await seedFixture();
    const lockKey = closingLockKey(f.tenantId, DAY);
    let settled = false;
    let pending: Promise<CreateOrderResult> | undefined;

    // Der Abschluss haelt die Sperre, ist aber noch nicht committet: Fuer die Anlage ist der Tag noch offen.
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [lockKey]);
      pending = create(f).finally(() => {
        settled = true;
      });
      // Bis die Anlage an der Sperre steht — oder ohne Sperre schon durchgelaufen ist.
      while (!settled && !(await someoneWaitsFor(lockKey))) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, $5)`,
        [randomUUID(), f.tenantId, DAY, OWNER_UUID, NOW],
      );
    });

    if (pending === undefined) throw new Error('test: createOrder was never started');
    expect(await pending).toEqual({ ok: false, error: 'day_closed' });
    expect(await dayIsClosed(f)).toBe(true);
    expect(await ordersInDay(f)).toBe(0);
  });

  it('waits for the same lock when the tenant id arrives in upper case', async () => {
    const f = await seedFixture();
    // Der Abschluss lief mit klein geschriebener Kennung, die Anlage kommt mit gross geschriebener.
    const lockKey = closingLockKey(f.tenantId, DAY);
    let settled = false;
    let pending: Promise<CreateOrderResult> | undefined;

    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [lockKey]);
      pending = create(f, f.tenantId.toUpperCase()).finally(() => {
        settled = true;
      });
      while (!settled && !(await someoneWaitsFor(lockKey))) {
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      await migrator.query(
        `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
         values ($1, $2, $3::date, $4, $5)`,
        [randomUUID(), f.tenantId, DAY, OWNER_UUID, NOW],
      );
    });

    if (pending === undefined) throw new Error('test: createOrder was never started');
    expect(await pending).toEqual({ ok: false, error: 'day_closed' });
    expect(await ordersInDay(f)).toBe(0);
  });

  it('two-tenant: while B is closing the same date, an order of A does not wait and goes in', async () => {
    const a = await seedFixture();
    const b = await seedFixture();

    // B haelt die Sperre seines Tages, der Abschluss ist noch nicht committet.
    const created = await runAsTenant(migrator, b.tenantId, async () => {
      await migrator.query(`select pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        closingLockKey(b.tenantId, DAY),
      ]);
      // Wartete die Anlage von A auf B, kaeme sie hier nie zurueck.
      const result = await create(a);
      expect(await someoneWaitsFor(closingLockKey(b.tenantId, DAY))).toBe(false);
      return result;
    });

    expect(created).toMatchObject({ ok: true, status: 'received' });
    expect(await ordersInDay(a)).toBe(1);
    expect(await ordersInDay(b)).toBe(0);
  });

  it('a concurrent create and close end serialized: exactly one of them wins', async () => {
    const f = await seedFixture();

    const [created, closed] = await Promise.all([
      create(f),
      withTenant(f.tenantId, (tx) =>
        closeBusinessDay(
          tx,
          { business_date: DAY, role: 'owner', actor: OWNER, closed_by: OWNER_UUID },
          deps,
        ),
      ),
    ]);

    if (created.ok) {
      // Die Bestellung war zuerst da: sie ist offen und haelt den Tag offen.
      expect(closed).toEqual({
        ok: false,
        error: 'day_not_closable',
        open_due_orders: [created.order_id],
      });
      expect(await dayIsClosed(f)).toBe(false);
      expect(await ordersInDay(f)).toBe(1);
    } else {
      // Der Abschluss war zuerst: die Anlage ist abgelehnt, nichts liegt im Tag.
      expect(created).toEqual({ ok: false, error: 'day_closed' });
      expect(closed).toMatchObject({ ok: true, changed: true });
      expect(await ordersInDay(f)).toBe(0);
    }
  });
});
