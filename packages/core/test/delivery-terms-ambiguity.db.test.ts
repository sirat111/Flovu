import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeliveryTerms } from '../src/delivery-terms.js';

// Die Zone fuer Rechnung und Anlegen: Mehrdeutig heisst fehlerhafte Pflege und bekommt dieselbe Antwort wie
// „ausserhalb" (FA-17). Daran aendert die feinere Pruefung fuer die KI nichts. Als Laufzeitrolle gegen echtes
// PostgreSQL. Erfundene Orte und PLZ.

const NORTH = 'Regelviertel-Nord (erfunden)';
const SOUTH = 'Regelviertel-Süd (erfunden)';
const POSTAL = { single: '99181', shared: '99182', noFee: '99183' } as const;

let migrator: DbClient;
let tenantId: string;
let singleZone: string;
let northZone: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Zonenregel (erfunden)' });
  tenantId = tenant.id;
  singleZone = await seedDeliveryZone(migrator, tenantId, {
    name: 'Regelviertel-Mitte (erfunden)',
    postalCode: POSTAL.single,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
    deliveryTimeMinutes: 35,
  });
  northZone = await seedDeliveryZone(migrator, tenantId, {
    name: NORTH,
    postalCode: POSTAL.shared,
    deliveryFeeCents: 300,
    minOrderCents: 2000,
    deliveryTimeMinutes: null,
  });
  await seedDeliveryZone(migrator, tenantId, { name: SOUTH, postalCode: POSTAL.shared });
  await seedDeliveryZone(migrator, tenantId, {
    name: 'Regelviertel-Ohne-Gebühr (erfunden)',
    postalCode: POSTAL.noFee,
    deliveryFeeCents: null,
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function terms(postal_code: string, city_district?: string) {
  return withTenant(tenantId, (tx) =>
    resolveDeliveryTerms(
      tx,
      city_district === undefined ? { postal_code } : { postal_code, city_district },
    ),
  );
}

describe('resolveDeliveryTerms keeps its answers', () => {
  it('answers outside the delivery area for an ambiguous postal code', async () => {
    expect(await terms(POSTAL.shared)).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('answers outside the delivery area for a postal code without a zone', async () => {
    expect(await terms('99999')).toEqual({ ok: false, error: 'outside_delivery_area' });
  });

  it('answers delivery unavailable for a zone without a fee', async () => {
    expect(await terms(POSTAL.noFee)).toEqual({ ok: false, error: 'delivery_unavailable' });
  });

  it('names the terms of the only zone of a postal code', async () => {
    expect(await terms(POSTAL.single)).toEqual({
      ok: true,
      terms: {
        zone_id: singleZone,
        zone_name: 'Regelviertel-Mitte (erfunden)',
        delivery_fee_cents: 250,
        min_order_cents: 1500,
        delivery_time_minutes: 35,
      },
    });
  });

  it('names the terms of the zone the district picks on a shared postal code', async () => {
    expect(await terms(POSTAL.shared, NORTH)).toEqual({
      ok: true,
      terms: {
        zone_id: northZone,
        zone_name: NORTH,
        delivery_fee_cents: 300,
        min_order_cents: 2000,
        delivery_time_minutes: null,
      },
    });
  });
});
