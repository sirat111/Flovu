import { readCallbackTickets, resolveCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { CallbackTicketListSchema, type CallbackTicketList } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  savedQuote,
  saveQuote,
} from './helpers/stored-quotes.js';
import { openTicket } from './helpers/stored-tickets.js';

// Leseweg der Rueckruf-Zettel fuer Annahme und Inhaber (ADR 0074): offene zuerst, der am laengsten wartende oben; dazu
// die zuletzt erledigten, damit ein Fehltipp auffaellt. Beide Listen sind gedeckelt, ein abgeschnittener offener Zettel
// wird gezaehlt. Ein Restaurant sieht nur seine. Laufzeitrolle, erfundene Daten.

const DAY_MINUTES = 24 * 60;
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000711';
const at = (minutes: number) => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

describe('readCallbackTickets', () => {
  let migrator: DbClient;
  let shop: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  beforeEach(async () => {
    shop = await seedQuoteFixture(migrator, 'Zettel-Liste (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function listAt(
    tenantId: string,
    now: Date,
    limits?: { readonly open: number; readonly resolved: number },
  ): Promise<CallbackTicketList> {
    const list = await withTenant(tenantId, (tx) => readCallbackTickets(tx, now, limits));
    return CallbackTicketListSchema.parse(list);
  }

  async function ticketAt(minutes: number, input: Record<string, unknown> = {}): Promise<string> {
    const opened = await openTicket(
      shop.tenantId,
      { conversation_ref: randomUUID(), reason: 'other', ...input },
      at(minutes),
    );
    return opened.ticket_id;
  }

  const resolveAt = (ticketId: string, minutes: number) =>
    withTenant(shop.tenantId, (tx) =>
      resolveCallbackTicket(tx, { ticket_id: ticketId, actor: STAFF }, fixedDeps(at(minutes))),
    );

  it('an empty restaurant has empty lists', async () => {
    expect(await listAt(shop.tenantId, at(0))).toEqual({
      open: [],
      open_more: 0,
      resolved: [],
      checked_at: at(0).toISOString(),
    });
  });

  it('shows everything a person needs to call back', async () => {
    const id = await ticketAt(0, {
      reason: 'large_order',
      callback_phone: '+49 30 23125 771',
      incomplete: true,
      draft: {
        order_type: 'delivery',
        contact_name: 'Testkunde Liste (erfunden)',
        delivery_address: { street: 'Probeweg (erfunden)', postal_code: '99901' },
      },
    });
    expect((await listAt(shop.tenantId, at(1))).open).toEqual([
      {
        ticket_id: id,
        created_at: at(0).toISOString(),
        resolved_at: null,
        reason: 'large_order',
        callback_phone: '+49 30 23125 771',
        incomplete: true,
        order: null,
        draft: {
          order_type: 'delivery',
          contact_name: 'Testkunde Liste (erfunden)',
          delivery_address: { street: 'Probeweg (erfunden)', postal_code: '99901' },
        },
      },
    ]);
  });

  it('names the order of the conversation instead of a draft', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(shop.tenantId, conversation, pickupDraft([{ dish: shop.pizza }]), at(0)),
    );
    const created = createdFromQuote(
      await orderFromQuote(shop.tenantId, quote.quote_id, conversation, at(0)),
    );
    await openTicket(shop.tenantId, {
      conversation_ref: conversation,
      reason: 'complaint',
      order_id: created.order_id,
    });
    const [ticket] = (await listAt(shop.tenantId, at(1))).open;
    expect(ticket).toMatchObject({ draft: null, order: { order_id: created.order_id } });
    expect(ticket?.order?.order_number).toMatch(/^[0-9]+$/);
  });

  it('puts the longest waiting first, and the last resolved first below', async () => {
    const first = await ticketAt(0);
    const second = await ticketAt(1);
    const [early, late] = [await ticketAt(2), await ticketAt(3)];
    await resolveAt(early, 10);
    await resolveAt(late, 20);
    const list = await listAt(shop.tenantId, at(21));
    expect(list.open.map((ticket) => ticket.ticket_id)).toEqual([first, second]);
    expect(list.resolved.map((ticket) => ticket.ticket_id)).toEqual([late, early]);
    expect(list.resolved[0]?.resolved_at).toBe(at(20).toISOString());
  });

  it('caps both lists and counts what is left open', async () => {
    const ids = [await ticketAt(0), await ticketAt(1), await ticketAt(2)];
    const done = [await ticketAt(3), await ticketAt(4)];
    for (const id of done) await resolveAt(id, 5);
    const list = await listAt(shop.tenantId, at(6), { open: 2, resolved: 1 });
    // Der neueste Rueckruf ist immer dabei; abgeschnitten wird, was am laengsten liegt.
    expect(list.open.map((ticket) => ticket.ticket_id)).toEqual(ids.slice(1));
    expect(list.open_more).toBe(1);
    expect(list.resolved).toHaveLength(1);
  });

  it('names a ticket once when somebody resolves it while the list is read', async () => {
    const id = await ticketAt(0);
    let read = false;
    const list = await withTenant(shop.tenantId, (tx) =>
      readCallbackTickets(
        new Proxy(tx, {
          get(target, prop, receiver) {
            if (prop !== 'execute') return Reflect.get(target, prop, receiver);
            return async (...args: unknown[]) => {
              // @ts-expect-error — Spread auf die Overload-Signatur ist fuer den Proxy nicht ausdrueckbar.
              const res: unknown = await target.execute(...args);
              if (!read) {
                read = true;
                await resolveAt(id, 1);
              }
              return res;
            };
          },
        }),
        at(2),
      ),
    );
    expect(list.open.map((ticket) => ticket.ticket_id)).toEqual([id]);
    expect(list.resolved).toEqual([]);
  });

  it('drops a resolved ticket past its retention, and keeps an open one until it is erased', async () => {
    const open = await ticketAt(0);
    const done = await ticketAt(0);
    await resolveAt(done, 1);
    const edge = await listAt(shop.tenantId, at(1 + 7 * DAY_MINUTES));
    expect(edge.resolved.map((ticket) => ticket.ticket_id)).toEqual([done]);
    expect((await listAt(shop.tenantId, at(2 + 7 * DAY_MINUTES))).resolved).toEqual([]);
    const old = await listAt(shop.tenantId, at(31 * DAY_MINUTES));
    expect(old.open.map((ticket) => ticket.ticket_id)).toEqual([open]);
  });

  it('an unreadable draft costs only itself: the ticket stays, marked as incomplete', async () => {
    const id = await ticketAt(0);
    const fine = await ticketAt(1);
    await runAsTenant(migrator, shop.tenantId, () =>
      migrator.query(
        `insert into callback_tickets
           (tenant_id, id, conversation_ref, reason, draft, incomplete, created_at)
         values ($1, $2, $3, 'other', '{"order_type":"unbekannt"}'::jsonb, false, $4)`,
        [shop.tenantId, randomUUID(), randomUUID(), at(2)],
      ),
    );
    const list = await listAt(shop.tenantId, at(3));
    expect(list.open.map((ticket) => ticket.ticket_id).slice(0, 2)).toEqual([id, fine]);
    expect(list.open[2]).toMatchObject({ draft: null, incomplete: true });
  });

  it('a restaurant never sees the tickets of another', async () => {
    const other = await seedQuoteFixture(migrator, 'Zettel-Liste B (erfunden)');
    const mine = await ticketAt(0);
    await openTicket(other.tenantId, { conversation_ref: randomUUID(), reason: 'language' });
    const list = await listAt(shop.tenantId, at(1));
    expect(list.open.map((ticket) => ticket.ticket_id)).toEqual([mine]);
    expect(list.open_more).toBe(0);
  });
});
