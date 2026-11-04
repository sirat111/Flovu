import { describe, expect, it } from 'vitest';
// Orte des Liefergebiets und Straßenvorschläge der Annahme. Der Straßen-Präfix ist Teil einer
// Kundenadresse und steht nur im POST-Body (ADR 0038). IDs nur im Format geprüft, wie Postgres sie
// speichert. Jede Form ist `.strict()`.
import {
  DeliveryPlaceSchema,
  DeliveryPlacesResponseSchema,
  MAX_PLACE_DISPLAY_NAME_LENGTH,
  MIN_STREET_PREFIX_LENGTH,
  OPENSTREETMAP_ATTRIBUTION,
  StreetSearchBodySchema,
  StreetSearchResponseSchema,
} from '@fluvo/schemas';

const id = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
// Ohne RFC-Version und -Variante, wie Postgres sie als uuid annimmt.
const plain = (n: number) => `11111111-1111-1111-1111-${String(n).padStart(12, '0')}`;

const PLACE = {
  place_id: id(1),
  zone_id: id(2),
  postal_code: '99901',
  district: 'Mitte (erfunden)',
  display_name: 'Mitte (erfunden)',
};

describe('DeliveryPlaceSchema display_name', () => {
  // Der längste ableitbare Name: ein Ortsname der Straßenliste (200) mit PLZ-Zusatz „ (…)" (20).
  it('pins the maximum to town plus postal code suffix', () => {
    expect(MAX_PLACE_DISPLAY_NAME_LENGTH).toBe(200 + ' ('.length + 20 + ')'.length);
  });

  it.each([
    ['a name with its postal code', 'Neudorf (99912)'],
    ['a name of maximum length', 'x'.repeat(MAX_PLACE_DISPLAY_NAME_LENGTH)],
  ])('accepts %s', (_name, display_name) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, display_name }).success).toBe(true);
  });

  it.each([
    ['a control character', 'Neu\u0007dorf'],
    ['a bidi override', 'Neu\u202Edorf'],
    ['a zero-width space', 'Neu\u200Bdorf'],
    ['a soft hyphen', 'Neu\u00ADdorf'],
    ['a name beyond the maximum length', 'x'.repeat(MAX_PLACE_DISPLAY_NAME_LENGTH + 1)],
    ['an empty name', ''],
  ])('rejects %s', (_name, display_name) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, display_name }).success).toBe(false);
  });
});

describe('DeliveryPlaceSchema postal_code', () => {
  it.each(['99901', '999 01', 'A-1010'])('accepts %j', (postal_code) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, postal_code }).success).toBe(true);
  });

  // Die Annahme nähme sie aus der Liste, und das Anlegen lehnte sie danach ab.
  it.each([' ', '   '])('rejects %j, nothing but blanks is no postal code', (postal_code) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, postal_code }).success).toBe(false);
  });
});

describe('DeliveryPlacesResponseSchema', () => {
  it('accepts places and ambiguous areas left out with a reason', () => {
    const response = {
      places: [PLACE, { ...PLACE, place_id: plain(3), district: null, display_name: 'PLZ 99901' }],
      incomplete: [
        { place_id: id(4), problem: 'ambiguous_area' },
        { place_id: id(5), problem: 'duplicate_area' },
        { place_id: id(6), problem: 'invalid_area' },
        { place_id: id(7), zone_id: id(8), problem: 'zone_incomplete' },
      ],
    };
    expect(DeliveryPlacesResponseSchema.safeParse(response).success).toBe(true);
  });

  it.each([
    ['an empty display name', { places: [{ ...PLACE, display_name: '' }], incomplete: [] }],
    ['an empty district', { places: [{ ...PLACE, district: '' }], incomplete: [] }],
    ['a foreign field', { places: [{ ...PLACE, tenant_id: id(9) }], incomplete: [] }],
    ['the same place twice', { places: [PLACE, PLACE], incomplete: [] }],
    [
      'a place that is also left out',
      { places: [PLACE], incomplete: [{ place_id: PLACE.place_id, problem: 'ambiguous_area' }] },
    ],
    ['an unknown reason', { places: [], incomplete: [{ place_id: id(4), problem: 'other' }] }],
    [
      'an incomplete zone without its id',
      { places: [], incomplete: [{ place_id: id(4), problem: 'zone_incomplete' }] },
    ],
    [
      'a control character in the district',
      { places: [{ ...PLACE, district: 'Mit\u0007te' }], incomplete: [] },
    ],
    [
      'a format character in the postal code',
      { places: [{ ...PLACE, postal_code: '99901\u200B' }], incomplete: [] },
    ],
    [
      'a postal code with other spaces than plain blanks',
      { places: [{ ...PLACE, postal_code: '999\u00a001' }], incomplete: [] },
    ],
    [
      'two places with the same name',
      {
        places: [PLACE, { ...PLACE, place_id: id(3), district: 'mitte (erfunden)' }],
        incomplete: [],
      },
    ],
  ])('rejects %s', (_name, response) => {
    expect(DeliveryPlacesResponseSchema.safeParse(response).success).toBe(false);
  });
});

describe('MIN_STREET_PREFIX_LENGTH', () => {
  it('is two characters, shared by the search and the address field', () => {
    expect(MIN_STREET_PREFIX_LENGTH).toBe(2);
  });
});

describe('StreetSearchBodySchema', () => {
  it('a combining mark in front is rejected, with or without a blank before it', () => {
    const mark = String.fromCodePoint(0x0301);
    expect(StreetSearchBodySchema.safeParse({ prefix: `${mark}We` }).success).toBe(false);
    expect(StreetSearchBodySchema.safeParse({ prefix: ` ${mark}We` }).success).toBe(false);
  });

  it('trims the prefix and allows a short or empty one (answered with an empty list)', () => {
    expect(StreetSearchBodySchema.parse({ prefix: '  Linden ' })).toEqual({ prefix: 'Linden' });
    expect(StreetSearchBodySchema.safeParse({ prefix: '' }).success).toBe(true);
    expect(StreetSearchBodySchema.safeParse({ prefix: 'L' }).success).toBe(true);
  });

  it.each([
    ['a control character', { prefix: 'Lin\u0007den' }],
    ['a format character', { prefix: 'Lin\u200bden' }],
    ['an invisible hangul filler', { prefix: 'Lin\u3164den' }],
    ['a line separator', { prefix: 'Linden\u2028' }],
    ['more than 100 characters', { prefix: 'x'.repeat(101) }],
    ['a raw length beyond 200', { prefix: `${' '.repeat(200)}x` }],
    ['a foreign field', { prefix: 'Linden', postal_code: '99901' }],
    ['a missing prefix', {}],
  ])('rejects %s', (_name, body) => {
    expect(StreetSearchBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('StreetSearchResponseSchema', () => {
  const suggestion = {
    street: 'Lindenweg (erfunden)',
    city: 'Testort (erfunden)',
    district: null,
    postal_code: '99901',
    place_id: plain(1),
  };

  it('carries street, town, district, postal code and an optional place', () => {
    expect(StreetSearchResponseSchema.safeParse({ suggestions: [suggestion] }).success).toBe(true);
    expect(
      StreetSearchResponseSchema.safeParse({ suggestions: [{ ...suggestion, place_id: null }] })
        .success,
    ).toBe(true);
  });

  it.each([
    ['a house number', { ...suggestion, house_number: '7a' }],
    ['an empty street', { ...suggestion, street: '' }],
    ['a missing place field', { ...suggestion, place_id: undefined }],
  ])('rejects %s', (_name, entry) => {
    expect(StreetSearchResponseSchema.safeParse({ suggestions: [entry] }).success).toBe(false);
  });
});

describe('OPENSTREETMAP_ATTRIBUTION', () => {
  it('names the OpenStreetMap contributors and links the copyright page', () => {
    expect(OPENSTREETMAP_ATTRIBUTION).toEqual({
      text: '© OpenStreetMap-Mitwirkende',
      url: 'https://www.openstreetmap.org/copyright',
    });
  });
});
