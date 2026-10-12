import { describe, expect, it } from 'vitest';
// AP-024, Plan B2: Eingabe/Ergebnis von `recordCollection` (FA-15, K3-T2, ADR 0023 Punkt 1).
// Verhaltenstest an der Schemagrenze.
//
// ROT AUS DEM RICHTIGEN GRUND: `RecordCollectionInputSchema` ist in Phase 2 ein Stub (`z.never()`) —
// die echte strikte Form (bar/Gutschein-Betraege, Schicht, Nachtrag-Marker) fehlt noch; die
// „akzeptiert …"-Faelle sind rot. Phase 3 baut sie; die „lehnt … ab"-Faelle bleiben gruen.
import {
  RecordCollectionErrorSchema,
  RecordCollectionInputSchema,
  RecordCollectionResultSchema,
} from '@fluvo/schemas';

const ORDER_ID = '88888888-8888-4888-8888-888888888801';
const SHIFT_ID = '88888888-8888-4888-8888-8888888888f1';
const USER_ID = '88888888-8888-4888-8888-8888888888a1';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000088';

const base = {
  order_id: ORDER_ID,
  shift_id: SHIFT_ID,
  collected_by: USER_ID,
  actor: ACTOR,
} as const;

describe('RecordCollectionInputSchema — accepts the valid collection shapes (red until Phase 3)', () => {
  it('accepts a cash collection (bar)', () => {
    expect(
      RecordCollectionInputSchema.safeParse({ ...base, cash_cents: 2200, voucher_cents: 0 })
        .success,
    ).toBe(true);
  });

  it('accepts a voucher-only collection (Gutschein, no cash)', () => {
    expect(
      RecordCollectionInputSchema.safeParse({ ...base, cash_cents: 0, voucher_cents: 2000 })
        .success,
    ).toBe(true);
  });

  it('accepts a part-voucher-part-cash collection (Gutschein + bar)', () => {
    expect(
      RecordCollectionInputSchema.safeParse({ ...base, cash_cents: 1000, voucher_cents: 2000 })
        .success,
    ).toBe(true);
  });

  it('accepts a late nachtrag with an actual occurred_at time (collected_late)', () => {
    expect(
      RecordCollectionInputSchema.safeParse({
        ...base,
        cash_cents: 2200,
        voucher_cents: 0,
        collected_late: true,
        occurred_at: '2026-10-08T17:30:00.000Z',
      }).success,
    ).toBe(true);
  });
});

describe('RecordCollectionInputSchema — rejects invalid shapes (strict)', () => {
  it('rejects a negative cash amount', () => {
    expect(
      RecordCollectionInputSchema.safeParse({ ...base, cash_cents: -1, voucher_cents: 0 }).success,
    ).toBe(false);
  });

  it('rejects an unknown field', () => {
    expect(
      RecordCollectionInputSchema.safeParse({
        ...base,
        cash_cents: 2200,
        voucher_cents: 0,
        tip_cents: 100,
      }).success,
    ).toBe(false);
  });

  it('rejects occurred_at without collected_late: true (no silent discard, Review 8)', () => {
    expect(
      RecordCollectionInputSchema.safeParse({
        ...base,
        cash_cents: 2200,
        voucher_cents: 0,
        occurred_at: '2026-10-08T17:30:00.000Z',
      }).success,
    ).toBe(false);
  });
});

describe('RecordCollectionErrorSchema / ResultSchema', () => {
  const ERRORS = [
    'not_found',
    'no_active_shift',
    'collector_mismatch',
    'not_counter_order',
    'invalid_transition',
    'already_collected',
    'invalid_input',
  ] as const;

  it.each(ERRORS)('accepts error %s', (error) => {
    expect(RecordCollectionErrorSchema.safeParse(error).success).toBe(true);
  });

  it('rejects an unknown error', () => {
    expect(RecordCollectionErrorSchema.safeParse('day_closed').success).toBe(false);
  });

  it('accepts an ok result: order handed_over, collected_late flag, changed', () => {
    expect(
      RecordCollectionResultSchema.safeParse({
        ok: true,
        order_id: ORDER_ID,
        status: 'handed_over',
        collected_late: false,
        changed: true,
      }).success,
    ).toBe(true);
  });

  it('accepts a typed error result', () => {
    expect(
      RecordCollectionResultSchema.safeParse({ ok: false, error: 'already_collected' }).success,
    ).toBe(true);
  });
});
