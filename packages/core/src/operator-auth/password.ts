import type { RandomBytes } from '../deps.js';
import { hashWithScrypt, type ScryptCost, verifyWithScrypt } from '../scrypt-store.js';

// Passwort des Betreiber-Kontos (ADR 0070 Punkt 3). Dasselbe Verfahren und Format wie die PIN-Ablage, aber deutlich
// hoehere Kosten, weil hier allein das Passwort schuetzt und kein Geraet: N = 2^17, r = 8, p = 1, rund 128 MiB je
// Pruefung.
export const OPERATOR_SCRYPT_COST: ScryptCost = { n: 2 ** 17, r: 8, p: 1 };

export const OPERATOR_PASSWORD_MIN_CHARS = 16;
export const OPERATOR_PASSWORD_MAX_CHARS = 256;

export type OperatorPasswordProblem = 'too_short' | 'too_long' | 'same_as_login';
export type OperatorPasswordCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: OperatorPasswordProblem };

// Laenge schuetzt besser als Zeichenregeln; deshalb nur Grenzen und „nicht gleich dem Kontonamen". Gezaehlt werden
// Zeichen (Codepunkte), nicht UTF-16-Einheiten.
export function checkOperatorPassword(password: string, login: string): OperatorPasswordCheck {
  const length = [...password].length;
  if (length < OPERATOR_PASSWORD_MIN_CHARS) return { ok: false, reason: 'too_short' };
  if (length > OPERATOR_PASSWORD_MAX_CHARS) return { ok: false, reason: 'too_long' };
  if (password === login) return { ok: false, reason: 'same_as_login' };
  return { ok: true };
}

export async function hashOperatorPassword(password: string, deps: RandomBytes): Promise<string> {
  return hashWithScrypt(password, OPERATOR_SCRYPT_COST, deps);
}

// Fremdes oder beschaedigtes Format gilt als „passt nicht", ohne Werfen.
export async function verifyOperatorPassword(password: string, stored: string): Promise<boolean> {
  return verifyWithScrypt(password, stored);
}

// Fester Platzhalter mit den Betreiber-Kosten: Ist der Kontoname unbekannt, rechnet die Anmeldung trotzdem genau einen
// scrypt-Durchgang dagegen, damit die Antwortzeit nichts verraet. Zu ihm passt kein Passwort, das jemand kennt; er
// oeffnet nichts, weil der Zweig ohnehin scheitert.
export const OPERATOR_PASSWORD_PLACEHOLDER_HASH = [
  'scrypt',
  String(OPERATOR_SCRYPT_COST.n),
  String(OPERATOR_SCRYPT_COST.r),
  String(OPERATOR_SCRYPT_COST.p),
  Buffer.from('placeholder-salt', 'ascii').toString('base64url'),
  // Genau 32 Byte wie ein echter Schluessel, sonst verwuerfe die Pruefung das Format ohne zu rechnen.
  Buffer.from('placeholder-key-of-32-bytes-only', 'ascii').toString('base64url'),
].join('$');
