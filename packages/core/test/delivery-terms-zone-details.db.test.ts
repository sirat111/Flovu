import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  POSTAL,
  seedQuoteFixture,
  ZONE_CENTRE_NAME,
  ZONE_EDGE_NAME,
  type QuoteFixture,
} from './helpers/quote-fixture.js';

// Die Lieferbedingungen einer Zone tragen neben Gebuehr und Mindestbestellwert auch Name und
// Lieferzeit der Zone. Eine nicht gepflegte Lieferzeit bleibt `null` und ist keine Ablehnung.

const TZ = 'Europe/Berlin';

function address(postalCode: string) {
  return { street: 'Teststraße', house_number: '7a', postal_code: postalCode };
}

describe('resolveDeliveryTerms — zone name and delivery time', () => {
  let migrator: DbClient;
  let f: QuoteFixture;

  beforeAll(async () => {
    migrator = await connectMigrator();
    f = await seedQuoteFixture(migrator, 'Lieferbedingungen');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('returns the zone name and delivery time next to fee and minimum', async () => {
    const terms = await withTenant(f.tenantId, (tx) =>
      resolveDeliveryTerms(tx, address(POSTAL.centre), TZ, TUESDAY_NOON_BERLIN),
    );
    expect(terms).toEqual({
      ok: true,
      terms: {
        zone_id: f.zoneCentre,
        zone_name: ZONE_CENTRE_NAME,
        delivery_fee_cents: 250,
        min_order_cents: 1500,
        delivery_time_minutes: 35,
      },
    });
  });

  it('keeps a missing delivery time as null and still accepts the zone', async () => {
    const terms = await withTenant(f.tenantId, (tx) =>
      resolveDeliveryTerms(tx, address(POSTAL.edge), TZ, TUESDAY_NOON_BERLIN),
    );
    expect(terms).toEqual({
      ok: true,
      terms: {
        zone_id: f.zoneEdge,
        zone_name: ZONE_EDGE_NAME,
        delivery_fee_cents: 400,
        min_order_cents: 2000,
        delivery_time_minutes: null,
      },
    });
  });

  it('rejects an address outside every zone with an explicit ok: false', async () => {
    const terms = await withTenant(f.tenantId, (tx) =>
      resolveDeliveryTerms(tx, address(POSTAL.outside), TZ, TUESDAY_NOON_BERLIN),
    );
    expect(terms).toEqual({ ok: false, error: 'outside_delivery_area' });
  });
});
