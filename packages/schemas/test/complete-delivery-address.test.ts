import { describe, expect, it } from 'vitest';
import {
  CompleteDeliveryAddressBodySchema,
  CompleteDeliveryAddressErrorSchema,
  CompleteDeliveryAddressInputSchema,
  CompleteDeliveryAddressResultSchema,
  MAX_FLOOR_LENGTH,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_STREET_LENGTH,
  OrderEventTypeSchema,
  OrderHistoryEntrySchema,
  OrderHistoryEventTypeSchema,
} from '@fluvo/schemas';

// Eingabe des Kern-Befehls `completeDeliveryAddress`, sein Ergebnis, der Route-Body und die neue
// Ereignisart (ADR 0022, Nachtrag 2026-11-04). Die strenge Form der Adressfelder bleibt die eine
// Definition. PLZ und Ort kommen in der Eingabe nicht vor: Der Befehl kann sie nicht aendern, und das
// haengt an der Form, nicht an einer Pruefung. Erfundene Testdaten.

const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:22222222-2222-4222-8222-222222222222';
const STREET = 'Nachtragsgasse (erfunden)';
const HOUSE = '77Q';
const FLOOR = 'Drittes OG (erfunden)';

const BODY = { idempotency_key: 'complete-1', street: STREET, house_number: HOUSE } as const;
const INPUT = { ...BODY, order_id: ORDER_ID, role: 'annahme', actor: ACTOR } as const;

const BAD_VALUES: ReadonlyArray<readonly [string, unknown]> = [
  ['an empty string', ''],
  ['blanks only', '   '],
  ['a tab and a newline only', '\t\n'],
  ['a zero width space only', '\u200B'],
  ['a zero width space inside', 'We\u200Bg'],
  ['a soft hyphen', 'We\u00ADg'],
  ['a byte order mark only', '\uFEFF'],
  ['a byte order mark inside', 'We\uFEFFg'],
  ['a null byte', 'Weg\u0000'],
  ['a control character', 'Weg\u0007'],
  ['null', null],
  ['a number', 7],
];

describe('CompleteDeliveryAddressInputSchema', () => {
  it('accepts street, house number and the key, with or without a floor', () => {
    expect(CompleteDeliveryAddressInputSchema.safeParse(INPUT).success).toBe(true);
    expect(CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, floor: FLOOR }).success).toBe(
      true,
    );
    expect(CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, role: 'owner' }).success).toBe(
      true,
    );
  });

  it('trims every address field', () => {
    const parsed = CompleteDeliveryAddressInputSchema.parse({
      ...INPUT,
      street: `  ${STREET} `,
      house_number: ` ${HOUSE}  `,
      floor: ` ${FLOOR} `,
    });
    expect([parsed.street, parsed.house_number, parsed.floor]).toEqual([STREET, HOUSE, FLOOR]);
  });

  // `trim` zaehlt U+FEFF zum Leerraum: Am Rand faellt es weg, gespeichert wird der saubere Wert.
  it('a byte order mark at the edge is trimmed away like a blank', () => {
    expect(CompleteDeliveryAddressInputSchema.parse({ ...INPUT, street: '\uFEFFWeg' }).street).toBe(
      'Weg',
    );
  });

  it('a missing floor stays missing instead of becoming null', () => {
    expect(CompleteDeliveryAddressInputSchema.parse(INPUT)).not.toHaveProperty('floor');
  });

  it.each(['order_id', 'role', 'actor', 'idempotency_key', 'street', 'house_number'] as const)(
    'requires %s',
    (field) => {
      const { [field]: _removed, ...rest } = INPUT;
      expect(CompleteDeliveryAddressInputSchema.safeParse(rest).success).toBe(false);
    },
  );

  it.each(['street', 'house_number', 'floor'] as const)(
    'rejects every invisible or empty value in %s',
    (field) => {
      for (const [label, value] of BAD_VALUES) {
        expect(
          CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, [field]: value }).success,
          label,
        ).toBe(false);
      }
    },
  );

  it.each([
    ['street', MAX_STREET_LENGTH],
    ['house_number', MAX_HOUSE_NUMBER_LENGTH],
    ['floor', MAX_FLOOR_LENGTH],
  ])('keeps the limit of the strict address for %s', (field, max) => {
    expect(
      CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, [field]: 'Q'.repeat(max) }).success,
    ).toBe(true);
    expect(
      CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, [field]: 'Q'.repeat(max + 1) })
        .success,
    ).toBe(false);
  });

  // Zeichen ohne Bedeutung und Zeichen, die sich an nichts anlehnen. Ein Kombinationszeichen hinter einem
  // Buchstaben ist dagegen gewoehnliche zerlegte Schreibweise.
  it.each([
    ['a lone surrogate', String.fromCharCode(0xd800)],
    ['the noncharacter FFFE', String.fromCodePoint(0xfffe)],
    ['the noncharacter FFFF', String.fromCodePoint(0xffff)],
    ['the noncharacter FDD0', String.fromCodePoint(0xfdd0)],
    ['a combining mark alone', String.fromCodePoint(0x0301)],
    ['a combining mark in front', `${String.fromCodePoint(0x0301)}Weg`],
  ])('rejects %s', (_label, value) => {
    expect(CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, street: value }).success).toBe(
      false,
    );
  });

  it('accepts a decomposed umlaut', () => {
    const street = `Mu${String.fromCodePoint(0x0308)}hlenweg`;
    expect(CompleteDeliveryAddressInputSchema.parse({ ...INPUT, street }).street).toBe(street);
  });

  it.each([
    ['postal_code', '99Q31'],
    ['city_district', 'Nachtragsviertel (erfunden)'],
    ['tenant_id', ORDER_ID],
    ['total_cents', 1],
    ['surprise', 1],
  ])('rejects the additional field %s', (field, value) => {
    expect(CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, [field]: value }).success).toBe(
      false,
    );
  });

  it('rejects a malformed order id, actor, role and key', () => {
    for (const bad of [
      { order_id: 'not-a-uuid' },
      { actor: 'Mustermann' },
      { role: 'chef' },
      { idempotency_key: '' },
      { idempotency_key: 'mit leerzeichen' },
    ]) {
      expect(
        CompleteDeliveryAddressInputSchema.safeParse({ ...INPUT, ...bad }).success,
        JSON.stringify(bad),
      ).toBe(false);
    }
  });
});

describe('CompleteDeliveryAddressResultSchema', () => {
  it('knows success with or without a change, and exactly six errors', () => {
    for (const changed of [true, false]) {
      expect(CompleteDeliveryAddressResultSchema.safeParse({ ok: true, changed }).success).toBe(
        true,
      );
    }
    expect([...CompleteDeliveryAddressErrorSchema.options].sort()).toEqual(
      [
        'idempotency_key_reused',
        'invalid_input',
        'not_found',
        'not_open',
        'not_pending',
        'replay_mismatch',
      ].sort(),
    );
    for (const error of CompleteDeliveryAddressErrorSchema.options) {
      expect(CompleteDeliveryAddressResultSchema.safeParse({ ok: false, error }).success).toBe(
        true,
      );
    }
  });

  it('carries no address back and no other error', () => {
    for (const result of [
      { ok: true, changed: true, street: STREET },
      { ok: true },
      { ok: false, error: 'not_pending', street: STREET },
      { ok: false, error: 'forbidden' },
    ]) {
      expect(
        CompleteDeliveryAddressResultSchema.safeParse(result).success,
        JSON.stringify(result),
      ).toBe(false);
    }
  });
});

describe('CompleteDeliveryAddressBodySchema (POST /orders/:id/delivery-address)', () => {
  it('accepts the key and the address fields', () => {
    expect(CompleteDeliveryAddressBodySchema.safeParse(BODY).success).toBe(true);
    expect(CompleteDeliveryAddressBodySchema.safeParse({ ...BODY, floor: FLOOR }).success).toBe(
      true,
    );
  });

  it.each([
    ['order_id', ORDER_ID],
    ['role', 'owner'],
    ['actor', ACTOR],
    ['tenant_id', ORDER_ID],
    ['postal_code', '99Q31'],
    ['city_district', 'Nachtragsviertel (erfunden)'],
    ['surprise', 1],
  ])('rejects %s, the server or nobody sets it', (field, value) => {
    expect(CompleteDeliveryAddressBodySchema.safeParse({ ...BODY, [field]: value }).success).toBe(
      false,
    );
  });

  it.each(['idempotency_key', 'street', 'house_number'] as const)('requires %s', (field) => {
    const { [field]: _removed, ...rest } = BODY;
    expect(CompleteDeliveryAddressBodySchema.safeParse(rest).success).toBe(false);
  });
});

describe('order.delivery_address_completed', () => {
  const ENTRY = {
    type: 'order.delivery_address_completed',
    occurred_at: '2026-10-06T17:41:00.000Z',
    actor_kind: 'staff',
    reason_code: null,
  } as const;

  it('is an event type of the log and stands on the positive list of the history', () => {
    expect(OrderEventTypeSchema.safeParse(ENTRY.type).success).toBe(true);
    expect(OrderHistoryEventTypeSchema.safeParse(ENTRY.type).success).toBe(true);
  });

  it('its history entry has type, time and kind of actor, never a value', () => {
    expect(OrderHistoryEntrySchema.safeParse(ENTRY).success).toBe(true);
    for (const [field, value] of [
      ['street', STREET],
      ['house_number', HOUSE],
      ['floor', FLOOR],
      ['payload', {}],
      ['actor', ACTOR],
      ['revision', 2],
    ] as const) {
      expect(OrderHistoryEntrySchema.safeParse({ ...ENTRY, [field]: value }).success, field).toBe(
        false,
      );
    }
    expect(
      OrderHistoryEntrySchema.safeParse({ ...ENTRY, reason_code: 'kunde_abgesagt' }).success,
    ).toBe(false);
  });
});
