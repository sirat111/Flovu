import { describe, expect, it } from 'vitest';
// Lese-Projektion (FA-16-T33, K3-T24): kleines Schema fuer das typisierte Ergebnis der
// Kern-Lesefunktion. Ihr Verhalten selbst pruefen die DB-Tests.
import { UnclosedBusinessDaySchema } from '@fluvo/schemas';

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
