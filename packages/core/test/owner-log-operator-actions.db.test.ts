import { randomUUID } from 'node:crypto';
import { readOwnerLog, type ReadOwnerLogInput } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  recordStatements,
  runAsTenant,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogOperatorStepSchema, OwnerLogResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Der Betreiber im Protokoll des Inhabers (ADR 0075 Punkt 4, Nachtrag 2026-12-25): Was er an einer Bestellung tut,
// steht vollständig da, auch Anlegen, Annehmen, Ausliefern und Drucken. Dieselben Schritte des eigenen Personals bleiben
// wie bisher draußen, sonst ginge im Alltag jede Änderung in ihnen unter. Der Filter `actor` zeigt nur den Betreiber.
// Die Ereignisse legt die Eigentümer-Rolle roh unter Tenant-Kontext an, damit Zeit, Akteur und Payload feststehen;
// gelesen wird über `withTenant` als `fluvo_app`. Zwei Restaurants: B sieht nichts von A. Erfundene Testdaten.

const at = (minute: number) => new Date(Date.UTC(2026, 11, 14, 9, minute, 0)).toISOString();
const STEPS = OwnerLogOperatorStepSchema.options;
const NOTE = 'Klingel defekt (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly person: string;
  readonly operator: string;
}

// Reicht jede Abfrage weiter und hält vorher ihren Ausführungsplan fest.
function explaining(tx: Tx, plans: string[]): Tx {
  return new Proxy(tx, {
    get(target, property, receiver): unknown {
      if (property !== 'execute') return Reflect.get(target, property, receiver);
      return async (query: Parameters<Tx['execute']>[0]) => {
        const plan = await target.execute<{ 'QUERY PLAN': string }>(sql`explain ${query}`);
        plans.push(plan.rows.map((row) => row['QUERY PLAN']).join('\n'));
        return target.execute(query);
      };
    },
  });
}

describe('readOwnerLog with the actions of the operator', () => {
  let migrator: DbClient;
  // Je Restaurant und Tag darf eine Nummer nur einmal vorkommen.
  let orders = 0;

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
      displayName: 'Sven Handlungstest (erfunden)',
    });
    return {
      tenantId: tenant.id,
      person: `user:${ownerId}`,
      operator: `operator:${randomUUID()}`,
    };
  }

  // Eine Bestellung mit Ereignissen in genau dieser Reihenfolge, eines je Minute ab `from`.
  async function order(
    f: Fixture,
    from: number,
    events: readonly {
      readonly type: string;
      readonly actor: string;
      readonly payload?: Record<string, unknown>;
    }[],
  ): Promise<{ readonly id: string; readonly number: string }> {
    const id = randomUUID();
    orders += 1;
    const number = String(orders).padStart(4, '0');
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', '2026-12-14'::date, 'manual', 1500, 1500)`,
        [id, f.tenantId, number],
      );
      for (const [index, event] of events.entries()) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [
            f.tenantId,
            index + 1,
            id,
            event.type,
            JSON.stringify(event.payload ?? { note: NOTE }),
            event.actor,
            at(from + index),
          ],
        );
      }
    });
    return { id, number };
  }

  const read = (f: Fixture, input: Partial<ReadOwnerLogInput> = {}) =>
    withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50, ...input }));

  const typesOf = async (f: Fixture, input: Partial<ReadOwnerLogInput> = {}) =>
    (await read(f, input)).page.entries.map((entry) => entry.change.type);

  it('lists every step of the operator with the order only, newest first', async () => {
    const f = await fixture('Handlungen');
    const ref = await order(f, 1, [
      { type: 'order.created', actor: f.operator, payload: { channel: 'manual' } },
      ...STEPS.map((type) => ({ type, actor: f.operator })),
    ]);

    const log = await read(f);

    expect(OwnerLogResponseSchema.safeParse(log.page).success).toBe(true);
    expect(log.brokenEventIds).toEqual([]);
    expect(log.page.entries.map((entry) => entry.change)).toEqual([
      ...STEPS.map((type) => ({ type, order: ref })).reverse(),
      { type: 'order.created', order: ref, manual_total: false, combos: [] },
    ]);
    for (const entry of log.page.entries) {
      expect(entry.area).toBe('orders');
      expect(entry.actor).toEqual({ kind: 'operator', name: null, role: null });
    }
    expect(JSON.stringify(log.page)).not.toContain(NOTE);
    expect(JSON.stringify(log.page)).not.toContain(f.operator.slice('operator:'.length));
  });

  it('keeps the same steps of a person, the telephone and flovu out as before', async () => {
    const f = await fixture('Personal');
    for (const actor of [f.person, 'voice', 'system']) {
      await order(f, 1, [
        { type: 'order.created', actor, payload: { channel: 'manual' } },
        ...STEPS.map((type) => ({ type, actor })),
      ]);
    }
    expect(await typesOf(f)).toEqual([]);
    expect(await typesOf(f, { area: 'orders' })).toEqual([]);
  });

  it('says of an order with a total set by hand that it was, also for the operator', async () => {
    const f = await fixture('Preis von Hand');
    const manual = { manual_total: true, computed_total_cents: 1700, total_cents: 1500 };
    await order(f, 1, [{ type: 'order.created', actor: f.person, payload: manual }]);
    await order(f, 2, [{ type: 'order.created', actor: f.operator, payload: manual }]);

    expect((await read(f)).page.entries.map((entry) => [entry.actor.kind, entry.change])).toEqual([
      ['operator', expect.objectContaining({ type: 'order.created', manual_total: true })],
      ['staff', expect.objectContaining({ type: 'order.created', manual_total: true })],
    ]);
  });

  // Ein Restaurant mit Zugriff, Bestellung und Pflege des Betreibers, dazwischen dieselbe Pflege der Inhaberin.
  async function mixed(f: Fixture): Promise<void> {
    const unbound = (type: string, actor: string, minute: number, payload = {}) =>
      seedOrderEvent(migrator, f.tenantId, {
        orderId: null,
        type,
        actor,
        payload,
        occurredAt: at(minute),
      });
    const pickup = { from: 20, to: 30 };
    await unbound('operator.entered', f.operator, 1);
    await order(f, 2, [
      { type: 'order.created', actor: f.operator, payload: { channel: 'manual' } },
      { type: 'order.acknowledged', actor: f.person },
      { type: 'order.cancelled', actor: f.person, payload: { reason_code: 'kunde_abgesagt' } },
    ]);
    await unbound('pickup_time.changed', f.person, 5, pickup);
    await order(f, 6, [{ type: 'order.handed_over', actor: f.operator }]);
    await unbound('pickup_time.changed', f.operator, 7, pickup);
    await unbound('tenant.contact_changed', f.operator, 8, { fields: ['phone'] });
    await unbound('operator.left', f.operator, 9);
  }

  it('shows operator and staff in one order of time', async () => {
    const f = await fixture('Gemischt');
    await mixed(f);
    expect(await typesOf(f)).toEqual([
      'operator.left',
      'tenant.contact_changed',
      'pickup_time.changed',
      'order.handed_over',
      'pickup_time.changed',
      'order.cancelled',
      'order.created',
      'operator.entered',
    ]);
  });

  it('filters on the operator, alone and within an area', async () => {
    const f = await fixture('Filter');
    await mixed(f);

    const log = await read(f, { actor: 'operator' });
    expect(log.page.entries.map((entry) => entry.change.type)).toEqual([
      'operator.left',
      'tenant.contact_changed',
      'pickup_time.changed',
      'order.handed_over',
      'order.created',
      'operator.entered',
    ]);
    expect(log.page.entries.every((entry) => entry.actor.kind === 'operator')).toBe(true);
    expect(await typesOf(f, { actor: 'operator', area: 'orders' })).toEqual([
      'order.handed_over',
      'order.created',
    ]);
    expect(await typesOf(f, { actor: 'operator', area: 'menu' })).toEqual([]);
  });

  it('counts the operator to no role of the staff', async () => {
    const f = await fixture('Rolle');
    await mixed(f);
    expect(await typesOf(f, { role: 'owner' })).toEqual(['pickup_time.changed', 'order.cancelled']);
    expect(await typesOf(f, { role: 'owner', actor: 'operator' })).toEqual([]);
  });

  it('pages backwards across both without gaps or repeats', async () => {
    const f = await fixture('Blättern');
    await mixed(f);
    for (const filter of [{}, { actor: 'operator' as const }]) {
      const whole = (await read(f, filter)).page.entries.map((entry) => entry.id);
      const seen: string[] = [];
      let before: ReadOwnerLogInput['before'];
      for (let page = 0; page < 10; page += 1) {
        const log = await read(f, { ...filter, limit: 2, ...(before ? { before } : {}) });
        seen.push(...log.page.entries.map((entry) => entry.id));
        if (log.page.next === null) break;
        before = log.page.next;
      }
      expect(seen).toEqual(whole);
    }
  });

  it('two restaurants: the actions in A are not in the log of B', async () => {
    const a = await fixture('Handlungen A');
    const b = await fixture('Handlungen B');
    await mixed(a);
    expect(await typesOf(a, { actor: 'operator' })).toHaveLength(6);
    expect(await typesOf(b)).toEqual([]);
    expect(await typesOf(b, { actor: 'operator' })).toEqual([]);
  });

  it('names no person, even when the account of the operator has the id of one', async () => {
    const f = await fixture('Gleiche ID');
    await mixed({ ...f, operator: f.person.replace('user:', 'operator:') });
    const log = await read(f, { actor: 'operator' });
    expect(log.page.entries).toHaveLength(6);
    expect(JSON.stringify(log.page)).not.toContain('Sven');
  });

  it('pages without gaps when the operator and a person act at the same moment', async () => {
    const f = await fixture('Gleicher Moment');
    const payload = { from: 20, to: 30 };
    for (const actor of [f.person, f.operator, f.person, f.operator]) {
      await seedOrderEvent(migrator, f.tenantId, {
        orderId: null,
        type: 'pickup_time.changed',
        actor,
        payload,
        occurredAt: at(1),
      });
    }
    const whole = (await read(f)).page.entries.map((entry) => entry.id);
    expect(new Set(whole).size).toBe(4);
    const seen: string[] = [];
    let before: ReadOwnerLogInput['before'];
    for (let page = 0; page < 4; page += 1) {
      const log = await read(f, { limit: 1, ...(before ? { before } : {}) });
      seen.push(...log.page.entries.map((entry) => entry.id));
      before = log.page.next ?? undefined;
    }
    expect(seen).toEqual(whole);
    expect(before).toBeUndefined();
  });

  // Unter der Laufzeitrolle samt RLS: Allein für den Betreiber liest der Planer die wenigen Zeilen des Teilindex statt
  // des ganzen Logs. Bei so wenigen Testzeilen nähme er sonst den vollen Durchlauf, darum ist der hier abgeschaltet.
  it('reads the operator over his own partial index', async () => {
    const f = await fixture('Index');
    await mixed(f);
    const plans = await withTenant(f.tenantId, async (tx) => {
      await tx.execute(sql`set local enable_seqscan = off`);
      const seen: string[] = [];
      await readOwnerLog(explaining(tx, seen), { actor: 'operator', limit: 1 });
      return seen;
    });
    // Rückwärts durch den Index heißt: neueste zuerst, ohne zu sortieren, und nach einer Seite ist Schluss.
    expect(plans[0]).toContain('Index Scan Backward using order_events_tenant_operator_idx');
  });

  // Beginn und Ende eines Zugriffs stehen nur beim Betreiber; das Log des Personals wird dafür nicht durchsucht.
  it('asks for the accesses only among the actions of the operator', async () => {
    const f = await fixture('Zugriffe');
    await mixed(f);
    const { types, statements } = await withTenant(f.tenantId, async (tx) => {
      const recorded = recordStatements(tx);
      const log = await readOwnerLog(recorded.tx, { area: 'operator_access', limit: 50 });
      return {
        types: log.page.entries.map((entry) => entry.change.type),
        statements: recorded.statements,
      };
    });
    expect(types).toEqual(['operator.left', 'operator.entered']);
    expect(statements.join('\n')).not.toContain('not like');
  });
});
