import { describe, expect, it } from 'vitest';
import * as whole from '../src/index.js';
import {
  OperatorCustomerAccessBodySchema,
  OperatorCustomerAccessResponseSchema,
  OperatorCustomerResponseSchema,
} from '../src/operator-customers.js';

// Datenformen des Wegs vom Betreiber-Bereich in den Betrieb eines Restaurants (ADR 0075 Punkt 1 und Nachtrag
// 2026-12-14): die erneute Code-Abfrage, die Antwort mit dem Einmal-Ticket und das Merkmal der Kundenseite, dass es
// den Weg gibt. Die Adresse zum Einlösen wird zum Ziel eines Formulars; deshalb gelten nur http und https. Alle Werte
// sind erfunden.

// 43 Zeichen, erkennbar kein Zufallswert.
const TICKET = `erfundenes-Ticket_${'0'.repeat(25)}`;
const REDEEM_URL = 'https://app.flovu.test/api/staff-access/redeem';
const CUSTOMER = {
  entry: 'complete',
  tenant_id: '7e57e57e-0000-4000-8000-0000000000c1',
  name: 'Test-Pizzeria Zugriff (erfunden)',
  created_at: '2026-12-10T09:00:00.000Z',
};

describe('OperatorCustomerAccessBodySchema', () => {
  // Die leere Eingabe ist eine gültige Form; der Weg selbst beantwortet sie als falschen Code.
  it.each(['246810', '', '1234567890123456'])('accepts the code %j', (code) => {
    expect(OperatorCustomerAccessBodySchema.parse({ code })).toEqual({ code });
  });

  it.each([
    ['more than 16 characters', { code: '12345678901234567' }],
    ['a number instead of text', { code: 246810 }],
    ['no code', {}],
    ['a field next to the code', { code: '246810', tenant_id: CUSTOMER.tenant_id }],
    ['no object', '246810'],
    ['nothing', undefined],
  ])('rejects %s', (_label, value) => {
    expect(OperatorCustomerAccessBodySchema.safeParse(value).success).toBe(false);
  });
});

describe('OperatorCustomerAccessResponseSchema', () => {
  it.each([REDEEM_URL, 'http://127.0.0.1:3000/api/staff-access/redeem'])(
    'accepts a ticket with the address %s',
    (redeem_url) => {
      const answer = { ticket: TICKET, redeem_url };
      expect(OperatorCustomerAccessResponseSchema.parse(answer)).toEqual(answer);
    },
  );

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,erfunden',
    'blob:https://app.flovu.test/erfunden',
    'file:///erfunden',
    'ftp://app.flovu.test/erfunden',
    '//app.flovu.test/api/staff-access/redeem',
    '/api/staff-access/redeem',
    '',
  ])('rejects the address %j', (redeem_url) => {
    const answer = { ticket: TICKET, redeem_url };
    expect(OperatorCustomerAccessResponseSchema.safeParse(answer).success).toBe(false);
  });

  it.each([
    ['a shorter ticket', { ticket: TICKET.slice(1), redeem_url: REDEEM_URL }],
    ['a longer ticket', { ticket: `${TICKET}A`, redeem_url: REDEEM_URL }],
    ['a ticket in plain base64', { ticket: `${TICKET.slice(1)}+`, redeem_url: REDEEM_URL }],
    ['no ticket', { redeem_url: REDEEM_URL }],
    ['no address', { ticket: TICKET }],
    ['a field too many', { ticket: TICKET, redeem_url: REDEEM_URL, name: CUSTOMER.name }],
  ])('rejects %s', (_label, value) => {
    expect(OperatorCustomerAccessResponseSchema.safeParse(value).success).toBe(false);
  });
});

describe('can_enter in OperatorCustomerResponseSchema', () => {
  it('is either true or missing', () => {
    const on = { customer: CUSTOMER, can_enter: true };
    expect(OperatorCustomerResponseSchema.parse(on)).toEqual(on);
    expect(OperatorCustomerResponseSchema.parse({ customer: CUSTOMER })).toEqual({
      customer: CUSTOMER,
    });
    for (const can_enter of [false, null, 'true', 1]) {
      const answer = { customer: CUSTOMER, can_enter };
      expect(OperatorCustomerResponseSchema.safeParse(answer).success).toBe(false);
    }
  });
});

describe('has_contract in OperatorCustomerResponseSchema', () => {
  it('is either true or missing, next to can_enter', () => {
    const both = { customer: CUSTOMER, can_enter: true, has_contract: true };
    expect(OperatorCustomerResponseSchema.parse(both)).toEqual(both);
    const only = { customer: CUSTOMER, has_contract: true };
    expect(OperatorCustomerResponseSchema.parse(only)).toEqual(only);
    for (const has_contract of [false, null, 'true', 1]) {
      const answer = { customer: CUSTOMER, has_contract };
      expect(OperatorCustomerResponseSchema.safeParse(answer).success).toBe(false);
    }
  });
});

describe('the package entry', () => {
  it('offers the same schemas as the narrow entry of the operator app', () => {
    expect(OperatorCustomerAccessBodySchema).toBeDefined();
    expect(OperatorCustomerAccessResponseSchema).toBeDefined();
    expect(whole.OperatorCustomerAccessBodySchema).toBe(OperatorCustomerAccessBodySchema);
    expect(whole.OperatorCustomerAccessResponseSchema).toBe(OperatorCustomerAccessResponseSchema);
  });
});
