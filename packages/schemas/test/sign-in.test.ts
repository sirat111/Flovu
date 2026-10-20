import { describe, expect, it } from 'vitest';
import { SignInResultSchema } from '@fluvo/schemas';

// SignInResult (ADR 0036 D1): die Anmeldung oeffnet keine Schicht mehr. Das Ergebnis traegt deshalb
// KEIN `shift_id`. Der Ok-Zweig ist ein `.strict()`-Objekt, also ist ein mitgeschicktes `shift_id` ein
// unbekanntes Feld und wird abgelehnt. Der Fehlerzweig bleibt unberuehrt.

const USER_ID = '0a11ce00-0000-4000-8000-000000000001';

describe('SignInResultSchema (no shift_id, ADR 0036)', () => {
  it('accepts an ok result without a shift_id', () => {
    const result = SignInResultSchema.safeParse({
      ok: true,
      session_token: 'erfundenes-sitzungstoken',
      user_id: USER_ID,
      role: 'annahme',
    });
    expect(result.success).toBe(true);
  });

  it('rejects an ok result that still carries a shift_id (removed field, strict)', () => {
    const result = SignInResultSchema.safeParse({
      ok: true,
      session_token: 'erfundenes-sitzungstoken',
      user_id: USER_ID,
      role: 'annahme',
      shift_id: USER_ID,
    });
    expect(result.success).toBe(false);
  });
});
