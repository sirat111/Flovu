import { describe, expect, it } from 'vitest';
import type { StoredPriceListVersion } from '@fluvo/schemas';
import { berlinDate, withPriceListStatus } from '../../src/operator/areas/price-list-rules.js';

// Reine Regeln der Preisliste: der heutige Tag in Deutschland und der Zustand jeder Fassung an einem Tag. Ohne
// Datenbank; erfundene Beträge.

function version(n: number, validFrom: string): StoredPriceListVersion {
  return {
    id: `7e57e57e-0000-4000-8000-00000000000${n}`,
    created_at: '2026-12-01T09:00:00.000Z',
    valid_from: validFrom,
    commission_rate_bp: 123,
    setup_fee_cents: 7777,
    module_prices_cents: {
      base: 1111,
      kitchen: 2222,
      kitchen_station: 0,
      driver: 3333,
      website: 4444,
      phone_ai: 5555,
      whatsapp: 6666,
    },
  };
}

describe('berlinDate', () => {
  it.each([
    // Winterzeit: UTC + 1.
    ['2026-12-16T22:59:59.999Z', '2026-12-16'],
    ['2026-12-16T23:00:00.000Z', '2026-12-17'],
    ['2026-12-16T23:30:00.000Z', '2026-12-17'],
    // Sommerzeit: UTC + 2.
    ['2027-07-01T21:59:59.999Z', '2027-07-01'],
    ['2027-07-01T22:00:00.000Z', '2027-07-02'],
    ['2027-07-01T23:30:00.000Z', '2027-07-02'],
    // Die Nächte der Umstellung.
    ['2027-03-27T23:00:00.000Z', '2027-03-28'],
    ['2027-03-28T21:59:59.999Z', '2027-03-28'],
    ['2027-03-28T22:00:00.000Z', '2027-03-29'],
    ['2027-10-30T22:00:00.000Z', '2027-10-31'],
    ['2027-10-31T22:59:59.999Z', '2027-10-31'],
    ['2027-10-31T23:00:00.000Z', '2027-11-01'],
    ['2026-12-31T23:00:00.000Z', '2027-01-01'],
  ])('is at %s the day %s', (now, day) => {
    expect(berlinDate(new Date(now))).toBe(day);
  });
});

describe('withPriceListStatus', () => {
  // Reihenfolge wie `listPriceListVersions`: spätestes Datum zuerst, bei gleichem Datum die zuletzt angelegte.
  const listed = [
    version(6, '2027-03-01'),
    version(7, '2027-02-01'),
    version(5, '2027-02-01'),
    version(4, '2027-01-01'),
    version(3, '2027-01-01'),
    version(2, '2026-12-01'),
    version(1, '2026-12-01'),
  ];
  const statusesOn = (today: string) => withPriceListStatus(listed, today).map((v) => v.status);

  it('marks the version in force, later ones, earlier ones and corrected ones', () => {
    expect(statusesOn('2027-01-15')).toEqual([
      'upcoming',
      'upcoming',
      'superseded',
      'current',
      'superseded',
      'past',
      'superseded',
    ]);
  });

  it('changes on the day itself, not the day before', () => {
    expect(statusesOn('2027-01-31')[1]).toBe('upcoming');
    expect(statusesOn('2027-02-01').slice(0, 4)).toEqual([
      'upcoming',
      'current',
      'superseded',
      'past',
    ]);
  });

  it('has no current version before the first one', () => {
    expect(statusesOn('2026-11-30')).not.toContain('current');
    expect(withPriceListStatus([], '2026-11-30')).toEqual([]);
  });

  it('keeps order and content', () => {
    const result = withPriceListStatus(listed, '2027-01-15');
    expect(result.map(({ status: _status, ...stored }) => stored)).toEqual(listed);
  });
});
