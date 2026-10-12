import { describe, expect, it } from 'vitest';
// AP-024, Plan B4: Eingabe/Ergebnis von `confirmSettlement` + die neue Ereignisart
// `counter.settlement_confirmed` (FA-16 Schritt a/5, ADR 0023 Punkt 3/7).
//
// ROT AUS DEM RICHTIGEN GRUND: `ConfirmSettlementInputSchema` ist in Phase 2 ein Stub (`z.never()`);
// und `OrderEventTypeSchema` kennt `counter.settlement_confirmed` noch nicht (Phase 3 fuegt sie in
// order-event.ts hinzu). Deshalb sind die „akzeptiert …"-/Ereignis-Faelle rot.
import {
  ConfirmSettlementErrorSchema,
  ConfirmSettlementInputSchema,
  ConfirmSettlementResultSchema,
  OrderEventInputSchema,
  OrderEventTypeSchema,
} from '@fluvo/schemas';

const SETTLEMENT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaa501';
const SHIFT_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaf01';
const USER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa01';
const OWNER = 'user:0a11ce00-0000-4000-8000-0000000000a1';

const base = {
  settlement_id: SETTLEMENT_ID,
  role: 'owner',
  actor: OWNER,
  confirmed_by: USER_ID,
} as const;

describe('ConfirmSettlementInputSchema — accepts the valid confirm shapes (red until Phase 3)', () => {
  it('accepts a plain confirmation (no discrepancy)', () => {
    expect(ConfirmSettlementInputSchema.safeParse(base).success).toBe(true);
  });

  it('accepts a close-with-discrepancy carrying a reason', () => {
    expect(
      ConfirmSettlementInputSchema.safeParse({
        ...base,
        discrepancy_reason: 'Fehlbetrag akzeptiert (erfundener Beleg)',
      }).success,
    ).toBe(true);
  });
});

describe('ConfirmSettlementInputSchema — rejects invalid shapes (strict)', () => {
  it('rejects an unknown field', () => {
    expect(ConfirmSettlementInputSchema.safeParse({ ...base, surprise: true }).success).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(ConfirmSettlementInputSchema.safeParse({ ...base, role: 'driver' }).success).toBe(false);
  });
});

describe('ConfirmSettlementErrorSchema / ResultSchema', () => {
  const ERRORS = [
    'forbidden',
    'not_found',
    'discrepancy_reason_required',
    'already_confirmed',
    'invalid_input',
  ] as const;

  it.each(ERRORS)('accepts error %s', (error) => {
    expect(ConfirmSettlementErrorSchema.safeParse(error).success).toBe(true);
  });

  it('accepts an already_confirmed result carrying the stored state (Review 3)', () => {
    expect(
      ConfirmSettlementResultSchema.safeParse({
        ok: false,
        error: 'already_confirmed',
        settlement_id: SETTLEMENT_ID,
        self_confirmed: false,
        closed_with_discrepancy: false,
      }).success,
    ).toBe(true);
  });

  it('accepts an ok result with self_confirmed and closed_with_discrepancy flags', () => {
    expect(
      ConfirmSettlementResultSchema.safeParse({
        ok: true,
        settlement_id: SETTLEMENT_ID,
        self_confirmed: false,
        closed_with_discrepancy: false,
        changed: true,
      }).success,
    ).toBe(true);
  });
});

describe('OrderEventTypeSchema — counter.settlement_confirmed (red until Phase 3 adds it)', () => {
  it('accepts counter.settlement_confirmed', () => {
    expect(OrderEventTypeSchema.safeParse('counter.settlement_confirmed').success).toBe(true);
  });

  it('accepts the confirmation event with a personenfrei payload (no comment/reason)', () => {
    const result = OrderEventInputSchema.safeParse({
      type: 'counter.settlement_confirmed',
      actor: OWNER,
      payload: {
        settlement_id: SETTLEMENT_ID,
        shift_id: SHIFT_ID,
        self_confirmed: false,
        closed_with_discrepancy: true,
        expected_cash_cents: 4550,
        reported_cash_cents: 4100,
      },
    });
    expect(result.success).toBe(true);
  });
});
