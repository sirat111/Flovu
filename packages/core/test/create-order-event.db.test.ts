import { createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient, runAsTenant } from '../../db/test/helpers/db-clients.js';
import { seedMenuTree, seedOrderableItem } from '../../db/test/helpers/seed-order.js';
import { seedTenant, type SeededTenant } from '../../db/test/helpers/seed.js';

// Ereignis-Log (Plan, [FEST 7], Risiko „Personendaten im Event"): `createOrder` schreibt GENAU ein
// `order.created`-Ereignis mit `seq = 1` und OHNE Personendaten in der Payload — auch dann, wenn
// Name UND Notiz im Input gesetzt sind. Geprueft wird sowohl das Fehlen der Felder als auch, dass die
// Klartexte nicht als Teilstring in der serialisierten Payload stehen. Rot aus dem richtigen Grund,
// solange `createOrder`/die Tabellen fehlen (Phase 3).

const FIXED_NOW = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => FIXED_NOW, newId: () => randomUUID() };

const NAME = 'Testkunde Mustermann';
const PHONE = '+49 30 23125 111';
const NOTE = 'Bitte an Tor 2 klingeln (erfunden)';

interface EventRow {
  readonly type: string;
  readonly seq: string | number | null;
  readonly actor: string;
  readonly payload: Record<string, unknown> | null;
}

describe('createOrder — exactly one order.created event, seq 1, no personal data', () => {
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

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, seq, actor, payload from order_events where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  it('writes a single order.created with seq 1 and a personal-data-free payload', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `event-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
          contact_name: NAME,
          contact_phone: PHONE,
          note: NOTE,
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const events = await eventsOf(result.order_id);
    expect(events).toHaveLength(1);
    const ev = events[0];
    expect(ev?.type).toBe('order.created');
    expect(Number(ev?.seq)).toBe(1);

    const payload = ev?.payload ?? {};
    // Keine Personenfelder in der Payload.
    expect(payload).not.toHaveProperty('contact_name');
    expect(payload).not.toHaveProperty('contact_phone');
    expect(payload).not.toHaveProperty('note');
    // Auch nicht als Teilstring irgendwo in der serialisierten Payload.
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain(NAME);
    expect(serialized).not.toContain(PHONE);
    expect(serialized).not.toContain(NOTE);
  });
});
