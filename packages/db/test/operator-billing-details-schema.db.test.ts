import { pgError } from '@fluvo/db';
import * as schemas from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  asCustomer,
  BILLING_FIELDS,
  type BillingDetails,
  billingDetails,
  type BillingField,
  insertBilling,
  newCustomer,
} from './helpers/billing-details.js';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Schema und Datenbank nennen dieselben Felder und dieselben Regeln (ADR 0069, Nachtrag 2026-12-16). Verglichen wird das
// Verhalten: Derselbe Wert geht durch beide Prüfungen, und beide müssen gleich entscheiden. Liefen sie auseinander, käme
// eine Eingabe durch die eine und scheiterte an der anderen als unerwarteter Fehler. Werte sind erfunden.

const LengthsSchema = z.record(z.enum(BILLING_FIELDS), z.number().int().positive());

// Erst im Test gelesen: Fehlt ein Export, scheitert jeder Fall einzeln statt die ganze Datei.
const maxLengths = () => LengthsSchema.parse(schemas.OPERATOR_BILLING_DETAIL_MAX_LENGTHS);
const textFields = BILLING_FIELDS.filter((field) => field !== 'country');

describe('billing details in schema and database', () => {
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

  const byField = (field: BillingField, value: string | null): BillingDetails => ({
    ...billingDetails(),
    [field]: value,
  });

  const schemaAccepts = (details: BillingDetails): boolean =>
    schemas.OperatorBillingDetailsSchema.safeParse(details).success;

  // Schreibt und verwirft; `false` nur, wenn ein CHECK oder NOT NULL ablehnt, sonst fällt der Fehler auf.
  async function databaseAccepts(details: BillingDetails): Promise<boolean> {
    const undone = new Error('undone on purpose');
    try {
      await asCustomer(operator, customer, async () => {
        await insertBilling(operator, customer, details);
        throw undone;
      });
    } catch (error) {
      if (error === undone) return true;
      const code = z.object({ code: z.string() }).safeParse(error).data?.code;
      if (code === '23514' || code === '23502') return false;
      throw error;
    }
    throw new Error('unreachable: the transaction is always undone');
  }

  async function expectBoth(details: BillingDetails, accepted: boolean): Promise<void> {
    expect({
      schema: schemaAccepts(details),
      database: await databaseAccepts(details),
    }).toEqual({ schema: accepted, database: accepted });
  }

  it('name the same fields', async () => {
    const columns = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'operator_billing_details'
          and column_name not in ('tenant_id', 'version', 'created_at')`,
    );
    const sorted = [...BILLING_FIELDS].sort();
    expect(columns.rows.map((row) => row.column_name).sort()).toEqual(sorted);
    expect([...schemas.OPERATOR_BILLING_DETAIL_FIELDS].sort()).toEqual(sorted);
    expect(Object.keys(maxLengths()).sort()).toEqual(sorted);
    expect(Object.keys(schemas.OperatorBillingDetailsSchema.shape).sort()).toEqual(sorted);
  });

  it('accept the full example', async () => {
    await expectBoth(billingDetails(), true);
  });

  it.each(textFields)('end %s at the same length', async (field) => {
    const max = maxLengths()[field];
    await expectBoth(byField(field, 'x'.repeat(max)), true);
    await expectBoth(byField(field, 'x'.repeat(max + 1)), false);
  });

  // Umlaute zählen als ein Zeichen, nicht als zwei Bytes.
  it.each(textFields)('count characters, not bytes, in %s', async (field) => {
    await expectBoth(byField(field, 'ü'.repeat(maxLengths()[field])), true);
  });

  it.each(BILLING_FIELDS)('treat a missing %s alike', async (field) => {
    await expectBoth(byField(field, null), field !== 'company_name');
  });

  it.each(BILLING_FIELDS)('refuse an empty or blank %s', async (field) => {
    await expectBoth(byField(field, ''), false);
    await expectBoth(byField(field, '  '), false);
  });

  // NUL fehlt: PostgreSQL nimmt es in Text nie an.
  it.each(BILLING_FIELDS)('refuse control characters in %s', async (field) => {
    for (const char of ['\u0001', '\t', '\n', '\r', '\u001f', '\u007f', '\u0085', '\u009f']) {
      await expectBoth(byField(field, field === 'country' ? `D${char}` : `a${char}b`), false);
    }
  });

  it.each([
    ['DE', true],
    ['AT', true],
    ['CH', true],
    ['de', false],
    ['D', false],
    ['DEU', false],
    ['D1', false],
    ['ÄÖ', false],
  ])('decide alike about the country %s', async (country, accepted) => {
    await expectBoth(byField('country', country), accepted);
  });

  // Der Stand zählt ab 1, wie im Schema; der Betreiber darf die Spalte ändern, also hält die Datenbank die Untergrenze.
  it.each([
    [1, true],
    [0, false],
    [-1, false],
  ])('decide alike about the version %d', async (version, accepted) => {
    expect(schemas.OperatorBillingDetailsVersionSchema.safeParse(version).success).toBe(accepted);
    const undone = new Error('undone on purpose');
    const error: unknown = await asCustomer(operator, customer, async () => {
      await insertBilling(operator, customer, billingDetails());
      await operator.query(
        'update operator_billing_details set version = $1 where tenant_id = $2',
        [version, customer],
      );
      throw undone;
    }).catch((failure: unknown) => failure);
    if (accepted) expect(error).toBe(undone);
    else {
      expect(pgError(error)).toEqual({
        code: '23514',
        constraint: 'operator_billing_details_version_ck',
      });
    }
  });

  // Über Länge und Zeichen hinaus wird nichts geprüft (ADR 0069, Nachtrag 2026-12-16).
  it.each<[BillingField, string]>([
    ['tax_number', 'keine Nummer (erfunden)'],
    ['vat_id', 'XX 1'],
  ])('do not judge the content of %s', async (field, value) => {
    await expectBoth(byField(field, value), true);
  });
});
