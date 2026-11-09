import { describe, expect, it } from 'vitest';
import {
  AddDeliveryZoneAreaBodySchema,
  AddDeliveryZoneAreaInputSchema,
  ArchiveDeliveryZoneInputSchema,
  CreateDeliveryZoneBodySchema,
  CreateDeliveryZoneInputSchema,
  DeliveryZoneAreaEventPayloadSchema,
  DeliveryZoneAreaTakenResponseSchema,
  DeliveryZonesResponseSchema,
  MAX_ZONE_AMOUNT_CENTS,
  MAX_ZONE_AREAS,
  OrderEventInputSchema,
  OrderEventTypeSchema,
  RemoveDeliveryZoneAreaInputSchema,
  SetPickupTimeBodySchema,
  SetPickupTimeInputSchema,
  UpdateDeliveryZoneBodySchema,
  UpdateDeliveryZoneInputSchema,
} from '@fluvo/schemas';

// Pflege der Lieferzonen an der Grenze (FA-17, Q47). Rolle und Akteur stehen nur in der Kern-Eingabe; der
// HTTP-Body kennt sie nicht. Gebuehr und Mindestwert sind beim Anlegen Pflicht, die Lieferzeit nicht (FA-17 1a).
// Erfundene Testdaten.

const ZONE_ID = '33333333-3333-4333-8333-333333333333';
const AREA_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000103';

const validCreate = {
  role: 'owner',
  actor: ACTOR,
  name: 'Zone Nord (erfunden)',
  delivery_time_minutes: 30,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  areas: [{ postal_code: '99901', district: 'Testdorf (erfunden)' }, { postal_code: '99902' }],
};

describe('CreateDeliveryZoneInputSchema', () => {
  it('accepts a zone with three values and its places', () => {
    expect(CreateDeliveryZoneInputSchema.safeParse(validCreate).success).toBe(true);
  });

  it('accepts a zone without a delivery time (FA-17 1a)', () => {
    const input = { ...validCreate, delivery_time_minutes: null };
    expect(CreateDeliveryZoneInputSchema.safeParse(input).success).toBe(true);
  });

  it('rejects a new zone without any place', () => {
    expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, areas: [] }).success).toBe(
      false,
    );
  });

  it.each(['delivery_fee_cents', 'min_order_cents'])('rejects a zone without %s (Q47)', (key) => {
    expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, [key]: null }).success).toBe(
      false,
    );
    const { [key]: _dropped, ...rest } = validCreate as Record<string, unknown>;
    expect(CreateDeliveryZoneInputSchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ['a negative fee', { delivery_fee_cents: -1 }],
    ['a fee in fractions of a cent', { delivery_fee_cents: 2.5 }],
    ['a fee above the limit', { delivery_fee_cents: MAX_ZONE_AMOUNT_CENTS + 1 }],
    ['a minimum above the limit', { min_order_cents: MAX_ZONE_AMOUNT_CENTS + 1 }],
    ['a delivery time of 0', { delivery_time_minutes: 0 }],
    ['an empty name', { name: '   ' }],
    ['a name with a control character', { name: 'Zone\u0007 Nord' }],
    [
      'too many places',
      {
        areas: Array.from({ length: MAX_ZONE_AREAS + 1 }, (_, n) => ({
          postal_code: String(10000 + n),
        })),
      },
    ],
  ])('rejects %s', (_label, change) => {
    expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, ...change }).success).toBe(
      false,
    );
  });

  it('trims the name and the place and treats an empty district as the whole postal code', () => {
    const parsed = CreateDeliveryZoneInputSchema.parse({
      ...validCreate,
      name: '  Zone Nord (erfunden) ',
      areas: [{ postal_code: ' 99901 ', district: '   ' }],
    });
    expect(parsed.name).toBe('Zone Nord (erfunden)');
    expect(parsed.areas).toEqual([{ postal_code: '99901', district: null }]);
  });

  it.each([
    ['an empty postal code', { postal_code: '  ' }],
    ['a postal code with a tab inside', { postal_code: '999\t01' }],
    ['a postal code that is too long', { postal_code: '9'.repeat(21) }],
    ['a district with a control character', { postal_code: '99901', district: 'Mitte\u0000' }],
    ['an unknown field', { postal_code: '99901', city: 'Testort' }],
  ])('rejects a place with %s', (_label, area) => {
    expect(CreateDeliveryZoneInputSchema.safeParse({ ...validCreate, areas: [area] }).success).toBe(
      false,
    );
  });
});

describe('UpdateDeliveryZoneInputSchema', () => {
  const base = { role: 'owner', actor: ACTOR, zone_id: ZONE_ID };

  it('accepts a single changed value', () => {
    expect(
      UpdateDeliveryZoneInputSchema.safeParse({ ...base, delivery_fee_cents: 300 }).success,
    ).toBe(true);
  });

  it('accepts removing the delivery time', () => {
    expect(
      UpdateDeliveryZoneInputSchema.safeParse({ ...base, delivery_time_minutes: null }).success,
    ).toBe(true);
  });

  it('rejects a change without any value', () => {
    expect(UpdateDeliveryZoneInputSchema.safeParse(base).success).toBe(false);
  });

  it.each(['delivery_fee_cents', 'min_order_cents'])('rejects removing %s (Q47)', (key) => {
    expect(UpdateDeliveryZoneInputSchema.safeParse({ ...base, [key]: null }).success).toBe(false);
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
    [
      'add place',
      () => AddDeliveryZoneAreaBodySchema.safeParse({ postal_code: '99901', ...field }),
    ],
    ['pickup time', () => SetPickupTimeBodySchema.safeParse({ pickup_time_minutes: 20, ...field })],
  ])('the %s body rejects a foreign field', (_label, parse) => {
    expect(parse().success).toBe(false);
  });

  it('the create body accepts the zone without role and actor', () => {
    const { role: _role, actor: _actor, ...body } = validCreate;
    expect(CreateDeliveryZoneBodySchema.safeParse(body).success).toBe(true);
  });
});

describe('other commands', () => {
  it('adds a place to a zone', () => {
    expect(
      AddDeliveryZoneAreaInputSchema.safeParse({
        role: 'owner',
        actor: ACTOR,
        zone_id: ZONE_ID,
        postal_code: '99903',
        district: null,
      }).success,
    ).toBe(true);
  });

  it('removes a place and a zone by id only', () => {
    expect(
      RemoveDeliveryZoneAreaInputSchema.safeParse({ role: 'owner', actor: ACTOR, area_id: AREA_ID })
        .success,
    ).toBe(true);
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

describe('area taken answer', () => {
  it('names only the zone that holds the place, never the place itself', () => {
    expect(
      DeliveryZoneAreaTakenResponseSchema.safeParse({
        ok: false,
        error: 'area_taken',
        zone_id: ZONE_ID,
        postal_code: '99901',
      }).success,
    ).toBe(false);
    expect(
      DeliveryZoneAreaTakenResponseSchema.safeParse({
        ok: false,
        error: 'area_taken',
        zone_id: ZONE_ID,
      }).success,
    ).toBe(true);
  });
});

describe('DeliveryZonesResponseSchema', () => {
  const zone = {
    id: ZONE_ID,
    name: 'Zone Nord (erfunden)',
    delivery_time_minutes: null,
    delivery_fee_cents: null,
    min_order_cents: 1500,
    areas: [{ id: AREA_ID, postal_code: '99901', district: null }],
  };
  const response = {
    zones: [zone],
    incomplete: [{ place_id: AREA_ID, zone_id: ZONE_ID, problem: 'zone_incomplete' }],
    pickup_time_minutes: 20,
    delivery_raster_minutes: [15, 30],
    pickup_raster_minutes: [10, 20],
  };

  it('carries zones with missing values and the maintenance notes of the places', () => {
    expect(DeliveryZonesResponseSchema.safeParse(response).success).toBe(true);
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
      type: 'delivery_zone.area_added',
      actor: ACTOR,
      payload: { zone_id: ZONE_ID, area_id: AREA_ID },
    });
    expect(result.success).toBe(true);
  });

  it('makes a place recognisable in the log: postal code and district, no person', () => {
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
