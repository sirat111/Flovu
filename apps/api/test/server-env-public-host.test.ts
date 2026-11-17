import { describe, expect, it } from 'vitest';
import { parseServerEnv } from '../src/server-env.js';

// Rechnername hinter dem Türsteher: `FLOVU_PUBLIC_HOST` ist in der Betriebsart `proxy` Pflicht. Test- und
// Produktions-Adresse liegen unter derselben Domain; das Programm beantwortet nur Anfragen an genau seinen
// Namen. Der Wert ist ein reiner Rechnername in Kleinschreibung — keine IP, kein Port, kein Pfad, kein
// Schema. Die Meldung nennt nur den Feldnamen, nie den Wert (ADR 0035 D4). Namen unter `.test` sind erfunden.

const PROXY_ENV = {
  FLOVU_TRANSPORT: 'proxy',
  FLOVU_TRUSTED_PROXY: '10.154.0.2',
  FLOVU_HOST: '0.0.0.0',
} as const;

function messageOf(env: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('parseServerEnv sollte werfen, hat aber eine Konfiguration geliefert');
}

describe('parseServerEnv: public host name', () => {
  it('requires FLOVU_PUBLIC_HOST in proxy mode', () => {
    expect(messageOf({ ...PROXY_ENV })).toContain('FLOVU_PUBLIC_HOST');
    expect(messageOf({ ...PROXY_ENV, FLOVU_PUBLIC_HOST: '' })).toContain('FLOVU_PUBLIC_HOST');
  });

  it.each([
    { kind: 'an IPv4 address', value: '203.0.113.5' },
    { kind: 'an IPv6 address', value: '2001:db8::5' },
    { kind: 'a bracketed IPv6 address', value: '[2001:db8::5]' },
    { kind: 'a port', value: 'test.flovu.test:443' },
    { kind: 'a path', value: 'test.flovu.test/api' },
    { kind: 'a scheme', value: 'https://test.flovu.test' },
    { kind: 'capital letters', value: 'Test.Flovu.test' },
    { kind: 'a wildcard', value: '*.flovu.test' },
    { kind: 'white space', value: ' test.flovu.test' },
    { kind: 'a label starting with a hyphen', value: '-test.flovu.test' },
    { kind: 'an empty label', value: 'test..flovu.test' },
    { kind: 'user information', value: 'user@test.flovu.test' },
    { kind: 'a list', value: 'test.flovu.test,app.flovu.test' },
  ])('rejects $kind, naming the field only', ({ value }) => {
    const message = messageOf({ ...PROXY_ENV, FLOVU_PUBLIC_HOST: value });
    expect(message).toContain('FLOVU_PUBLIC_HOST');
    expect(message).not.toContain(value.trim());
  });

  it.each(['test.flovu.test', 'app.flovu.test', 'fluvo-1.example.test'])(
    'accepts the host name %s and hands it on',
    (value) => {
      const config = parseServerEnv({ ...PROXY_ENV, FLOVU_PUBLIC_HOST: value });
      expect(config.publicHost).toBe(value);
      expect(config.trustedProxy).toBe(PROXY_ENV.FLOVU_TRUSTED_PROXY);
    },
  );

  // Lokal ohne Türsteher gibt es keinen öffentlichen Namen; der Start bleibt wie bisher.
  it('does not require it in direct mode', () => {
    const config = parseServerEnv({});
    expect(config.host).toBe('127.0.0.1');
    expect(config).not.toHaveProperty('publicHost');
  });
});
