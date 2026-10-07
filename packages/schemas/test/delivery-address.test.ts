import { describe, expect, it } from 'vitest';
// Strukturierte Lieferadresse (AP-020, Plan B1; K5 `order_customer_details.delivery_*`, FA-01 Runde
// 51). Eingabeform (kein `id`, kein `tenant_id`): `street`, `house_number`, `postal_code` Pflicht;
// `city_district`, `floor` optional. `.strict()`. Gematcht wird spaeter ueber eine normalisierte Form
// (zone-assignment.ts); die Adresse selbst speichert der Kern wie erfasst. Rot aus dem richtigen Grund,
// solange das Schema fehlt (Phase 3).
import { DeliveryAddressSchema } from '@fluvo/schemas';

const FULL = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: '10115',
  city_district: 'Testviertel-Nord (erfunden)',
  floor: '2. OG (erfunden)',
} as const;

describe('DeliveryAddressSchema', () => {
  it('accepts a full address with a normally formatted 5-digit postal code', () => {
    expect(DeliveryAddressSchema.safeParse(FULL).success).toBe(true);
  });

  it('accepts the minimal address (only the three required fields)', () => {
    expect(
      DeliveryAddressSchema.safeParse({
        street: 'Teststraße',
        house_number: '7a',
        postal_code: '10115',
      }).success,
    ).toBe(true);
  });

  it('rejects a missing street, house_number or postal_code', () => {
    const { street: _s, ...noStreet } = FULL;
    const { house_number: _h, ...noHouse } = FULL;
    const { postal_code: _p, ...noPostal } = FULL;
    expect(DeliveryAddressSchema.safeParse(noStreet).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(noHouse).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(noPostal).success).toBe(false);
  });

  it('rejects an empty required field', () => {
    expect(DeliveryAddressSchema.safeParse({ ...FULL, postal_code: '' }).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse({ ...FULL, street: '' }).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(DeliveryAddressSchema.safeParse({ ...FULL, surprise: 1 }).success).toBe(false);
  });
});
