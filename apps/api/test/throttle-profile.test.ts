import { describe, expect, it } from 'vitest';
import { operatorSignInLimitsFor } from '../src/app.js';
import { parseServerEnv } from '../src/server-env.js';
import { throttleOptionsFor } from '../src/throttle-defaults.js';

// Bremsen des Ende-zu-Ende-Laufs: Dort laufen Hunderte Fälle nacheinander über ein Gerät und eine Adresse gegen
// einen Server und schöpften die Budgets eines Tablets in Sekunden aus. `FLOVU_THROTTLE_PROFILE=e2e` hebt die
// Grenzen nur dort an. Ohne Angabe bleibt alles beim Standard, und ein Server, den ein anderer Rechner erreicht
// (TLS, anderer Host, Türsteher), startet mit dem Profil gar nicht. Pfade und Adressen erfunden.

const CERT_FILE = '/pfad/cert.pem (erfunden)';
const KEY_FILE = '/pfad/key.pem (erfunden)';

function messageOf(env: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('parseServerEnv sollte werfen, hat aber eine Konfiguration geliefert');
}

describe('throttle profile in the server environment', () => {
  it('is standard when nothing is set', () => {
    expect(parseServerEnv({}).throttleProfile).toBe('standard');
  });

  it('accepts e2e for plain text on loopback', () => {
    for (const host of ['127.0.0.1', '::1', 'localhost']) {
      const config = parseServerEnv({ FLOVU_HOST: host, FLOVU_THROTTLE_PROFILE: 'e2e' });
      expect(config.throttleProfile).toBe('e2e');
    }
  });

  it('refuses e2e for a server other machines can reach, naming the field only', () => {
    const reachable: NodeJS.ProcessEnv[] = [
      { FLOVU_TLS_CERT_FILE: CERT_FILE, FLOVU_TLS_KEY_FILE: KEY_FILE },
      { FLOVU_HOST: '0.0.0.0', FLOVU_TLS_CERT_FILE: CERT_FILE, FLOVU_TLS_KEY_FILE: KEY_FILE },
      { NODE_ENV: 'production' },
      {
        FLOVU_TRANSPORT: 'proxy',
        FLOVU_HOST: '0.0.0.0',
        FLOVU_TRUSTED_PROXY: '10.154.0.2',
        FLOVU_PUBLIC_HOST: 'app.example.test',
      },
    ];
    for (const env of reachable) {
      expect(parseServerEnv(env).throttleProfile).toBe('standard');
      const message = messageOf({ ...env, FLOVU_THROTTLE_PROFILE: 'e2e' });
      expect(message).toContain('FLOVU_THROTTLE_PROFILE');
      expect(message).not.toContain(CERT_FILE);
      expect(message).not.toContain('10.154.0.2');
    }
  });

  it('refuses an unknown profile', () => {
    expect(messageOf({ FLOVU_THROTTLE_PROFILE: 'off' })).toContain('FLOVU_THROTTLE_PROFILE');
  });
});

describe('throttleOptionsFor', () => {
  it('sets nothing for the standard profile, so every default of the app applies', () => {
    expect(throttleOptionsFor('standard')).toEqual({});
  });

  it('raises every hit limit of the e2e profile well above the standard and keeps windows and memory bounds', () => {
    const options = throttleOptionsFor('e2e');
    const entries = Object.entries(options);
    expect(entries.length).toBeGreaterThan(0);
    for (const [name, config] of entries) {
      if (config === undefined) throw new Error(`${name} fehlt`);
      expect(config.windowMs, name).toBe(60_000);
      expect(config.maxKeys, name).toBe(10_000);
      expect(config.limit, name).toBeGreaterThanOrEqual(1_000);
      if ('globalLimit' in config) expect(config.globalLimit, name).toBeGreaterThanOrEqual(100_000);
      if ('tenantLimit' in config) expect(config.tenantLimit, name).toBeGreaterThanOrEqual(2_000);
    }
  });

  it('covers the paths the staff app reads and signs in on', () => {
    const options = throttleOptionsFor('e2e');
    expect(options.throttle?.limit).toBe(6_000);
    expect(options.signInIpThrottle?.limit).toBe(12_000);
    expect(options.orderReadThrottle?.limit).toBe(12_000);
    expect(options.orderReadThrottle?.tenantLimit).toBe(120_000);
    expect(options.masterDataThrottle?.limit).toBe(6_000);
  });

  it('leaves the printer, the phone AI, the operator key and the public menu at their standard', () => {
    const options = throttleOptionsFor('e2e');
    for (const name of [
      'publicMenuIpThrottle',
      'operatorKeyThrottle',
      'healthThrottle',
      'cloudPrntIpThrottle',
      'cloudPrntConfirmIpThrottle',
      'cloudPrntRejectedPairThrottle',
      'cloudPrntRejectedThrottle',
      'cloudPrntDeviceThrottle',
      'cloudPrntConfirmDeviceThrottle',
      'voiceIpThrottle',
      'voiceTenantThrottle',
      'voiceEscalationThrottle',
    ]) {
      expect(options).not.toHaveProperty(name);
    }
  });
});

// Die Betreiber-Fälle melden sich je Fall an; laufen sie schnell, schöpften sie den Deckel je Adresse in einer
// Minute aus. Der gemeinsame Deckel für Fehlversuche und das Fenster bleiben, wie sie sind.
describe('operatorSignInLimitsFor', () => {
  it('sets nothing for the standard profile', () => {
    expect(operatorSignInLimitsFor('standard')).toEqual({});
  });

  it('raises only the per-source limit of the operator sign-in in the e2e profile', () => {
    expect(operatorSignInLimitsFor('e2e')).toEqual({ perSourceLimit: 1_000 });
  });
});
