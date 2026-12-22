import { describe, expect, it } from 'vitest';
import {
  ActorSchema,
  actorKindOf,
  HistoryActorKindSchema,
  OrderHistoryEntrySchema,
  OwnerLogActorSchema,
} from '@fluvo/schemas';

// Der Betreiber als Akteur (ADR 0075 Punkt 3): `operator:<Konto-ID>`, eine eigene Art `operator` für die Lesewege. Die
// Konto-ID ist kein Gästedatum; ein Name steht nie im Akteur. Erfundene, erkennbar unechte IDs.

const ACCOUNT_ID = '7e57e57e-0000-4000-8000-0000000000a1';

describe('ActorSchema with the operator', () => {
  it('accepts operator:<id>', () => {
    expect(ActorSchema.safeParse(`operator:${ACCOUNT_ID}`).success).toBe(true);
    expect(ActorSchema.safeParse(`operator:${ACCOUNT_ID.toUpperCase()}`).success).toBe(true);
  });

  it.each([
    'operator',
    'operator:',
    'operator:abc',
    'operator:Betreiber',
    `operator:${ACCOUNT_ID}x`,
    `operator: ${ACCOUNT_ID}`,
    `operator:${ACCOUNT_ID}:${ACCOUNT_ID}`,
    `Operator:${ACCOUNT_ID}`,
    `admin:${ACCOUNT_ID}`,
    `owner:${ACCOUNT_ID}`,
    `operators:${ACCOUNT_ID}`,
  ])('still rejects %s', (actor) => {
    expect(ActorSchema.safeParse(actor).success).toBe(false);
  });

  it('keeps the known actors', () => {
    for (const actor of [`user:${ACCOUNT_ID}`, `device:${ACCOUNT_ID}`, 'voice', 'system']) {
      expect(ActorSchema.safeParse(actor).success, actor).toBe(true);
    }
  });
});

describe('the operator as a kind of actor', () => {
  it('is a kind of its own in the history', () => {
    expect(HistoryActorKindSchema.options).toContain('operator');
  });

  it('actorKindOf names operator:<id> as operator, not as a person', () => {
    expect(actorKindOf(ActorSchema.parse(`operator:${ACCOUNT_ID}`))).toBe('operator');
    expect(actorKindOf(ActorSchema.parse(`user:${ACCOUNT_ID}`))).toBe('staff');
  });

  it('a history entry and an owner log actor may carry the kind operator', () => {
    expect(
      OrderHistoryEntrySchema.safeParse({
        type: 'order.acknowledged',
        occurred_at: '2026-10-06T10:00:00.000Z',
        actor_kind: 'operator',
        reason_code: null,
      }).success,
    ).toBe(true);
    expect(
      OwnerLogActorSchema.safeParse({ kind: 'operator', name: null, role: null }).success,
    ).toBe(true);
  });
});
