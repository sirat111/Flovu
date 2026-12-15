import {
  attachOrderToCallbackTicket,
  ErasureOvertakenError,
  eraseCustomerData,
  readCustomerData,
  replayErasures,
  resolveCallbackTicket,
  setTenantAreaCode,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  CustomerDataReportSchema,
  type EraseCustomerDataInput,
  type EraseCustomerDataResult,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import {
  createDelivery,
  deletionLogOf,
  deliver,
  ERASURE_OWNER,
  erasureDeps,
  erasureEventsOf,
  type ErasureShop,
  seedErasureShop,
} from './helpers/erasure-shop.js';
import { openTicket, storedTicket } from './helpers/stored-tickets.js';

// Loeschweg und Auskunft fuer Rueckruf-Zettel (ADR 0066 und 0074): „alles zu dieser Rufnummer" nimmt die Zettel mit
// dieser Nummer und die an den betroffenen Bestellungen mit, „diese Bestellung" die an ihr, „nur den Kundeneintrag"
// keinen. Geloescht wird die ganze Zeile, je Zettel steht ein Eintrag im Loeschregister, kein Ereignis. Das Nachholen
// nach einem Rueckspielen loescht sie erneut. Zwei Restaurants bleiben getrennt. Laufzeitrolle, erfundene Daten.

describe('callback tickets — erasure and report', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let shop: ErasureShop;
  let other: ErasureShop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettel Loeschweg (erfunden)');
    other = await seedErasureShop(migrator, 'Test-Grill Zettel Loeschweg (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function erase(
    tenantId: string,
    input: EraseCustomerDataInput,
  ): Promise<EraseCustomerDataResult> {
    return withTenant(tenantId, (tx) => eraseCustomerData(tx, input, erasureDeps));
  }

  async function ticketWith(
    tenantId: string,
    extra: { readonly callback_phone?: string; readonly order_id?: string } = {},
  ): Promise<string> {
    const opened = await openTicket(tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
      draft: { contact_name: 'Testkundin Zettel (erfunden)' },
      ...extra,
    });
    return opened.ticket_id;
  }

  async function untilBlockedBy(pid: number): Promise<void> {
    for (let attempt = 0; attempt < 1000; attempt += 1) {
      const res = await migrator.query<{ blocked: boolean }>(
        `select exists (select 1 from pg_stat_activity where $1 = any(pg_blocking_pids(pid))) as blocked`,
        [pid],
      );
      if (res.rows[0]?.blocked === true) return;
      await new Promise((done) => setTimeout(done, 10));
    }
    throw new Error('Die Loeschung hat nie auf die Sperre gewartet');
  }

  const exists = async (tenantId: string, id: string): Promise<boolean> =>
    (await storedTicket(reader, tenantId, id)) !== undefined;

  async function ticketEntriesOf(tenantId: string): Promise<readonly string[]> {
    return (await deletionLogOf(migrator, tenantId))
      .filter((entry) => entry.target_kind === 'callback_ticket')
      .map((entry) => entry.target_id);
  }

  it('erases a ticket that is the only trace of a phone number, in any spelling', async () => {
    const id = await ticketWith(shop.tenantId, { callback_phone: '+49 30 23125 721' });
    const foreign = await ticketWith(other.tenantId, { callback_phone: '+49 30 23125 721' });
    const unrelated = await ticketWith(shop.tenantId, { callback_phone: '+49 30 23125 722' });
    const eventsBefore = await erasureEventsOf(reader, shop.tenantId);

    const scope = { scope: 'all_by_phone', phone: '030/23125721', actor: ERASURE_OWNER } as const;
    expect(await erase(shop.tenantId, scope)).toEqual({
      ok: true,
      customer_entries: 0,
      orders: 0,
      callback_tickets: 1,
    });
    expect(await exists(shop.tenantId, id)).toBe(false);
    expect(await exists(shop.tenantId, unrelated)).toBe(true);
    expect(await exists(other.tenantId, foreign)).toBe(true);
    expect(await ticketEntriesOf(shop.tenantId)).toContain(id);
    expect(await ticketEntriesOf(other.tenantId)).toEqual([]);
    expect(await erasureEventsOf(reader, shop.tenantId)).toEqual(eventsBefore);
    expect(await erase(shop.tenantId, scope)).toEqual({ ok: false, error: 'not_found' });
  });

  it('erases the ticket on an order of the number, and by the order itself', async () => {
    const phone = '+49 30 23125 723';
    const first = await createDelivery(shop, { phone });
    await deliver(shop, first);
    const ofPhone = await ticketWith(shop.tenantId, { order_id: first });
    expect(
      await erase(shop.tenantId, { scope: 'all_by_phone', phone, actor: ERASURE_OWNER }),
    ).toEqual({ ok: true, customer_entries: 0, orders: 1, callback_tickets: 1 });
    expect(await exists(shop.tenantId, ofPhone)).toBe(false);

    const second = await createDelivery(shop, { phone: '+49 30 23125 724' });
    await deliver(shop, second);
    const ofOrder = await ticketWith(shop.tenantId, { order_id: second });
    const byOrder = { scope: 'order', order_id: second, actor: ERASURE_OWNER } as const;
    expect(await erase(shop.tenantId, byOrder)).toMatchObject({ orders: 1, callback_tickets: 1 });
    expect(await exists(shop.tenantId, ofOrder)).toBe(false);

    // Sind die Kundendaten schon weg, ist ein spaeterer Zettel allein ein Treffer.
    const late = await ticketWith(shop.tenantId, { order_id: second });
    expect(await erase(shop.tenantId, byOrder)).toMatchObject({ orders: 0, callback_tickets: 1 });
    expect(await exists(shop.tenantId, late)).toBe(false);
  });

  it('a number known only from the ticket reaches the order of that conversation', async () => {
    const phone = '+49 30 23125 728';
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 732' });
    const id = await ticketWith(shop.tenantId, { callback_phone: phone, order_id: orderId });
    const byPhone = { scope: 'all_by_phone', phone, actor: ERASURE_OWNER } as const;

    const report = await withTenant(shop.tenantId, (tx) =>
      readCustomerData(tx, { by: 'phone', phone }),
    );
    expect(report.orders.map((order) => order.order_id)).toEqual([orderId]);
    expect(report.callback_tickets?.map((ticket) => ticket.ticket_id)).toEqual([id]);

    expect(await erase(shop.tenantId, byPhone)).toEqual({ ok: false, error: 'order_open' });
    expect(await exists(shop.tenantId, id)).toBe(true);
    await deliver(shop, orderId);
    expect(await erase(other.tenantId, byPhone)).toEqual({ ok: false, error: 'not_found' });
    expect(await erase(shop.tenantId, byPhone)).toEqual({
      ok: true,
      customer_entries: 0,
      orders: 1,
      callback_tickets: 1,
    });
  });

  it('an order that comes onto the ticket during the erasure stops it, and nothing is erased', async () => {
    const phone = '+49 30 23125 733';
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 734' });
    const conversation = randomUUID();
    const opened = await openTicket(shop.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      callback_phone: phone,
    });
    const byPhone = { scope: 'all_by_phone', phone, actor: ERASURE_OWNER } as const;
    let erasing: Promise<unknown> | undefined;
    await withTenant(shop.tenantId, async (tx) => {
      await attachOrderToCallbackTicket(tx, { conversation_ref: conversation, order_id: orderId });
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      erasing = erase(shop.tenantId, byPhone).catch((error: unknown) => error);
      await untilBlockedBy(Number(res.rows[0]?.pid));
    });
    expect(await erasing).toBeInstanceOf(ErasureOvertakenError);
    expect(await storedTicket(reader, shop.tenantId, opened.ticket_id)).toMatchObject({
      order_id: orderId,
    });
    expect(await erase(shop.tenantId, byPhone)).toEqual({ ok: false, error: 'order_open' });
  });

  it('a new area code rekeys open and resolved tickets, so that erasure still finds them', async () => {
    const local = await seedErasureShop(migrator, 'Test-Imbiss Zettel Vorwahl (erfunden)');
    const open = await ticketWith(local.tenantId, { callback_phone: '23125735' });
    const resolved = await ticketWith(local.tenantId, { callback_phone: '231 25735' });
    const foreign = await ticketWith(other.tenantId, { callback_phone: '23125735' });
    const before = await storedTicket(reader, other.tenantId, foreign);
    await withTenant(local.tenantId, async (tx) => {
      await resolveCallbackTicket(tx, { ticket_id: resolved, actor: ERASURE_OWNER }, erasureDeps);
      const set = { role_of_caller: 'owner', actor: 'system', area_code: '30' } as const;
      expect(await setTenantAreaCode(tx, set, erasureDeps)).toMatchObject({ changed: true });
    });
    for (const id of [open, resolved]) {
      expect((await storedTicket(reader, local.tenantId, id))?.callback_phone_key).toBe(
        '493023125735',
      );
    }
    expect(await storedTicket(reader, other.tenantId, foreign)).toEqual(before);

    const later = await ticketWith(local.tenantId, { callback_phone: '23125735' });
    const byPhone = {
      scope: 'all_by_phone',
      phone: '+49 30 23125 735',
      actor: ERASURE_OWNER,
    } as const;
    expect(await erase(local.tenantId, byPhone)).toMatchObject({ ok: true, callback_tickets: 3 });
    expect(await exists(local.tenantId, later)).toBe(false);
  });

  it('a ticket waits for an area code being set and gets the new key', async () => {
    const local = await seedErasureShop(migrator, 'Test-Imbiss Zettel Wettlauf (erfunden)');
    let opening: Promise<string> | undefined;
    await withTenant(local.tenantId, async (tx) => {
      const set = { role_of_caller: 'owner', actor: 'system', area_code: '30' } as const;
      await setTenantAreaCode(tx, set, erasureDeps);
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      opening = ticketWith(local.tenantId, { callback_phone: '23125738' });
      await untilBlockedBy(Number(res.rows[0]?.pid));
    });
    const ticket = await storedTicket(reader, local.tenantId, (await opening) ?? '');
    expect(ticket?.callback_phone_key).toBe('493023125738');
  });

  it('the own number of the restaurant is no number to call back', async () => {
    const own = await seedErasureShop(migrator, 'Test-Imbiss Zettel eigene Nummer (erfunden)');
    await runAsTenant(migrator, own.tenantId, () =>
      migrator.query(`update tenants set phone = '+49 30 23125 736' where id = $1`, [own.tenantId]),
    );
    const open = (fallback?: string) =>
      openTicket(own.tenantId, {
        conversation_ref: randomUUID(),
        reason: 'other',
        callback_phone: '030 23125736',
        ...(fallback === undefined ? {} : { callback_phone_fallback: fallback }),
      });
    expect(await open()).toMatchObject({ has_callback_number: false });
    const said = await open('030 23125 737');
    expect(said).toMatchObject({ has_callback_number: true, dropped_count: 0 });
    expect(await storedTicket(reader, own.tenantId, said.ticket_id)).toMatchObject({
      callback_phone: '030 23125 737',
      callback_phone_key: '493023125737',
    });
  });

  it('the report by order number names a ticket that is the last trace on the order', async () => {
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 729' });
    await deliver(shop, orderId);
    const byOrder = { scope: 'order', order_id: orderId, actor: ERASURE_OWNER } as const;
    await erase(shop.tenantId, byOrder);
    const phone = '+49 30 23125 730';
    const late = await ticketWith(shop.tenantId, { callback_phone: phone, order_id: orderId });
    const order_number = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ order_number: string }>(
        'select order_number from orders where id = $1',
        [orderId],
      );
      return res.rows[0]?.order_number ?? '';
    });

    for (const lookup of [
      { by: 'order_number', order_number },
      { by: 'phone', phone },
    ] as const) {
      const report = await withTenant(shop.tenantId, (tx) => readCustomerData(tx, lookup));
      expect(CustomerDataReportSchema.parse(report)).toEqual(report);
      expect(report.orders).toEqual([
        expect.objectContaining({ order_id: orderId, contact_name: null, position_notes: [] }),
      ]);
      expect(report.callback_tickets?.map((ticket) => ticket.ticket_id)).toEqual([late]);
    }
    const foreign = await withTenant(other.tenantId, (tx) =>
      readCustomerData(tx, { by: 'order_number', order_number }),
    );
    expect(foreign.callback_tickets).toBeUndefined();
    expect(await erase(other.tenantId, byOrder)).toEqual({ ok: false, error: 'not_found' });
    expect(await exists(shop.tenantId, late)).toBe(true);
  });

  it('keeps the ticket when only the customer entry goes, and while an order is open', async () => {
    const phone = '+49 30 23125 725';
    await createDelivery(shop, { phone, remember: 'yes' });
    const id = await ticketWith(shop.tenantId, { callback_phone: phone });
    expect(
      await erase(shop.tenantId, { scope: 'all_by_phone', phone, actor: ERASURE_OWNER }),
    ).toEqual({ ok: false, error: 'order_open' });
    expect(await exists(shop.tenantId, id)).toBe(true);

    expect(
      await erase(shop.tenantId, { scope: 'customer_entry', phone, actor: ERASURE_OWNER }),
    ).toEqual({ ok: true, customer_entries: 1, orders: 0 });
    expect(await exists(shop.tenantId, id)).toBe(true);
  });

  it('erases a restored ticket again from the register, only in its own restaurant', async () => {
    const id = await ticketWith(shop.tenantId, { callback_phone: '+49 30 23125 726' });
    const replay = (tenantId: string) =>
      withTenant(tenantId, (tx) =>
        replayErasures(
          tx,
          { targets: [{ target_kind: 'callback_ticket', target_id: id }], actor: 'system' },
          erasureDeps,
        ),
      );
    expect(await replay(other.tenantId)).toEqual({ ok: true, customer_entries: 0, orders: 0 });
    expect(await exists(shop.tenantId, id)).toBe(true);
    expect(await replay(shop.tenantId)).toEqual({
      ok: true,
      customer_entries: 0,
      orders: 0,
      callback_tickets: 1,
    });
    expect(await exists(shop.tenantId, id)).toBe(false);
    expect(await ticketEntriesOf(shop.tenantId)).toContain(id);
    expect(await replay(shop.tenantId)).toEqual({ ok: true, customer_entries: 0, orders: 0 });
  });

  it('the report names the tickets of a number and of an order, and nothing of another restaurant', async () => {
    const phone = '+49 30 23125 727';
    const orderId = await createDelivery(shop, { phone });
    const attached = await ticketWith(shop.tenantId, { order_id: orderId });
    const later = new Date(erasureDeps.now().getTime() + 60_000);
    const own = await openTicket(
      shop.tenantId,
      {
        conversation_ref: randomUUID(),
        reason: 'large_order',
        callback_phone: phone,
        draft: {
          contact_name: 'Testkundin Zettel (erfunden)',
          items: [{ item_id: shop.itemId, variant_id: shop.variantId, quantity: 2 }],
          delivery_address: { street: 'Zettelgasse (erfunden)', house_number: '8Q' },
        },
      },
      later,
    );

    const report = await withTenant(shop.tenantId, (tx) =>
      readCustomerData(tx, { by: 'phone', phone }),
    );
    expect(CustomerDataReportSchema.parse(report)).toEqual(report);
    expect(report.callback_tickets).toEqual([
      {
        ticket_id: own.ticket_id,
        created_at: later.toISOString(),
        resolved_at: null,
        reason: 'large_order',
        callback_phone: phone,
        contact_name: 'Testkundin Zettel (erfunden)',
        street: 'Zettelgasse (erfunden)',
        house_number: '8Q',
        postal_code: null,
        city_district: null,
        floor: null,
        item_count: 1,
      },
      expect.objectContaining({ ticket_id: attached, callback_phone: null, item_count: 0 }),
    ]);

    const orderNumber = report.orders[0]?.order_number;
    if (orderNumber === undefined) throw new Error('Auskunft ohne Bestellung');
    const byOrder = await withTenant(shop.tenantId, (tx) =>
      readCustomerData(tx, { by: 'order_number', order_number: orderNumber }),
    );
    expect(byOrder.callback_tickets?.map((ticket) => ticket.ticket_id)).toEqual([attached]);

    const foreign = await withTenant(other.tenantId, (tx) =>
      readCustomerData(tx, { by: 'phone', phone }),
    );
    expect(foreign).toEqual({ customer: null, orders: [] });
  });
});
