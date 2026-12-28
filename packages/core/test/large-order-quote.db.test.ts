import { createOrder, saveConversationQuote, setLargeOrderSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  type DbClient,
} from '@fluvo/db/testing';
import type { LargeOrderSettings, RequestedTime, SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { MONDAY_NOON } from './helpers/combo-order.js';
import { MONDAY, seedOfferShop } from './helpers/offer-shop.js';
import { seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  pickupDraft,
  QUOTE_CONTACT_NAME,
  quoteIdsOf,
  savedQuote,
  saveQuote,
  storedQuote,
  type DraftLine,
} from './helpers/stored-quotes.js';

// Grossbestellung im Gespraech (FA-01 9b): Ueber der Grenze des Restaurants entsteht weder Angebot noch Bestellung, ein
// Mensch uebernimmt; mit genug Vorlauf bleibt sie eine Vorbestellung wie jede andere. Die Annahme von Hand kennt die
// Grenze nicht. Offen ist dienstags 11 bis 22 Uhr. Als Laufzeitrolle, die Uhr hereingereicht, erfundene Daten.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000531';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000532';
const LARGE = { ok: false, error: 'large_order' };
const TONIGHT: RequestedTime = { date: '2026-10-06', time: '19:00' };
// Genau sieben Tage nach `TUESDAY_NOON_BERLIN`.
const IN_A_WEEK: RequestedTime = { date: '2026-10-13', time: '12:00' };
const WEEK_HOURS = 168;

describe('a large order in a conversation', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedQuoteFixture(migrator, 'Grossbestellung A');
    b = await seedQuoteFixture(migrator, 'Grossbestellung B');
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  const at = (requested_time: RequestedTime, ...lines: DraftLine[]): SavedQuoteDraft => ({
    ...pickupDraft(lines),
    requested_time,
  });
  const save = (f: QuoteFixture, draft: SavedQuoteDraft, conversation: string = randomUUID()) =>
    saveQuote(f.tenantId, conversation, draft, TUESDAY_NOON_BERLIN);
  const pizzas = (f: QuoteFixture, quantity: number) => pickupDraft([{ dish: f.pizza, quantity }]);

  async function bounds(tenantId: string, values: LargeOrderSettings): Promise<void> {
    const result = await withTenant(tenantId, (tx) =>
      setLargeOrderSettings(tx, { ...values, role: 'owner', actor: OWNER }),
    );
    if (!result.ok) throw new Error(`setLargeOrderSettings: ${result.error}`);
  }

  async function ordersOf(tenantId: string): Promise<number> {
    return runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ n: number }>(`select count(*)::int as n from orders`);
      return res.rows[0]?.n ?? -1;
    });
  }

  it('is taken with thirty items and refused with one more, drinks included', async () => {
    const f = await seedQuoteFixture(migrator, 'Grossbestellung Grenze');
    const taken = await save(
      f,
      pickupDraft([
        { dish: f.pizza, quantity: 10, option_ids: [f.pizzaOptions.basil, f.pizzaOptions.onion] },
        { dish: f.drink, quantity: 20 },
      ]),
    );
    expect(taken.ok).toBe(true);
    const refused = await save(
      f,
      pickupDraft([
        { dish: f.pizza, quantity: 10 },
        { dish: f.drink, quantity: 21 },
      ]),
    );
    expect(refused).toEqual(LARGE);
  });

  it('saves nothing and makes the earlier quote invalid, like every refusal', async () => {
    const conversation = randomUUID();
    const first = savedQuote(await save(a, pizzas(a, 30), conversation));
    const before = await quoteIdsOf(reader, a.tenantId);
    expect(await save(a, pizzas(a, 31), conversation)).toEqual(LARGE);
    expect(await quoteIdsOf(reader, a.tenantId)).toEqual(before);
    expect((await storedQuote(reader, a.tenantId, first.quote_id))?.superseded_at).not.toBeNull();
  });

  it('becomes a pre-order with enough lead time and is refused for tonight', async () => {
    const large = { dish: a.pizza, quantity: 40 };
    expect(await save(a, at(TONIGHT, large))).toEqual(LARGE);
    // Auch frueher als die uebliche Abholzeit: Eine andere Uhrzeit am selben Tag haelfe nicht.
    expect(await save(a, at({ ...TONIGHT, time: '12:05' }, large))).toEqual(LARGE);

    const conversation = randomUUID();
    const quote = savedQuote(await save(a, at(IN_A_WEEK, large), conversation));
    const created = await orderFromQuote(
      a.tenantId,
      quote.quote_id,
      conversation,
      minutesAfter(TUESDAY_NOON_BERLIN, 2),
    );
    expect(created.ok).toBe(true);
  });

  it('keeps its lead time while the guest listens and says yes', async () => {
    const f = await seedQuoteFixture(migrator, 'Grossbestellung Vorlauf');
    await bounds(f.tenantId, { threshold_items: 30, lead_hours: WEEK_HOURS });
    const large = { dish: f.pizza, quantity: 31 };
    expect(await save(f, at({ ...IN_A_WEEK, time: '11:59' }, large))).toEqual(LARGE);

    const conversation = randomUUID();
    const quote = savedQuote(await save(f, at(IN_A_WEEK, large), conversation));
    const created = await orderFromQuote(
      f.tenantId,
      quote.quote_id,
      conversation,
      minutesAfter(TUESDAY_NOON_BERLIN, 9),
    );
    expect(created.ok).toBe(true);
  });

  it('is refused at the yes when the owner has lowered the threshold meanwhile', async () => {
    const f = await seedQuoteFixture(migrator, 'Grossbestellung gesenkt');
    const [ordered, waiting] = [randomUUID(), randomUUID()];
    const first = savedQuote(await save(f, pizzas(f, 5), ordered));
    const second = savedQuote(await save(f, pizzas(f, 5), waiting));
    const yes = (quoteId: string, conversation: string) =>
      orderFromQuote(f.tenantId, quoteId, conversation, minutesAfter(TUESDAY_NOON_BERLIN, 1));
    const created = createdFromQuote(await yes(first.quote_id, ordered));
    await bounds(f.tenantId, { threshold_items: 4, lead_hours: 24 });

    expect(await yes(second.quote_id, waiting)).toEqual(LARGE);
    expect(await ordersOf(f.tenantId)).toBe(1);
    // Was schon angelegt ist, bleibt bestellt: Die Wiederholung findet es.
    expect(createdFromQuote(await yes(first.quote_id, ordered)).order_id).toBe(created.order_id);
  });

  it('goes by the bounds of the own restaurant only', async () => {
    const f = await seedQuoteFixture(migrator, 'Grossbestellung eigene Grenze');
    await bounds(f.tenantId, { threshold_items: 2, lead_hours: 24 });
    expect(await save(f, pizzas(f, 3))).toEqual(LARGE);
    expect((await save(b, pizzas(b, 3))).ok).toBe(true);
  });

  it('is no matter for an order taken by hand', async () => {
    const result = await withTenant(b.tenantId, (tx) =>
      createOrder(
        tx,
        {
          ...pizzas(b, 60),
          channel: 'manual',
          actor: STAFF,
          idempotency_key: randomUUID(),
          acknowledged: true,
        },
        fixedDeps(TUESDAY_NOON_BERLIN),
      ),
    );
    expect(result.ok).toBe(true);
  });

  it('is refused before any combo is offered', async () => {
    const shop = await seedOfferShop(migrator, 'Grossbestellung Kombi');
    const offerId = await seedComboOffer(migrator, shop.tenantId, {
      name: 'Pizza und Getränk (erfunden)',
      priceCents: 1000,
      weekdays: [MONDAY],
      orderTypes: ['pickup'],
    });
    await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 0,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    const componentId = await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 1,
    });
    await seedComboComponentItem(migrator, shop.tenantId, { componentId, itemId: shop.cola });
    const quote = (quantity: number) =>
      withTenant(shop.tenantId, (tx) =>
        saveConversationQuote(
          tx,
          {
            conversation_ref: randomUUID(),
            actor: 'voice',
            draft: {
              order_type: 'pickup',
              contact_name: QUOTE_CONTACT_NAME,
              items: [
                { item_id: shop.margherita, variant_id: shop.margherita28, quantity },
                { item_id: shop.cola, variant_id: shop.cola05, quantity },
              ],
            },
            wished_offer_ids: [],
          },
          fixedDeps(MONDAY_NOON),
        ),
      );
    expect(await quote(1)).toMatchObject({ kind: 'combo_hint' });
    expect(await quote(16)).toMatchObject({ kind: 'quote', result: LARGE });
  });
});
