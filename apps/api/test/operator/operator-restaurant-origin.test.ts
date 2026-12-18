import { describe, expect, it } from 'vitest';
import { restaurantOriginFor } from '../../src/operator/env.js';

// Herkunft der Restaurant-App aus Sicht des Browsers (ADR 0075 Punkt 1), einmal beim Start gebildet: Dorthin schickt die
// Betreiber-App das Formular mit dem Einmal-Ticket, und genau diese Herkunft erlaubt ihre `form-action`. Hinter dem
// Türsteher ist es der öffentliche Name. Ohne ihn taugt nur der eigene Rechner: Unter einer Adresse wie `0.0.0.0`
// lauscht der Server, aber kein Browser erreicht ihn dort. Der Start bricht dann ab und nennt nur die Einstellungen,
// nie den Wert.

const TLS = { certFile: 'erfunden.crt', keyFile: 'erfunden.key' };

function messageOf(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('restaurantOriginFor sollte werfen, hat aber nicht geworfen');
}

describe('restaurantOriginFor', () => {
  it.each([
    [
      'the public host name',
      { host: '0.0.0.0', port: 3000, publicHost: 'app.flovu.test' },
      'https://app.flovu.test',
    ],
    [
      'the public host name before the own address, port and TLS',
      { host: '127.0.0.1', port: 8443, tls: TLS, publicHost: 'app.flovu.test' },
      'https://app.flovu.test',
    ],
    ['the loopback address', { host: '127.0.0.1', port: 3000 }, 'http://127.0.0.1:3000'],
    ['localhost', { host: 'localhost', port: 3000 }, 'http://localhost:3000'],
    ['own TLS', { host: 'localhost', port: 8443, tls: TLS }, 'https://localhost:8443'],
    ['the standard port of http', { host: '127.0.0.1', port: 80 }, 'http://127.0.0.1'],
    ['the standard port of https', { host: 'localhost', port: 443, tls: TLS }, 'https://localhost'],
    ['port 443 without TLS', { host: '127.0.0.1', port: 443 }, 'http://127.0.0.1:443'],
    ['port 80 with TLS', { host: 'localhost', port: 80, tls: TLS }, 'https://localhost:80'],
  ])('answers the whole origin for %s', (_label, config, origin) => {
    expect(restaurantOriginFor(config)).toBe(origin);
    // Genau die Schreibweise, die der Browser als Herkunft schickt.
    expect(new URL(origin).origin).toBe(origin);
  });

  it.each(['0.0.0.0', '::', '::1', '192.0.2.17', 'rechner.flovu.test', 'localhost.flovu.test'])(
    'refuses the host %s without a public host name, with and without TLS',
    (host) => {
      for (const config of [
        { host, port: 3000 },
        { host, port: 3000, tls: TLS },
      ]) {
        const message = messageOf(() => restaurantOriginFor(config));
        expect(message).toContain('FLOVU_OPERATOR_CUSTOMER_ACCESS');
        expect(message).toContain('FLOVU_PUBLIC_HOST');
        // Die Meldung nennt die Einstellungen, nicht den Wert.
        expect(message).not.toContain(host);
      }
    },
  );
});
