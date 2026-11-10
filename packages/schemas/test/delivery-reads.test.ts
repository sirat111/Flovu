import { describe, expect, it } from 'vitest';
// Orte des Liefergebiets (je Lieferzone einer, ADR 0053) und Straßenvorschläge der Annahme. Der Straßen-Präfix ist Teil einer
// Kundenadresse und steht nur im POST-Body (ADR 0038). IDs nur im Format geprüft, wie Postgres sie
// speichert. Jede Form ist `.strict()`.
import {
  DeliveryAddressSchema,
  DeliveryPlaceSchema,
  MAX_CITY_DISTRICT_LENGTH,
  DeliveryPlacesResponseSchema,
  MAX_ZONE_NAME_LENGTH,
  MIN_STREET_PREFIX_LENGTH,
  OPENSTREETMAP_ATTRIBUTION,
  StreetSearchBodySchema,
  StreetSearchResponseSchema,
} from '@fluvo/schemas';

const id = (n: number) => `77777777-7777-4777-8777-${String(n).padStart(12, '0')}`;
// Ohne RFC-Version und -Variante, wie Postgres sie als uuid annimmt.
const plain = (n: number) => `11111111-1111-1111-1111-${String(n).padStart(12, '0')}`;

// Ein Ort der Annahme ist eine Lieferzone (ADR 0053): ihre ID, ihr Name, ihre PLZ.
const PLACE = {
  zone_id: id(2),
  name: 'Neudorf/Nord (erfunden)',
  postal_code: '99901',
};

describe('DeliveryPlaceSchema name', () => {
  it.each([
    ['a zone name with a slash', 'Neudorf/Süd (erfunden)'],
    ['a name of maximum length', 'x'.repeat(MAX_ZONE_NAME_LENGTH)],
  ])('accepts %s', (_name, name) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, name }).success).toBe(true);
  });

  it.each([
    ['a control character', 'Neu\u0007dorf'],
    ['a bidi override', 'Neu\u202Edorf'],
    ['a zero-width space', 'Neu\u200Bdorf'],
    ['a soft hyphen', 'Neu\u00ADdorf'],
    ['a name beyond the maximum length', 'x'.repeat(MAX_ZONE_NAME_LENGTH + 1)],
    ['an empty name', ''],
    ['a name of blanks only', '   '],
  ])('rejects %s', (_name, name) => {
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, name }).success).toBe(false);
  });
});

describe('DeliveryPlaceSchema and the delivery address', () => {
  // Die Annahme schickt den Namen als Ortsteil (ADR 0053): Er muss dort hineinpassen.
  it('never allows a name longer than the district of an address', () => {
    expect(MAX_ZONE_NAME_LENGTH).toBeLessThanOrEqual(MAX_CITY_DISTRICT_LENGTH);
    const longest = 'x'.repeat(MAX_ZONE_NAME_LENGTH);
    expect(DeliveryPlaceSchema.safeParse({ ...PLACE, name: longest }).success).toBe(true);
    expect(
      DeliveryAddressSchema.safeParse({
        street: 'Probeweg (erfunden)',
        house_number: '7',
        postal_code: '99901',
        city_district: longest,
      }).success,
    ).toBe(true);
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
  it('accepts zones and zones left out with a reason, ids only', () => {
    const response = {
      places: [PLACE, { ...PLACE, zone_id: plain(3), name: 'Neudorf/Süd (erfunden)' }],
      incomplete: [
        { zone_id: id(4), problem: 'ambiguous_name' },
        { zone_id: id(5), problem: 'name_collision' },
        { zone_id: id(6), problem: 'invalid_entry' },
        { zone_id: id(7), problem: 'zone_incomplete' },
        { zone_id: id(8), problem: 'postal_code_missing' },
      ],
    };
    expect(DeliveryPlacesResponseSchema.safeParse(response).success).toBe(true);
  });

  it.each([
    ['an empty name', { places: [{ ...PLACE, name: '' }], incomplete: [] }],
    ['a foreign field', { places: [{ ...PLACE, tenant_id: id(9) }], incomplete: [] }],
    [
      'the old form with place, district and display name',
      {
        places: [
          {
            place_id: id(1),
            zone_id: id(2),
            postal_code: '99901',
            district: 'Mitte (erfunden)',
            display_name: 'Mitte (erfunden)',
          },
        ],
        incomplete: [],
      },
    ],
    ['the same zone twice', { places: [PLACE, PLACE], incomplete: [] }],
    [
      'a zone that is also left out',
      { places: [PLACE], incomplete: [{ zone_id: PLACE.zone_id, problem: 'ambiguous_name' }] },
    ],
    ['an unknown reason', { places: [], incomplete: [{ zone_id: id(4), problem: 'other' }] }],
    [
      'a reason that names the zone',
      { places: [], incomplete: [{ zone_id: id(4), problem: 'zone_incomplete', name: 'X' }] },
    ],
    [
      'the reason of a place that no longer exists',
      { places: [], incomplete: [{ zone_id: id(4), problem: 'duplicate_area' }] },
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
      'two zones with the same name',
      {
        places: [PLACE, { ...PLACE, zone_id: id(3), name: 'neudorf/NORD (erfunden)' }],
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
    zone_id: plain(1),
  };

  it('carries street, town, district, postal code and an optional zone', () => {
    expect(StreetSearchResponseSchema.safeParse({ suggestions: [suggestion] }).success).toBe(true);
    expect(
      StreetSearchResponseSchema.safeParse({ suggestions: [{ ...suggestion, zone_id: null }] })
        .success,
    ).toBe(true);
  });

  it.each([
    ['a house number', { ...suggestion, house_number: '7a' }],
    ['an empty street', { ...suggestion, street: '' }],
    ['a missing zone field', { ...suggestion, zone_id: undefined }],
    ['the old place field', { ...suggestion, zone_id: undefined, place_id: plain(1) }],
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
