import type { FastifyPluginAsync } from 'fastify';

// Sicherheits-Header und enge CORS-Grundlage an der HTTP-Grenze (AP-026, Plan B4; ADR 0025 Punkt 6,
// security.md „Sicherheits-Header eng, CORS eng, same-origin fuer die Staff-PWA"). Das Plugin setzt auf
// JEDER Antwort (auch Fehlern und 404) `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
// `Referrer-Policy: no-referrer` und `Cache-Control: no-store`.
//
// CORS von Hand, klein: Es gibt KEINEN Freibrief (`*`) und keine Spiegelung eines beliebigen `Origin`.
// Nur Herkuenfte aus der Allowlist `FLUVO_CORS_ORIGINS` (kommagetrennt; Standard leer = kein CORS, die
// Staff-PWA laeuft same-origin) bekommen `Access-Control-Allow-Origin` mit genau ihrer Herkunft und
// duerfen Cookies mitsenden. Ein Preflight (`OPTIONS`) einer erlaubten Herkunft wird mit 204 beantwortet;
// alles andere laeuft ohne CORS-Header weiter (der Browser blockt dann).

export interface SecurityHeadersOptions {
  readonly allowedOrigins: ReadonlySet<string>;
}

// Liest die Allowlist einmal aus der Umgebung (leer, wenn nicht gesetzt).
export function corsOriginsFromEnv(value: string | undefined): ReadonlySet<string> {
  if (value === undefined) return new Set();
  return new Set(
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );
}

const ALLOWED_METHODS = 'POST, GET, OPTIONS';
// Nur Content-Type: der Betreiber-Bootstrap (X-Operator-Key) ist Server-zu-Server, nicht Browser —
// kein Grund, den Header für Browser-Herkünfte freizugeben (Review AP-026 R2, security-reviewer K1).
const ALLOWED_HEADERS = 'Content-Type';

export const securityHeadersPlugin: FastifyPluginAsync<SecurityHeadersOptions> = async (
  app,
  opts,
) => {
  // CORS-Entscheidung frueh, damit ein Preflight ohne Route nicht in den 404 laeuft.
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;
    if (origin === undefined || !opts.allowedOrigins.has(origin)) return;
    reply.header('Access-Control-Allow-Origin', origin);
    reply.header('Access-Control-Allow-Credentials', 'true');
    reply.header('Vary', 'Origin');
    if (request.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Methods', ALLOWED_METHODS);
      reply.header('Access-Control-Allow-Headers', ALLOWED_HEADERS);
      await reply.code(204).send();
    }
  });

  // `onSend` laeuft fuer jede Antwort — auch fuer die des Fehlerhandlers und des 404-Handlers.
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Cache-Control', 'no-store');
    return payload;
  });
};

// Die Hooks muessen fuer ALLE Routen gelten, nicht nur innerhalb dieses Plugins. Fastify kapselt Hooks je
// Plugin; dieses Symbol hebt die Kapselung auf — genau das, was `fastify-plugin` tut, ohne die
// Zusatzabhaengigkeit.
Object.defineProperty(securityHeadersPlugin, Symbol.for('skip-override'), { value: true });
