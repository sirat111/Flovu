import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer UserRoleSchema (AP-018, architect-Entscheidung 2). Die Rolle eines Bearbeiters
// ist getrennt vom Audit-Akteur: `owner | annahme`. Sie ist KEINE ID und KEIN Freitext. Rot aus dem
// richtigen Grund, solange `@fluvo/schemas` kein `UserRoleSchema` exportiert (Phase 3).
import { UserRoleSchema } from '@fluvo/schemas';

describe('UserRoleSchema', () => {
  it('accepts the two pilot roles owner and annahme', () => {
    expect(UserRoleSchema.safeParse('owner').success).toBe(true);
    expect(UserRoleSchema.safeParse('annahme').success).toBe(true);
  });

  it('rejects any other role word', () => {
    for (const word of ['betreiber', 'admin', 'kitchen', 'driver', '']) {
      expect(UserRoleSchema.safeParse(word).success).toBe(false);
    }
  });
});
