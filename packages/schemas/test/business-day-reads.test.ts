import { describe, expect, it } from 'vitest';
// Lese-Projektionen (FA-16-T33/T28, K3-T24/T15): kleine Schemas fuer die typisierten Ergebnisse der
// Kern-Lesefunktionen. Das Verhalten der Lesefunktionen selbst pruefen die DB-Tests.
import { EndReasonActorCountSchema, UnclosedBusinessDaySchema } from '@fluvo/schemas';

describe('UnclosedBusinessDaySchema', () => {
  it('accepts a bare business_date', () => {
    expect(UnclosedBusinessDaySchema.safeParse({ business_date: '2026-10-07' }).success).toBe(true);
  });

  it('rejects an unknown field (strict)', () => {
    expect(
      UnclosedBusinessDaySchema.safeParse({ business_date: '2026-10-07', closed: false }).success,
    ).toBe(false);
  });
});

describe('EndReasonActorCountSchema', () => {
  it('accepts a per-actor count of ended_unpaid and cancelled', () => {
    expect(
      EndReasonActorCountSchema.safeParse({
        actor: 'user:0a11ce00-0000-4000-8000-0000000000c1',
        ended_unpaid: 2,
        cancelled: 1,
      }).success,
    ).toBe(true);
  });

  it('rejects negative counts', () => {
    expect(
      EndReasonActorCountSchema.safeParse({
        actor: 'user:0a11ce00-0000-4000-8000-0000000000c1',
        ended_unpaid: -1,
        cancelled: 0,
      }).success,
    ).toBe(false);
  });
});
