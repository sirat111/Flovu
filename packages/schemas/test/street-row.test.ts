import { describe, expect, it } from 'vitest';
// Nachbesserung S3/S4 (AP-034, Pruefrunde 1):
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
    ['zero width space', '​'],
    ['right-to-left override', '‮'],
    ['soft hyphen', '­'],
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
