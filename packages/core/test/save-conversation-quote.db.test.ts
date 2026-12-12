import {
  saveConversationQuote,
  type ConversationDraft,
  type ConversationQuote,
  type SaveConversationQuoteInput,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedComboComponent,
  seedComboComponentItem,
  seedComboOffer,
  seedDeliveryZone,
  seedIncludedTopping,
  seedOption,
  seedOptionVariantPrice,
  type DbClient,
} from '@fluvo/db/testing';
import type { SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import { MONDAY, seedOfferShop, type OfferShop } from './helpers/offer-shop.js';
import {
  createdFromQuote,
  minutesAfter,
  orderFromQuote,
  QUOTE_CONTACT_NAME,
  QUOTE_CONTACT_PHONE,
  saveQuote,
  storedQuotes,
} from './helpers/stored-quotes.js';

// Angebot im Gespraech mit Kombis (ADR 0065, Nachtrag zur Akteur-Art `voice`; ADR 0070): Die KI nennt nur die Kombi, der
// Server ordnet die Positionen zu und rechnet wie die Annahme. Waere eine Kombi guenstiger, sagt er es hoechstens einmal
// je Gespraech. Als Laufzeitrolle gegen echtes PostgreSQL, die Uhr hereingereicht, alles erfunden.

const NOON = new Date('2026-11-16T11:00:00.000Z');
const TUESDAY_NOON = new Date('2026-11-17T11:00:00.000Z');
const DUO = 'Pizza und Getränk (erfunden)';
// Margherita 28 cm 950 + Cola 300 = 1250.
const DUO_PRICE = 1000;
const POSTAL = '99871';

describe('saveConversationQuote', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let a: OfferShop;
  let b: OfferShop;
  let duo: string;
  let duoOfB: string;

  async function seedDuo(
    shop: OfferShop,
    change: Partial<Parameters<typeof seedComboOffer>[2]> = {},
  ): Promise<string> {
    const offerId = await seedComboOffer(migrator, shop.tenantId, {
      name: DUO,
      priceCents: DUO_PRICE,
      weekdays: [MONDAY],
      orderTypes: ['pickup', 'delivery'],
      ...change,
    });
    await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      sortOrder: 0,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    const drink = await seedComboComponent(migrator, shop.tenantId, { offerId, sortOrder: 1 });
    await seedComboComponentItem(migrator, shop.tenantId, {
      componentId: drink,
      itemId: shop.cola,
    });
    return offerId;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    a = await seedOfferShop(migrator, 'Gesprächs-Kombi A');
    b = await seedOfferShop(migrator, 'Gesprächs-Kombi B');
    duo = await seedDuo(a);
    duoOfB = await seedDuo(b);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  type Items = SavedQuoteDraft['items'];
  const pizza = (shop: OfferShop, quantity = 1) => ({
    item_id: shop.margherita,
    variant_id: shop.margherita28,
    quantity,
  });
  const cola = (shop: OfferShop, quantity = 1) => ({
    item_id: shop.cola,
    variant_id: shop.cola05,
    quantity,
  });
  const penne = (shop: OfferShop, quantity = 1) => ({
    item_id: shop.penne,
    variant_id: shop.pennePlain,
    quantity,
  });
  const pickup = (items: Items): ConversationDraft => ({
    order_type: 'pickup',
    items,
    contact_name: QUOTE_CONTACT_NAME,
    contact_phone: QUOTE_CONTACT_PHONE,
  });

  function quote(
    shop: OfferShop,
    draft: ConversationDraft,
    change: Partial<SaveConversationQuoteInput> = {},
    now = NOON,
  ): Promise<ConversationQuote> {
    return withTenant(shop.tenantId, (tx) =>
      saveConversationQuote(
        tx,
        {
          conversation_ref: randomUUID(),
          actor: 'voice',
          draft,
          wished_offer_ids: [],
          ...change,
        },
        fixedDeps(now),
      ),
    );
  }

  function quoted(result: ConversationQuote) {
    if (result.kind !== 'quote' || !result.result.ok) {
      throw new Error(`test: no quote (${JSON.stringify(result)})`);
    }
    return result.result;
  }

  const quotesOf = async (shop: OfferShop, conversation: string) =>
    (await storedQuotes(reader, shop.tenantId)).filter((q) => q.conversation_ref === conversation);

  describe('a combo the guest asks for', () => {
    it('is assigned by the server and costs what the staff would charge', async () => {
      const items = [penne(a), pizza(a, 2), cola(a)];
      const byVoice = quoted(await quote(a, pickup(items), { wished_offer_ids: [duo] }));
      expect(byVoice.total_cents).toBe(890 + 950 + DUO_PRICE);
      expect(byVoice.combos).toEqual([{ name: DUO, item_indexes: [1, 3] }]);
      expect(byVoice.lines.map((line) => line.quantity)).toEqual([1, 1, 1, 1]);

      const byStaff = await saveQuote(
        a.tenantId,
        randomUUID(),
        {
          ...pickup([penne(a), pizza(a), pizza(a), cola(a)]),
          combos: [{ offer_id: duo, item_indexes: [1, 3] }],
        },
        NOON,
        'user:0a22ce00-0000-4000-8000-000000000181',
      );
      if (!byStaff.ok) throw new Error('test: staff quote');
      expect(byVoice.total_cents).toBe(byStaff.total_cents);
      expect(byVoice.lines).toEqual(byStaff.lines);
    });

    it('can be ordered twice', async () => {
      const result = quoted(
        await quote(a, pickup([pizza(a, 2), cola(a, 2)]), { wished_offer_ids: [duo, duo] }),
      );
      expect(result.total_cents).toBe(2 * DUO_PRICE);
      expect(result.combos).toHaveLength(2);
    });

    it('becomes one order with the combo, also when the call repeats', async () => {
      const conversation = randomUUID();
      const { quote_id } = quoted(
        await quote(a, pickup([pizza(a), cola(a)]), {
          conversation_ref: conversation,
          wished_offer_ids: [duo],
        }),
      );
      const first = createdFromQuote(
        await orderFromQuote(a.tenantId, quote_id, conversation, NOON),
      );
      const again = createdFromQuote(
        await orderFromQuote(a.tenantId, quote_id, conversation, NOON),
      );
      expect(again.order_id).toBe(first.order_id);
      const stored = await runAsTenant(reader, a.tenantId, async () => {
        const res = await reader.query<{ total_cents: number; groups: number }>(
          `select o.total_cents, (select count(*)::int from order_combo_groups g where g.order_id = o.id) as groups
             from orders o where o.idempotency_key = $1`,
          [`quote:${quote_id}`],
        );
        return res.rows;
      });
      expect(stored).toEqual([{ total_cents: DUO_PRICE, groups: 1 }]);
    });

    it.each([
      ['unknown', () => randomUUID()],
      ['of another restaurant', () => duoOfB],
    ])('is refused when %s, without a quote', async (_name, offerId) => {
      const conversation = randomUUID();
      const result = await quote(a, pickup([pizza(a), cola(a)]), {
        conversation_ref: conversation,
        wished_offer_ids: [duo, offerId()],
      });
      expect(result).toEqual({ kind: 'combo_refused', error: 'unavailable', combo_index: 1 });
      expect(await quotesOf(a, conversation)).toEqual([]);
    });

    it('is refused on a day or for an order type it is not valid for', async () => {
      const items = [pizza(a), cola(a)];
      expect(
        await quote(a, pickup(items), { wished_offer_ids: [duo] }, TUESDAY_NOON),
      ).toMatchObject({ kind: 'combo_refused', error: 'unavailable' });
      const deliveryOnly = await seedDuo(a, { name: 'Nur Lieferung', orderTypes: ['delivery'] });
      expect(await quote(a, pickup(items), { wished_offer_ids: [deliveryOnly] })).toMatchObject({
        kind: 'combo_refused',
        error: 'unavailable',
      });
    });

    it('is refused while a dish is missing, and the older quote is gone', async () => {
      const conversation = randomUUID();
      const older = quoted(await quote(a, pickup([penne(a)]), { conversation_ref: conversation }));
      expect(
        await quote(a, pickup([pizza(a)]), {
          conversation_ref: conversation,
          wished_offer_ids: [duo],
        }),
      ).toEqual({ kind: 'combo_refused', error: 'incomplete' });
      expect(await orderFromQuote(a.tenantId, older.quote_id, conversation, NOON)).toEqual({
        ok: false,
        error: 'quote_superseded',
      });
    });

    it('is left out when it costs no less than the menu prices', async () => {
      const shop = await seedOfferShop(migrator, 'Gesprächs-Kombi teuer');
      const dear = await seedDuo(shop, { priceCents: 1300 });
      const result = quoted(
        await quote(shop, pickup([pizza(shop), cola(shop)]), { wished_offer_ids: [dear] }),
      );
      expect(result.total_cents).toBe(1250);
      expect(result.combos).toBeUndefined();
    });

    it('counts the combo price for the minimum order', async () => {
      const shop = await seedOfferShop(migrator, 'Gesprächs-Kombi Mindestwert');
      const combo = await seedDuo(shop);
      await seedDeliveryZone(migrator, shop.tenantId, {
        postalCode: POSTAL,
        minOrderCents: 1100,
        deliveryFeeCents: 0,
      });
      const draft: ConversationDraft = {
        order_type: 'delivery',
        items: [pizza(shop), cola(shop)],
        contact_name: QUOTE_CONTACT_NAME,
        contact_phone: QUOTE_CONTACT_PHONE,
        delivery_address: { street: 'Erfundene Gasse', house_number: '1', postal_code: POSTAL },
      };
      const wished = await quote(shop, draft, { wished_offer_ids: [combo] });
      expect(wished).toMatchObject({
        kind: 'quote',
        result: { ok: false, error: 'below_minimum_order' },
        draft: { combos: [{ offer_id: combo, item_indexes: [0, 1] }] },
      });
      // Ein Hinweis, den der Gast nicht annehmen koennte, entfaellt.
      expect(quoted(await quote(shop, draft)).total_cents).toBe(1250);
    });

    it.each(['system', 'device:0d0d0d0d-0000-4000-8000-000000000220'] as const)(
      'is refused for %s, who may not choose one',
      async (actor) => {
        const result = await quote(a, pickup([pizza(a), cola(a)]), {
          actor,
          wished_offer_ids: [duo],
        });
        expect(result).toMatchObject({
          kind: 'quote',
          result: { ok: false, error: 'combo_not_allowed' },
        });
      },
    );
  });

  it('names the toppings included in the combo, apart from the extras', async () => {
    const shop = await seedOfferShop(migrator, 'Gesprächs-Kombi Beläge');
    const offerId = await seedComboOffer(migrator, shop.tenantId, { name: DUO, priceCents: 1500 });
    const componentId = await seedComboComponent(migrator, shop.tenantId, {
      offerId,
      quantity: 2,
      includedToppingCount: 1,
      categoryId: shop.pizza,
      sizeId: shop.s28,
    });
    const optionOf = async (name: string, sortOrder: number): Promise<string> => {
      const optionId = await seedOption(migrator, shop.tenantId, shop.margherita, {
        name,
        sortOrder,
      });
      await seedOptionVariantPrice(migrator, shop.tenantId, {
        itemId: shop.margherita,
        optionId,
        variantId: shop.margherita28,
        surchargeCents: 100,
      });
      return optionId;
    };
    const mushrooms = await optionOf('Pilze', 0);
    const cheese = await optionOf('Käse', 1);
    await seedIncludedTopping(migrator, shop.tenantId, { componentId, name: 'pilze' });
    const result = quoted(
      await quote(
        shop,
        pickup([
          { ...pizza(shop), option_ids: [mushrooms, cheese] },
          { ...pizza(shop), option_ids: [mushrooms] },
        ]),
        { wished_offer_ids: [offerId] },
      ),
    );
    expect(result.lines).toMatchObject([
      { included_names: ['Pilze'], option_names: ['Käse'] },
      { included_names: ['Pilze'], option_names: [] },
    ]);
    expect(result.total_cents).toBe(1600);
  });

  describe('the hint at a cheaper combo', () => {
    const order = () => pickup([pizza(a), cola(a)]);
    const HINT = { kind: 'combo_hint', hint: { name: DUO, saving_cents: 250 } };

    it('comes once per conversation, before any quote can be ordered', async () => {
      const conversation = randomUUID();
      expect(await quote(a, order(), { conversation_ref: conversation })).toEqual(HINT);
      const [remembered, ...more] = await quotesOf(a, conversation);
      expect(more).toEqual([]);
      expect(await orderFromQuote(a.tenantId, remembered?.id ?? '', conversation, NOON)).toEqual({
        ok: false,
        error: 'quote_superseded',
      });

      const again = quoted(await quote(a, order(), { conversation_ref: conversation }));
      expect(again.total_cents).toBe(1250);
      expect(again.combos).toBeUndefined();
      // Auch nach einer Aenderung nicht noch einmal.
      expect(
        quoted(
          await quote(a, pickup([pizza(a, 2), cola(a, 2)]), { conversation_ref: conversation }),
        ).total_cents,
      ).toBe(2500);
    });

    it('comes again in another conversation', async () => {
      expect(await quote(a, order())).toEqual(HINT);
      expect(await quote(a, order())).toEqual(HINT);
    });

    it('a yes takes the combo and saves exactly what the hint said', async () => {
      const conversation = randomUUID();
      const hinted = await quote(a, pickup([pizza(a, 2), cola(a, 3)]), {
        conversation_ref: conversation,
      });
      if (hinted.kind !== 'combo_hint') throw new Error('test: no hint');
      const taken = quoted(
        await quote(a, pickup([pizza(a, 2), cola(a, 3)]), {
          conversation_ref: conversation,
          combo_answer: 'ja',
        }),
      );
      expect(taken.total_cents).toBe(2 * 950 + 3 * 300 - hinted.hint.saving_cents);
      expect(hinted.hint.saving_cents).toBe(500);
    });

    it('a no quotes the order without it', async () => {
      const conversation = randomUUID();
      await quote(a, order(), { conversation_ref: conversation });
      const refused = quoted(
        await quote(a, order(), { conversation_ref: conversation, combo_answer: 'nein' }),
      );
      expect(refused.total_cents).toBe(1250);
    });

    it('a yes no longer counts once the dishes do not fit', async () => {
      const conversation = randomUUID();
      await quote(a, order(), { conversation_ref: conversation });
      const changed = quoted(
        await quote(a, pickup([penne(a)]), { conversation_ref: conversation, combo_answer: 'ja' }),
      );
      expect(changed.total_cents).toBe(890);
    });

    it('a yes together with the same combo by name saves what the hint said', async () => {
      const conversation = randomUUID();
      const both = pickup([pizza(a, 2), cola(a, 2)]);
      expect(await quote(a, both, { conversation_ref: conversation })).toEqual({
        kind: 'combo_hint',
        hint: { name: DUO, saving_cents: 500 },
      });
      const taken = quoted(
        await quote(a, both, {
          conversation_ref: conversation,
          combo_answer: 'ja',
          wished_offer_ids: [duo],
        }),
      );
      expect(taken.combos).toHaveLength(2);
      expect(taken.total_cents).toBe(2 * DUO_PRICE);
    });

    it('a yes does not bring back a combo the guest asked for and gave up', async () => {
      const conversation = randomUUID();
      quoted(await quote(a, order(), { conversation_ref: conversation, wished_offer_ids: [duo] }));
      const later = quoted(
        await quote(
          a,
          order(),
          { conversation_ref: conversation, combo_answer: 'ja' },
          minutesAfter(NOON, 1),
        ),
      );
      expect(later.combos).toBeUndefined();
      expect(later.total_cents).toBe(1250);
    });

    it('a yes without a hint in this conversation changes nothing', async () => {
      const answered = quoted(await quote(a, order(), { combo_answer: 'ja' }));
      expect(answered.total_cents).toBe(1250);
    });

    it('does not come after a combo the guest asked for', async () => {
      const conversation = randomUUID();
      quoted(await quote(a, order(), { conversation_ref: conversation, wished_offer_ids: [duo] }));
      expect(quoted(await quote(a, order(), { conversation_ref: conversation })).total_cents).toBe(
        1250,
      );
    });

    it('does not come without a saving or on another day', async () => {
      expect(quoted(await quote(a, pickup([pizza(a)]))).total_cents).toBe(950);
      expect(quoted(await quote(a, order(), {}, TUESDAY_NOON)).total_cents).toBe(1250);
    });

    it('does not come for the last quote a conversation may have', async () => {
      const conversation = randomUUID();
      for (let i = 0; i < 9; i += 1) {
        quoted(
          await quote(
            a,
            pickup([penne(a, i + 1)]),
            { conversation_ref: conversation },
            minutesAfter(NOON, i / 10),
          ),
        );
      }
      expect(
        quoted(await quote(a, order(), { conversation_ref: conversation }, minutesAfter(NOON, 1)))
          .total_cents,
      ).toBe(1250);
    });

    it('two-tenant: the conversation of another restaurant is not remembered here', async () => {
      const conversation = randomUUID();
      expect(
        (await quote(b, pickup([pizza(b), cola(b)]), { conversation_ref: conversation })).kind,
      ).toBe('combo_hint');
      const here = quoted(
        await quote(a, order(), { conversation_ref: conversation, combo_answer: 'ja' }),
      );
      expect(here.combos).toBeUndefined();
      expect(await quote(a, order(), { conversation_ref: conversation })).toEqual(HINT);
    });

    // Zwei gleichzeitige Aufrufe eines Gespraechs warten an derselben Sperre aufeinander.
    it('comes once when two calls of a conversation arrive together', async () => {
      const conversation = randomUUID();
      const both = await Promise.all([
        quote(a, order(), { conversation_ref: conversation }),
        quote(a, order(), { conversation_ref: conversation }),
      ]);
      expect(both.map((result) => result.kind).sort()).toEqual(['combo_hint', 'quote']);
    });
  });

  it('rejects an unreadable draft like saveOrderQuote', async () => {
    expect(await quote(a, pickup([]))).toMatchObject({
      kind: 'quote',
      result: { ok: false, error: 'invalid_input' },
    });
  });
});
