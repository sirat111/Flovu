import { describe, expect, it } from 'vitest';
import {
  OPERATOR_LOGIN_NAME_PATTERN,
  OperatorLoginNameSchema,
  OperatorSignInBodySchema,
  SERVER_ERROR_KINDS,
  ServerErrorKindSchema,
} from '../src/index.js';

// Eingaben der Betreiber-Anmeldung (ADR 0071 Punkt 3 bis 5). Der Kontoname ist ein kurzes Kürzel, keine E-Mail-Adresse.
// Der Anmelde-Body ist streng; ob Name, Passwort und Code stimmen, entscheidet erst der Kern mit gleicher Arbeit in
// jedem Zweig — das Schema begrenzt nur Form und Länge.

// Erfunden; mit Leerzeichen, damit es nicht wie ein eingetragener Schlüssel aussieht.
const TEST_PASSWORD = 'nur ein erfundenes Testpasswort';

describe('OperatorLoginNameSchema', () => {
  it.each(['op1', 'betrieb.test', 'op-01_x', 'a'.repeat(32)])('accepts %j', (value) => {
    expect(OperatorLoginNameSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    ['fewer than three characters', 'op'],
    ['more than 32 characters', 'a'.repeat(33)],
    ['upper case letters', 'Betrieb'],
    ['an e-mail address', 'betrieb@example.invalid'],
    ['a space', 'betrieb test'],
    ['an umlaut', 'prüfer'],
    ['a trailing line break', 'betrieb\n'],
  ])('rejects %s', (_label, value) => {
    expect(OperatorLoginNameSchema.safeParse(value).success).toBe(false);
  });

  // Dasselbe Muster steht als CHECK auf `operator_accounts.login_name`; es muss dort ohne Übersetzung gelten.
  it('uses a pattern that PostgreSQL reads the same way', () => {
    expect(OPERATOR_LOGIN_NAME_PATTERN.source).toBe('^[a-z0-9._-]{3,32}$');
    expect(OPERATOR_LOGIN_NAME_PATTERN.flags).toBe('');
  });
});

describe('OperatorSignInBodySchema', () => {
  const body = { login: 'betrieb.test', password: TEST_PASSWORD, code: '123456' };

  it('accepts login, password and code', () => {
    expect(OperatorSignInBodySchema.safeParse(body).success).toBe(true);
  });

  // Ein Name außerhalb des Musters oder ein kurzes Passwort ist kein Formfehler: Der Kern behandelt beides wie einen
  // falschen Versuch, sonst verriete eine eigene Antwort etwas über die Regeln des Kontos.
  it('leaves the judgement of name, password and code to the core', () => {
    expect(
      OperatorSignInBodySchema.safeParse({ login: 'X', password: 'kurz', code: '1' }).success,
    ).toBe(true);
  });

  it.each([
    ['an additional field', { ...body, remember: true }],
    ['a missing code', { login: body.login, password: body.password }],
    ['a number as code', { ...body, code: 123456 }],
    ['a password over 256 characters', { ...body, password: 'p'.repeat(257) }],
    ['a login over 64 characters', { ...body, login: 'l'.repeat(65) }],
    ['a code over 16 characters', { ...body, code: '1'.repeat(17) }],
  ])('rejects %s', (_label, value) => {
    expect(OperatorSignInBodySchema.safeParse(value).success).toBe(false);
  });
});

// Erreicht der gemeinsame Deckel der Fehlversuche seine Grenze, geht eine Meldung an den Wächter (ADR 0071 Punkt 4,
// ADR 0060): eine eigene Art in der festen Liste.
describe('server error kind for the sign-in cap', () => {
  it('is in the fixed list of server error kinds', () => {
    expect(SERVER_ERROR_KINDS).toContain('server.operator_sign_in_cap');
    expect(ServerErrorKindSchema.safeParse('server.operator_sign_in_cap').success).toBe(true);
  });
});
