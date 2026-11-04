import { amendOrder, createOrder } from '@fluvo/core';
import type { CreateOrderResult } from '@fluvo/schemas';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type SeededTenant,
  seedAlwaysOpen,
} from '@fluvo/db/testing';

// Positionsnotizen je FASSUNG. `amendOrder` mit `items` nimmt die Notizen der
// NEUEN Fassung aus der Eingabe; die alte Fassung behaelt ihre Notizen (append-only, wie order_items).
// Ein reiner Bestellartwechsel (ohne `items`) KOPIERT die Notizen der gueltigen Fassung in die neue.
// `order.amended` traegt wie `order.created` nur `positions_with_note`, nie den Text.
//
// Uhr/ID hereingereicht. Erfundene Notiztexte, keine Personendaten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const ANNAHME = 'user:0a11ce00-0000-4000-8000-000000000023';
const NOTE_V1 = 'ohne Zwiebeln (erfunden)';
const NOTE_V2 = 'extra scharf (erfunden)';

interface NoteRow {
  readonly revision: number;
  readonly position_no: number;
  readonly note: string;
}

describe('amendOrder — position notes per revision (E3)', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId));
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function notesOf(orderId: string): Promise<readonly NoteRow[]> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<NoteRow>(
        `select revision, position_no, note from order_item_notes
          where order_id = $1 order by revision, position_no`,
        [orderId],
      );
      return res.rows.map((r) => ({
        revision: Number(r.revision),
        position_no: Number(r.position_no),
        note: r.note,
      }));
    });
  }
  async function amendedEventPayload(orderId: string): Promise<Record<string, unknown>> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{ payload: Record<string, unknown> | null }>(
        `select payload from order_events where order_id = $1 and type = 'order.amended' order by seq`,
        [orderId],
      );
      return res.rows[res.rows.length - 1]?.payload ?? {};
    });
  }

  // Legt eine Bestellung (received) mit einer Positionsnotiz in Fassung 1 an.
  async function orderWithNoteV1(): Promise<string> {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `amend-note-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1, note: NOTE_V1 }],
        },
        deps,
      ),
    );
    if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
    return result.order_id;
  }

  it('takes the new revision notes from the input and keeps revision 1 notes', async () => {
    const orderId = await orderWithNoteV1();

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-note-op-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 2, note: NOTE_V2 }],
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);

    const notes = await notesOf(orderId);
    // Fassung 1 behaelt ihre Notiz, Fassung 2 traegt die neue aus der Eingabe.
    expect(notes).toEqual([
      { revision: 1, position_no: 1, note: NOTE_V1 },
      { revision: 2, position_no: 1, note: NOTE_V2 },
    ]);

    const payload = await amendedEventPayload(orderId);
    expect(payload).toMatchObject({ positions_with_note: 1 });
    expect(JSON.stringify(payload)).not.toContain(NOTE_V1);
    expect(JSON.stringify(payload)).not.toContain(NOTE_V2);
  });

  it('copies notes into the new revision on a pure order-type switch (no items)', async () => {
    const orderId = await orderWithNoteV1();

    const result = await withTenant(tenant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: orderId,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `amend-note-switch-${randomUUID()}`,
          order_type: 'pickup',
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);

    const notes = await notesOf(orderId);
    // Fassung 1 bleibt, Fassung 2 ist eine Kopie samt Notiz.
    expect(notes).toEqual([
      { revision: 1, position_no: 1, note: NOTE_V1 },
      { revision: 2, position_no: 1, note: NOTE_V1 },
    ]);
  });
});
