import { describe, expect, it } from 'vitest';
// AP-024, Plan B3, ADR 0023 Punkt 2/8: `payment_recorded` ENTFAELLT aus den Eingaben von `cancelOrder`
// und `amendOrder`. Der Server leitet den Zahlungsstand serverseitig aus den persistierten
// `order_collections` ab (unter der `FOR UPDATE`-Sperre) — statt einem vom Client gemeldeten Flag zu
// vertrauen (`security.md` „Berechtigungen vom Server"). Ein von aussen mitgegebenes `payment_recorded`
// wird deshalb vom strikten Schema ABGELEHNT; die Eingabe OHNE das Feld wird akzeptiert.
//
// ROT AUS DEM RICHTIGEN GRUND: Heute (AP-022/023) tragen beide Schemas `payment_recorded` noch als
// Pflichtfeld. Also ist die Eingabe OHNE das Feld jetzt ungueltig (soll gueltig werden) und die Eingabe
// MIT dem Feld jetzt gueltig (soll abgelehnt werden) — beide Erwartungen sind rot. Phase 3 entfernt das
// Feld aus den Schemas; dann werden sie gruen.
import { AmendOrderInputSchema, CancelOrderInputSchema } from '@fluvo/schemas';

const ORDER_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddd0001';
const ITEM_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddd00a1';
const VARIANT_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddd00b1';
const ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000d1';

describe('CancelOrderInputSchema — payment_recorded is removed (B3, ADR 0023 Punkt 2)', () => {
  const withoutFlag = {
    order_id: ORDER_ID,
    role: 'annahme',
    actor: ACTOR,
    reason: 'kunde_abgesagt',
  } as const;

  it('accepts a cancel input WITHOUT payment_recorded (server derives it from collections)', () => {
    expect(CancelOrderInputSchema.safeParse(withoutFlag).success).toBe(true);
  });

  it('rejects a cancel input that smuggles in payment_recorded (strict — a lied flag has no effect)', () => {
    expect(
      CancelOrderInputSchema.safeParse({ ...withoutFlag, payment_recorded: true }).success,
    ).toBe(false);
  });
});

describe('AmendOrderInputSchema — payment_recorded is removed (B3, ADR 0023 Punkt 2)', () => {
  const withoutFlag = {
    order_id: ORDER_ID,
    role: 'annahme',
    actor: ACTOR,
    idempotency_key: 'amend-b3-1',
    items: [{ item_id: ITEM_ID, variant_id: VARIANT_ID, quantity: 1 }],
  } as const;

  it('accepts an amend input WITHOUT payment_recorded', () => {
    expect(AmendOrderInputSchema.safeParse(withoutFlag).success).toBe(true);
  });

  it('rejects an amend input that smuggles in payment_recorded (strict)', () => {
    expect(
      AmendOrderInputSchema.safeParse({ ...withoutFlag, payment_recorded: false }).success,
    ).toBe(false);
  });
});
