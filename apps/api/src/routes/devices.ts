import type { FastifyPluginAsync } from 'fastify';
import { registerDevice } from '@fluvo/core';
import { RegisterDeviceBodySchema } from '@fluvo/schemas';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';

// Betreiber-Bootstrap-Route `POST /devices` (AP-026, Plan B4; ADR 0025 Punkt 9). Registriert ein Geraet
// fuer einen Tenant. Abgesichert NICHT ueber eine Sitzung, sondern ueber den Betreiber-Schluessel aus der
// Umgebungsvariable `FLUVO_OPERATOR_KEY`: Vergleich zeitkonstant ueber SHA-256-Hashes, der Klartext wird
// nie geloggt. Die Variable wird ERST im Handler gelesen (nicht beim Bauen der App): fehlt sie, ist der
// Pfad schlicht geschlossen (401 wie bei falschem Schluessel) — `/health` und die Header bleiben davon
// unberuehrt. Body `{ tenant_id, kind, label? }` strict → 400 bei Fremdfeld. Erfolg → 201 mit
// `{ device_id, token }`; der Klartext-Token taucht danach in keiner weiteren Antwort auf.

export const OPERATOR_KEY_HEADER = 'x-operator-key';
export const OPERATOR_KEY_ENV = 'FLUVO_OPERATOR_KEY';
// Mindest-Entropie des Betreiber-Schluessels (Provisorium ADR 0025 P9, Review AP-026 R1 C4): ein zu
// kurzer Wert in der Umgebung zaehlt als „kein Schluessel" → fail-closed 401, auch wenn der Header ihn
// exakt trifft. So kann ein versehentlich schwacher Schluessel den Bootstrap-Pfad nie oeffnen.
export const OPERATOR_KEY_MIN_LENGTH = 32;

function digest(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

// Zeitkonstanter Vergleich ueber die Hashes (gleiche Laenge, keine fruehe Abbruchstelle). Ein nicht
// gesetzter oder zu kurzer Schluessel oder ein mehrfach gesendeter Header zaehlt als „kein gueltiger
// Schluessel".
export function operatorKeyMatches(presented: string | readonly string[] | undefined): boolean {
  const expected = process.env[OPERATOR_KEY_ENV];
  if (expected === undefined || expected.length < OPERATOR_KEY_MIN_LENGTH) return false;
  if (typeof presented !== 'string' || presented.length === 0) return false;
  return timingSafeEqual(digest(presented), digest(expected));
}

export interface DeviceRoutesOptions {
  readonly deps: ApiDeps;
}

export const deviceRoutes: FastifyPluginAsync<DeviceRoutesOptions> = async (app, opts) => {
  app.post('/devices', async (request, reply) => {
    // Schluessel VOR dem Body: ohne Betreiber-Recht gibt es auch keine Auskunft ueber die Body-Form.
    if (!operatorKeyMatches(request.headers[OPERATOR_KEY_HEADER])) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const body = await parseBody(RegisterDeviceBodySchema, request.body, reply);
    if (body === undefined) return reply;

    const result = await registerDevice(
      { tenantId: body.tenant_id, kind: body.kind, label: body.label },
      opts.deps,
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });
};
