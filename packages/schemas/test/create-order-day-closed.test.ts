import { describe, expect, it } from 'vitest';
import {
  CreateOrderErrorSchema,
  CreateOrderResultSchema,
  OrderPreviewErrorSchema,
} from '@fluvo/schemas';

// Ein abgeschlossener Geschaeftstag nimmt keine Bestellung mehr an (Q50). Der Code heisst wie beim Storno
// aus einem Endzustand: `day_closed`.

describe('createOrder result — day_closed', () => {
  it('knows the rejection', () => {
    expect(CreateOrderErrorSchema.safeParse('day_closed').success).toBe(true);
    expect(CreateOrderResultSchema.safeParse({ ok: false, error: 'day_closed' }).success).toBe(
      true,
    );
  });

  it('carries nothing beside the code', () => {
    expect(
      CreateOrderResultSchema.safeParse({
        ok: false,
        error: 'day_closed',
        business_date: '2026-11-07',
      }).success,
    ).toBe(false);
  });

  it('is not a verdict of the preview: the closing is decided when the order is written', () => {
    expect(OrderPreviewErrorSchema.safeParse('day_closed').success).toBe(false);
  });
});
