import { describe, expect, it } from 'vitest';
import { uniquePostalCodes } from '@fluvo/schemas';

// Eine Liste von PLZ in Normalform (wie `normalizePostalCode`), ohne Doppel und aufsteigend: so meldet der
// Betreiber-Befehl die PLZ einer Datei und der Kern die PLZ ohne Lieferzone. Erfundene PLZ.

describe('uniquePostalCodes', () => {
  it('normalizes, drops duplicates and sorts ascending', () => {
    expect(uniquePostalCodes(['98642', '98 641', '98641', '98640 '])).toEqual([
      '98640',
      '98641',
      '98642',
    ]);
  });

  it('gives an empty list for no postal codes', () => {
    expect(uniquePostalCodes([])).toEqual([]);
  });

  it('sorts by characters, not by locale', () => {
    expect(uniquePostalCodes(['A1', '01', 'a1'])).toEqual(['01', 'A1', 'a1']);
  });
});
