import { describe, expect, it } from 'vitest';
import {
  OrderEventInputSchema,
  OrderEventTypeSchema,
  RecordOperatorAccessInputSchema,
} from '@fluvo/schemas';

// Beginn und Ende eines Betreiber-Zugriffs im Event-Log des Restaurants (ADR 0075 Punkt 4): zwei eigene Arten ohne
// Bestellbezug. Die Eingabe des Kern-Befehls kennt nur, ob begonnen oder beendet, und das Konto; den Akteur bildet der
// Befehl selbst. Erfundene IDs.

const ACCOUNT = 'cccccccc-0000-4000-8000-000000000075';

describe('OrderEventTypeSchema knows the operator access', () => {
  it.each(['operator.entered', 'operator.left'])('accepts %s', (type) => {
    expect(OrderEventTypeSchema.safeParse(type).success).toBe(true);
  });

  it('accepts an entry of the operator without order and without payload', () => {
    for (const type of ['operator.entered', 'operator.left']) {
      expect(
        OrderEventInputSchema.safeParse({ type, actor: `operator:${ACCOUNT}` }).success,
        type,
      ).toBe(true);
    }
  });

  it('knows no other operator kind', () => {
    expect(OrderEventTypeSchema.safeParse('operator.paused').success).toBe(false);
  });
});

describe('RecordOperatorAccessInputSchema', () => {
  it.each(['entered', 'left'] as const)('accepts %s with an account id', (event) => {
    expect(RecordOperatorAccessInputSchema.parse({ event, account_id: ACCOUNT })).toEqual({
      event,
      account_id: ACCOUNT,
    });
  });

  it('rejects any other event', () => {
    for (const event of ['started', 'ended', 'operator.entered', '', null]) {
      expect(
        RecordOperatorAccessInputSchema.safeParse({ event, account_id: ACCOUNT }).success,
        String(event),
      ).toBe(false);
    }
  });

  it('rejects an account id that is not a uuid', () => {
    for (const accountId of ['not-a-uuid', `operator:${ACCOUNT}`, '', 75]) {
      expect(
        RecordOperatorAccessInputSchema.safeParse({ event: 'entered', account_id: accountId })
          .success,
        String(accountId),
      ).toBe(false);
    }
  });

  it('rejects missing fields', () => {
    expect(RecordOperatorAccessInputSchema.safeParse({ event: 'entered' }).success).toBe(false);
    expect(RecordOperatorAccessInputSchema.safeParse({ account_id: ACCOUNT }).success).toBe(false);
  });

  // Der Akteur kommt nie vom Aufrufer; auch keine Payload, keine Bestellung, kein Restaurant.
  it.each([
    ['actor', 'user:aaaaaaaa-0000-4000-8000-000000000001'],
    ['payload', { note: 'erfunden' }],
    ['order_id', 'bbbbbbbb-0000-4000-8000-000000000002'],
    ['tenant_id', 'dddddddd-0000-4000-8000-000000000004'],
    ['idempotency_key', 'operator-access-erfunden-0001'],
  ])('rejects the extra field %s', (field, value) => {
    expect(
      RecordOperatorAccessInputSchema.safeParse({
        event: 'entered',
        account_id: ACCOUNT,
        [field]: value,
      }).success,
    ).toBe(false);
  });
});
