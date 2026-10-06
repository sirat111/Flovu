import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer den reinen Rechte-Guard der Kartenpflege (AP-018, architect-Entscheidung 2,
// FA-12). Preise/Steuer/Allergene aendern und Artikel anlegen darf NUR der Inhaber (`owner`);
// „momentan aus" und Archivieren duerfen Inhaber UND Annahme; Wiederherstellen nur der Inhaber.
// Verbotene Aktionen liefern ein typisiertes `forbidden` (kein Werfen). Rot aus dem richtigen Grund,
// solange `@fluvo/core` `assertMenuEditRole` noch nicht exportiert (Phase 3).
import { assertMenuEditRole } from '@fluvo/core';
import { ActorSchema, UserRoleSchema } from '@fluvo/schemas';

const CASES: ReadonlyArray<{
  readonly role: 'owner' | 'annahme';
  readonly action:
    | 'create'
    | 'change_price'
    | 'change_tax_rate'
    | 'change_allergens'
    | 'set_availability'
    | 'archive'
    | 'restore';
  readonly allowed: boolean;
}> = [
  { role: 'owner', action: 'create', allowed: true },
  { role: 'annahme', action: 'create', allowed: false },
  { role: 'owner', action: 'change_price', allowed: true },
  { role: 'annahme', action: 'change_price', allowed: false },
  { role: 'owner', action: 'change_tax_rate', allowed: true },
  { role: 'annahme', action: 'change_tax_rate', allowed: false },
  { role: 'owner', action: 'change_allergens', allowed: true },
  { role: 'annahme', action: 'change_allergens', allowed: false },
  { role: 'owner', action: 'set_availability', allowed: true },
  { role: 'annahme', action: 'set_availability', allowed: true },
  { role: 'owner', action: 'archive', allowed: true },
  { role: 'annahme', action: 'archive', allowed: true },
  { role: 'owner', action: 'restore', allowed: true },
  { role: 'annahme', action: 'restore', allowed: false },
];

describe('assertMenuEditRole', () => {
  it.each(CASES)('role $role on action $action → allowed=$allowed', ({ role, action, allowed }) => {
    const result = assertMenuEditRole(role, action);
    expect(result.ok).toBe(allowed);
    if (!result.ok) {
      expect(result.error).toBe('forbidden');
    }
  });
});

describe('role is separate from the audit actor (ActorSchema stays a pure id)', () => {
  it('a role word is not a valid actor', () => {
    expect(ActorSchema.safeParse('owner').success).toBe(false);
    expect(ActorSchema.safeParse('annahme').success).toBe(false);
  });

  it('an actor id is not a valid role', () => {
    expect(UserRoleSchema.safeParse('user:0a11ce00-0000-4000-8000-000000000001').success).toBe(
      false,
    );
  });
});
