import { describe, expect, it } from 'vitest';
import { CloseBusinessDayErrorSchema, CloseBusinessDayResultSchema } from '@fluvo/schemas';

// Ein kuenftiger Geschaeftstag laesst sich nicht abschliessen (FA-16, Q50).

describe('closeBusinessDay result — future_day', () => {
  it('knows the rejection', () => {
    expect(CloseBusinessDayErrorSchema.safeParse('future_day').success).toBe(true);
    expect(CloseBusinessDayResultSchema.safeParse({ ok: false, error: 'future_day' }).success).toBe(
      true,
    );
  });

  it('carries nothing beside the code', () => {
    expect(
      CloseBusinessDayResultSchema.safeParse({
        ok: false,
        error: 'future_day',
        open_due_orders: [],
      }).success,
    ).toBe(false);
  });
});
