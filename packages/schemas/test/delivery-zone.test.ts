import { describe, expect, it } from 'vitest';
// Datenformen der Lieferzone (K5 `delivery_zones`, FA-17, ADR 0053) und der Lese-Form der frueheren PLZ-/Ortsteil-Liste
// `delivery_zone_areas` (nur noch fuer alte Protokoll-Ereignisse). Eine Definition je Datenform in `@fluvo/schemas`,
// Typ per z.infer; snake_case wie die DB-Spalten; `.strict()` lehnt unbekannte Felder ab. `tenant_id` ist eine reine
// DB-Spalte (wie bei `OrderSchema`) und steht hier NICHT.
//
// Die drei Zonenwerte sind je nullable (FA-17 1a): eine Zone darf ohne Lieferzeit/Gebuehr/
// Mindestbestellwert existieren — der Kern macht daraus eine typisierte Ablehnung, kein DB-Fehler.
// Betraege sind Ganzzahl in Cent und nie negativ.
import { DeliveryZoneSchema, DeliveryZoneAreaSchema } from '@fluvo/schemas';

const ZONE_ID = '33333333-3333-4333-8333-333333333331';

const fullZone = {
  id: ZONE_ID,
  name: 'Testviertel-Nord (erfunden)',
  postal_code: '99901',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
} as const;

describe('DeliveryZoneSchema', () => {
  it('accepts a zone with all three values set', () => {
    expect(DeliveryZoneSchema.safeParse(fullZone).success).toBe(true);
  });

  it('accepts a zone whose three values are each null (incomplete zone, FA-17 1a)', () => {
    expect(
      DeliveryZoneSchema.safeParse({
        ...fullZone,
        delivery_time_minutes: null,
        delivery_fee_cents: null,
        min_order_cents: null,
      }).success,
    ).toBe(true);
  });

  it('rejects a negative fee or minimum order (money is a non-negative integer in cents)', () => {
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, delivery_fee_cents: -1 }).success).toBe(
      false,
    );
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, min_order_cents: -1 }).success).toBe(false);
  });

  it('rejects a fractional fee (cents are whole numbers)', () => {
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, delivery_fee_cents: 2.5 }).success).toBe(
      false,
    );
  });

  it('rejects an empty name', () => {
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, name: '' }).success).toBe(false);
  });

  // ADR 0053: genau eine PLZ; fehlt sie (Altbestand), ist die Zone ein Pflege-Hinweis, keine kaputte Zeile.
  it('carries exactly one postal code, or none for an old zone', () => {
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, postal_code: null }).success).toBe(true);
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, postal_code: '' }).success).toBe(false);
    const { postal_code: _postal, ...withoutPostal } = fullZone;
    expect(DeliveryZoneSchema.safeParse(withoutPostal).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(DeliveryZoneSchema.safeParse({ ...fullZone, surprise: 1 }).success).toBe(false);
  });
});

const ZONE_AREA = {
  id: '44444444-4444-4444-8444-444444444441',
  zone_id: ZONE_ID,
  postal_code: '10115',
  district: 'Testviertel-Nord (erfunden)',
} as const;

describe('DeliveryZoneAreaSchema', () => {
  it('accepts an area with a district', () => {
    expect(DeliveryZoneAreaSchema.safeParse(ZONE_AREA).success).toBe(true);
  });

  it('accepts an area with a null district (zone defined by postal code only)', () => {
    expect(DeliveryZoneAreaSchema.safeParse({ ...ZONE_AREA, district: null }).success).toBe(true);
  });

  it('accepts a normally formatted 5-digit postal code', () => {
    expect(DeliveryZoneAreaSchema.safeParse({ ...ZONE_AREA, postal_code: '12345' }).success).toBe(
      true,
    );
  });

  it('rejects an empty postal code', () => {
    expect(DeliveryZoneAreaSchema.safeParse({ ...ZONE_AREA, postal_code: '' }).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(DeliveryZoneAreaSchema.safeParse({ ...ZONE_AREA, surprise: 1 }).success).toBe(false);
  });
});
