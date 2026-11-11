import { readOrderHistory } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { OrderHistoryResponseSchema } from '@fluvo/schemas';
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

// Kern-Leser des Verlaufs einer Bestellung: readOrderHistory(tx, orderId) →
//   { ok: true, history: OrderHistoryEntry[] } | { ok: false, reason: 'not_found' }
// (dieselbe Form wie readOrderDetail). Eintraege nach `seq`, nur Arten der Positivliste (created,
// acknowledged, amended, delivery_address_completed, note_changed, delivered, handed_over, ended_unpaid,
// cancelled);
// andere Arten werden ausgelassen, nicht als Fehler gemeldet. Der Akteur erscheint nur als Art (voice/staff/device/system),
// nie mit seiner ID (Beschaeftigtendaten, Q10). Aus dem Payload gelangen nur Grund-Code, Fassungsnummer
// und Kanal in die Antwort — nie Betraege, nie Freitext, nie der Payload selbst.
// Ungueltige, unbekannte und fremde IDs geben dasselbe `not_found` (kein Orakel; RLS macht fremd ==
// unbekannt). Lesen als `fluvo_app` ueber `withTenant`; die Ereignisse legt die Eigentuemer-Rolle roh
// unter Tenant-Kontext an, damit `seq`, Zeit, Akteur und Payload genau festliegen.

const AT = '2026-10-06T08:00:00.000Z';
const STAFF_UUID = '22222222-2222-4222-8222-222222222222';
const DEVICE_UUID = '33333333-3333-4333-8333-333333333333';
const NOTE = 'Kunde war sauer (erfunden)';
const PHONE = '+49 30 23125 074';
const NAME = 'Testkunde Verlauf (erfunden)';

interface EventSpec {
  readonly seq: number;
  readonly type: string;
  readonly actor?: string;
  readonly occurredAt?: string;
  readonly payload?: Record<string, unknown>;
}

function minutesAfter(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

describe('readOrderHistory — history of one order', () => {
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

  // Legt eine Mitnahme-Bestellung mit Kundenzeile (Name, Rufnummer, optional Storno-Notiz) und die
  // angegebenen Ereignisse an — in der angegebenen Reihenfolge, nicht unbedingt nach `seq`.
  async function insertOrder(
    tenantId: string,
    events: readonly EventSpec[],
    opts: { readonly status?: string; readonly endReasonNote?: string } = {},
  ): Promise<string> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $5, 'pickup', $3, '2026-10-06'::date, 'voice', 2340, 2340,
                 $4::timestamptz)`,
        [id, tenantId, opts.status ?? 'received', AT, id],
      );
      await migrator.query(
        `insert into order_customer_details
           (order_id, tenant_id, contact_name, contact_phone, end_reason_note)
         values ($1, $2, $3, $4, $5)`,
        [id, tenantId, NAME, PHONE, opts.endReasonNote ?? null],
      );
      for (const e of events) {
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, $6, $7::timestamptz)`,
          [
            tenantId,
            e.seq,
            id,
            e.type,
            JSON.stringify(e.payload ?? {}),
            e.actor ?? 'system',
            e.occurredAt ?? AT,
          ],
        );
      }
    });
    return id;
  }

  function read(tenantId: string, orderId: string) {
    return withTenant(tenantId, (tx) => readOrderHistory(tx, orderId));
  }

  async function history(tenantId: string, orderId: string) {
    const result = await read(tenantId, orderId);
    if (!result.ok) throw new Error('expected a history');
    return result.history;
  }

  it('lists the entries in seq order, also when occurred_at is equal and rows were written out of order', async () => {
    const t = await freshTenant('history-order');
    const id = await insertOrder(t.id, [
      { seq: 3, type: 'order.amended', payload: { from_revision: 1, to_revision: 2 } },
      { seq: 1, type: 'order.created', actor: 'voice', payload: { channel: 'voice' } },
      { seq: 4, type: 'order.handed_over', payload: { from: 'received', to: 'handed_over' } },
      { seq: 2, type: 'order.acknowledged', actor: `user:${STAFF_UUID}` },
    ]);
    const entries = await history(t.id, id);
    expect(entries.map((e) => e.type)).toEqual([
      'order.created',
      'order.acknowledged',
      'order.amended',
      'order.handed_over',
    ]);
    for (const e of entries) expect(e.occurred_at).toBe(AT);
  });

  it('seq wins over occurred_at', async () => {
    const t = await freshTenant('history-seq-wins');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created', occurredAt: minutesAfter(AT, 5) },
      { seq: 2, type: 'order.acknowledged', occurredAt: AT },
    ]);
    const entries = await history(t.id, id);
    expect(entries.map((e) => e.type)).toEqual(['order.created', 'order.acknowledged']);
    expect(entries.map((e) => e.occurred_at)).toEqual([minutesAfter(AT, 5), AT]);
  });

  it('maps the actor to its kind and never returns an actor id', async () => {
    const t = await freshTenant('history-actor');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created', actor: 'voice', payload: { channel: 'voice' } },
      { seq: 2, type: 'order.acknowledged', actor: `user:${STAFF_UUID}` },
      {
        seq: 3,
        type: 'order.amended',
        actor: `device:${DEVICE_UUID}`,
        payload: { to_revision: 2 },
      },
      { seq: 4, type: 'order.handed_over', actor: 'system' },
    ]);
    const entries = await history(t.id, id);
    expect(entries.map((e) => e.actor_kind)).toEqual(['voice', 'staff', 'device', 'system']);
    const json = JSON.stringify(entries);
    expect(json).not.toContain(STAFF_UUID);
    expect(json).not.toContain(DEVICE_UUID);
    expect(json).not.toContain('user:');
    expect(json).not.toContain('device:');
    expect(json).not.toContain('"actor"');
  });

  it('a cancellation carries only the reason code, never the free-text note', async () => {
    const t = await freshTenant('history-cancel');
    const id = await insertOrder(
      t.id,
      [
        { seq: 1, type: 'order.created', actor: 'voice' },
        {
          seq: 2,
          type: 'order.cancelled',
          actor: `user:${STAFF_UUID}`,
          occurredAt: minutesAfter(AT, 3),
          // Freitext im Payload ist eine Verletzung der Payload-Regel; der Leser darf ihn trotzdem nie
          // weiterreichen.
          payload: {
            from: 'received',
            to: 'cancelled',
            reason_code: 'sonstiges',
            end_reason_note: NOTE,
          },
        },
      ],
      { status: 'cancelled', endReasonNote: NOTE },
    );
    const entries = await history(t.id, id);
    expect(entries).toHaveLength(2);
    expect(entries[1]).toEqual({
      type: 'order.cancelled',
      occurred_at: minutesAfter(AT, 3),
      actor_kind: 'staff',
      reason_code: 'sonstiges',
    });
    expect(entries[0]?.reason_code).toBeNull();
    const json = JSON.stringify(entries);
    expect(json).not.toContain(NOTE);
    expect(json).not.toContain('end_reason_note');
    expect(json).not.toContain(NAME);
    expect(json).not.toContain('23125');
  });

  it('ended_unpaid carries its reason code', async () => {
    const t = await freshTenant('history-unpaid');
    const id = await insertOrder(
      t.id,
      [
        { seq: 1, type: 'order.created' },
        {
          seq: 2,
          type: 'order.ended_unpaid',
          payload: { from: 'received', to: 'ended_unpaid', reason_code: 'nicht_abgeholt' },
        },
      ],
      { status: 'ended_unpaid' },
    );
    const entries = await history(t.id, id);
    expect(entries[1]).toMatchObject({ type: 'order.ended_unpaid', reason_code: 'nicht_abgeholt' });
  });

  it('an amendment carries only the revision number, never amounts or note counts', async () => {
    const t = await freshTenant('history-amend');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created' },
      {
        seq: 2,
        type: 'order.amended',
        actor: `user:${STAFF_UUID}`,
        payload: {
          from_revision: 1,
          to_revision: 2,
          from_total_cents: 1795,
          to_total_cents: 2340,
          positions_with_note: 1,
        },
      },
      {
        seq: 3,
        type: 'order.amended',
        actor: `user:${STAFF_UUID}`,
        payload: {
          from_revision: 2,
          to_revision: 3,
          from_total_cents: 2340,
          to_total_cents: 2655,
          positions_with_note: 0,
        },
      },
    ]);
    const entries = await history(t.id, id);
    expect(entries[1]).toEqual({
      type: 'order.amended',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
      revision: 2,
      manual_total_cleared: false,
    });
    expect(entries[2]).toMatchObject({ type: 'order.amended', revision: 3 });
    const json = JSON.stringify(entries);
    for (const forbidden of ['1795', '2340', '2655', 'total_cents', 'positions_with_note']) {
      expect(json).not.toContain(forbidden);
    }
  });

  it('created carries the channel from the event, nothing else from its payload', async () => {
    const t = await freshTenant('history-created');
    const withChannel = await insertOrder(t.id, [
      {
        seq: 1,
        type: 'order.created',
        actor: 'voice',
        payload: {
          order_number: '0419',
          order_type: 'pickup',
          channel: 'voice',
          item_count: 3,
          subtotal_cents: 2340,
          total_cents: 2340,
          acknowledged: false,
        },
      },
    ]);
    expect(await history(t.id, withChannel)).toEqual([
      {
        type: 'order.created',
        occurred_at: AT,
        actor_kind: 'voice',
        reason_code: null,
        channel: 'voice',
        manual_total: false,
      },
    ]);

    // Ohne Kanal im Ereignis bleibt das Feld weg, statt geraten zu werden.
    const withoutChannel = await insertOrder(t.id, [
      { seq: 1, type: 'order.created', actor: `user:${STAFF_UUID}` },
    ]);
    const entries = await history(t.id, withoutChannel);
    expect(entries).toEqual([
      {
        type: 'order.created',
        occurred_at: AT,
        actor_kind: 'staff',
        reason_code: null,
        manual_total: false,
      },
    ]);
    expect(entries[0]).not.toHaveProperty('channel');
  });

  it('acknowledged, delivered and handed_over appear', async () => {
    const t = await freshTenant('history-kinds');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created' },
      { seq: 2, type: 'order.acknowledged', actor: `device:${DEVICE_UUID}` },
      { seq: 3, type: 'order.delivered', payload: { from: 'received', to: 'delivered' } },
    ]);
    const entries = await history(t.id, id);
    expect(entries.map((e) => [e.type, e.actor_kind])).toEqual([
      ['order.created', 'system'],
      ['order.acknowledged', 'device'],
      ['order.delivered', 'system'],
    ]);
  });

  it('leaves out reprint decisions and unknown kinds instead of failing', async () => {
    const t = await freshTenant('history-skip');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created' },
      { seq: 2, type: 'order.reprint_decision', payload: { decision: 'reprint' } },
      // Eine Art, die es (noch) nicht gibt: kein CHECK auf `type`, darum roh einfuegbar.
      { seq: 3, type: 'order.mystery_kind', payload: { secret: NOTE } },
      { seq: 4, type: 'order.acknowledged' },
    ]);
    const result = await read(t.id, id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.history.map((e) => e.type)).toEqual(['order.created', 'order.acknowledged']);
    const json = JSON.stringify(result.history);
    expect(json).not.toContain('reprint');
    expect(json).not.toContain('mystery');
    expect(json).not.toContain(NOTE);
  });

  it('the completed address is a step of the history, without any value from a payload', async () => {
    const t = await freshTenant('history-address');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created' },
      // Ein Wert im Payload verletzt die Payload-Regel; der Leser darf ihn trotzdem nie weiterreichen.
      {
        seq: 2,
        type: 'order.delivery_address_completed',
        actor: `user:${STAFF_UUID}`,
        payload: { street: NOTE },
      },
    ]);
    const result = await read(t.id, id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.skipped).toEqual([]);
    expect(result.degraded).toEqual([]);
    expect(result.history[1]).toEqual({
      type: 'order.delivery_address_completed',
      occurred_at: AT,
      actor_kind: 'staff',
      reason_code: null,
    });
    expect(JSON.stringify(result.history)).not.toContain(NOTE);
  });

  it('an existing order without events has an empty history, not not_found', async () => {
    const t = await freshTenant('history-empty');
    const id = await insertOrder(t.id, []);
    expect(await read(t.id, id)).toEqual({ ok: true, history: [], skipped: [], degraded: [] });
  });

  it('unknown and malformed ids give not_found', async () => {
    const t = await freshTenant('history-unknown');
    // Positivkontrolle: eine vorhandene Bestellung desselben Tenants wird gefunden.
    const existing = await insertOrder(t.id, [{ seq: 1, type: 'order.created' }]);
    expect((await read(t.id, existing)).ok).toBe(true);
    expect(await read(t.id, randomUUID())).toEqual({ ok: false, reason: 'not_found' });
    for (const bad of ['not-a-uuid', '', "1' or '1'='1", '0419']) {
      expect(await read(t.id, bad)).toEqual({ ok: false, reason: 'not_found' });
    }
  });

  it('two-tenant: an order of B is not_found under A; B reads it', async () => {
    const a = await freshTenant('history-a');
    const b = await freshTenant('history-b');
    const aOrder = await insertOrder(a.id, [{ seq: 1, type: 'order.created', actor: 'voice' }]);
    const bOrder = await insertOrder(b.id, [
      { seq: 1, type: 'order.created', actor: 'voice' },
      { seq: 2, type: 'order.acknowledged', actor: `user:${STAFF_UUID}` },
    ]);
    expect(await read(a.id, bOrder)).toEqual({ ok: false, reason: 'not_found' });
    // Positivkontrolle unter A und Gegenprobe unter B.
    expect((await history(a.id, aOrder)).map((e) => e.type)).toEqual(['order.created']);
    expect((await history(b.id, bOrder)).map((e) => e.type)).toEqual([
      'order.created',
      'order.acknowledged',
    ]);
    expect(await read(b.id, aOrder)).toEqual({ ok: false, reason: 'not_found' });
  });

  it('the result matches OrderHistoryResponseSchema', async () => {
    const t = await freshTenant('history-schema');
    const id = await insertOrder(
      t.id,
      [
        { seq: 1, type: 'order.created', actor: 'voice', payload: { channel: 'voice' } },
        { seq: 2, type: 'order.acknowledged', actor: `user:${STAFF_UUID}` },
        { seq: 3, type: 'order.amended', actor: `user:${STAFF_UUID}`, payload: { to_revision: 2 } },
        {
          seq: 4,
          type: 'order.cancelled',
          actor: `user:${STAFF_UUID}`,
          payload: { from: 'received', to: 'cancelled', reason_code: 'kunde_abgesagt' },
        },
      ],
      { status: 'cancelled' },
    );
    const entries = await history(t.id, id);
    const parsed = OrderHistoryResponseSchema.safeParse({ entries, omitted: 0 });
    expect(parsed.success).toBe(true);
    expect(entries).toHaveLength(4);
  });

  it('leaves out entries that violate the history form and reports them without values', async () => {
    const t = await freshTenant('history-skipped');
    const id = await insertOrder(
      t.id,
      [
        { seq: 1, type: 'order.created', actor: 'voice', payload: { channel: 'voice' } },
        // Fassungsnummer fehlt bzw. ist keine Zahl.
        { seq: 2, type: 'order.amended', actor: `user:${STAFF_UUID}`, payload: {} },
        {
          seq: 3,
          type: 'order.amended',
          actor: `user:${STAFF_UUID}`,
          payload: { to_revision: 'zwei' },
        },
        // Akteur ausserhalb der bekannten Formen.
        { seq: 4, type: 'order.acknowledged', actor: 'legacy' },
        // Altes Storno ohne Grund-Code (mit Freitext, der nie weitergereicht werden darf).
        {
          seq: 5,
          type: 'order.cancelled',
          actor: `user:${STAFF_UUID}`,
          payload: { from: 'received', to: 'cancelled', end_reason_note: NOTE },
        },
        { seq: 6, type: 'order.handed_over', actor: 'system' },
      ],
      { status: 'cancelled', endReasonNote: NOTE },
    );
    const result = await read(t.id, id);
    if (!result.ok) throw new Error('expected a history');
    // Der Rest bleibt, in seq-Reihenfolge.
    expect(result.history.map((e) => e.type)).toEqual(['order.created', 'order.handed_over']);
    expect(result.skipped).toEqual([
      { seq: 2, type: 'order.amended', issues: [{ path: 'revision', code: 'invalid_type' }] },
      { seq: 3, type: 'order.amended', issues: [{ path: 'revision', code: 'invalid_type' }] },
      {
        seq: 4,
        type: 'order.acknowledged',
        issues: [{ path: 'actor_kind', code: 'invalid_value' }],
      },
      { seq: 5, type: 'order.cancelled', issues: [{ path: 'reason_code', code: 'invalid_value' }] },
    ]);
    expect(result.degraded).toEqual([]);
    const json = JSON.stringify(result);
    for (const forbidden of [NOTE, STAFF_UUID, 'legacy', 'zwei']) {
      expect(json, `Ergebnis enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('keeps a created entry with an unknown channel, without the channel, and reports it as degraded', async () => {
    const t = await freshTenant('history-degraded');
    const id = await insertOrder(t.id, [
      { seq: 1, type: 'order.created', actor: 'voice', payload: { channel: 'telefon' } },
    ]);
    expect(await read(t.id, id)).toEqual({
      ok: true,
      history: [
        {
          type: 'order.created',
          occurred_at: AT,
          actor_kind: 'voice',
          reason_code: null,
          manual_total: false,
        },
      ],
      skipped: [],
      degraded: [{ seq: 1, type: 'order.created', field: 'channel' }],
    });
  });
});
