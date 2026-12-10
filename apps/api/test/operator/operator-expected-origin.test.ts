import { describe, expect, it } from 'vitest';
import { expectedOrigin } from '../../src/operator/routes.js';

// Erwartete Herkunft der strengen Herkunftsprüfung auf dem Betreiber-Namen (ADR 0071 Punkt 2 „CSRF“ mit Nachtrag zum
// lokalen Weg): grundsätzlich `https`, Betreiber-Name und Port. Unverschlüsselt `http` gilt nur, wenn alle vier
// Bedingungen zugleich stimmen: kein TLS eingerichtet, kein Türsteher davor (Betriebsart direkt), der Name ist
// `localhost` oder endet auf `.localhost`, und die Umgebung ist nicht `production` (Nachtrag 2026-12-09). Eine
// Loopback-Adresse als Name zählt nicht dazu. Jede andere Lage bleibt bei `https`.

const LOCAL = {
  host: 'operator.localhost',
  port: 3000,
  tls: false,
  proxy: false,
  nodeEnv: 'development',
};

describe('expectedOrigin', () => {
  it.each([
    ['a name under .localhost', 'operator.localhost', 'http://operator.localhost:3000'],
    ['localhost itself', 'localhost', 'http://localhost:3000'],
    ['a deeper name under .localhost', 'a.b.localhost', 'http://a.b.localhost:3000'],
  ])('allows http for %s without TLS outside production', (_label, host, origin) => {
    expect(expectedOrigin({ ...LOCAL, host })).toBe(origin);
  });

  it('allows http without a set NODE_ENV', () => {
    expect(expectedOrigin({ ...LOCAL, nodeEnv: undefined })).toBe('http://operator.localhost:3000');
  });

  it('leaves out the standard port 80 of http', () => {
    expect(expectedOrigin({ ...LOCAL, port: 80 })).toBe('http://operator.localhost');
  });

  it('never allows http in production, even locally without TLS', () => {
    expect(expectedOrigin({ ...LOCAL, nodeEnv: 'production' })).toBe(
      'https://operator.localhost:3000',
    );
  });

  it('stays with https when TLS is set up', () => {
    expect(expectedOrigin({ ...LOCAL, tls: true })).toBe('https://operator.localhost:3000');
  });

  it('stays with https behind the proxy, even for a local name outside production', () => {
    expect(expectedOrigin({ ...LOCAL, proxy: true })).toBe('https://operator.localhost:3000');
    expect(expectedOrigin({ ...LOCAL, proxy: true, nodeEnv: undefined, port: 443 })).toBe(
      'https://operator.localhost',
    );
  });

  it.each([
    ['a public name', 'betrieb.flovu.test'],
    ['a name that only starts with localhost', 'localhost.flovu.test'],
    ['a name that only ends like localhost', 'operatorlocalhost'],
    ['a loopback address', '127.0.0.1'],
    ['another loopback address', '127.0.0.2'],
    ['a loopback name other than localhost', 'ip6-localhost'],
  ])('stays with https for %s', (_label, host) => {
    expect(expectedOrigin({ ...LOCAL, host })).toBe(`https://${host}:3000`);
  });

  it('keeps the https origin of the operator host behind the proxy', () => {
    expect(
      expectedOrigin({
        host: 'betrieb.flovu.test',
        port: 443,
        tls: false,
        proxy: true,
        nodeEnv: 'production',
      }),
    ).toBe('https://betrieb.flovu.test');
  });

  it('keeps the port of a non-standard https port', () => {
    expect(
      expectedOrigin({
        host: 'betrieb.flovu.test',
        port: 8443,
        tls: true,
        proxy: false,
        nodeEnv: 'production',
      }),
    ).toBe('https://betrieb.flovu.test:8443');
  });
});
