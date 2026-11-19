import { describe, expect, it } from 'vitest';
import {
  OUTAGE_SNAPSHOT_VERSION,
  OutageOrderSchema,
  OutagePositionRowsSchema,
  OutagePositionSchema,
  OutageSnapshotSchema,
} from '@fluvo/schemas';

// Kombi-Gruppen im Lese-Stand für den Internetausfall (ADR 0013, ADR 0065 Nachtrag 2026-11-19): Die Küche liest ohne
// Netz, welche Gerichte zu welcher Kombi gehören und welche Beläge darin inklusive sind. Wie beim Tagespreis nur Name
// und Zuordnung, keine Beträge: Den zahlbaren Gesamtbetrag trägt die Bestellung. Ein Stand ohne Kombi-Feld (Version 3)
// wird verworfen, nie als „ohne Kombi“ gelesen. Erfundene Testdaten.

const PIZZA = {
  position_no: 1,
  quantity: 1,
  item_number: '10',
  item_name: 'Pizza Sonnenschein (erfunden)',
  variant_name: '32 cm',
  choices: [],
  extras: ['Schinken', 'Extra Käse'],
  included_extras: ['Schinken'],
  removals: [],
  note: null,
  offer_name: null,
} as const;

const COLA = {
  ...PIZZA,
  position_no: 2,
  item_number: null,
  item_name: 'Cola (erfunden)',
  variant_name: '0,5 l',
  extras: [],
  included_extras: [],
} as const;

const GROUP = { group_no: 1, name: 'Pizza-Party (erfunden)', position_nos: [1, 2] } as const;

const ORDER = {
  id: '44444444-4444-4444-8444-444444444501',
  order_number: '0501',
  order_type: 'pickup',
  acknowledged: true,
  business_date: '2026-11-16',
  received_at: '2026-11-16T11:00:00.000Z',
  total_cents: 1390,
  manual_total: false,
  delivery_address: null,
  delivery_address_pending: false,
  note: null,
  positions: [PIZZA, COLA],
  combo_groups: [GROUP],
} as const;

const SNAPSHOT = {
  version: OUTAGE_SNAPSHOT_VERSION,
  tenant_id: '0d0d0d0d-0000-4000-8000-00000000a501',
  device_binding: 'a'.repeat(64),
  business_date: '2026-11-16',
  business_day_ends_at: '2026-11-17T03:00:00.000Z',
  capturedAt: '2026-11-16T11:05:00.000Z',
  signed_in_at: '2026-11-16T10:00:00.000Z',
  timezone: 'Europe/Berlin',
  orders: [ORDER],
  incomplete: [],
  truncated: false,
} as const;

describe('combo groups in the outage snapshot', () => {
  it('is version 4, with the combo groups', () => {
    expect(OUTAGE_SNAPSHOT_VERSION).toBe(4);
  });

  it('carries each group with its frozen name and positions, and an empty list without combo', () => {
    expect(OutageOrderSchema.parse(ORDER).combo_groups).toEqual([GROUP]);
    expect(
      OutageOrderSchema.parse({ ...ORDER, positions: [{ ...COLA }], combo_groups: [] })
        .combo_groups,
    ).toEqual([]);
  });

  it('requires the field on the order', () => {
    const { combo_groups: _dropped, ...older } = ORDER;

    expect(OutageOrderSchema.safeParse(older).success).toBe(false);
  });

  it.each([
    ['combo_price_cents', 1240],
    ['list_price_sum_cents', 1550],
    ['offer_id', '00000000-0000-4000-8000-0000000000c1'],
  ])('refuses %s on a group: the combo stays a name, without amounts', (field, value) => {
    expect(
      OutageOrderSchema.safeParse({ ...ORDER, combo_groups: [{ ...GROUP, [field]: value }] })
        .success,
    ).toBe(false);
  });

  it.each([
    ['a position that is not in the order', { ...GROUP, position_nos: [1, 7] }],
    ['no position', { ...GROUP, position_nos: [] }],
    ['positions out of order', { ...GROUP, position_nos: [2, 1] }],
    ['a blank name', { ...GROUP, name: '  ' }],
  ])('refuses a group with %s', (_label, group) => {
    expect(OutageOrderSchema.safeParse({ ...ORDER, combo_groups: [group] }).success).toBe(false);
  });

  it('refuses one position in two groups and a group position with a quantity above 1', () => {
    expect(
      OutageOrderSchema.safeParse({
        ...ORDER,
        combo_groups: [GROUP, { ...GROUP, group_no: 2 }],
      }).success,
    ).toBe(false);
    expect(
      OutageOrderSchema.safeParse({ ...ORDER, positions: [PIZZA, { ...COLA, quantity: 2 }] })
        .success,
    ).toBe(false);
  });

  it('marks the included toppings by name; each is one of the extras of the position', () => {
    expect(OutagePositionSchema.parse(PIZZA).included_extras).toEqual(['Schinken']);
    expect(OutagePositionSchema.safeParse({ ...PIZZA, included_extras: ['Salami'] }).success).toBe(
      false,
    );
    const { included_extras: _dropped, ...older } = PIZZA;
    expect(OutagePositionSchema.safeParse(older).success).toBe(false);
  });

  it('reads the included mark from the frozen extras, without their surcharge', () => {
    const rows = OutagePositionRowsSchema.parse([
      {
        position_no: 1,
        quantity: 1,
        item_number: '10',
        item_name: 'Pizza Sonnenschein (erfunden)',
        variant_name: '32 cm',
        choices: [],
        options: [
          { name: 'Schinken', surcharge_cents: 0, included: true },
          { name: 'Extra Käse', surcharge_cents: 150 },
        ],
        removals: [],
        note: null,
        offer_name: null,
      },
    ]);

    expect(rows[0]).toMatchObject({
      extras: ['Schinken', 'Extra Käse'],
      included_extras: ['Schinken'],
    });
  });

  it('accepts the snapshot and rejects a snapshot of version 3 without combo groups', () => {
    expect(OutageSnapshotSchema.safeParse(SNAPSHOT).success).toBe(true);
    const old = {
      ...SNAPSHOT,
      version: 3,
      orders: [
        {
          ...ORDER,
          combo_groups: undefined,
          positions: ORDER.positions.map(({ included_extras: _dropped, ...position }) => position),
        },
      ],
    };
    expect(OutageSnapshotSchema.safeParse(old).success).toBe(false);
  });
});
