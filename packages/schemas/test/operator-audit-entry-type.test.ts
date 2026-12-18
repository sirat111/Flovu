import { describe, expect, it } from 'vitest';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_SIGN_IN_FAILURE_ACTIONS,
  type OperatorAuditEntry,
} from '../src/index.js';

// Ein Protokolleintrag ist eine von vier Formen (ADR 0071 Punkt 6 und Nachtrag 2026-12-16): unbekannter Name ohne Konto,
// Handlung mit Konto, Handlung mit Konto und Kunde, Aenderung der Rechnungsdaten mit Konto, Kunde und Feldnamen. Schon
// der Typ schliesst die unmoeglichen Mischformen aus, nicht erst die Pruefung zur Laufzeit. Die Fehlversuche der Anmeldung stehen als eigene Liste neben der Gesamtliste, damit Anmeldung und
// Befehl `status` sie nicht von Hand wiederholen.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-000000000001';
const CUSTOMER_ID = '7e57e57e-0000-4000-8000-0000000000c1';

describe('OperatorAuditEntry', () => {
  it('ties the account to every action but the unknown name', () => {
    const unknown: OperatorAuditEntry = {
      action: 'operator.sign_in_unknown_login',
      accountId: null,
      via: 'web',
    };
    const known: OperatorAuditEntry = {
      action: 'operator.signed_in',
      accountId: ACCOUNT_ID,
      via: 'web',
    };
    // @ts-expect-error -- eine Handlung mit Konto ohne Konto ist kein Eintrag
    const withoutAccount: OperatorAuditEntry = {
      action: 'operator.signed_in',
      accountId: null,
      via: 'web',
    };
    // @ts-expect-error -- ein unbekannter Name nennt nie ein Konto
    const unknownWithAccount: OperatorAuditEntry = {
      action: 'operator.sign_in_unknown_login',
      accountId: ACCOUNT_ID,
      via: 'web',
    };
    expect([unknown, known, withoutAccount, unknownWithAccount]).toHaveLength(4);
  });

  // Vertrag und Rechnungsdaten nennen immer den Kunden, die übrigen Handlungen nie (ADR 0069, Nachtrag 2026-12-10).
  it('ties the customer to the contract and billing details', () => {
    const contract: OperatorAuditEntry = {
      action: 'operator.contract_versioned',
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      via: 'web',
    };
    // @ts-expect-error -- ein Vertrag ohne Kunden ist kein Eintrag
    const contractWithoutCustomer: OperatorAuditEntry = {
      action: 'operator.contract_versioned',
      accountId: ACCOUNT_ID,
      via: 'web',
    };
    const signedInWithCustomer: OperatorAuditEntry = {
      action: 'operator.signed_in',
      accountId: ACCOUNT_ID,
      // @ts-expect-error -- die Anmeldung nennt nie einen Kunden
      customerTenantId: CUSTOMER_ID,
      via: 'web',
    };
    expect([contract, contractWithoutCustomer, signedInWithCustomer]).toHaveLength(3);
  });

  // Die geänderten Feldnamen gehören genau zur Änderung der Rechnungsdaten (ADR 0071, Nachtrag 2026-12-16).
  it('ties the changed fields to the billing details', () => {
    const billing: OperatorAuditEntry = {
      action: 'operator.billing_details_changed',
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      changedFields: ['city'],
      via: 'web',
    };
    // @ts-expect-error -- eine Änderung der Rechnungsdaten ohne Feldnamen ist kein Eintrag
    const billingWithoutFields: OperatorAuditEntry = {
      action: 'operator.billing_details_changed',
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      via: 'web',
    };
    const contractWithFields: OperatorAuditEntry = {
      action: 'operator.contract_versioned',
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      // @ts-expect-error -- ein Vertrag nennt keine Feldnamen
      changedFields: ['city'],
      via: 'web',
    };
    expect([billing, billingWithoutFields, contractWithFields]).toHaveLength(3);
  });
});

describe('OPERATOR_SIGN_IN_FAILURE_ACTIONS', () => {
  it('lists every failed sign-in and nothing else, each also in the full list', () => {
    expect([...OPERATOR_SIGN_IN_FAILURE_ACTIONS].sort()).toEqual(
      [
        'operator.sign_in_disabled',
        'operator.sign_in_key_mismatch',
        'operator.sign_in_locked',
        'operator.sign_in_paused',
        'operator.sign_in_unknown_login',
        'operator.sign_in_wrong_code',
        'operator.sign_in_wrong_password',
      ].sort(),
    );
    for (const action of OPERATOR_SIGN_IN_FAILURE_ACTIONS) {
      expect(OPERATOR_AUDIT_ACTIONS).toContain(action);
    }
  });
});
