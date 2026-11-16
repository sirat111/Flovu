import { describe, expect, it } from 'vitest';
import { parseServerEnv } from '../src/server-env.js';

// Betriebsart hinter dem Tuersteher (ADR 0061 Punkt 1): `FLUVO_TRANSPORT` ist `direct` (Standard, wie bisher)
// oder `proxy`; `FLUVO_TRUSTED_PROXY` nennt genau eine IP-Adresse des Tuerstehers. Verwechslungen werden beim
// Start abgewiesen statt still korrigiert, und die Meldung nennt nur Feldnamen, nie Werte (ADR 0035 D4).
//
// Die Adressen sind private bzw. Dokumentations-Adressen, die Pfade erkennbar erfunden.

const PROXY_IPV4 = '10.154.0.2';
const PROXY_IPV6 = 'fd00:154::2';
const CERT_FILE = '/pfad/cert.pem (erfunden)';
const KEY_FILE = '/pfad/key.pem (erfunden)';

// Faengt die Meldung eines abgewiesenen Aufrufs ein; liefert die Funktion stattdessen eine Konfiguration, ist
// der Test aussagekraeftig rot.
function messageOf(env: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('parseServerEnv sollte werfen, hat aber eine Konfiguration geliefert');
}

describe('parseServerEnv: transport mode', () => {
  describe('without FLUVO_TRANSPORT (direct, as before)', () => {
    it('still rejects a non-loopback host without TLS', () => {
      const message = messageOf({ FLUVO_HOST: '0.0.0.0' });
      expect(message).toContain('FLUVO_HOST');
    });

    it('has no trusted proxy in its result', () => {
      const config = parseServerEnv({});
      expect(config).not.toHaveProperty('trustedProxy');
    });

    it('treats an explicit direct like the default', () => {
      expect(messageOf({ FLUVO_TRANSPORT: 'direct', FLUVO_HOST: '0.0.0.0' })).toContain(
        'FLUVO_HOST',
      );
      const config = parseServerEnv({ FLUVO_TRANSPORT: 'direct' });
      expect(config.host).toBe('127.0.0.1');
      expect(config).not.toHaveProperty('trustedProxy');
    });

    it('treats an empty trusted proxy address as not set', () => {
      const config = parseServerEnv({ FLUVO_TRANSPORT: 'direct', FLUVO_TRUSTED_PROXY: '' });
      expect(config).not.toHaveProperty('trustedProxy');
      expect(parseServerEnv({ FLUVO_TRUSTED_PROXY: '' })).not.toHaveProperty('trustedProxy');
    });
  });

  describe('rejected combinations', () => {
    // Wer eine Tuersteher-Adresse setzt, aber `proxy` vergisst, glaubt sich geschuetzt und ist es nicht.
    it('rejects a trusted proxy address in direct mode, naming fields only', () => {
      for (const env of [
        { FLUVO_TRUSTED_PROXY: PROXY_IPV4 },
        { FLUVO_TRANSPORT: 'direct', FLUVO_TRUSTED_PROXY: PROXY_IPV4 },
      ]) {
        const message = messageOf(env);
        expect(message).toMatch(/FLUVO_TRUSTED_PROXY|FLUVO_TRANSPORT/);
        expect(message).not.toContain(PROXY_IPV4);
      }
    });

    it('rejects proxy mode without a trusted proxy address', () => {
      expect(messageOf({ FLUVO_TRANSPORT: 'proxy' })).toContain('FLUVO_TRUSTED_PROXY');
      expect(messageOf({ FLUVO_TRANSPORT: 'proxy', FLUVO_TRUSTED_PROXY: '' })).toContain(
        'FLUVO_TRUSTED_PROXY',
      );
    });

    it('rejects proxy mode together with TLS files, without echoing the paths', () => {
      const message = messageOf({
        FLUVO_TRANSPORT: 'proxy',
        FLUVO_TRUSTED_PROXY: PROXY_IPV4,
        FLUVO_TLS_CERT_FILE: CERT_FILE,
        FLUVO_TLS_KEY_FILE: KEY_FILE,
      });
      expect(message).toMatch(/FLUVO_TRANSPORT|FLUVO_TLS_CERT_FILE|FLUVO_TLS_KEY_FILE/);
      expect(message).not.toContain(CERT_FILE);
      expect(message).not.toContain(KEY_FILE);
      expect(message).not.toContain(PROXY_IPV4);
    });

    it('rejects an unknown transport value without echoing it', () => {
      const unknown = 'tunnel-erfunden-xyz';
      const message = messageOf({ FLUVO_TRANSPORT: unknown });
      expect(message).toContain('FLUVO_TRANSPORT');
      expect(message).not.toContain(unknown);
    });

    // Der Host ist die Netz-Schnittstelle, damit nur die Tuersteher-Adresse selbst den Start verhindern kann.
    it.each([
      { kind: 'a range', value: '10.0.0.0/24' },
      { kind: 'a list', value: '10.0.0.2,10.0.0.3' },
      { kind: 'a host name', value: 'traefik' },
      { kind: 'the unspecified IPv4 address', value: '0.0.0.0' },
      { kind: 'the unspecified IPv6 address', value: '::' },
      { kind: 'the unspecified address in IPv4-in-IPv6 notation', value: '::ffff:0.0.0.0' },
      // Loopback ist der Sonde im eigenen Container vorbehalten (ADR 0061 Punkt 3).
      { kind: 'the IPv4 loopback address', value: '127.0.0.1' },
      { kind: 'the IPv6 loopback address', value: '::1' },
      { kind: 'loopback in IPv4-in-IPv6 notation', value: '::ffff:7f00:1' },
      { kind: 'an IPv4 multicast address', value: '224.0.0.1' },
      { kind: 'an IPv6 multicast address', value: 'ff02::1' },
      { kind: 'the IPv4 broadcast address', value: '255.255.255.255' },
      { kind: 'an address with zone index', value: 'fe80::1%eth0' },
      { kind: 'an address from 0.0.0.0/8', value: '0.0.0.1' },
    ])('rejects $kind as trusted proxy address, naming the field only', ({ value }) => {
      const message = messageOf({
        FLUVO_TRANSPORT: 'proxy',
        FLUVO_TRUSTED_PROXY: value,
        FLUVO_HOST: '0.0.0.0',
      });
      expect(message).toContain('FLUVO_TRUSTED_PROXY');
      expect(message).not.toContain(value);
    });
  });

  // Lauscht fluvo im Container nur auf Loopback, erreicht der Tuersteher es nie; die Sonde ueber Loopback
  // bliebe trotzdem gruen. Deshalb Abbruch beim Start statt stiller 502.
  it.each([
    '127.0.0.1',
    '::1',
    'localhost',
    '127.0.0.2',
    '::ffff:127.0.0.1',
    '0:0:0:0:0:0:0:1',
    'LOCALHOST',
    'ip6-localhost',
    'ip6-loopback',
  ])('rejects proxy mode with loopback host %s, naming the field only', (host) => {
    const message = messageOf({
      FLUVO_TRANSPORT: 'proxy',
      FLUVO_TRUSTED_PROXY: PROXY_IPV4,
      FLUVO_HOST: host,
    });
    expect(message).toContain('FLUVO_HOST');
    expect(message).not.toContain(PROXY_IPV4);
  });

  describe('accepted proxy mode', () => {
    // Im Container lauscht fluvo auf der Netz-Schnittstelle; die Loopback-Pflicht entfaellt nur hier.
    it.each([
      { family: 'IPv4', address: PROXY_IPV4 },
      { family: 'IPv6', address: PROXY_IPV6 },
    ])('accepts $family trusted proxy with a non-loopback host and no TLS', ({ address }) => {
      const config = parseServerEnv({
        FLUVO_TRANSPORT: 'proxy',
        FLUVO_TRUSTED_PROXY: address,
        FLUVO_HOST: '0.0.0.0',
      });
      expect(config.host).toBe('0.0.0.0');
      expect(config.tls).toBeUndefined();
      expect(config.trustedProxy).toBe(address);
    });
  });
});
