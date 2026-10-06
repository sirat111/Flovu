import { describe, expect, it } from 'vitest';
// Reine Funktion `businessDateFor(now, timezone, cutoff)` (AP-019, Plan B3): bestimmt den
// Geschaeftstag einer Sofortbestellung aus dem UTC-Zeitpunkt, der Restaurant-Zeitzone und der
// Tagesgrenze (Standard 04:00, K5). Alles davor zaehlt zum Vortag. Uhr wird hereingereicht
// (testbar, keine echte Zeit). Rot aus dem richtigen Grund, solange der Export fehlt (Phase 3).
//
// ANNAHME (im Bericht vermerkt): Rueckgabe ist das Geschaeftsdatum als ISO-Datum 'YYYY-MM-DD'
// (K5 `orders.business_date` ist ein Datum) und `cutoff` ist 'HH:MM' in der Restaurant-Zeitzone.
import { businessDateFor } from '@fluvo/core';

describe('businessDateFor (cutoff, timezone — pure)', () => {
  it('counts 02:00 local (before the 04:00 cutoff) to the previous day', () => {
    // 2026-10-06T00:00:00Z == 02:00 Europe/Berlin (Sommerzeit UTC+2) → vor 04:00 → Vortag.
    expect(businessDateFor(new Date('2026-10-06T00:00:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-05',
    );
  });

  it('counts exactly 04:00 local (the cutoff) to the same day', () => {
    // 2026-10-06T02:00:00Z == 04:00 Europe/Berlin → Beginn des Geschaeftstags → derselbe Tag.
    expect(businessDateFor(new Date('2026-10-06T02:00:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-06',
    );
  });

  it('counts 07:00 local (well after the cutoff) to the same day', () => {
    // 2026-10-06T05:00:00Z == 07:00 Europe/Berlin → derselbe Tag.
    expect(businessDateFor(new Date('2026-10-06T05:00:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-06',
    );
  });

  it('respects the restaurant time zone, not UTC', () => {
    // 2026-10-06T23:30:00Z: in Europe/Berlin ist es bereits 01:30 am 07.10. → vor 04:00 → 06.10.
    expect(businessDateFor(new Date('2026-10-06T23:30:00.000Z'), 'Europe/Berlin', '04:00')).toBe(
      '2026-10-06',
    );
    // Derselbe Zeitpunkt in einer westlichen Zone (UTC-5) ist noch der 06.10. 18:30 → 06.10.
    expect(businessDateFor(new Date('2026-10-06T23:30:00.000Z'), 'America/New_York', '04:00')).toBe(
      '2026-10-06',
    );
  });

  it('uses the configured cutoff (not a hardcoded 04:00)', () => {
    // Mit Tagesgrenze 06:00 zaehlt 05:00 Berlin noch zum Vortag …
    expect(businessDateFor(new Date('2026-10-06T03:00:00.000Z'), 'Europe/Berlin', '06:00')).toBe(
      '2026-10-05',
    );
    // … mit 02:00 dagegen schon zum selben Tag.
    expect(businessDateFor(new Date('2026-10-06T03:00:00.000Z'), 'Europe/Berlin', '02:00')).toBe(
      '2026-10-06',
    );
  });

  it('defaults the cutoff to 04:00 when not given', () => {
    expect(businessDateFor(new Date('2026-10-06T00:00:00.000Z'), 'Europe/Berlin')).toBe(
      '2026-10-05',
    );
  });
});
