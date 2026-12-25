import { randomUUID } from 'node:crypto';
import {
  acknowledgeOrder,
  cancelOrder,
  createOrder,
  readOrderHistory,
  readOrderHistoryWithActors,
  readOwnerLog,
  readOwnerOrder,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import {
  OwnerLogOperatorStepSchema,
  OwnerLogResponseSchema,
  OwnerOrderViewSchema,
  ownerLogTypesOf,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { createReceivedOrder } from './helpers/received-order.js';

// Bestellungen im Protokoll des Inhabers: Storno (Grund, Person), Aenderung, „nicht abgeholt“ (ohne Uebergabe
// beendet) und ein Gesamtpreis von Hand; nie quittiert, geliefert, uebergeben, eine Notiz oder eine gewoehnliche
// Anlage. Je Zeile die Bestellung nur mit ID und Nummer, nie Kundendaten, Betraege oder Freitext. Dazu die
// Lese-Ansicht einer Bestellung: Detail und Verlauf wie in der Annahme, je Schritt die Person (ADR 0052). Zwei-Tenant:
// A sieht B nie. Die Bestell-Ereignisse legt die Eigentuemer-Rolle roh unter Tenant-Kontext an, damit Zeit, Folge,
// Akteur und Payload genau festliegen. Erfundene Testdaten.

const CONTACT_NAME = 'Protokoll Kundin (erfunden)';
const CONTACT_PHONE = '+49 30 23125 418';
const END_NOTE = 'Kundin wollte doch nicht (erfunden)';

const at = (minute: number) => new Date(Date.UTC(2026, 9, 16, 17, minute, 0)).toISOString();

interface Fixture {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly annahmeId: string;
  readonly itemId: string;
}

interface OrderEvent {
  readonly seq: number;
  readonly type: string;
  readonly actor: string;
  readonly minute: number;
  readonly payload?: Record<string, unknown>;
}

describe('readOwnerLog with orders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Sven (erfunden)',
    });
    const annahmeId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana (erfunden)',
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Cola 0,33 l (erfunden)',
    });
    return { tenantId: tenant.id, ownerId, annahmeId, itemId: item.itemId };
  }

  // Eine Bestellung mit Nummer, Kundendaten und Storno-Notiz und ihren Ereignissen.
  async function order(f: Fixture, number: string, events: readonly OrderEvent[]): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', '2026-10-16'::date, 'manual', 2550, 2550)`,
        [id, f.tenantId, number],
      );
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, contact_phone, end_reason_note)
         values ($1, $2, $3, $4, $5)`,
        [id, f.tenantId, CONTACT_NAME, CONTACT_PHONE, END_NOTE],
      );
      for (const e of events) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [f.tenantId, e.seq, id, e.type, JSON.stringify(e.payload ?? {}), e.actor, at(e.minute)],
        );
      }
    });
    return id;
  }

  it('reads cancellation, change, not collected and the price set by hand, with person and number', async () => {
    const f = await fixture('Bestellungen');
    const jana = `user:${f.annahmeId}`;
    const sven = `user:${f.ownerId}`;
    const cancelled = await order(f, '0412', [
      { seq: 1, type: 'order.created', actor: jana, minute: 1, payload: { total_cents: 2550 } },
      { seq: 2, type: 'order.acknowledged', actor: jana, minute: 2 },
      { seq: 3, type: 'order.note_changed', actor: jana, minute: 3 },
      {
        seq: 4,
        type: 'order.cancelled',
        actor: jana,
        minute: 10,
        payload: { reason_code: 'kunde_abgesagt', from: 'received', to: 'cancelled' },
      },
    ]);
    const amended = await order(f, '0398', [
      { seq: 1, type: 'order.created', actor: 'voice', minute: 4, payload: { channel: 'voice' } },
      {
        seq: 2,
        type: 'order.amended',
        actor: jana,
        minute: 9,
        payload: {
          from_revision: 1,
          to_revision: 2,
          from_total_cents: 4000,
          to_total_cents: 2550,
          manual_total_cleared: true,
        },
      },
      { seq: 3, type: 'order.handed_over', actor: jana, minute: 11 },
    ]);
    const unpaid = await order(f, '0377', [
      { seq: 1, type: 'order.created', actor: 'voice', minute: 5 },
      {
        seq: 2,
        type: 'order.ended_unpaid',
        actor: sven,
        minute: 8,
        payload: { reason_code: 'nicht_abgeholt' },
      },
    ]);
    const manual = await order(f, '0371', [
      {
        seq: 1,
        type: 'order.created',
        actor: jana,
        minute: 7,
        payload: { total_cents: 4000, manual_total: true, computed_total_cents: 4200 },
      },
      { seq: 2, type: 'order.delivered', actor: jana, minute: 12 },
    ]);

    const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

    expect(OwnerLogResponseSchema.safeParse(read.page).success).toBe(true);
    expect(read.brokenEventIds).toEqual([]);
    const janaActor = { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' };
    const svenActor = { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' };
    expect(read.page.entries.map(({ id: _id, ...rest }) => rest)).toEqual([
      {
        at: at(10),
        area: 'orders',
        actor: janaActor,
        warning_confirmed: false,
        change: {
          type: 'order.cancelled',
          order: { id: cancelled, number: '0412' },
          reason: 'kunde_abgesagt',
        },
      },
      {
        at: at(9),
        area: 'orders',
        actor: janaActor,
        warning_confirmed: false,
        change: {
          type: 'order.amended',
          order: { id: amended, number: '0398' },
          revision: 2,
          manual_total_cleared: true,
          combos: [],
        },
      },
      {
        at: at(8),
        area: 'orders',
        actor: svenActor,
        warning_confirmed: false,
        change: {
          type: 'order.ended_unpaid',
          order: { id: unpaid, number: '0377' },
          reason: 'nicht_abgeholt',
        },
      },
      {
        at: at(7),
        area: 'orders',
        actor: janaActor,
        warning_confirmed: false,
        change: {
          type: 'order.created',
          order: { id: manual, number: '0371' },
          manual_total: true,
          combos: [],
        },
      },
    ]);
    // Die Zeilen oben sind vollstaendig verglichen: kein Feld fuer Betrag oder Kundendaten. Dazu die Texte selbst;
    // Ziffernfolgen nicht, die koennten zufaellig in einer UUID stehen.
    const text = JSON.stringify(read.page);
    for (const forbidden of [CONTACT_NAME, CONTACT_PHONE, END_NOTE]) {
      expect(text).not.toContain(forbidden);
    }
    expect(text).not.toMatch(/"(\w*_cents|total|contact_\w+|note)"\s*:/);
  });

  it('filters the orders area and by the role of the person, between the maintenance changes', async () => {
    const f = await fixture('Bereich');
    const jana = `user:${f.annahmeId}`;
    const sven = `user:${f.ownerId}`;
    await order(f, '0101', [
      { seq: 1, type: 'order.created', actor: jana, minute: 1 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: jana,
        minute: 3,
        payload: { reason_code: 'fehleingabe' },
      },
    ]);
    await order(f, '0102', [
      { seq: 1, type: 'order.created', actor: sven, minute: 1 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: sven,
        minute: 5,
        payload: { reason_code: 'reklamation' },
      },
    ]);
    await seedOrderEvent(migrator, f.tenantId, {
      orderId: null,
      type: 'menu_item.archived',
      actor: jana,
      payload: { item_id: f.itemId },
      occurredAt: at(4),
    });

    const types = async (input: Parameters<typeof readOwnerLog>[1]) =>
      (await withTenant(f.tenantId, (tx) => readOwnerLog(tx, input))).page.entries.map((e) =>
        e.change.type === 'order.cancelled'
          ? `${e.change.type}:${e.change.order.number ?? ''}`
          : e.change.type,
      );

    expect(await types({ limit: 50 })).toEqual([
      'order.cancelled:0102',
      'menu_item.archived',
      'order.cancelled:0101',
    ]);
    expect(await types({ area: 'orders', limit: 50 })).toEqual([
      'order.cancelled:0102',
      'order.cancelled:0101',
    ]);
    expect(await types({ area: 'menu', limit: 50 })).toEqual(['menu_item.archived']);
    expect(await types({ role: 'annahme', limit: 50 })).toEqual([
      'menu_item.archived',
      'order.cancelled:0101',
    ]);
    expect(await types({ area: 'orders', role: 'annahme', limit: 50 })).toEqual([
      'order.cancelled:0101',
    ]);
  });

  it('pages backwards across order and maintenance changes without gaps or repeats', async () => {
    const f = await fixture('Blaettern');
    const jana = `user:${f.annahmeId}`;
    const seen: string[] = [];
    const expected: string[] = [];
    for (const minute of [1, 3, 5]) {
      await order(f, `02${minute}`, [
        { seq: 1, type: 'order.created', actor: jana, minute },
        {
          seq: 2,
          type: 'order.cancelled',
          actor: jana,
          minute,
          payload: { reason_code: 'kunde_abgesagt' },
        },
      ]);
      expected.push(`order.cancelled@${minute}`);
      await seedOrderEvent(migrator, f.tenantId, {
        orderId: null,
        type: 'menu_item.archived',
        actor: jana,
        payload: { item_id: f.itemId },
        occurredAt: at(minute + 1),
      });
      expected.push(`menu_item.archived@${minute + 1}`);
    }

    let before: { at: string; id: string } | undefined;
    for (let page = 0; page < 10; page += 1) {
      const read = await withTenant(f.tenantId, (tx) =>
        readOwnerLog(tx, { limit: 2, ...(before === undefined ? {} : { before }) }),
      );
      for (const e of read.page.entries) {
        seen.push(`${e.change.type}@${new Date(e.at).getUTCMinutes()}`);
      }
      if (read.page.next === null) break;
      before = read.page.next;
    }
    expect(seen).toEqual(expected.reverse());
  });

  it('drops an order event whose reason is outside the fixed lists alone and reports only its id', async () => {
    const f = await fixture('Kaputt');
    const jana = `user:${f.annahmeId}`;
    await order(f, '0301', [
      { seq: 1, type: 'order.created', actor: jana, minute: 1 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: jana,
        minute: 2,
        payload: { reason_code: `tenant_end_reason:${randomUUID()}` },
      },
    ]);
    await order(f, '0302', [
      { seq: 1, type: 'order.created', actor: jana, minute: 3 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: jana,
        minute: 4,
        payload: { reason_code: 'fehleingabe' },
      },
    ]);
    const broken = await runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `select id from order_events
          where tenant_id = $1 and payload ->> 'reason_code' like 'tenant_end_reason:%'`,
        [f.tenantId],
      );
      return res.rows.map((r) => r.id);
    });

    const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(read.page.entries.map((e) => e.change)).toEqual([
      expect.objectContaining({ type: 'order.cancelled', reason: 'fehleingabe' }),
    ]);
    expect(read.brokenEventIds).toEqual(broken);
  });

  it('two-tenant: A never sees the orders of B', async () => {
    const a = await fixture('A');
    const b = await fixture('B');
    const ownA = await order(a, '0501', [
      { seq: 1, type: 'order.created', actor: `user:${a.annahmeId}`, minute: 1 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: `user:${a.annahmeId}`,
        minute: 2,
        payload: { reason_code: 'kunde_abgesagt' },
      },
    ]);
    const foreign = await order(b, '0599', [
      { seq: 1, type: 'order.created', actor: `user:${b.annahmeId}`, minute: 3 },
      {
        seq: 2,
        type: 'order.cancelled',
        actor: `user:${a.annahmeId}`,
        minute: 4,
        payload: { reason_code: 'fehleingabe' },
      },
    ]);

    const asA = await withTenant(a.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'orders', limit: 50 }),
    );
    expect(asA.page.entries.map((e) => e.change)).toEqual([
      { type: 'order.cancelled', order: { id: ownA, number: '0501' }, reason: 'kunde_abgesagt' },
    ]);
    expect(JSON.stringify(asA.page)).not.toContain(foreign);

    // Ein Akteur aus A in einem Ereignis von B bekommt in B keinen Namen.
    const asB = await withTenant(b.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'orders', limit: 50 }),
    );
    expect(asB.page.entries).toHaveLength(1);
    expect(asB.page.entries[0]?.actor).toEqual({ kind: 'staff', name: null, role: null });
    expect(JSON.stringify(asB.page)).not.toContain(ownA);
  });
});

describe('readOwnerOrder', () => {
  let migrator: DbClient;
  const deps = fixedDeps(TUESDAY_NOON_BERLIN);

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function setup(label: string) {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Sven (erfunden)',
    });
    const annahmeId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana (erfunden)',
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Pizza Salami (erfunden)',
    });
    return {
      tenantId: tenant.id,
      ownerId,
      annahmeId,
      itemId: item.itemId,
      variantId: item.variantId,
    };
  }

  it('shows the order as the annahme reads it; the history names a person only at a log event', async () => {
    const s = await setup('Ansicht');
    const orderId = await createReceivedOrder(
      {
        tenantId: s.tenantId,
        itemId: s.itemId,
        variantId: s.variantId,
        actor: `user:${s.annahmeId}`,
        keyPrefix: 'owner-order',
        quantity: 2,
      },
      deps,
    );
    const acknowledged = await withTenant(s.tenantId, (tx) =>
      acknowledgeOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: `user:${s.annahmeId}` },
        deps,
      ),
    );
    expect(acknowledged.ok).toBe(true);
    const cancelled = await withTenant(s.tenantId, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: orderId,
          role: 'owner',
          actor: `user:${s.ownerId}`,
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    expect(cancelled.ok).toBe(true);

    const result = await withTenant(s.tenantId, (tx) => readOwnerOrder(tx, orderId));
    if (!result.ok) throw new Error('expected the order');
    expect(OwnerOrderViewSchema.safeParse(result.view).success).toBe(true);
    expect(result.view.order.id).toBe(orderId);
    expect(result.view.order.status).toBe('cancelled');
    expect(result.view.order.reason_code).toBe('kunde_abgesagt');
    expect(result.view.order.positions).toHaveLength(1);
    expect(result.view.history.omitted).toBe(0);
    // Angelegt (ohne Preis von Hand) und quittiert nur mit der Rolle; der Storno mit Namen.
    expect(
      result.view.history.entries.map((e) => [e.step.type, e.step.reason_code, e.actor]),
    ).toEqual([
      ['order.created', null, { kind: 'staff', name: null, role: 'annahme' }],
      ['order.acknowledged', null, { kind: 'staff', name: null, role: 'annahme' }],
      [
        'order.cancelled',
        'kunde_abgesagt',
        { kind: 'staff', name: 'Sven (erfunden)', role: 'owner' },
      ],
    ]);
    expect(JSON.stringify(result.view)).not.toContain('Jana');
    expect(JSON.stringify(result.view)).not.toContain(s.annahmeId);
    expect(JSON.stringify(result.view)).not.toContain(s.ownerId);
  });

  it('two-tenant: a foreign, unknown or invalid id is not found', async () => {
    const a = await setup('A-Ansicht');
    const b = await setup('B-Ansicht');
    const foreign = await createReceivedOrder(
      {
        tenantId: b.tenantId,
        itemId: b.itemId,
        variantId: b.variantId,
        actor: `user:${b.annahmeId}`,
        keyPrefix: 'owner-order-b',
      },
      deps,
    );
    for (const id of [foreign, randomUUID(), 'not-a-uuid']) {
      const result = await withTenant(a.tenantId, (tx) => readOwnerOrder(tx, id));
      expect(result).toEqual({ ok: false, reason: 'not_found' });
    }
    const own = await withTenant(b.tenantId, (tx) => readOwnerOrder(tx, foreign));
    expect(own.ok).toBe(true);
  });

  it('names the person of a creation only when the total was set by hand', async () => {
    const s = await setup('Preis von Hand');
    const created = await withTenant(s.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: `user:${s.annahmeId}`,
          idempotency_key: `owner-order-manual-${randomUUID()}`,
          items: [{ item_id: s.itemId, variant_id: s.variantId, quantity: 1 }],
          manual_total_cents: 100,
        },
        deps,
      ),
    );
    if (!created.ok) throw new Error('expected the order');
    const history = await withTenant(s.tenantId, (tx) =>
      readOrderHistoryWithActors(tx, created.order_id),
    );
    if (!history.ok) throw new Error('expected the history');
    expect(history.history.map((e) => e.actor)).toEqual([
      { kind: 'staff', name: 'Jana (erfunden)', role: 'annahme' },
    ]);
  });

  it('two-tenant: a person of A in the history of B stays without name and role', async () => {
    const a = await setup('A-Verlauf');
    const b = await setup('B-Verlauf');
    const orderB = await createReceivedOrder(
      {
        tenantId: b.tenantId,
        itemId: b.itemId,
        variantId: b.variantId,
        actor: `user:${b.annahmeId}`,
        keyPrefix: 'owner-order-cross',
      },
      deps,
    );
    const cancelled = await withTenant(b.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderB, role: 'annahme', actor: `user:${a.annahmeId}`, reason: 'fehleingabe' },
        deps,
      ),
    );
    expect(cancelled.ok).toBe(true);
    const history = await withTenant(b.tenantId, (tx) => readOrderHistoryWithActors(tx, orderB));
    if (!history.ok) throw new Error('expected the history');
    expect(history.history.at(-1)?.actor).toEqual({ kind: 'staff', name: null, role: null });
    expect(JSON.stringify(history.history)).not.toContain('Jana');
  });
});

describe('order events of the owner log: query, index and schema agree', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Die Arten stehen woertlich in Abfrage und Teilindex (sonst nimmt der Planer den Index nicht); beide muessen
  // genau die Arten des Bereichs `orders` nennen.
  const typesIn = (text: string): string[] =>
    [...new Set(text.match(/order\.[a-z_]+/g) ?? [])].sort();

  // Die Schritte, die nur vom Betreiber ins Protokoll kommen, liest ein eigener Teil der Abfrage ueber seinen Teilindex.
  it('reads exactly the order types of the restaurant itself, the same the partial index covers', async () => {
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Abgleich (erfunden)' });
    const statements = await withTenant(tenant.id, async (tx) => {
      const recorded = recordStatements(tx);
      await readOwnerLog(recorded.tx, { area: 'orders', limit: 1 });
      return recorded.statements;
    });
    const query = statements.find((text) => text.includes('from order_events'));
    expect(query).toBeDefined();
    const operatorOnly: readonly string[] = OwnerLogOperatorStepSchema.options;
    const expected = ownerLogTypesOf('orders')
      .filter((type) => !operatorOnly.includes(type))
      .sort();
    expect(typesIn(query ?? '')).toEqual(expected);

    const index = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes where indexname = 'order_events_tenant_owner_log_idx'`,
    );
    expect(typesIn(index.rows[0]?.indexdef ?? '')).toEqual(expected);
  });
});

describe('names in the history for the owner', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenantWithJana(label: string) {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const janaId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana (erfunden)',
    });
    return { tenantId: tenant.id, jana: `user:${janaId}` };
  }

  // Bestellung mit genau diesen Ereignissen, roh als Eigentuemer, damit Art, Akteur und Payload festliegen.
  async function rawOrder(
    tenantId: string,
    events: readonly { type: string; actor: string; payload?: Record<string, unknown> }[],
  ): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, '0601', 'pickup', 'received', '2026-10-16'::date, 'manual', 0, 0)`,
        [id, tenantId],
      );
      for (const [index, e] of events.entries()) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [tenantId, index + 1, id, e.type, JSON.stringify(e.payload ?? {}), e.actor, at(index)],
        );
      }
    });
    return id;
  }

  it('names the person at change and end without handover, never at the other steps', async () => {
    const t = await tenantWithJana('Namen');
    const id = await rawOrder(t.tenantId, [
      { type: 'order.created', actor: t.jana, payload: { channel: 'manual' } },
      { type: 'order.note_changed', actor: t.jana },
      { type: 'order.time_changed', actor: t.jana },
      { type: 'order.amended', actor: t.jana, payload: { from_revision: 1, to_revision: 2 } },
      { type: 'order.delivered', actor: t.jana },
      { type: 'order.handed_over', actor: t.jana },
      { type: 'order.ended_unpaid', actor: t.jana, payload: { reason_code: 'nicht_abgeholt' } },
    ]);
    const history = await withTenant(t.tenantId, (tx) => readOrderHistoryWithActors(tx, id));
    if (!history.ok) throw new Error('expected the history');
    expect(history.history.map((e) => [e.step.type, e.actor.name, e.actor.role])).toEqual([
      ['order.created', null, 'annahme'],
      ['order.note_changed', null, 'annahme'],
      ['order.time_changed', null, 'annahme'],
      ['order.amended', 'Jana (erfunden)', 'annahme'],
      ['order.delivered', null, 'annahme'],
      ['order.handed_over', null, 'annahme'],
      ['order.ended_unpaid', 'Jana (erfunden)', 'annahme'],
    ]);

    // Der Verlauf der Annahme kennt keinen Namen.
    const annahme = await withTenant(t.tenantId, (tx) => readOrderHistory(tx, id));
    expect(JSON.stringify(annahme)).not.toContain('Jana');
  });

  it('withholds the name when the price set by hand cannot be read, and reports it', async () => {
    const t = await tenantWithJana('Merkmal kaputt');
    // `manual_total: true` ohne berechnete Summe: Der Schritt gilt als ohne Preis von Hand (gemeldet).
    const id = await rawOrder(t.tenantId, [
      { type: 'order.created', actor: t.jana, payload: { channel: 'manual', manual_total: true } },
    ]);
    const result = await withTenant(t.tenantId, (tx) => readOwnerOrder(tx, id));
    if (!result.ok) throw new Error('expected the order');
    expect(result.view.history.entries.map((e) => [e.step.type, e.actor])).toEqual([
      ['order.created', { kind: 'staff', name: null, role: 'annahme' }],
    ]);
    expect(result.degraded).toEqual([{ seq: 1, type: 'order.created', field: 'manual_total' }]);
    expect(OwnerOrderViewSchema.shape.history.safeParse(result.view.history).success).toBe(true);
  });

  it('a stored actor that is no user id breaks neither the history nor the log', async () => {
    const t = await tenantWithJana('Akteur kaputt');
    const id = await rawOrder(t.tenantId, [
      { type: 'order.created', actor: t.jana },
      { type: 'order.cancelled', actor: 'user:kaputt', payload: { reason_code: 'fehleingabe' } },
    ]);
    const history = await withTenant(t.tenantId, (tx) => readOrderHistoryWithActors(tx, id));
    if (!history.ok) throw new Error('expected the history');
    expect(history.history.map((e) => e.step.type)).toEqual(['order.created']);
    expect(history.skipped.map((e) => e.type)).toEqual(['order.cancelled']);

    const log = await withTenant(t.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(log.page.entries).toEqual([]);
    expect(log.brokenEventIds).toHaveLength(1);
  });
});
