import { randomUUID } from 'node:crypto';
import { readOrderHistory, readOrderHistoryWithActors, readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedOrderEvent,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { OwnerLogResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Der Betreiber im Event-Log eines Restaurants (ADR 0075 Punkt 3): Ein Ereignis mit Akteur `operator:<Konto-ID>`
// erscheint im Verlauf der Annahme, in der Lese-Ansicht des Inhabers und im Protokoll des Inhabers mit der Art
// `operator`, ohne Namen und ohne Rolle. Die Rolle `fluvo_app` kann die Konto-ID nicht auflösen, und sie wird auch nie
// gegen `users` gelesen: Selbst wenn eine Person des Restaurants zufällig dieselbe UUID hätte, bekommt der Betreiber
// ihren Namen nicht. Die Ereignisse legt die Eigentümer-Rolle roh unter Tenant-Kontext an, damit Art, Akteur und
// Payload genau festliegen; gelesen wird über `withTenant` als `fluvo_app`. Erfundene Testdaten.

const at = (minute: number) => new Date(Date.UTC(2026, 9, 6, 9, minute, 0)).toISOString();

const PERSON_NAME = 'Jana Betreibertest (erfunden)';
const CONTACT_NAME = 'Kundin Betreibertest (erfunden)';
const CONTACT_PHONE = '+49 30 23125 475';

const OPERATOR_ACTOR = { kind: 'operator', name: null, role: null };

interface Fixture {
  readonly tenantId: string;
  readonly janaId: string;
  readonly itemId: string;
}

interface RawEvent {
  readonly type: string;
  readonly actor: string;
  readonly payload?: Record<string, unknown>;
}

describe('the operator as actor in the reads of the core', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    const janaId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: PERSON_NAME,
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      name: 'Pizza Betreibertest (erfunden)',
    });
    return { tenantId: tenant.id, janaId, itemId: item.itemId };
  }

  async function rawOrder(
    f: Fixture,
    number: string,
    events: readonly RawEvent[],
  ): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'received', '2026-10-06'::date, 'manual', 1200, 1200)`,
        [id, f.tenantId, number],
      );
      await migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name, contact_phone)
         values ($1, $2, $3, $4)`,
        [id, f.tenantId, CONTACT_NAME, CONTACT_PHONE],
      );
      for (const [index, e] of events.entries()) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [f.tenantId, index + 1, id, e.type, JSON.stringify(e.payload ?? {}), e.actor, at(index)],
        );
      }
    });
    return id;
  }

  // Jeder Schritt, den der Betreiber an einer Bestellung tun kann, einmal.
  function operatorSteps(actor: string): readonly RawEvent[] {
    return [
      { type: 'order.created', actor, payload: { channel: 'manual' } },
      { type: 'order.acknowledged', actor },
      { type: 'order.note_changed', actor },
      { type: 'order.time_changed', actor },
      { type: 'order.amended', actor, payload: { from_revision: 1, to_revision: 2 } },
      { type: 'order.delivery_address_completed', actor },
      { type: 'order.cancelled', actor, payload: { reason_code: 'kunde_abgesagt' } },
    ];
  }

  describe('history of an order for the annahme', () => {
    it('shows every step of the operator with the kind operator and skips none', async () => {
      const f = await fixture('Verlauf Betreiber');
      const id = await rawOrder(f, '0701', operatorSteps(`operator:${randomUUID()}`));

      const result = await withTenant(f.tenantId, (tx) => readOrderHistory(tx, id));
      if (!result.ok) throw new Error('expected the history');

      expect(result.skipped).toEqual([]);
      expect(result.history.map((e) => [e.type, e.actor_kind])).toEqual([
        ['order.created', 'operator'],
        ['order.acknowledged', 'operator'],
        ['order.note_changed', 'operator'],
        ['order.time_changed', 'operator'],
        ['order.amended', 'operator'],
        ['order.delivery_address_completed', 'operator'],
        ['order.cancelled', 'operator'],
      ]);
    });

    it('never returns the account id of the operator', async () => {
      const f = await fixture('Verlauf ohne Konto');
      const account = randomUUID();
      const id = await rawOrder(f, '0702', operatorSteps(`operator:${account}`));

      const result = await withTenant(f.tenantId, (tx) => readOrderHistory(tx, id));
      expect(JSON.stringify(result)).not.toContain(account);
    });
  });

  describe('history of an order for the owner', () => {
    it('names the operator without name and role, also at the steps that name a person', async () => {
      const f = await fixture('Inhaber Verlauf Betreiber');
      const account = randomUUID();
      const id = await rawOrder(f, '0711', operatorSteps(`operator:${account}`));

      const result = await withTenant(f.tenantId, (tx) => readOrderHistoryWithActors(tx, id));
      if (!result.ok) throw new Error('expected the history');

      expect(result.skipped).toEqual([]);
      expect(result.history).toHaveLength(7);
      for (const entry of result.history)
        expect(entry.actor, entry.step.type).toEqual(OPERATOR_ACTOR);
      expect(JSON.stringify(result)).not.toContain(account);
    });

    it('withholds the name of a person whose user id equals the account id of the operator', async () => {
      const f = await fixture('Inhaber Verlauf gleiche ID');
      // Das Betreiber-Konto hat zufällig dieselbe UUID wie Jana, Inhaberin des Restaurants.
      const id = await rawOrder(f, '0712', [
        { type: 'order.created', actor: `user:${f.janaId}`, payload: { channel: 'manual' } },
        {
          type: 'order.cancelled',
          actor: `operator:${f.janaId}`,
          payload: { reason_code: 'fehleingabe' },
        },
        { type: 'order.amended', actor: `operator:${f.janaId}`, payload: { to_revision: 2 } },
      ]);

      const result = await withTenant(f.tenantId, (tx) => readOrderHistoryWithActors(tx, id));
      if (!result.ok) throw new Error('expected the history');

      expect(result.history.map((e) => [e.step.type, e.actor])).toEqual([
        ['order.created', { kind: 'staff', name: null, role: 'owner' }],
        ['order.cancelled', OPERATOR_ACTOR],
        ['order.amended', OPERATOR_ACTOR],
      ]);
      expect(JSON.stringify(result)).not.toContain(PERSON_NAME);
    });
  });

  describe('log of the owner', () => {
    it('lists order and maintenance changes of the operator with the kind operator, none broken', async () => {
      const f = await fixture('Protokoll Betreiber');
      const actor = `operator:${randomUUID()}`;
      const cancelled = await rawOrder(f, '0721', [
        { type: 'order.created', actor },
        { type: 'order.cancelled', actor, payload: { reason_code: 'kunde_abgesagt' } },
      ]);
      await seedOrderEvent(migrator, f.tenantId, {
        orderId: null,
        type: 'menu_item.archived',
        actor,
        payload: { item_id: f.itemId },
        occurredAt: at(30),
      });

      const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

      expect(OwnerLogResponseSchema.safeParse(read.page).success).toBe(true);
      expect(read.brokenEventIds).toEqual([]);
      expect(read.page.entries.map((e) => [e.change.type, e.actor])).toEqual([
        ['menu_item.archived', OPERATOR_ACTOR],
        ['order.cancelled', OPERATOR_ACTOR],
        ['order.created', OPERATOR_ACTOR],
      ]);
      expect(read.page.entries[1]?.change).toEqual({
        type: 'order.cancelled',
        order: { id: cancelled, number: '0721' },
        reason: 'kunde_abgesagt',
      });
    });

    it('withholds the name of a person whose user id equals the account id of the operator', async () => {
      const f = await fixture('Protokoll gleiche ID');
      await rawOrder(f, '0722', [
        { type: 'order.created', actor: `user:${f.janaId}` },
        {
          type: 'order.cancelled',
          actor: `operator:${f.janaId}`,
          payload: { reason_code: 'fehleingabe' },
        },
      ]);
      await seedOrderEvent(migrator, f.tenantId, {
        orderId: null,
        type: 'menu_item.archived',
        actor: `operator:${f.janaId}`,
        payload: { item_id: f.itemId },
        occurredAt: at(30),
      });

      const read = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

      expect(read.brokenEventIds).toEqual([]);
      expect(read.page.entries.map((e) => e.actor)).toEqual([OPERATOR_ACTOR, OPERATOR_ACTOR]);
      expect(JSON.stringify(read.page)).not.toContain(PERSON_NAME);
    });

    it('does not count the operator as a person when the owner filters by role', async () => {
      const f = await fixture('Protokoll Rolle');
      await rawOrder(f, '0723', [
        { type: 'order.created', actor: `operator:${f.janaId}` },
        {
          type: 'order.cancelled',
          actor: `operator:${f.janaId}`,
          payload: { reason_code: 'fehleingabe' },
        },
      ]);

      const asOwner = await withTenant(f.tenantId, (tx) =>
        readOwnerLog(tx, { role: 'owner', limit: 50 }),
      );
      const all = await withTenant(f.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));

      expect(asOwner.page.entries).toEqual([]);
      expect(all.page.entries.map((e) => [e.change.type, e.actor])).toEqual([
        ['order.cancelled', OPERATOR_ACTOR],
        ['order.created', OPERATOR_ACTOR],
      ]);
    });
  });
});
