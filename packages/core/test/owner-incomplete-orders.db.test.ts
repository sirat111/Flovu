import { sql, withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import type { IncompleteOrderListItem, IncompleteSourceName } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  readOwnerIncompleteOrders,
  type IncompleteSource,
} from '../src/owner-incomplete-orders.js';

// Unvollständig gespeicherte Bestellungen für den Inhaber (ADR 0041, Ergänzung 2026-11-10): Eine gekürzte Quelle
// wird genannt; eine nicht lesbare Quelle wird als ungeprüft genannt, das Ergebnis der übrigen bleibt, und die übrige
// Seite läuft weiter. Mit der Laufzeitrolle über `withTenant`; die Quellen sind hier ersetzt, damit Kürzung und
// Fehler gezielt eintreten. Erfundene Testdaten.

function item(orderNumber: string): IncompleteOrderListItem {
  return {
    id: randomUUID(),
    order_number: orderNumber,
    business_date: '2026-10-06',
    problem: 'invalid_list_row',
  };
}

function sourceOf(
  name: IncompleteSourceName,
  items: readonly IncompleteOrderListItem[],
  truncated = false,
): IncompleteSource {
  return { name, read: () => Promise.resolve({ incomplete: items, truncated }) };
}

// Eine Quelle, deren Abfrage in der Datenbank scheitert.
function failingSource(name: IncompleteSourceName): IncompleteSource {
  return {
    name,
    read: async (tx) => {
      await tx.execute(sql`select 1 / 0`);
      return { incomplete: [], truncated: false };
    },
  };
}

describe('readOwnerIncompleteOrders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('says that more may be affected when a source was cut at its limit', async () => {
    const tenant = await seedTenant(migrator);
    const result = await withTenant(tenant.id, (tx) =>
      readOwnerIncompleteOrders(
        tx,
        [sourceOf('open_list', [item('0001')]), sourceOf('day_list', [], true)],
        () => true,
        vi.fn(),
      ),
    );

    expect(result).toMatchObject({ truncated: true, unchecked: [] });
  });

  it('names each order once, the first problem wins', async () => {
    const tenant = await seedTenant(migrator);
    const first = item('0002');
    const result = await withTenant(tenant.id, (tx) =>
      readOwnerIncompleteOrders(
        tx,
        [
          sourceOf('open_list', [first]),
          sourceOf('day_list', [{ ...first, problem: 'delivery_without_address' }]),
        ],
        () => true,
        vi.fn(),
      ),
    );

    expect(result).toEqual({
      orders: [{ ...first, open: false }],
      truncated: false,
      unchecked: [],
    });
  });

  it('keeps what the readable sources found, names only the failed source, and the transaction stays usable', async () => {
    const tenant = await seedTenant(migrator);
    const found = item('0003');
    const onUnreadable = vi.fn();

    const { result, afterwards } = await withTenant(tenant.id, async (tx) => {
      const read = await readOwnerIncompleteOrders(
        tx,
        [sourceOf('open_list', [found]), failingSource('day_list'), sourceOf('outage_stand', [])],
        () => true,
        onUnreadable,
      );
      const after = await tx.execute<{ one: number }>(sql`select 1 as one`);
      return { result: read, afterwards: after.rows[0]?.one };
    });

    expect(result).toEqual({
      orders: [{ ...found, open: false }],
      truncated: false,
      unchecked: ['day_list'],
    });
    expect(onUnreadable).toHaveBeenCalledTimes(1);
    expect(onUnreadable).toHaveBeenCalledWith('day_list', expect.anything());
    expect(afterwards).toBe(1);
  });

  it('lets the failure through when nobody listens, so it never disappears silently', async () => {
    const tenant = await seedTenant(migrator);

    await expect(
      withTenant(tenant.id, (tx) =>
        readOwnerIncompleteOrders(tx, [failingSource('open_list')], () => true),
      ),
    ).rejects.toThrow();
  });
});
