import { describe, expect, it } from 'vitest';
// AP-024, Plan B6: Lese-Projektionen (FA-16-T33/T28, K3-T24/T15). Kleine, echte Schemas (kein Stub) —
// Vorsorge fuer die typisierten Ergebnisse der Kern-Lesefunktionen. Diese Schema-Tests sind gruen; die
// ROTEN Tests der Scheibe liegen bei den Lesefunktionen selbst (DB-Tests, Stub wirft).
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
