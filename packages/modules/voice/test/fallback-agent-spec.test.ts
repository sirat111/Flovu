import {
  agentSpecFingerprint,
  agentSpecOf,
  AgentSpecInvalidError,
  fallbackAgentSpecFingerprint,
  fallbackAgentSpecOf,
  type FallbackAgentSpecInput,
} from '@fluvo/module-voice';
import {
  AgentSpecFingerprintSchema,
  AgentSpecSchema,
  FallbackAgentSpecSchema,
} from '@fluvo/schemas';
import { describe, expect, it } from 'vitest';
import {
  BASE_URL,
  OTHER_NUMBER,
  RESTAURANT_NAME,
  TRANSFER_NUMBER,
} from './helpers/retell-fallback-setup.js';

// Die Beschreibung des Notfall-Agenten: eigene Form neben `AgentSpec`, weil die zweite Nummer des Restaurants
// dazugehört. Sie trägt Restaurantname, Datenschutzhinweis an oder aus, die Nummer als E.164 und die Vorlagen-Version.
// Der Fingerabdruck sagt, ob der Notfall-Agent neu abgeglichen werden muss: Die Nummer ändert ihn, die Karte nicht.
// Erfundene Namen, Rufnummern aus dem Bereich +49 30 23125 xxx.

function input(overrides: Partial<FallbackAgentSpecInput> = {}): FallbackAgentSpecInput {
  return {
    restaurantName: RESTAURANT_NAME,
    privacyNotice: false,
    transferNumber: TRANSFER_NUMBER,
    templateVersion: 1,
    serverBaseUrl: BASE_URL,
    ...overrides,
  };
}

// Eine Abweisung zählt nur, wenn dieselbe Eingabe ohne den Fehler durchgeht.
function expectRejected(overrides: Partial<FallbackAgentSpecInput>): void {
  expect(() => fallbackAgentSpecOf(input())).not.toThrow();
  expect(() => fallbackAgentSpecOf(input(overrides))).toThrow(AgentSpecInvalidError);
}

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('fallbackAgentSpecOf', () => {
  it('describes the fallback agent with name, privacy notice, second number, template version and server origin', () => {
    expect(fallbackAgentSpecOf(input())).toEqual({
      role: 'fallback',
      restaurant_name: RESTAURANT_NAME,
      privacy_notice: false,
      transfer_number: TRANSFER_NUMBER,
      template_version: 1,
      server_base_url: BASE_URL,
    });
  });

  it('yields a spec its own schema accepts, and one the order schema does not', () => {
    const spec = fallbackAgentSpecOf(input());
    expect(FallbackAgentSpecSchema.parse(spec)).toEqual(spec);
    // Kein Feld der Karte, keine Nummer im Bestell-Agenten: Die beiden Formen bleiben getrennt.
    expect(AgentSpecSchema.safeParse(spec).success).toBe(false);
    expect(Object.keys(spec)).not.toContain('menu_names');
  });

  it('carries the privacy notice when it is switched on', () => {
    expect(fallbackAgentSpecOf(input({ privacyNotice: true })).privacy_notice).toBe(true);
  });

  it.each([
    ['a national number', '030 23125001'],
    ['spaces', '+49 30 23125 001'],
    ['hyphens', '+49-30-23125-001'],
    ['a double zero instead of the plus', '00493023125001'],
    ['a leading zero after the plus', '+0493023125001'],
    ['too few digits', '+49302'],
    ['too many digits', '+4930231250010000'],
    ['a placeholder', '{{transfer_number}}'],
    ['nothing', ''],
  ])('rejects a second number with %s', (_label, transferNumber) => {
    expectRejected({ transferNumber });
  });

  // Dieselben Ziele wie beim Setzen der zweiten Nummer (`TransferPhoneSchema`): Das Restaurant zahlt die Weiterleitung.
  it.each([
    ['a premium rate number', '+4990023125330'],
    ['a personal number', '+4970023125330'],
    ['a freephone number', '+4980023125330'],
    ['a shared cost number', '+4918023125330'],
    ['an Austrian number', '+43123125330'],
    ['a Swiss number', '+41442312533'],
    ['an international premium rate number', '+97923125330'],
    ['a trunk 0 after the country code', '+4903023125001'],
  ])('rejects %s, though it is written as E.164, and names only the field', (_label, number) => {
    expectRejected({ transferNumber: number });
    const error = thrownBy(() => fallbackAgentSpecOf(input({ transferNumber: number })));
    const parsed = FallbackAgentSpecSchema.safeParse({
      ...fallbackAgentSpecOf(input()),
      transfer_number: number,
    });
    const text = `${String(error)} ${JSON.stringify(parsed.error?.issues ?? [])}`;
    expect(text).toContain('transfer_number');
    expect(text).not.toContain('2312');
  });

  it('accepts a German mobile number unchanged', () => {
    expect(fallbackAgentSpecOf(input({ transferNumber: '+491712312520' })).transfer_number).toBe(
      '+491712312520',
    );
  });

  // Die Einrichtung nimmt die Nummer roh: Eine Schreibweise, die erst umgeformt werden müsste, gilt nicht.
  it.each([
    ['a space in front', ' +493023125001'],
    ['a space behind', '+493023125001 '],
    ['brackets', '+49(30)23125001'],
    ['a slash', '+4930/23125001'],
  ])('rejects %s instead of cleaning it up', (_label, transferNumber) => {
    expectRejected({ transferNumber });
  });

  it('rejects the same invalid number in the schema itself', () => {
    const valid = fallbackAgentSpecOf(input());
    expect(FallbackAgentSpecSchema.safeParse(valid).success).toBe(true);
    expect(
      FallbackAgentSpecSchema.safeParse({ ...valid, transfer_number: '030 23125001' }).success,
    ).toBe(false);
  });

  it('rejects a restaurant name with a line break, a bad server origin and a bad template version', () => {
    expectRejected({ restaurantName: 'Trattoria\nNotruf (erfunden)' });
    expectRejected({ serverBaseUrl: 'http://fluvo-test.invalid' });
    expectRejected({ templateVersion: 0 });
  });

  it('names the field but never the number in the error', () => {
    const error = thrownBy(() => fallbackAgentSpecOf(input({ transferNumber: '030 23125 007' })));
    expect(error).toBeInstanceOf(AgentSpecInvalidError);
    const message = error instanceof Error ? error.message : '';
    expect(message).toContain('transfer_number');
    expect(message).not.toContain('23125');
  });

  it('names no number in a schema issue either', () => {
    const valid = fallbackAgentSpecOf(input());
    const parsed = FallbackAgentSpecSchema.safeParse({
      ...valid,
      transfer_number: '030 23125 007',
    });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues ?? [])).not.toContain('23125');
  });
});

describe('fallbackAgentSpecFingerprint', () => {
  const spec = (overrides: Partial<FallbackAgentSpecInput> = {}) =>
    fallbackAgentSpecOf(input(overrides));

  it('is a SHA-256 in hex and the same for the same spec', () => {
    const fingerprint = fallbackAgentSpecFingerprint(spec());
    expect(AgentSpecFingerprintSchema.safeParse(fingerprint).success).toBe(true);
    expect(fallbackAgentSpecFingerprint(spec())).toBe(fingerprint);
  });

  it.each<[string, Partial<FallbackAgentSpecInput>]>([
    ['the second number', { transferNumber: OTHER_NUMBER }],
    ['the restaurant name', { restaurantName: 'Osteria Notruf (erfunden)' }],
    ['the privacy notice', { privacyNotice: true }],
    ['the template version', { templateVersion: 2 }],
    ['the server origin', { serverBaseUrl: 'https://fluvo-test-2.invalid' }],
  ])('changes with %s', (_label, overrides) => {
    expect(fallbackAgentSpecFingerprint(spec(overrides))).not.toBe(
      fallbackAgentSpecFingerprint(spec()),
    );
  });

  it('differs from the fingerprint of the order agent of the same restaurant', () => {
    const order = agentSpecOf({
      role: 'order',
      restaurantName: RESTAURANT_NAME,
      menuNames: [],
      templateVersion: 1,
      serverBaseUrl: BASE_URL,
    });
    expect(fallbackAgentSpecFingerprint(spec())).not.toBe(agentSpecFingerprint(order));
  });
});
