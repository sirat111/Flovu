import { describe, expect, it } from 'vitest';
import { operatorCustomerAccessFromEnv } from '../../src/operator/env.js';

// Schalter für den Zugriff des Betreibers auf den Betrieb eines Restaurants (ADR 0075 Nachtrag 2026-12-14 Punkt 4),
// einmal beim Start geprüft. Wie die übrigen Schalter des Servers (`FLOVU_VOICE_AUTO_PUBLISH`): Fehlt er oder ist er
// leer, ist er aus; erlaubt sind genau `off` und `on`. Alles andere — auch `true`, `1` oder `ON` — bricht den Start ab,
// statt still aus oder an zu sein: Wer ihn anschalten wollte und sich vertippt, glaubte sonst, er sei an, und wer ihn
// abschalten wollte, liefe mit einem halb verstandenen Wert.
//
// `on` setzt den Betreiber-Bereich voraus. Ohne ihn bricht der Start ab, statt den Schalter still zu übergehen: Es gibt
// dann weder Betreiber-Anmeldung noch Herkunft für den Einlöse-Weg, und wer `on` setzt, soll merken, dass er nichts
// bewirkt. Die Meldung nennt nur Namen von Einstellungen, nie den Wert.

const NAME = 'FLOVU_OPERATOR_CUSTOMER_ACCESS';

describe('operatorCustomerAccessFromEnv', () => {
  it.each([
    ['missing', {}],
    ['empty', { [NAME]: '' }],
    ['off', { [NAME]: 'off' }],
  ])('is off when the setting is %s, with the operator area on', (_label, env) => {
    expect(operatorCustomerAccessFromEnv(env, true)).toBe(false);
  });

  it.each([
    ['missing', {}],
    ['empty', { [NAME]: '' }],
    ['off', { [NAME]: 'off' }],
  ])('is off when the setting is %s, with the operator area off', (_label, env) => {
    expect(operatorCustomerAccessFromEnv(env, false)).toBe(false);
  });

  it('is on with exactly on and the operator area on', () => {
    expect(operatorCustomerAccessFromEnv({ [NAME]: 'on' }, true)).toBe(true);
  });

  it('refuses to start with on but without the operator area, naming only settings', () => {
    expect(() => operatorCustomerAccessFromEnv({ [NAME]: 'on' }, false)).toThrow(NAME);
  });

  it.each(['true', '1', 'yes', 'ON', 'On', ' on', 'on ', 'an', 'enabled'])(
    'refuses to start with the unclear value %j',
    (value) => {
      expect(() => operatorCustomerAccessFromEnv({ [NAME]: value }, true)).toThrow(NAME);
    },
  );

  it('never repeats the value in the message', () => {
    const value = 'erfundener-wert-7f3a';
    let message = '';
    try {
      operatorCustomerAccessFromEnv({ [NAME]: value }, true);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain(NAME);
    expect(message).not.toContain(value);
  });
});
