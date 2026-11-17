import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// Sitzungs-Cookie mit Präfix __Host- (ADR 0025 Punkt 1): Test- und Produktions-Adresse liegen unter derselben
// Domain und sind für den Browser dieselbe Site. Mit dem Präfix nimmt der Browser das Cookie nur ohne Domain,
// mit Secure und Path=/ an — es gilt so nur für genau die Adresse, die es gesetzt hat. Ohne Datenbank: das
// Abmelden ohne Sitzung löscht das Cookie, bevor es eine Sitzung sucht.

const NAME = '__Host-fluvo_session';

function setCookies(value: string | string[] | undefined): string[] {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

describe('session cookie', () => {
  it('logout clears exactly the __Host- session cookie with the attributes the prefix demands', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({ method: 'POST', url: '/api/auth/logout' });
      expect(res.statusCode).toBe(401);
      const cookies = setCookies(res.headers['set-cookie']);
      expect(cookies).toHaveLength(1);
      const [cleared = ''] = cookies;
      expect(cleared.startsWith(`${NAME}=;`)).toBe(true);
      expect(cleared).toContain('Secure');
      expect(cleared).toContain('HttpOnly');
      expect(cleared).toContain('SameSite=Strict');
      expect(cleared).toContain('Path=/');
      expect(cleared.toLowerCase()).not.toContain('domain=');
      expect(cleared.toLowerCase()).toMatch(/max-age=0|expires=thu, 01 jan 1970/);
    } finally {
      await app.close();
    }
  });

  // Nach der Umstellung meldet sich jeder einmal neu an: ein Cookie unter dem alten Namen ist keine Sitzung.
  it('does not take a cookie under the old name for a session', async () => {
    const app = buildApp();
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        headers: { cookie: 'fluvo_session=erfunden-alte-sitzung' },
      });
      expect(res.statusCode).toBe(401);
      const [cleared = ''] = setCookies(res.headers['set-cookie']);
      expect(cleared.startsWith(`${NAME}=;`)).toBe(true);
    } finally {
      await app.close();
    }
  });

  // Ein Tablet, das nach der Umstellung nur noch das alte Cookie mitschickt, gilt schlicht als nicht angemeldet:
  // dieselbe Antwort wie ganz ohne Cookie, kein Serverfehler, und der Wert steht in keiner Logzeile. So landet
  // es bei der Anmeldung statt bei einer Fehlermeldung.
  it('treats a device sending only the old cookie exactly like one without a cookie', async () => {
    const OLD_VALUE = 'erfunden-alte-sitzung-7c41';
    const lines: string[] = [];
    const app = buildApp({
      log: {
        level: 'trace',
        stream: {
          write(line: string): void {
            lines.push(line);
          },
        },
      },
    });
    try {
      const without = await app.inject({ method: 'GET', url: '/api/session' });
      const old = await app.inject({
        method: 'GET',
        url: '/api/session',
        headers: { cookie: `fluvo_session=${OLD_VALUE}` },
      });
      expect(without.statusCode).toBe(401);
      expect(old.statusCode).toBe(without.statusCode);
      expect(old.json()).toEqual(without.json());
      expect(lines.join('\n')).not.toContain(OLD_VALUE);
    } finally {
      await app.close();
    }
  });
});
