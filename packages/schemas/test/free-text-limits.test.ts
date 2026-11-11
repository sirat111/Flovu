import { describe, expect, it } from 'vitest';
import {
  AdvanceOrderInputSchema,
  CancelOrderInputSchema,
  ChangeOrderNoteInputSchema,
  CreateOrderInputSchema,
  DeliveryAddressSchema,
  StreetRowSchema,
} from '@fluvo/schemas';

// Jedes Freitextfeld: Grenze genau bei `max` und `max + 1`, gemessen nach dem Abschneiden, und die Folge der
// Pruefungen (Laenge vor Zeichenregel), damit Codes und Reihenfolge der Probleme stabil bleiben. Dazu, ob das
// Feld fehlen oder `null` sein darf. Erfundene Testdaten.

const USER = 'user:0a11ce00-0000-4000-8000-000000000072';
const ORDER_ID = '77777777-7777-4777-8777-777777777778';
const LINE = {
  item_id: '11111111-1111-4111-8111-111111111111',
  variant_id: '22222222-2222-4222-8222-222222222222',
  quantity: 1,
} as const;
const ORDER = {
  order_type: 'pickup',
  channel: 'manual',
  actor: USER,
  idempotency_key: 'limits-0001',
  items: [LINE],
} as const;
const ADDRESS = {
  street: 'Teststraße (erfunden)',
  house_number: '7a',
  postal_code: '10115',
  city_district: 'Testviertel (erfunden)',
  floor: '2. OG',
} as const;
const STREET_ROW = {
  street: 'Teststraße (erfunden)',
  city: 'Testort (erfunden)',
  district: null,
  postal_code: '10115',
} as const;

interface Parsed {
  readonly success: boolean;
  readonly data?: unknown;
  readonly error?: { readonly issues: readonly { code: string; path: PropertyKey[] }[] };
}

interface TextField {
  readonly max: number;
  readonly path: readonly (string | number)[];
  readonly absent: 'allowed' | 'rejected';
  readonly nullValue: 'allowed' | 'rejected';
  // `undefined` laesst das Feld weg.
  readonly parse: (value: unknown) => Parsed;
}

function withField(base: object, key: string, value: unknown): object {
  return value === undefined ? base : { ...base, [key]: value };
}

function topLevel(parse: (input: unknown) => Parsed, base: object, key: string) {
  return (value: unknown) => parse(withField(base, key, value));
}

const FIELDS: Readonly<Record<string, TextField>> = {
  'contact name': {
    max: 100,
    path: ['contact_name'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: topLevel((v) => CreateOrderInputSchema.safeParse(v), ORDER, 'contact_name'),
  },
  'contact phone': {
    max: 50,
    path: ['contact_phone'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: topLevel((v) => CreateOrderInputSchema.safeParse(v), ORDER, 'contact_phone'),
  },
  'order note': {
    max: 500,
    path: ['note'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: topLevel((v) => CreateOrderInputSchema.safeParse(v), ORDER, 'note'),
  },
  'position note': {
    max: 140,
    path: ['items', 1, 'note'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: (value) =>
      CreateOrderInputSchema.safeParse({ ...ORDER, items: [LINE, withField(LINE, 'note', value)] }),
  },
  'changed note': {
    max: 500,
    path: ['note'],
    absent: 'rejected',
    nullValue: 'allowed',
    parse: topLevel(
      (v) => ChangeOrderNoteInputSchema.safeParse(v),
      { order_id: ORDER_ID, role: 'annahme', actor: USER, idempotency_key: 'limits-note-0001' },
      'note',
    ),
  },
  'cancellation note': {
    max: 200,
    path: ['note'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: topLevel(
      (v) => CancelOrderInputSchema.safeParse(v),
      { order_id: ORDER_ID, role: 'owner', actor: USER, reason: 'sonstiges' },
      'note',
    ),
  },
  'unpaid end note': {
    max: 200,
    path: ['note'],
    absent: 'allowed',
    nullValue: 'rejected',
    parse: topLevel(
      (v) => AdvanceOrderInputSchema.safeParse(v),
      { order_id: ORDER_ID, role: 'annahme', actor: USER, to: 'ended_unpaid', reason: 'sonstiges' },
      'note',
    ),
  },
  ...Object.fromEntries(
    (
      [
        ['street', 200, 'rejected'],
        ['house_number', 20, 'rejected'],
        ['postal_code', 20, 'rejected'],
        ['city_district', 100, 'allowed'],
        ['floor', 50, 'allowed'],
      ] as const
    ).map(([key, max, absent]): [string, TextField] => [
      `address ${key}`,
      {
        max,
        path: [key],
        absent,
        nullValue: 'rejected',
        parse: (value) => {
          const { [key]: _dropped, ...rest } = ADDRESS;
          return DeliveryAddressSchema.safeParse(withField(rest, key, value));
        },
      },
    ]),
  ),
  ...Object.fromEntries(
    (['street', 'city', 'district'] as const).map((key): [string, TextField] => [
      `street row ${key}`,
      {
        max: 200,
        path: [key],
        absent: 'rejected',
        nullValue: key === 'street' ? 'rejected' : 'allowed',
        parse: (value) => {
          const { [key]: _dropped, ...rest } = STREET_ROW;
          return StreetRowSchema.safeParse(withField(rest, key, value));
        },
      },
    ]),
  ),
};

describe.each(Object.entries(FIELDS))('%s', (_name, field) => {
  const path = [...field.path];

  function issuesOf(value: unknown): { code: string; path: PropertyKey[] }[] {
    return (field.parse(value).error?.issues ?? []).map((issue) => ({
      code: issue.code,
      path: issue.path,
    }));
  }

  it('takes exactly max characters, measured after trimming', () => {
    const result = field.parse(`  ${'a'.repeat(field.max)}\n`);
    expect(result.success).toBe(true);
    let read: unknown = result.data;
    for (const key of path) read = Reflect.get(Object(read), key);
    expect(read).toBe('a'.repeat(field.max));
  });

  it('rejects max + 1 characters with exactly one too_big', () => {
    expect(issuesOf('a'.repeat(field.max + 1))).toEqual([{ code: 'too_big', path }]);
  });

  it('rejects an empty text with exactly one too_small', () => {
    expect(issuesOf('')).toEqual([{ code: 'too_small', path }]);
  });

  it('checks the length before the characters', () => {
    expect(issuesOf('\u0007'.repeat(field.max + 1))).toEqual([
      { code: 'too_big', path },
      { code: 'invalid_format', path },
    ]);
  });

  it('allows a missing field and null only where the field permits it', () => {
    expect(field.parse(undefined).success).toBe(field.absent === 'allowed');
    expect(field.parse(null).success).toBe(field.nullValue === 'allowed');
  });
});
