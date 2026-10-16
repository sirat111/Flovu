import { createOrder } from '@fluvo/core';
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
} from '@fluvo/db/testing';

// AP-032, Schritt 4: eine Position kann eine kurze Notiz tragen. Sie wird LOESCHBAR gespeichert
// (Klasse a, ADR 0016) in der neuen Tabelle `order_item_notes (tenant_id, order_id, revision,
// position_no, note)` — NICHT im Ereignis-Log ([FEST 7/8]). Das `order.created`-Ereignis traegt nur
// die ANZAHL der Positionen mit Notiz (`positions_with_note`), nie den Text.
//
// Idempotenz: dieselbe Bestellung (gleicher Schluessel) zweimal → EINE Bestellung, EIN Ereignis und
// genau EINE Notizzeile je Position. Uhr/ID hereingereicht.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const NOTE = 'ohne Zwiebeln (erfunden)';

interface NoteRow {
  readonly revision: number;
  readonly position_no: number;
  readonly note: string;
}
interface EventRow {
  readonly type: string;
  readonly payload: Record<string, unknown> | null;
}

describe('createOrder — position note is stored in order_item_notes, not in the event', () => {
  let migrator: DbClient;
  let tenant: SeededTenant;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenant = await seedTenant(migrator);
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
  async function createdEventOf(orderId: string): Promise<EventRow | undefined> {
    return runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<EventRow>(
        `select type, payload from order_events where order_id = $1 and type = 'order.created'`,
        [orderId],
      );
      return res.rows[0];
    });
  }

  function createTwoPositions(key: string): Promise<CreateOrderResult> {
    return withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          // Bei Abholung ist der Name immer Pflicht (contact-name-rule), sonst `name_required`.
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: USER,
          idempotency_key: key,
          items: [
            { item_id: itemId, variant_id: variantId, quantity: 1, note: NOTE },
            { item_id: itemId, variant_id: variantId, quantity: 1 },
          ],
        },
        deps,
      ),
    );
  }

  it('stores the note at the position (revision 1) and keeps it out of the event payload', async () => {
    const result = await createTwoPositions(`pos-note-${randomUUID()}`);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Genau eine Notizzeile: Position 1 hat die Notiz, Position 2 nicht.
    const notes = await notesOf(result.order_id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toEqual({ revision: 1, position_no: 1, note: NOTE });

    // Das Ereignis traegt nur die Anzahl, nie den Text.
    const ev = await createdEventOf(result.order_id);
    expect(ev?.type).toBe('order.created');
    const payload = ev?.payload ?? {};
    expect(payload).toMatchObject({ positions_with_note: 1 });
    expect(payload).not.toHaveProperty('note');
    expect(JSON.stringify(payload)).not.toContain(NOTE);
  });

  it('writes positions_with_note = 0 when no position carries a note', async () => {
    const result = await withTenant<CreateOrderResult>(tenant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          // Bei Abholung ist der Name immer Pflicht (contact-name-rule), sonst `name_required`.
          contact_name: 'Testkunde (erfunden)',
          channel: 'manual',
          actor: USER,
          idempotency_key: `pos-note-none-${randomUUID()}`,
          items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(await notesOf(result.order_id)).toHaveLength(0);
    const ev = await createdEventOf(result.order_id);
    expect(ev?.payload).toMatchObject({ positions_with_note: 0 });
  });

  it('idempotent repeat (same key) writes no second note row', async () => {
    const key = `pos-note-idem-${randomUUID()}`;
    const first = await createTwoPositions(key);
    const second = await createTwoPositions(key);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.order_id).toBe(first.order_id);
    expect(await notesOf(first.order_id)).toHaveLength(1);
  });
});
