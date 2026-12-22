import { pgError } from '@fluvo/db';
import * as schemas from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTRACT_MODULE_COLUMNS,
  CONTRACT_TABLE,
  contractTerms,
  insertContractRow,
  type LooseTerms,
} from './helpers/contract.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { asCustomer, newCustomer } from './helpers/operator-customers.js';

// Schema und Tabelle des Vertrags kennen dieselben Grenzen und Regeln (ADR 0069, Nachtrag 2026-12-22). Verglichen wird
// das Verhalten: Dieselbe Fassung geht durch beide Prüfungen, und beide müssen gleich entscheiden. Liefen sie
// auseinander, käme eine Eingabe durch das eine und scheiterte am anderen als unerwarteter Fehler. Beträge sind erfunden.

const MAX_CENTS = 10_000_000;
const MAX_RATE = 10_000;
const MODULES = contractTerms().modules;

describe('contract versions in schema and database', () => {
  let migrator: DbClient;
  let operator: DbClient;
  let customer: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
    customer = await newCustomer(migrator);
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  // Erst im Test gelesen: Fehlt das Schema, scheitert jeder Fall einzeln statt die ganze Datei.
  const schemaAccepts = (terms: LooseTerms): boolean =>
    schemas.ContractTermsSchema.safeParse(terms).success;

  // Schreibt und verwirft; `false` nur, wenn ein CHECK oder NOT NULL ablehnt, sonst fällt der Fehler auf.
  async function databaseAccepts(terms: LooseTerms, versionNo = 1): Promise<boolean> {
    const undone = new Error('undone on purpose');
    try {
      await asCustomer(operator, customer, async () => {
        await insertContractRow(operator, customer, versionNo, terms);
        throw undone;
      });
    } catch (error) {
      if (error === undone) return true;
      const { code } = pgError(error);
      if (code === '23514' || code === '23502') return false;
      throw error;
    }
    throw new Error('unreachable: the transaction is always undone');
  }

  async function expectBoth(terms: LooseTerms, accepted: boolean): Promise<void> {
    expect({
      schema: schemaAccepts(terms),
      database: await databaseAccepts(terms),
    }).toEqual({ schema: accepted, database: accepted });
  }

  const withModule = (module: string, value: unknown): LooseTerms => ({
    ...contractTerms(),
    modules: { ...MODULES, [module]: value },
  });

  it('name the same modules, each with its own price column', async () => {
    const columns = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = $1 and column_name like '%\\_price\\_cents'`,
      [CONTRACT_TABLE],
    );
    expect(columns.rows.map((row) => row.column_name).sort()).toEqual(
      Object.values(CONTRACT_MODULE_COLUMNS).sort(),
    );
    expect(Object.keys(CONTRACT_MODULE_COLUMNS).sort()).toEqual(
      [...schemas.PRICE_LIST_MODULES].sort(),
    );
  });

  it('accept the full example and a version with the base alone', async () => {
    await expectBoth(contractTerms(), true);
    await expectBoth(
      {
        ...contractTerms(),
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
      true,
    );
  });

  it('refuse a version without the base', async () => {
    await expectBoth(withModule('base', null), false);
  });

  it.each(Object.keys(CONTRACT_MODULE_COLUMNS))(
    'end the price of %s at the same limit',
    async (module) => {
      const priced = (cents: number) =>
        withModule(
          module,
          module === 'kitchen_station' ? { price_cents: cents, count: 1 } : { price_cents: cents },
        );
      await expectBoth(priced(0), true);
      await expectBoth(priced(MAX_CENTS), true);
      await expectBoth(priced(MAX_CENTS + 1), false);
      await expectBoth(priced(-1), false);
    },
  );

  it.each([
    [0, true],
    [MAX_CENTS, true],
    [MAX_CENTS + 1, false],
    [-1, false],
  ])('decide alike about the setup fee %d', async (fee, accepted) => {
    await expectBoth({ ...contractTerms(), setup_fee_cents: fee }, accepted);
  });

  it.each([
    [0, true],
    [MAX_RATE, true],
    [MAX_RATE + 1, false],
    [-1, false],
  ])('decide alike about the rate %d', async (rate, accepted) => {
    await expectBoth({ ...contractTerms(), commission_rate_bp: rate }, accepted);
  });

  it.each([
    [1, true],
    [MAX_CENTS, true],
    [0, false],
    [MAX_CENTS + 1, false],
    [-1, false],
  ])('decide alike about the minimum %d', async (minimum, accepted) => {
    await expectBoth({ ...contractTerms(), minimum_cents: minimum }, accepted);
  });

  it('allow a minimum only with phone AI or WhatsApp', async () => {
    const booked = { price_cents: 5555 };
    const ai = (
      phone: typeof booked | null,
      whatsapp: typeof booked | null,
      minimum: number | null,
    ): LooseTerms => ({
      ...contractTerms(),
      minimum_cents: minimum,
      modules: { ...MODULES, phone_ai: phone, whatsapp },
    });
    await expectBoth(ai(booked, null, 9999), true);
    await expectBoth(ai(null, booked, 9999), true);
    await expectBoth(ai(null, null, 9999), false);
    await expectBoth(ai(null, null, null), true);
  });

  it('allow further kitchen stations only with the kitchen manager', async () => {
    await expectBoth({ ...contractTerms(), modules: { ...MODULES, kitchen: null } }, false);
    await expectBoth(
      { ...contractTerms(), modules: { ...MODULES, kitchen: null, kitchen_station: null } },
      true,
    );
  });

  it.each([
    [1, true],
    [99, true],
    [0, false],
    [100, false],
  ])('decide alike about %d kitchen stations', async (count, accepted) => {
    await expectBoth(withModule('kitchen_station', { price_cents: 3333, count }), accepted);
  });

  // Der Preis gilt je Station: ohne Anzahl kein Preis und umgekehrt. Das Schema kennt beides nur zusammen.
  it.each([
    ['a count without a price', null, 2],
    ['a price without a count', 3333, null],
  ])('refuse %s in the database', async (_label, price, count) => {
    const error: unknown = await asCustomer(operator, customer, () =>
      operator.query(
        `insert into ${CONTRACT_TABLE}
           (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, base_price_cents,
            kitchen_price_cents, kitchen_station_price_cents, kitchen_station_count)
         values ($1, 1, '2026-12-01', 'active', 123, 7777, 1111, 2222, $2, $3)`,
        [customer, price, count],
      ),
    ).then(
      () => undefined,
      (failure: unknown) => failure,
    );
    expect(pgError(error).code).toBe('23514');
  });

  it.each([
    ['2020-01-01', true],
    ['2019-12-31', false],
    ['2099-12-31', true],
    ['2100-01-01', false],
  ])('decide alike about the day %s', async (validFrom, accepted) => {
    await expectBoth({ ...contractTerms(), valid_from: validFrom }, accepted);
  });

  it.each([
    ['setup', true],
    ['active', true],
    ['paused', true],
    ['cancelled', true],
    ['draft', false],
    ['', false],
  ])('decide alike about the status %j', async (status, accepted) => {
    await expectBoth({ ...contractTerms(), status }, accepted);
  });

  it.each([
    [1, true],
    [2_147_483_647, true],
    [0, false],
    [-1, false],
  ])('decide alike about the number %d', async (versionNo, accepted) => {
    expect(schemas.ContractVersionNoSchema.safeParse(versionNo).success).toBe(accepted);
    expect(await databaseAccepts(contractTerms(), versionNo)).toBe(accepted);
  });
});
