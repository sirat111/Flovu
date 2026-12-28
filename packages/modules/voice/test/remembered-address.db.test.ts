import {
  createCallRepeats,
  checkAnswerBySchema,
  handleFunctionCall,
  tenantCheckPort,
  type CheckCall,
  type CheckCallDeps,
} from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  fakeProviderId,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import {
  OrderCheckAnswerSchema,
  type OrderCheckAnswer,
  type OrderCheckReport,
} from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Gemerkte Adresse am Telefon (ADR 0074 B5): Die KI schickt nur das Merkmal, der Server schlaegt die Adresse zur
// uebermittelten Nummer selbst nach. Angebot und Bestellung tragen sie ganz, samt Etage; die KI hoert nur die Strasse.
// Ohne Treffer fragt sie wie sonst nach der Adresse. Zwei Restaurants bleiben getrennt. Echte Datenbank, Laufzeitrolle,
// erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const PHONE = '+49 30 23125 811';
const KEY = '493023125811';
const STREET = 'Merkgasse (erfunden)';
const HOUSE = '81Q';
const POSTAL = '99Q81';
const DISTRICT = 'Merkviertel (erfunden)';
const FLOOR = 'bei Merkmann klingeln (erfunden)';
const STORED_NAME = 'Stammkundin Merk (erfunden)';
const ADDRESS = {
  street: STREET,
  house_number: HOUSE,
  postal_code: POSTAL,
  city_district: DISTRICT,
  floor: FLOOR,
};
// Was nie in einer Antwort oder Meldung stehen darf.
const HIDDEN = [HOUSE, POSTAL, DISTRICT, FLOOR, STORED_NAME, KEY, PHONE];

let migrator: DbClient;

interface Shop {
  readonly tenantId: string;
  readonly item: OrderableItem;
  readonly customerId: string;
}

async function seedShop(
  name: string,
  customer: { readonly remembered: boolean; readonly inArea?: boolean },
): Promise<Shop> {
  const { id: tenantId } = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenantId);
  await seedIntakeTablet(migrator, tenantId);
  const { categoryId } = await seedMenuTree(migrator, tenantId);
  const item = await seedOrderableItem(migrator, tenantId, categoryId, { priceCents: 1500 });
  const zoneId = await seedDeliveryZone(migrator, tenantId, {
    name: DISTRICT,
    deliveryFeeCents: 250,
    minOrderCents: 1000,
  });
  await seedDeliveryZonePostalCode(
    migrator,
    tenantId,
    zoneId,
    customer.inArea === false ? '99Q99' : POSTAL,
  );
  const customerId = randomUUID();
  if (customer.remembered) {
    await runAsTenant(migrator, tenantId, () =>
      migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
            city_district, floor, consent_logged_at, last_order_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), now())`,
        [customerId, tenantId, PHONE, KEY, STORED_NAME, STREET, HOUSE, POSTAL, DISTRICT, FLOOR],
      ),
    );
  }
  return { tenantId, item, customerId };
}

interface Asked {
  readonly answer: OrderCheckAnswer;
  readonly reports: readonly OrderCheckReport[];
}

async function ask(
  shop: Shop,
  callId: string,
  call: CheckCall,
  callerPhone: string | null = PHONE,
): Promise<Asked> {
  const reports: OrderCheckReport[] = [];
  let clock = 0;
  const deps: CheckCallDeps = {
    checks: tenantCheckPort(shop.tenantId),
    report: (entry) => reports.push(entry),
    elapsedMs: () => (clock += 1),
    startedMs: 0,
    checkAnswer: checkAnswerBySchema,
    expired: () => false,
    repeats: createCallRepeats().of('tenant', 'call'),
  };
  const answer = await handleFunctionCall(call, { callId, now: NOW, callerPhone }, deps);
  if ('unavailable' in answer) throw new Error('expected an answer');
  expect(OrderCheckAnswerSchema.safeParse(answer).success).toBe(true);
  return { answer, reports };
}

function quoteCall(shop: Shop, extra: Record<string, unknown> = {}): CheckCall {
  return {
    name: 'quote_order',
    args: {
      order_type: 'delivery',
      items: [{ item_id: shop.item.itemId, variant_id: shop.item.variantId, quantity: 1 }],
      contact_name: 'Testkund',
      use_remembered_address: 'ja',
      ...extra,
    },
  };
}

function expectHidden(asked: Asked): void {
  const text = JSON.stringify(asked);
  for (const value of HIDDEN) expect(text, value).not.toContain(value);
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

describe('remembered address on the phone', () => {
  let shop: Shop;

  beforeAll(async () => {
    migrator = await connectMigrator();
    shop = await seedShop('Test-Pizzeria Merkmal (erfunden)', { remembered: true });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('offers the street only, after „liefern“, and hands the AI no field of the address', async () => {
    const callId = fakeProviderId('call_remembered_offer');
    const asked = await ask(shop, callId, {
      name: 'get_customer_by_phone',
      args: { order_type: 'delivery' },
    });
    expect(asked.answer).toEqual({
      ok: true,
      tool: 'get_customer_by_phone',
      result: { outcome: 'found', next_step: 'proceed' },
      say: expect.stringContaining(STREET),
    });
    expectHidden(asked);
    expect(JSON.stringify(asked)).not.toContain(shop.customerId);
  });

  it('quotes and orders to the whole stored address, and reads out the street only', async () => {
    const callId = fakeProviderId('call_remembered_order');
    const quoted = await ask(shop, callId, quoteCall(shop));
    expect(quoted.answer).toMatchObject({
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'ok', total_cents: 1750 },
      summary: expect.stringContaining(`Lieferadresse ${STREET}`),
    });
    expectHidden(quoted);

    const quoteId = quoteIdOf(quoted.answer);
    const [stored] = await rowsAt<{ draft: Record<string, unknown> }>(
      shop,
      `select draft from order_quotes where id = $1`,
      [quoteId],
    );
    expect(stored?.draft).toMatchObject({ delivery_address: ADDRESS, contact_name: 'Testkund' });
    expect(stored?.draft).not.toHaveProperty('use_remembered_address');

    const ordered = await ask(shop, callId, { name: 'create_order', args: { quote_id: quoteId } });
    expect(ordered.answer).toMatchObject({ ok: true, result: { outcome: 'ordered' } });
    expectHidden(ordered);
    const details = await rowsAt(
      shop,
      `select d.delivery_street, d.delivery_house_number, d.delivery_postal_code,
              d.delivery_city_district, d.delivery_floor
         from order_customer_details d join voice_calls c on c.order_id = d.order_id
        where c.provider_call_id = $1`,
      [callId],
    );
    expect(details).toEqual([
      {
        delivery_street: STREET,
        delivery_house_number: HOUSE,
        delivery_postal_code: POSTAL,
        delivery_city_district: DISTRICT,
        delivery_floor: FLOOR,
      },
    ]);
  });

  it('does not read out a house number that stands in the street field', async () => {
    const own = await seedShop('Test-Pizzeria Merkmal Feld (erfunden)', { remembered: true });
    await rowsAt(own, `update customers set street = street || ' 77Q'`);
    const callId = fakeProviderId('call_remembered_field');
    const quoted = await ask(own, callId, quoteCall(own));
    expect(quoted.answer).toMatchObject({
      ok: true,
      summary: expect.stringContaining('an die gemerkte Lieferadresse'),
    });
    expect(JSON.stringify(quoted)).not.toContain('77Q');
  });

  it('asks for the address when the remembered district does not exist any more', async () => {
    const own = await seedShop('Test-Pizzeria Merkmal Umbenannt (erfunden)', { remembered: true });
    const twin = await seedDeliveryZone(migrator, own.tenantId, {
      name: 'Zwillingsort (erfunden)',
    });
    await seedDeliveryZonePostalCode(migrator, own.tenantId, twin, POSTAL);
    await rowsAt(own, `update customers set city_district = 'Altname (erfunden)'`);
    const asked = await ask(own, fakeProviderId('call_remembered_renamed'), quoteCall(own));
    expect(asked.answer).toMatchObject({ ok: true, result: { outcome: 'address_missing' } });
    expectHidden(asked);
  });

  it('reads out the street only again when the price changed before the yes', async () => {
    const callId = fakeProviderId('call_remembered_requote');
    const own = await seedShop('Test-Pizzeria Merkmal Preis (erfunden)', { remembered: true });
    const quoteId = quoteIdOf((await ask(own, callId, quoteCall(own))).answer);
    await rowsAt(own, `update menu_item_variants set price_cents = 1600`);

    const asked = await ask(own, callId, { name: 'create_order', args: { quote_id: quoteId } });
    expect(asked.answer).toMatchObject({
      ok: true,
      result: { outcome: 'total_changed', total_cents: 1850 },
      summary: expect.stringContaining(`Lieferadresse ${STREET}`),
    });
    expectHidden(asked);
  });

  it('takes a named address over the remembered one', async () => {
    const callId = fakeProviderId('call_remembered_named');
    const named = { street: 'Neuweg (erfunden)', house_number: '9', postal_code: POSTAL };
    const asked = await ask(shop, callId, quoteCall(shop, { delivery_address: named }));
    expect(asked.answer).toMatchObject({
      ok: true,
      result: { outcome: 'ok' },
      summary: expect.stringContaining('Lieferadresse Neuweg (erfunden) 9'),
    });
    const [stored] = await rowsAt<{ draft: Record<string, unknown> }>(
      shop,
      `select draft from order_quotes where id = $1`,
      [quoteIdOf(asked.answer)],
    );
    expect(stored?.draft).toHaveProperty('delivery_address', named);
  });

  it('asks for the address without a transmitted number or a match, and drops the older quotes', async () => {
    const missing = {
      ok: true,
      tool: 'quote_order',
      result: { outcome: 'address_missing', next_step: 'ask_postal_code' },
    };
    const withoutNumber = await ask(
      shop,
      fakeProviderId('call_remembered_anon'),
      quoteCall(shop),
      null,
    );
    expect(withoutNumber.answer).toMatchObject(missing);

    const callId = fakeProviderId('call_remembered_gone');
    const own = await seedShop('Test-Pizzeria Merkmal weg (erfunden)', { remembered: true });
    const quoteId = quoteIdOf((await ask(own, callId, quoteCall(own))).answer);
    await rowsAt(own, `delete from customers`);
    expect((await ask(own, callId, quoteCall(own))).answer).toMatchObject(missing);
    expect(
      await rowsAt(
        own,
        `select superseded_at is not null as superseded from order_quotes where id = $1`,
        [quoteId],
      ),
    ).toEqual([{ superseded: true }]);
  });

  it('never finds the address another restaurant remembers for the same number', async () => {
    const other = await seedShop('Test-Grill Merkmal (erfunden)', { remembered: false });
    const callId = fakeProviderId('call_remembered_other');
    const offered = await ask(other, callId, {
      name: 'get_customer_by_phone',
      args: { order_type: 'delivery' },
    });
    expect(offered.answer).toMatchObject({ ok: true, result: { outcome: 'not_found' }, say: '' });
    const quoted = await ask(other, callId, quoteCall(other));
    expect(quoted.answer).toMatchObject({ ok: true, result: { outcome: 'address_missing' } });
    for (const asked of [offered, quoted]) {
      expectHidden(asked);
      expect(JSON.stringify(asked)).not.toContain(STREET);
    }
  });

  it('says nothing of the address when the restaurant does not deliver there any more', async () => {
    const own = await seedShop('Test-Pizzeria Merkmal Gebiet (erfunden)', {
      remembered: true,
      inArea: false,
    });
    const asked = await ask(own, fakeProviderId('call_remembered_outside'), quoteCall(own));
    expect(asked.answer).toMatchObject({ ok: true, result: { outcome: 'outside_area' } });
    expectHidden(asked);
  });

  it('asks for the address instead of naming the districts of the stored postal code', async () => {
    const own = await seedShop('Test-Pizzeria Merkmal Ortsteil (erfunden)', { remembered: true });
    const twin = await seedDeliveryZone(migrator, own.tenantId, {
      name: 'Zwillingsort (erfunden)',
    });
    await seedDeliveryZonePostalCode(migrator, own.tenantId, twin, POSTAL);
    await rowsAt(own, `update customers set city_district = null`);
    const asked = await ask(own, fakeProviderId('call_remembered_twins'), quoteCall(own));
    expect(asked.answer).toMatchObject({ ok: true, result: { outcome: 'address_missing' } });
    expectHidden(asked);
  });
});
