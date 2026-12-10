import { describe, expect, it } from 'vitest';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_AUDIT_VIAS,
  OperatorAuditActionSchema,
  OperatorAuditEntrySchema,
} from '../src/index.js';

// Die Handlungen im Protokoll des Betreiber-Bereichs sind eine feste Liste (ADR 0071 Punkt 6), kein Namensmuster
// mehr: Dieselbe Liste steht als CHECK in der Datenbank, eine neue Handlung braucht eine neue Migration. So kann
// weder ein Name noch ein Satz ins Protokoll gelangen, und die Datenbank lässt nichts Unbekanntes zu.

const SIGN_IN_SLICE_ACTIONS = [
  'operator.account_created',
  'operator.password_reset',
  'operator.totp_reset',
  'operator.account_unlocked',
  'operator.account_disabled',
  'operator.signed_in',
  'operator.signed_out',
  'operator.locked',
  'operator.sign_in_unknown_login',
  'operator.sign_in_wrong_password',
  'operator.sign_in_wrong_code',
  'operator.sign_in_paused',
  'operator.sign_in_locked',
  'operator.sign_in_disabled',
  'operator.sign_in_key_mismatch',
];

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-000000000001';

describe('OPERATOR_AUDIT_ACTIONS', () => {
  it('is exactly the fixed list for accounts, commands and sign-in', () => {
    expect([...OPERATOR_AUDIT_ACTIONS].sort()).toEqual([...SIGN_IN_SLICE_ACTIONS].sort());
  });
});

describe('OperatorAuditActionSchema', () => {
  it.each(SIGN_IN_SLICE_ACTIONS)('accepts %s', (action) => {
    expect(OperatorAuditActionSchema.safeParse(action).success).toBe(true);
  });

  // Namen späterer Scheiben stehen nur als Vorgabe im ADR; sie kommen erst mit ihrer Migration.
  it.each([
    ['a name that only matches the former pattern', 'probe.0f3a9c'],
    ['a former example name', 'account.created'],
    ['a handling of a later slice', 'operator.price_list_changed'],
    ['a name with upper case letters', 'Operator.Signed_In'],
    ['an at sign', 'betreiber@example.invalid'],
    ['the empty string', ''],
    ['a trailing line break', 'operator.signed_in\n'],
  ])('rejects %s', (_label, value) => {
    expect(OperatorAuditActionSchema.safeParse(value).success).toBe(false);
  });

  it('rejects anything but a string', () => {
    expect(OperatorAuditActionSchema.safeParse(42).success).toBe(false);
    expect(OperatorAuditActionSchema.safeParse(null).success).toBe(false);
  });
});

describe('OPERATOR_AUDIT_VIAS', () => {
  it('knows the surface and the command on the server', () => {
    expect([...OPERATOR_AUDIT_VIAS].sort()).toEqual(['server_command', 'web']);
  });
});

// Ein Eintrag nennt das Konto genau dann nicht, wenn der eingetippte Name unbekannt war. Der Name selbst wird nie
// gespeichert, er könnte ein vertipptes Passwort sein.
describe('OperatorAuditEntrySchema', () => {
  it('accepts an entry with an account', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: 'operator.signed_in',
        accountId: ACCOUNT_ID,
        via: 'web',
      }).success,
    ).toBe(true);
  });

  it('accepts an unknown login without an account', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: 'operator.sign_in_unknown_login',
        accountId: null,
        via: 'web',
      }).success,
    ).toBe(true);
  });

  it('rejects an unknown login that names an account', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: 'operator.sign_in_unknown_login',
        accountId: ACCOUNT_ID,
        via: 'web',
      }).success,
    ).toBe(false);
  });

  it.each(SIGN_IN_SLICE_ACTIONS.filter((a) => a !== 'operator.sign_in_unknown_login'))(
    'rejects %s without an account',
    (action) => {
      expect(
        OperatorAuditEntrySchema.safeParse({ action, accountId: null, via: 'server_command' })
          .success,
      ).toBe(false);
    },
  );

  it.each([
    ['an unknown way', { action: 'operator.signed_in', accountId: ACCOUNT_ID, via: 'api' }],
    ['an account id that is no uuid', { action: 'operator.signed_in', accountId: 'x', via: 'web' }],
    [
      'an additional field such as a typed name',
      { action: 'operator.signed_in', accountId: ACCOUNT_ID, via: 'web', login: 'betrieb.test' },
    ],
  ])('rejects %s', (_label, value) => {
    expect(OperatorAuditEntrySchema.safeParse(value).success).toBe(false);
  });
});
