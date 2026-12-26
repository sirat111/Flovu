// Betreiber-Bereich im Ende-zu-Ende-Lauf. Der Lauf schaltet ihn immer ein (die Restaurant-App muss neben ihm
// unverändert arbeiten) und setzt den Rechnernamen selbst. Mit Umgebungsdatei müssen Rolle, Passwort und Schlüssel des
// zweiten Faktors dort stehen; diese Prüfung läuft vor Testdaten und Builds. Meldungen nennen nur Namen, nie Werte.

export const OPERATOR_E2E_HOST = 'operator.localhost';

const OPERATOR_ROLE = 'fluvo_operator';
const REQUIRED = ['FLOVU_OPERATOR_USER', 'FLOVU_OPERATOR_PASSWORD', 'FLOVU_OPERATOR_TOTP_KEY'];
// 32 Byte als base64url ohne Auffüllung, wie `parseTotpKey` im Kern.
const TOTP_KEY = /^[A-Za-z0-9_-]{43}$/;

/** @param {string | undefined} value */
const isMissing = (value) => value === undefined || value.trim() === '';

/** @param {Readonly<Record<string, string | undefined>>} env */
export function checkOperatorE2eEnv(env) {
  const problems = REQUIRED.filter((name) => isMissing(env[name]));
  if (!problems.includes('FLOVU_OPERATOR_USER') && env.FLOVU_OPERATOR_USER !== OPERATOR_ROLE) {
    problems.push('FLOVU_OPERATOR_USER');
  }
  if (
    !problems.includes('FLOVU_OPERATOR_TOTP_KEY') &&
    !TOTP_KEY.test(/** @type {string} */ (env.FLOVU_OPERATOR_TOTP_KEY))
  ) {
    problems.push('FLOVU_OPERATOR_TOTP_KEY');
  }
  if (problems.length === 0) return { ok: true };
  return {
    ok: false,
    message:
      `Die Browser-Tests laufen immer mit eingeschaltetem Betreiber-Bereich; in der Umgebungsdatei fehlt oder ` +
      `stimmt nicht: ${problems.join(', ')}. FLOVU_OPERATOR_USER ist ${OPERATOR_ROLE}, FLOVU_OPERATOR_PASSWORD ` +
      `das Passwort dieser Rolle, FLOVU_OPERATOR_TOTP_KEY 32 Zufallsbytes als base64url (Vorlage .env.example). ` +
      `Den Rechnernamen setzt der Lauf selbst (${OPERATOR_E2E_HOST}). Ohne Umgebungsdatei: pnpm test:e2e:throwaway.`,
  };
}
