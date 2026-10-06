import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer TaxRateSchema (AP-018, Entscheidung Sirat 2026-10-06: im Piloten `standard`
// (19 %) und `reduced` (7 %)). Steuersatz je Artikel ist eine String-Literal-Union aus dem Schema,
// kein freier String und kein Prozentwert. Rot aus dem richtigen Grund, solange `@fluvo/schemas`
// kein `TaxRateSchema` exportiert (Phase 3).
import { TaxRateSchema } from '@fluvo/schemas';

describe('TaxRateSchema', () => {
  it('accepts the two pilot tax rates standard and reduced', () => {
    expect(TaxRateSchema.safeParse('standard').success).toBe(true);
    expect(TaxRateSchema.safeParse('reduced').success).toBe(true);
  });

  it('rejects a numeric percent or any other value (not a free string)', () => {
    for (const value of ['19', '7', '0.19', 'zero', 'super_reduced', '']) {
      expect(TaxRateSchema.safeParse(value).success).toBe(false);
    }
  });
});
