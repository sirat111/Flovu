import { describe, expect, it } from 'vitest';
import {
  OperatorBillingDetailsResponseSchema,
  OperatorBillingDetailsSavedResponseSchema,
  OperatorBillingDetailsSchema,
  OperatorSaveBillingDetailsBodySchema,
} from '../src/index.js';

// Rechnungsdaten je Kunde im Betreiber-Bereich (ADR 0069, Nachtrag 2026-12-16): Eingabe zum Speichern und Antworten.
// Pflicht ist nur der Firmenname; leere Angaben sind `null`, nie leerer Text. Dass Längen und Zeichen mit der Datenbank
// übereinstimmen, prüft packages/db. Alle Angaben sind erfunden.

const CUSTOMER = '7e57e57e-0000-4000-8000-0000000000c1';
const DETAILS = {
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
};
const ONLY_COMPANY = {
  company_name: 'Muster Gastro (erfunden)',
  street: null,
  postal_code: null,
  city: null,
  country: null,
  tax_number: null,
  vat_id: null,
  contact_name: null,
  contact_email: null,
  contact_phone: null,
};
const BODY = { tenant_id: CUSTOMER, expected_version: 3, details: DETAILS };
const FIELDS = Object.keys(DETAILS);

describe('OperatorBillingDetailsSchema', () => {
  it('accepts all fields and the company name alone', () => {
    expect(OperatorBillingDetailsSchema.parse(DETAILS)).toEqual(DETAILS);
    expect(OperatorBillingDetailsSchema.parse(ONLY_COMPANY)).toEqual(ONLY_COMPANY);
  });

  // Ein weggelassenes Feld wäre zweideutig: unverändert oder leer?
  it.each(FIELDS)('requires %s to be named, even when empty', (field) => {
    const rest = Object.fromEntries(Object.entries(DETAILS).filter(([name]) => name !== field));
    expect(OperatorBillingDetailsSchema.safeParse(rest).success).toBe(false);
  });

  it.each(FIELDS)('refuses a number in %s', (field) => {
    expect(OperatorBillingDetailsSchema.safeParse({ ...DETAILS, [field]: 5 }).success).toBe(false);
  });

  it.each(['iban', 'version', 'created_at', 'tenant_id'])('refuses the extra field %s', (field) => {
    expect(OperatorBillingDetailsSchema.safeParse({ ...DETAILS, [field]: 'x' }).success).toBe(
      false,
    );
  });
});

describe('OperatorSaveBillingDetailsBodySchema', () => {
  it('accepts an expected version and null for the first creation', () => {
    expect(OperatorSaveBillingDetailsBodySchema.safeParse(BODY).success).toBe(true);
    expect(
      OperatorSaveBillingDetailsBodySchema.safeParse({ ...BODY, expected_version: null }).success,
    ).toBe(true);
  });

  it('accepts the largest version the column can hold', () => {
    expect(
      OperatorSaveBillingDetailsBodySchema.safeParse({ ...BODY, expected_version: 2_147_483_647 })
        .success,
    ).toBe(true);
  });

  it.each<[string, unknown]>([
    ['nothing', undefined],
    ['null', null],
    ['a list', [BODY]],
    ['no customer', { expected_version: 3, details: DETAILS }],
    ['a customer that is no uuid', { ...BODY, tenant_id: 'pizzeria-erfunden' }],
    ['no expected version', { tenant_id: CUSTOMER, details: DETAILS }],
    ['a version as text', { ...BODY, expected_version: '3' }],
    ['a broken version', { ...BODY, expected_version: 1.5 }],
    ['a negative version', { ...BODY, expected_version: -1 }],
    ['a version beyond the column', { ...BODY, expected_version: 2_147_483_648 }],
    ['no details', { tenant_id: CUSTOMER, expected_version: 3 }],
    ['an extra entry', { ...BODY, account_id: CUSTOMER }],
    ['an extra field in the details', { ...BODY, details: { ...DETAILS, iban: 'x' } }],
    ['the details without the level', { tenant_id: CUSTOMER, expected_version: 3, ...DETAILS }],
  ])('refuses %s', (_label, body) => {
    expect(OperatorSaveBillingDetailsBodySchema.safeParse(body).success).toBe(false);
  });
});

describe('answers', () => {
  it('tell a customer without data from one with data', () => {
    const empty = { state: 'empty', tenant_id: CUSTOMER };
    const saved = { state: 'saved', tenant_id: CUSTOMER, version: 3, details: DETAILS };
    expect(OperatorBillingDetailsResponseSchema.parse(empty)).toEqual(empty);
    expect(OperatorBillingDetailsResponseSchema.parse(saved)).toEqual(saved);
  });

  it.each<[string, unknown]>([
    ['an empty state with details', { state: 'empty', tenant_id: CUSTOMER, details: DETAILS }],
    ['a saved state without a version', { state: 'saved', tenant_id: CUSTOMER, details: DETAILS }],
    ['no state', { tenant_id: CUSTOMER, version: 3, details: DETAILS }],
  ])('refuse %s', (_label, answer) => {
    expect(OperatorBillingDetailsResponseSchema.safeParse(answer).success).toBe(false);
  });

  // Die Antwort auf das Speichern nennt keinen Inhalt.
  it('to a save carry customer and version only', () => {
    const answer = { tenant_id: CUSTOMER, version: 4 };
    expect(OperatorBillingDetailsSavedResponseSchema.parse(answer)).toEqual(answer);
    expect(
      OperatorBillingDetailsSavedResponseSchema.safeParse({ ...answer, details: DETAILS }).success,
    ).toBe(false);
  });
});
