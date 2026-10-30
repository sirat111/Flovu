import { describe, expect, it } from 'vitest';
import { HealthOkSchema, HealthResponseSchema } from '@fluvo/schemas';

// Antwort von `GET /api/health`: `{ ok: true }`, wenn fluvo samt Datenbank antwortet, sonst (503)
// `{ ok: false }`. Als „erreichbar“ zählt für das Tablet nur die Form `{ ok: true }` (HealthOkSchema) —
// ein Anmeldeportal liefert oft anderes JSON.

describe('HealthResponseSchema', () => {
  it('nimmt beide Antworten an', () => {
    expect(HealthResponseSchema.parse({ ok: true })).toEqual({ ok: true });
    expect(HealthResponseSchema.parse({ ok: false })).toEqual({ ok: false });
  });

  it('lehnt andere Formen ab', () => {
    expect(HealthResponseSchema.safeParse({}).success).toBe(false);
    expect(HealthResponseSchema.safeParse({ ok: 'ja' }).success).toBe(false);
  });
});

describe('HealthOkSchema', () => {
  it('nimmt nur `{ ok: true }` an', () => {
    expect(HealthOkSchema.safeParse({ ok: true }).success).toBe(true);
    expect(HealthOkSchema.safeParse({ ok: false }).success).toBe(false);
  });
});
