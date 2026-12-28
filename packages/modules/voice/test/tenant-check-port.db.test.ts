import { checkOrderQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { tenantCheckPort } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedIntakeTablet,
  seedDeliveryZone,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Pruef-Funktionen, gebunden an ein Restaurant: Jeder Aufruf laeuft unter dem Tenant, an den der Port gebunden
// ist, als `fluvo_app` unter RLS. Restaurant B sieht ueber seinen Port nichts von Restaurant A. Erfundene Daten.

const NOW = new Date('2026-10-06T10:00:00.000Z');
const PHONE_A = '+49 30 23125 061';
const NAME_A = 'Testkunde Port (erfunden)';
const POSTAL_A = '99161';

let migrator: DbClient;
let a: string;
let b: string;
// Ein zweites Restaurant B, rund um die Uhr geoeffnet, fuer die Rechnung: Sonst urteilte sie schon `closed`, bevor
// sie die Position sucht.
let bOpen: string;
let itemA: OrderableItem;
let customerA: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  a = (await seedTenant(migrator, { name: 'Restaurant A Port (erfunden)' })).id;
  b = (await seedTenant(migrator, { name: 'Restaurant B Port (erfunden)' })).id;
  await seedAlwaysOpen(migrator, a);
  await seedIntakeTablet(migrator, a);
  bOpen = (await seedTenant(migrator, { name: 'Restaurant B Port geöffnet (erfunden)' })).id;
  await seedAlwaysOpen(migrator, bOpen);
  await seedIntakeTablet(migrator, bOpen);
  const treeBOpen = await seedMenuTree(migrator, bOpen);
  await seedOrderableItem(migrator, bOpen, treeBOpen.categoryId, { name: 'Pasta Port B' });
  const tree = await seedMenuTree(migrator, a);
  itemA = await seedOrderableItem(migrator, a, tree.categoryId, {
    name: 'Pizza Port A',
    priceCents: 990,
  });
  await seedDeliveryZone(migrator, a, { name: 'Portviertel A (erfunden)', postalCode: POSTAL_A });
  customerA = randomUUID();
  await runAsTenant(migrator, a, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, $3, '493023125061', $4, 'Portweg (erfunden)',
               '61Z', '99Z61', null, null, now(), now())`,
      [customerA, a, PHONE_A, NAME_A],
    );
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('tenantCheckPort', () => {
  const ctx = { now: NOW, callerPhone: PHONE_A } as const;

  it('reads menu, hours and customers of its own restaurant', async () => {
    const port = tenantCheckPort(a);
    expect(await port.checkMenuItem({ query: 'Pizza Port A' }, ctx)).toMatchObject({
      outcome: 'found',
      item_id: itemA.itemId,
      price_cents: 990,
    });
    expect(await port.checkOpeningState(ctx)).toMatchObject({ outcome: 'open' });
    const customer = await port.findKnownCustomer(ctx);
    expect(customer).toEqual({
      outcome: 'found',
      next_step: 'proceed',
      street: 'Portweg (erfunden)',
    });
    const unasked = { postalCodeConfirmed: false };
    expect(await port.checkDeliveryAddress({ postal_code: POSTAL_A }, unasked)).toMatchObject({
      outcome: 'in_area',
    });
  });

  it('never reads anything of another restaurant', async () => {
    const port = tenantCheckPort(b);
    expect(await port.checkMenuItem({ query: 'Pizza Port A' }, ctx)).toEqual({
      outcome: 'not_found',
      next_step: 'offer_alternative',
    });
    expect(await port.checkOpeningState(ctx)).toMatchObject({ outcome: 'closed' });
    const unasked = { postalCodeConfirmed: false };
    expect(await port.checkDeliveryAddress({ postal_code: POSTAL_A }, unasked)).toEqual({
      outcome: 'outside_area',
      next_step: 'offer_alternative',
    });
    expect(await port.findKnownCustomer(ctx)).toEqual({
      outcome: 'not_found',
      next_step: 'proceed',
    });
    expect(
      await withTenant(bOpen, (tx) =>
        checkOrderQuote(
          tx,
          {
            order_type: 'pickup',
            items: [{ item_id: itemA.itemId, variant_id: itemA.variantId, quantity: 1 }],
          },
          ctx,
        ),
      ),
    ).toMatchObject({ outcome: 'item_rejected', error: 'not_found', item_index: 0 });
  });
});

// „Eigene Nummer“ gilt je Restaurant: Verglichen mit der eines anderen fiele einem Gast sonst seine Rufnummer weg.
describe('tenantCheckPort: the own number of a restaurant', () => {
  it('is only the one of the restaurant the port is bound to', async () => {
    for (const [tenantId, phone] of [
      [a, '030 23125 062'],
      [b, '030 23125 063'],
    ] as const) {
      await runAsTenant(migrator, tenantId, () =>
        migrator.query('update tenants set phone = $1 where id = $2', [phone, tenantId]),
      );
    }

    expect(await tenantCheckPort(a).isRestaurantPhone('+49 30 23125 062')).toBe(true);
    expect(await tenantCheckPort(b).isRestaurantPhone('+49 30 23125 062')).toBe(false);
    expect(await tenantCheckPort(b).isRestaurantPhone('+49 30 23125 063')).toBe(true);
  });
});

// Die Testmarke (`tenants.is_test`) liest das Anlegen in seiner eigenen Transaktion, unter RLS: Jeder Port meldet nur
// die Marke seines Restaurants, auch wenn ein anderes Restaurant ein Test-Restaurant ist.
describe('tenantCheckPort: the test mark when creating an order', () => {
  const ctx = { now: NOW, callerPhone: PHONE_A } as const;
  let marked: string;

  beforeAll(async () => {
    marked = (await seedTenant(migrator, { name: 'Restaurant Testmarke Port (erfunden)' })).id;
    await seedIntakeTablet(migrator, marked);
    await runAsTenant(migrator, marked, () =>
      migrator.query('update tenants set is_test = true where id = $1', [marked]),
    );
  });

  async function createWithMark(
    tenantId: string,
    callId: string,
  ): Promise<{ readonly result: unknown; readonly marks: readonly boolean[] }> {
    const marks: boolean[] = [];
    const port = tenantCheckPort(tenantId, {
      onTestMark: (isTest) => {
        marks.push(isTest);
      },
    });
    const result = await port.createOrder(randomUUID(), { ...ctx, callId }, () => true, undefined);
    return { result, marks };
  }

  async function markOf(tenantId: string): Promise<readonly boolean[]> {
    const { result, marks } = await createWithMark(tenantId, `call_mark_${randomUUID()}`);
    expect(result).toMatchObject({ outcome: 'quote_unknown' });
    return marks;
  }

  it('reports true once for a test restaurant', async () => {
    expect(await markOf(marked)).toEqual([true]);
  });

  it('reports false for a real restaurant while another one is a test restaurant', async () => {
    expect(await markOf(a)).toEqual([false]);
  });

  it('a call id of the test restaurant is a foreign call for another restaurant, whose mark stays false', async () => {
    const callId = `call_mark_${randomUUID()}`;
    expect((await createWithMark(marked, callId)).result).toMatchObject({
      outcome: 'quote_unknown',
    });

    expect(await createWithMark(a, callId)).toEqual({
      result: { unavailable: 'foreign_call' },
      marks: [false],
    });
  });
});
