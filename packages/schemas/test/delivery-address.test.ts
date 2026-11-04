import { describe, expect, it } from 'vitest';
// Strukturierte Lieferadresse (K5 `order_customer_details.delivery_*`, FA-01). Eingabeform (kein
// `id`, kein `tenant_id`): `street`, `house_number`, `postal_code` Pflicht; `city_district`, `floor`
// optional. `.strict()`. Gematcht wird spaeter ueber eine normalisierte Form
// (zone-assignment.ts); die Adresse selbst speichert der Kern wie erfasst, nur ohne Rand-Leerraum.
import { DeliveryAddressSchema, MAX_STREET_LENGTH } from '@fluvo/schemas';

const FULL = {
  street: 'Teststraße',
  house_number: '7a',
  postal_code: '10115',
  city_district: 'Testviertel-Nord (erfunden)',
  floor: '2. OG (erfunden)',
} as const;

const FIELDS = ['street', 'house_number', 'postal_code', 'city_district', 'floor'] as const;

const INVISIBLE = [
  ['U+200B zero width space', '\u200B'],
  ['U+200C zero width non-joiner', '\u200C'],
  ['U+200D zero width joiner', '\u200D'],
  ['U+2060 word joiner', '\u2060'],
  ['U+00AD soft hyphen', '\u00AD'],
  ['U+0000 null byte', '\u0000'],
  ['U+202E bidi override', '\u202E'],
] as const;

describe('DeliveryAddressSchema', () => {
  it('accepts a full address with a normally formatted 5-digit postal code', () => {
    expect(DeliveryAddressSchema.safeParse(FULL).success).toBe(true);
  });

  it('accepts the minimal address (only the three required fields)', () => {
    expect(
      DeliveryAddressSchema.safeParse({
        street: 'Teststraße',
        house_number: '7a',
        postal_code: '10115',
      }).success,
    ).toBe(true);
  });

  it('rejects a missing street, house_number or postal_code', () => {
    const { street: _s, ...noStreet } = FULL;
    const { house_number: _h, ...noHouse } = FULL;
    const { postal_code: _p, ...noPostal } = FULL;
    expect(DeliveryAddressSchema.safeParse(noStreet).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(noHouse).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse(noPostal).success).toBe(false);
  });

  it('rejects an empty required field', () => {
    expect(DeliveryAddressSchema.safeParse({ ...FULL, postal_code: '' }).success).toBe(false);
    expect(DeliveryAddressSchema.safeParse({ ...FULL, street: '' }).success).toBe(false);
  });

  it('rejects an unknown field (.strict)', () => {
    expect(DeliveryAddressSchema.safeParse({ ...FULL, surprise: 1 }).success).toBe(false);
  });

  // Sonst liesse sich die Pflicht mit einem Leerzeichen umgehen, und das Merkmal „Adresse fehlt noch"
  // bliebe aus (ADR 0040, Nachtrag 2026-11-04).
  it.each(['street', 'house_number', 'postal_code', 'city_district', 'floor'] as const)(
    'rejects nothing but whitespace in %s',
    (field) => {
      for (const blank of [' ', '   ', ' \t\n ', '\u00A0']) {
        expect(DeliveryAddressSchema.safeParse({ ...FULL, [field]: blank }).success).toBe(false);
      }
    },
  );

  it('trims every address field', () => {
    const parsed = DeliveryAddressSchema.parse({
      street: '  Teststraße ',
      house_number: ' 7a\t',
      postal_code: ' 10115 ',
      city_district: '\nTestviertel-Nord (erfunden) ',
      floor: ' 2. OG (erfunden)  ',
    });
    expect(parsed).toEqual(FULL);
  });

  it('measures the length after trimming', () => {
    const atLimit = 'a'.repeat(MAX_STREET_LENGTH);
    expect(DeliveryAddressSchema.safeParse({ ...FULL, street: `  ${atLimit}  ` }).success).toBe(
      true,
    );
    expect(DeliveryAddressSchema.safeParse({ ...FULL, street: `${atLimit}a` }).success).toBe(false);
  });

  // Sie sehen aus wie nichts, zählen aber als Angabe: Die Pflicht und das Merkmal „Adresse fehlt noch“
  // ließen sich damit umgehen, und ein Nullbyte scheitert erst in der Datenbank.
  describe.each(FIELDS)('invisible characters in %s', (field) => {
    it.each(INVISIBLE)('rejects %s alone, inside and at the edge', (_label, char) => {
      for (const value of [char, `a${char}b`, `${char}ab`, `ab${char}`]) {
        expect(DeliveryAddressSchema.safeParse({ ...FULL, [field]: value }).success).toBe(false);
      }
    });

    it('rejects a line break inside the value', () => {
      expect(DeliveryAddressSchema.safeParse({ ...FULL, [field]: 'a\nb' }).success).toBe(false);
      expect(DeliveryAddressSchema.safeParse({ ...FULL, [field]: 'a\r\nb' }).success).toBe(false);
    });

    it('still takes a line break at the edge away as blank space', () => {
      expect(DeliveryAddressSchema.parse({ ...FULL, [field]: ' ab\n' })[field]).toBe('ab');
    });
  });

  it.each([
    ['street', 'Straße des 17. Juni'],
    ['street', 'l’Église'],
    ['street', 'Müller-Lüdenscheidt-Ring'],
    ['street', '-'],
    ['street', '.'],
    ['house_number', '12 1/2'],
    ['house_number', '7a-c'],
    ['house_number', '-'],
    ['house_number', '.'],
    ['postal_code', 'A-1010'],
    ['city_district', 'Saint-Étienne (erfunden)'],
    ['floor', '2. OG, Tür 3 (erfunden)'],
  ] as const)('keeps a legitimate %s: %s', (field, value) => {
    expect(DeliveryAddressSchema.parse({ ...FULL, [field]: value })[field]).toBe(value);
  });
});
