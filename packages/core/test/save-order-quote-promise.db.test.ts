import type { SavedQuoteDraft } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import { POSTAL, seedQuoteFixture, type QuoteFixture } from './helpers/quote-fixture.js';
import { deliveryDraft, pickupDraft, saveQuote } from './helpers/stored-quotes.js';

// Die zugesagte Zeit eines abgelegten Angebots (ADR 0070): dieselbe Regel wie die Vorschau der Annahme. Abholen und
// Mitnehmen sagen die Abholzeit des Restaurants zu, eine Lieferung die Lieferzeit ihrer Zone; hat die Zone keine,
// sagt das Angebot keine Zeit zu (`null`), statt eine zu erfinden. Als Laufzeitrolle, erfundene Daten.

// Bewusst nicht der Standard der Tabelle (20), damit die Zusage sichtbar aus der Einstellung kommt.
const PICKUP_MINUTES = 30;
// Lieferzeit der Zone Mitte in `seedQuoteFixture`; die Zone Rand hat keine.
const CENTRE_MINUTES = 35;

describe('saveOrderQuote — promised minutes', () => {
  let migrator: DbClient;
  let a: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Angebot Zusage (erfunden)');
    await runAsTenant(migrator, a.tenantId, async () => {
      await migrator.query(`update tenants set pickup_time_minutes = $1 where id = $2`, [
        PICKUP_MINUTES,
        a.tenantId,
      ]);
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function save(draft: SavedQuoteDraft) {
    return saveQuote(a.tenantId, randomUUID(), draft, TUESDAY_NOON_BERLIN);
  }

  it('promises the pickup time of the restaurant for a pickup', async () => {
    expect(await save(pickupDraft([{ dish: a.pizza }]))).toMatchObject({
      ok: true,
      order_type: 'pickup',
      promised_minutes: PICKUP_MINUTES,
    });
  });

  it('promises the pickup time of the restaurant for a takeaway', async () => {
    const draft: SavedQuoteDraft = {
      order_type: 'takeaway',
      items: [{ item_id: a.pizza.itemId, variant_id: a.pizza.variantId, quantity: 1 }],
    };
    expect(await save(draft)).toMatchObject({
      ok: true,
      order_type: 'takeaway',
      promised_minutes: PICKUP_MINUTES,
    });
  });

  it('promises the delivery time of the zone for a delivery', async () => {
    expect(await save(deliveryDraft([{ dish: a.pizza, quantity: 2 }]))).toMatchObject({
      ok: true,
      order_type: 'delivery',
      promised_minutes: CENTRE_MINUTES,
    });
  });

  // Zone Rand: Mindestbestellwert 2000, zwei Pizzen 2400, keine Lieferzeit gepflegt.
  it('promises no time for a delivery into a zone without a delivery time', async () => {
    const result = await save(deliveryDraft([{ dish: a.pizza, quantity: 2 }], POSTAL.edge));
    expect(result).toMatchObject({ ok: true, order_type: 'delivery', delivery_fee_cents: 400 });
    expect(result).toHaveProperty('promised_minutes', null);
  });

  it('follows a change of the pickup time of the restaurant', async () => {
    const tenant = await seedQuoteFixture(migrator, 'Angebot Zusage geaendert (erfunden)');
    await runAsTenant(migrator, tenant.tenantId, async () => {
      await migrator.query(`update tenants set pickup_time_minutes = 45 where id = $1`, [
        tenant.tenantId,
      ]);
    });
    const result = await saveQuote(
      tenant.tenantId,
      randomUUID(),
      pickupDraft([{ dish: tenant.pizza }]),
      TUESDAY_NOON_BERLIN,
    );
    expect(result).toMatchObject({ ok: true, promised_minutes: 45 });
  });
});

// Zwei Restaurants mit verschiedener Abholzeit: Die Zusage kommt immer aus dem Restaurant, unter dessen Tenant das
// Angebot abgelegt wird, nie aus dem anderen.
describe('saveOrderQuote — promised minutes of two restaurants', () => {
  const MINUTES_A = 25;
  const MINUTES_B = 55;
  let migrator: DbClient;
  let a: QuoteFixture;
  let b: QuoteFixture;

  async function setPickupMinutes(tenantId: string, minutes: number): Promise<void> {
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(`update tenants set pickup_time_minutes = $1 where id = $2`, [
        minutes,
        tenantId,
      ]);
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedQuoteFixture(migrator, 'Angebot Zusage zwei A (erfunden)');
    b = await seedQuoteFixture(migrator, 'Angebot Zusage zwei B (erfunden)');
    await setPickupMinutes(a.tenantId, MINUTES_A);
    await setPickupMinutes(b.tenantId, MINUTES_B);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(['pickup', 'takeaway'] as const)(
    'a %s of A promises the time of A and one of B the time of B',
    async (orderType) => {
      const draftOf = (f: QuoteFixture): SavedQuoteDraft => ({
        order_type: orderType,
        items: [{ item_id: f.pizza.itemId, variant_id: f.pizza.variantId, quantity: 1 }],
      });
      const ofA = await saveQuote(a.tenantId, randomUUID(), draftOf(a), TUESDAY_NOON_BERLIN);
      const ofB = await saveQuote(b.tenantId, randomUUID(), draftOf(b), TUESDAY_NOON_BERLIN);

      expect(ofA).toMatchObject({ ok: true, promised_minutes: MINUTES_A });
      expect(ofB).toMatchObject({ ok: true, promised_minutes: MINUTES_B });
    },
  );

  it('a pizza of B under the tenant of A is rejected, never promised with the time of B', async () => {
    const result = await saveQuote(
      a.tenantId,
      randomUUID(),
      pickupDraft([{ dish: b.pizza }]),
      TUESDAY_NOON_BERLIN,
    );
    expect(result).toMatchObject({ ok: false });
    expect(result).not.toHaveProperty('promised_minutes');
  });
});
