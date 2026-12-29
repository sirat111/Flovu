import { describe, expect, it } from 'vitest';
import {
  CreateWebsiteOrderInputSchema,
  CreateWebsiteOrderResultSchema,
  DEFAULT_WEBSITE_ORDER_LIMITS,
  WebsiteOrderKeySchema,
  WebsiteOrderLimitsSchema,
} from '@fluvo/schemas';

// Die Bestellung der Website (ADR 0081 Punkte 5 bis 8): eine eigene, enge Form. Kanal, Akteur, Quittung, Zeiten und
// alle Ausnahmen einer Person setzt nie der Browser. Der Schluessel ist genau die Form, die die Website erzeugt
// (128 Bit, hexadezimal, klein), damit sich mit geratenen Schluesseln keine fremde Bestellung auslesen laesst. Das
// Ergebnis traegt nie Personendaten. Erfundene Kennungen und Rufnummern.

const KEY = '0123456789abcdef0123456789abcdef';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const OPTION_ID = '33333333-3333-4333-8333-333333333333';
const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const ADDRESS = { street: 'Erfundene Webgasse', house_number: '7a', postal_code: '99901' } as const;

const pickup = {
  order_type: 'pickup',
  idempotency_key: KEY,
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2, option_ids: [OPTION_ID] }],
  contact_phone: '+49 30 23125 611',
  expected_total_cents: 2400,
  shown_minutes: 20,
} as const;
const delivery = {
  ...pickup,
  order_type: 'delivery',
  delivery_address: ADDRESS,
  shown_minutes: 35,
} as const;

function unknownKeysOf(input: unknown): readonly string[] {
  const parsed = CreateWebsiteOrderInputSchema.safeParse(input);
  if (parsed.success) return [];
  return parsed.error.issues.flatMap((issue) =>
    issue.code === 'unrecognized_keys' ? issue.keys : [],
  );
}

function without(input: object, field: string): Record<string, unknown> {
  return Object.fromEntries(Object.entries(input).filter(([key]) => key !== field));
}

const accepts = (input: unknown) => CreateWebsiteOrderInputSchema.safeParse(input).success;

describe('WebsiteOrderKeySchema', () => {
  it('accepts exactly 32 lowercase hexadecimal characters', () => {
    expect(WebsiteOrderKeySchema.safeParse(KEY).success).toBe(true);
    expect(WebsiteOrderKeySchema.safeParse('f'.repeat(32)).success).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['31 characters', KEY.slice(1)],
    ['33 characters', `${KEY}0`],
    ['upper case', KEY.toUpperCase()],
    ['one upper case letter', `${KEY.slice(0, 31)}A`],
    ['a letter beyond f', `${KEY.slice(0, 31)}g`],
    ['the quote prefix', `quote:${KEY.slice(6)}`],
    ['a uuid with dashes', '01234567-89ab-4def-8123-456789abcdef'],
    ['surrounding space', ` ${KEY}`],
    ['a phone number', '+49 30 23125 611'],
  ])('rejects %s', (_label, key) => {
    expect(WebsiteOrderKeySchema.safeParse(key).success).toBe(false);
  });
});

describe('WebsiteOrderLimitsSchema', () => {
  it('has the agreed start values and they pass the schema', () => {
    expect(DEFAULT_WEBSITE_ORDER_LIMITS).toEqual({
      max_total_cents: 10_000,
      max_open_per_phone: 3,
      max_waiting: 10,
    });
    expect(WebsiteOrderLimitsSchema.safeParse(DEFAULT_WEBSITE_ORDER_LIMITS).success).toBe(true);
  });

  it('accepts the smallest values', () => {
    const smallest = { max_total_cents: 1, max_open_per_phone: 1, max_waiting: 1 };
    expect(WebsiteOrderLimitsSchema.safeParse(smallest).success).toBe(true);
  });

  it.each(['max_total_cents', 'max_open_per_phone', 'max_waiting'] as const)(
    '%s must be a positive whole number and is required',
    (field) => {
      for (const value of [0, -1, 1.5, '5', null]) {
        const limits = { ...DEFAULT_WEBSITE_ORDER_LIMITS, [field]: value };
        expect(WebsiteOrderLimitsSchema.safeParse(limits).success).toBe(false);
      }
      const { [field]: _dropped, ...missing } = DEFAULT_WEBSITE_ORDER_LIMITS;
      expect(WebsiteOrderLimitsSchema.safeParse(missing).success).toBe(false);
    },
  );

  it('rejects an unknown field', () => {
    const limits = { ...DEFAULT_WEBSITE_ORDER_LIMITS, max_items: 5 };
    expect(WebsiteOrderLimitsSchema.safeParse(limits).success).toBe(false);
  });
});

describe('CreateWebsiteOrderInputSchema', () => {
  it('accepts a pickup and a delivery with optional name and note', () => {
    expect(accepts(pickup)).toBe(true);
    expect(accepts(delivery)).toBe(true);
    const named = { contact_name: 'Wilma Webgast (erfunden)', note: 'Bitte klingeln (erfunden)' };
    expect(accepts({ ...pickup, ...named })).toBe(true);
    expect(accepts({ ...delivery, ...named })).toBe(true);
  });

  it('accepts null as the shown time when the preview showed none', () => {
    expect(accepts({ ...pickup, shown_minutes: null })).toBe(true);
    expect(accepts({ ...delivery, shown_minutes: null })).toBe(true);
  });

  it('accepts the optional parts of a position', () => {
    const items = [
      {
        item_id: ITEM_ID,
        variant_id: VARIANT_ID,
        quantity: 1,
        choice_ids: [OPTION_ID],
        note: 'ohne Zwiebeln (erfunden)',
      },
    ];
    expect(accepts({ ...pickup, items })).toBe(true);
  });

  it('rejects takeaway: that is the guest at the counter', () => {
    expect(accepts({ ...pickup, order_type: 'takeaway' })).toBe(false);
  });

  it.each(['idempotency_key', 'items', 'contact_phone', 'expected_total_cents', 'shown_minutes'])(
    'requires %s',
    (field) => {
      for (const input of [pickup, delivery]) {
        expect(accepts(without(input, field))).toBe(false);
      }
    },
  );

  it('requires an address with street and house number on a delivery', () => {
    const { delivery_address: _dropped, ...withoutAddress } = delivery;
    expect(accepts(withoutAddress)).toBe(false);
    const { street: _street, ...noStreet } = ADDRESS;
    const { house_number: _number, ...noNumber } = ADDRESS;
    expect(accepts({ ...delivery, delivery_address: noStreet })).toBe(false);
    expect(accepts({ ...delivery, delivery_address: noNumber })).toBe(false);
  });

  it('rejects an address on a pickup', () => {
    expect(unknownKeysOf({ ...pickup, delivery_address: ADDRESS })).toEqual(['delivery_address']);
  });

  it.each([
    ['channel', 'website'],
    ['actor', 'website'],
    ['acknowledged', true],
    ['confirmed_minutes', 20],
    ['requested_time', { date: '2026-10-06', time: '19:00' }],
    ['manual_total_cents', 100],
    ['waive_minimum_order', true],
    ['combos', []],
    ['remember_customer', 'yes'],
    ['keep_known_address', true],
    ['remember_customer_question_version', 'v1'],
  ])('rejects the field %s from the browser', (field, value) => {
    expect(unknownKeysOf({ ...pickup, [field]: value })).toEqual([field]);
    expect(unknownKeysOf({ ...delivery, [field]: value })).toEqual([field]);
  });

  it('rejects removed ingredients on a position', () => {
    const items = [
      { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1, removed_ingredient_ids: [ITEM_ID] },
    ];
    expect(unknownKeysOf({ ...pickup, items })).toEqual(['removed_ingredient_ids']);
  });

  it('rejects a key of any other form', () => {
    for (const key of [KEY.toUpperCase(), `quote:${KEY.slice(6)}`, 'website-0001']) {
      expect(accepts({ ...pickup, idempotency_key: key })).toBe(false);
    }
  });

  it.each([0, -5, 1.5, '20'])('rejects %s as the shown time', (minutes) => {
    expect(accepts({ ...pickup, shown_minutes: minutes })).toBe(false);
  });

  it.each([-1, 1.5, '2400', null])('rejects %s as the expected total', (total) => {
    expect(accepts({ ...pickup, expected_total_cents: total })).toBe(false);
  });

  it('rejects an empty phone number and an empty basket', () => {
    expect(accepts({ ...pickup, contact_phone: '   ' })).toBe(false);
    expect(accepts({ ...pickup, items: [] })).toBe(false);
  });
});

describe('CreateWebsiteOrderResultSchema', () => {
  const ok = {
    ok: true,
    order_id: ORDER_ID,
    order_number: '17',
    status: 'received',
    total_cents: 2400,
    quoted_minutes: 20,
  } as const;
  const parses = (result: unknown) => CreateWebsiteOrderResultSchema.safeParse(result).success;

  it('accepts a created order, also without a time', () => {
    expect(parses(ok)).toBe(true);
    expect(parses({ ...ok, quoted_minutes: null })).toBe(true);
    expect(parses({ ...ok, status: 'cancelled' })).toBe(true);
  });

  it('a created order carries no personal data and nothing else', () => {
    expect(parses({ ...ok, contact_phone: '+49 30 23125 611' })).toBe(false);
    expect(parses({ ...ok, contact_name: 'Wilma Webgast (erfunden)' })).toBe(false);
    const { total_cents: _total, ...withoutTotal } = ok;
    const { quoted_minutes: _minutes, ...withoutMinutes } = ok;
    expect(parses(withoutTotal)).toBe(false);
    expect(parses(withoutMinutes)).toBe(false);
  });

  it.each([
    'intake_unreachable',
    'phone_unusable',
    'phone_limit_reached',
    'waiting_limit_reached',
    'large_order',
  ])('accepts the plain refusal %s', (error) => {
    expect(parses({ ok: false, error })).toBe(true);
    expect(parses({ ok: false, error, max_total_cents: 10_000 })).toBe(false);
  });

  it('the total limit names the limit', () => {
    expect(parses({ ok: false, error: 'total_limit_exceeded', max_total_cents: 10_000 })).toBe(
      true,
    );
    expect(parses({ ok: false, error: 'total_limit_exceeded' })).toBe(false);
  });

  it.each(['total_changed', 'minutes_changed'])(
    '%s always names the new total and the new time',
    (error) => {
      expect(parses({ ok: false, error, total_cents: 2650, promised_minutes: 35 })).toBe(true);
      expect(parses({ ok: false, error, total_cents: 2650, promised_minutes: null })).toBe(true);
      expect(parses({ ok: false, error, total_cents: 2650 })).toBe(false);
      expect(parses({ ok: false, error, promised_minutes: 35 })).toBe(false);
    },
  );

  it.each([
    'invalid_input',
    'closed',
    'item_unavailable',
    'not_found',
    'below_minimum_order',
    'outside_delivery_area',
    'day_closed',
  ])('passes on the refusal %s of the shared path', (error) => {
    expect(parses({ ok: false, error })).toBe(true);
  });

  it('rejects an unknown refusal', () => {
    expect(parses({ ok: false, error: 'quote_unknown' })).toBe(false);
    expect(parses({ ok: false, error: 'something_else' })).toBe(false);
  });
});
