import {
  checkAnswerBySchema,
  createCallRepeats,
  handleFunctionCall,
  tenantCheckPort,
  type CallRepeats,
  type CheckCall,
  type CheckCallDeps,
  type OrderCheckPort,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedIntakeTablet,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  OrderCheckAnswerSchema,
  QuoteOrderArgsSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Eine am Telefon bestaetigte Adresse bleibt im Gespraech bestaetigt (ADR 0053, Nachtrag 2026-12-30): Hat
// `validate_address` eine Zone bestaetigt und schreibt die KI den Ortsteil beim Angebot anders oder gar nicht, gilt die
// bestaetigte Zone. Angebot, Ablehnung und Bestellung tragen dann denselben Ort, Gebuehr und Mindestwert sind die der
// Zone. Aendert der Gast den Ort, gilt der neue. Geht der Stand verloren, fragt die KI nach, statt zu raten. Zwei
// Restaurants bleiben getrennt. Echte Datenbank ueber `tenantCheckPort`, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 901';
const STREET = 'Musterstraße (erfunden)';
const HOUSE = '9';
const POSTAL = '99907';
const NORTH = 'Musterdorf/Nord (erfunden)';
const SOUTH = 'Musterdorf/Süd (erfunden)';

let migrator: DbClient;

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
  readonly north: string;
  readonly south: string;
}

// Zwei Zonen auf einer Postleitzahl. Ein Gericht kostet 15,00 €: Nord verlangt 20,00 € Mindestwert und 2,50 € Gebuehr,
// Sued 10,00 € und 4,00 €.
async function seedShop(name: string): Promise<Shop> {
  const { id: tenantId } = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, categoryId, { priceCents: 1500 });
  const north = await seedDeliveryZone(migrator, tenantId, {
    name: NORTH,
    postalCode: POSTAL,
    deliveryFeeCents: 250,
    minOrderCents: 2000,
  });
  const south = await seedDeliveryZone(migrator, tenantId, {
    name: SOUTH,
    postalCode: POSTAL,
    deliveryFeeCents: 400,
    minOrderCents: 1000,
  });
  return { tenantId, item, north, south };
}

async function ask(
  shop: Shop,
  callId: string,
  call: CheckCall,
  repeats: CallRepeats,
  checks: OrderCheckPort = tenantCheckPort(shop.tenantId),
  reports: OrderCheckReport[] = [],
): Promise<OrderCheckAnswer> {
  const deps: CheckCallDeps = {
    checks,
    report: (entry) => reports.push(entry),
    elapsedMs: () => 0,
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats,
  };
  const answer = await handleFunctionCall(call, { callId, now: NOW, callerPhone: PHONE }, deps);
  if ('unavailable' in answer) throw new Error('expected an answer');
  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  return answer;
}

function validateCall(city_district: string): CheckCall {
  return {
    name: 'validate_address',
    args: { street: STREET, house_number: HOUSE, postal_code: POSTAL, city_district },
  };
}

function quoteArgs(
  shop: Shop,
  spoken: { readonly street?: string; readonly city_district?: string },
  quantity = 2,
): Record<string, unknown> {
  return {
    order_type: 'delivery',
    items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity }],
    contact_name: 'Testkund',
    delivery_address: {
      street: spoken.street ?? STREET,
      house_number: HOUSE,
      postal_code: POSTAL,
      ...(spoken.city_district === undefined ? {} : { city_district: spoken.city_district }),
    },
  };
}

function quoteCall(
  shop: Shop,
  spoken: { readonly street?: string; readonly city_district?: string },
  quantity = 2,
): CheckCall {
  return { name: 'quote_order', args: quoteArgs(shop, spoken, quantity) };
}

function quoteIdOf(answer: OrderCheckAnswer): string {
  const result: unknown = Reflect.get(answer, 'result');
  const id: unknown =
    typeof result === 'object' && result !== null && Reflect.get(result, 'quote_id');
  if (typeof id !== 'string') throw new Error('Antwort ohne Angebotsnummer');
  return id;
}

async function rowsAt<T extends Record<string, unknown>>(
  shop: Shop,
  text: string,
  values: readonly unknown[] = [],
): Promise<readonly T[]> {
  return runAsTenant(migrator, shop.tenantId, async () => {
    const res = await migrator.query<T>(text, [...values]);
    return res.rows;
  });
}

async function placeOfQuote(
  shop: Shop,
  quoteId: string,
): Promise<{ readonly postal_code: unknown; readonly city_district: unknown }> {
  const [row] = await rowsAt<{ postal_code: unknown; city_district: unknown }>(
    shop,
    `select draft->'delivery_address'->>'postal_code' as postal_code,
            draft->'delivery_address'->>'city_district' as city_district
       from order_quotes where id = $1`,
    [quoteId],
  );
  if (row === undefined) throw new Error('Angebot fehlt');
  return row;
}

// Die Angebote eines Anrufs, die noch gelten.
async function openQuotesOf(shop: Shop, callId: string): Promise<readonly unknown[]> {
  return rowsAt(
    shop,
    `select q.id from order_quotes q join voice_calls c on c.id = q.conversation_ref
      where c.provider_call_id = $1 and q.superseded_at is null`,
    [callId],
  );
}

// Der Port, der festhaelt, welche bestaetigte Zone der Handler ihm beim Ablegen reicht.
function recordingPort(tenantId: string, seen: (string | undefined)[]): OrderCheckPort {
  const port = tenantCheckPort(tenantId);
  return {
    ...port,
    saveQuote: (args, ctx, seal, confirmedZoneId) => {
      seen.push(confirmedZoneId);
      return port.saveQuote(args, ctx, seal, confirmedZoneId);
    },
  };
}

let shop: Shop;

beforeAll(async () => {
  migrator = await connectMigrator();
  shop = await seedShop('Test-Pizzeria Ortsbestätigung (erfunden)');
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('a confirmed address on the phone stays confirmed', () => {
  it.each<[string, string | undefined]>([
    ['written differently', 'Musterdorf Nord'],
    ['left out', undefined],
  ])(
    'quotes and orders to the confirmed zone with the district %s',
    async (_label, spokenDistrict) => {
      const callId = fakeProviderId('call_confirmed_place');
      const repeats = createCallRepeats().of(shop.tenantId, callId);

      const checked = await ask(shop, callId, validateCall(NORTH), repeats);
      expect(checked).toMatchObject({
        ok: true,
        result: { outcome: 'in_area', zone_id: shop.north },
      });

      const reports: OrderCheckReport[] = [];
      const quoted = await ask(
        shop,
        callId,
        quoteCall(shop, {
          street: 'Musterstr. (erfunden)',
          ...(spokenDistrict === undefined ? {} : { city_district: spokenDistrict }),
        }),
        repeats,
        undefined,
        reports,
      );
      expect(reports).toMatchObject([{ outcome: 'ok', flag: 'confirmed_place_used' }]);
      expect(quoted).toMatchObject({
        ok: true,
        tool: 'quote_order',
        result: { outcome: 'ok', delivery_fee_cents: 250, total_cents: 3250 },
        summary: expect.stringContaining(`, ${NORTH}, Postleitzahl `),
      });
      const quoteId = quoteIdOf(quoted);
      expect(await placeOfQuote(shop, quoteId)).toEqual({
        postal_code: POSTAL,
        city_district: NORTH,
      });

      const ordered = await ask(
        shop,
        callId,
        { name: 'create_order', args: { quote_id: quoteId } },
        repeats,
      );
      expect(ordered).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
      const placed = await rowsAt(
        shop,
        `select d.delivery_street, d.delivery_postal_code, d.delivery_city_district,
                o.delivery_zone_id::text as delivery_zone_id, o.delivery_fee_cents, o.total_cents
           from orders o
           join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
           join voice_calls c on c.order_id = o.id
          where c.provider_call_id = $1`,
        [callId],
      );
      expect(placed).toEqual([
        {
          delivery_street: 'Musterstr. (erfunden)',
          delivery_postal_code: POSTAL,
          delivery_city_district: NORTH,
          delivery_zone_id: shop.north,
          delivery_fee_cents: 250,
          total_cents: 3250,
        },
      ]);
    },
  );

  it('answers an order below the minimum of the confirmed zone with its shortfall', async () => {
    const callId = fakeProviderId('call_confirmed_minimum');
    const repeats = createCallRepeats().of(shop.tenantId, callId);
    await ask(shop, callId, validateCall(NORTH), repeats);
    const quoted = await ask(
      shop,
      callId,
      quoteCall(shop, { city_district: 'Musterdorf Nord' }, 1),
      repeats,
    );
    expect(quoted).toMatchObject({
      ok: true,
      result: {
        outcome: 'below_minimum_order',
        subtotal_cents: 1500,
        min_order_cents: 2000,
        shortfall_cents: 500,
      },
    });
  });
});

describe('the guest changes the place', () => {
  it('takes the zone the guest names exactly in the quote', async () => {
    const callId = fakeProviderId('call_confirmed_named');
    const repeats = createCallRepeats().of(shop.tenantId, callId);
    await ask(shop, callId, validateCall(NORTH), repeats);
    const confirmed = await ask(
      shop,
      callId,
      quoteCall(shop, { city_district: 'Musterdorf Nord' }),
      repeats,
    );
    expect(confirmed).toMatchObject({
      ok: true,
      result: { outcome: 'ok', delivery_fee_cents: 250 },
    });
    const quoted = await ask(shop, callId, quoteCall(shop, { city_district: SOUTH }), repeats);
    expect(quoted).toMatchObject({
      ok: true,
      result: { outcome: 'ok', delivery_fee_cents: 400, total_cents: 3400 },
      summary: expect.stringContaining(`, ${SOUTH}, Postleitzahl `),
    });
    expect(await placeOfQuote(shop, quoteIdOf(quoted))).toEqual({
      postal_code: POSTAL,
      city_district: SOUTH,
    });
  });

  it('takes the zone of a new address check', async () => {
    const callId = fakeProviderId('call_confirmed_again');
    const repeats = createCallRepeats().of(shop.tenantId, callId);
    await ask(shop, callId, validateCall(NORTH), repeats);
    await ask(shop, callId, validateCall(SOUTH), repeats);
    const quoted = await ask(shop, callId, quoteCall(shop, {}), repeats);
    expect(quoted).toMatchObject({
      ok: true,
      result: { outcome: 'ok', delivery_fee_cents: 400, total_cents: 3400 },
    });
    expect(await placeOfQuote(shop, quoteIdOf(quoted))).toEqual({
      postal_code: POSTAL,
      city_district: SOUTH,
    });
  });
});

describe('without the confirmed zone the AI asks', () => {
  it.each<[string, string | undefined]>([
    ['written differently', 'Musterdorf Nord'],
    ['left out', undefined],
  ])('asks for the district %s once the confirmed zone is lost', async (_label, spoken) => {
    const callId = fakeProviderId('call_confirmed_lost');
    const confirmed = await ask(
      shop,
      callId,
      validateCall(NORTH),
      createCallRepeats().of(shop.tenantId, callId),
    );
    expect(confirmed).toMatchObject({ ok: true, result: { outcome: 'in_area' } });
    // Ein Neustart des Servers: Der Speicher ist leer, das Gespraech geht weiter.
    const restarted = createCallRepeats().of(shop.tenantId, callId);
    const quoted = await ask(
      shop,
      callId,
      quoteCall(shop, spoken === undefined ? {} : { city_district: spoken }),
      restarted,
    );
    expect(quoted).toMatchObject({
      ok: true,
      result: { outcome: 'ambiguous', next_step: 'ask_district' },
    });
    expect(await openQuotesOf(shop, callId)).toEqual([]);
    // Die Gegenprobe: Mit dem bestaetigten Ort entsteht das Angebot.
    await ask(shop, callId, validateCall(NORTH), restarted);
    const again = await ask(
      shop,
      callId,
      quoteCall(shop, spoken === undefined ? {} : { city_district: spoken }),
      restarted,
    );
    expect(again).toMatchObject({ ok: true, result: { outcome: 'ok', delivery_fee_cents: 250 } });
  });
});

describe('two restaurants with the same call ID', () => {
  let other: Shop;

  beforeAll(async () => {
    // Dieselben Zonennamen auf derselben Postleitzahl: Verwechslungsgefahr.
    other = await seedShop('Test-Grill Ortsbestätigung (erfunden)');
  });

  it('the second restaurant inherits nothing from the call of the first', async () => {
    const callId = fakeProviderId('call_confirmed_two');
    const store = createCallRepeats();
    await ask(shop, callId, validateCall(NORTH), store.of(shop.tenantId, callId));

    const seen: (string | undefined)[] = [];
    const quoted = await ask(
      other,
      callId,
      quoteCall(other, { city_district: 'Musterdorf Nord' }),
      store.of(other.tenantId, callId),
      recordingPort(other.tenantId, seen),
    );
    expect(seen).toEqual([undefined]);
    expect(quoted).toMatchObject({ ok: true, result: { outcome: 'ambiguous' } });

    // Gegenprobe im ersten Restaurant: Dort gilt die bestaetigte Zone.
    const ownSeen: (string | undefined)[] = [];
    const own = await ask(
      shop,
      fakeProviderId('call_confirmed_two_own'),
      quoteCall(shop, { city_district: 'Musterdorf Nord' }),
      store.of(shop.tenantId, callId),
      recordingPort(shop.tenantId, ownSeen),
    );
    expect(ownSeen).toEqual([shop.north]);
    expect(own).toMatchObject({ ok: true, result: { outcome: 'ok', delivery_fee_cents: 250 } });
  });

  it('the port of one restaurant never takes the zone of the other', async () => {
    const args = QuoteOrderArgsSchema.parse(quoteArgs(other, { city_district: 'Musterdorf Nord' }));
    const ctx = (callId: string) => ({ callId, now: NOW, callerPhone: PHONE });

    const foreign = await tenantCheckPort(other.tenantId).saveQuote(
      args,
      ctx(fakeProviderId('call_confirmed_foreign')),
      () => true,
      shop.north,
    );
    expect(foreign).toMatchObject({ outcome: 'ambiguous' });

    const ownCall = fakeProviderId('call_confirmed_own');
    const own = await tenantCheckPort(other.tenantId).saveQuote(
      args,
      ctx(ownCall),
      () => true,
      other.north,
    );
    expect(own).toMatchObject({ outcome: 'ok', delivery_fee_cents: 250 });
    const [stored] = await rowsAt<{ id: string }>(
      other,
      `select q.id::text as id from order_quotes q join voice_calls c on c.id = q.conversation_ref
        where c.provider_call_id = $1`,
      [ownCall],
    );
    if (stored === undefined) throw new Error('Angebot fehlt');
    expect(await placeOfQuote(other, stored.id)).toEqual({
      postal_code: POSTAL,
      city_district: NORTH,
    });
  });
});
