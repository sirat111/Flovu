import { describe, expect, it } from 'vitest';
import { OPERATOR_AUDIT_ACTION_PATTERN, OperatorAuditActionSchema } from '../src/index.js';

// Der Name einer Handlung im Protokoll des Betreiber-Bereichs (ADR 0069 A) ist ein fester technischer Name, nie
// Freitext: Kleinbuchstaben, Ziffern, Punkt und Unterstrich, beginnt mit einem Buchstaben, höchstens 64 Zeichen.
// So kann keine Personenangabe, keine E-Mail-Adresse und kein Satz ins Protokoll gelangen.

describe('OperatorAuditActionSchema', () => {
  it.each(['operator.sign_in', 'account.created', 'a', 'probe.0f3a9c', 'a'.repeat(64)])(
    'accepts %j',
    (value) => {
      expect(OperatorAuditActionSchema.safeParse(value).success).toBe(true);
    },
  );

  it.each([
    ['a space', 'operator sign in'],
    ['an at sign', 'betreiber@example.invalid'],
    ['upper case letters', 'Operator.SignIn'],
    ['more than 64 characters', 'a'.repeat(65)],
    ['the empty string', ''],
    ['a leading digit', '1operator'],
    ['a leading dot', '.operator'],
    ['a hyphen', 'operator-sign-in'],
    ['a trailing line break', 'operator.sign_in\n'],
    ['an umlaut', 'betreiber.prüfung'],
  ])('rejects a name with %s', (_label, value) => {
    expect(OperatorAuditActionSchema.safeParse(value).success).toBe(false);
  });

  it('rejects anything but a string', () => {
    expect(OperatorAuditActionSchema.safeParse(42).success).toBe(false);
    expect(OperatorAuditActionSchema.safeParse(null).success).toBe(false);
  });

  // Dasselbe Muster steht als CHECK in der Datenbank (Migration 0053); es muss dort ohne Übersetzung gelten.
  it('uses a pattern that PostgreSQL reads the same way', () => {
    expect(OPERATOR_AUDIT_ACTION_PATTERN.source).toBe('^[a-z][a-z0-9._]{0,63}$');
    expect(OPERATOR_AUDIT_ACTION_PATTERN.flags).toBe('');
  });
});
