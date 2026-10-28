import { describe, expect, it } from 'vitest';
import { ErrorCodeResponseSchema, InvalidInputResponseSchema } from '@fluvo/schemas';

// Antwort 400 der HTTP-Grenze (ADR 0025): `{ error: 'invalid_input', issues?: [{ path, code }] }`. Die
// Prüfung des Bodys nennt Feldpfade und Zod-Codes, nie Werte; eine Ablehnung des Kerns mit
// `invalid_input` (etwa die Obergrenze der Summe) kommt ohne `issues`. Eine Definition für Server und
// Oberfläche.

describe('InvalidInputResponseSchema', () => {
  it('nimmt die Antwort mit Feldpfaden und Codes an', () => {
    const parsed = InvalidInputResponseSchema.parse({
      error: 'invalid_input',
      issues: [
        { path: 'contact_name', code: 'too_big' },
        { path: 'items.0.quantity', code: 'too_small' },
      ],
    });
    expect(parsed.issues?.map((issue) => issue.path)).toEqual(['contact_name', 'items.0.quantity']);
  });

  it('nimmt die Antwort ohne Feldpfade an', () => {
    expect(InvalidInputResponseSchema.safeParse({ error: 'invalid_input' }).success).toBe(true);
  });

  it('lehnt einen anderen Fehlercode ab', () => {
    expect(InvalidInputResponseSchema.safeParse({ error: 'not_found' }).success).toBe(false);
  });

  it('lehnt fremde Felder ab (kein Wert der Eingabe in der Antwort)', () => {
    expect(
      InvalidInputResponseSchema.safeParse({
        error: 'invalid_input',
        issues: [{ path: 'contact_name', code: 'too_big', input: 'x' }],
      }).success,
    ).toBe(false);
    expect(
      InvalidInputResponseSchema.safeParse({ error: 'invalid_input', message: 'x' }).success,
    ).toBe(false);
  });
});

describe('ErrorCodeResponseSchema', () => {
  // Fehlerantworten ohne Einzelheiten (404 `not_found`, 403 `forbidden_origin`): nur der Code zählt.
  it('liest den Code einer Fehlerantwort', () => {
    expect(ErrorCodeResponseSchema.parse({ error: 'forbidden_origin' })).toEqual({
      error: 'forbidden_origin',
    });
  });

  it('lehnt eine Antwort ohne Code ab', () => {
    expect(ErrorCodeResponseSchema.safeParse({ message: 'Route not found' }).success).toBe(false);
    expect(ErrorCodeResponseSchema.safeParse({ error: '' }).success).toBe(false);
  });
});
