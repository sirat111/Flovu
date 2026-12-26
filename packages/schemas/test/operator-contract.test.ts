import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import * as entry from '../src/index.js';
import {
  CONTRACT_MAX_KITCHEN_STATIONS,
  CONTRACT_MAX_VALID_FROM,
  CONTRACT_MIN_VALID_FROM,
  CONTRACT_STATUSES,
  CONTRACT_VERSION_STATES,
  ContractDateSchema,
  ContractTermsSchema,
  ContractVersionNoSchema,
  ContractVersionSchema,
  OPERATOR_CONTRACT_ERRORS,
  OperatorAppendContractBodySchema,
  OperatorContractAppendedResponseSchema,
  OperatorContractErrorSchema,
  OperatorContractResponseSchema,
  StoredContractVersionSchema,
} from '../src/operator-contract.js';
import {
  PRICE_LIST_MAX_CENTS,
  PRICE_LIST_MAX_COMMISSION_BP,
  PRICE_LIST_MODULES,
  PRICE_LIST_STATUSES,
} from '../src/operator-price-list.js';

// Vertrag je Kunde im Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-22): Fassungen mit „gültig ab“ und Status. Je Modul
// heißt `null` nicht gebucht und ein Preis von 0 gebucht und kostenlos. Beträge in ganzen Cent, der Satz in Hundertstel
// Prozent. Alle Beträge, Sätze und Kennungen sind erkennbar erfunden.

const CUSTOMER = '7e57e57e-0000-4000-8000-0000000000c1';
const MODULES = {
  base: { price_cents: 1111 },
  kitchen: { price_cents: 2222 },
  kitchen_station: { price_cents: 3333, count: 2 },
  driver: { price_cents: 0 },
  website: null,
  phone_ai: { price_cents: 5555 },
  whatsapp: null,
};
const TERMS = {
  valid_from: '2026-12-22',
  status: 'active',
  commission_rate_bp: 123,
  setup_fee_cents: 7777,
  minimum_cents: 9999,
  modules: MODULES,
};
const ONLY_BASE = {
  ...TERMS,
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
};
const STORED = { version_no: 1, created_at: '2026-12-22T09:00:00.000Z', terms: TERMS };
const VERSION = { ...STORED, state: 'current' };

const withModule = (module: string, value: unknown) => ({
  ...TERMS,
  modules: { ...MODULES, [module]: value },
});
const without = (record: Record<string, unknown>, key: string) =>
  Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
const accepts = (value: unknown): boolean => ContractTermsSchema.safeParse(value).success;

describe('fixed lists and limits', () => {
  it('know the four statuses of a contract', () => {
    expect(CONTRACT_STATUSES).toEqual(['setup', 'active', 'paused', 'cancelled']);
  });

  it('use the states of a price list version for the versions of a contract', () => {
    expect(CONTRACT_VERSION_STATES).toEqual(PRICE_LIST_STATUSES);
  });

  it('bound the day against typing errors and the kitchen stations at 99', () => {
    expect(CONTRACT_MIN_VALID_FROM).toBe('2020-01-01');
    expect(CONTRACT_MAX_VALID_FROM).toBe('2099-12-31');
    expect(CONTRACT_MAX_KITCHEN_STATIONS).toBe(99);
  });
});

describe('ContractTermsSchema', () => {
  it('accepts a version with booked, free and unbooked modules', () => {
    expect(ContractTermsSchema.parse(TERMS)).toEqual(TERMS);
  });

  it('accepts a version with the base alone and without a minimum', () => {
    expect(ContractTermsSchema.parse(ONLY_BASE)).toEqual(ONLY_BASE);
  });

  // Der Kern der Entscheidung: nicht gebucht und gebucht für 0 Euro bleiben zweierlei.
  it.each(PRICE_LIST_MODULES.filter((module) => module !== 'base'))(
    'tells %s not booked from booked for free',
    (module) => {
      // Ohne Mindestbetrag und ohne weitere Station, damit jedes Modul für sich wegfallen darf.
      const plain = {
        ...TERMS,
        minimum_cents: null,
        modules: { ...MODULES, kitchen_station: null },
      };
      const set = (value: unknown) => ({
        ...plain,
        modules: { ...plain.modules, [module]: value },
      });
      const free = module === 'kitchen_station' ? { price_cents: 0, count: 1 } : { price_cents: 0 };
      const notBooked = ContractTermsSchema.parse(set(null));
      const bookedFree = ContractTermsSchema.parse(set(free));
      expect(notBooked.modules[module]).toBeNull();
      expect(bookedFree.modules[module]).toEqual(free);
    },
  );

  it('always books the base, also for free', () => {
    expect(accepts(withModule('base', { price_cents: 0 }))).toBe(true);
    expect(accepts(withModule('base', null))).toBe(false);
  });

  // Ein weggelassenes Modul wäre zweideutig: nicht gebucht oder vergessen?
  it.each(PRICE_LIST_MODULES)('requires the key %s, also when it is not booked', (module) => {
    expect(accepts({ ...TERMS, modules: without(MODULES, module) })).toBe(false);
  });

  it.each([
    ['an unknown module', withModule('erfundenes_modul', { price_cents: 1111 })],
    ['a module without a price', withModule('driver', {})],
    ['a module with a count', withModule('driver', { price_cents: 1111, count: 1 })],
    ['a module with another field', withModule('website', { price_cents: 1111, note: 'x' })],
    ['a module price that is null', withModule('driver', { price_cents: null })],
    ['a module given as a bare number', withModule('driver', 1111)],
    ['a missing minimum', without(TERMS, 'minimum_cents')],
    ['a missing status', without(TERMS, 'status')],
    ['an additional field', { ...TERMS, note: 'erfunden' }],
    ['the customer inside the terms', { ...TERMS, tenant_id: CUSTOMER }],
    ['the number inside the terms', { ...TERMS, version_no: 1 }],
  ])('rejects %s', (_label, value) => {
    expect(accepts(value)).toBe(false);
  });

  describe('further kitchen stations', () => {
    const station = (value: unknown) => withModule('kitchen_station', value);

    it('exist only together with the kitchen manager', () => {
      const stationOnly = { ...MODULES, kitchen: null };
      expect(accepts(station({ price_cents: 3333, count: 1 }))).toBe(true);
      expect(accepts({ ...TERMS, modules: stationOnly })).toBe(false);
    });

    it('are priced per station and need a count from 1 to 99', () => {
      for (const count of [1, 99])
        expect(accepts(station({ price_cents: 3333, count }))).toBe(true);
      for (const count of [0, -1, 100, 1.5, '2', null]) {
        expect(accepts(station({ price_cents: 3333, count }))).toBe(false);
      }
      expect(accepts(station({ price_cents: 3333 }))).toBe(false);
    });
  });

  describe('the minimum', () => {
    const withAi = (phone: unknown, whatsapp: unknown, minimum: unknown) => ({
      ...TERMS,
      minimum_cents: minimum,
      modules: { ...MODULES, phone_ai: phone, whatsapp },
    });
    const booked = { price_cents: 5555 };

    it('is allowed with the phone AI, with WhatsApp or with both', () => {
      expect(accepts(withAi(booked, null, 9999))).toBe(true);
      expect(accepts(withAi(null, booked, 9999))).toBe(true);
      expect(accepts(withAi(booked, booked, 9999))).toBe(true);
    });

    it('is refused without either of them, but null is always allowed', () => {
      expect(accepts(withAi(null, null, 9999))).toBe(false);
      expect(accepts(withAi(null, null, null))).toBe(true);
    });

    // Ein Mindestbetrag von 0 hieße dasselbe wie keiner; erlaubt sind 1 Cent bis zur Obergrenze oder null.
    it.each([
      [1, true],
      [PRICE_LIST_MAX_CENTS, true],
      [0, false],
      [-1, false],
      [PRICE_LIST_MAX_CENTS + 1, false],
      [99.5, false],
      ['9999', false],
    ])('decides %j as %s', (minimum, accepted) => {
      expect(accepts(withAi(booked, null, minimum))).toBe(accepted);
    });
  });

  describe('amounts and the rate', () => {
    it.each([
      ['the lowest values', 0, 0],
      ['the highest values', PRICE_LIST_MAX_COMMISSION_BP, PRICE_LIST_MAX_CENTS],
    ])('accept %s', (_label, rate, cents) => {
      const terms = {
        ...withModule('base', { price_cents: cents }),
        commission_rate_bp: rate,
        setup_fee_cents: cents,
      };
      expect(ContractTermsSchema.parse(terms)).toEqual(terms);
    });

    it.each([
      ['a price with a fraction of a cent', withModule('base', { price_cents: 11.11 })],
      ['a negative price', withModule('kitchen', { price_cents: -1 })],
      ['a price above the limit', withModule('website', { price_cents: PRICE_LIST_MAX_CENTS + 1 })],
      ['a price as text', withModule('base', { price_cents: '1111' })],
      [
        'a station price with a fraction',
        withModule('kitchen_station', { price_cents: 0.5, count: 1 }),
      ],
      ['a setup fee with a fraction of a cent', { ...TERMS, setup_fee_cents: 0.5 }],
      ['a negative setup fee', { ...TERMS, setup_fee_cents: -1 }],
      ['a setup fee above the limit', { ...TERMS, setup_fee_cents: PRICE_LIST_MAX_CENTS + 1 }],
      ['a rate with a fraction', { ...TERMS, commission_rate_bp: 1.23 }],
      ['a negative rate', { ...TERMS, commission_rate_bp: -1 }],
      [
        'a rate above 100 percent',
        { ...TERMS, commission_rate_bp: PRICE_LIST_MAX_COMMISSION_BP + 1 },
      ],
      ['a rate as text', { ...TERMS, commission_rate_bp: '123' }],
    ])('reject %s', (_label, value) => {
      expect(accepts(value)).toBe(false);
    });
  });

  describe('the status', () => {
    it.each(['setup', 'active', 'paused', 'cancelled'])('accepts %s', (status) => {
      expect(accepts({ ...TERMS, status })).toBe(true);
    });

    it.each(['draft', 'Active', '', null])('rejects %j', (status) => {
      expect(accepts({ ...TERMS, status })).toBe(false);
    });
  });

  // Anders als bei der Preisliste darf „gültig ab“ in der Vergangenheit liegen; nur Tippfehler fallen heraus.
  it.each([
    ['2020-01-01', true],
    ['2019-12-31', false],
    ['2099-12-31', true],
    ['2100-01-01', false],
    ['2021-03-01', true],
  ])('decides the day %s in a version as %s', (validFrom, accepted) => {
    expect(accepts({ ...TERMS, valid_from: validFrom })).toBe(accepted);
  });
});

describe('ContractDateSchema', () => {
  it.each(['2020-01-01', '2020-01-02', '2024-02-29', '2099-12-30', '2099-12-31'])(
    'accepts %s',
    (date) => {
      expect(ContractDateSchema.parse(date)).toBe(date);
    },
  );

  it.each([
    '2019-12-31',
    '2100-01-01',
    '0001-01-01',
    '2027-02-29',
    '2026-02-30',
    '2026-13-01',
    '22.12.2026',
    '2026-12-22T00:00:00Z',
    '',
  ])('rejects %j', (date) => {
    expect(ContractDateSchema.safeParse(date).success).toBe(false);
  });
});

describe('ContractVersionNoSchema', () => {
  it.each([1, 2, 2_147_483_647])('accepts %d', (value) => {
    expect(ContractVersionNoSchema.parse(value)).toBe(value);
  });

  it.each([0, -1, 2_147_483_648, 1.5, '1', null])('rejects %j', (value) => {
    expect(ContractVersionNoSchema.safeParse(value).success).toBe(false);
  });
});

describe('stored versions and their state', () => {
  it('a stored version carries number, creation time and terms', () => {
    expect(StoredContractVersionSchema.parse(STORED)).toEqual(STORED);
  });

  it.each([
    ['a creation time with an offset', { ...STORED, created_at: '2026-12-22T10:00:00+01:00' }],
    ['a number of 0', { ...STORED, version_no: 0 }],
    ['terms the schema refuses', { ...STORED, terms: withModule('base', null) }],
    ['the customer next to the version', { ...STORED, tenant_id: CUSTOMER }],
    ['a state on a stored version', VERSION],
  ])('a stored version refuses %s', (_label, value) => {
    expect(StoredContractVersionSchema.safeParse(value).success).toBe(false);
  });

  it.each(['superseded', 'past', 'current', 'upcoming'])(
    'a version knows the state %s',
    (state) => {
      expect(ContractVersionSchema.parse({ ...STORED, state })).toEqual({ ...STORED, state });
    },
  );

  // Das Feld heißt `state`, damit es niemand mit dem Status des Vertrags verwechselt.
  it.each([
    ['an unknown state', { ...STORED, state: 'draft' }],
    ['a status of the contract as state', { ...STORED, state: 'active' }],
    ['the state under the name status', { ...STORED, status: 'current' }],
    ['no state', STORED],
  ])('a version refuses %s', (_label, value) => {
    expect(ContractVersionSchema.safeParse(value).success).toBe(false);
  });
});

describe('answers and the body of a new version', () => {
  const RESPONSE = {
    tenant_id: CUSTOMER,
    today: '2026-12-22',
    contract_start: '2026-12-22',
    latest_version_no: 1,
    versions: [VERSION],
  };

  it('the reading carries customer, today, start, latest number and versions', () => {
    expect(OperatorContractResponseSchema.parse(RESPONSE)).toEqual(RESPONSE);
  });

  it('the reading of a customer without a contract names no start and no number', () => {
    const empty = { ...RESPONSE, contract_start: null, latest_version_no: null, versions: [] };
    expect(OperatorContractResponseSchema.parse(empty)).toEqual(empty);
  });

  it.each([
    ['no today', without(RESPONSE, 'today')],
    ['no start', without(RESPONSE, 'contract_start')],
    ['no latest number', without(RESPONSE, 'latest_version_no')],
    ['a start that is no day', { ...RESPONSE, contract_start: '22.12.2026' }],
    ['a customer that is no uuid', { ...RESPONSE, tenant_id: 'pizzeria-erfunden' }],
    ['an additional field', { ...RESPONSE, status: 'active' }],
  ])('the reading refuses %s', (_label, value) => {
    expect(OperatorContractResponseSchema.safeParse(value).success).toBe(false);
  });

  const BODY = { tenant_id: CUSTOMER, expected_version_no: 1, terms: TERMS };

  it('the body names customer, expected number or null, and terms', () => {
    expect(OperatorAppendContractBodySchema.parse(BODY)).toEqual(BODY);
    const first = { ...BODY, expected_version_no: null };
    expect(OperatorAppendContractBodySchema.parse(first)).toEqual(first);
  });

  // Nur eine Kündigung nimmt spätere Fassungen mit; `false` gäbe es sonst neben dem Weglassen als zweites Nein.
  it('the body may ask to cancel later versions as well, only when it cancels', () => {
    const cancelling = { ...BODY, terms: { ...TERMS, status: 'cancelled' }, cancel_later: true };
    expect(OperatorAppendContractBodySchema.parse(cancelling)).toEqual(cancelling);
    for (const refused of [
      { ...cancelling, terms: { ...TERMS, status: 'active' } },
      { ...cancelling, terms: { ...TERMS, status: 'paused' } },
      { ...cancelling, cancel_later: false },
      { ...cancelling, cancel_later: null },
    ]) {
      expect(OperatorAppendContractBodySchema.safeParse(refused).success).toBe(false);
    }
  });

  it.each([
    ['no expected number', without(BODY, 'expected_version_no')],
    ['an expected number as text', { ...BODY, expected_version_no: '1' }],
    ['an expected number of 0', { ...BODY, expected_version_no: 0 }],
    ['an expected number beyond the column', { ...BODY, expected_version_no: 2_147_483_648 }],
    ['no customer', without(BODY, 'tenant_id')],
    ['a customer that is no uuid', { ...BODY, tenant_id: 'pizzeria-erfunden' }],
    ['terms the schema refuses', { ...BODY, terms: withModule('base', null) }],
    ['an account next to the terms', { ...BODY, account_id: CUSTOMER }],
  ])('the body refuses %s', (_label, value) => {
    expect(OperatorAppendContractBodySchema.safeParse(value).success).toBe(false);
  });

  it('the answer to a new version carries customer and number, never terms', () => {
    const answer = { tenant_id: CUSTOMER, version_no: 2 };
    expect(OperatorContractAppendedResponseSchema.parse(answer)).toEqual(answer);
    expect(
      OperatorContractAppendedResponseSchema.safeParse({ ...answer, terms: TERMS }).success,
    ).toBe(false);
    expect(
      OperatorContractAppendedResponseSchema.safeParse({ ...answer, status: 'active' }).success,
    ).toBe(false);
  });
});

// Ablehnungsgründe des Anfügens: eine Liste für Server, App und Tests. Ein unbekannter Kunde ist 404 wie jeder unbekannte
// Weg und steht deshalb nicht darin; kein Grund nennt ein Feld oder einen Betrag.
describe('reasons for refusing a new version', () => {
  it('are exactly a bad request, another customer, a stale number and versions after a cancellation', () => {
    expect(OPERATOR_CONTRACT_ERRORS).toEqual([
      'bad_request',
      'customer_mismatch',
      'version_conflict',
      'later_versions',
    ]);
    for (const error of OPERATOR_CONTRACT_ERRORS) {
      expect(OperatorContractErrorSchema.parse({ error })).toEqual({ error });
    }
  });

  it.each([
    ['an unknown reason', { error: 'valid_from_in_past' }],
    ['not found', { error: 'not_found' }],
    ['no reason', {}],
    ['a field name next to the reason', { error: 'bad_request', field: 'minimum_cents' }],
  ])('refuse %s', (_label, value) => {
    expect(OperatorContractErrorSchema.safeParse(value).success).toBe(false);
  });
});

// Die Betreiber-App holt die Formen über einen schmalen Unter-Export, nicht über den ganzen Paket-Eingang.
describe('narrow entry for the operator app', () => {
  it('is listed in the package under its own name and points to this file', () => {
    const manifest = z
      .object({ exports: z.record(z.string(), z.string()) })
      .parse(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')));
    expect(manifest.exports['./operator-contract']).toBe('./src/operator-contract.ts');
  });

  it('imports nothing but Zod, the money schema and the price list', () => {
    const source = readFileSync(new URL('../src/operator-contract.ts', import.meta.url), 'utf8');
    const imported = [...source.matchAll(/from '([^']+)'/g)].map((match) => match[1]);
    expect(imported).toContain('zod');
    for (const path of imported) {
      expect(['zod', './money.js', './operator-price-list.js']).toContain(path);
    }
  });

  it('offers the same schemas as the package entry', () => {
    expect(entry.ContractTermsSchema).toBe(ContractTermsSchema);
    expect(entry.StoredContractVersionSchema).toBe(StoredContractVersionSchema);
    expect(entry.OperatorContractResponseSchema).toBe(OperatorContractResponseSchema);
    expect(entry.OperatorAppendContractBodySchema).toBe(OperatorAppendContractBodySchema);
    expect(entry.OperatorContractAppendedResponseSchema).toBe(
      OperatorContractAppendedResponseSchema,
    );
    expect(entry.OperatorContractErrorSchema).toBe(OperatorContractErrorSchema);
    expect(entry.OPERATOR_CONTRACT_ERRORS).toBe(OPERATOR_CONTRACT_ERRORS);
  });
});
