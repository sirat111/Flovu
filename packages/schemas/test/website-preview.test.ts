import { describe, expect, it } from 'vitest';
import { WebsitePreviewInputSchema, WebsitePreviewResultSchema } from '@fluvo/schemas/site';

// Die Vorschau der Website (ADR 0081 Punkte 5 bis 8): Der Gast schickt nur, was die Rechnung braucht. Name, Rufnummer,
// Strasse und Notiz gehoeren nicht hierher, ein Betrag oder eine Zeit erst recht nicht. Die Antwort nennt Summe, Gebuehr
// und Zeit oder genau einen Grund, warum es so nicht geht. Erfundene Kennungen.

const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const OPTION_ID = '33333333-3333-4333-8333-333333333333';
const position = { item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 2, option_ids: [OPTION_ID] };

const pickup = { order_type: 'pickup', items: [position] } as const;
const delivery = {
  order_type: 'delivery',
  items: [position],
  delivery_address: { postal_code: '99901', city_district: 'Testviertel (erfunden)' },
} as const;

const accepts = (input: unknown) => WebsitePreviewInputSchema.safeParse(input).success;
const answers = (result: unknown) => WebsitePreviewResultSchema.safeParse(result).success;

describe('WebsitePreviewInputSchema', () => {
  it('accepts a pickup and a delivery to a place', () => {
    expect(accepts(pickup)).toBe(true);
    expect(accepts(delivery)).toBe(true);
    expect(accepts({ ...delivery, delivery_address: { postal_code: '99901' } })).toBe(true);
  });

  it.each([
    ['a delivery without a place', { ...delivery, delivery_address: undefined }],
    ['a pickup with a place', { ...pickup, delivery_address: delivery.delivery_address }],
    ['takeaway, which is the guest at the counter', { ...pickup, order_type: 'takeaway' }],
    ['no position', { ...pickup, items: [] }],
    ['51 positions', { ...pickup, items: Array.from({ length: 51 }, () => position) }],
    ['a quantity of zero', { ...pickup, items: [{ ...position, quantity: 0 }] }],
    ['a quantity of 100', { ...pickup, items: [{ ...position, quantity: 100 }] }],
  ])('refuses %s', (_, input) => {
    expect(accepts(input)).toBe(false);
  });

  it.each([
    ['contact_name', 'Wilma Webgast (erfunden)'],
    ['contact_phone', '+49 30 23125 611'],
    ['note', 'Bitte klingeln (erfunden)'],
    ['idempotency_key', '0123456789abcdef0123456789abcdef'],
    ['expected_total_cents', 1],
    ['manual_total_cents', 1],
    ['waive_minimum_order', true],
    ['requested_time', { date: '2026-10-06', time: '19:00' }],
    ['combos', []],
    ['channel', 'manual'],
    ['actor', 'voice'],
    ['tenant_id', ITEM_ID],
  ])('refuses the foreign field %s', (field, value) => {
    expect(accepts({ ...pickup, [field]: value })).toBe(false);
  });

  it.each([
    ['street', 'Erfundene Webgasse'],
    ['house_number', '9c'],
    ['floor', '3'],
  ])('refuses %s in the place', (field, value) => {
    const delivery_address = { ...delivery.delivery_address, [field]: value };
    expect(accepts({ ...delivery, delivery_address })).toBe(false);
  });

  it.each([
    ['note', 'ohne Eile (erfunden)'],
    ['removed_ingredient_ids', [OPTION_ID]],
    ['unit_price_cents', 1],
  ])('refuses %s at a position', (field, value) => {
    expect(accepts({ ...pickup, items: [{ ...position, [field]: value }] })).toBe(false);
  });
});

describe('WebsitePreviewResultSchema', () => {
  const line = {
    item_name: 'Pizza Testfall (erfunden)',
    variant_name: 'gross',
    quantity: 2,
    line_total_cents: 2400,
  };
  const forPickup = {
    ok: true,
    order_type: 'pickup',
    lines: [line],
    subtotal_cents: 2400,
    delivery_fee_cents: null,
    total_cents: 2400,
    promised_minutes: 20,
  };
  const forDelivery = {
    ...forPickup,
    order_type: 'delivery',
    delivery_fee_cents: 250,
    total_cents: 2650,
    promised_minutes: null,
  };

  it('names goods, fee, total and time', () => {
    expect(answers(forPickup)).toBe(true);
    expect(answers(forDelivery)).toBe(true);
    expect(answers({ ...forDelivery, delivery_fee_cents: 0, total_cents: 2400 })).toBe(true);
  });

  it.each([
    ['a total that is not goods plus fee', { ...forDelivery, total_cents: 2400 }],
    [
      'goods that are not the sum of the lines',
      { ...forPickup, subtotal_cents: 1, total_cents: 1 },
    ],
    ['a pickup with a fee', { ...forPickup, delivery_fee_cents: 0 }],
    ['a delivery without a fee', { ...forDelivery, delivery_fee_cents: null, total_cents: 2400 }],
    ['zero minutes', { ...forPickup, promised_minutes: 0 }],
    ['an internal field', { ...forDelivery, zone_id: ITEM_ID }],
    ['an internal field at a line', { ...forPickup, lines: [{ ...line, tax_rate: 'standard' }] }],
  ])('refuses %s', (_, result) => {
    expect(answers(result)).toBe(false);
  });

  it.each([
    [{ ok: false, error: 'intake_unreachable' }],
    [{ ok: false, error: 'large_order' }],
    [{ ok: false, error: 'outside_delivery_area' }],
    [{ ok: false, error: 'delivery_unavailable' }],
    [{ ok: false, error: 'invalid_input' }],
    [
      {
        ok: false,
        error: 'closed',
        reopens_at: '2026-10-06T09:00:00.000Z',
        timezone: 'Europe/Berlin',
      },
    ],
    [{ ok: false, error: 'closed', reopens_at: null, timezone: 'Europe/Berlin' }],
    [{ ok: false, error: 'item_unavailable', item_index: 0 }],
    [
      {
        ok: false,
        error: 'below_minimum_order',
        subtotal_cents: 795,
        min_order_cents: 1500,
        shortfall_cents: 705,
      },
    ],
    [{ ok: false, error: 'total_limit_exceeded', max_total_cents: 10_000 }],
  ])('knows the refusal %j', (result) => {
    expect(answers(result)).toBe(true);
  });

  it.each([
    ['a rejected position without its place', { ok: false, error: 'item_unavailable' }],
    ['closed without a word on the next opening', { ok: false, error: 'closed' }],
    ['the limit without its value', { ok: false, error: 'total_limit_exceeded' }],
    [
      'a shortfall that does not fit',
      {
        ok: false,
        error: 'below_minimum_order',
        subtotal_cents: 795,
        min_order_cents: 1500,
        shortfall_cents: 1,
      },
    ],
    ['an unknown code', { ok: false, error: 'forbidden' }],
  ])('refuses %s', (_, result) => {
    expect(answers(result)).toBe(false);
  });
});
