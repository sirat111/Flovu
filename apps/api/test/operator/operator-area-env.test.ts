import { describe, expect, it } from 'vitest';
import { resolveOperatorArea } from '../../src/operator/env.js';

// Schalter des Betreiber-Bereichs (ADR 0071 Punkt 1 „Schalter“): an nur, wenn Rechnername, Datenbank-Zugang und
// Schlüssel des zweiten Faktors vollständig sind; fehlen alle, läuft fluvo wie bisher ohne Betreiber-Wege. Ist nur
// ein Teil gesetzt oder ein Wert ungültig, startet der Server nicht; genannt werden nur die Namen der Felder.

const KEY = Buffer.alloc(32, 0x5a).toString('base64url');
// Erfunden, mit Leerzeichen, damit es nicht wie ein eingetragener Schlüssel aussieht.
const ROLE_PASSWORD = 'erfundenes Rollen Passwort';

const COMPLETE = {
  FLOVU_OPERATOR_HOST: 'betrieb.flovu.test',
  FLOVU_OPERATOR_USER: 'fluvo_operator',
  FLOVU_OPERATOR_PASSWORD: ROLE_PASSWORD,
  FLOVU_OPERATOR_TOTP_KEY: KEY,
};

describe('resolveOperatorArea', () => {
  it('is off when none of the settings is there', () => {
    expect(resolveOperatorArea({})).toEqual({ kind: 'off' });
  });

  it('is on with host name and key when all settings are there', () => {
    expect(resolveOperatorArea(COMPLETE)).toEqual({
      kind: 'on',
      host: 'betrieb.flovu.test',
      totpKey: Buffer.alloc(32, 0x5a),
    });
  });

  it.each([
    ['FLOVU_OPERATOR_HOST'],
    ['FLOVU_OPERATOR_USER'],
    ['FLOVU_OPERATOR_PASSWORD'],
    ['FLOVU_OPERATOR_TOTP_KEY'],
  ])('refuses to start when %s is missing and names only the field', (field) => {
    const env = Object.fromEntries(Object.entries(COMPLETE).filter(([name]) => name !== field));
    const result = resolveOperatorArea(env);
    expect(result).toEqual({ kind: 'invalid', fields: [field] });
    expect(JSON.stringify(result)).not.toContain(ROLE_PASSWORD);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it.each([
    ['a key of 31 bytes', { FLOVU_OPERATOR_TOTP_KEY: Buffer.alloc(31, 1).toString('base64url') }],
    ['a key that is no base64url', { FLOVU_OPERATOR_TOTP_KEY: `${KEY.slice(0, 42)}*` }],
    ['a host name with a scheme', { FLOVU_OPERATOR_HOST: 'https://betrieb.flovu.test' }],
    ['a host name with a port', { FLOVU_OPERATOR_HOST: 'betrieb.flovu.test:443' }],
    ['another database role', { FLOVU_OPERATOR_USER: 'fluvo_app' }],
  ])('refuses to start with %s', (_label, change) => {
    const result = resolveOperatorArea({ ...COMPLETE, ...change });
    expect(result.kind).toBe('invalid');
    expect(JSON.stringify(result)).not.toContain(KEY);
    expect(JSON.stringify(result)).not.toContain(ROLE_PASSWORD);
  });
});
