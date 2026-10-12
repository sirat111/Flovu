import { describe, expect, it } from 'vitest';
// AP-024, Plan B1: Schicht-Status und Eingabe/Ergebnis von `beginShift` (FA-19, K5 `staff_shifts`,
// ADR 0023 Punkt 9/10). Verhaltenstest an der Schemagrenze.
//
// ROT AUS DEM RICHTIGEN GRUND: `BeginShiftInputSchema` ist in Phase 2 ein Stub (`z.never()`) — die
// echte strikte Form fehlt noch, deshalb sind die „akzeptiert eine gueltige Eingabe"-Faelle rot. Phase 3
// baut die echte Form (Muster create-order.ts), dann werden sie gruen; die „lehnt … ab"-Faelle bleiben
// gruen (z.never lehnt in Phase 2 ohnehin alles ab).
import {
  BeginShiftErrorSchema,
  BeginShiftInputSchema,
  BeginShiftResultSchema,
  ShiftStatusSchema,
} from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs (keine Personendaten).
const USER_ID = '77777777-7777-4777-8777-777777777701';
const DEVICE_ID = '77777777-7777-4777-8777-7777777777d1';
const SHIFT_ID = '77777777-7777-4777-8777-7777777777f1';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000077';

const validInput = {
  user_id: USER_ID,
  device_id: DEVICE_ID,
  actor: ACTOR,
} as const;

describe('ShiftStatusSchema', () => {
  it('accepts open and closed', () => {
    expect(ShiftStatusSchema.safeParse('open').success).toBe(true);
    expect(ShiftStatusSchema.safeParse('closed').success).toBe(true);
  });

  it('rejects an unknown status', () => {
    expect(ShiftStatusSchema.safeParse('paused').success).toBe(false);
  });
});

describe('BeginShiftInputSchema — accepts the valid shift shape (red until Phase 3 builds it)', () => {
  it('accepts a person with a device', () => {
    expect(BeginShiftInputSchema.safeParse(validInput).success).toBe(true);
  });

  it('accepts a person without a device (device optional)', () => {
    const { device_id, ...withoutDevice } = validInput;
    void device_id;
    expect(BeginShiftInputSchema.safeParse(withoutDevice).success).toBe(true);
  });
});

describe('BeginShiftInputSchema — rejects invalid shapes (strict)', () => {
  it('rejects an unknown field', () => {
    expect(BeginShiftInputSchema.safeParse({ ...validInput, started_at: 'now' }).success).toBe(
      false,
    );
  });

  it('rejects an actor that is a name, not an id', () => {
    expect(BeginShiftInputSchema.safeParse({ ...validInput, actor: 'Mustermann' }).success).toBe(
      false,
    );
  });
});

describe('BeginShiftErrorSchema / ResultSchema', () => {
  it('accepts invalid_input as the only error of this slice', () => {
    expect(BeginShiftErrorSchema.safeParse('invalid_input').success).toBe(true);
    expect(BeginShiftErrorSchema.safeParse('no_active_shift').success).toBe(false);
  });

  it('accepts an ok result with shift_id, business_date, open status and changed', () => {
    expect(
      BeginShiftResultSchema.safeParse({
        ok: true,
        shift_id: SHIFT_ID,
        business_date: '2026-10-08',
        status: 'open',
        changed: true,
      }).success,
    ).toBe(true);
  });

  it('rejects an ok result without changed (dedup flag is mandatory)', () => {
    expect(
      BeginShiftResultSchema.safeParse({
        ok: true,
        shift_id: SHIFT_ID,
        business_date: '2026-10-08',
        status: 'open',
      }).success,
    ).toBe(false);
  });

  it('rejects an ok result whose business_date is not an ISO date', () => {
    expect(
      BeginShiftResultSchema.safeParse({
        ok: true,
        shift_id: SHIFT_ID,
        business_date: '08.10.2026',
        status: 'open',
        changed: true,
      }).success,
    ).toBe(false);
  });

  it('accepts a typed error result', () => {
    expect(BeginShiftResultSchema.safeParse({ ok: false, error: 'invalid_input' }).success).toBe(
      true,
    );
  });
});
