import { randomUUID } from 'node:crypto';
import { createTenant } from '@fluvo/db/maintenance';
import type { Client } from 'pg';

// Gemeinsame Stützen der Tests zu den Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16). Die Feldliste steht hier
// bewusst noch einmal wörtlich: Sie ist die Entscheidung, an der Schema, Spalten und Protokoll gemessen werden. Alle
// Angaben sind erfunden. Nicht in `index.ts`: Sie gehören nur zu den Tests von packages/db.

export const BILLING_FIELDS = [
  'company_name',
  'street',
  'postal_code',
  'city',
  'country',
  'tax_number',
  'vat_id',
  'contact_name',
  'contact_email',
  'contact_phone',
] as const;
export type BillingField = (typeof BILLING_FIELDS)[number];
export type BillingDetails = Record<BillingField, string | null>;
// Wie das Schema sie verlangt: Nur der Firmenname ist Pflicht.
export type CompleteBillingDetails = Omit<BillingDetails, 'company_name'> & {
  readonly company_name: string;
};

const CREATED = new Date('2026-12-01T09:00:00.000Z');

export function billingDetails(
  overrides: Partial<CompleteBillingDetails> = {},
): CompleteBillingDetails {
  return {
    company_name: 'Muster Gastro (erfunden)',
    street: 'Musterweg 1 a',
    postal_code: '00000',
    city: 'Musterstadt (erfunden)',
    country: 'DE',
    tax_number: '00/000/00000',
    vat_id: 'DE000000000',
    contact_name: 'Erika Beispiel (erfunden)',
    contact_email: 'rechnung@example.invalid',
    contact_phone: '+49 30 23125 001',
    ...overrides,
  };
}

// Nur der Firmenname, alles andere nicht gesetzt.
export const onlyCompany = (company: string): CompleteBillingDetails => ({
  company_name: company,
  street: null,
  postal_code: null,
  city: null,
  country: null,
  tax_number: null,
  vat_id: null,
  contact_name: null,
  contact_email: null,
  contact_phone: null,
});

// Ein Restaurant samt seiner Zeile im Verzeichnis, also ein bekannter Kunde.
export async function newCustomer(migrator: Client): Promise<string> {
  const result = await createTenant(
    migrator,
    randomUUID(),
    {
      name: `Test-Pizzeria Rechnungsdaten ${randomUUID().slice(0, 8)} (erfunden)`,
      timezone: 'Europe/Berlin',
      business_day_cutoff: '05:00',
      transfer_phone: '+49 30 23125 911',
    },
    { now: () => CREATED, newId: () => randomUUID() },
  );
  if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
  return result.tenantId;
}

// Setzt den Kunden nur für diese Transaktion, wie es die Schreibfunktion tut. Für Tests, die allein die Datenbank
// prüfen; `undefined` lässt ihn ungesetzt.
export async function asCustomer<T>(
  client: Client,
  customerId: string | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query('begin');
  try {
    if (customerId !== undefined) {
      await client.query(`select set_config('app.operator_customer_id', $1, true)`, [customerId]);
    }
    const result = await fn();
    await client.query('commit');
    return result;
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

const INSERT = `insert into operator_billing_details
    (tenant_id, company_name, street, postal_code, city, country, tax_number, vat_id, contact_name, contact_email, contact_phone)
  values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`;

export const insertBilling = (client: Client, tenantId: string, details: BillingDetails) =>
  client.query(INSERT, [tenantId, ...BILLING_FIELDS.map((field) => details[field])]);

export type StoredBilling = BillingDetails & {
  readonly tenant_id: string;
  readonly version: number;
  readonly created_at: Date;
  readonly row_version: string;
};

// Die Zeilen samt Zeilenversion: Jedes Schreiben, auch mit denselben Werten, gäbe ihnen eine neue.
export async function storedBilling(
  client: Client,
  tenantIds: readonly string[],
): Promise<StoredBilling[]> {
  const result = await client.query<StoredBilling>(
    `select *, xmin::text as row_version from operator_billing_details
      where tenant_id = any($1::uuid[]) order by array_position($1::uuid[], tenant_id)`,
    [tenantIds],
  );
  return result.rows;
}
