import { describe, expect, it } from 'vitest';
// Eingabe-Hygiene der Strassenzeilen:
//  S3 — Steuer-, Format- und Bidi-Zeichen haben in Strassen-/Ortsnamen nichts zu suchen; sie koennen
//       Anzeige und Vergleich verfaelschen (z. B. U+202E dreht die Leserichtung).
//  S4 — EINE Normalisierung auch fuer Ort/Ortsteil (in @fluvo/schemas), „Groß"/„Gross" ergeben
//       denselben Dubletten-Anker; alle Normalisierungen sind idempotent.
import {
  StreetRowSchema,
  normalizeLocality,
  normalizePostalCode,
  normalizeStreetName,
} from '@fluvo/schemas';

const valid = {
  street: 'Hauptstraße',
  city: 'Testort (erfunden)',
  district: null,
  postal_code: '10115',
};

describe('StreetRowSchema rejects control, format and bidi characters (S3)', () => {
  const bad: Array<[string, string]> = [
    ['NUL', '\u0000'],
    ['TAB', '\t'],
    ['newline', '\n'],
    ['zero width space', '\u200B'],
    ['right-to-left override', '\u202E'],
    ['soft hyphen', '\u00AD'],
  ];
  for (const [label, ch] of bad) {
    it(`rejects ${label} in street, city and district`, () => {
      expect(StreetRowSchema.safeParse({ ...valid, street: `Haupt${ch}straße` }).success).toBe(
        false,
      );
      expect(StreetRowSchema.safeParse({ ...valid, city: `Test${ch}ort` }).success).toBe(false);
      expect(StreetRowSchema.safeParse({ ...valid, district: `Vier${ch}tel` }).success).toBe(false);
    });
  }

  it('still accepts ordinary names with umlauts, hyphen, dot and brackets', () => {
    expect(
      StreetRowSchema.safeParse({
        street: 'Karl-Marx-Str. (erfunden)',
        city: 'Groß Wokern (erfunden)',
        district: 'Süd',
        postal_code: '17166',
      }).success,
    ).toBe(true);
  });
});

describe('normalizeLocality (S4)', () => {
  it('maps Groß / Gross / GROSS and extra spaces to the same anchor value', () => {
    const forms = ['Groß Wokern', 'Gross Wokern', 'GROSS  WOKERN', ' groß wokern '];
    const normalized = forms.map((f) => normalizeLocality(f));
    for (const n of normalized) expect(n).toBe(normalized[0]);
  });

  it('maps null (unknown) to the empty anchor value', () => {
    expect(normalizeLocality(null)).toBe('');
  });

  it('normalises Unicode (NFC)', () => {
    expect(normalizeLocality('Süd')).toBe(normalizeLocality('Süd'));
  });
});

describe('normalisations are idempotent (S4)', () => {
  const samples = [
    'Hauptstraße',
    'Hauptstr.',
    'hauptstr',
    'Str. des 17. Juni',
    'Groß Wokern',
    ' Süd ',
    'Karl-Marx-Str',
  ];

  it('normalizeStreetName(normalizeStreetName(x)) === normalizeStreetName(x)', () => {
    for (const s of samples) {
      expect(normalizeStreetName(normalizeStreetName(s))).toBe(normalizeStreetName(s));
    }
  });

  it('normalizeLocality(normalizeLocality(x)) === normalizeLocality(x)', () => {
    for (const s of samples) {
      expect(normalizeLocality(normalizeLocality(s))).toBe(normalizeLocality(s));
    }
  });

  it('normalizePostalCode(normalizePostalCode(x)) === normalizePostalCode(x)', () => {
    for (const p of ['10115', '10 115', ' 74405 ']) {
      expect(normalizePostalCode(normalizePostalCode(p))).toBe(normalizePostalCode(p));
    }
  });
});

describe('StreetRowSchema rejects characters without meaning', () => {
  it.each([
    ['a lone surrogate', `Haupt${String.fromCharCode(0xd800)}straße`],
    ['a noncharacter', `Haupt${String.fromCodePoint(0xfffe)}straße`],
    ['a combining mark in front', `${String.fromCodePoint(0x0301)}Hauptstraße`],
  ])('rejects %s in the street', (_label, street) => {
    expect(StreetRowSchema.safeParse({ ...valid, street }).success).toBe(false);
  });

  // Was als nicht belegt gilt, haengt vom Unicode-Stand der Laufzeit ab; Server und Tablet koennen sich da
  // unterscheiden, und eine Zeile mit einem neuen Zeichen darf die Liste nicht kippen.
  it('does not depend on which code points this runtime knows as assigned', () => {
    const street = `Haupt${String.fromCodePoint(0x0378)}straße`;
    expect(StreetRowSchema.safeParse({ ...valid, street }).success).toBe(true);
  });

  it('accepts a decomposed umlaut, the list stores street names as OSM carries them', () => {
    const street = `Mu${String.fromCodePoint(0x0308)}hlenweg`;
    expect(StreetRowSchema.safeParse({ ...valid, street }).success).toBe(true);
  });
});

describe('StreetRowSchema rejects further invisible characters', () => {
  const bad: Array<[string, string]> = [
    ['a private use character (Co)', '\uE000'],
    ['a line separator (Zl)', '\u2028'],
    ['a paragraph separator (Zp)', '\u2029'],
    ['a combining grapheme joiner', '\u034F'],
    ['a hangul choseong filler', '\u115F'],
    ['a hangul jungseong filler', '\u1160'],
    ['a hangul filler', '\u3164'],
    ['a halfwidth hangul filler', '\uFFA0'],
    ['the first variation selector', '\uFE00'],
    ['the last variation selector', '\uFE0F'],
    ['the first supplementary variation selector', '\u{E0100}'],
    ['the last supplementary variation selector', '\u{E01EF}'],
  ];
  for (const [label, ch] of bad) {
    it(`rejects ${label} in street, city and district`, () => {
      expect(StreetRowSchema.safeParse({ ...valid, street: `Haupt${ch}straße` }).success).toBe(
        false,
      );
      expect(StreetRowSchema.safeParse({ ...valid, city: `Test${ch}ort` }).success).toBe(false);
      expect(StreetRowSchema.safeParse({ ...valid, district: `Vier${ch}tel` }).success).toBe(false);
    });
  }
});
