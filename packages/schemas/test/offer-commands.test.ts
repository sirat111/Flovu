import { CreateOfferBodySchema, CreateOfferInputSchema } from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  MAX_OFFER_NAME_LENGTH,
  OfferCreatedPayloadSchema,
  OfferInputNameSchema,
} from '../src/offer-commands.js';
import { OfferNameSchema } from '../src/offer.js';

// Eingaben zum Anlegen eines Tagespreis-Angebots (ADR 0065 Punkt 2). Rolle, Akteur und Tenant setzt die aufrufende
// Schicht; der HTTP-Koerper kennt sie nicht. `.strict()` lehnt unbekannte Felder ab. Der Name wird zugeschnitten und
// muss danach so urteilen wie `OfferNameSchema` und `btrim(name) <> ''` in der Datenbank (Migration 0041). Das Ereignis
// der Anlage traegt den ganzen Anfangsstand ohne Namen (ADR 0052).

const CATEGORY = '77777777-7777-4777-8777-777777777701';
const SIZE = '77777777-7777-4777-8777-777777777702';
const ITEM_A = '77777777-7777-4777-8777-777777777703';
const ITEM_B = '77777777-7777-4777-8777-777777777704';

const BODY = {
  name: 'Pizzatag (erfunden)',
  price_cents: 700,
  weekdays: [1],
  order_types: ['pickup', 'delivery'],
  active: true,
  selection: {
    mode: 'category',
    category_id: CATEGORY,
    size_id: SIZE,
    excluded_item_ids: [ITEM_A],
  },
  idempotency_key: 'offer-create-0001',
} as const;

const INPUT = {
  role: 'owner',
  actor: 'user:0a11ce00-0000-4000-8000-000000000178',
  ...BODY,
} as const;

// Was `btrim(name) <> ''` in PostgreSQL urteilt: Nur das Leerzeichen U+0020 wird am Rand entfernt.
const btrimNotBlank = (name: string): boolean => name.replace(/^ +| +$/g, '') !== '';

describe('OfferInputNameSchema', () => {
  it.each([
    ['only spaces', '   '],
    ['a tab', '\t'],
    ['a tab inside', 'Pizza\ttag'],
    ['a non-breaking space only', ' '],
    ['a line break', 'Pizza\ntag'],
    ['a zero-width space', 'Pizza​tag'],
    ['the empty string', ''],
  ])('rejects %s', (_label, raw) => {
    expect(OfferInputNameSchema.safeParse(raw).success).toBe(false);
  });

  it.each([
    ['spaces at the edges', '  Pizzatag  ', 'Pizzatag'],
    ['non-breaking spaces at the edges', ' Pizzatag ', 'Pizzatag'],
    ['several spaces inside', 'Pizza   Montag', 'Pizza Montag'],
    ['decomposed umlauts', 'Münchner Tag', 'Münchner Tag'],
  ])('trims %s', (_label, raw, trimmed) => {
    expect(OfferInputNameSchema.parse(raw)).toBe(trimmed);
  });

  it('judges a stored name like the read schema and the database', () => {
    for (const raw of ['  Pizzatag  ', ' Pizzatag ', 'A', 'Tag der Pizza 28 cm']) {
      const name = OfferInputNameSchema.parse(raw);
      expect(OfferNameSchema.safeParse(name).success).toBe(true);
      expect(btrimNotBlank(name)).toBe(true);
      expect(name).toBe(name.trim());
    }
  });

  it('allows the maximum length after trimming and rejects one more', () => {
    const longest = 'x'.repeat(MAX_OFFER_NAME_LENGTH);
    expect(OfferInputNameSchema.parse(`  ${longest}  `)).toBe(longest);
    expect(OfferInputNameSchema.safeParse(`${longest}x`).success).toBe(false);
  });
});

describe('CreateOfferInputSchema', () => {
  it('accepts a category offer and a list offer', () => {
    expect(CreateOfferInputSchema.safeParse(INPUT).success).toBe(true);
    expect(
      CreateOfferInputSchema.safeParse({
        ...INPUT,
        selection: {
          mode: 'items',
          items: [
            { item_id: ITEM_A, size_id: null },
            { item_id: ITEM_B, size_id: SIZE },
          ],
        },
      }).success,
    ).toBe(true);
  });

  it('accepts a category without a size and without exceptions, and an empty list (the command rejects it)', () => {
    expect(
      CreateOfferInputSchema.safeParse({
        ...INPUT,
        selection: {
          mode: 'category',
          category_id: CATEGORY,
          size_id: null,
          excluded_item_ids: [],
        },
      }).success,
    ).toBe(true);
    expect(
      CreateOfferInputSchema.safeParse({ ...INPUT, selection: { mode: 'items', items: [] } })
        .success,
    ).toBe(true);
  });

  it('works without an idempotency key', () => {
    const { idempotency_key: _key, ...rest } = INPUT;
    expect(CreateOfferInputSchema.safeParse(rest).success).toBe(true);
  });

  // Feiertage (ADR 0065, Variante B): ohne Angabe gilt das Angebot nicht an Feiertagen. Ob ein Angebot ohne Wochentag
  // und ohne Feiertag angelegt wird, entscheidet der Befehl (`no_days`), nicht das Schema.
  it('takes holidays as an optional flag and leaves an empty set of weekdays to the command', () => {
    expect(CreateOfferInputSchema.parse(INPUT).holidays).toBeUndefined();
    expect(CreateOfferInputSchema.parse({ ...INPUT, holidays: true }).holidays).toBe(true);
    expect(
      CreateOfferInputSchema.safeParse({ ...INPUT, weekdays: [], holidays: true }).success,
    ).toBe(true);
    expect(CreateOfferInputSchema.safeParse({ ...INPUT, weekdays: [] }).success).toBe(true);
    expect(CreateOfferInputSchema.safeParse({ ...INPUT, holidays: 'yes' }).success).toBe(false);
    expect(CreateOfferBodySchema.safeParse({ ...BODY, holidays: true }).success).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['a price of 0', { price_cents: 0 }],
    ['a price in fractions of a cent', { price_cents: 700.5 }],
    ['a weekday twice', { weekdays: [1, 1] }],
    ['weekday 7', { weekdays: [7] }],
    ['no order type', { order_types: [] }],
    ['an order type twice', { order_types: ['pickup', 'pickup'] }],
    ['a channel instead of an order type', { order_types: ['voice'] }],
    ['a blank name', { name: '  ' }],
    ['active missing', { active: undefined }],
    ['an unknown role', { role: 'driver' }],
    ['an actor that is a name', { actor: 'Erika Musterfrau' }],
    ['an unknown mode', { selection: { mode: 'everything' } }],
    [
      'a list entry for a category',
      {
        selection: {
          mode: 'category',
          category_id: CATEGORY,
          size_id: null,
          excluded_item_ids: [],
          items: [],
        },
      },
    ],
    [
      'an exception that is not an id',
      {
        selection: {
          mode: 'category',
          category_id: CATEGORY,
          size_id: null,
          excluded_item_ids: ['Salami'],
        },
      },
    ],
    [
      'a list entry with an unknown field',
      {
        selection: { mode: 'items', items: [{ item_id: ITEM_A, size_id: null, role: 'include' }] },
      },
    ],
    ['an unknown field', { tenant_id: CATEGORY }],
  ])('rejects %s', (_label, change) => {
    expect(CreateOfferInputSchema.safeParse({ ...INPUT, ...change }).success).toBe(false);
  });
});

describe('CreateOfferBodySchema', () => {
  it('accepts the body without role and actor', () => {
    expect(CreateOfferBodySchema.safeParse(BODY).success).toBe(true);
  });

  it('requires the idempotency key', () => {
    const { idempotency_key: _key, ...rest } = BODY;
    expect(CreateOfferBodySchema.safeParse(rest).success).toBe(false);
  });

  it.each([
    ['role', 'owner'],
    ['actor', INPUT.actor],
    ['tenant_id', CATEGORY],
  ])('rejects %s in the body', (field, value) => {
    expect(CreateOfferBodySchema.safeParse({ ...BODY, [field]: value }).success).toBe(false);
  });
});

describe('OfferCreatedPayloadSchema', () => {
  const offerId = '77777777-7777-4777-8777-777777777705';
  const START = {
    offer_id: offerId,
    category_id: CATEGORY,
    size_id: SIZE,
    price_cents: 700,
    weekdays: [1, 3],
    order_types: ['delivery', 'pickup'],
    active: true,
    items: [{ item_id: ITEM_A, size_id: null, role: 'exclude' }],
  };

  it('reads the whole starting state: ids, price, days, order types, on/off and entries', () => {
    expect(OfferCreatedPayloadSchema.parse({ ...START, holidays: true })).toEqual({
      ...START,
      holidays: true,
    });
    // Ein Anfangsstand von vor den Feiertagen nennt sie nicht; er galt nicht an Feiertagen.
    expect(OfferCreatedPayloadSchema.parse(START)).toEqual({ ...START, holidays: false });
    expect(
      OfferCreatedPayloadSchema.safeParse({
        ...START,
        category_id: null,
        size_id: null,
        items: [
          { item_id: ITEM_A, size_id: SIZE, role: 'include' },
          { item_id: ITEM_B, size_id: null, role: 'include' },
        ],
      }).success,
    ).toBe(true);
  });

  it.each<[string, Record<string, unknown>]>([
    ['without the offer', { offer_id: undefined }],
    ['without the entries', { items: undefined }],
    ['without on/off', { active: undefined }],
    ['with a name', { name: 'Pizzatag (erfunden)' }],
    [
      'with an entry carrying a name',
      { items: [{ item_id: ITEM_A, size_id: null, role: 'exclude', name: 'Salami' }] },
    ],
  ])('rejects a payload %s', (_label, change) => {
    expect(OfferCreatedPayloadSchema.safeParse({ ...START, ...change }).success).toBe(false);
  });
});
