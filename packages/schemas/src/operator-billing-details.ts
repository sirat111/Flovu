import { z } from 'zod';
import { MAX_CONTACT_NAME_LENGTH, MAX_CONTACT_PHONE_LENGTH } from './create-order.js';
import {
  MAX_ADDRESS_POSTAL_CODE_LENGTH,
  MAX_CITY_DISTRICT_LENGTH,
  MAX_STREET_LENGTH,
} from './delivery-address.js';
import { singleLineText } from './street.js';

// Rechnungsdaten eines Kunden im Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-16). Pflicht ist nur der Firmenname;
// eine leere Angabe ist `null`, nie leerer Text. Steuernummer, USt-ID und E-Mail werden über Länge und Zeichen hinaus
// nicht geprüft. Dieselben Felder und Längen stehen als CHECK auf `operator_billing_details`, verglichen in
// packages/db/test/operator-billing-details-schema.db.test.ts. Das Schema ist strenger: Unsichtbare Zeichen (Format- und
// Füllzeichen) lehnt nur es ab, der CHECK nur Steuerzeichen und Leeres.

export const OPERATOR_BILLING_DETAIL_FIELDS = [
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
export const OperatorBillingDetailFieldSchema = z.enum(OPERATOR_BILLING_DETAIL_FIELDS);
type OperatorBillingDetailField = z.infer<typeof OperatorBillingDetailFieldSchema>;

export const OPERATOR_BILLING_DETAIL_MAX_LENGTHS = {
  company_name: 200,
  // Mit Hausnummer.
  street: MAX_STREET_LENGTH,
  postal_code: MAX_ADDRESS_POSTAL_CODE_LENGTH,
  city: MAX_CITY_DISTRICT_LENGTH,
  country: 2,
  tax_number: 50,
  vat_id: 50,
  contact_name: MAX_CONTACT_NAME_LENGTH,
  contact_email: 254,
  contact_phone: MAX_CONTACT_PHONE_LENGTH,
} as const satisfies Record<OperatorBillingDetailField, number>;

const text = (field: OperatorBillingDetailField) =>
  singleLineText(OPERATOR_BILLING_DETAIL_MAX_LENGTHS[field]);

// Alle Felder sind Pflicht im Auftrag, auch leere: Ein weggelassenes ließe offen, ob es unverändert oder leer sein soll.
export const OperatorBillingDetailsSchema = z
  .object({
    company_name: text('company_name'),
    street: text('street').nullable(),
    postal_code: text('postal_code').nullable(),
    city: text('city').nullable(),
    // ISO 3166-1, zwei Großbuchstaben.
    country: z
      .string()
      .regex(/^[A-Z]{2}$/)
      .nullable(),
    tax_number: text('tax_number').nullable(),
    vat_id: text('vat_id').nullable(),
    contact_name: text('contact_name').nullable(),
    contact_email: text('contact_email').nullable(),
    contact_phone: text('contact_phone').nullable(),
  })
  .strict();
export type OperatorBillingDetails = z.infer<typeof OperatorBillingDetailsSchema>;

// Stand-Zähler einer Zeile, in der Datenbank ein `integer`. Die Obergrenze gehört hierher: Ein größerer Wert scheiterte
// sonst erst in der Abfrage als unerwarteter Fehler.
const MAX_VERSION = 2_147_483_647;
export const OperatorBillingDetailsVersionSchema = z.number().int().positive().max(MAX_VERSION);

// Speichern. `tenant_id` ist die Kennung des geladenen Kunden und muss zum Pfad passen, `expected_version` der geladene
// Stand, `null` beim ersten Anlegen.
export const OperatorSaveBillingDetailsBodySchema = z
  .object({
    tenant_id: z.uuid(),
    expected_version: OperatorBillingDetailsVersionSchema.nullable(),
    details: OperatorBillingDetailsSchema,
  })
  .strict();

// Ein bekannter Kunde ohne Daten ist ausdrücklich `empty`.
export const OperatorBillingDetailsResponseSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('empty'), tenant_id: z.uuid() }).strict(),
  z
    .object({
      state: z.literal('saved'),
      tenant_id: z.uuid(),
      version: OperatorBillingDetailsVersionSchema,
      details: OperatorBillingDetailsSchema,
    })
    .strict(),
]);
export type OperatorBillingDetailsResponse = z.infer<typeof OperatorBillingDetailsResponseSchema>;

// Antwort auf das Speichern: der neue Stand, nie ein Inhalt.
export const OperatorBillingDetailsSavedResponseSchema = z
  .object({ tenant_id: z.uuid(), version: OperatorBillingDetailsVersionSchema })
  .strict();
export type OperatorBillingDetailsSavedResponse = z.infer<
  typeof OperatorBillingDetailsSavedResponseSchema
>;
