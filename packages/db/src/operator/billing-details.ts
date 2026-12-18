import {
  OPERATOR_BILLING_DETAIL_FIELDS,
  type OperatorBillingDetails,
  type OperatorBillingDetailsResponse,
  OperatorBillingDetailsSchema,
  OperatorBillingDetailsVersionSchema,
} from '@fluvo/schemas';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { appendOperatorAudit } from './audit.js';
import type { OperatorTx } from './tx.js';
import { withOperatorCustomer } from './with-operator-customer.js';

// Rechnungsdaten je Kunde (ADR 0069 und 0071, Nachträge 2026-12-16): lesen und mit erwartetem Stand speichern. Welche
// Zeile ein Schreiben trifft, hält die Datenbank an den Kunden der Transaktion gebunden. Die Inhalte gehören in keine
// Logzeile und nie ins Protokoll; dort stehen nur die Namen der geänderten Felder.

// `tenant_id` ist die Kennung der gelesenen Zeile, nicht die angefragte: Wer sie weiterreicht, kann Daten nicht dem
// falschen Kunden zuschreiben.
export type BillingDetailsReading =
  { readonly state: 'unknown_customer' } | OperatorBillingDetailsResponse;

// Ausgangspunkt ist das Verzeichnis der Restaurants: Nur so ist ein Kunde ohne Daten von einem unbekannten zu trennen.
export async function readBillingDetails(
  tx: OperatorTx,
  tenantId: string,
): Promise<BillingDetailsReading> {
  const result = await tx.execute<{ tenant_id: unknown; version: unknown }>(
    sql`select d.tenant_id, b.version, b.company_name, b.street, b.postal_code, b.city, b.country, b.tax_number,
               b.vat_id, b.contact_name, b.contact_email, b.contact_phone
          from tenant_directory d
          left join operator_billing_details b on b.tenant_id = d.tenant_id
         where d.tenant_id = ${tenantId}`,
  );
  const row = result.rows[0];
  if (row === undefined) return { state: 'unknown_customer' };
  const { tenant_id, version, ...details } = row;
  const readId = z.uuid().parse(tenant_id);
  if (version === null) return { state: 'empty', tenant_id: readId };
  return {
    state: 'saved',
    tenant_id: readId,
    version: OperatorBillingDetailsVersionSchema.parse(version),
    details: OperatorBillingDetailsSchema.parse(details),
  };
}

export interface SaveBillingDetailsInput {
  readonly accountId: string;
  readonly tenantId: string;
  // Der geladene Stand; `null`, wenn noch nichts gespeichert war.
  readonly expectedVersion: number | null;
  readonly details: OperatorBillingDetails;
}

export type SaveBillingDetailsResult =
  | { readonly ok: true; readonly version: number }
  | { readonly ok: false; readonly error: 'unknown_customer' | 'conflict' };

const CONFLICT = { ok: false, error: 'conflict' } as const;

// Daten und Protokollzeile entstehen in einer Transaktion. Ein Stand, der nicht passt, ist ein Konflikt, auch bei
// gleichem Inhalt; ohne Unterschied zum aktuellen Stand wird nichts geschrieben.
//
// Der Typ verlangt geprüfte Angaben; geprüft wird trotzdem hier, wie in `appendOperatorAudit`: Die Datenbank nähme
// unsichtbare Zeichen an, an denen danach jedes Lesen scheiterte. Ungültiges ist ein Fehler im aufrufenden Code und wirft,
// bevor etwas geschrieben wird.
export async function saveBillingDetails(
  input: SaveBillingDetailsInput,
): Promise<SaveBillingDetailsResult> {
  const { accountId, tenantId, expectedVersion } = input;
  const details = OperatorBillingDetailsSchema.parse(input.details);
  return withOperatorCustomer(tenantId, async (tx) => {
    const current = await readBillingDetails(tx, tenantId);
    if (current.state === 'unknown_customer') return { ok: false, error: 'unknown_customer' };
    const stored = current.state === 'saved' ? current : null;
    if ((stored?.version ?? null) !== expectedVersion) return CONFLICT;
    const changedFields = OPERATOR_BILLING_DETAIL_FIELDS.filter(
      (field) => details[field] !== (stored?.details[field] ?? null),
    );
    if (stored !== null && changedFields.length === 0) return { ok: true, version: stored.version };
    const version =
      stored === null
        ? await insertDetails(tx, tenantId, details)
        : await updateDetails(tx, tenantId, stored.version, details);
    if (version === null) return CONFLICT;
    await appendOperatorAudit(tx, {
      action: 'operator.billing_details_changed',
      accountId,
      customerTenantId: tenantId,
      changedFields,
      via: 'web',
    });
    return { ok: true, version };
  });
}

const versionOf = (rows: readonly { version: unknown }[]): number | null =>
  rows[0] === undefined ? null : OperatorBillingDetailsVersionSchema.parse(rows[0].version);

// `null`, wenn eine andere Anfrage den Kunden inzwischen angelegt hat. Ersten Stand und Anlagezeit setzt die Datenbank.
async function insertDetails(
  tx: OperatorTx,
  tenantId: string,
  details: OperatorBillingDetails,
): Promise<number | null> {
  const result = await tx.execute<{ version: unknown }>(
    sql`insert into operator_billing_details
          (tenant_id, company_name, street, postal_code, city, country, tax_number, vat_id, contact_name,
           contact_email, contact_phone)
        values (${tenantId}, ${details.company_name}, ${details.street}, ${details.postal_code}, ${details.city},
                ${details.country}, ${details.tax_number}, ${details.vat_id}, ${details.contact_name},
                ${details.contact_email}, ${details.contact_phone})
        on conflict (tenant_id) do nothing
        returning version`,
  );
  return versionOf(result.rows);
}

// `null`, wenn eine andere Anfrage den Stand inzwischen erhöht hat.
async function updateDetails(
  tx: OperatorTx,
  tenantId: string,
  version: number,
  details: OperatorBillingDetails,
): Promise<number | null> {
  const result = await tx.execute<{ version: unknown }>(
    sql`update operator_billing_details
           set company_name = ${details.company_name}, street = ${details.street},
               postal_code = ${details.postal_code}, city = ${details.city}, country = ${details.country},
               tax_number = ${details.tax_number}, vat_id = ${details.vat_id},
               contact_name = ${details.contact_name}, contact_email = ${details.contact_email},
               contact_phone = ${details.contact_phone}, version = version + 1
         where tenant_id = ${tenantId} and version = ${version}
        returning version`,
  );
  return versionOf(result.rows);
}
