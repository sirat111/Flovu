import { describe, expect, it } from 'vitest';
// AP-024, Plan B4 (reine Regel, DB-frei): `hasCashDiscrepancy(expected, reported)` ist die
// Abweichungsregel des Mitarbeiter-Abschlusses (FA-16-T6/T7/T8/T9/T10). „Abweichung" = gemeldeter
// Bargeld-Betrag ungleich dem vom Server gerechneten Soll (mehr ODER weniger). Bei Abweichung ist im
// Abschluss ein Kommentar Pflicht und bei der Inhaber-Bestaetigung eine Begruendung Pflicht. Der
// Soll-Betrag wird nie ueberschrieben ([FEST 8]).
//
// ROT AUS DEM RICHTIGEN GRUND: `@fluvo/core` hat die Funktion in Phase 2 nur als Stub (wirft).
import { hasCashDiscrepancy } from '@fluvo/core';

describe('hasCashDiscrepancy — reported vs. server-computed soll', () => {
  it('is false when the reported amount matches the soll exactly', () => {
    expect(hasCashDiscrepancy(4550, 4550)).toBe(false);
  });

  it('is true when more than the soll is reported (Mehr)', () => {
    expect(hasCashDiscrepancy(4550, 5000)).toBe(true);
  });

  it('is true when less than the soll is reported (Weniger)', () => {
    expect(hasCashDiscrepancy(4550, 4100)).toBe(true);
  });

  it('is false for an empty shift (0 == 0)', () => {
    expect(hasCashDiscrepancy(0, 0)).toBe(false);
  });
});
