import { describe, expect, it } from 'vitest';
import { operatorBillingDetailsFromEnv, operatorContractFromEnv } from '../../src/operator/env.js';

// Schalter für Daten je Kunde im Betreiber-Bereich, je einmal beim Start geprüft und wie der für den Kundenzugriff:
// Rechnungsdaten (ADR 0069, Nachtrag 2026-12-16 Punkt 7) und Vertrag (Nachtrag 2026-12-22 Punkt 8). Fehlt ein Schalter
// oder ist er leer, ist er aus; erlaubt sind genau `off` und `on`. Alles andere bricht den Start ab, statt still aus
// oder an zu sein; ebenso `on` ohne Betreiber-Bereich, denn dann gibt es die Wege nicht. Die Meldung nennt nur Namen
// von Einstellungen, nie den Wert.

type SwitchFromEnv = (
  env: Readonly<Record<string, string | undefined>>,
  areaOn: boolean,
) => boolean;

describe.each<[string, SwitchFromEnv]>([
  ['FLOVU_OPERATOR_BILLING_DETAILS', operatorBillingDetailsFromEnv],
  ['FLOVU_OPERATOR_CONTRACT', operatorContractFromEnv],
])('the switch %s', (name, fromEnv) => {
  it.each([
    ['missing', {}],
    ['empty', { [name]: '' }],
    ['off', { [name]: 'off' }],
  ])('is off when the setting is %s, with the operator area on', (_label, env) => {
    expect(fromEnv(env, true)).toBe(false);
  });

  it.each([
    ['missing', {}],
    ['empty', { [name]: '' }],
    ['off', { [name]: 'off' }],
  ])('is off when the setting is %s, with the operator area off', (_label, env) => {
    expect(fromEnv(env, false)).toBe(false);
  });

  it('is on with exactly on and the operator area on', () => {
    expect(fromEnv({ [name]: 'on' }, true)).toBe(true);
  });

  it('refuses to start with on but without the operator area, naming only settings', () => {
    expect(() => fromEnv({ [name]: 'on' }, false)).toThrow(name);
  });

  it.each(['true', '1', 'yes', 'ON', 'On', ' on', 'on ', 'an', 'enabled'])(
    'refuses to start with the unclear value %j',
    (value) => {
      expect(() => fromEnv({ [name]: value }, true)).toThrow(name);
    },
  );

  it('never repeats the value in the message', () => {
    const value = 'erfundener-wert-7f3a';
    let message = '';
    try {
      fromEnv({ [name]: value }, true);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(name);
    expect(message).not.toContain(value);
  });

  // Jeder Schalter liest nur seinen eigenen Namen.
  it('ignores the other switches', () => {
    const others = {
      FLOVU_OPERATOR_BILLING_DETAILS: 'on',
      FLOVU_OPERATOR_CONTRACT: 'on',
      FLOVU_OPERATOR_CUSTOMER_ACCESS: 'on',
    };
    expect(fromEnv({ ...others, [name]: 'off' }, true)).toBe(false);
  });
});
