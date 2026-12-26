import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as entry from '../src/index.js';
import {
  CreatePriceListVersionBodySchema,
  CreatePriceListVersionErrorSchema,
  CreatePriceListVersionResponseSchema,
  OperatorPriceListOnDateResponseSchema,
  OperatorPriceListResponseSchema,
  parseEuroToCents,
  parsePercentToBasisPoints,
  PRICE_LIST_MAX_CENTS,
  PRICE_LIST_MODULES,
  PriceListDateSchema,
  PriceListTermsSchema,
  PriceListVersionSchema,
  StoredPriceListVersionSchema,
} from '../src/operator-price-list.js';

// Preisliste des Betreiber-Bereichs (ADR 0069): Fassungen mit „gültig ab“, jede nennt alle Module. Beträge in ganzen
// Cent, der Provisionssatz in Hundertstel Prozent. Alle Beträge und Sätze hier sind erkennbar erfunden.

const MODULE_PRICES = {
  base: 1111,
  kitchen: 2222,
  kitchen_station: 0,
  driver: 3333,
  website: 4444,
  phone_ai: 5555,
  whatsapp: 6666,
};
const TERMS = {
  valid_from: '2026-12-16',
  commission_rate_bp: 123,
  setup_fee_cents: 7777,
  module_prices_cents: MODULE_PRICES,
};
const STORED = {
  ...TERMS,
  id: '7e57e57e-0000-4000-8000-0000000000d1',
  created_at: '2026-12-16T09:00:00.000Z',
};
const VERSION = { ...STORED, status: 'current' };

const withPrice = (module: string, value: unknown) => ({
  ...TERMS,
  module_prices_cents: { ...MODULE_PRICES, [module]: value },
});

describe('PRICE_LIST_MODULES', () => {
  it('is the fixed list of modules', () => {
    expect(PRICE_LIST_MODULES).toEqual([
      'base',
      'kitchen',
      'kitchen_station',
      'driver',
      'website',
      'phone_ai',
      'whatsapp',
    ]);
  });
});

describe('PriceListTermsSchema', () => {
  it('accepts terms that name every module, a price of 0 included', () => {
    expect(PriceListTermsSchema.parse(TERMS)).toEqual(TERMS);
  });

  it.each([
    ['the lowest values', 0, 0],
    ['the highest values', 10_000, PRICE_LIST_MAX_CENTS],
  ])('accepts %s', (_label, rate, cents) => {
    const terms = { ...withPrice('base', cents), commission_rate_bp: rate, setup_fee_cents: cents };
    expect(PriceListTermsSchema.parse(terms)).toEqual(terms);
  });

  it.each(Object.keys(MODULE_PRICES))('rejects terms without the module %s', (module) => {
    const prices = Object.fromEntries(
      Object.entries(MODULE_PRICES).filter(([name]) => name !== module),
    );
    const terms = { ...TERMS, module_prices_cents: prices };
    expect(PriceListTermsSchema.safeParse(terms).success).toBe(false);
  });

  it.each([
    ['an unknown module', withPrice('erfundenes_modul', 1111)],
    ['a price with a fraction of a cent', withPrice('base', 11.11)],
    ['a negative price', withPrice('base', -1)],
    ['a price above the limit', withPrice('base', 10_000_001)],
    ['a price as text', withPrice('base', '1111')],
    ['a price that is null', withPrice('base', null)],
    ['a setup fee with a fraction of a cent', { ...TERMS, setup_fee_cents: 0.5 }],
    ['a negative setup fee', { ...TERMS, setup_fee_cents: -1 }],
    ['a setup fee above the limit', { ...TERMS, setup_fee_cents: 10_000_001 }],
    ['a rate with a fraction', { ...TERMS, commission_rate_bp: 1.23 }],
    ['a negative rate', { ...TERMS, commission_rate_bp: -1 }],
    ['a rate above 100 percent', { ...TERMS, commission_rate_bp: 10_001 }],
    ['a rate as text', { ...TERMS, commission_rate_bp: '123' }],
    ['an additional field', { ...TERMS, note: 'erfunden' }],
    ['an impossible date', { ...TERMS, valid_from: '2026-02-30' }],
    ['a German date', { ...TERMS, valid_from: '16.12.2026' }],
    ['a date with a time', { ...TERMS, valid_from: '2026-12-16T00:00:00Z' }],
    [
      'a missing date',
      {
        commission_rate_bp: TERMS.commission_rate_bp,
        setup_fee_cents: TERMS.setup_fee_cents,
        module_prices_cents: MODULE_PRICES,
      },
    ],
  ])('rejects %s', (_label, value) => {
    expect(PriceListTermsSchema.safeParse(value).success).toBe(false);
  });
});

// PostgreSQL kennt kein Jahr 0: Ohne diese Grenze käme „0000-01-01“ bis zur Datenbank und scheiterte erst dort.
describe('PriceListDateSchema', () => {
  it.each(['0001-01-01', '2028-02-29', '9999-12-31'])('accepts %s', (date) => {
    expect(PriceListDateSchema.parse(date)).toBe(date);
  });

  it.each(['0000-01-01', '2027-02-29', '2026-13-01', '10000-01-01', ''])('rejects %j', (date) => {
    expect(PriceListDateSchema.safeParse(date).success).toBe(false);
  });
});

describe('versions and answers', () => {
  it.each(['superseded', 'past', 'current', 'upcoming'])('know the status %s', (status) => {
    expect(PriceListVersionSchema.parse({ ...VERSION, status })).toEqual({ ...VERSION, status });
  });

  it.each([
    ['an unknown status', { ...VERSION, status: 'draft' }],
    ['a missing status', STORED],
    ['an id that is no uuid', { ...VERSION, id: '1' }],
    ['a creation time with an offset', { ...VERSION, created_at: '2026-12-16T10:00:00+01:00' }],
    ['an account next to the version', { ...VERSION, account_id: STORED.id }],
  ])('reject %s', (_label, value) => {
    expect(PriceListVersionSchema.safeParse(value).success).toBe(false);
  });

  it('the list carries today, the version created last and the versions', () => {
    const list = { today: '2026-12-16', latest_version_id: VERSION.id, versions: [VERSION] };
    expect(OperatorPriceListResponseSchema.parse(list)).toEqual(list);
    const empty = { today: '2026-12-16', latest_version_id: null, versions: [] };
    expect(OperatorPriceListResponseSchema.parse(empty)).toEqual(empty);
    for (const { today: _today, ...rest } of [list, empty]) {
      expect(OperatorPriceListResponseSchema.safeParse(rest).success).toBe(false);
    }
    const { latest_version_id: _latest, ...withoutLatest } = list;
    expect(OperatorPriceListResponseSchema.safeParse(withoutLatest).success).toBe(false);
  });

  // Der Zustand gilt für heute, nicht für den gefragten Tag; hier steht er deshalb nicht.
  it('the answer for a date carries the version without a status, or null', () => {
    const answer = { on: '2026-12-31', version: STORED };
    expect(OperatorPriceListOnDateResponseSchema.parse(answer)).toEqual(answer);
    const none = { on: '2026-12-31', version: null };
    expect(OperatorPriceListOnDateResponseSchema.parse(none)).toEqual(none);
    expect(
      OperatorPriceListOnDateResponseSchema.safeParse({ ...answer, version: VERSION }).success,
    ).toBe(false);
  });

  it('the answer to a new version carries exactly that version', () => {
    expect(CreatePriceListVersionResponseSchema.parse({ version: VERSION })).toEqual({
      version: VERSION,
    });
  });

  it('a refused version names one of three reasons', () => {
    for (const error of ['bad_request', 'valid_from_in_past', 'version_conflict']) {
      expect(CreatePriceListVersionErrorSchema.parse({ error })).toEqual({ error });
    }
    expect(CreatePriceListVersionErrorSchema.safeParse({ error: 'other' }).success).toBe(false);
  });

  it('the body of a new version is its terms and the version seen last, or null', () => {
    const body = { expected_version_id: STORED.id, terms: TERMS };
    expect(CreatePriceListVersionBodySchema.parse(body)).toEqual(body);
    const first = { expected_version_id: null, terms: TERMS };
    expect(CreatePriceListVersionBodySchema.parse(first)).toEqual(first);
    for (const refused of [
      TERMS,
      { terms: TERMS },
      { ...body, expected_version_id: '1' },
      { ...body, terms: STORED },
      { ...body, account_id: STORED.id },
    ]) {
      expect(CreatePriceListVersionBodySchema.safeParse(refused).success).toBe(false);
    }
  });
});

describe('parseEuroToCents', () => {
  it.each([
    ['49', 4900],
    ['0', 0],
    ['0,00', 0],
    ['0,05', 5],
    ['49,9', 4990],
    ['49,90', 4990],
    ['11,11', 1111],
    // Mit Gleitkomma käme 114,99… und 1998,99… heraus.
    ['1,15', 115],
    ['19,99', 1999],
    ['1.234,56', 123_456],
    ['1234,56', 123_456],
    ['12.345,6', 1_234_560],
    ['  22,22  ', 2222],
    ['100000', 10_000_000],
    ['100.000,00', 10_000_000],
  ])('reads %j as %i cents', (text, cents) => {
    expect(parseEuroToCents(text)).toBe(cents);
  });

  it.each([
    '',
    ' ',
    // Punkt statt Komma: 49 Euro 90 oder 4990 Euro?
    '49.90',
    '1.23',
    // 1234 Euro oder ein Euro 23? Ohne Komma dahinter bleibt der Punkt mehrdeutig.
    '1.234',
    '1,234.56',
    '12.34,56',
    '1234.567,89',
    '1.2345,67',
    '0.123,45',
    '1,234',
    '49,',
    ',50',
    '00',
    '007',
    '-1',
    '+1',
    '1e3',
    '0x10',
    'NaN',
    '49 €',
    '4 9',
    '1 234,56',
    '٤٩',
    '100000,01',
    '99999999999999999999',
  ])('refuses %j', (text) => {
    expect(parseEuroToCents(text)).toBeNull();
  });
});

describe('parsePercentToBasisPoints', () => {
  it.each([
    ['0', 0],
    ['7', 700],
    ['7,25', 725],
    ['1,23', 123],
    ['0,07', 7],
    ['0,5', 50],
    ['  1,23 ', 123],
    ['100', 10_000],
    ['100,00', 10_000],
  ])('reads %j as %i', (text, basisPoints) => {
    expect(parsePercentToBasisPoints(text)).toBe(basisPoints);
  });

  it.each([
    '',
    '7.25',
    '1.000,00',
    '7,',
    ',5',
    '7,255',
    '07',
    '-1',
    '+1',
    '7 %',
    '7%',
    '1e1',
    '100,01',
    '101',
    'viel',
  ])('refuses %j', (text) => {
    expect(parsePercentToBasisPoints(text)).toBeNull();
  });
});

// Die Betreiber-App holt Formen und Umrechner über den schmalen Unter-Export, nicht über den ganzen Paket-Eingang.
describe('narrow entry for the operator app', () => {
  it('is listed in the package under its own name and points to this file', () => {
    const manifest = z
      .object({ exports: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    expect(manifest.exports['./operator-price-list']).toBe('./src/operator-price-list.ts');
  });

  it('imports nothing but Zod and the money schema', () => {
    const source = readFileSync(new URL('../src/operator-price-list.ts', import.meta.url), 'utf8');
    const imported = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
    expect(imported.sort()).toEqual(['./money.js', 'zod']);
  });

  it('offers the same schemas as the package entry', () => {
    expect(entry.PriceListTermsSchema).toBe(PriceListTermsSchema);
    expect(entry.OperatorPriceListResponseSchema).toBe(OperatorPriceListResponseSchema);
    expect(entry.CreatePriceListVersionBodySchema).toBe(CreatePriceListVersionBodySchema);
    expect(entry.StoredPriceListVersionSchema).toBe(StoredPriceListVersionSchema);
  });
});
