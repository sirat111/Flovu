import { isAbsolute } from 'node:path';
import { describe, expect, it } from 'vitest';

// AP-062 S2 / ADR 0035 D3+D4: Der Server-Einstieg prueft seine Umgebung EINMAL beim Start mit Zod.
// `parseServerEnv(env)` liefert eine `ServerConfig` oder wirft — die Fehlermeldung nennt NUR Feldnamen,
// nie Werte (Regel 8 / security.md: kein Leak von Schluesseln/Pfaden). Ohne TLS darf nur ein
// Loopback-Host gebunden werden (Klartext verlaesst nie den Rechner, ADR 0035 D3).
//
// Verhalten statt Umsetzung: geprueft werden Standardwerte, abgelehnte Eingaben und die
// Schweigsamkeit der Meldung. Rot heute, weil `apps/api/src/server-env.ts` noch nicht existiert.
import { parseServerEnv, type ServerConfig } from '../src/server-env.js';

// Hilfsfunktion: faengt die Fehlermeldung eines ungueltigen Aufrufs ein (oder meldet, dass NICHT geworfen
// wurde — dann ist der Test aussagekraeftig rot statt falsch gruen).
function messageOf(env: NodeJS.ProcessEnv): string {
  try {
    parseServerEnv(env);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('parseServerEnv sollte werfen, hat aber eine Konfiguration geliefert');
}

describe('parseServerEnv', () => {
  it('fuellt die Standardwerte, wenn nichts gesetzt ist (Loopback, Port 3000, info, kein TLS)', () => {
    const config: ServerConfig = parseServerEnv({});
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(3000);
    expect(config.logLevel).toBe('info');
    expect(config.tls).toBeUndefined();
    // Standard-staticDir ist ein ABSOLUTER Pfad auf apps/web-staff/dist.
    expect(isAbsolute(config.staticDir)).toBe(true);
    expect(config.staticDir.replaceAll('\\', '/')).toMatch(/apps\/web-staff\/dist$/);
  });

  it('uebernimmt gesetzte Werte', () => {
    const config = parseServerEnv({
      FLUVO_HOST: '127.0.0.1',
      FLUVO_PORT: '8443',
      FLUVO_LOG_LEVEL: 'debug',
      FLUVO_STATIC_DIR: '/srv/fluvo/web (erfunden)',
    });
    expect(config.host).toBe('127.0.0.1');
    expect(config.port).toBe(8443);
    expect(config.logLevel).toBe('debug');
    expect(config.staticDir).toBe('/srv/fluvo/web (erfunden)');
  });

  it('weist einen ungueltigen Port ab; die Meldung nennt FLUVO_PORT, aber nie den Wert', () => {
    const badValue = 'kein-port-sondern-ein-geheimnis-999999999';
    const message = messageOf({ FLUVO_PORT: badValue });
    expect(message).toContain('FLUVO_PORT');
    expect(message).not.toContain(badValue);
  });

  it('weist einen Port ausserhalb 1..65535 ab', () => {
    expect(() => parseServerEnv({ FLUVO_PORT: '0' })).toThrow();
    expect(() => parseServerEnv({ FLUVO_PORT: '70000' })).toThrow();
  });

  it('verlangt beide TLS-Dateien oder keine (nur Zertifikat gesetzt -> Fehler)', () => {
    const message = messageOf({ FLUVO_TLS_CERT_FILE: '/pfad/cert.pem (erfunden)' });
    // Die Meldung nennt mindestens einen der TLS-Feldnamen, aber nicht den Pfadwert.
    expect(message).toMatch(/FLUVO_TLS_(CERT|KEY)_FILE/);
    expect(message).not.toContain('/pfad/cert.pem (erfunden)');
  });

  it('weist einen LAN-Host OHNE TLS ab (nur Loopback im Klartext erlaubt)', () => {
    const message = messageOf({ FLUVO_HOST: '192.168.1.50' });
    expect(message).toContain('FLUVO_HOST');
    // Auch hier: der Host-Wert wird nicht in die Meldung gespiegelt.
    expect(message).not.toContain('192.168.1.50');
    expect(() => parseServerEnv({ FLUVO_HOST: '0.0.0.0' })).toThrow();
  });

  it('erlaubt die Loopback-Hosts ohne TLS', () => {
    for (const host of ['127.0.0.1', '::1', 'localhost']) {
      const config = parseServerEnv({ FLUVO_HOST: host });
      expect(config.host).toBe(host);
      expect(config.tls).toBeUndefined();
    }
  });

  it('erlaubt einen LAN-Host MIT vollstaendigem TLS-Paar', () => {
    const config = parseServerEnv({
      FLUVO_HOST: '192.168.1.50',
      FLUVO_TLS_CERT_FILE: '/pfad/cert.pem (erfunden)',
      FLUVO_TLS_KEY_FILE: '/pfad/key.pem (erfunden)',
    });
    expect(config.host).toBe('192.168.1.50');
    expect(config.tls).toEqual({
      certFile: '/pfad/cert.pem (erfunden)',
      keyFile: '/pfad/key.pem (erfunden)',
    });
  });

  it('weist ein unbekanntes Log-Level ab, ohne den Wert zu spiegeln', () => {
    const badLevel = 'geheimes-level-xyz';
    const message = messageOf({ FLUVO_LOG_LEVEL: badLevel });
    expect(message).toContain('FLUVO_LOG_LEVEL');
    expect(message).not.toContain(badLevel);
  });
});
