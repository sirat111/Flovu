import fastifyCookie from '@fastify/cookie';
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { resolveSession } from '@fluvo/db';
import type { UserRole } from '@fluvo/schemas';
import type { KeyedThrottleKey } from '../throttle.js';

// Auth-Grenze (ADR 0025). Tenant, Rolle und Akteur der Kern-Befehle stammen ausschliesslich aus
// `request.auth`, nie aus dem Body.
export interface RequestAuth {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: UserRole;
  readonly deviceId: string;
  // Anmeldezeitpunkt der Sitzung (created_at) fuer „angemeldet seit".
  readonly signedInAt: Date;
}

// Praefix __Host- (ADR 0025 Punkt 1, ADR 0063): Test- und Produktions-Adresse liegen unter derselben Domain und
// sind fuer den Browser dieselbe Site. Mit dem Praefix nimmt der Browser das Cookie nur ohne `Domain`, mit
// `Secure` und `Path=/` an; es gilt dann nur fuer genau die Adresse, die es gesetzt hat. Der Rest des Namens
// bleibt `fluvo`, weil er gespeichert ist (ADR 0063). Ein Cookie unter dem frueheren Namen ohne Praefix wird
// nicht mehr gelesen: das Geraet gilt als nicht angemeldet und meldet sich einmal neu an.
export const COOKIE_NAME = '__Host-fluvo_session';

// Dieselbe Form, die `signIn` protokolliert.
export function actorOf(auth: RequestAuth): string {
  return `user:${auth.userId}`;
}

declare module 'fastify' {
  interface FastifyRequest {
    // `null`, bis der Sitzungs-Hook eine gueltige Sitzung gesetzt hat.
    auth: RequestAuth | null;
  }
  interface FastifyInstance {
    requireSession: preHandlerAsyncHookHandler;
  }
}

export interface AuthPluginOptions {
  readonly now: () => Date;
}

// Fehlt die Sitzung, wurde die Route ohne `requireSession` registriert — Programmierfehler, laut werfen.
export function authOf(request: FastifyRequest): RequestAuth {
  if (request.auth === null) throw new Error('authOf: route reached without a resolved session');
  return request.auth;
}

// Drosselschluessel der Routen hinter der Sitzung: das Geraet, nicht die Sitzung, damit eine Neuanmeldung kein
// frisches Budget gibt. Die Geraete-ID lebt nur im Speicher der Drossel und wird in deren Zeilen nie geloggt
// (ADR 0036); Ausnahme sind die Zeilen des Fehler-Meldewegs im Server-Protokoll (ADR 0060 Abschnitt 3).
export function deviceThrottleKey(request: FastifyRequest): KeyedThrottleKey {
  const auth = authOf(request);
  return { tenantId: auth.tenantId, deviceId: auth.deviceId };
}

// Inhaber-Routen (ADR 0050 Punkt 5), hinter `requireSession`. Vor der Body-Pruefung, damit Nicht-Inhaber nichts
// ueber die Body-Form erfahren.
export const requireOwner: preHandlerAsyncHookHandler = async (request, reply) => {
  if (authOf(request).role !== 'owner') {
    await reply.code(403).send({ error: 'forbidden' });
  }
};

export const authPlugin: FastifyPluginAsync<AuthPluginOptions> = async (app, opts) => {
  // Unsigniert: das Sitzungs-Token ist selbst 256 Bit Zufall und wird serverseitig nachgeschlagen.
  await app.register(fastifyCookie);
  app.decorateRequest('auth', null);

  const requireSession: preHandlerAsyncHookHandler = async (request, reply) => {
    // Nur das Cookie zaehlt — nie ein Token aus Body, Query oder einem anderen Header des Clients.
    const token = request.cookies[COOKIE_NAME];
    const session = token === undefined ? null : await resolveSession(token, opts.now());
    if (session === null) {
      await reply.code(401).send({ error: 'unauthorized' });
      return;
    }
    request.auth = {
      tenantId: session.tenant_id,
      userId: session.user_id,
      role: session.role,
      deviceId: session.device_id,
      signedInAt: session.signed_in_at,
    };
  };
  app.decorate('requireSession', requireSession);
};

// Die Dekorationen muessen die Routen-Plugins erreichen; das Symbol hebt Fastifys Kapselung auf wie
// `fastify-plugin`, ohne die Zusatzabhaengigkeit.
Object.defineProperty(authPlugin, Symbol.for('skip-override'), { value: true });
