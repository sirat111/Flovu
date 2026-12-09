import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openTotpSecret, parseTotpKey, sealTotpSecret } from '@fluvo/core/operator-auth';

// Das Geheimnis des zweiten Faktors liegt verschlüsselt in der Datenbank (ADR 0070 Punkt 4): AES-256-GCM mit einem
// Schlüssel von genau 32 Byte aus der Umgebung, je Verschlüsselung eine neue Zufallszahl von 12 Byte, die Konto-ID
// als mitgeprüfte Zusatzdaten, abgelegt als `v1$<nonce>$<chiffre>$<tag>`. Ein Abzug der Datenbank allein erzeugt so
// keine Codes, und ein Geheimnis lässt sich nicht auf ein anderes Konto umkopieren.

const deps = { randomBytes: (size: number) => randomBytes(size) };
const KEY = Buffer.alloc(32, 0x5a);
const OTHER_KEY = Buffer.alloc(32, 0xa5);
const SECRET = Buffer.from('12345678901234567890', 'ascii');
const ACCOUNT = '7e57e57e-0000-4000-8000-000000000001';
const OTHER_ACCOUNT = '7e57e57e-0000-4000-8000-000000000002';

describe('sealTotpSecret and openTotpSecret', () => {
  it('opens what it sealed for the same account and key', () => {
    const sealed = sealTotpSecret(SECRET, ACCOUNT, KEY, deps);
    expect(openTotpSecret(sealed, ACCOUNT, KEY)).toEqual(SECRET);
  });

  it('stores v1 with nonce, cipher text and tag, never the secret', () => {
    const sealed = sealTotpSecret(SECRET, ACCOUNT, KEY, deps);
    const [version, nonce, cipher, tag, ...rest] = sealed.split('$');
    expect(rest).toEqual([]);
    expect(version).toBe('v1');
    expect(Buffer.from(nonce ?? '', 'base64url')).toHaveLength(12);
    expect(Buffer.from(cipher ?? '', 'base64url')).toHaveLength(SECRET.length);
    expect(Buffer.from(tag ?? '', 'base64url')).toHaveLength(16);
    expect(sealed).not.toContain(SECRET.toString('base64url'));
    expect(sealed).not.toContain(SECRET.toString('hex'));
  });

  it('takes a new nonce of 12 bytes from the injected source each time', () => {
    const sizes: number[] = [];
    let fill = 0;
    const counting = {
      randomBytes: (size: number) => {
        sizes.push(size);
        fill += 1;
        return Buffer.alloc(size, fill);
      },
    };
    const first = sealTotpSecret(SECRET, ACCOUNT, KEY, counting);
    const second = sealTotpSecret(SECRET, ACCOUNT, KEY, counting);
    expect(sizes).toEqual([12, 12]);
    expect(first).not.toBe(second);
  });

  it('does not open with another key', () => {
    const sealed = sealTotpSecret(SECRET, ACCOUNT, KEY, deps);
    expect(openTotpSecret(sealed, ACCOUNT, OTHER_KEY)).toBeNull();
  });

  it('does not open for another account', () => {
    const sealed = sealTotpSecret(SECRET, ACCOUNT, KEY, deps);
    expect(openTotpSecret(sealed, OTHER_ACCOUNT, KEY)).toBeNull();
  });

  it.each([
    ['the cipher text', 2],
    ['the tag', 3],
    ['the nonce', 1],
  ])('does not open when %s was changed', (_label, part) => {
    const parts = sealTotpSecret(SECRET, ACCOUNT, KEY, deps).split('$');
    const bytes = Buffer.from(parts[part] ?? '', 'base64url');
    bytes[0] = (bytes[0] ?? 0) ^ 0x01;
    parts[part] = bytes.toString('base64url');
    expect(openTotpSecret(parts.join('$'), ACCOUNT, KEY)).toBeNull();
  });

  it.each([
    ['an unknown version', (s: string) => s.replace(/^v1\$/, 'v2$')],
    ['a missing part', (s: string) => s.split('$').slice(0, 3).join('$')],
    ['plain text', () => 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'],
  ])('does not open %s', (_label, change) => {
    const sealed = change(sealTotpSecret(SECRET, ACCOUNT, KEY, deps));
    expect(openTotpSecret(sealed, ACCOUNT, KEY)).toBeNull();
  });
});

describe('parseTotpKey', () => {
  it('takes exactly 32 bytes in base64url', () => {
    expect(parseTotpKey(KEY.toString('base64url'))).toEqual(KEY);
  });

  it.each([
    ['31 bytes', Buffer.alloc(31, 1).toString('base64url')],
    ['33 bytes', Buffer.alloc(33, 1).toString('base64url')],
    ['the empty text', ''],
    ['characters outside base64url', `${KEY.toString('base64url').slice(0, 42)}*`],
  ])('rejects %s', (_label, text) => {
    expect(parseTotpKey(text)).toBeNull();
  });
});
