import { describe, expect, it } from 'vitest';
// AP-023, Plan B1/B6: Eingabe/Ergebnis von `recordReprintDecision` (FA-11 Runde 64, ADR 0022 Punkt 9).
// Protokolliert die Wahl aus dem nicht wegklickbaren Hinweis nach Betragsaenderung eines gedruckten
// Liefer-Bons — `printed` | `driver_informed`, actor-ID, personenfrei.
//
// Pruefrunde 1 (SOLLTE 4/5): `idempotency_key` ist PFLICHT (schreibender Befehl, versprochene
// Idempotenz greift sonst nicht). `to_total_cents` steht NICHT mehr in der Eingabe — der Server liest
// die aktuelle Summe aus dem Bestellkopf (`orders.total_cents`); nur `from_total_cents` (Stand des
// gedruckten Bons) kommt von aussen.
import {
  ReprintDecisionErrorSchema,
  ReprintDecisionInputSchema,
  ReprintDecisionResultSchema,
  ReprintDecisionSchema,
} from '@fluvo/schemas';

const ORDER_ID = '77777777-7777-4777-8777-777777777777';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000077';
const base = {
  order_id: ORDER_ID,
  actor: ACTOR,
  decision: 'printed',
  from_total_cents: 2000,
  idempotency_key: 'reprint-dev-1',
} as const;

describe('ReprintDecisionSchema — the two choices from the mandatory hint', () => {
  it('accepts printed', () => {
    expect(ReprintDecisionSchema.safeParse('printed').success).toBe(true);
  });
  it('accepts driver_informed', () => {
    expect(ReprintDecisionSchema.safeParse('driver_informed').success).toBe(true);
  });
  it('rejects an unknown decision', () => {
    expect(ReprintDecisionSchema.safeParse('ignored').success).toBe(false);
  });
});

describe('ReprintDecisionInputSchema — accepts the valid shapes', () => {
  it('accepts a printed decision with from_total and a key', () => {
    expect(ReprintDecisionInputSchema.safeParse(base).success).toBe(true);
  });

  it('accepts a driver_informed decision', () => {
    expect(
      ReprintDecisionInputSchema.safeParse({ ...base, decision: 'driver_informed' }).success,
    ).toBe(true);
  });
});

describe('ReprintDecisionInputSchema — rejects invalid shapes', () => {
  it('requires idempotency_key (writing command must be idempotent)', () => {
    const { idempotency_key, ...withoutKey } = base;
    void idempotency_key;
    expect(ReprintDecisionInputSchema.safeParse(withoutKey).success).toBe(false);
  });

  it('rejects to_total_cents in the input (the server reads it from the order head)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, to_total_cents: 3250 }).success).toBe(
      false,
    );
  });

  it('rejects an unknown field (strict)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, surprise: true }).success).toBe(false);
  });

  it('rejects a non-integer from_total_cents (money is integer cents)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, from_total_cents: 20.5 }).success).toBe(
      false,
    );
  });

  it('rejects an invalid actor (name instead of id)', () => {
    expect(ReprintDecisionInputSchema.safeParse({ ...base, actor: 'Mustermann' }).success).toBe(
      false,
    );
  });
});

describe('ReprintDecisionErrorSchema / ResultSchema', () => {
  it('accepts not_found and invalid_input', () => {
    expect(ReprintDecisionErrorSchema.safeParse('not_found').success).toBe(true);
    expect(ReprintDecisionErrorSchema.safeParse('invalid_input').success).toBe(true);
  });

  it('accepts an ok result with changed', () => {
    expect(ReprintDecisionResultSchema.safeParse({ ok: true, changed: true }).success).toBe(true);
  });

  it('accepts a typed error result', () => {
    expect(ReprintDecisionResultSchema.safeParse({ ok: false, error: 'not_found' }).success).toBe(
      true,
    );
  });
});
