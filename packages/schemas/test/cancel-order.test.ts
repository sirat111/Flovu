import { describe, expect, it } from 'vitest';
// AP-022, Plan B1: Eingabe des Kern-Befehls `cancelOrder` (eigener, protokollierter Storno-Pfad).
// `.strict()`, Pflicht-Grund aus der Storno-Grundliste, optionaler Freitext ≤ 200, das
// Rechte-Merkmal `payment_recorded` (nicht persistiert — architect-Entscheidung 3) und ein
// optionaler `idempotency_key`. Rolle und Akteur getrennt (Muster menu-commands.ts). Verhaltenstest
// an der Schemagrenze. Rot aus dem richtigen Grund, solange `@fluvo/schemas` das Schema nicht hat.
import { CancelOrderInputSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ORDER_ID = '55555555-5555-4555-8555-555555555555';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000003';

const base = {
  order_id: ORDER_ID,
  role: 'owner',
  actor: ACTOR,
  reason: 'kunde_abgesagt',
  payment_recorded: false,
} as const;

describe('CancelOrderInputSchema', () => {
  it('accepts a valid cancellation input', () => {
    expect(CancelOrderInputSchema.safeParse(base).success).toBe(true);
  });

  it('accepts an optional note up to 200 characters', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, note: 'x'.repeat(200) }).success).toBe(true);
  });

  it('accepts an optional idempotency_key', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, idempotency_key: 'cancel-1' }).success).toBe(
      true,
    );
  });

  it('rejects a note of 201 characters', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, note: 'x'.repeat(201) }).success).toBe(
      false,
    );
  });

  it('requires payment_recorded (the right is bound to it)', () => {
    const { payment_recorded, ...withoutPayment } = base;
    void payment_recorded;
    expect(CancelOrderInputSchema.safeParse(withoutPayment).success).toBe(false);
  });

  it('requires a reason', () => {
    const { reason, ...withoutReason } = base;
    void reason;
    expect(CancelOrderInputSchema.safeParse(withoutReason).success).toBe(false);
  });

  it('rejects an ended_unpaid-only reason (nicht_abgeholt)', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, reason: 'nicht_abgeholt' }).success).toBe(
      false,
    );
  });

  it('rejects an unknown field (strict)', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, surprise: true }).success).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, role: 'chef' }).success).toBe(false);
  });

  it('rejects an invalid actor (name instead of id)', () => {
    expect(CancelOrderInputSchema.safeParse({ ...base, actor: 'Mustermann' }).success).toBe(false);
  });
});
