import { describe, expect, it } from 'vitest';
// AP-024, Plan B1 (reine Regel): `shiftBusinessDate(startedAt, timezone, cutoff)` ordnet eine Schicht
// dem Geschaeftstag ihres BEGINNS zu (FA-19, ADR 0023 Punkt 9) — identische Tagesgrenzen-Logik wie
// `businessDateFor` einer Sofortbestellung. Uhr/Zeit hereingereicht (testbar). Ergebnis als ISO-Datum.
//
// ROT AUS DEM RICHTIGEN GRUND: `@fluvo/core` hat die Funktion in Phase 2 nur als Stub (wirft). Phase 3
// delegiert an `businessDateFor` — die erwarteten Werte unten spiegeln genau dessen Verhalten.
import { shiftBusinessDate } from '@fluvo/core';

describe('shiftBusinessDate — business day of the shift start, with cutoff', () => {
  it('counts a start at 02:00 local (before the 04:00 cutoff) to the previous day', () => {
    // 2026-10-06T00:00:00Z == 02:00 Europe/Berlin (Sommerzeit UTC+2) → vor 04:00 → Vortag.
    expect(shiftBusinessDate(new Date('2026-10-06T00:00:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-05',
    );
  });

  it('counts a start at 07:00 local (after the cutoff) to the same day', () => {
    expect(shiftBusinessDate(new Date('2026-10-06T05:00:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-06',
    );
  });

  it('respects the restaurant time zone, not UTC', () => {
    expect(shiftBusinessDate(new Date('2026-10-06T23:30:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-06',
    );
  });

  it('defaults the cutoff to 04:00 when not given', () => {
    expect(shiftBusinessDate(new Date('2026-10-06T00:00:00.000Z'), 'Europe/Berlin')).toBe(
      '2026-10-05',
    );
  });
});
