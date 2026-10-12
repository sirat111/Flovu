import { describe, expect, it } from 'vitest';
// AP-024, Plan B4: Eingabe/Ergebnis von `settleShift` (FA-16 Schritt a, ADR 0023 Punkt 3/7).
//
// ROT AUS DEM RICHTIGEN GRUND: `SettleShiftInputSchema` ist in Phase 2 ein Stub (`z.never()`) — die
// echte strikte Form (gemeldeter Betrag, optionaler Kommentar) fehlt noch; die „akzeptiert …"-Faelle
// sind rot. Phase 3 baut sie; die „lehnt … ab"-Faelle bleiben gruen.
import {
  MAX_SETTLEMENT_COMMENT_LENGTH,
  SettleShiftErrorSchema,
  SettleShiftInputSchema,
  SettleShiftResultSchema,
} from '@fluvo/schemas';

const SHIFT_ID = '99999999-9999-4999-8999-9999999999f1';
const SETTLEMENT_ID = '99999999-9999-4999-8999-999999999501';
const USER_ID = '99999999-9999-4999-8999-9999999999a1';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000099';

const base = {
  shift_id: SHIFT_ID,
  reported_by: USER_ID,
  actor: ACTOR,
} as const;

describe('SettleShiftInputSchema — accepts the valid settle shapes (red until Phase 3)', () => {
  it('accepts a report that matches (no comment needed)', () => {
    expect(SettleShiftInputSchema.safeParse({ ...base, reported_cash_cents: 4550 }).success).toBe(
      true,
    );
  });

  it('accepts a divergent report with a comment', () => {
    expect(
      SettleShiftInputSchema.safeParse({
        ...base,
        reported_cash_cents: 5000,
        comment: 'Optionen fehlten auf dem Bon (erfundener Beleg)',
      }).success,
    ).toBe(true);
  });
});

describe('SettleShiftInputSchema — rejects invalid shapes (strict)', () => {
  it('rejects a negative reported amount', () => {
    expect(SettleShiftInputSchema.safeParse({ ...base, reported_cash_cents: -1 }).success).toBe(
      false,
    );
  });

  it('rejects a comment longer than the limit', () => {
    expect(
      SettleShiftInputSchema.safeParse({
        ...base,
        reported_cash_cents: 5000,
        comment: 'x'.repeat(MAX_SETTLEMENT_COMMENT_LENGTH + 1),
      }).success,
    ).toBe(false);
  });
});

describe('SettleShiftErrorSchema / ResultSchema', () => {
  const ERRORS = ['not_found', 'comment_required', 'already_settled', 'invalid_input'] as const;

  it.each(ERRORS)('accepts error %s', (error) => {
    expect(SettleShiftErrorSchema.safeParse(error).success).toBe(true);
  });

  it('accepts an already_settled result carrying the stored state (Review 3)', () => {
    expect(
      SettleShiftResultSchema.safeParse({
        ok: false,
        error: 'already_settled',
        settlement_id: SETTLEMENT_ID,
        expected_cash_cents: 4550,
        expected_voucher_cents: 0,
        voucher_count: 0,
        reported_cash_cents: 4550,
      }).success,
    ).toBe(true);
  });

  it('rejects an already_settled result missing the stored state (strict)', () => {
    expect(SettleShiftResultSchema.safeParse({ ok: false, error: 'already_settled' }).success).toBe(
      false,
    );
  });

  it('accepts an ok result carrying the server-computed soll (cash + voucher line)', () => {
    expect(
      SettleShiftResultSchema.safeParse({
        ok: true,
        settlement_id: SETTLEMENT_ID,
        expected_cash_cents: 4550,
        expected_voucher_cents: 2500,
        voucher_count: 2,
        reported_cash_cents: 4550,
        changed: true,
      }).success,
    ).toBe(true);
  });

  it('accepts a comment_required error result', () => {
    expect(
      SettleShiftResultSchema.safeParse({ ok: false, error: 'comment_required' }).success,
    ).toBe(true);
  });
});
