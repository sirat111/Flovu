import { OrderStatusSchema, OrderTypeSchema, TERMINAL_STATES } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import { isDeliveryAddressPending } from '../src/order-list-rows.js';

// Merkmal `delivery_address_pending` (Nachtrag 2026-11-04 in ADR 0040), rein und ohne Datenbank: wahr
// genau fuer eine offene Lieferung mit PLZ, bei der Strasse oder Hausnummer fehlt.

const STREET = 'Lückenweg (erfunden)';
const HOUSE = '7a';

const PENDING = {
  order_type: 'delivery',
  status: 'received',
  has_postal_code: true,
  delivery_street: null,
  delivery_house_number: null,
} as const;

describe('isDeliveryAddressPending', () => {
  it.each([
    { title: 'neither street nor house number', street: null, house: null },
    { title: 'only the street', street: STREET, house: null },
    { title: 'only the house number', street: null, house: HOUSE },
  ])('is true for an open delivery with a postal code and $title', ({ street, house }) => {
    expect(
      isDeliveryAddressPending({
        ...PENDING,
        delivery_street: street,
        delivery_house_number: house,
      }),
    ).toBe(true);
  });

  it('is false with street and house number', () => {
    expect(
      isDeliveryAddressPending({
        ...PENDING,
        delivery_street: STREET,
        delivery_house_number: HOUSE,
      }),
    ).toBe(false);
  });

  it('is false without a postal code: that order is broken, there is nothing to complete', () => {
    expect(isDeliveryAddressPending({ ...PENDING, has_postal_code: false })).toBe(false);
  });

  it.each(TERMINAL_STATES)('is false once the order ended as %s', (status) => {
    expect(isDeliveryAddressPending({ ...PENDING, status })).toBe(false);
  });

  it.each(OrderTypeSchema.options.filter((type) => type !== 'delivery'))(
    'is false for a %s, in every state',
    (orderType) => {
      for (const status of OrderStatusSchema.options) {
        expect(isDeliveryAddressPending({ ...PENDING, order_type: orderType, status })).toBe(false);
      }
    },
  );
});
