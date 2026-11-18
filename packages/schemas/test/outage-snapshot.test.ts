import { describe, expect, it } from 'vitest';
import {
  OUTAGE_SNAPSHOT_VERSION,
  OutageOrderSchema,
  OutageOrdersResponseSchema,
  OutagePositionSchema,
  OutageSnapshotSchema,
} from '@fluvo/schemas';

// Lese-Stand für den Internetausfall (ADR 0013, Q10, Q75): was davon auf dem geteilten Tablet liegt, ist
// abschließend. Name, Rufnummer, PLZ und Stockwerk haben hier keinen Platz; die strikte Form lehnt sie ab, statt
// sie still mitzunehmen. Die Notizen gehören dazu, weil fluvo noch keine Bons druckt. Erfundene Testdaten.

const POSITION = {
  position_no: 1,
  quantity: 2,
  item_number: '23',
  item_name: 'Pizza Funghi (erfunden)',
  variant_name: 'groß',
  choices: [],
  extras: ['Extra Käse'],
  removals: ['Zwiebeln'],
  note: 'gut durchgebacken',
  offer_name: null,
} as const;

const DELIVERY = {
  id: '44444444-4444-4444-8444-444444444444',
  order_number: '0419',
  order_type: 'delivery',
  acknowledged: true,
  business_date: '2026-10-06',
  received_at: '2026-10-06T17:41:00.000Z',
  total_cents: 2340,
  manual_total: false,
  delivery_address: {
    street: 'Musterstraße (erfunden)',
    house_number: '12',
    city_district: 'Testviertel-Nord (erfunden)',
  },
  delivery_address_pending: false,
  note: 'Bitte klingeln (erfunden)',
  positions: [POSITION],
} as const;

const PICKUP = {
  ...DELIVERY,
  id: '55555555-5555-4555-8555-555555555555',
  order_number: '0420',
  order_type: 'pickup',
  delivery_address: null,
} as const;

const TENANT_ID = '0d0d0d0d-0000-4000-8000-00000000a092';

const SNAPSHOT = {
  version: OUTAGE_SNAPSHOT_VERSION,
  tenant_id: TENANT_ID,
  device_binding: 'a'.repeat(64),
  business_date: '2026-10-06',
  business_day_ends_at: '2026-10-07T03:00:00.000Z',
  capturedAt: '2026-10-06T18:00:00.000Z',
  signed_in_at: '2026-10-06T10:00:00.000Z',
  timezone: 'Europe/Berlin',
  orders: [DELIVERY, PICKUP],
  incomplete: [],
  truncated: false,
} as const;

describe('OutagePositionSchema', () => {
  it('accepts the frozen quantity, number, name, size, extras and left-out ingredients', () => {
    expect(OutagePositionSchema.parse(POSITION)).toEqual(POSITION);
  });

  it('accepts a dish without a number, size and note', () => {
    expect(
      OutagePositionSchema.safeParse({
        ...POSITION,
        item_number: null,
        variant_name: null,
        note: null,
      }).success,
    ).toBe(true);
  });

  it('requires the note field and rejects an empty note', () => {
    const { note: _note, ...without } = POSITION;
    expect(OutagePositionSchema.safeParse(without).success).toBe(false);
    expect(OutagePositionSchema.safeParse({ ...POSITION, note: '' }).success).toBe(false);
  });

  it.each(['unit_price_cents', 'line_total_cents', 'credit_cents'])(
    'rejects %s: line amounts stay off the device',
    (field) => {
      expect(OutagePositionSchema.safeParse({ ...POSITION, [field]: 'x' }).success).toBe(false);
    },
  );

  it('carries the frozen offer name and requires the field, empty without an offer', () => {
    expect(OutagePositionSchema.parse({ ...POSITION, offer_name: 'Pizzatag (erfunden)' })).toEqual({
      ...POSITION,
      offer_name: 'Pizzatag (erfunden)',
    });
    const { offer_name: _offer, ...without } = POSITION;
    expect(OutagePositionSchema.safeParse(without).success).toBe(false);
    expect(OutagePositionSchema.safeParse({ ...POSITION, offer_name: '   ' }).success).toBe(false);
  });

  it.each([
    ['list_price_cents', 950],
    ['offer', { name: 'Pizzatag (erfunden)', list_price_cents: 950 }],
    ['offer_id', '0c8c0c8c-0c8c-4c8c-8c8c-0000000001d0'],
  ])('rejects %s: the offer stays a name, without amounts', (field, value) => {
    expect(OutagePositionSchema.safeParse({ ...POSITION, [field]: value }).success).toBe(false);
  });

  it('keeps extras as names only, without their surcharge', () => {
    expect(
      OutagePositionSchema.safeParse({
        ...POSITION,
        choices: [],
        extras: [{ name: 'Extra Käse', surcharge_cents: 150 }],
      }).success,
    ).toBe(false);
  });
});

describe('OutageOrderSchema', () => {
  it('accepts a delivery with a street line and a pickup without an address', () => {
    expect(OutageOrderSchema.safeParse(DELIVERY).success).toBe(true);
    expect(OutageOrderSchema.safeParse(PICKUP).success).toBe(true);
  });

  it('carries the order note and accepts an order without one', () => {
    expect(OutageOrderSchema.parse(DELIVERY).note).toBe('Bitte klingeln (erfunden)');
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, note: null }).success).toBe(true);
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, note: '' }).success).toBe(false);
  });

  it.each(['contact_name', 'contact_phone', 'phone', 'name', 'customer'])('rejects %s', (field) => {
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, [field]: 'Erika (erfunden)' }).success).toBe(
      false,
    );
  });

  it.each(['postal_code', 'floor'])('rejects %s in the address', (field) => {
    expect(
      OutageOrderSchema.safeParse({
        ...DELIVERY,
        delivery_address: { ...DELIVERY.delivery_address, [field]: '99901' },
      }).success,
    ).toBe(false);
  });

  it('rejects an order without dishes: there is nothing the kitchen could read', () => {
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, positions: [] }).success).toBe(false);
  });

  it('binds the address to the delivery in both directions', () => {
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, delivery_address: null }).success).toBe(
      false,
    );
    expect(
      OutageOrderSchema.safeParse({ ...PICKUP, delivery_address: DELIVERY.delivery_address })
        .success,
    ).toBe(false);
  });

  it('binds the pending mark to the gap in the address', () => {
    expect(
      OutageOrderSchema.safeParse({ ...DELIVERY, delivery_address_pending: true }).success,
    ).toBe(false);
    expect(
      OutageOrderSchema.safeParse({
        ...DELIVERY,
        delivery_address: { street: null, house_number: null, city_district: null },
        delivery_address_pending: true,
      }).success,
    ).toBe(true);
  });

  it('rejects an amount that is not whole cents', () => {
    expect(OutageOrderSchema.safeParse({ ...DELIVERY, total_cents: 23.4 }).success).toBe(false);
  });
});

describe('OutageOrdersResponseSchema', () => {
  const RESPONSE = {
    tenant_id: TENANT_ID,
    business_date: '2026-10-06',
    business_day_ends_at: '2026-10-07T03:00:00.000Z',
    orders: [DELIVERY],
    incomplete: [
      {
        id: '66666666-6666-4666-8666-666666666666',
        order_number: '0421',
        business_date: '2026-10-06',
        problem: 'delivery_without_address',
      },
    ],
    truncated: true,
  } as const;

  it('accepts the server answer', () => {
    expect(OutageOrdersResponseSchema.parse(RESPONSE)).toEqual(RESPONSE);
  });

  it('requires the tenant the orders belong to', () => {
    const { tenant_id: _tenant, ...without } = RESPONSE;
    expect(OutageOrdersResponseSchema.safeParse(without).success).toBe(false);
    expect(OutageOrdersResponseSchema.safeParse({ ...RESPONSE, tenant_id: 'x' }).success).toBe(
      false,
    );
  });

  it('rejects an unknown field', () => {
    expect(OutageOrdersResponseSchema.safeParse({ ...RESPONSE, people: [] }).success).toBe(false);
  });
});

describe('OutageSnapshotSchema', () => {
  it('survives a round trip through the device storage format', () => {
    const stored: unknown = JSON.parse(JSON.stringify(SNAPSHOT));
    expect(OutageSnapshotSchema.parse(stored)).toEqual(SNAPSHOT);
  });

  it('accepts an empty list: no running orders is a state of its own', () => {
    expect(OutageSnapshotSchema.safeParse({ ...SNAPSHOT, orders: [] }).success).toBe(true);
  });

  it('is version 3, with the offer name', () => {
    expect(OUTAGE_SNAPSHOT_VERSION).toBe(3);
  });

  it('rejects a snapshot of version 2: it knows no offer name and is not read as one without', () => {
    const { offer_name: _offer, ...withoutOffer } = POSITION;
    const old = {
      ...SNAPSHOT,
      version: 2,
      orders: SNAPSHOT.orders.map((order) => ({ ...order, positions: [withoutOffer] })),
    };
    expect(OutageSnapshotSchema.safeParse(old).success).toBe(false);
  });

  it('rejects another version', () => {
    expect(
      OutageSnapshotSchema.safeParse({ ...SNAPSHOT, version: OUTAGE_SNAPSHOT_VERSION + 1 }).success,
    ).toBe(false);
  });

  it.each(['contact_name', 'contact_phone', 'display_name', 'restaurant', 'user'])(
    'rejects %s on the snapshot itself',
    (field) => {
      expect(OutageSnapshotSchema.safeParse({ ...SNAPSHOT, [field]: 'x' }).success).toBe(false);
    },
  );

  it.each([
    'version',
    'tenant_id',
    'device_binding',
    'business_date',
    'business_day_ends_at',
    'capturedAt',
    'signed_in_at',
    'timezone',
    'orders',
    'incomplete',
    'truncated',
  ])('requires %s', (field) => {
    const without: Record<string, unknown> = { ...SNAPSHOT };
    delete without[field];
    expect(OutageSnapshotSchema.safeParse(without).success).toBe(false);
  });
});
