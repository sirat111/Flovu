import { describe, expect, it } from 'vitest';
import { isRedactedField } from '../../../apps/api/src/log-sanitize.ts';
import { PII_NAMES } from '../lib/pii-names.mjs';

// Der Hook warnt beim Schreiben, der Logger schwärzt zur Laufzeit. Ein Name, vor dem der Hook warnt, den der
// Logger aber durchließe, wäre eine Lücke, sobald jemand die Warnung mit `fluvo-pii-ok` übergeht.
describe('Namensliste des Hooks und Bereinigung im Logger', () => {
  it('enthält Namen', () => {
    expect(PII_NAMES.length).toBeGreaterThan(0);
  });

  // Die Zusammenfassung eines Angebots trägt Name und Adresse des Anrufers (ADR 0070).
  it.each(['summary', 'quote_summary'])('enthält %s', (name) => {
    expect(PII_NAMES).toContain(name);
  });

  // Rechnungsdaten eines Kunden (ADR 0069, Nachtrag 2026-12-16).
  it.each([
    'company_name',
    'tax_number',
    'vat_id',
    'contact_city',
    'billing_city',
    'contact_country',
    'billing_country',
  ])('enthält %s', (name) => {
    expect(PII_NAMES).toContain(name);
  });

  it.each(PII_NAMES)('der Logger schwärzt %s', (name) => {
    expect(isRedactedField(name)).toBe(true);
  });
});

// Der Hook zählt jeden Namen der Liste auch als Endung (`customer_street`, `ownerPinHash`). Der Logger vergleicht
// ohne Trennzeichen und sieht keine Wortgrenze; ein kurzer Name als Endung träfe dort harmlose Felder. Diese
// Namen schwärzt der Logger nur genau, der Hook prüft sie weiter als Endung ab einer Wortgrenze.
const EXACT_ONLY_IN_LOGGER = new Map([
  ['ip', 'träfe `skip`, `tip`, `zip` und `ownership`'],
  ['floor', 'träfe Untergrenzen wie `price_floor` und `rate_floor`'],
]);

const prefixed = PII_NAMES.filter((name) => !EXACT_ONLY_IN_LOGGER.has(name));

function capitalizedCamel(name) {
  return name
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');
}

describe('Namensliste des Hooks als Endung im Logger', () => {
  it('begründet nur Ausnahmen, die in der Liste stehen', () => {
    for (const name of EXACT_ONLY_IN_LOGGER.keys()) expect(PII_NAMES).toContain(name);
  });

  it.each(prefixed)('der Logger schwärzt x_%s', (name) => {
    expect(isRedactedField(`x_${name}`)).toBe(true);
  });

  it.each(prefixed.filter((name) => name.includes('_')))(
    'der Logger schwärzt die camelCase-Form von x_%s',
    (name) => {
      expect(isRedactedField(`x${capitalizedCamel(name)}`)).toBe(true);
    },
  );

  it.each(['skip', 'tip', 'ownership', 'price_floor'])(
    'der Logger lässt das harmlose Feld %s stehen',
    (key) => {
      expect(isRedactedField(key)).toBe(false);
    },
  );
});
