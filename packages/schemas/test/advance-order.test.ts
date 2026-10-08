import { describe, expect, it } from 'vitest';
// AP-022, Plan B1: Eingabe des Kern-Befehls `advanceOrder` (Vorwaerts-Ende aus `received`). Eine
// diskriminierte Union auf `to`: `delivered` | `handed_over` (ohne Grund) und `ended_unpaid`
// (mit Pflicht-Grund und optionalem Freitext ≤ 200). `.strict()` lehnt unbekannte Felder ab; Rolle
// und Akteur sind getrennte, serverseitige Eingaben (Muster menu-commands.ts). Verhaltenstest an der
// Schemagrenze. Rot aus dem richtigen Grund, solange `@fluvo/schemas` das Schema nicht exportiert.
import { AdvanceOrderInputSchema } from '@fluvo/schemas';

// Erfundene, erkennbar unechte IDs.
const ORDER_ID = '44444444-4444-4444-8444-444444444444';
const ACTOR = 'user:0a11ce00-0000-4000-8000-000000000002';

const base = { order_id: ORDER_ID, role: 'annahme', actor: ACTOR } as const;

describe('AdvanceOrderInputSchema — discriminated union on `to`', () => {
  it('accepts to: delivered without a reason', () => {
    expect(AdvanceOrderInputSchema.safeParse({ ...base, to: 'delivered' }).success).toBe(true);
  });

  it('accepts to: handed_over without a reason', () => {
    expect(AdvanceOrderInputSchema.safeParse({ ...base, to: 'handed_over' }).success).toBe(true);
  });

  it('accepts to: ended_unpaid with a fixed reason', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'ended_unpaid', reason: 'nicht_abgeholt' })
        .success,
    ).toBe(true);
  });

  it('accepts an optional idempotency_key', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'delivered', idempotency_key: 'dev-1' })
        .success,
    ).toBe(true);
  });

  it('rejects an unknown target state', () => {
    expect(AdvanceOrderInputSchema.safeParse({ ...base, to: 'received' }).success).toBe(false);
    expect(AdvanceOrderInputSchema.safeParse({ ...base, to: 'cancelled' }).success).toBe(false);
  });
});

describe('AdvanceOrderInputSchema — reason field belongs only to ended_unpaid', () => {
  it('rejects a reason on to: delivered (strict — no such field)', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'delivered', reason: 'nicht_abgeholt' })
        .success,
    ).toBe(false);
  });

  // Grund-PFLICHT und Code-Gueltigkeit entscheidet der Kern (checkEndReason), nicht das Schema:
  // das ended_unpaid-Glied nimmt `reason` als optionalen String an.
  it('accepts ended_unpaid without a reason (the command enforces the reason)', () => {
    expect(AdvanceOrderInputSchema.safeParse({ ...base, to: 'ended_unpaid' }).success).toBe(true);
  });

  it('accepts a free-form reason string (the command validates the code)', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'ended_unpaid', reason: 'kunde_abgesagt' })
        .success,
    ).toBe(true);
  });
});

describe('AdvanceOrderInputSchema — note (freetext) only on ended_unpaid, max 200', () => {
  it('accepts a note up to 200 characters with reason sonstiges', () => {
    const note = 'x'.repeat(200);
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'ended_unpaid', reason: 'sonstiges', note })
        .success,
    ).toBe(true);
  });

  it('rejects a note of 201 characters', () => {
    const note = 'x'.repeat(201);
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'ended_unpaid', reason: 'sonstiges', note })
        .success,
    ).toBe(false);
  });

  it('rejects a note on to: delivered', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'delivered', note: 'nope' }).success,
    ).toBe(false);
  });
});

describe('AdvanceOrderInputSchema — strict (unknown fields rejected)', () => {
  it('rejects an unknown field', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, to: 'delivered', surprise: true }).success,
    ).toBe(false);
  });

  it('rejects an invalid role', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, role: 'chef', to: 'delivered' }).success,
    ).toBe(false);
  });

  it('rejects an invalid actor (name instead of id)', () => {
    expect(
      AdvanceOrderInputSchema.safeParse({ ...base, actor: 'Mustermann', to: 'delivered' }).success,
    ).toBe(false);
  });
});
