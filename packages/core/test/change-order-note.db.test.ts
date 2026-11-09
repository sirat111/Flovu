import {
  advanceOrder,
  amendOrder,
  beginShift,
  cancelOrder,
  changeOrderNote,
  createOrder,
  readOrderDetail,
  readOrderHistory,
  recordCollection,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  OrderDetailSchema,
  type ChangeOrderNoteInput,
  type ChangeOrderNoteResult,
  type CreateOrderInput,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Notiz einer offenen Bestellung aendern (FA-11 3d, Muster ADR 0022, Nachtrag 2026-11-04): Geschrieben
// wird nur `order_customer_details.note` und ein leeres Ereignis. Keine Fassung, kein Kopf, kein Betrag;
// ein gesetzter Gesamtpreis bleibt. Der Text steht nie im Ereignis (Regel 8). Als `fluvo_app` geschrieben
// und nachgelesen, als Eigentuemer gesaet.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000724';
const OTHER_STAFF = 'user:0a11ce00-0000-4000-8000-000000000725';

// Keine Hex-Zeichen: Die Suche im ganzen Ereignis kann nicht zufaellig in einer UUID oder Zeit treffen.
const OLD_NOTE = 'Hinterhof links (erfunden)';
const NOTE = 'Zweimal klingeln (erfunden)';
const OTHER_NOTE = 'Nur im Hof rufen (erfunden)';
const NAME = 'Testkundin Notiz (erfunden)';
const POSTAL = '99S71';
const PRICE = 1500;
const FEE = 300;
const SET_TOTAL = 1234;

interface Fixture {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
  readonly idempotency_key: string | null;
}

describe('changeOrderNote', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: Fixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Notiz (erfunden)' });
    await seedAlwaysOpen(migrator, tenant.id);
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: PRICE,
    });
    const zone = await seedDeliveryZone(migrator, tenant.id, {
      name: 'Zone Notiz (erfunden)',
      deliveryFeeCents: FEE,
      minOrderCents: PRICE,
    });
    await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: POSTAL });
    a = { tenantId: tenant.id, itemId, variantId };
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function base() {
    return {
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `note-order-${randomUUID()}`,
      items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 1 }],
    } as const;
  }

  async function created(order: CreateOrderInput): Promise<string> {
    const result = await withTenant(a.tenantId, (tx) => createOrder(tx, order, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function delivery(extra: { readonly manual_total_cents?: number } = {}): Promise<string> {
    return created({
      ...base(),
      order_type: 'delivery',
      delivery_address: { street: 'Probeweg (erfunden)', house_number: '1R', postal_code: POSTAL },
      contact_name: NAME,
      note: OLD_NOTE,
      ...extra,
    });
  }

  // Mitnehmen ohne Angaben: Es gibt noch keine Kundenzeile.
  function takeaway(): Promise<string> {
    return created({ ...base(), order_type: 'takeaway' });
  }

  function input(orderId: string, extra: Partial<ChangeOrderNoteInput> = {}): ChangeOrderNoteInput {
    return {
      order_id: orderId,
      role: 'annahme',
      actor: STAFF,
      idempotency_key: `note-${randomUUID()}`,
      note: NOTE,
      ...extra,
    };
  }

  function change(command: ChangeOrderNoteInput): Promise<ChangeOrderNoteResult> {
    return withTenant(a.tenantId, (tx) => changeOrderNote(tx, command, deps));
  }

  async function noteOf(orderId: string): Promise<string | null | undefined> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<{ note: string | null }>(
        `select note from order_customer_details where order_id = $1`,
        [orderId],
      );
      return res.rows[0]?.note;
    });
  }

  async function eventsOf(orderId: string): Promise<readonly EventRow[]> {
    return runAsTenant(reader, a.tenantId, async () => {
      const res = await reader.query<EventRow>(
        `select type, actor, payload, idempotency_key from order_events
          where order_id = $1 order by seq`,
        [orderId],
      );
      return res.rows;
    });
  }

  // Kopf und Belegzeilen als JSON: Was hier gleich bleibt, kann sich nicht aendern, auch wenn eine
  // Spalte dazukommt.
  async function receipt(orderId: string): Promise<unknown> {
    return runAsTenant(reader, a.tenantId, async () => {
      const read = async (table: string): Promise<unknown[]> => {
        const res = await reader.query<{ row: unknown }>(
          `select to_jsonb(t) as row from ${table} t where t.${table === 'orders' ? 'id' : 'order_id'} = $1 order by t::text`,
          [orderId],
        );
        return res.rows.map((r) => r.row);
      };
      return {
        head: await read('orders'),
        revisions: await read('order_revisions'),
        items: await read('order_items'),
      };
    });
  }

  async function detailOf(orderId: string) {
    const result = await withTenant(a.tenantId, (tx) => readOrderDetail(tx, orderId));
    if (!result.ok) throw new Error(`Detail nicht lesbar: ${result.reason}`);
    return OrderDetailSchema.parse(result.detail);
  }

  describe('changing the note', () => {
    it('overwrites the note and leaves the rest of the customer row alone', async () => {
      const id = await delivery();

      expect(await change(input(id))).toEqual({ ok: true, changed: true });

      const detail = await detailOf(id);
      expect(detail.customer).toMatchObject({ note: NOTE, contact_name: NAME });
      expect(detail.customer?.address?.street).toBe('Probeweg (erfunden)');
    });

    it('null clears the note', async () => {
      const id = await delivery();

      expect(await change(input(id, { note: null }))).toEqual({ ok: true, changed: true });

      expect((await detailOf(id)).customer?.note).toBeNull();
    });

    it('an order without a customer row gets one with just the note', async () => {
      const id = await takeaway();
      expect(await noteOf(id)).toBeUndefined();

      expect(await change(input(id))).toEqual({ ok: true, changed: true });

      expect((await detailOf(id)).customer).toEqual({
        contact_name: null,
        contact_phone: null,
        note: NOTE,
        address: null,
      });
    });

    it('clearing without a customer row changes nothing and creates no row', async () => {
      const id = await takeaway();

      expect(await change(input(id, { note: null }))).toEqual({ ok: true, changed: false });

      expect(await noteOf(id)).toBeUndefined();
      expect((await eventsOf(id)).map((event) => event.type)).toEqual(['order.created']);
    });

    it('the same text as stored with a new key changes nothing and writes no event', async () => {
      const id = await delivery();

      expect(await change(input(id, { note: ` ${OLD_NOTE} ` }))).toEqual({
        ok: true,
        changed: false,
      });

      expect((await eventsOf(id)).map((event) => event.type)).toEqual(['order.created']);
    });
  });

  describe('no amount moves', () => {
    it('head, revisions and items stay the same', async () => {
      const id = await delivery();
      const before = await receipt(id);

      await change(input(id));

      expect(await receipt(id)).toEqual(before);
      expect(await detailOf(id)).toMatchObject({ current_revision: 1, total_cents: PRICE + FEE });
    });

    it('a set total and its marker stay', async () => {
      const id = await delivery({ manual_total_cents: SET_TOTAL });
      const before = await receipt(id);

      expect(await change(input(id))).toEqual({ ok: true, changed: true });

      expect(await receipt(id)).toEqual(before);
      expect(await detailOf(id)).toMatchObject({
        total_cents: SET_TOTAL,
        manual_total: { computed_total_cents: PRICE + FEE },
      });
    });

    it('an amendment afterwards keeps the note and raises the revision', async () => {
      const id = await delivery();
      await change(input(id));

      await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `note-amend-${randomUUID()}`,
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 2 }],
          },
          deps,
        ),
      );

      expect(await detailOf(id)).toMatchObject({
        current_revision: 2,
        customer: { note: NOTE },
      });
    });
  });

  describe('the event', () => {
    it('exactly one with empty content, the actor and the key in its row', async () => {
      const id = await delivery();
      const command = input(id, { actor: OTHER_STAFF });

      await change(command);

      const events = await eventsOf(id);
      expect(events.map((event) => event.type)).toEqual(['order.created', 'order.note_changed']);
      expect(events[1]).toEqual({
        type: 'order.note_changed',
        actor: OTHER_STAFF,
        payload: {},
        idempotency_key: command.idempotency_key,
      });
    });

    it('no note stands anywhere in the log of the order', async () => {
      const id = await delivery();

      await change(input(id));
      await change(input(id, { note: OTHER_NOTE }));

      const all = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ row: unknown }>(
          `select to_jsonb(e) as row from order_events e where e.order_id = $1`,
          [id],
        );
        return JSON.stringify(res.rows);
      });
      // Gegenprobe: Die Suche laeuft ueber die Ereignisse dieser Bestellung, nicht ueber nichts.
      expect(all).toContain('order.note_changed');
      for (const forbidden of [OLD_NOTE, NOTE, OTHER_NOTE]) {
        expect(all, `Log enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
      }
    });

    it('the history shows the step with the kind of actor and without the text', async () => {
      const id = await delivery();

      await change(input(id));

      const result = await withTenant(a.tenantId, (tx) => readOrderHistory(tx, id));
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.skipped).toEqual([]);
      expect(result.history[1]).toEqual({
        type: 'order.note_changed',
        occurred_at: expect.any(String),
        actor_kind: 'staff',
        reason_code: null,
      });
      expect(JSON.stringify(result.history)).not.toContain(NOTE);
    });
  });

  describe('repeating it', () => {
    it('a double tap with the same key has no effect the second time', async () => {
      const id = await delivery();
      const command = input(id);

      expect(await change(command)).toEqual({ ok: true, changed: true });
      expect(await change(command)).toEqual({ ok: true, changed: false });

      expect(await eventsOf(id)).toHaveLength(2);
      expect(await noteOf(id)).toBe(NOTE);
    });

    it('a repeat with the same key and another text is no success and writes nothing', async () => {
      const id = await delivery();
      const command = input(id);
      await change(command);

      expect(await change({ ...command, note: OTHER_NOTE })).toEqual({
        ok: false,
        error: 'replay_mismatch',
      });

      expect(await noteOf(id)).toBe(NOTE);
      expect(await eventsOf(id)).toHaveLength(2);
    });

    it('a repeat that cleared the note, then cleared again, is still a repeat', async () => {
      const id = await delivery();
      const command = input(id, { note: null });
      await change(command);

      expect(await change(command)).toEqual({ ok: true, changed: false });
    });

    it('a repeat after the note was changed again is no success: its text no longer stands', async () => {
      const id = await delivery();
      const command = input(id);
      await change(command);
      await change(input(id, { note: OTHER_NOTE }));

      expect(await change(command)).toEqual({ ok: false, error: 'replay_mismatch' });
      expect(await noteOf(id)).toBe(OTHER_NOTE);
    });

    it('a repeat with the same key after the order ended is still no error', async () => {
      const id = await delivery();
      const command = input(id);
      await change(command);
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
      );

      expect(await change(command)).toEqual({ ok: true, changed: false });
    });

    it('a repeat naming the order id in capitals is the same order', async () => {
      const id = await delivery();
      const command = input(id);
      await change(command);

      expect(await change({ ...command, order_id: id.toUpperCase() })).toEqual({
        ok: true,
        changed: false,
      });
    });

    it('a key already used on another order is rejected as reused and changes nothing', async () => {
      const first = await delivery();
      const second = await delivery();
      const key = `note-cross-${randomUUID()}`;
      await change(input(first, { idempotency_key: key }));

      expect(await change(input(second, { idempotency_key: key }))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });

      expect(await noteOf(second)).toBe(OLD_NOTE);
    });

    it('a key already used for another kind of event is rejected as reused and changes nothing', async () => {
      const id = await delivery();
      const key = `note-amend-${randomUUID()}`;
      await withTenant(a.tenantId, (tx) =>
        amendOrder(
          tx,
          {
            order_id: id,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: key,
            items: [{ item_id: a.itemId, variant_id: a.variantId, quantity: 2 }],
          },
          deps,
        ),
      );

      expect(await change(input(id, { idempotency_key: key }))).toEqual({
        ok: false,
        error: 'idempotency_key_reused',
      });

      expect(await noteOf(id)).toBe(OLD_NOTE);
    });
  });

  describe('only while open and unpaid', () => {
    it('a delivered order gives not_amendable and keeps the note', async () => {
      const id = await delivery();
      await withTenant(a.tenantId, (tx) =>
        advanceOrder(tx, { order_id: id, role: 'annahme', actor: STAFF, to: 'delivered' }, deps),
      );

      expect(await change(input(id))).toEqual({ ok: false, error: 'not_amendable' });

      expect(await noteOf(id)).toBe(OLD_NOTE);
    });

    it('a cancelled order gives not_amendable', async () => {
      const id = await delivery();
      await withTenant(a.tenantId, (tx) =>
        cancelOrder(
          tx,
          { order_id: id, role: 'annahme', actor: STAFF, reason: 'kunde_abgesagt' },
          deps,
        ),
      );

      expect(await change(input(id))).toEqual({ ok: false, error: 'not_amendable' });
    });

    // ADR 0023 Punkt 8: „Zahlung erfasst in received“ ist nicht darstellbar; die Kassierung fuehrt die
    // Bestellung nach `handed_over`. Geprueft wird deshalb ueber eine echte Kassierung.
    it('an order with a recorded collection gives not_amendable', async () => {
      const id = await created({ ...base(), order_type: 'pickup', note: OLD_NOTE });
      const userId = randomUUID();
      const shift = await withTenant(a.tenantId, (tx) =>
        beginShift(tx, { user_id: userId, device_id: null, actor: STAFF }, deps),
      );
      if (!shift.ok) throw new Error(`Schicht nicht begonnen: ${shift.error}`);
      const collected = await withTenant(a.tenantId, (tx) =>
        recordCollection(
          tx,
          {
            order_id: id,
            shift_id: shift.shift_id,
            collected_by: userId,
            cash_cents: PRICE,
            voucher_cents: 0,
            actor: STAFF,
          },
          deps,
        ),
      );
      if (!collected.ok) throw new Error(`Nicht kassiert: ${collected.error}`);

      expect(await change(input(id))).toEqual({ ok: false, error: 'not_amendable' });

      expect(await noteOf(id)).toBe(OLD_NOTE);
    });
  });

  describe('the input', () => {
    it.each<readonly [string, Record<string, unknown>]>([
      ['a blank note', { note: '   ' }],
      ['a null byte', { note: 'Hof\u0000' }],
      ['a missing key', { idempotency_key: undefined }],
      ['a malformed key', { idempotency_key: 'mit leerzeichen' }],
      ['a malformed actor', { actor: 'Mustermann' }],
    ])('%s gives invalid_input and writes nothing', async (_label, extra) => {
      const id = await delivery();

      const bad = { ...input(id), ...extra };

      // Bewusst an der Typpruefung vorbei: Geprueft wird das Laufzeit-Schema des Befehls.
      const result = await change(bad as ChangeOrderNoteInput);

      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await noteOf(id)).toBe(OLD_NOTE);
    });

    it('a malformed order id gives invalid_input, an unknown one not_found', async () => {
      expect(await change(input('not-a-uuid'))).toEqual({ ok: false, error: 'invalid_input' });
      expect(await change(input(randomUUID()))).toEqual({ ok: false, error: 'not_found' });
    });
  });
});
