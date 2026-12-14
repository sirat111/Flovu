import {
  attachOrderToCallbackTicket,
  openCallbackTicket,
  resolveCallbackTicket,
  supersedeConversationQuotes,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  SavedQuoteDraftSchema,
  type CallbackDraft,
  type ResolveCallbackTicketResult,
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
import { barrieredTx, makeBarrier } from './helpers/barrier.js';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { orderTableCounts, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  deliveryDraft,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  QUOTE_CONTACT_NAME,
  QUOTE_HOUSE_NUMBER,
  QUOTE_NOTE,
  QUOTE_STREET,
  savedQuote,
  saveQuote,
} from './helpers/stored-quotes.js';
import { openTicket, storedTicket, storedTickets } from './helpers/stored-tickets.js';

// Der Rueckruf-Zettel im Kern (ADR 0074): genau einer je Gespraech, eine Wiederholung liefert denselben; angehaengt wird
// die Bestellung des Gespraechs, sonst das gueltige Angebot, sonst der Entwurf des Kanals, sonst das juengste Angebot.
// Kennungen prueft der Kern gegen die Karte. Der Zettel ist keine Bestellung: Er schreibt weder Bestellung noch
// Ereignis. Erledigen darf nur ein Mensch. Zwei Restaurants sehen nichts voneinander. Laufzeitrolle, erfundene Daten.

const PHONE = '+49 30 23125 711';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000701';

describe('callback tickets', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Zettel A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Zettel B (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (minutes: number): Date => minutesAfter(TUESDAY_NOON_BERLIN, minutes);

  function line(dish: QuoteFixture['pizza'], quantity = 1) {
    return { item_id: dish.itemId, variant_id: dish.variantId, quantity };
  }

  function resolve(
    tenantId: string,
    ticketId: string,
    actor: string,
    now = at(5),
  ): Promise<ResolveCallbackTicketResult> {
    return withTenant(tenantId, (tx) =>
      resolveCallbackTicket(tx, { ticket_id: ticketId, actor }, fixedDeps(now)),
    );
  }

  it('opens a ticket with reason, number and search key, and writes neither order nor event', async () => {
    const before = await orderTableCounts(migrator, a.tenantId);
    const conversation = randomUUID();
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'complaint',
      callback_phone: PHONE,
    });

    expect(opened).toMatchObject({ created: true, has_callback_number: true, dropped_count: 0 });
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toEqual({
      id: opened.ticket_id,
      conversation_ref: conversation,
      reason: 'complaint',
      callback_phone: PHONE,
      callback_phone_key: '493023125711',
      draft: null,
      incomplete: false,
      order_id: null,
      created_at: TUESDAY_NOON_BERLIN,
      resolved_at: null,
    });
    expect(await orderTableCounts(migrator, a.tenantId)).toEqual(before);
  });

  it.each([
    ['without a number', undefined, false],
    ['with words instead of a number', 'anonym', true],
    ['with words next to the number', '+49 30 23125 711, nach 18 Uhr', true],
    ['with a time behind the number', '030 23125711 18.30', true],
    ['with a span of hours behind the number', '030 23125711 18-20', true],
    ['with half a number', '0176 3', true],
    ['with more digits than a number has', '0176 1234 5678 9012 3456', true],
  ])('%s the ticket has none and says so', async (_label, phone, incomplete) => {
    const opened = await openTicket(a.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
      ...(phone === undefined ? {} : { callback_phone: phone }),
    });
    expect(opened.has_callback_number).toBe(false);
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      callback_phone: null,
      callback_phone_key: null,
      incomplete,
    });
  });

  it('keeps that the channel could not read everything', async () => {
    const opened = await openTicket(a.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
      incomplete: true,
    });
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      incomplete: true,
    });
  });

  it('a draft without dishes does not hide the dishes of the youngest quote', async () => {
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)));
    await withTenant(a.tenantId, (tx) =>
      supersedeConversationQuotes(tx, { conversation_ref: conversation }, fixedDeps(at(1))),
    );
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      draft: { contact_name: 'Neuer Testname (erfunden)' },
    });
    const draft = (await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft;
    expect(draft).toMatchObject({
      contact_name: 'Neuer Testname (erfunden)',
      order_type: 'pickup',
      items: [expect.objectContaining({ quantity: expect.any(Number) as number })],
    });
  });

  it('a partial address replaces the one of the quote and is flagged', async () => {
    const conversation = randomUUID();
    savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        deliveryDraft([{ dish: a.pizza, quantity: 3 }]),
        at(0),
      ),
    );
    await withTenant(a.tenantId, (tx) =>
      supersedeConversationQuotes(tx, { conversation_ref: conversation }, fixedDeps(at(1))),
    );
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      draft: { delivery_address: { postal_code: '99902' } },
    });
    const stored = await storedTicket(reader, a.tenantId, opened.ticket_id);
    expect(stored).toMatchObject({
      incomplete: true,
      draft: { order_type: 'delivery', contact_name: QUOTE_CONTACT_NAME },
    });
    expect(stored?.draft).toHaveProperty('delivery_address', { postal_code: '99902' });
  });

  it('an unreadable stored quote costs its draft, never the ticket', async () => {
    const conversation = randomUUID();
    const quote = savedQuote(
      await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)),
    );
    await runAsTenant(migrator, a.tenantId, () =>
      migrator.query(
        `update order_quotes set draft = '{"items": 7}'::jsonb, superseded_at = created_at where id = $1`,
        [quote.quote_id],
      ),
    );
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      callback_phone: PHONE,
    });
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      callback_phone: PHONE,
      draft: null,
      incomplete: true,
    });
  });

  it('returns the same ticket for the same conversation and changes nothing', async () => {
    const conversation = randomUUID();
    const first = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'allergy',
      callback_phone: PHONE,
    });
    const again = await openTicket(
      a.tenantId,
      { conversation_ref: conversation.toUpperCase(), reason: 'other' },
      at(3),
    );
    expect(again).toEqual({ ...first, created: false });
    expect(await storedTicket(reader, a.tenantId, first.ticket_id)).toMatchObject({
      reason: 'allergy',
      created_at: TUESDAY_NOON_BERLIN,
    });
  });

  it('a repeated call adds a missing number, once, and changes nothing else', async () => {
    const conversation = randomUUID();
    const first = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'allergy',
    });
    expect(first).toMatchObject({ has_callback_number: false, number_added: false });
    const again = (phone: string) =>
      openTicket(
        a.tenantId,
        { conversation_ref: conversation, reason: 'other', callback_phone: phone },
        at(3),
      );
    expect(await again('anonym')).toMatchObject({
      has_callback_number: false,
      number_added: false,
    });
    expect(await again(PHONE)).toEqual({
      ...first,
      created: false,
      has_callback_number: true,
      number_added: true,
    });
    expect(await again('+49 30 23125 712')).toMatchObject({
      has_callback_number: true,
      number_added: false,
    });
    expect(await storedTicket(reader, a.tenantId, first.ticket_id)).toMatchObject({
      reason: 'allergy',
      callback_phone: PHONE,
      callback_phone_key: '493023125711',
      created_at: TUESDAY_NOON_BERLIN,
    });
  });

  it('adds no number to a resolved ticket', async () => {
    const conversation = randomUUID();
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
    });
    await resolve(a.tenantId, opened.ticket_id, STAFF);
    expect(
      await openTicket(a.tenantId, {
        conversation_ref: conversation,
        reason: 'other',
        callback_phone: PHONE,
      }),
    ).toMatchObject({ has_callback_number: false, number_added: false, resolved: true });
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      callback_phone: null,
      callback_phone_key: null,
    });
  });

  it('adds the number only to the ticket of its own restaurant', async () => {
    const conversation = randomUUID();
    const ofA = await openTicket(a.tenantId, { conversation_ref: conversation, reason: 'other' });
    await openTicket(b.tenantId, { conversation_ref: conversation, reason: 'other' });
    await openTicket(b.tenantId, {
      conversation_ref: conversation,
      reason: 'other',
      callback_phone: PHONE,
    });
    expect((await storedTicket(reader, a.tenantId, ofA.ticket_id))?.callback_phone).toBeNull();
  });

  it('opens one ticket when two calls arrive at the same moment', async () => {
    const conversation = randomUUID();
    const barrier = makeBarrier(2);
    const open = () =>
      withTenant(a.tenantId, (tx) =>
        openCallbackTicket(
          barrieredTx(tx, barrier),
          { conversation_ref: conversation, reason: 'technical' },
          fixedDeps(TUESDAY_NOON_BERLIN),
        ),
      );
    const opened = (await Promise.all([open(), open()])).map((result) => {
      if (!result.ok) throw new Error('expected a ticket');
      return result;
    });
    expect(new Set(opened.map((result) => result.ticket_id)).size).toBe(1);
    expect(opened.map((result) => result.created).sort()).toEqual([false, true]);
  });

  it('attaches the valid quote, without note and phone number, before any other draft', async () => {
    const conversation = randomUUID();
    savedQuote(
      await saveQuote(
        a.tenantId,
        conversation,
        deliveryDraft([{ dish: a.pizza, quantity: 2, option_ids: [a.pizzaOptions.basil] }]),
        at(0),
      ),
    );
    const opened = await openTicket(
      a.tenantId,
      {
        conversation_ref: conversation,
        reason: 'asked_for_human',
        draft: { order_type: 'pickup', items: [line(a.drink)] },
      },
      at(1),
    );
    const stored = await storedTicket(reader, a.tenantId, opened.ticket_id);
    expect(stored?.draft).toEqual({
      order_type: 'delivery',
      items: [{ ...line(a.pizza, 2), option_ids: [a.pizzaOptions.basil] }],
      contact_name: QUOTE_CONTACT_NAME,
      delivery_address: {
        street: QUOTE_STREET,
        house_number: QUOTE_HOUSE_NUMBER,
        postal_code: '99901',
      },
    });
    expect(JSON.stringify(stored)).not.toContain(QUOTE_NOTE);
    // Die KI nannte danach etwas anderes; der Mensch soll nachfragen.
    expect(stored?.incomplete).toBe(true);
  });

  // Der Anrufer hat diese Adresse nicht genannt; der Mensch soll sie abfragen, nicht vorlesen (E25).
  it('marks an address the server looked up, and drops the mark with the address', async () => {
    const looked = SavedQuoteDraftSchema.parse({
      ...deliveryDraft([{ dish: a.pizza, quantity: 2 }]),
      delivery_address_remembered: true,
    });
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, looked, at(0)));
    const opened = await openTicket(
      a.tenantId,
      { conversation_ref: conversation, reason: 'other' },
      at(1),
    );
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toMatchObject({
      delivery_address: { house_number: QUOTE_HOUSE_NUMBER },
      delivery_address_remembered: true,
    });

    const marks = async (draft: CallbackDraft) => {
      const other = randomUUID();
      savedQuote(await saveQuote(a.tenantId, other, looked, at(0)));
      // Lange nach dem Angebot: Was der Kanal nennt, geht vor.
      const ticket = await openTicket(
        a.tenantId,
        { conversation_ref: other, reason: 'other', draft },
        at(60),
      );
      return (await storedTicket(reader, a.tenantId, ticket.ticket_id))?.draft;
    };
    expect(await marks({ contact_name: 'Testkund' })).toHaveProperty('delivery_address_remembered');
    const named = { street: 'Neugasse (erfunden)', house_number: '2', postal_code: '99901' };
    expect(await marks({ delivery_address: named })).not.toHaveProperty(
      'delivery_address_remembered',
    );
    // Die KI kennt nur die Strasse; nennt sie genau diese, ist das keine neue Adresse.
    expect(await marks({ delivery_address: { street: QUOTE_STREET } })).toMatchObject({
      delivery_address: { street: QUOTE_STREET, house_number: QUOTE_HOUSE_NUMBER },
      delivery_address_remembered: true,
    });
    const echo = randomUUID();
    savedQuote(await saveQuote(a.tenantId, echo, looked, at(0)));
    const echoed = await openTicket(
      a.tenantId,
      {
        conversation_ref: echo,
        reason: 'other',
        draft: { delivery_address: { street: QUOTE_STREET } },
      },
      at(1),
    );
    expect((await storedTicket(reader, a.tenantId, echoed.ticket_id))?.incomplete).toBe(false);
    expect(await marks({ order_type: 'pickup' })).not.toHaveProperty('delivery_address_remembered');
  });

  it('adds the name of the channel to a valid quote without one, and flags nothing', async () => {
    const conversation = randomUUID();
    const { contact_name: _name, ...nameless } = pickupDraft([{ dish: a.pizza }]);
    savedQuote(await saveQuote(a.tenantId, conversation, nameless, at(0)));
    const opened = await openTicket(
      a.tenantId,
      {
        conversation_ref: conversation,
        reason: 'other',
        draft: { order_type: 'pickup', contact_name: 'Zettel Nachgenannt (erfunden)' },
      },
      at(1),
    );
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      incomplete: false,
      draft: { items: [line(a.pizza)], contact_name: 'Zettel Nachgenannt (erfunden)' },
    });
  });

  it('an address named after a superseded pickup quote does not stand next to "pickup"', async () => {
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)));
    const opened = await openTicket(
      a.tenantId,
      {
        conversation_ref: conversation,
        reason: 'other',
        draft: { delivery_address: { postal_code: '99902' } },
      },
      at(11),
    );
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toEqual({
      items: [line(a.pizza)],
      contact_name: QUOTE_CONTACT_NAME,
      delivery_address: { postal_code: '99902' },
    });
  });

  it.each([
    ['superseded', 2],
    ['expired', 11],
  ] as const)('prefers the draft of the channel to a %s quote', async (kind, minutes) => {
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)));
    if (kind === 'superseded') {
      await withTenant(a.tenantId, (tx) =>
        supersedeConversationQuotes(tx, { conversation_ref: conversation }, fixedDeps(at(1))),
      );
    }
    // Die Gerichte der KI gelten; der Name, den sie nicht nennt, bleibt aus dem Angebot.
    const draft: CallbackDraft = { items: [line(a.drink, 3)] };
    const opened = await openTicket(
      a.tenantId,
      { conversation_ref: conversation, reason: 'other', draft },
      at(minutes),
    );
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toEqual({
      ...draft,
      order_type: 'pickup',
      contact_name: QUOTE_CONTACT_NAME,
    });
  });

  it('falls back to the youngest quote when the channel has no draft', async () => {
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)));
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.drink }]), at(1)));
    const opened = await openTicket(
      a.tenantId,
      // Ein Entwurf ohne Angabe zaehlt wie keiner.
      { conversation_ref: conversation, reason: 'other', draft: {} },
      at(15),
    );
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toMatchObject({
      items: [line(a.drink)],
    });
  });

  it('drops what the menu does not know and keeps the rest', async () => {
    const opened = await openTicket(a.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'not_understood',
      draft: {
        order_type: 'pickup',
        items: [
          { ...line(a.pizza), option_ids: [a.pizzaOptions.basil, a.pricelessOption] },
          { ...line(a.drink), variant_id: a.pizza.variantId },
          line(b.pizza),
          { ...line(a.drink), choice_ids: [randomUUID()], removed_ingredient_ids: [randomUUID()] },
        ],
      },
    });
    expect(opened.dropped_count).toBe(5);
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.incomplete).toBe(true);
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toEqual({
      order_type: 'pickup',
      items: [{ ...line(a.pizza), option_ids: [a.pizzaOptions.basil] }, line(a.drink)],
    });
  });

  it('keeps no draft when nothing of it is known', async () => {
    const opened = await openTicket(a.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
      draft: { items: [line(b.pizza)] },
    });
    expect(opened.dropped_count).toBe(1);
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.draft).toBeNull();
  });

  async function orderOf(shop: QuoteFixture, conversation: string): Promise<string> {
    const quote = savedQuote(
      await saveQuote(shop.tenantId, conversation, pickupDraft([{ dish: shop.pizza }]), at(0)),
    );
    return createdFromQuote(
      await orderFromQuote(shop.tenantId, quote.quote_id, conversation, at(1)),
    ).order_id;
  }

  it('names the order of the conversation instead of a draft', async () => {
    const conversation = randomUUID();
    const orderId = await orderOf(a, conversation);
    const opened = await openTicket(
      a.tenantId,
      {
        conversation_ref: conversation,
        reason: 'change_or_cancel',
        order_id: orderId,
        draft: { items: [line(a.drink)] },
      },
      at(2),
    );
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      order_id: orderId,
      draft: null,
    });
  });

  it('an order created later replaces the draft, once', async () => {
    const conversation = randomUUID();
    const orderId = await orderOf(a, conversation);
    const opened = await openTicket(a.tenantId, {
      conversation_ref: conversation,
      reason: 'technical',
      draft: { items: [line(a.drink)] },
    });
    const attach = (tenantId: string, id: string) =>
      withTenant(tenantId, (tx) =>
        attachOrderToCallbackTicket(tx, { conversation_ref: conversation, order_id: id }),
      );

    expect(await attach(b.tenantId, orderId)).toBe(false);
    expect(await attach(a.tenantId, orderId)).toBe(true);
    const other = await orderOf(a, randomUUID());
    expect(await attach(a.tenantId, other)).toBe(false);
    expect(await storedTicket(reader, a.tenantId, opened.ticket_id)).toMatchObject({
      order_id: orderId,
      draft: null,
    });
  });

  it('attaching without a ticket changes nothing', async () => {
    const conversation = randomUUID();
    const orderId = await orderOf(a, conversation);
    expect(
      await withTenant(a.tenantId, (tx) =>
        attachOrderToCallbackTicket(tx, { conversation_ref: conversation, order_id: orderId }),
      ),
    ).toBe(false);
  });

  it('only a person resolves a ticket, once', async () => {
    const opened = await openTicket(a.tenantId, {
      conversation_ref: randomUUID(),
      reason: 'other',
    });
    for (const actor of ['voice', 'system', 'kein akteur']) {
      expect(await resolve(a.tenantId, opened.ticket_id, actor), actor).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    }
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.resolved_at).toBeNull();

    expect(await resolve(a.tenantId, opened.ticket_id, STAFF)).toEqual({ ok: true, changed: true });
    expect(await resolve(a.tenantId, opened.ticket_id, STAFF, at(9))).toEqual({
      ok: true,
      changed: false,
    });
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.resolved_at).toEqual(at(5));
  });

  it('resolves even when the clock went back', async () => {
    const opened = await openTicket(
      a.tenantId,
      { conversation_ref: randomUUID(), reason: 'other' },
      at(10),
    );
    expect(await resolve(a.tenantId, opened.ticket_id, STAFF, at(5))).toEqual({
      ok: true,
      changed: true,
    });
    expect((await storedTicket(reader, a.tenantId, opened.ticket_id))?.resolved_at).toEqual(at(10));
  });

  it('keeps the tickets of two restaurants apart, even in the same conversation', async () => {
    const conversation = randomUUID();
    savedQuote(await saveQuote(a.tenantId, conversation, pickupDraft([{ dish: a.pizza }]), at(0)));
    const ofA = await openTicket(a.tenantId, { conversation_ref: conversation, reason: 'other' });
    const ofB = await openTicket(b.tenantId, {
      conversation_ref: conversation,
      reason: 'discount',
    });

    expect(ofB.created).toBe(true);
    expect(ofB.ticket_id).not.toBe(ofA.ticket_id);
    // Das Angebot von A haengt nie am Zettel von B.
    expect((await storedTicket(reader, b.tenantId, ofB.ticket_id))?.draft).toBeNull();
    expect((await storedTickets(reader, b.tenantId)).map((t) => t.id)).not.toContain(ofA.ticket_id);
    expect(await resolve(b.tenantId, ofA.ticket_id, STAFF)).toEqual({
      ok: false,
      error: 'not_found',
    });
    expect((await storedTicket(reader, a.tenantId, ofA.ticket_id))?.resolved_at).toBeNull();
  });

  it('never attaches the order of another restaurant', async () => {
    const foreign = await orderOf(b, randomUUID());
    const conversation = randomUUID();
    await expect(
      openTicket(a.tenantId, {
        conversation_ref: conversation,
        reason: 'other',
        order_id: foreign,
      }),
    ).rejects.toThrow();
    expect(
      (await storedTickets(reader, a.tenantId)).some((t) => t.conversation_ref === conversation),
    ).toBe(false);
  });

  it('rejects a free-text reason and a draft with a note', async () => {
    const open = (input: object) =>
      withTenant(a.tenantId, (tx) =>
        // @ts-expect-error — bewusst eine Eingabe, die der Typ nicht zulaesst.
        openCallbackTicket(tx, input, fixedDeps(TUESDAY_NOON_BERLIN)),
      );
    const base = { conversation_ref: randomUUID(), reason: 'other' };
    for (const input of [
      { ...base, reason: 'Gast hat eine Allergie (erfunden)' },
      { ...base, draft: { note: 'ohne Nuesse (erfunden)' } },
      { ...base, draft: { items: [{ ...line(a.pizza), note: 'erfunden' }] } },
    ]) {
      expect(await open(input)).toEqual({ ok: false, error: 'invalid_input' });
    }
  });
});
