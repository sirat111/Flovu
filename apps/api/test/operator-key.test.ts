import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  OPERATOR_KEY_ENV,
  OPERATOR_KEY_MIN_LENGTH,
  operatorKeyMatches,
} from '../src/operator-key.js';

// Unit-Test fuer die Betreiber-Schluessel-Pruefung (ADR 0026). Fail-closed: nur ein gesetzter,
// ausreichend langer Schluessel, der dem praesentierten Wert exakt entspricht, zaehlt. Diese Matrix
// loest die gespiegelten Inline-Pruefungen in devices-bootstrap.db.test.ts und
// invitations-create.db.test.ts ab; dort bleibt je ein 401-Smoke-Test am Routen-Verhalten.

const VALID_KEY = 'operator-key-erfunden-ap029-mindestens-32-zeichen-lang';
const SHORT_KEY = 'zu-kurz-erfunden';

describe('operatorKeyMatches', () => {
  let saved: string | undefined;

  beforeEach(() => {
    saved = process.env[OPERATOR_KEY_ENV];
  });

  afterEach(() => {
    if (saved === undefined) delete process.env[OPERATOR_KEY_ENV];
    else process.env[OPERATOR_KEY_ENV] = saved;
  });

  it('is fail-closed when the configured key is shorter than the minimum', () => {
    expect(SHORT_KEY.length).toBeLessThan(OPERATOR_KEY_MIN_LENGTH);
  });

  // Tabellengetrieben: (Konfiguration, praesentierter Header) → erwartet. `presented` deckt die Faelle
  // fehlt/leer/zu kurz/falsch/richtig sowie den mehrfach gesendeten Header (Array) ab.
  const cases: ReadonlyArray<{
    name: string;
    configured: string | undefined;
    presented: string | readonly string[] | undefined;
    expected: boolean;
  }> = [
    {
      name: 'env unset, header missing',
      configured: undefined,
      presented: undefined,
      expected: false,
    },
    {
      name: 'env unset, header present',
      configured: undefined,
      presented: VALID_KEY,
      expected: false,
    },
    {
      name: 'env too short, exact header',
      configured: SHORT_KEY,
      presented: SHORT_KEY,
      expected: false,
    },
    {
      name: 'valid env, header missing',
      configured: VALID_KEY,
      presented: undefined,
      expected: false,
    },
    { name: 'valid env, empty header', configured: VALID_KEY, presented: '', expected: false },
    {
      name: 'valid env, wrong header',
      configured: VALID_KEY,
      presented: 'falsch',
      expected: false,
    },
    {
      name: 'valid env, duplicated header (array) counts as invalid',
      configured: VALID_KEY,
      presented: [VALID_KEY, VALID_KEY],
      expected: false,
    },
    {
      name: 'valid env, correct header',
      configured: VALID_KEY,
      presented: VALID_KEY,
      expected: true,
    },
  ];

  it.each(cases)('$name → $expected', ({ configured, presented, expected }) => {
    if (configured === undefined) delete process.env[OPERATOR_KEY_ENV];
    else process.env[OPERATOR_KEY_ENV] = configured;
    expect(operatorKeyMatches(presented)).toBe(expected);
  });
});
