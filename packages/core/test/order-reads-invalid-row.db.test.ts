import { readTodayOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { DoneOrdersResponseSchema, OpenOrdersResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Decision D fuer die Uebersicht wie fuer die Tagesliste: Eine Zeile, die die Listenform verletzt oder
// deren Zustand dem Protokoll widerspricht, kippt die Liste nicht (das waere ein 500 fuer alle), sondern
// steht personenfrei in `incomplete`; die anderen Bestellungen bleiben sichtbar und die Antwort haelt
// das Lese-Schema. Die Zeilen legt die Eigentuemer-Rolle roh an; im Betrieb entstehen sie so nicht.

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Europe/Berlin, Geschaeftstag 2026-10-06
const TODAY = '2026-10-06';
const WITHIN_TODAY = '2026-10-06T09:00:00.000Z';

interface OrderSpec {
  readonly status: 'received' | 'handed_over' | 'cancelled';
  readonly createdAt: string;
  readonly orderNumber?: string;
  readonly name: string;
  readonly endedAt?: string;
}

describe('readTodayOrders — a row that violates the list form does not take down the list', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function freshTenant(label: string): Promise<SeededTenant> {
    return seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  }

  async function insertOrder(tenantId: string, spec: OrderSpec): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, 'pickup', $4, $5::date, 'manual', 795, 795, $6::timestamptz)`,
        [id, tenantId, spec.orderNumber ?? id, spec.status, TODAY, spec.createdAt],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name)
         values ($1, $2, $3)`,
        [id, tenantId, spec.name],
      );
      if (spec.endedAt !== undefined) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, 1, $2, 'order.handed_over', '{"to":"handed_over"}'::jsonb, 'user:test',
                   $3::timestamptz)`,
          [tenantId, id, spec.endedAt],
        );
      }
    });
    return id;
  }

  it('open overview: an empty contact name lands in incomplete as invalid_list_row; the other orders stay', async () => {
    const t = await freshTenant('open-invalid-row');
    const intact = await insertOrder(t.id, {
      status: 'received',
      createdAt: '2026-10-06T08:00:00.000Z',
      name: 'Testkunde (erfunden)',
    });
    // Leerer Name: die Listenform verlangt einen nicht-leeren Namen oder null.
    const emptyName = await insertOrder(t.id, {
      status: 'received',
      createdAt: '2026-10-06T08:10:00.000Z',
      name: '',
    });

    const page = await withTenant(t.id, (tx) => readTodayOrders(tx, 'open', NOW));
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    expect(page.incomplete).toEqual([
      { id: emptyName, order_number: emptyName, business_date: TODAY, problem: 'invalid_list_row' },
    ]);
    expect(OpenOrdersResponseSchema.safeParse(page).success).toBe(true);
  });

  it('done overview: an empty contact name lands in incomplete as invalid_list_row; the other orders stay', async () => {
    const t = await freshTenant('done-invalid-row');
    const intact = await insertOrder(t.id, {
      status: 'handed_over',
      createdAt: '2026-10-06T08:00:00.000Z',
      name: 'Testkunde (erfunden)',
      endedAt: WITHIN_TODAY,
    });
    const emptyName = await insertOrder(t.id, {
      status: 'handed_over',
      createdAt: '2026-10-06T08:10:00.000Z',
      name: '',
      endedAt: WITHIN_TODAY,
    });

    const page = await withTenant(t.id, (tx) => readTodayOrders(tx, 'done', NOW));
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    expect(page.incomplete).toEqual([
      { id: emptyName, order_number: emptyName, business_date: TODAY, problem: 'invalid_list_row' },
    ]);
    expect(DoneOrdersResponseSchema.safeParse(page).success).toBe(true);
  });

  it('done overview: an open order with an end event of today is marked open_with_end_event; the other orders stay', async () => {
    const t = await freshTenant('done-open-with-end');
    const intact = await insertOrder(t.id, {
      status: 'handed_over',
      createdAt: '2026-10-06T08:00:00.000Z',
      name: 'Testkunde (erfunden)',
      endedAt: WITHIN_TODAY,
    });
    // Zustand offen, im Protokoll aber uebergeben: Widerspruch.
    const openWithEnd = await insertOrder(t.id, {
      status: 'received',
      createdAt: '2026-10-06T08:10:00.000Z',
      name: 'Testkunde Widerspruch (erfunden)',
      endedAt: WITHIN_TODAY,
    });

    const page = await withTenant(t.id, (tx) => readTodayOrders(tx, 'done', NOW));
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    expect(page.incomplete).toEqual([
      {
        id: openWithEnd,
        order_number: openWithEnd,
        business_date: TODAY,
        problem: 'open_with_end_event',
      },
    ]);
    expect(DoneOrdersResponseSchema.safeParse(page).success).toBe(true);
  });

  // Auch der personenfreie Ersatzeintrag muss seine Form halten. Haelt er sie nicht, ist das eine
  // verletzte DB-Invariante: laut werfen, mit Bestell-ID und Feldpfad, ohne Werte — wie die Tagesliste.
  it('open overview: an order whose replacement entry is itself invalid (empty order number) fails loudly without values', async () => {
    const t = await freshTenant('open-empty-number');
    const id = await insertOrder(t.id, {
      status: 'received',
      createdAt: '2026-10-06T08:00:00.000Z',
      orderNumber: '',
      name: 'Testkunde Leernummer (erfunden)',
    });
    const failure = withTenant(t.id, (tx) => readTodayOrders(tx, 'open', NOW));
    await expect(failure).rejects.toThrow(id);
    await expect(failure).rejects.toThrow('order_number');
    await expect(failure).rejects.not.toThrow('Leernummer');
  });

  it('done overview: an order whose replacement entry is itself invalid (empty order number) fails loudly without values', async () => {
    const t = await freshTenant('done-empty-number');
    const id = await insertOrder(t.id, {
      status: 'handed_over',
      createdAt: '2026-10-06T08:00:00.000Z',
      orderNumber: '',
      name: 'Testkunde Leernummer (erfunden)',
      endedAt: WITHIN_TODAY,
    });
    const failure = withTenant(t.id, (tx) => readTodayOrders(tx, 'done', NOW));
    await expect(failure).rejects.toThrow(id);
    await expect(failure).rejects.toThrow('order_number');
    await expect(failure).rejects.not.toThrow('Leernummer');
  });

  it('done overview: an end state without end event and an empty order number fails loudly without values', async () => {
    const t = await freshTenant('done-no-event-empty-number');
    const id = await insertOrder(t.id, {
      status: 'cancelled',
      createdAt: '2026-10-06T08:00:00.000Z',
      orderNumber: '',
      name: 'Testkunde Leernummer (erfunden)',
    });
    const failure = withTenant(t.id, (tx) => readTodayOrders(tx, 'done', NOW));
    await expect(failure).rejects.toThrow(id);
    await expect(failure).rejects.toThrow('order_number');
    await expect(failure).rejects.not.toThrow('Leernummer');
  });

  it('reports the cause of an invalid_list_row as field path and code only, in both overview lists', async () => {
    const t = await freshTenant('overview-row-issues');
    const openEmpty = await insertOrder(t.id, {
      status: 'received',
      createdAt: '2026-10-06T08:00:00.000Z',
      name: '',
    });
    const doneEmpty = await insertOrder(t.id, {
      status: 'handed_over',
      createdAt: '2026-10-06T08:10:00.000Z',
      name: '',
      endedAt: WITHIN_TODAY,
    });
    const seen: { id: string; issues: readonly { path: string; code: string }[] }[] = [];
    const onInvalidRow = (id: string, issues: readonly { path: string; code: string }[]) =>
      seen.push({ id, issues });

    await withTenant(t.id, (tx) => readTodayOrders(tx, 'open', NOW, 500, { onInvalidRow }));
    await withTenant(t.id, (tx) => readTodayOrders(tx, 'done', NOW, 500, { onInvalidRow }));
    expect(seen).toEqual([
      { id: openEmpty, issues: [{ path: 'contact_name', code: 'too_small' }] },
      { id: doneEmpty, issues: [{ path: 'contact_name', code: 'too_small' }] },
    ]);
  });
});
