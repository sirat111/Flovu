import { describe, expect, it } from 'vitest';
// Verhaltenstest fuer das Actor-Schema. Der Akteur eines Ereignisses ist eine reine ID:
// `user:<id>` | `device:<id>` | `operator:<id>` | `voice` | `website` | `system` (K5/fluvo-core-domain). Kein Name, kein Freitext.
import {
  ActorSchema,
  actorKindOf,
  HistoryActorKindSchema,
  OrderHistoryEntrySchema,
  OwnerLogActorSchema,
} from '@fluvo/schemas';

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

// Die Website als Akteur (ADR 0081 Punkt 1): das blosse Wort `website`, ohne Kennung. Es handelt kein einzelner Mensch
// und kein Geraet, sondern der Kanal; darum hat die Website eine eigene Art neben `voice` und `system`.
describe('the website as an actor', () => {
  it('accepts website', () => {
    expect(ActorSchema.safeParse('website').success).toBe(true);
  });

  it.each([
    `website:${USER_ID}`,
    'website:',
    'Website',
    'websites',
    ' website',
    'web',
    `user:${USER_ID}website`,
  ])('rejects %j', (actor) => {
    expect(ActorSchema.safeParse(actor).success).toBe(false);
  });

  it('is a kind of its own, not a person, device or the voice agent', () => {
    expect(HistoryActorKindSchema.options).toContain('website');
    expect(actorKindOf(ActorSchema.parse('website'))).toBe('website');
  });

  it('a history entry and an owner log actor may carry the kind website', () => {
    expect(
      OrderHistoryEntrySchema.safeParse({
        type: 'order.created',
        occurred_at: '2026-10-06T10:00:00.000Z',
        actor_kind: 'website',
        reason_code: null,
        channel: 'website',
        manual_total: false,
      }).success,
    ).toBe(true);
    expect(OwnerLogActorSchema.safeParse({ kind: 'website', name: null, role: null }).success).toBe(
      true,
    );
  });
});
