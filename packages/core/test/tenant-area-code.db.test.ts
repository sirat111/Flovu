import {
  createOrder,
  eraseCustomerData,
  findKnownCustomer,
  findRememberedCustomerByPhone,
  readCustomerData,
  setTenantAreaCode,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type {
  CreateOrderInput,
  CreateOrderResult,
  SetTenantAreaCodeInput,
  SetTenantAreaCodeResult,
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
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Ortsvorwahl im Suchschluessel (E16, ADR 0066 Nachtrag 2026-12-11): Die Annahme tippt eine Nummer oft ohne Vorwahl,
// das Telefon liefert sie voll. Mit der Ortsvorwahl des Restaurants fallen beide auf denselben Schluessel — beim
// Merken, bei der Suche am Tablet und fuer die KI, bei Auskunft und Loeschung. Das Setzen der Vorwahl stellt den
// Bestand des Restaurants um und fuehrt zwei Eintraege derselben Nummer zusammen (der mit der juengeren Einwilligung
// bleibt). Die eigene Nummer des Restaurants zaehlt fuer Merken und Suche als „keine Nummer" (Q104), Auskunft und
// Loeschung erreichen sie trotzdem. Als Laufzeitrolle gegen echtes PostgreSQL. Erfundene Daten.

const STAFF = 'user:0a11ce00-0000-4000-8000-000000000217';
const POSTAL = '99V09';
const LATER = new Date(TUESDAY_NOON_BERLIN.getTime() + 60 * 60 * 1000);

interface Shop {
  readonly tenantId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface CustomerRow {
  readonly id: string;
  readonly phone_key: string;
  readonly name: string | null;
}

interface DetailsRow {
  readonly order_id: string;
  readonly customer_id: string | null;
  readonly contact_phone_key: string | null;
}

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

async function seedShop(name: string, phone: string | null = null): Promise<Shop> {
  const tenant = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenant.id);
  const tree = await seedMenuTree(migrator, tenant.id);
  const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    priceCents: 1500,
  });
  const zoneId = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Vorwahl (erfunden)',
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zoneId, POSTAL);
  if (phone !== null) {
    await runAsTenant(migrator, tenant.id, async () => {
      await migrator.query(`update tenants set phone = $1 where id = $2`, [phone, tenant.id]);
    });
  }
  return { tenantId: tenant.id, itemId, variantId };
}

function delivery(shop: Shop, phone: string, name: string): CreateOrderInput {
  return {
    order_type: 'delivery',
    channel: 'manual',
    actor: STAFF,
    idempotency_key: `area-code-${randomUUID()}`,
    items: [{ item_id: shop.itemId, variant_id: shop.variantId, quantity: 1 }],
    contact_name: name,
    contact_phone: phone,
    remember_customer: 'yes',
    delivery_address: {
      street: 'Vorwahlweg (erfunden)',
      house_number: '9V',
      postal_code: POSTAL,
      city_district: 'Vorwahlviertel (erfunden)',
    },
  };
}

async function create(shop: Shop, input: CreateOrderInput, now: Date = TUESDAY_NOON_BERLIN) {
  const result = await withTenant<CreateOrderResult>(shop.tenantId, (tx) =>
    createOrder(tx, input, fixedDeps(now)),
  );
  if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
  return result.order_id;
}

function setAreaCode(
  shop: Shop,
  areaCode: string | null,
  overrides: Partial<SetTenantAreaCodeInput> = {},
): Promise<SetTenantAreaCodeResult> {
  return withTenant(shop.tenantId, (tx) =>
    setTenantAreaCode(
      tx,
      { role_of_caller: 'owner', actor: 'system', area_code: areaCode, ...overrides },
      fixedDeps(LATER),
    ),
  );
}

async function customersOf(shop: Shop): Promise<readonly CustomerRow[]> {
  return runAsTenant(reader, shop.tenantId, async () => {
    const res = await reader.query<CustomerRow>(
      `select id, phone_key, name from customers order by phone_key`,
    );
    return res.rows;
  });
}

async function detailsOf(shop: Shop, orderId: string): Promise<DetailsRow | undefined> {
  return runAsTenant(reader, shop.tenantId, async () => {
    const res = await reader.query<DetailsRow>(
      `select order_id, customer_id, contact_phone_key from order_customer_details where order_id = $1`,
      [orderId],
    );
    return res.rows[0];
  });
}

describe('setTenantAreaCode — the command', () => {
  it('is for the owner only and changes nothing otherwise', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Rolle (erfunden)');
    expect(await setAreaCode(shop, '30', { role_of_caller: 'annahme' })).toEqual({
      ok: false,
      error: 'forbidden',
    });
    const area = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ area_code: string | null }>(`select area_code from tenants`);
      return res.rows[0]?.area_code;
    });
    expect(area).toBeNull();
  });

  it('rejects an area code with a leading zero, a mobile prefix or too many digits', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Pruefung (erfunden)');
    for (const invalid of ['030', '151', '123456', '']) {
      expect(await setAreaCode(shop, invalid), invalid).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    }
  });

  it('records the change with counts only, never the area code or a number', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Protokoll (erfunden)');
    await create(shop, delivery(shop, '23125 101', 'Testkunde Protokoll (erfunden)'));

    expect(await setAreaCode(shop, '30')).toEqual({
      ok: true,
      changed: true,
      customers_rekeyed: 1,
      orders_rekeyed: 1,
      customers_merged: 0,
    });
    const events = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ actor: string; payload: unknown }>(
        `select actor, payload from order_events where type = 'tenant.area_code_changed'`,
      );
      return res.rows;
    });
    expect(events).toEqual([
      {
        actor: 'system',
        payload: {
          area_code_set: true,
          customers_rekeyed: 1,
          orders_rekeyed: 1,
          customers_merged: 0,
        },
      },
    ]);
  });

  it('does nothing and records nothing when the area code stays the same', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Gleich (erfunden)');
    await setAreaCode(shop, '30');
    expect(await setAreaCode(shop, '30')).toEqual({
      ok: true,
      changed: false,
      customers_rekeyed: 0,
      orders_rekeyed: 0,
      customers_merged: 0,
    });
    const count = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = 'tenant.area_code_changed'`,
      );
      return res.rows[0]?.n;
    });
    expect(count).toBe('1');
  });
});

describe('remembering and finding with the area code', () => {
  it('finds a customer typed without area code under the full number, for the tablet and the AI', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Finden (erfunden)');
    await setAreaCode(shop, '30');
    const orderId = await create(
      shop,
      delivery(shop, '23125 102', 'Testkundin Ohne Vorwahl (erfunden)'),
    );

    const customers = await customersOf(shop);
    expect(customers.map((c) => c.phone_key)).toEqual(['493023125102']);
    expect((await detailsOf(shop, orderId))?.contact_phone_key).toBe('493023125102');

    const known = await withTenant(shop.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+4930 23125102' }),
    );
    expect(known).toMatchObject({ outcome: 'found', customer_id: customers[0]?.id });
    for (const spelling of ['23125 102', '030 23125 102', '+49 30 23125 102']) {
      const found = await withTenant(shop.tenantId, (tx) =>
        findRememberedCustomerByPhone(tx, spelling),
      );
      expect(found.customer?.id, spelling).toBe(customers[0]?.id);
    }
  });

  it('still finds only the exact number: another city with the same local number is a miss', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Genau (erfunden)');
    await setAreaCode(shop, '30');
    await create(shop, delivery(shop, '23125 103', 'Testkunde Genau (erfunden)'));
    for (const other of ['+49 40 23125 103', '040 23125 103', '23125 10', '+49 30 23125 1033']) {
      const found = await withTenant(shop.tenantId, (tx) =>
        findRememberedCustomerByPhone(tx, other),
      );
      expect(found, other).toEqual({ customer: null });
    }
  });

  it('reaches the data for information and erasure in every spelling', async () => {
    const shop = await seedShop('Pizzeria Vorwahl Auskunft (erfunden)');
    await setAreaCode(shop, '30');
    const orderId = await create(
      shop,
      delivery(shop, '+49 30 23125 104', 'Testkunde Auskunft (erfunden)'),
    );
    for (const spelling of ['23125 104', '030 23125 104']) {
      const report = await withTenant(shop.tenantId, (tx) =>
        readCustomerData(tx, { by: 'phone', phone: spelling }),
      );
      expect(report.customer?.name, spelling).toBe('Testkunde Auskunft (erfunden)');
      expect(
        report.orders.map((o) => o.order_id),
        spelling,
      ).toEqual([orderId]);
    }
    const erased = await withTenant(shop.tenantId, (tx) =>
      eraseCustomerData(
        tx,
        { scope: 'customer_entry', phone: '23125 104', actor: STAFF },
        fixedDeps(LATER),
      ),
    );
    expect(erased).toEqual({ ok: true, customer_entries: 1, orders: 0 });
    expect(await customersOf(shop)).toEqual([]);
  });
});

describe('the own number of the restaurant counts as "no number"', () => {
  const OWN = '030 23125 100';

  it('remembers nothing for the own number, but keeps the key on the order', async () => {
    const shop = await seedShop('Pizzeria Eigene Nummer (erfunden)', OWN);
    await setAreaCode(shop, '30');
    const orderId = await create(shop, delivery(shop, '23125 100', 'Testkunde Eigen (erfunden)'));

    expect(await customersOf(shop)).toEqual([]);
    expect(await detailsOf(shop, orderId)).toEqual({
      order_id: orderId,
      customer_id: null,
      contact_phone_key: '493023125100',
    });
  });

  it('gives no hit for the AI and the tablet, even for an entry that existed before', async () => {
    const shop = await seedShop('Pizzeria Eigene Suche (erfunden)');
    await setAreaCode(shop, '30');
    // Gemerkt, bevor die Nummer als eigene eingetragen war.
    await create(shop, delivery(shop, '+49 30 23125 105', 'Testkunde Vorher (erfunden)'));
    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update tenants set phone = '030 / 23125-105' where id = $1`, [
        shop.tenantId,
      ]);
    });

    const known = await withTenant(shop.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+493023125105' }),
    );
    expect(known).toEqual({ outcome: 'no_number', next_step: 'proceed' });
    const found = await withTenant(shop.tenantId, (tx) =>
      findRememberedCustomerByPhone(tx, '23125 105'),
    );
    expect(found).toEqual({ customer: null });
  });

  it('still lets information and erasure reach the own number', async () => {
    const shop = await seedShop('Pizzeria Eigene Auskunft (erfunden)', OWN);
    await setAreaCode(shop, '30');
    const orderId = await create(shop, delivery(shop, OWN, 'Testkunde Eigene Auskunft (erfunden)'));
    const report = await withTenant(shop.tenantId, (tx) =>
      readCustomerData(tx, { by: 'phone', phone: '+49 30 23125 100' }),
    );
    expect(report.orders.map((o) => o.order_id)).toEqual([orderId]);
  });
});

describe('setting the area code rekeys the stock of the restaurant', () => {
  it('rekeys entries and orders typed without area code and leaves the others', async () => {
    const shop = await seedShop('Pizzeria Umstellen (erfunden)');
    const local = await create(
      shop,
      delivery(shop, '23125 110', 'Testkunde Ortsnummer (erfunden)'),
    );
    const full = await create(shop, delivery(shop, '030 23125 111', 'Testkunde Voll (erfunden)'));
    expect((await customersOf(shop)).map((c) => c.phone_key)).toEqual(['23125110', '493023125111']);

    expect(await setAreaCode(shop, '30')).toMatchObject({
      ok: true,
      changed: true,
      customers_rekeyed: 1,
      orders_rekeyed: 1,
      customers_merged: 0,
    });
    expect((await customersOf(shop)).map((c) => c.phone_key)).toEqual([
      '493023125110',
      '493023125111',
    ]);
    expect((await detailsOf(shop, local))?.contact_phone_key).toBe('493023125110');
    expect((await detailsOf(shop, full))?.contact_phone_key).toBe('493023125111');

    const known = await withTenant(shop.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+493023125110' }),
    );
    expect(known).toMatchObject({ outcome: 'found' });
  });

  it('rekeys again when the area code changes, and back to the digits when it is taken back', async () => {
    const shop = await seedShop('Pizzeria Umstellen Wechsel (erfunden)');
    await create(shop, delivery(shop, '23125 112', 'Testkunde Wechsel (erfunden)'));
    await setAreaCode(shop, '30');
    expect(await setAreaCode(shop, '40')).toMatchObject({
      customers_rekeyed: 1,
      orders_rekeyed: 1,
    });
    expect((await customersOf(shop)).map((c) => c.phone_key)).toEqual(['494023125112']);
    expect(await setAreaCode(shop, null)).toMatchObject({
      customers_rekeyed: 1,
      orders_rekeyed: 1,
    });
    expect((await customersOf(shop)).map((c) => c.phone_key)).toEqual(['23125112']);
  });

  it('merges two entries of the same number: the younger consent stays, orders move, the older is erased', async () => {
    const shop = await seedShop('Pizzeria Zusammenfuehren (erfunden)');
    const older = await create(
      shop,
      delivery(shop, '23125 113', 'Testkunde Aelter (erfunden)'),
      TUESDAY_NOON_BERLIN,
    );
    const younger = await create(
      shop,
      delivery(shop, '+49 30 23125 113', 'Testkunde Juenger (erfunden)'),
      LATER,
    );
    const before = await customersOf(shop);
    const loser = before.find((c) => c.phone_key === '23125113');
    const winner = before.find((c) => c.phone_key === '493023125113');
    if (loser === undefined || winner === undefined) throw new Error('Eintraege fehlen');

    expect(await setAreaCode(shop, '30')).toMatchObject({
      ok: true,
      customers_rekeyed: 0,
      orders_rekeyed: 1,
      customers_merged: 1,
    });
    expect(await customersOf(shop)).toEqual([
      { id: winner.id, phone_key: '493023125113', name: 'Testkunde Juenger (erfunden)' },
    ]);
    expect((await detailsOf(shop, older))?.customer_id).toBe(winner.id);
    expect((await detailsOf(shop, younger))?.customer_id).toBe(winner.id);

    // Das Register liest `fluvo_app` nicht (nur anfuegen), darum hier der Eigentuemer unter gesetztem Restaurant.
    const register = await runAsTenant(migrator, shop.tenantId, async () => {
      const res = await migrator.query<{ target_kind: string; target_id: string }>(
        `select target_kind, target_id from deletion_log`,
      );
      return res.rows;
    });
    const revoked = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ payload: unknown }>(
        `select payload from order_events where type = 'consent.revoked'`,
      );
      return res.rows;
    });
    expect(register).toEqual([{ target_kind: 'customer', target_id: loser.id }]);
    expect(revoked).toEqual([{ payload: { customer_id: loser.id, scope: 'area_code_merge' } }]);
  });

  it('keeps the entry typed without area code when its consent is the younger one', async () => {
    const shop = await seedShop('Pizzeria Zusammenfuehren Umgekehrt (erfunden)');
    await create(
      shop,
      delivery(shop, '+49 30 23125 114', 'Testkunde Voll Aelter (erfunden)'),
      TUESDAY_NOON_BERLIN,
    );
    await create(shop, delivery(shop, '23125 114', 'Testkunde Ort Juenger (erfunden)'), LATER);
    const local = (await customersOf(shop)).find((c) => c.phone_key === '23125114');

    await setAreaCode(shop, '30');
    expect(await customersOf(shop)).toEqual([
      { id: local?.id, phone_key: '493023125114', name: 'Testkunde Ort Juenger (erfunden)' },
    ]);
  });
});

describe('two restaurants with different area codes', () => {
  it('keeps keys, hits and rekeying within each restaurant', async () => {
    const a = await seedShop('Restaurant A Vorwahl (erfunden)');
    const b = await seedShop('Restaurant B Vorwahl (erfunden)');
    await create(a, delivery(a, '23125 120', 'Testkunde bei A (erfunden)'));
    await create(b, delivery(b, '23125 120', 'Testkunde bei B (erfunden)'));

    await setAreaCode(a, '30');
    expect((await customersOf(a)).map((c) => c.phone_key)).toEqual(['493023125120']);
    // Das Umstellen bei A laesst B unberuehrt.
    expect((await customersOf(b)).map((c) => c.phone_key)).toEqual(['23125120']);

    await setAreaCode(b, '40');
    expect((await customersOf(b)).map((c) => c.phone_key)).toEqual(['494023125120']);

    const aFindsBerlin = await withTenant(a.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+493023125120' }),
    );
    const bFindsBerlin = await withTenant(b.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+493023125120' }),
    );
    const bFindsHamburg = await withTenant(b.tenantId, (tx) =>
      findKnownCustomer(tx, { callerPhone: '+494023125120' }),
    );
    expect(aFindsBerlin).toMatchObject({ outcome: 'found' });
    expect(bFindsBerlin).toEqual({ outcome: 'not_found', next_step: 'proceed' });
    expect(bFindsHamburg).toMatchObject({ outcome: 'found' });
  });
});

describe('rekeying edge cases', () => {
  it('rekeys a chain where the target of one entry is the old key of another', async () => {
    const shop = await seedShop('Pizzeria Kette (erfunden)');
    // Ohne + getippt, aber mit Landesvorwahl: vor der Ortsvorwahl derselbe Schluessel wie „+49 30 …". Nach E16 gilt die
    // Regel woertlich — keine 0, kein + — und die Ortsvorwahl kommt davor; der Platz wird fuer die Ortsnummer frei.
    await create(shop, delivery(shop, '4930 23125 150', 'Testkunde Ohne Plus (erfunden)'));
    await create(shop, delivery(shop, '23125 150', 'Testkunde Ortsnummer Kette (erfunden)'));
    expect((await customersOf(shop)).map((c) => c.phone_key)).toEqual(['23125150', '493023125150']);

    expect(await setAreaCode(shop, '30')).toMatchObject({
      ok: true,
      customers_rekeyed: 2,
      customers_merged: 0,
    });
    expect(await customersOf(shop)).toEqual([
      expect.objectContaining({
        phone_key: '493023125150',
        name: 'Testkunde Ortsnummer Kette (erfunden)',
      }),
      expect.objectContaining({
        phone_key: '4930493023125150',
        name: 'Testkunde Ohne Plus (erfunden)',
      }),
    ]);
  });

  it('keeps the entry with the smaller id when consent and last order are the same', async () => {
    const shop = await seedShop('Pizzeria Gleichstand (erfunden)');
    await create(shop, delivery(shop, '23125 151', 'Testkunde Gleich A (erfunden)'));
    await create(shop, delivery(shop, '+49 30 23125 151', 'Testkunde Gleich B (erfunden)'));
    const [first] = [...(await customersOf(shop))].sort((x, y) => (x.id < y.id ? -1 : 1));

    expect(await setAreaCode(shop, '30')).toMatchObject({ customers_merged: 1 });
    expect((await customersOf(shop)).map((c) => c.id)).toEqual([first?.id]);
  });

  it('carries the latest order of the erased entry over to the kept one', async () => {
    const shop = await seedShop('Pizzeria Letzte Bestellung (erfunden)');
    await create(
      shop,
      delivery(shop, '23125 152', 'Testkunde Alt (erfunden)'),
      TUESDAY_NOON_BERLIN,
    );
    await create(shop, delivery(shop, '+49 30 23125 152', 'Testkunde Neu (erfunden)'), LATER);
    // Der aeltere Eintrag hat danach noch bestellt, ohne neu zu merken.
    const latest = new Date(LATER.getTime() + 24 * 60 * 60 * 1000);
    await runAsTenant(migrator, shop.tenantId, async () => {
      await migrator.query(`update customers set last_order_at = $1 where phone_key = '23125152'`, [
        latest,
      ]);
    });

    await setAreaCode(shop, '30');
    const kept = await runAsTenant(reader, shop.tenantId, async () => {
      const res = await reader.query<{ name: string; last_order_at: Date }>(
        `select name, last_order_at from customers`,
      );
      return res.rows;
    });
    expect(kept).toEqual([{ name: 'Testkunde Neu (erfunden)', last_order_at: latest }]);
  });

  it('remembers into the merged entry on the next order, without a second entry', async () => {
    const shop = await seedShop('Pizzeria Danach (erfunden)');
    await create(
      shop,
      delivery(shop, '23125 153', 'Testkunde Davor (erfunden)'),
      TUESDAY_NOON_BERLIN,
    );
    await create(shop, delivery(shop, '+49 30 23125 153', 'Testkunde Davor 2 (erfunden)'), LATER);
    await setAreaCode(shop, '30');
    const [kept] = await customersOf(shop);

    await create(shop, delivery(shop, '23125 153', 'Testkunde Danach (erfunden)'), LATER);
    expect(await customersOf(shop)).toEqual([
      { id: kept?.id, phone_key: '493023125153', name: 'Testkunde Danach (erfunden)' },
    ]);
  });

  it('merges only within the restaurant that sets its area code', async () => {
    const a = await seedShop('Restaurant A Zusammen (erfunden)');
    const b = await seedShop('Restaurant B Zusammen (erfunden)');
    for (const shop of [a, b]) {
      await create(
        shop,
        delivery(shop, '23125 154', 'Testkunde Ort (erfunden)'),
        TUESDAY_NOON_BERLIN,
      );
      await create(shop, delivery(shop, '+49 30 23125 154', 'Testkunde Voll (erfunden)'), LATER);
    }
    const beforeB = await customersOf(b);

    expect(await setAreaCode(a, '30')).toMatchObject({ customers_merged: 1 });
    expect(await customersOf(b)).toEqual(beforeB);
    const revokedAtB = await runAsTenant(reader, b.tenantId, async () => {
      const res = await reader.query<{ n: string }>(
        `select count(*)::text as n from order_events where type = 'consent.revoked'`,
      );
      return res.rows[0]?.n;
    });
    expect(revokedAtB).toBe('0');
  });
});
