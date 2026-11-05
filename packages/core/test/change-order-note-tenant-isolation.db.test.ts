import { changeOrderNote, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { ChangeOrderNoteInput } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Zwei Tenants: B schreibt auf eine Bestellung von A. Unter B sieht RLS die Zeile nicht, die Antwort gleicht
// der fuer eine unbekannte ID, und bei A aendert sich nichts. Der Schluessel gilt je Tenant. Der direkte
// Schreibversuch laeuft unter der Laufzeitrolle `fluvo_app`, sonst griffe RLS nicht.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF_A = 'user:0a11ce00-0000-4000-8000-00000000072a';
const STAFF_B = 'user:0a11ce00-0000-4000-8000-00000000072b';
const NOTE_A = 'Notiz von A (erfunden)';
const NOTE_B = 'Notiz von B (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

describe('changeOrderNote honours tenant isolation', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;
  let b: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedFixture('A');
    b = await seedFixture('B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria Notiz ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId);
    return { tenantId: tenant.id, itemId, variantId };
  }

  async function order(f: Fixture, actor: string, note: string): Promise<string> {
    const result = await withTenant(f.tenantId, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor,
          idempotency_key: `note-iso-${randomUUID()}`,
          items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
          note,
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function command(
    orderId: string,
    actor: string,
    extra: Partial<ChangeOrderNoteInput> = {},
  ): ChangeOrderNoteInput {
    return {
      order_id: orderId,
      role: 'owner',
      actor,
      idempotency_key: `note-iso-${randomUUID()}`,
      note: NOTE_B,
      ...extra,
    };
  }

  async function stateOf(f: Fixture, orderId: string) {
    return runAsTenant(reader, f.tenantId, async () => {
      const details = await reader.query<{ note: string | null }>(
        `select note from order_customer_details where order_id = $1`,
        [orderId],
      );
      const events = await reader.query<{ type: string }>(
        `select type from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return { note: details.rows[0]?.note, events: events.rows.map((e) => e.type) };
    });
  }

  it("B on A's order gets not_found, identical to an unknown id, and A stays untouched", async () => {
    const orderA = await order(a, STAFF_A, NOTE_A);

    const foreign = await withTenant(b.tenantId, (tx) =>
      changeOrderNote(tx, command(orderA, STAFF_B), deps),
    );
    const unknown = await withTenant(b.tenantId, (tx) =>
      changeOrderNote(tx, command(randomUUID(), STAFF_B), deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect(foreign).toEqual(unknown);
    expect(await stateOf(a, orderA)).toEqual({ note: NOTE_A, events: ['order.created'] });

    // Positivkontrolle: Dieselbe Bestellung nimmt die Aenderung von A an.
    const own = await withTenant(a.tenantId, (tx) =>
      changeOrderNote(tx, command(orderA, STAFF_A), deps),
    );
    expect(own).toEqual({ ok: true, changed: true });
    expect(await stateOf(a, orderA)).toEqual({
      note: NOTE_B,
      events: ['order.created', 'order.note_changed'],
    });
  });

  // Der Schluessel trifft in B ein eigenes Ereignis. Liefe die Suche vor der Sperre, gaebe es hier 500
  // statt 404, und das verriete, dass die fremde Bestellung existiert.
  it("B with a key of its own on A's order is not_found, not an error", async () => {
    const orderA = await order(a, STAFF_A, NOTE_A);
    const orderB = await order(b, STAFF_B, NOTE_B);
    const key = `note-iso-own-${randomUUID()}`;
    await withTenant(b.tenantId, (tx) =>
      changeOrderNote(tx, command(orderB, STAFF_B, { idempotency_key: key, note: NOTE_A }), deps),
    );

    const foreign = await withTenant(b.tenantId, (tx) =>
      changeOrderNote(tx, command(orderA, STAFF_B, { idempotency_key: key }), deps),
    );

    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect((await stateOf(a, orderA)).note).toBe(NOTE_A);
  });

  it('the same key in both tenants is two actions, each on its own order', async () => {
    const orderA = await order(a, STAFF_A, NOTE_A);
    const orderB = await order(b, STAFF_B, NOTE_B);
    const key = `note-iso-both-${randomUUID()}`;

    const inA = await withTenant(a.tenantId, (tx) =>
      changeOrderNote(tx, command(orderA, STAFF_A, { idempotency_key: key }), deps),
    );
    const inB = await withTenant(b.tenantId, (tx) =>
      changeOrderNote(tx, command(orderB, STAFF_B, { idempotency_key: key, note: NOTE_A }), deps),
    );

    expect(inA).toEqual({ ok: true, changed: true });
    expect(inB).toEqual({ ok: true, changed: true });
    expect((await stateOf(a, orderA)).note).toBe(NOTE_B);
    expect((await stateOf(b, orderB)).note).toBe(NOTE_A);
  });

  it('the runtime role under B can neither see nor change the note of A', async () => {
    const orderA = await order(a, STAFF_A, NOTE_A);

    const direct = async (tenantId: string, note: string) =>
      runAsTenant(reader, tenantId, async () => {
        const seen = await reader.query(
          `select note from order_customer_details where order_id = $1`,
          [orderA],
        );
        const written = await reader.query(
          `update order_customer_details set note = $2 where order_id = $1`,
          [orderA, note],
        );
        return { seen: seen.rows.length, written: written.rowCount };
      });

    expect(await direct(b.tenantId, NOTE_B)).toEqual({ seen: 0, written: 0 });
    expect((await stateOf(a, orderA)).note).toBe(NOTE_A);
    // Gegenprobe: Dieselbe Anweisung trifft die Zeile unter A, sie schreibt den alten Wert zurueck.
    expect(await direct(a.tenantId, NOTE_A)).toEqual({ seen: 1, written: 1 });
  });
});
