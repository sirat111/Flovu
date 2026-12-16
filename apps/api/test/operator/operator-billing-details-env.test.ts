import { describe, expect, it } from 'vitest';
import { operatorBillingDetailsFromEnv } from '../../src/operator/env.js';

// Schalter für die Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16), einmal beim Start geprüft und wie der für
// den Kundenzugriff: Fehlt er oder ist er leer, ist er aus; erlaubt sind genau `off` und `on`. Alles andere bricht den
// Start ab, statt still aus oder an zu sein; ebenso `on` ohne Betreiber-Bereich, denn dann gibt es die Wege nicht. Die
// Meldung nennt nur Namen von Einstellungen, nie den Wert.

const NAME = 'FLOVU_OPERATOR_BILLING_DETAILS';

describe('operatorBillingDetailsFromEnv', () => {
  it.each([
    ['missing', {}],
    ['empty', { [NAME]: '' }],
    ['off', { [NAME]: 'off' }],
  ])('is off when the setting is %s, with the operator area on', (_label, env) => {
    expect(operatorBillingDetailsFromEnv(env, true)).toBe(false);
  });

  it.each([
    ['missing', {}],
    ['empty', { [NAME]: '' }],
    ['off', { [NAME]: 'off' }],
  ])('is off when the setting is %s, with the operator area off', (_label, env) => {
    expect(operatorBillingDetailsFromEnv(env, false)).toBe(false);
  });

  it('is on with exactly on and the operator area on', () => {
    expect(operatorBillingDetailsFromEnv({ [NAME]: 'on' }, true)).toBe(true);
  });

  it('refuses to start with on but without the operator area, naming only settings', () => {
    expect(() => operatorBillingDetailsFromEnv({ [NAME]: 'on' }, false)).toThrow(NAME);
  });

  it.each(['true', '1', 'yes', 'ON', 'On', ' on', 'on ', 'an', 'enabled'])(
    'refuses to start with the unclear value %j',
    (value) => {
      expect(() => operatorBillingDetailsFromEnv({ [NAME]: value }, true)).toThrow(NAME);
    },
  );

  it('never repeats the value in the message', () => {
    const value = 'erfundener-wert-7f3a';
    let message = '';
    try {
      operatorBillingDetailsFromEnv({ [NAME]: value }, true);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(NAME);
    expect(message).not.toContain(value);
  });
});
