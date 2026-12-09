import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  formatTotpSecret,
  newTotpSecret,
  totpCodeAt,
  totpStepAt,
  verifyTotpCode,
} from '@fluvo/core/operator-auth';

// Zweiter Faktor nach RFC 6238 (ADR 0070 Punkt 4): HMAC-SHA1, 6 Ziffern, Abschnitte von 30 Sekunden, ein Abschnitt
// Spielraum je Richtung, keine Wiederverwendung eines Abschnitts. Der Schlüssel wird in Base32 nach RFC 4648 gezeigt.
// Die Uhr wird hereingereicht.

// Prüfschlüssel aus RFC 6238 Anhang B (SHA-1): die ASCII-Zeichen „12345678901234567890“.
const RFC_SECRET = Buffer.from('12345678901234567890', 'ascii');

// Prüfwerte aus RFC 6238 Anhang B. Dort stehen 8 Ziffern; 6 Ziffern sind dieselbe Zahl modulo 10^6, also die letzten
// sechs Ziffern.
const RFC_VECTORS: ReadonlyArray<readonly [number, string]> = [
  [59, '287082'],
  [1111111109, '081804'],
  [1111111111, '050471'],
  [1234567890, '005924'],
  [2000000000, '279037'],
  [20000000000, '353130'],
];

const at = (unixSeconds: number): Date => new Date(unixSeconds * 1000);

describe('totpCodeAt', () => {
  it.each(RFC_VECTORS)('gives the RFC 6238 value at %i seconds', (seconds, code) => {
    expect(totpCodeAt(RFC_SECRET, totpStepAt(at(seconds)))).toBe(code);
  });
});

describe('totpStepAt', () => {
  it('counts sections of 30 seconds since 1970', () => {
    expect(totpStepAt(at(0))).toBe(0);
    expect(totpStepAt(at(29))).toBe(0);
    expect(totpStepAt(at(30))).toBe(1);
    expect(totpStepAt(at(1111111109))).toBe(37037036);
  });
});

describe('verifyTotpCode', () => {
  const now = at(1234567890);
  const step = totpStepAt(now);
  const codeAt = (s: number): string => totpCodeAt(RFC_SECRET, s);

  it.each([
    ['the current section', 0],
    ['the section before', -1],
    ['the section after', 1],
  ])('accepts a code of %s and names its section', (_label, offset) => {
    expect(verifyTotpCode(RFC_SECRET, codeAt(step + offset), now, null)).toEqual({
      ok: true,
      step: step + offset,
    });
  });

  it.each([
    ['two sections before', -2],
    ['two sections after', 2],
  ])('rejects a code of %s', (_label, offset) => {
    expect(verifyTotpCode(RFC_SECRET, codeAt(step + offset), now, null)).toEqual({ ok: false });
  });

  it('never accepts the same section a second time', () => {
    const first = verifyTotpCode(RFC_SECRET, codeAt(step), now, null);
    expect(first).toEqual({ ok: true, step });
    expect(verifyTotpCode(RFC_SECRET, codeAt(step), now, step)).toEqual({ ok: false });
  });

  it('rejects a code of a section before the last accepted one', () => {
    expect(verifyTotpCode(RFC_SECRET, codeAt(step - 1), now, step)).toEqual({ ok: false });
  });

  it('still accepts the next section after the last accepted one', () => {
    expect(verifyTotpCode(RFC_SECRET, codeAt(step + 1), now, step)).toEqual({
      ok: true,
      step: step + 1,
    });
  });

  it.each([
    ['five digits', '12345'],
    ['seven digits', '1234567'],
    ['letters', 'abcdef'],
    ['spaces around the code', ` ${totpCodeAt(RFC_SECRET, totpStepAt(at(1234567890)))} `],
    ['the empty text', ''],
  ])('rejects %s', (_label, code) => {
    expect(verifyTotpCode(RFC_SECRET, code, now, null)).toEqual({ ok: false });
  });

  it('rejects the right code under another secret', () => {
    const other = Buffer.from('09876543210987654321', 'ascii');
    expect(verifyTotpCode(other, codeAt(step), now, null)).toEqual({ ok: false });
  });
});

describe('base32 after RFC 4648', () => {
  it.each([
    ['', ''],
    ['f', 'MY'],
    ['fo', 'MZXQ'],
    ['foo', 'MZXW6'],
    ['foob', 'MZXW6YQ'],
    ['fooba', 'MZXW6YTB'],
    ['foobar', 'MZXW6YTBOI'],
  ])('encodes %j as %j without padding', (plain, encoded) => {
    expect(base32Encode(Buffer.from(plain, 'ascii'))).toBe(encoded);
  });

  it('encodes the secret of RFC 6238', () => {
    expect(base32Encode(RFC_SECRET)).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('decodes what it encodes, also in lower case and with padding', () => {
    expect(base32Decode('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')).toEqual(RFC_SECRET);
    expect(base32Decode('gezdgnbvgy3tqojqgezdgnbvgy3tqojq')).toEqual(RFC_SECRET);
    expect(base32Decode('MZXW6YTBOI======')).toEqual(Buffer.from('foobar', 'ascii'));
  });

  it.each([
    ['a character outside the alphabet', 'GEZDGNB1'],
    ['a digit eight', 'MZXW8'],
  ])('rejects %s', (_label, text) => {
    expect(base32Decode(text)).toBeNull();
  });
});

describe('newTotpSecret', () => {
  it('takes 20 bytes from the injected source', () => {
    const sizes: number[] = [];
    const secret = newTotpSecret({
      randomBytes: (size) => {
        sizes.push(size);
        return Buffer.alloc(size, 7);
      },
    });
    expect(sizes).toEqual([20]);
    expect(secret).toEqual(Buffer.alloc(20, 7));
  });
});

// Zum Abtippen in die App: Base32 in Vierergruppen.
describe('formatTotpSecret', () => {
  it('shows base32 in groups of four', () => {
    expect(formatTotpSecret(RFC_SECRET)).toBe('GEZD GNBV GY3T QOJQ GEZD GNBV GY3T QOJQ');
  });
});
