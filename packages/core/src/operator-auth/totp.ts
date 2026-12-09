import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RandomBytes } from '../deps.js';

// Zweiter Faktor nach RFC 6238 (ADR 0070 Punkt 4): HMAC-SHA1, 6 Ziffern, Abschnitte von 30 Sekunden. SHA-1, weil
// nicht jede Authenticator-App SHA-256 kann. Die Uhr wird hereingereicht.

const STEP_SECONDS = 30;
const DIGITS = 6;
const MODULUS = 10 ** DIGITS;
// Ein Abschnitt Spielraum je Richtung (±30 s Uhrabweichung).
const WINDOW = [-1, 0, 1] as const;
// Laenge des Geheimnisses: 160 Bit, wie RFC 4226 es empfiehlt. Ein anderes, etwa ein leeres, ergaebe trotzdem Codes.
export const TOTP_SECRET_BYTES = 20;
const CODE_PATTERN = /^[0-9]{6}$/;

export function totpStepAt(now: Date): number {
  return Math.floor(now.getTime() / 1000 / STEP_SECONDS);
}

// HOTP nach RFC 4226 mit dem Abschnitt als Zaehler.
export function totpCodeAt(secret: Buffer, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', secret).update(counter).digest();
  const offset = (mac[mac.length - 1] ?? 0) & 0x0f;
  const binary = mac.readUInt32BE(offset) & 0x7fffffff;
  return String(binary % MODULUS).padStart(DIGITS, '0');
}

export type TotpCheck = { readonly ok: true; readonly step: number } | { readonly ok: false };

// Prueft alle drei Abschnitte in fester Zeit, ohne vorzeitigen Abbruch und mit `timingSafeEqual`, auch bei einem Code
// in falscher Form: Die Antwortzeit verraet nicht, ob oder wo er stimmte (ADR 0070 Punkt 4). Ein Abschnitt, der nicht
// nach dem zuletzt angenommenen liegt, gilt nie: So taugt kein Code zweimal.
export function verifyTotpCode(
  secret: Buffer,
  code: string,
  now: Date,
  lastStep: number | null,
): TotpCheck {
  const wellFormed = CODE_PATTERN.test(code);
  // Eine falsche Form vergleicht gegen Nullbytes, die nie einer Ziffernfolge gleichen.
  const candidate = wellFormed ? Buffer.from(code, 'ascii') : Buffer.alloc(DIGITS);
  const current = totpStepAt(now);
  let accepted: number | null = null;
  for (const offset of WINDOW) {
    const step = current + offset;
    const matches = timingSafeEqual(candidate, Buffer.from(totpCodeAt(secret, step), 'ascii'));
    const fresh = lastStep === null || step > lastStep;
    if (matches && fresh && wellFormed) accepted = step;
  }
  return accepted === null ? { ok: false } : { ok: true, step: accepted };
}

export function newTotpSecret(deps: RandomBytes): Buffer {
  return deps.randomBytes(TOTP_SECRET_BYTES);
}

// Base32 nach RFC 4648, die Schreibweise, die Authenticator-Apps zum Abtippen erwarten.
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(bytes: Buffer): string {
  let out = '';
  let buffer = 0;
  let bits = 0;
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32_ALPHABET[(buffer >>> (bits - 5)) & 0x1f];
      bits -= 5;
    }
    buffer &= (1 << bits) - 1;
  }
  if (bits > 0) out += BASE32_ALPHABET[(buffer << (5 - bits)) & 0x1f];
  return out;
}

// Gross- und Kleinschreibung und Fuellzeichen am Ende sind erlaubt; jedes andere Zeichen ergibt `null`.
export function base32Decode(text: string): Buffer | null {
  const body = text.toUpperCase().replace(/=+$/, '');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of body) {
    const value = BASE32_ALPHABET.indexOf(char);
    if (value < 0) return null;
    buffer = (buffer << 5) | value;
    bits += 5;
    if (bits >= 8) {
      bytes.push((buffer >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
    buffer &= (1 << bits) - 1;
  }
  return Buffer.from(bytes);
}

// Zum Abtippen in die App: Base32 in Vierergruppen.
export function formatTotpSecret(secret: Buffer): string {
  return (base32Encode(secret).match(/.{1,4}/g) ?? []).join(' ');
}
