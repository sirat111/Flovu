import { describe, expect, it } from 'vitest';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_AUDIT_VIAS,
  OperatorAuditActionSchema,
  OPERATOR_CUSTOMER_AUDIT_ACTIONS,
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

// Abrechnung (ADR 0069, Nachtrag 2026-12-10): Die Preisliste gilt für alle Restaurants und nennt keinen Kunden; Vertrag
// und Rechnungsdaten gehören je zu einem Restaurant und nennen es immer.
const PRICE_LIST_ACTION = 'operator.price_list_versioned';
// Zugriff auf den Betrieb eines Kunden (ADR 0075 Punkt 4): Anfrage, Beginn und Ende nennen immer das Restaurant, sonst
// nur Konto und Zeit, nie Gästedaten.
const CUSTOMER_ACCESS_ACTIONS = [
  'operator.customer_access_requested',
  'operator.customer_access_started',
  'operator.customer_access_ended',
];
const CUSTOMER_ACTIONS = [
  'operator.contract_versioned',
  'operator.billing_details_changed',
  ...CUSTOMER_ACCESS_ACTIONS,
];
const ALL_ACTIONS = [...SIGN_IN_SLICE_ACTIONS, PRICE_LIST_ACTION, ...CUSTOMER_ACTIONS];

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-000000000001';
const CUSTOMER_ID = '7e57e57e-0000-4000-8000-0000000000c1';

describe('OPERATOR_AUDIT_ACTIONS', () => {
  it('is exactly the fixed list for accounts, commands, sign-in and billing', () => {
    expect([...OPERATOR_AUDIT_ACTIONS].sort()).toEqual([...ALL_ACTIONS].sort());
  });

  it('names exactly the customer actions as such', () => {
    expect([...OPERATOR_CUSTOMER_AUDIT_ACTIONS].sort()).toEqual([...CUSTOMER_ACTIONS].sort());
  });
});

describe('OperatorAuditActionSchema', () => {
  it.each(ALL_ACTIONS)('accepts %s', (action) => {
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

// Die Änderung der Rechnungsdaten nennt zusätzlich die geänderten Felder (ADR 0071, Nachtrag 2026-12-16).
const BILLING_ACTION = 'operator.billing_details_changed';
const changedFieldsFor = (action: string) =>
  action === BILLING_ACTION ? { changedFields: ['city'] } : {};
// Das Ende eines Zugriffs nennt zusätzlich seinen Grund (ADR 0075 Punkt 4, Migration 0072).
const endReasonFor = (action: string) =>
  action === 'operator.customer_access_ended' ? { endReason: 'left' } : {};

// Vertrag und Rechnungsdaten nennen den Kunden (die Kennung des Restaurants), alle anderen Handlungen nie.
describe('OperatorAuditEntrySchema with a customer', () => {
  it.each(CUSTOMER_ACTIONS)('accepts %s with account and customer', (action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: ACCOUNT_ID,
        customerTenantId: CUSTOMER_ID,
        via: 'web',
        ...changedFieldsFor(action),
        ...endReasonFor(action),
      }).success,
    ).toBe(true);
  });

  it.each(CUSTOMER_ACTIONS)('rejects %s without a customer', (action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: ACCOUNT_ID,
        via: 'web',
        ...changedFieldsFor(action),
        ...endReasonFor(action),
      }).success,
    ).toBe(false);
  });

  it.each(CUSTOMER_ACTIONS)('rejects %s without an account', (action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: null,
        customerTenantId: CUSTOMER_ID,
        via: 'web',
        ...changedFieldsFor(action),
        ...endReasonFor(action),
      }).success,
    ).toBe(false);
  });

  it('rejects a customer id that is no uuid', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: 'operator.contract_versioned',
        accountId: ACCOUNT_ID,
        customerTenantId: 'pizzeria-test',
        via: 'web',
      }).success,
    ).toBe(false);
  });

  it('accepts the price list change with an account and without a customer', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: PRICE_LIST_ACTION,
        accountId: ACCOUNT_ID,
        via: 'web',
      }).success,
    ).toBe(true);
  });

  it.each([PRICE_LIST_ACTION, 'operator.signed_in'])('rejects %s with a customer', (action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: ACCOUNT_ID,
        customerTenantId: CUSTOMER_ID,
        via: 'web',
      }).success,
    ).toBe(false);
  });

  it('rejects an unknown login with a customer', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: 'operator.sign_in_unknown_login',
        accountId: null,
        customerTenantId: CUSTOMER_ID,
        via: 'web',
      }).success,
    ).toBe(false);
  });
});

// Der Eintrag nennt die Namen der geänderten Felder, nie einen alten oder neuen Wert (ADR 0071, Nachtrag 2026-12-16).
describe('OperatorAuditEntrySchema with changed fields', () => {
  const billing = (changedFields?: unknown) =>
    OperatorAuditEntrySchema.safeParse({
      action: BILLING_ACTION,
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      via: 'web',
      ...(changedFields === undefined ? {} : { changedFields }),
    }).success;

  const ALL_FIELDS = [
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
  ];

  it.each(ALL_FIELDS)('accepts the field %s', (field) => {
    expect(billing([field])).toBe(true);
  });

  it('accepts all fields at once', () => {
    expect(billing(ALL_FIELDS)).toBe(true);
  });

  it.each<[string, unknown]>([
    ['no list', undefined],
    ['null', null],
    ['an empty list', []],
    ['an unknown name', ['iban']],
    ['a known and an unknown name', ['city', 'iban']],
    ['the customer id', ['tenant_id']],
    ['the version', ['version']],
    ['a name twice', ['city', 'city']],
    ['an empty entry', [null]],
    ['a nested list', [['city', 'street']]],
    ['one name without a list', 'city'],
    ['a value next to its name', [{ city: 'Musterstadt (erfunden)' }]],
  ])('rejects %s', (_label, changedFields) => {
    expect(billing(changedFields)).toBe(false);
  });

  it.each(CUSTOMER_ACTIONS.filter((action) => action !== BILLING_ACTION))(
    'rejects changed fields for %s',
    (action) => {
      expect(
        OperatorAuditEntrySchema.safeParse({
          action,
          accountId: ACCOUNT_ID,
          customerTenantId: CUSTOMER_ID,
          via: 'web',
          changedFields: ['city'],
          ...endReasonFor(action),
        }).success,
      ).toBe(false);
    },
  );

  it.each([PRICE_LIST_ACTION, 'operator.signed_in'])('rejects changed fields for %s', (action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: ACCOUNT_ID,
        via: 'web',
        changedFields: ['city'],
      }).success,
    ).toBe(false);
  });
});
