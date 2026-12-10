import { describe, expect, it } from 'vitest';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_SIGN_IN_FAILURE_ACTIONS,
  type OperatorAuditEntry,
} from '../src/index.js';

// Ein Protokolleintrag ist eine von zwei Formen (ADR 0071 Punkt 6): unbekannter Name ohne Konto oder jede andere
// Handlung mit Konto. Schon der Typ schliesst die beiden unmoeglichen Mischformen aus, nicht erst die Pruefung zur
// Laufzeit. Die Fehlversuche der Anmeldung stehen als eigene Liste neben der Gesamtliste, damit Anmeldung und
// Befehl `status` sie nicht von Hand wiederholen.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-000000000001';

describe('OperatorAuditEntry', () => {
  it('admits exactly the two possible shapes', () => {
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
