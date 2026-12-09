import { describe, expect, it } from 'vitest';
import { operatorAreaFromEnv, resolveOperatorArea } from '../../src/operator/env.js';

// Der Betreiber-Bereich braucht einen eigenen Rechnernamen (ADR 0070 Punkt 1): Unter ihm gibt es nur
// `/api/operator/*`. Traegt er den oeffentlichen Namen der Restaurants, bekaeme jeder Restaurant-Weg 404; der Server
// startet dann nicht. Genannt werden nur die Namen der Felder.

const COMPLETE = {
  FLOVU_OPERATOR_HOST: 'betrieb.flovu.test',
  FLOVU_OPERATOR_USER: 'fluvo_operator',
  FLOVU_OPERATOR_PASSWORD: 'erfundenes Rollen Passwort',
  FLOVU_OPERATOR_TOTP_KEY: Buffer.alloc(32, 0x5a).toString('base64url'),
};

describe('operator host name next to the public host name', () => {
  it.each([
    ['the same name', 'betrieb.flovu.test'],
    ['the same name in other letter case', 'Betrieb.Flovu.Test'],
  ])('refuses %s as the public host name', (_label, publicHost) => {
    expect(resolveOperatorArea({ ...COMPLETE, FLOVU_PUBLIC_HOST: publicHost })).toEqual({
      kind: 'invalid',
      fields: ['FLOVU_OPERATOR_HOST', 'FLOVU_PUBLIC_HOST'],
    });
  });

  it('stops the start and names only the fields', () => {
    expect(() =>
      operatorAreaFromEnv({ ...COMPLETE, FLOVU_PUBLIC_HOST: 'betrieb.flovu.test' }, 443),
    ).toThrow(/FLOVU_OPERATOR_HOST, FLOVU_PUBLIC_HOST/);
  });

  it('accepts a public host name of its own', () => {
    expect(resolveOperatorArea({ ...COMPLETE, FLOVU_PUBLIC_HOST: 'app.flovu.test' })).toMatchObject(
      {
        kind: 'on',
        host: 'betrieb.flovu.test',
      },
    );
  });
});
