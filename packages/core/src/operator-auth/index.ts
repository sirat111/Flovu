// Eingang `@fluvo/core/operator-auth` (ADR 0071): Bausteine der Betreiber-Anmeldung fuer Web-Routen und Befehle —
// Passwort, Code, Verschluesselung des Geheimnisses, weiche Sperre, Sitzungen, Anmelden und Abmelden. Die
// Konto-Schreibfunktionen der Befehle liegen getrennt unter `@fluvo/core/operator-account-admin`; dieser Eingang reicht
// sie nie weiter, damit der Web-Teil sie ueber keinen Weg erreicht (Regel `operator-account-admin-only-from-commands`).
export {
  checkOperatorPassword,
  hashOperatorPassword,
  OPERATOR_PASSWORD_MAX_CHARS,
  OPERATOR_PASSWORD_MIN_CHARS,
  OPERATOR_SCRYPT_COST,
  type OperatorPasswordCheck,
  type OperatorPasswordProblem,
  verifyOperatorPassword,
} from './password.js';
export {
  base32Decode,
  base32Encode,
  formatTotpSecret,
  newTotpSecret,
  type TotpCheck,
  TOTP_SECRET_BYTES,
  totpCodeAt,
  totpStepAt,
  verifyTotpCode,
} from './totp.js';
export {
  OperatorTotpKeyMismatch,
  openTotpSecret,
  parseTotpKey,
  sealTotpSecret,
} from './secret-box.js';
export {
  createPasswordPauses,
  OPERATOR_PASSWORD_PAUSE_MS,
  OPERATOR_PASSWORD_PAUSE_THRESHOLD,
  type PasswordPauses,
} from './password-pauses.js';
export {
  createOperatorSessions,
  OPERATOR_SESSION_ABSOLUTE_MS,
  OPERATOR_SESSION_IDLE_MS,
  type OperatorSession,
  type OperatorSessions,
  type OperatorSessionsDeps,
} from './sessions.js';
export {
  confirmOperatorCode,
  type ConfirmOperatorCodeDeps,
  type ConfirmOperatorCodeInput,
  type ConfirmOperatorCodeResult,
} from './confirm-code.js';
export {
  checkOperatorSession,
  OPERATOR_TOTP_FAILURE_LIMIT,
  type OperatorSignInDeps,
  type OperatorSignInFailure,
  type OperatorSignInInput,
  type OperatorSignInResult,
  signInOperator,
  signOutOperator,
} from './sign-in.js';
