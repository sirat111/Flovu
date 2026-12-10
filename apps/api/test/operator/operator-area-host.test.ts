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

// Ein Name auf dem eigenen Rechner taugt nur fuer den lokalen Weg ohne TLS (ADR 0070 Punkt 2 mit Nachtrag); in
// `production` erwartete die Herkunftspruefung `https` auf einem Namen, den kein Zertifikat traegt, und jede Anmeldung
// scheiterte erst im Browser. Der Start bricht deshalb gleich ab und nennt nur Feldnamen.
describe('operator host name on the own machine', () => {
  it.each([
    ['a name under .localhost', 'betrieb.localhost'],
    ['a deeper name under .localhost', 'a.b.localhost'],
  ])('refuses %s in production', (_label, host) => {
    expect(
      resolveOperatorArea({ ...COMPLETE, FLOVU_OPERATOR_HOST: host, NODE_ENV: 'production' }),
    ).toEqual({ kind: 'invalid', fields: ['FLOVU_OPERATOR_HOST', 'NODE_ENV'] });
  });

  it('stops the start in production with a message that names only the fields', () => {
    let message = '';
    try {
      operatorAreaFromEnv(
        { ...COMPLETE, FLOVU_OPERATOR_HOST: 'betrieb.localhost', NODE_ENV: 'production' },
        3000,
      );
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toMatch(/FLOVU_OPERATOR_HOST, NODE_ENV/);
    expect(message).not.toContain('betrieb.localhost');
  });

  it('refuses localhost itself in every environment', () => {
    for (const nodeEnv of ['production', 'development']) {
      expect(
        resolveOperatorArea({ ...COMPLETE, FLOVU_OPERATOR_HOST: 'localhost', NODE_ENV: nodeEnv }),
      ).toMatchObject({ kind: 'invalid' });
    }
  });

  it.each([
    ['without NODE_ENV', {}],
    ['in development', { NODE_ENV: 'development' }],
  ])('accepts a name under .localhost %s', (_label, extra) => {
    expect(
      resolveOperatorArea({ ...COMPLETE, FLOVU_OPERATOR_HOST: 'betrieb.localhost', ...extra }),
    ).toMatchObject({ kind: 'on', host: 'betrieb.localhost' });
  });

  it('accepts a public name in production', () => {
    expect(resolveOperatorArea({ ...COMPLETE, NODE_ENV: 'production' })).toMatchObject({
      kind: 'on',
      host: 'betrieb.flovu.test',
    });
  });
});
