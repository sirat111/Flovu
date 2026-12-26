import { describe, expect, it } from 'vitest';
import { checkOperatorE2eEnv, OPERATOR_E2E_HOST } from '../operator-env.mjs';

// Die Browser-Tests laufen immer mit eingeschaltetem Betreiber-Bereich. Mit Umgebungsdatei muss sie Rolle, Passwort
// und Schlüssel des Bereichs setzen; fehlt etwas, soll die Meldung früh und verständlich kommen und nur Namen nennen.

const KEY = Buffer.alloc(32, 7).toString('base64url');
const COMPLETE = {
  FLOVU_OPERATOR_USER: 'fluvo_operator',
  FLOVU_OPERATOR_PASSWORD: 'erfundenes-rollen-passwort',
  FLOVU_OPERATOR_TOTP_KEY: KEY,
};

describe('checkOperatorE2eEnv', () => {
  it('nimmt eine vollständige Umgebung an', () => {
    expect(checkOperatorE2eEnv(COMPLETE)).toEqual({ ok: true });
  });

  it('nennt jede fehlende oder leere Einstellung beim Namen', () => {
    const result = checkOperatorE2eEnv({
      FLOVU_OPERATOR_USER: 'fluvo_operator',
      FLOVU_OPERATOR_PASSWORD: '',
    });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('FLOVU_OPERATOR_PASSWORD');
    expect(result.message).toContain('FLOVU_OPERATOR_TOTP_KEY');
    expect(result.message).not.toContain('FLOVU_OPERATOR_USER,');
  });

  it('weist einen Schlüssel in falscher Form ab, ohne ihn zu zeigen', () => {
    const result = checkOperatorE2eEnv({ ...COMPLETE, FLOVU_OPERATOR_TOTP_KEY: 'zu-kurz' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('FLOVU_OPERATOR_TOTP_KEY');
    expect(result.message).not.toContain('zu-kurz');
  });

  it('weist eine andere Rolle ab', () => {
    const result = checkOperatorE2eEnv({ ...COMPLETE, FLOVU_OPERATOR_USER: 'fluvo_app' });
    expect(result.ok).toBe(false);
    expect(result.message).toContain('FLOVU_OPERATOR_USER');
  });

  it('verlangt keinen Rechnernamen: den setzt der Lauf selbst', () => {
    expect(OPERATOR_E2E_HOST).toBe('operator.localhost');
    expect(checkOperatorE2eEnv({ ...COMPLETE, FLOVU_OPERATOR_HOST: undefined })).toEqual({
      ok: true,
    });
  });
});
