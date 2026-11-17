import { describe, expect, it } from 'vitest';
import { normalizeStreetRow, streetDedupeKey, type StreetRow } from '@fluvo/schemas';

// Die eine Dubletten-Regel der Strassenliste (ADR 0029): PLZ, Strasse, Ort und Ortsteil in Normalform, genau die
// Spalten des eindeutigen Index von `streets`. Der Import schreibt die Normalformen aus `normalizeStreetRow`, der
// Probelauf zaehlt Dubletten ueber `streetDedupeKey`; beide nutzen dieselbe Funktion, damit der Probelauf vorher sagt,
// was der Import ueberspringt. Erfundene Strassen, Orte und PLZ.

const ROW: StreetRow = {
  street: 'Teststraße (erfunden)',
  city: 'Testort (erfunden)',
  district: null,
  postal_code: '10115',
};

describe('normalizeStreetRow and streetDedupeKey', () => {
  it('treat a different spelling of the same street as the same row', () => {
    const other: StreetRow = { ...ROW, street: 'Teststr. (erfunden)', postal_code: '10 115' };
    expect(normalizeStreetRow(other)).toEqual(normalizeStreetRow(ROW));
    expect(streetDedupeKey(other)).toBe(streetDedupeKey(ROW));
  });

  it('give the four normal forms of the unique index', () => {
    expect(normalizeStreetRow({ ...ROW, postal_code: '10 115' })).toEqual({
      postalCodeNorm: '10115',
      streetNorm: 'teststrasse (erfunden)',
      cityNorm: 'testort (erfunden)',
      districtNorm: '',
    });
  });

  it('keep rows apart that differ in place, district or postal code', () => {
    const keys = new Set(
      [
        ROW,
        { ...ROW, city: 'Anderer Ort (erfunden)' },
        { ...ROW, district: 'Testort (erfunden)', city: null },
        { ...ROW, district: 'Viertel (erfunden)' },
        { ...ROW, postal_code: '10117' },
      ].map(streetDedupeKey),
    );
    expect(keys.size).toBe(5);
  });

  it('cannot be fooled by a separator inside a value', () => {
    const a: StreetRow = { ...ROW, city: 'A,B (erfunden)', district: 'C (erfunden)' };
    const b: StreetRow = { ...ROW, city: 'A (erfunden)', district: 'B,C (erfunden)' };
    expect(streetDedupeKey(a)).not.toBe(streetDedupeKey(b));
  });
});
