import { describe, expect, it } from 'vitest';
import {
  CUSTOMER_ACCESS_END_REASONS,
  CUSTOMER_ACCESS_SESSION_END_REASONS,
  CustomerAccessEndReasonSchema,
  OperatorAuditEntrySchema,
  type OperatorAuditEntry,
} from '../src/index.js';

// Der Grund, aus dem ein Zugriff auf den Betrieb eines Restaurants endete, steht dauerhaft im Betreiber-Protokoll (ADR
// 0075 Punkt 4). Eine feste Liste; dieselbe nennt der CHECK der Datenbank (Migration 0070). Ein neues Ende nennt immer
// seinen Grund, jede andere Handlung nie. Alle Kennungen sind erfunden.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-000000000001';
const CUSTOMER_ID = '7e57e57e-0000-4000-8000-0000000000c1';
const ENDED = 'operator.customer_access_ended';

const endEntry = (extra: Record<string, unknown>) => ({
  action: ENDED,
  accountId: ACCOUNT_ID,
  customerTenantId: CUSTOMER_ID,
  via: 'web',
  ...extra,
});

describe('the reasons for the end of a customer access', () => {
  it('are the reasons of a running session and the end of a start that was not recorded', () => {
    expect([...CUSTOMER_ACCESS_SESSION_END_REASONS]).toEqual([
      'left',
      'displaced',
      'expired',
      'operator_session_ended',
      'account_invalid',
      'shutdown',
    ]);
    expect([...CUSTOMER_ACCESS_END_REASONS]).toEqual([
      ...CUSTOMER_ACCESS_SESSION_END_REASONS,
      'start_not_recorded',
    ]);
  });

  it.each(CUSTOMER_ACCESS_END_REASONS)('accept %s', (reason) => {
    expect(CustomerAccessEndReasonSchema.safeParse(reason).success).toBe(true);
  });

  it.each(['', 'Left', 'logged_out', 'left\n', null, 3])('reject %j', (value) => {
    expect(CustomerAccessEndReasonSchema.safeParse(value).success).toBe(false);
  });
});

describe('OperatorAuditEntrySchema with the reason of an end', () => {
  it.each(CUSTOMER_ACCESS_END_REASONS)('accepts an end with the reason %s', (endReason) => {
    expect(OperatorAuditEntrySchema.safeParse(endEntry({ endReason })).success).toBe(true);
  });

  it('rejects an end without a reason', () => {
    expect(OperatorAuditEntrySchema.safeParse(endEntry({})).success).toBe(false);
  });

  it.each([null, '', 'logged_out'])('rejects an end with the reason %j', (endReason) => {
    expect(OperatorAuditEntrySchema.safeParse(endEntry({ endReason })).success).toBe(false);
  });

  it('rejects an end without a customer, even with a reason', () => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action: ENDED,
        accountId: ACCOUNT_ID,
        via: 'web',
        endReason: 'left',
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      'the start of an access',
      { customerTenantId: CUSTOMER_ID },
      'operator.customer_access_started',
    ],
    ['a contract', { customerTenantId: CUSTOMER_ID }, 'operator.contract_versioned'],
    [
      'a change of billing details',
      { customerTenantId: CUSTOMER_ID, changedFields: ['city'] },
      'operator.billing_details_changed',
    ],
    ['a sign-in', {}, 'operator.signed_in'],
  ])('rejects a reason at %s', (_label, extra, action) => {
    expect(
      OperatorAuditEntrySchema.safeParse({
        action,
        accountId: ACCOUNT_ID,
        via: 'web',
        endReason: 'left',
        ...extra,
      }).success,
    ).toBe(false);
  });
});

describe('OperatorAuditEntry and the reason of an end', () => {
  it('ties the reason to the end of an access', () => {
    const end: OperatorAuditEntry = {
      action: ENDED,
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      endReason: 'expired',
      via: 'web',
    };
    // @ts-expect-error -- ein Ende ohne Grund ist kein Eintrag
    const endWithoutReason: OperatorAuditEntry = {
      action: ENDED,
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      via: 'web',
    };
    const startWithReason: OperatorAuditEntry = {
      action: 'operator.customer_access_started',
      accountId: ACCOUNT_ID,
      customerTenantId: CUSTOMER_ID,
      // @ts-expect-error -- ein Beginn nennt keinen Grund
      endReason: 'left',
      via: 'web',
    };
    expect([end, endWithoutReason, startWithReason]).toHaveLength(3);
  });
});
