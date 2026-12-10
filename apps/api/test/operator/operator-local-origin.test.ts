import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';

// Der lokale Weg auf App-Ebene (ADR 0071 Punkt 2 „CSRF“ mit Nachtrag zum lokalen Weg): Die strenge Herkunftspruefung
// erwartet die Herkunft, die `buildApp` aus der beim Start geprueften Lage bildet. Ohne TLS, ohne Tuersteher, auf einem
// Namen unter `.localhost` und ausserhalb von `production` ist das `http`; in `production` bleibt es `https`, und ein
// `http`-Aufruf faellt mit 403. Den Fall hinter dem Tuersteher prueft `operator-forbidden-origin.test.ts`. Abmelden ohne Cookie endet vor jeder Abfrage mit 401: Kein Weg hier erreicht die Datenbank.

const LOCAL_HOST = 'operator.localhost';
const PORT = 3000;
const HOST_HEADER = `${LOCAL_HOST}:${PORT}`;
const LOCAL_ORIGIN = `http://${LOCAL_HOST}:${PORT}`;
const TOTP_KEY = Buffer.alloc(32, 0x5a);

let app: FastifyInstance | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function signOut(nodeEnv: string | undefined): Promise<number> {
  app = buildApp({
    ...(nodeEnv === undefined ? {} : { nodeEnv }),
    operator: { host: LOCAL_HOST, port: PORT, totpKey: TOTP_KEY },
  });
  const res = await app.inject({
    method: 'POST',
    url: '/api/operator/session/end',
    headers: {
      host: HOST_HEADER,
      origin: LOCAL_ORIGIN,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    },
    payload: '',
  });
  return res.statusCode;
}

describe('operator origin of the local setup', () => {
  it.each([
    ['without NODE_ENV', undefined],
    ['in development', 'development'],
  ])('accepts a write call from the http origin on .localhost %s', async (_label, nodeEnv) => {
    // 401 kommt erst nach der Herkunftspruefung: Abmelden ohne Sitzung.
    expect(await signOut(nodeEnv)).toBe(401);
  });

  it('refuses a write call from the http origin in production', async () => {
    expect(await signOut('production')).toBe(403);
  });
});
