import {
  eraseCustomerData,
  resolveCallbackTicket,
  RetentionPassError,
  runRetentionPass,
  setTenantAreaCode,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  createDelivery,
  deletionLogOf,
  deliver,
  ERASURE_OWNER,
  ERASURE_STAFF,
  erasureEventsOf,
  type ErasureShop,
  personalDataOf,
  seedErasureShop,
} from './helpers/erasure-shop.js';
import { openTicket, storedTickets } from './helpers/stored-tickets.js';

// Loeschfrist der Rueckruf-Zettel (ADR 0074 B1): 7 Tage nach „erledigt“, spaetestens 30 Tage nach der Anlage, fest im
// Code. Sie trifft jeden Zettel, auch einen ohne Nummer und einen mit Bestellung, denn solche findet sonst niemand.
// Geloescht wird ueber den Loeschweg mit Registereintrag, ohne Ereignis; die Bestellung behaelt ihre Daten bis zu ihrer
// eigenen Frist. Offene Zettel, die die Frist loescht, nennt der Durchlauf je Restaurant mit Anzahl: Dort hat niemand
// zurueckgerufen. Erfundene Rufnummern aus +49 30 23125 xxx.

const DAY_MS = 24 * 60 * 60 * 1000;
const OPENED_AT = TUESDAY_NOON_BERLIN;

function daysLater(days: number, extraMs = 0): Date {
  return new Date(OPENED_AT.getTime() + days * DAY_MS + extraMs);
}

function pass(tenants: readonly string[], now: Date, batchSize?: number) {
  return runRetentionPass({
    now: () => now,
    listTenants: () => Promise.resolve(tenants),
    ...(batchSize === undefined ? {} : { batchSize }),
  });
}

describe('retention of callback tickets', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function ticket(
    shop: ErasureShop,
    extra: { readonly callback_phone?: string; readonly order_id?: string } = {},
  ): Promise<string> {
    const opened = await openTicket(shop.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
      ...extra,
    });
    return opened.ticket_id;
  }

  async function resolve(shop: ErasureShop, ticketId: string, at: Date): Promise<void> {
    const result = await withTenant(shop.tenantId, (tx) =>
      resolveCallbackTicket(tx, { ticket_id: ticketId, actor: ERASURE_STAFF }, { now: () => at }),
    );
    if (!result.ok) throw new Error(`Zettel nicht erledigt: ${result.error}`);
  }

  async function idsOf(shop: ErasureShop): Promise<readonly string[]> {
    return (await storedTickets(reader, shop.tenantId)).map((row) => row.id).sort();
  }

  async function registeredTickets(shop: ErasureShop): Promise<readonly string[]> {
    return (await deletionLogOf(migrator, shop.tenantId))
      .filter((entry) => entry.target_kind === 'callback_ticket')
      .map((entry) => entry.target_id)
      .sort();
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
    throw new Error('Die Durchsicht hat nie auf die Sperre gewartet');
  }

  it('erases a resolved ticket 7 days after it was resolved, and not before', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist erledigt (erfunden)');
    const id = await ticket(shop, { callback_phone: '+49 30 23125 731' });
    await resolve(shop, id, daysLater(2));

    expect(await pass([shop.tenantId], daysLater(9))).toMatchObject({ callback_tickets: 0 });
    expect(await idsOf(shop)).toEqual([id]);

    expect(await pass([shop.tenantId], daysLater(9, 1))).toEqual({
      tenants: 1,
      customer_entries: 0,
      orders: 0,
      callback_tickets: 1,
      skipped: 0,
      kept_open: [],
      open_tickets_erased: [],
    });
    expect(await idsOf(shop)).toEqual([]);
    expect(await registeredTickets(shop)).toEqual([id]);
    expect(await erasureEventsOf(reader, shop.tenantId)).toEqual([]);

    expect(await pass([shop.tenantId], daysLater(9, 1))).toMatchObject({ callback_tickets: 0 });
    expect(await registeredTickets(shop)).toEqual([id]);
  });

  it('erases an open ticket 30 days after it was opened, and names how many were still open', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist offen (erfunden)');
    const withPhone = await ticket(shop, { callback_phone: '+49 30 23125 732' });
    const withoutPhone = await ticket(shop);

    expect(await pass([shop.tenantId], daysLater(30))).toMatchObject({ callback_tickets: 0 });
    expect(await idsOf(shop)).toEqual([withPhone, withoutPhone].sort());

    expect(await pass([shop.tenantId], daysLater(30, 1))).toMatchObject({
      callback_tickets: 2,
      open_tickets_erased: [{ tenantId: shop.tenantId, tickets: 2 }],
    });
    expect(await idsOf(shop)).toEqual([]);
    expect(await registeredTickets(shop)).toEqual([withPhone, withoutPhone].sort());
  });

  it('erases a ticket resolved shortly before day 30 on day 30, not 7 days later, and does not count it as open', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Obergrenze (erfunden)');
    const id = await ticket(shop);
    await resolve(shop, id, daysLater(29));

    expect(await pass([shop.tenantId], daysLater(30, 1))).toMatchObject({
      callback_tickets: 1,
      open_tickets_erased: [],
    });
    expect(await idsOf(shop)).toEqual([]);
  });

  it('erases a ticket with an order and leaves the customer data of the order for their own time', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Bestellung (erfunden)');
    const open = await createDelivery(shop, { phone: '+49 30 23125 733', remember: 'no' });
    const id = await ticket(shop, { order_id: open });

    expect(await pass([shop.tenantId], daysLater(30, 1))).toMatchObject({
      orders: 0,
      callback_tickets: 1,
      open_tickets_erased: [{ tenantId: shop.tenantId, tickets: 1 }],
      kept_open: [],
    });
    expect(await registeredTickets(shop)).toEqual([id]);
    expect((await personalDataOf(reader, shop.tenantId, open)).details).toHaveLength(1);
  });

  it('counts an open ticket that goes with the customer data of its order before its own time', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Monat (erfunden)');
    await runAsTenant(migrator, shop.tenantId, () =>
      migrator.query(`update tenants set order_customer_data_retention_months = 1 where id = $1`, [
        shop.tenantId,
      ]),
    );
    const orderId = await createDelivery(shop, { phone: '+49 30 23125 734', remember: 'no' });
    await deliver(shop, orderId);
    // Die Bestellung ist vom 2026-10-06; der Zettel entsteht einen Tag vor ihrem Stichtag.
    const opened = await openTicket(
      shop.tenantId,
      { conversation_ref: randomUUID(), reason: 'other', order_id: orderId },
      new Date('2026-11-05T10:00:00.000Z'),
    );

    expect(await pass([shop.tenantId], new Date('2026-11-06T11:00:00.000Z'))).toMatchObject({
      orders: 1,
      callback_tickets: 1,
      open_tickets_erased: [{ tenantId: shop.tenantId, tickets: 1 }],
    });
    expect(await registeredTickets(shop)).toEqual([opened.ticket_id]);
  });

  it('works through more expired tickets than fit in one batch', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist viele (erfunden)');
    for (let index = 0; index < 5; index += 1) await ticket(shop);

    expect(await pass([shop.tenantId], daysLater(31), 2)).toMatchObject({
      callback_tickets: 5,
      open_tickets_erased: [{ tenantId: shop.tenantId, tickets: 5 }],
    });
    expect(await idsOf(shop)).toEqual([]);
  });

  it('erases only at the restaurants it goes through', async () => {
    const shopA = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist A (erfunden)');
    const shopB = await seedErasureShop(migrator, 'Test-Grill Zettelfrist B (erfunden)');
    const atA = await ticket(shopA, { callback_phone: '+49 30 23125 735' });
    const atB = await ticket(shopB, { callback_phone: '+49 30 23125 735' });

    expect(await pass([shopA.tenantId], daysLater(31))).toMatchObject({ callback_tickets: 1 });
    expect(await registeredTickets(shopA)).toEqual([atA]);
    expect(await idsOf(shopB)).toEqual([atB]);
    expect(await registeredTickets(shopB)).toEqual([]);

    // Die Kennung eines fremden Zettels loescht nichts, auch wenn er abgelaufen ist.
    const foreign = await withTenant(shopA.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        {
          scope: 'expired_ticket',
          ticket_id: atB,
          resolved_before: daysLater(31),
          opened_before: daysLater(31),
          actor: 'system',
        },
        { now: () => daysLater(31) },
      ),
    );
    expect(foreign).toEqual({ ok: false, error: 'not_found' });
    expect(await idsOf(shopB)).toEqual([atB]);
  });

  it('does not erase a ticket by its id when it is not expired before the given points in time', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Stichtag (erfunden)');
    const id = await ticket(shop);
    const result = await withTenant(shop.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        {
          scope: 'expired_ticket',
          ticket_id: id,
          resolved_before: daysLater(1),
          opened_before: OPENED_AT,
          actor: 'system',
        },
        { now: () => daysLater(1) },
      ),
    );
    expect(result).toEqual({ ok: false, error: 'not_found' });
    expect(await idsOf(shop)).toEqual([id]);
    expect(await registeredTickets(shop)).toEqual([]);
  });

  it('waits for a new area code and then erases the ticket it re-keyed', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Vorwahl (erfunden)');
    const id = await ticket(shop, { callback_phone: '23125 736' });

    const passing = await withTenant(shop.tenantId, async (tx) => {
      const set = await setTenantAreaCode(
        tx,
        { area_code: '30', role_of_caller: 'owner', actor: ERASURE_OWNER },
        { now: () => OPENED_AT },
      );
      if (!set.ok) throw new Error(`Vorwahl nicht gesetzt: ${set.error}`);
      const pidRes = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      const pid = pidRes.rows[0]?.pid;
      if (pid === undefined) throw new Error('pg_backend_pid lieferte keine Zeile');
      const started = pass([shop.tenantId], daysLater(31));
      await untilBlockedBy(pid);
      // In ein Objekt gefasst: `await` wartete sonst innerhalb der Sperre auf die Durchsicht.
      return { started };
    });
    expect(await passing.started).toMatchObject({ callback_tickets: 1 });
    expect(await registeredTickets(shop)).toEqual([id]);
  });

  it('counts the open tickets of each restaurant for itself', async () => {
    const shopA = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Anzahl A (erfunden)');
    const shopB = await seedErasureShop(migrator, 'Test-Grill Zettelfrist Anzahl B (erfunden)');
    await ticket(shopA);
    await ticket(shopB);
    await ticket(shopB);
    expect(await pass([shopA.tenantId, shopB.tenantId], daysLater(31))).toMatchObject({
      callback_tickets: 3,
      open_tickets_erased: [
        { tenantId: shopA.tenantId, tickets: 1 },
        { tenantId: shopB.tenantId, tickets: 2 },
      ],
    });
  });

  it('a step that fails does not keep the other one from erasing', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Schritt (erfunden)');
    const id = await ticket(shop);
    await runAsTenant(migrator, shop.tenantId, () =>
      migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, consent_logged_at, created_at, last_order_at)
         values ($1, $2, '+49 30 23125 737', '493023125737', $3, $3, $3)`,
        [randomUUID(), shop.tenantId, daysLater(-3000)],
      ),
    );
    // Jemand haelt den Zettel laenger als die Sperrfrist.
    const error = await withTenant(shop.tenantId, async (tx) => {
      await tx.execute(sql`select 1 from callback_tickets where id = ${id} for update`);
      return pass([shop.tenantId], daysLater(31)).catch((thrown: unknown) => thrown);
    });
    expect(error).toBeInstanceOf(RetentionPassError);
    if (!(error instanceof RetentionPassError)) return;
    expect(error.summary).toMatchObject({ callback_tickets: 0, customer_entries: 1 });
    expect(error.tenantFailures).toEqual([
      expect.objectContaining({ tenantId: shop.tenantId, steps: ['callback_tickets'] }),
    ]);
    expect(await idsOf(shop)).toEqual([id]);
  }, 20_000);

  it('names a failing restaurant once and still erases the tickets of the others', async () => {
    const shop = await seedErasureShop(migrator, 'Test-Pizzeria Zettelfrist Fehler (erfunden)');
    await ticket(shop);
    const missing = randomUUID();

    const error: unknown = await pass([missing, shop.tenantId], daysLater(31)).catch(
      (thrown: unknown) => thrown,
    );
    expect(error).toBeInstanceOf(RetentionPassError);
    if (!(error instanceof RetentionPassError)) return;
    expect(error.summary).toMatchObject({
      callback_tickets: 1,
      open_tickets_erased: [{ tenantId: shop.tenantId, tickets: 1 }],
    });
    // Je Restaurant genau ein Eintrag, auch wenn mehrere Schritte scheitern.
    expect(error.tenantFailures).toEqual([
      { tenantId: missing, steps: ['customer_data'], errorClass: 'other' },
    ]);
  });
});
