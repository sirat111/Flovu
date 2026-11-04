import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  AmendOrderBodySchema,
  AmendOrderInputSchema,
  CreateOrderBodySchema,
  CreateOrderInputSchema,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_STREET_LENGTH,
  OrderQuoteDraftSchema,
  type AmendOrderInput,
  type CreateOrderBody,
  type CreateOrderInput,
  type DeliveryAddress,
} from '@fluvo/schemas';

// Straße und Hausnummer sind beim Anlegen einer Lieferung weich, die PLZ bleibt Pflicht (ADR 0040,
// Nachtrag 2026-11-04). Fehlend heißt fehlend: Eine leere Angabe und `null` sind kein Weg zur Lücke.
// Lücken lassen darf nur eine Person; entschieden wird am Akteur, nie am Kanal (Regel 3, ADR 0048).
// Die weiche Form ist nicht öffentlich: Geprüft wird sie über die Bestellform, die sie benutzt.

const USER = 'user:0a11ce00-0000-4000-8000-000000000001';
const DEVICE = 'device:0de71ce0-0000-4000-8000-000000000001';
const ORDER_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '11111111-1111-4111-8111-111111111111';
const VARIANT_ID = '22222222-2222-4222-8222-222222222222';
const BLANKS = ['', ' ', '   ', ' \t\n ', '\u00A0'] as const;

const POSTAL_ONLY = { postal_code: '99901' } as const;
const FULL = { street: 'Teststraße', house_number: '7a', postal_code: '99901' } as const;

const GAPS = [
  { title: 'neither street nor house number', address: POSTAL_ONLY },
  { title: 'a street without a house number', address: { ...POSTAL_ONLY, street: 'Teststraße' } },
  { title: 'a house number without a street', address: { ...POSTAL_ONLY, house_number: '7a' } },
] as const;

const delivery = {
  order_type: 'delivery',
  channel: 'manual',
  actor: USER,
  idempotency_key: 'annahme-luecke-0001',
  items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  delivery_address: POSTAL_ONLY,
} as const;

const NON_PERSONS = [
  ['voice', 'voice', 'voice'],
  // Der Kanal ist bewusst der „andere“: entschieden wird allein am Akteur (Regel 3).
  ['voice on the manual channel', 'voice', 'manual'],
  ['system', 'system', 'manual'],
  ['a device', DEVICE, 'manual'],
] as const;

const INVISIBLE = [
  ['U+200B zero width space', '\u200B'],
  ['U+200C zero width non-joiner', '\u200C'],
  ['U+200D zero width joiner', '\u200D'],
  ['U+2060 word joiner', '\u2060'],
  ['U+00AD soft hyphen', '\u00AD'],
  ['U+0000 null byte', '\u0000'],
  ['U+202E bidi override', '\u202E'],
  ['U+2800 braille blank', '\u2800'],
  ['U+17B4 khmer vowel inherent', '\u17B4'],
  ['U+180B mongolian variation selector', '\u180B'],
  ['U+2065 unassigned default ignorable', '\u2065'],
  ['U+FFF0 unassigned default ignorable', '\uFFF0'],
  ['U+E0000 unassigned tag range', '\u{E0000}'],
] as const;

type WeakAddress = Extract<CreateOrderInput, { order_type: 'delivery' }>['delivery_address'];

function parseAddress(address: unknown) {
  return CreateOrderInputSchema.safeParse({ ...delivery, delivery_address: address });
}

function addressOf(address: unknown): WeakAddress {
  const parsed = CreateOrderInputSchema.parse({ ...delivery, delivery_address: address });
  if (parsed.order_type !== 'delivery') throw new Error('keine Lieferung');
  return parsed.delivery_address;
}

function issuePaths(result: {
  readonly error?: { readonly issues: readonly { readonly path: readonly PropertyKey[] }[] };
}): readonly string[] {
  return (result.error?.issues ?? []).map((issue) => issue.path.map(String).join('.'));
}

describe('the delivery address of an order a person creates', () => {
  it('accepts a complete address as well', () => {
    expect(addressOf(FULL)).toEqual(FULL);
  });

  it('keeps a missing field missing instead of turning it into an empty value', () => {
    expect(addressOf(POSTAL_ONLY)).toEqual(POSTAL_ONLY);
    expect(Object.keys(addressOf(POSTAL_ONLY))).toEqual(['postal_code']);
  });

  it('requires the postal code', () => {
    const { postal_code: _postal, ...withoutPostal } = FULL;
    expect(parseAddress(withoutPostal).success).toBe(false);
    expect(parseAddress({}).success).toBe(false);
  });

  it.each(BLANKS)('rejects the postal code %j', (blank) => {
    expect(parseAddress({ postal_code: blank }).success).toBe(false);
  });

  it.each(['street', 'house_number', 'city_district', 'floor'] as const)(
    'rejects an empty or blank %s — that is no way to a gap',
    (field) => {
      for (const blank of BLANKS) {
        expect(parseAddress({ ...POSTAL_ONLY, [field]: blank }).success).toBe(false);
      }
    },
  );

  // Fehlend heißt fehlend: Was unsichtbar ist, darf nicht als Angabe durchgehen.
  describe.each(['street', 'house_number', 'postal_code', 'city_district', 'floor'] as const)(
    'invisible characters in %s',
    (field) => {
      it.each(INVISIBLE)('rejects %s alone and inside the value', (_label, char) => {
        expect(parseAddress({ ...POSTAL_ONLY, [field]: char }).success).toBe(false);
        expect(parseAddress({ ...POSTAL_ONLY, [field]: `a${char}b` }).success).toBe(false);
      });

      it('rejects a line break inside the value', () => {
        expect(parseAddress({ ...POSTAL_ONLY, [field]: 'a\nb' }).success).toBe(false);
      });
    },
  );

  it.each([
    ['street', 'Straße des 17. Juni'],
    ['street', 'l’Église'],
    ['house_number', '12 1/2'],
    ['street', '-'],
    ['street', '.'],
    ['house_number', '-'],
    ['house_number', '.'],
  ] as const)('keeps a legitimate %s: %s', (field, value) => {
    expect(addressOf({ ...POSTAL_ONLY, [field]: value })[field]).toBe(value);
  });

  it.each(['street', 'house_number', 'postal_code'] as const)('rejects null in %s', (field) => {
    expect(parseAddress({ ...FULL, [field]: null }).success).toBe(false);
  });

  it('trims what is there', () => {
    expect(addressOf({ street: ' Teststraße ', postal_code: ' 99901 ' })).toEqual({
      street: 'Teststraße',
      postal_code: '99901',
    });
  });

  it('keeps the limits of the strict form', () => {
    expect(
      parseAddress({ ...POSTAL_ONLY, street: 'a'.repeat(MAX_STREET_LENGTH + 1) }).success,
    ).toBe(false);
    expect(
      parseAddress({ ...POSTAL_ONLY, house_number: 'a'.repeat(MAX_HOUSE_NUMBER_LENGTH + 1) })
        .success,
    ).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(parseAddress({ ...POSTAL_ONLY, surprise: 1 }).success).toBe(false);
  });

  it('only street and house number are optional in the type, the strict form stays required', () => {
    expectTypeOf<WeakAddress['street']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<WeakAddress['house_number']>().toEqualTypeOf<string | undefined>();
    expectTypeOf<WeakAddress['postal_code']>().toEqualTypeOf<string>();
    expectTypeOf<DeliveryAddress['street']>().toEqualTypeOf<string>();
    expectTypeOf<DeliveryAddress['house_number']>().toEqualTypeOf<string>();
    // In beide Richtungen: Die strenge Form passt in die weiche, nie umgekehrt.
    expectTypeOf<DeliveryAddress>().toExtend<WeakAddress>();
    expectTypeOf<WeakAddress>().not.toExtend<DeliveryAddress>();
    expectTypeOf<Omit<WeakAddress, 'postal_code'>>().not.toExtend<WeakAddress>();
  });
});

describe('CreateOrderInputSchema — a delivery with a gap', () => {
  it.each(GAPS)('accepts $title from a staff member', ({ address }) => {
    const parsed = CreateOrderInputSchema.safeParse({ ...delivery, delivery_address: address });
    expect(parsed.success).toBe(true);
    if (!parsed.success || parsed.data.order_type !== 'delivery') return;
    expect(parsed.data.delivery_address).toEqual(address);
  });

  it.each(['street', 'house_number'] as const)(
    'takes an explicit undefined in %s from a staff member as missing',
    (field) => {
      expect(addressOf({ ...FULL, [field]: undefined })[field]).toBeUndefined();
    },
  );

  it('accepts it from a staff member on the voice channel — the actor decides', () => {
    expect(CreateOrderInputSchema.safeParse({ ...delivery, channel: 'voice' }).success).toBe(true);
  });

  describe.each(NON_PERSONS)('from %s', (_label, actor, channel) => {
    it.each(GAPS)('rejects $title', ({ address }) => {
      const parsed = CreateOrderInputSchema.safeParse({
        ...delivery,
        actor,
        channel,
        delivery_address: address,
      });
      expect(parsed.success).toBe(false);
    });

    it('names exactly the missing fields, never a value of the address', () => {
      const none = CreateOrderInputSchema.safeParse({ ...delivery, actor, channel });
      expect(issuePaths(none)).toEqual([
        'delivery_address.street',
        'delivery_address.house_number',
      ]);
      const noHouse = CreateOrderInputSchema.safeParse({
        ...delivery,
        actor,
        channel,
        delivery_address: { ...POSTAL_ONLY, street: 'Teststraße' },
      });
      expect(issuePaths(noHouse)).toEqual(['delivery_address.house_number']);
      const issues = JSON.stringify(noHouse.error?.issues);
      expect(issues).not.toContain('Teststraße');
      expect(issues).not.toContain(POSTAL_ONLY.postal_code);
    });

    // Ein ausdrückliches `undefined` fehlt genauso; die Regel prüft den Wert, nicht den Schlüssel.
    it.each(['street', 'house_number'] as const)('rejects an explicit undefined in %s', (field) => {
      const parsed = CreateOrderInputSchema.safeParse({
        ...delivery,
        actor,
        channel,
        delivery_address: { ...FULL, [field]: undefined },
      });
      expect(issuePaths(parsed)).toEqual([`delivery_address.${field}`]);
    });

    it.each(INVISIBLE)('rejects %s as the street', (_label, char) => {
      const parsed = CreateOrderInputSchema.safeParse({
        ...delivery,
        actor,
        channel,
        delivery_address: { ...FULL, street: char },
      });
      expect(issuePaths(parsed)).toEqual(['delivery_address.street']);
    });

    it('reports a further field error next to the gap, without throwing', () => {
      const emptyItems = CreateOrderInputSchema.safeParse({
        ...delivery,
        actor,
        channel,
        items: [],
      });
      expect(issuePaths(emptyItems)).toEqual([
        'items',
        'delivery_address.street',
        'delivery_address.house_number',
      ]);
      // Ein falscher Typ bricht vor der Akteur-Regel ab; abgelehnt ist die Eingabe trotzdem.
      const wrongType = () =>
        CreateOrderInputSchema.safeParse({ ...delivery, actor, channel, items: 'keine Liste' });
      expect(wrongType).not.toThrow();
      expect(issuePaths(wrongType())).toEqual(['items']);
    });

    it('accepts the complete address', () => {
      expect(
        CreateOrderInputSchema.safeParse({ ...delivery, actor, channel, delivery_address: FULL })
          .success,
      ).toBe(true);
    });
  });

  it('rejects a delivery without an address object from anyone, without throwing', () => {
    const { delivery_address: _address, ...withoutAddress } = delivery;
    for (const actor of [USER, 'voice', 'system', DEVICE]) {
      const parse = () => CreateOrderInputSchema.safeParse({ ...withoutAddress, actor });
      expect(parse).not.toThrow();
      expect(parse().success).toBe(false);
    }
  });

  it.each([
    ['null', null],
    ['a string', 'Teststraße 7a'],
    ['an empty object', {}],
  ])('rejects %s as the address object from anyone, without throwing', (_label, address) => {
    for (const actor of [USER, 'voice', 'system', DEVICE]) {
      const parse = () =>
        CreateOrderInputSchema.safeParse({ ...delivery, actor, delivery_address: address });
      expect(parse).not.toThrow();
      expect(parse().success).toBe(false);
    }
  });

  it.each(['street', 'house_number'] as const)(
    'rejects null in %s even from a staff member',
    (field) => {
      expect(
        CreateOrderInputSchema.safeParse({
          ...delivery,
          delivery_address: { ...FULL, [field]: null },
        }).success,
      ).toBe(false);
    },
  );

  it.each(['street', 'house_number', 'postal_code'] as const)(
    'rejects nothing but whitespace in %s even from a staff member',
    (field) => {
      expect(
        CreateOrderInputSchema.safeParse({
          ...delivery,
          delivery_address: { ...FULL, [field]: '   ' },
        }).success,
      ).toBe(false);
    },
  );

  it('does not throw for an actor outside the actor format; it is simply invalid', () => {
    const parse = () => CreateOrderInputSchema.safeParse({ ...delivery, actor: 'robot:x' });
    expect(parse).not.toThrow();
    expect(parse().success).toBe(false);
  });

  it.each(['pickup', 'takeaway'] as const)('still rejects an address on %s', (orderType) => {
    expect(CreateOrderInputSchema.safeParse({ ...delivery, order_type: orderType }).success).toBe(
      false,
    );
  });

  it('the route body carries the same weak form, amending the same strict one', () => {
    type BodyAddress = Extract<CreateOrderBody, { order_type: 'delivery' }>['delivery_address'];
    expectTypeOf<BodyAddress>().toExtend<WeakAddress>();
    expectTypeOf<WeakAddress>().toExtend<BodyAddress>();
    type AmendAddress = Extract<AmendOrderInput, { order_type: 'delivery' }>['delivery_address'];
    expectTypeOf<AmendAddress>().toExtend<DeliveryAddress>();
    expectTypeOf<DeliveryAddress>().toExtend<AmendAddress>();
    expectTypeOf<WeakAddress>().not.toExtend<AmendAddress>();
  });
});

describe('CreateOrderBodySchema — the route body has the weak form, the actor comes from the session', () => {
  const body = {
    order_type: 'delivery',
    idempotency_key: 'annahme-luecke-0002',
    items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    delivery_address: POSTAL_ONLY,
  } as const;

  it.each(GAPS)('accepts $title', ({ address }) => {
    expect(CreateOrderBodySchema.safeParse({ ...body, delivery_address: address }).success).toBe(
      true,
    );
  });

  it('still requires the address object and the postal code', () => {
    const { delivery_address: _address, ...withoutAddress } = body;
    expect(CreateOrderBodySchema.safeParse(withoutAddress).success).toBe(false);
    expect(CreateOrderBodySchema.safeParse({ ...body, delivery_address: {} }).success).toBe(false);
  });

  it('rejects a blank field and null', () => {
    expect(
      CreateOrderBodySchema.safeParse({
        ...body,
        delivery_address: { ...POSTAL_ONLY, street: '  ' },
      }).success,
    ).toBe(false);
    expect(
      CreateOrderBodySchema.safeParse({
        ...body,
        delivery_address: { ...POSTAL_ONLY, house_number: null },
      }).success,
    ).toBe(false);
  });

  it('still rejects an actor in the body', () => {
    expect(CreateOrderBodySchema.safeParse({ ...body, actor: USER }).success).toBe(false);
  });
});

describe('amendOrder keeps the strict form', () => {
  const amend = {
    order_id: ORDER_ID,
    role: 'annahme',
    actor: USER,
    idempotency_key: 'annahme-aendern-0001',
    order_type: 'delivery',
    delivery_address: FULL,
  } as const;

  it('accepts a complete address', () => {
    expect(AmendOrderInputSchema.safeParse(amend).success).toBe(true);
  });

  it.each(GAPS)('rejects $title, also from a staff member', ({ address }) => {
    expect(AmendOrderInputSchema.safeParse({ ...amend, delivery_address: address }).success).toBe(
      false,
    );
  });

  it.each(['street', 'house_number', 'postal_code'] as const)(
    'rejects nothing but whitespace in %s',
    (field) => {
      expect(
        AmendOrderInputSchema.safeParse({
          ...amend,
          delivery_address: { ...FULL, [field]: ' \t ' },
        }).success,
      ).toBe(false);
    },
  );

  it('the route body rejects the gap as well', () => {
    const body = {
      idempotency_key: 'annahme-aendern-0002',
      order_type: 'delivery',
      delivery_address: POSTAL_ONLY,
    };
    expect(AmendOrderBodySchema.safeParse(body).success).toBe(false);
    expect(AmendOrderBodySchema.safeParse({ ...body, delivery_address: FULL }).success).toBe(true);
  });

  it.each(INVISIBLE)('rejects %s as the street', (_label, char) => {
    expect(
      AmendOrderInputSchema.safeParse({ ...amend, delivery_address: { ...FULL, street: char } })
        .success,
    ).toBe(false);
  });
});

describe('the preview still gets postal code and district only', () => {
  const draft = {
    order_type: 'delivery',
    items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
    delivery_address: POSTAL_ONLY,
  } as const;

  it('accepts a postal code without street and house number, as before', () => {
    expect(OrderQuoteDraftSchema.safeParse(draft).success).toBe(true);
  });

  it.each(['street', 'house_number', 'floor'] as const)('rejects %s', (field) => {
    expect(
      OrderQuoteDraftSchema.safeParse({
        ...draft,
        delivery_address: { ...POSTAL_ONLY, [field]: 'x' },
      }).success,
    ).toBe(false);
  });

  describe.each(['postal_code', 'city_district'] as const)('%s', (field) => {
    it.each(INVISIBLE)('rejects %s, because it derives from the strict form', (_label, char) => {
      expect(
        OrderQuoteDraftSchema.safeParse({
          ...draft,
          delivery_address: { ...POSTAL_ONLY, [field]: `9${char}9` },
        }).success,
      ).toBe(false);
    });
  });

  it('shares the trimming, because it derives from the strict form', () => {
    expect(
      OrderQuoteDraftSchema.safeParse({ ...draft, delivery_address: { postal_code: '  ' } })
        .success,
    ).toBe(false);
    expect(
      OrderQuoteDraftSchema.parse({ ...draft, delivery_address: { postal_code: ' 99901 ' } }),
    ).toMatchObject({ delivery_address: POSTAL_ONLY });
  });
});
