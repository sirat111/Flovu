import { describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';

// AP-062 S3 / ADR 0035 D5 / Regel 8: Der Logger ist eingeschaltet, schreibt aber KEINE Personendaten,
// keine Tokens, keine URLs mit Kennungen und keine IP. Geloggt werden nur Methode, Routen-MUSTER,
// Status, reqId und bei Fehlern Typ/Code — nie der Fehlertext.
//
// `buildApp({ log: { level, stream } })` reicht einen eigenen Stream herein, der die Zeilen sammelt.
// Diese Datei ist ein DB-Test (`.db.test.ts`), weil die gepruefte Auth-Grenze echte Nachschlage-Pfade
// benutzt: `resolveSession` (beim Cookie) und der Login fragen Postgres. So ist der Lauf deterministisch
// (Env + DB garantiert), statt im Unit-Lauf auf eine zufaellig erreichbare DB zu stossen.
//
// Rot heute, weil `BuildAppOptions` die Option `log` nicht kennt und der Logger aus ist (app.ts Zeile
// 33) -> es wird keine einzige Zeile geschrieben, also schlaegt schon „es wird geloggt" fehl.

// Erfundene, erkennbar unechte Werte (keine echten Personendaten).
const ORDER_UUID = '11111111-1111-4111-8111-111111111111';
const SESSION_TOKEN = `erfundenes-sitzungstoken-${'a'.repeat(43)}`;
const DEVICE_TOKEN = `erfundenes-geraetetoken-${'b'.repeat(43)}`;
const PHONE = '+49 30 23125 999';
const NAME = 'Erika Beispiel (erfunden)';
const PIN = '4242';
const FORWARDED_IP = '203.0.113.9';
const USER_AGENT = 'ErfundenerBrowser/1.0';
const ROUTE_PATTERN = '/api/orders/:id/advance';
// PII-beladene Fehlermeldung einer „Abhaengigkeit", die beim 500 geworfen wird.
const CRASH_MESSAGE = `absturz mit ${PHONE} und ${NAME}`;

function collectingLog(lines: string[]): {
  readonly level: string;
  readonly stream: { write(line: string): void };
} {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

describe('apps/api request logger (no PII)', () => {
  it('loggt Methode, Routen-Muster und Status, aber nie Token, IP, Rufnummer oder Name', async () => {
    const lines: string[] = [];
    const app = buildApp({ log: collectingLog(lines) });
    try {
      // Geschuetzte Route mit (erfundenem) Sitzungs-Cookie, PII im Body, IP-/User-Agent-Headern.
      await app.inject({
        method: 'POST',
        url: `/api/orders/${ORDER_UUID}/advance`,
        headers: {
          cookie: `fluvo_session=${SESSION_TOKEN}`,
          'x-forwarded-for': FORWARDED_IP,
          'user-agent': USER_AGENT,
        },
        payload: { to: 'handed_over', contact_phone: PHONE, contact_name: NAME },
      });
      // Anmeldung mit Geraete-Token und PIN im Body.
      await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { device_token: DEVICE_TOKEN, user_id: ORDER_UUID, pin: PIN },
      });
    } finally {
      await app.close();
    }

    const log = lines.join('\n');

    // Der Logger ist an und hat etwas geschrieben.
    expect(lines.length).toBeGreaterThan(0);
    // Betriebssicht: Methode, Routen-MUSTER und die beiden Pfade sind da.
    expect(log).toContain(ROUTE_PATTERN);
    expect(log).toContain('/api/auth/login');
    expect(log).toContain('POST');
    expect(log).toContain('401');

    // Nichts Personenbeziehbares, kein Geheimnis, keine Kennung im Pfad:
    for (const forbidden of [
      ORDER_UUID,
      SESSION_TOKEN,
      'fluvo_session',
      DEVICE_TOKEN,
      PHONE,
      NAME,
      PIN,
      FORWARDED_IP,
      '127.0.0.1',
      'remoteAddress',
      USER_AGENT,
    ]) {
      expect(log, `Logzeile enthaelt Verbotenes: ${forbidden}`).not.toContain(forbidden);
    }
  });

  it('loggt bei einem 500 nur Fehlertyp/-code, nie die (PII-beladene) Fehlermeldung', async () => {
    const lines: string[] = [];
    // Eine Abhaengigkeit, deren Uhr mit einer PII-beladenen Meldung wirft -> erzwingt 500 in der
    // Auth-Vorpruefung (requireSession ruft now()), bevor irgendetwas anderes passiert.
    const deps = {
      now: (): Date => {
        throw new Error(CRASH_MESSAGE);
      },
      newId: (): string => ORDER_UUID,
      randomBytes: (size: number): Buffer => Buffer.alloc(size),
    };
    const app = buildApp({ deps, log: collectingLog(lines) });
    try {
      await app.inject({
        method: 'POST',
        url: `/api/orders/${ORDER_UUID}/advance`,
        headers: { cookie: `fluvo_session=${SESSION_TOKEN}` },
        payload: { to: 'handed_over' },
      });
    } finally {
      await app.close();
    }

    const log = lines.join('\n');
    expect(lines.length).toBeGreaterThan(0);
    expect(log).toContain('500');
    // Auffindbar bleibt der Fehler ueber die Programmstellen des Stacks (Funktion, Datei, Zeile) —
    // die enthalten keine Werte. Hier wirft die Uhr aus dieser Testdatei.
    expect(log).toContain('logger-no-pii.db.test.ts');
    // Die Fehlermeldung (mit Rufnummer und Name) steht NICHT im Log.
    expect(log).not.toContain(CRASH_MESSAGE);
    expect(log).not.toContain(PHONE);
    expect(log).not.toContain(NAME);
  });
});
