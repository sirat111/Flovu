import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  checkOperatorPassword,
  hashOperatorPassword,
  OPERATOR_SCRYPT_COST,
  verifyOperatorPassword,
} from '@fluvo/core/operator-auth';

// Passwort des Betreiber-Kontos (ADR 0070 Punkt 3): mindestens 16, höchstens 256 Zeichen, nicht gleich dem
// Kontonamen, keine Zeichenregeln. Abgelegt nur als scrypt-Hash im Format der PIN-Ablage, aber mit den höheren
// Betreiber-Kosten. Gezählt werden Zeichen, nicht Bytes.

const deps = { randomBytes: (size: number) => randomBytes(size) };
const PASSWORD = 'erfundenes Betreiber Passwort 01';
const LOGIN = 'betrieb.test';

describe('checkOperatorPassword', () => {
  it.each([
    ['15 characters', 'a'.repeat(15), { ok: false, reason: 'too_short' }],
    ['16 characters', 'a'.repeat(16), { ok: true }],
    ['256 characters', 'a'.repeat(256), { ok: true }],
    ['257 characters', 'a'.repeat(257), { ok: false, reason: 'too_long' }],
    // Zeichen, nicht UTF-16-Einheiten: 15 Zeichen außerhalb der Grundebene sind 30 Einheiten und trotzdem zu kurz.
    [
      '15 characters outside the basic plane',
      '\u{1F355}'.repeat(15),
      { ok: false, reason: 'too_short' },
    ],
  ])('judges %s', (_label, password, expected) => {
    expect(checkOperatorPassword(password, LOGIN)).toEqual(expected);
  });

  it('rejects a password that equals the account name', () => {
    const login = 'betrieb.test.lang';
    expect(checkOperatorPassword(login, login)).toEqual({ ok: false, reason: 'same_as_login' });
  });

  it('asks for no particular kind of character', () => {
    expect(checkOperatorPassword('nurkleinbuchstaben', LOGIN)).toEqual({ ok: true });
  });
});

describe('hashOperatorPassword', () => {
  it('stores scrypt with the operator costs, never the password', async () => {
    const stored = await hashOperatorPassword(PASSWORD, deps);
    const [tag, n, r, p, salt, key, ...rest] = stored.split('$');
    expect(rest).toEqual([]);
    expect(tag).toBe('scrypt');
    expect(OPERATOR_SCRYPT_COST).toEqual({ n: 2 ** 17, r: 8, p: 1 });
    expect([Number(n), Number(r), Number(p)]).toEqual([2 ** 17, 8, 1]);
    expect(salt).not.toBe('');
    expect(Buffer.from(key ?? '', 'base64url')).toHaveLength(32);
    expect(stored).not.toContain(PASSWORD);
    expect(stored).not.toContain(Buffer.from(PASSWORD).toString('base64url'));
  });

  it('uses a new salt each time', async () => {
    const first = await hashOperatorPassword(PASSWORD, deps);
    const second = await hashOperatorPassword(PASSWORD, deps);
    expect(first).not.toBe(second);
  });
});

describe('verifyOperatorPassword', () => {
  it('accepts the right password and rejects a wrong one', async () => {
    const stored = await hashOperatorPassword(PASSWORD, deps);
    await expect(verifyOperatorPassword(PASSWORD, stored)).resolves.toBe(true);
    await expect(verifyOperatorPassword(`${PASSWORD}x`, stored)).resolves.toBe(false);
  });

  it.each([
    ['a foreign format', 'bcrypt$12$abc'],
    ['an empty text', ''],
    ['an absurd cost', `scrypt$${2 ** 30}$8$1$c2FsdA$${'A'.repeat(43)}`],
  ])('treats %s as not matching instead of throwing', async (_label, stored) => {
    await expect(verifyOperatorPassword(PASSWORD, stored)).resolves.toBe(false);
  });
});
