import { describe, expect, it } from 'vitest';
import {
  ArchiveDeliveryZoneInputSchema,
  CreateDeliveryZoneBodySchema,
  CreateDeliveryZoneInputSchema,
  DeliveryZoneAreaEventPayloadSchema,
  DeliveryZoneNameTakenResponseSchema,
  DeliveryZonesResponseSchema,
  MAX_ZONE_AMOUNT_CENTS,
  OrderEventInputSchema,
  OrderEventTypeSchema,
  SetPickupTimeBodySchema,
  SetPickupTimeInputSchema,
  UpdateDeliveryZoneBodySchema,
  UpdateDeliveryZoneInputSchema,
} from '@fluvo/schemas';

// Pflege der Lieferzonen an der Grenze (FA-17, Q47, ADR 0053). Eine Zone ist ein benannter Ortsteil mit genau einer
// PLZ. Rolle und Akteur stehen nur in der Kern-Eingabe; der HTTP-Body kennt sie nicht. Name, PLZ, Gebuehr und
// Mindestwert sind beim Anlegen Pflicht, die Lieferzeit nicht (FA-17 1a). Erfundene Testdaten.

const ZONE_ID = '33333333-3333-4333-8333-333333333333';
const AREA_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000103';

const validCreate = {
  role: 'owner',
  actor: ACTOR,
  name: 'Neudorf/Nord (erfunden)',
  postal_code: '99901',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
};

describe('CreateDeliveryZoneInputSchema', () => {
  it('accepts a zone with name, one postal code and three values', () => {
    expect(CreateDeliveryZoneInputSchema.safeParse(validCreate).success).toBe(true);
  });

  it('accepts a zone without a delivery time (FA-17 1a)', () => {
    const input = { ...validCreate, delivery_time_minutes: null };
    expect(CreateDeliveryZoneInputSchema.safeParse(input).success).toBe(true);
  });

  it.each(['postal_code', 'delivery_fee_cents', 'min_order_cents'])(
    'rejects a zone without %s',
    (key) => {
      expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, [key]: null }).success).toBe(
        false,
      );
      const { [key]: _dropped, ...rest } = validCreate as Record<string, unknown>;
      expect(CreateDeliveryZoneInputSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each([
    ['a negative fee', { delivery_fee_cents: -1 }],
    ['a fee in fractions of a cent', { delivery_fee_cents: 2.5 }],
    ['a fee above the limit', { delivery_fee_cents: MAX_ZONE_AMOUNT_CENTS + 1 }],
    ['a minimum above the limit', { min_order_cents: MAX_ZONE_AMOUNT_CENTS + 1 }],
    ['a delivery time of 0', { delivery_time_minutes: 0 }],
    ['an empty name', { name: '   ' }],
    ['a name with a control character', { name: 'Zone\u0007 Nord' }],
    ['an empty postal code', { postal_code: '  ' }],
    ['a postal code with a tab inside', { postal_code: '999\t01' }],
    ['a postal code that is too long', { postal_code: '9'.repeat(21) }],
    ['a postal code with a control character', { postal_code: '99901\u0000' }],
    ['a list of places', { areas: [{ postal_code: '99901' }] }],
  ])('rejects %s', (_label, change) => {
    expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, ...change }).success).toBe(
      false,
    );
  });

  it('trims name and postal code', () => {
    const parsed = CreateDeliveryZoneInputSchema.parse({
      ...validCreate,
      name: '  Neudorf/Nord (erfunden) ',
      postal_code: ' 99901 ',
    });
    expect(parsed.name).toBe('Neudorf/Nord (erfunden)');
    expect(parsed.postal_code).toBe('99901');
  });
});

describe('UpdateDeliveryZoneInputSchema', () => {
  const base = { role: 'owner', actor: ACTOR, zone_id: ZONE_ID };

  it('accepts a single changed value', () => {
    expect(
      UpdateDeliveryZoneInputSchema.safeParse({ ...base, delivery_fee_cents: 300 }).success,
    ).toBe(true);
  });

  it('accepts a new postal code on its own and trims it', () => {
    const parsed = UpdateDeliveryZoneInputSchema.safeParse({ ...base, postal_code: ' 99902 ' });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.postal_code).toBe('99902');
  });

  it('accepts removing the delivery time', () => {
    expect(
      UpdateDeliveryZoneInputSchema.safeParse({ ...base, delivery_time_minutes: null }).success,
    ).toBe(true);
  });

  it('rejects a change without any value', () => {
    expect(UpdateDeliveryZoneInputSchema.safeParse(base).success).toBe(false);
  });

  it.each(['postal_code', 'delivery_fee_cents', 'min_order_cents'])(
    'rejects removing %s',
    (key) => {
      expect(UpdateDeliveryZoneInputSchema.safeParse({ ...base, [key]: null }).success).toBe(false);
    },
  );

  it('rejects an empty postal code', () => {
    expect(UpdateDeliveryZoneInputSchema.safeParse({ ...base, postal_code: ' ' }).success).toBe(
      false,
    );
  });
});

describe('route bodies never carry role, actor or ids of the session', () => {
  const field = { role: 'owner' };

  it.each([
    ['create', () => CreateDeliveryZoneBodySchema.safeParse({ ...validCreate, ...field })],
    ['update', () => UpdateDeliveryZoneBodySchema.safeParse({ name: 'Neu', actor: ACTOR })],
    [
      'update with a zone id',
      () => UpdateDeliveryZoneBodySchema.safeParse({ name: 'Neu', zone_id: ZONE_ID }),
    ],
    ['pickup time', () => SetPickupTimeBodySchema.safeParse({ pickup_time_minutes: 20, ...field })],
  ])('the %s body rejects a foreign field', (_label, parse) => {
    expect(parse().success).toBe(false);
  });

  it('the create body accepts the zone without role and actor', () => {
    const { role: _role, actor: _actor, ...body } = validCreate;
    expect(CreateDeliveryZoneBodySchema.safeParse(body).success).toBe(true);
  });

  it('the update body accepts a postal code', () => {
    expect(UpdateDeliveryZoneBodySchema.safeParse({ postal_code: '99902' }).success).toBe(true);
  });
});

describe('other commands', () => {
  it('archives a zone by id only', () => {
    expect(
      ArchiveDeliveryZoneInputSchema.safeParse({ role: 'owner', actor: ACTOR, zone_id: ZONE_ID })
        .success,
    ).toBe(true);
  });

  it.each([0, -10, 2.5])('rejects a pickup time of %s', (minutes) => {
    expect(
      SetPickupTimeInputSchema.safeParse({
        role: 'owner',
        actor: ACTOR,
        pickup_time_minutes: minutes,
      }).success,
    ).toBe(false);
  });
});

describe('name taken answer', () => {
  it('names only the zone that has the name, never the name itself', () => {
    expect(
      DeliveryZoneNameTakenResponseSchema.safeParse({
        ok: false,
        error: 'name_taken',
        zone_id: ZONE_ID,
        name: 'Neudorf/Nord (erfunden)',
      }).success,
    ).toBe(false);
    expect(
      DeliveryZoneNameTakenResponseSchema.safeParse({
        ok: false,
        error: 'name_taken',
        zone_id: ZONE_ID,
      }).success,
    ).toBe(true);
  });
});

describe('DeliveryZonesResponseSchema', () => {
  const zone = {
    id: ZONE_ID,
    name: 'Neudorf/Nord (erfunden)',
    postal_code: '99901',
    delivery_time_minutes: null,
    delivery_fee_cents: null,
    min_order_cents: 1500,
  };
  const response = {
    zones: [zone],
    incomplete: [{ place_id: ZONE_ID, zone_id: ZONE_ID, problem: 'zone_incomplete' }],
    pickup_time_minutes: 20,
    delivery_raster_minutes: [15, 30],
    pickup_raster_minutes: [10, 20],
  };

  it('carries zones with missing values and the maintenance notes of the zones', () => {
    expect(DeliveryZonesResponseSchema.safeParse(response).success).toBe(true);
  });

  it('carries a zone without a postal code and its note', () => {
    const withoutPostal = {
      ...response,
      zones: [{ ...zone, postal_code: null }],
      incomplete: [{ place_id: ZONE_ID, zone_id: ZONE_ID, problem: 'postal_code_missing' }],
    };
    expect(DeliveryZonesResponseSchema.safeParse(withoutPostal).success).toBe(true);
  });

  it('no longer carries a list of places in a zone', () => {
    const withAreas = {
      ...response,
      zones: [{ ...zone, areas: [{ id: AREA_ID, postal_code: '99901', district: null }] }],
    };
    expect(DeliveryZonesResponseSchema.safeParse(withAreas).success).toBe(false);
  });

  it('knows a zone that was left out because it breaks its form', () => {
    const withBroken = {
      ...response,
      incomplete: [{ zone_id: ZONE_ID, problem: 'invalid_zone' }],
    };
    expect(DeliveryZonesResponseSchema.safeParse(withBroken).success).toBe(true);
  });
});

describe('delivery zone events', () => {
  // Die Ort-Ereignisse entstehen nicht mehr, bleiben aber im Protokoll lesbar (ADR 0053).
  const TYPES = [
    'delivery_zone.created',
    'delivery_zone.updated',
    'delivery_zone.archived',
    'delivery_zone.area_added',
    'delivery_zone.area_removed',
    'pickup_time.changed',
  ];

  it.each(TYPES)('knows the event type %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('logs without an order', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'delivery_zone.created',
      actor: ACTOR,
      payload: { zone_id: ZONE_ID, postal_code: '99901' },
    });
    expect(result.success).toBe(true);
  });

  it('still reads a place of an old event: postal code and district, no person', () => {
    const payload = {
      zone_id: ZONE_ID,
      area_id: AREA_ID,
      postal_code: '99901',
      district: 'Testdorf (erfunden)',
    };
    expect(DeliveryZoneAreaEventPayloadSchema.safeParse(payload).success).toBe(true);
    expect(
      DeliveryZoneAreaEventPayloadSchema.safeParse({ ...payload, district: null }).success,
    ).toBe(true);
    const { postal_code: _postal, ...withoutPostal } = payload;
    expect(DeliveryZoneAreaEventPayloadSchema.safeParse(withoutPostal).success).toBe(false);
    expect(
      DeliveryZoneAreaEventPayloadSchema.safeParse({ ...payload, street: 'Teststraße' }).success,
    ).toBe(false);
  });
});
