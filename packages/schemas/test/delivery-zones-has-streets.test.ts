import { describe, expect, it } from 'vitest';
import { DeliveryZonesResponseSchema, OwnerDeliveryZoneSchema } from '@fluvo/schemas';

// Die Pflege-Seite der Lieferzonen zeigt bei einer Zone, fuer deren PLZ die gemeinsame Strassenliste (ADR 0029) leer
// ist, einen Hinweis: Dort bekommt die Annahme keine Adressvorschlaege. Die Antwort traegt dafuer je Zone nur ein
// Merkmal ja/nein, nie Strassen. Erfundene Testdaten.

const ZONE_ID = '7e57e57e-0000-4000-8000-0000000000b1';

const zone = {
  id: ZONE_ID,
  name: 'Testviertel (erfunden)',
  postal_code: '10115',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
};

const response = (zones: readonly unknown[]) => ({
  zones,
  incomplete: [],
  pickup_time_minutes: 20,
  delivery_raster_minutes: [15, 30],
  pickup_raster_minutes: [10, 20],
});

describe('has_streets on an owner delivery zone', () => {
  it('carries whether the street list knows the postal code of the zone', () => {
    expect(OwnerDeliveryZoneSchema.safeParse({ ...zone, has_streets: true }).success).toBe(true);
    expect(OwnerDeliveryZoneSchema.safeParse({ ...zone, has_streets: false }).success).toBe(true);
    expect(
      DeliveryZonesResponseSchema.safeParse(response([{ ...zone, has_streets: false }])).success,
    ).toBe(true);
  });

  it('is part of every zone, also of one without a postal code', () => {
    expect(OwnerDeliveryZoneSchema.safeParse(zone).success).toBe(false);
    expect(
      OwnerDeliveryZoneSchema.safeParse({ ...zone, postal_code: null, has_streets: false }).success,
    ).toBe(true);
  });
});
