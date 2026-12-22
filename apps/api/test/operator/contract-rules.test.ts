import { describe, expect, it } from 'vitest';
import type { ContractStatus, StoredContractVersion, StoredPriceListVersion } from '@fluvo/schemas';
import { contractStartOf, withContractStates } from '../../src/operator/areas/contract-rules.js';
import { withPriceListStatus } from '../../src/operator/areas/price-list-rules.js';

// Reine Regeln des Vertrags je Kunde (ADR 0069, Nachtrag 2026-12-22 Punkte 3 und 5): der Zustand jeder Fassung an einem
// Tag und der Vertragsbeginn. Es gilt das späteste „gültig ab“ bis zu diesem Tag, bei gleichem Datum die höchste
// Nummer. Der Beginn ist der erste aktive Tag des Vertrags, der am Stichtag gilt (kommt ein
// gekündigter Kunde zurück, zählt der neue Vertrag). Ohne Datenbank; erfundene Beträge.

function version(
  no: number,
  validFrom: string,
  status: ContractStatus = 'active',
): StoredContractVersion {
  return {
    version_no: no,
    created_at: '2026-12-01T09:00:00.000Z',
    terms: {
      valid_from: validFrom,
      status,
      commission_rate_bp: 123,
      setup_fee_cents: 7777,
      minimum_cents: null,
      modules: {
        base: { price_cents: 1111 },
        kitchen: null,
        kitchen_station: null,
        driver: null,
        website: null,
        phone_ai: null,
        whatsapp: null,
      },
    },
  };
}

const statesOn = (versions: readonly StoredContractVersion[], today: string) =>
  withContractStates(versions, today).map((v) => [v.version_no, v.state]);

describe('withContractStates', () => {
  // Angelegt in der Reihenfolge der Nummern; 4 ist rückdatiert, 5 berichtigt 3 am selben Tag.
  const created = [
    version(1, '2026-12-01'),
    version(2, '2027-01-01'),
    version(3, '2027-02-01'),
    version(4, '2026-11-01'),
    version(5, '2027-02-01'),
  ];

  it('puts the latest day first and on the same day the highest number first', () => {
    expect(withContractStates(created, '2027-01-15').map((v) => v.version_no)).toEqual([
      5, 3, 2, 1, 4,
    ]);
  });

  it('does not depend on the order it is given', () => {
    expect(withContractStates([...created].reverse(), '2027-01-15')).toEqual(
      withContractStates(created, '2027-01-15'),
    );
  });

  it('has no version in force before the first one', () => {
    expect(statesOn(created, '2026-10-31')).toEqual([
      [5, 'upcoming'],
      [3, 'superseded'],
      [2, 'upcoming'],
      [1, 'upcoming'],
      [4, 'upcoming'],
    ]);
  });

  it('changes on the day itself, not the day before', () => {
    expect(statesOn(created, '2026-12-31').slice(2)).toEqual([
      [2, 'upcoming'],
      [1, 'current'],
      [4, 'past'],
    ]);
    expect(statesOn(created, '2027-01-01').slice(2)).toEqual([
      [2, 'current'],
      [1, 'past'],
      [4, 'past'],
    ]);
  });

  it('lets the highest number win on the same day', () => {
    expect(statesOn(created, '2027-02-01').slice(0, 2)).toEqual([
      [5, 'current'],
      [3, 'superseded'],
    ]);
  });

  // Eine später angelegte Fassung mit früherem Datum löst die frühere Nummer nicht ab, sie gilt davor.
  it('lets a backdated version with a higher number apply only up to the next day in the list', () => {
    expect(statesOn(created, '2026-11-15').slice(3)).toEqual([
      [1, 'upcoming'],
      [4, 'current'],
    ]);
    expect(statesOn(created, '2026-12-15').slice(3)).toEqual([
      [1, 'current'],
      [4, 'past'],
    ]);
  });

  it('knows a contract that lies only in the future', () => {
    expect(statesOn([version(1, '2027-03-01')], '2026-12-22')).toEqual([[1, 'upcoming']]);
  });

  it('keeps the content of every version', () => {
    const result = withContractStates(created, '2027-01-15');
    expect(result.map(({ state: _state, ...stored }) => stored)).toEqual(
      [...created].sort((a, b) =>
        a.terms.valid_from === b.terms.valid_from
          ? b.version_no - a.version_no
          : a.terms.valid_from < b.terms.valid_from
            ? 1
            : -1,
      ),
    );
    expect(withContractStates([], '2027-01-15')).toEqual([]);
  });

  // Die Zustands-Logik gibt es nur einmal: Dieselben Tage in derselben Reihenfolge ergeben dieselben Zustände wie bei
  // der Preisliste.
  it('decides like the price list for the same days', () => {
    const sorted = withContractStates(created, '2027-01-15');
    const asPriceList: StoredPriceListVersion[] = sorted.map((v) => ({
      id: `7e57e57e-0000-4000-8000-00000000000${v.version_no}`,
      created_at: v.created_at,
      valid_from: v.terms.valid_from,
      commission_rate_bp: 123,
      setup_fee_cents: 7777,
      module_prices_cents: {
        base: 1111,
        kitchen: 0,
        kitchen_station: 0,
        driver: 0,
        website: 0,
        phone_ai: 0,
        whatsapp: 0,
      },
    }));
    for (const today of ['2026-10-31', '2026-11-01', '2026-12-31', '2027-01-15', '2027-02-01']) {
      expect(withContractStates(created, today).map((v) => v.state)).toEqual(
        withPriceListStatus(asPriceList, today).map((v) => v.status),
      );
    }
  });
});

// Ein Vertrag ist der Abschnitt zwischen zwei Kündigungen; „pausiert“ und „Einrichtung“ beenden ihn nicht. Maßgeblich
// ist der Abschnitt, in dem der Stichtag liegt; ist an ihm gekündigt, der zuletzt beendete; gilt noch keine Fassung,
// der erste. Der Beginn ist der erste aktive Tag in diesem Abschnitt, auch künftig.
describe('contractStartOf', () => {
  const startsOn = (versions: readonly StoredContractVersion[], days: readonly string[]) =>
    days.map((today) => contractStartOf(versions, today));

  it('is null without versions and when no version is ever active', () => {
    expect(contractStartOf([], '2026-12-22')).toBeNull();
    const never = [
      version(1, '2026-11-01', 'setup'),
      version(2, '2026-12-01', 'paused'),
      version(3, '2027-01-01', 'cancelled'),
    ];
    expect(startsOn(never, ['2026-10-01', '2026-12-22', '2027-02-01'])).toEqual([null, null, null]);
  });

  it('is the first active day after the setup, also when it lies in the future', () => {
    const future = [version(1, '2027-01-01', 'setup'), version(2, '2027-02-01', 'active')];
    expect(startsOn(future, ['2026-12-22', '2027-01-15', '2027-03-01'])).toEqual([
      '2027-02-01',
      '2027-02-01',
      '2027-02-01',
    ]);
  });

  // Ein gekündigter Kunde kommt zurück: Bis zum neuen Vertrag gilt der Beginn des alten.
  const returning = [
    version(1, '2026-11-03', 'active'),
    version(2, '2026-12-01', 'cancelled'),
    version(3, '2026-12-16', 'active'),
  ];

  it('is the start of the new contract once a cancelled customer comes back', () => {
    expect(startsOn(returning, ['2026-11-30', '2026-12-10', '2026-12-15', '2026-12-16'])).toEqual([
      '2026-11-03',
      '2026-11-03',
      '2026-11-03',
      '2026-12-16',
    ]);
  });

  it('is the first contract before any version applies', () => {
    expect(contractStartOf(returning, '2026-10-01')).toBe('2026-11-03');
  });

  it('does not depend on the order it is given', () => {
    const days = ['2026-10-01', '2026-12-10', '2026-12-16'];
    expect(startsOn([...returning].reverse(), days)).toEqual(startsOn(returning, days));
  });

  it('keeps the start while a cancellation lies in the future', () => {
    const notice = [version(1, '2026-11-03', 'active'), version(2, '2027-02-01', 'cancelled')];
    expect(contractStartOf(notice, '2026-12-22')).toBe('2026-11-03');
  });

  it('keeps the first active day across a pause', () => {
    const paused = [
      version(1, '2026-11-03', 'active'),
      version(2, '2026-12-01', 'paused'),
      version(3, '2026-12-10', 'active'),
    ];
    expect(startsOn(paused, ['2026-12-05', '2026-12-20'])).toEqual(['2026-11-03', '2026-11-03']);
  });

  it('is the future start of a new contract in setup, or null without an active day', () => {
    const restart = [
      version(1, '2026-11-03', 'active'),
      version(2, '2026-12-01', 'cancelled'),
      version(3, '2026-12-10', 'setup'),
      version(4, '2026-12-20', 'active'),
    ];
    expect(contractStartOf(restart, '2026-12-12')).toBe('2026-12-20');
    expect(contractStartOf(restart.slice(0, 3), '2026-12-12')).toBeNull();
  });

  it('counts two cancellations in a row as one', () => {
    const twice = [
      version(1, '2026-11-03', 'active'),
      version(2, '2026-12-01', 'cancelled'),
      version(3, '2026-12-05', 'cancelled'),
      version(4, '2026-12-16', 'active'),
    ];
    expect(startsOn(twice, ['2026-12-03', '2026-12-10', '2026-12-20'])).toEqual([
      '2026-11-03',
      '2026-11-03',
      '2026-12-16',
    ]);
  });

  // Ersetzt heißt: am selben Tag durch eine höhere Nummer berichtigt. Sie galt nie.
  it('ends nothing with a cancellation replaced on the same day', () => {
    const corrected = [
      version(1, '2026-11-03', 'active'),
      version(2, '2026-12-01', 'cancelled'),
      version(3, '2026-12-01', 'active'),
    ];
    expect(contractStartOf(corrected, '2026-12-10')).toBe('2026-11-03');
  });

  it('lets a backdated cancellation take effect on its own day', () => {
    const backdated = [
      version(1, '2026-11-03', 'active'),
      version(2, '2026-12-16', 'active'),
      version(3, '2026-12-01', 'cancelled'),
    ];
    expect(startsOn(backdated, ['2026-11-20', '2026-12-10', '2026-12-20'])).toEqual([
      '2026-11-03',
      '2026-11-03',
      '2026-12-16',
    ]);
  });

  it('does not count an active version that was replaced on the same day', () => {
    const replaced = [version(1, '2026-11-01', 'active'), version(2, '2026-11-01', 'setup')];
    expect(contractStartOf(replaced, '2026-12-22')).toBeNull();
    expect(contractStartOf([...replaced, version(3, '2026-12-01', 'active')], '2026-12-22')).toBe(
      '2026-12-01',
    );
  });
});
