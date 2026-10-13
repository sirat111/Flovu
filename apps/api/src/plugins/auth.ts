import fastifyCookie from '@fastify/cookie';
import type { FastifyPluginAsync, FastifyRequest, preHandlerAsyncHookHandler } from 'fastify';
import { resolveSession } from '@fluvo/db';
import type { UserRole } from '@fluvo/schemas';

// Auth-Grenze (AP-026, Plan B4; ADR 0025 Punkt 1/6). Ein `preHandler`-Hook liest das HttpOnly-Cookie
// `fluvo_session`, loest die Sitzung tenant-agnostisch auf (`resolveSession`, inkl. 24-h-Deckel und
// Geraetebindung) und setzt `request.auth` NUR serverseitig. Fehlt/ungueltig → 401, die Route wird nie
// erreicht. `tenant`/`role`/`actor` der Kern-Befehle stammen AUSSCHLIESSLICH hieraus, nie aus dem Body.
export interface RequestAuth {
  readonly tenantId: string;
  readonly userId: string;
  readonly role: UserRole;
  readonly deviceId: string;
}

export const COOKIE_NAME = 'fluvo_session';

// Audit-Akteur der Sitzung (K5: reine ID, `user:<uuid>`) — dieselbe Form, die `signIn` protokolliert.
export function actorOf(auth: RequestAuth): string {
  return `user:${auth.userId}`;
}

declare module 'fastify' {
  interface FastifyRequest {
    // `null`, bis der Sitzungs-Hook eine gueltige Sitzung gesetzt hat.
    auth: RequestAuth | null;
  }
  interface FastifyInstance {
    // Der `preHandler`-Hook fuer geschuetzte Routen (siehe `authPlugin`).
    requireSession: preHandlerAsyncHookHandler;
  }
}

export interface AuthPluginOptions {
  // Uhr hereingereicht (testbar) — der 24-h-Deckel wird gegen sie gemessen.
  readonly now: () => Date;
}

// Liefert die Sitzung einer geschuetzten Route. Fehlt sie, ist das ein Programmierfehler (Route ohne
// `requireSession` registriert) — Unerwartetes wird geworfen, nie still weitergearbeitet.
export function authOf(request: FastifyRequest): RequestAuth {
  if (request.auth === null) throw new Error('authOf: route reached without a resolved session');
  return request.auth;
}

export const authPlugin: FastifyPluginAsync<AuthPluginOptions> = async (app, opts) => {
  // Cookie-Handling ueber `@fastify/cookie` (genehmigte Abhaengigkeit, Sirat 2026-10-13). Unsigniert:
  // das Sitzungs-Token ist selbst 256 Bit Zufall und wird serverseitig als Hash nachgeschlagen.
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
    };
  };
  app.decorate('requireSession', requireSession);
};

// Die Dekorationen muessen die GESCHWISTER-Plugins (Routen) erreichen. Fastify kapselt Plugins normaler-
// weise; dieses Symbol hebt die Kapselung fuer dieses eine Plugin auf — genau das, was `fastify-plugin`
// tut, ohne die Zusatzabhaengigkeit.
Object.defineProperty(authPlugin, Symbol.for('skip-override'), { value: true });
