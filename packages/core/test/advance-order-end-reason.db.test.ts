import { advanceOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// AP-022, Plan B4: Pflichtgrund und Freitext bei `ended_unpaid` (K3-T4/T5). Der Grund ist Pflicht;
// der Freitext (nur bei Kategorie `sonstiges`) wird GETRENNT in `order_customer_details.end_reason_note`
// gespeichert und taucht NIE im Ereignis/Log auf (Teilstring-Pruefung). Echte Bestellung aus
// `createOrder`, Uhr hereingereicht. Rot aus dem richtigen Grund, solange `@fluvo/core` advanceOrder
// und Migration 0005 die Spalte end_reason_note nicht hat.

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000011';
const NOTE = 'Kunde war nicht da (erfunden)';

interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
}

describe('advanceOrder — ended_unpaid reason and separated free text', () => {
  let migrator: Awaited<ReturnType<typeof connectOrFail>>;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
    tenant = await seedTenant(migrator);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  // Mitnehmen OHNE Kontaktangaben → createOrder legt KEINE order_customer_details-Zeile an. So prueft
  // T5, dass advanceOrder die Zeile bei Freitext per Upsert anlegt.
  async function makeReceivedOrderWithoutDetails(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: STAFF,
          idempotency_key: `end-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  async function statusOf(orderId: string): Promise<string> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status ?? 'missing';
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  async function endReasonNoteOf(orderId: string): Promise<string | null | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ end_reason_note: string | null }>(
        `select end_reason_note from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0]?.end_reason_note;
    });
  }

  it('T4: ending without a reason is rejected (reason_required), status unchanged, no event', async () => {
    const orderId = await makeReceivedOrderWithoutDetails();
    // `reason` ist am Schema optional; die Grund-Pflicht entscheidet der Befehl (checkEndReason) →
    // kein Cast noetig.
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: STAFF, to: 'ended_unpaid' },
        deps,
      ),
    );
    expect(result).toMatchObject({ ok: false, error: 'reason_required' });
    expect(await statusOf(orderId)).toBe('received');
    expect((await eventsOf(orderId)).map((e) => e.type)).toEqual(['order.created']);
  });

  it('T4: an invalid reason code (cancel reason on ended_unpaid) -> invalid_reason, no event', async () => {
    const orderId = await makeReceivedOrderWithoutDetails();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'kunde_abgesagt',
        },
        deps,
      ),
    );
    // Ungueltiger Grund-Code → invalid_reason (nicht generisch invalid_input), nichts geschrieben.
    expect(result).toMatchObject({ ok: false, error: 'invalid_reason' });
    expect(await statusOf(orderId)).toBe('received');
    expect((await eventsOf(orderId)).map((e) => e.type)).toEqual(['order.created']);
  });

  it('T5: sonstiges with free text stores the text separately, never in the event', async () => {
    const orderId = await makeReceivedOrderWithoutDetails();
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'sonstiges',
          note: NOTE,
        },
        deps,
      ),
    );
    expect(result).toEqual({ ok: true, status: 'ended_unpaid', changed: true });

    const events = await eventsOf(orderId);
    const ended = events.find((e) => e.type === 'order.ended_unpaid');
    expect(ended?.payload).toMatchObject({ reason_code: 'sonstiges' });
    // Der Freitext darf NIRGENDS in order_events auftauchen — auch nicht als Teilstring.
    const serialized = JSON.stringify(events.map((e) => e.payload));
    expect(serialized).not.toContain(NOTE);

    // Upsert: die Bestellung hatte keine Kundendaten-Zeile; sie wird fuer den Freitext angelegt.
    expect(await endReasonNoteOf(orderId)).toBe(NOTE);
  });

  it('T5: a 201-character note is rejected — no ended_unpaid event, status unchanged', async () => {
    const orderId = await makeReceivedOrderWithoutDetails();
    const longNote = 'x'.repeat(201);
    const result = await withTenant(tenant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: STAFF,
          to: 'ended_unpaid',
          reason: 'sonstiges',
          note: longNote,
        },
        deps,
      ),
    );
    // Schemawidrige Eingabe (note > 200) → invalid_input (wie bei createOrder seit AP-021).
    expect(result).toMatchObject({ ok: false, error: 'invalid_input' });
    expect(await statusOf(orderId)).toBe('received');
    expect((await eventsOf(orderId)).some((e) => e.type === 'order.ended_unpaid')).toBe(false);
  });
});
