import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das Actor-Schema (AP-017). Der Akteur eines Ereignisses ist eine reine ID:
// `user:<id>` | `device:<id>` | `voice` | `system` (K5/fluvo-core-domain). Kein Name, kein Freitext.
// Rot aus dem richtigen Grund, solange `@fluvo/schemas` kein `ActorSchema` exportiert (Phase 3).
import { ActorSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const USER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';
const DEVICE_ID = 'bbbbbbbb-0000-4000-8000-000000000002';

describe('ActorSchema', () => {
  it('accepts user:<id>, device:<id>, voice and system', () => {
    for (const actor of [`user:${USER_ID}`, `device:${DEVICE_ID}`, 'voice', 'system']) {
      expect(ActorSchema.safeParse(actor).success).toBe(true);
    }
  });

  it('rejects an unknown actor word', () => {
    expect(ActorSchema.safeParse('boss').success).toBe(false);
  });

  it('rejects user: / device: without an id', () => {
    expect(ActorSchema.safeParse('user:').success).toBe(false);
    expect(ActorSchema.safeParse('device:').success).toBe(false);
  });

  it('rejects a name instead of an id (no personal data in the actor)', () => {
    expect(ActorSchema.safeParse('user:Mustermann').success).toBe(false);
  });
});
