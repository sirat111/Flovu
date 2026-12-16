import { describe, expect, it } from 'vitest';
import { isRedactedField } from '../src/log-sanitize.js';
import { appLogLines, PROBE_EVENT, probeLine } from './helpers/log-capture.js';

// Rechnungsdaten eines Kunden (ADR 0069, Nachtrag 2026-12-16). Geloggt werden sie nie; landet ein Feld aus Versehen in
// einem Logaufruf, schwärzt der Logger es nach dem Namen, in jeder Schreibweise und mit Präfix. Erfundene Werte.

const DETAILS = {
  company_name: 'Probe-Firma (erfunden)',
  street: 'Probe-Strasse 1',
  postal_code: 'Probe-PLZ',
  city: 'Probe-Ort',
  country: 'QX',
  tax_number: 'Probe-Steuernummer',
  vat_id: 'Probe-Umsatzsteuer',
  contact_name: 'Probe-Person (erfunden)',
  contact_email: 'probe@example.invalid',
  contact_phone: '+49 30 23125 002',
};

const camel = (name: string): string =>
  name.replace(/_(\w)/g, (_match, letter: string) => letter.toUpperCase());
const capitalized = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);

describe('log redaction of billing details', () => {
  it.each(Object.keys(DETAILS))('redacts %s, also in camelCase', (field) => {
    expect(isRedactedField(field)).toBe(true);
    expect(isRedactedField(camel(field))).toBe(true);
  });

  // `city` und `country` nur genau: Als Endung träfen sie fremde Felder wie `capacity`.
  it.each(Object.keys(DETAILS).filter((field) => field !== 'city' && field !== 'country'))(
    'redacts %s behind a prefix',
    (field) => {
      expect(isRedactedField(`customer_${field}`)).toBe(true);
      expect(isRedactedField(`customer${capitalized(camel(field))}`)).toBe(true);
    },
  );

  // Unter diesen Namen ist Ort oder Land sicher das eines Kunden oder Ansprechpartners, deshalb auch als Endung.
  it.each(['contact_city', 'billing_city', 'contact_country', 'billing_country'])(
    'redacts %s, also in camelCase and behind a prefix',
    (field) => {
      for (const name of [field, camel(field), `customer_${field}`]) {
        expect(isRedactedField(name)).toBe(true);
      }
    },
  );

  it.each(['capacity', 'version', 'tenant_id', 'changed_fields', 'private_id'])(
    'leaves the harmless field %s readable',
    (field) => {
      expect(isRedactedField(field)).toBe(false);
    },
  );

  it('writes no value into a log line', async () => {
    const lines = await appLogLines((app) => {
      app.log.info({ event: PROBE_EVENT, ...DETAILS, nested: { details: DETAILS } }, 'probe');
    });
    const line = probeLine(lines);
    for (const value of Object.values(DETAILS)) expect(line).not.toContain(value);
  });
});
