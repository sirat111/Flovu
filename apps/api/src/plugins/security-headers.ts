import type { FastifyPluginAsync } from 'fastify';

// CORS von Hand und eng: kein `*` und keine Spiegelung beliebiger Origins, weil Cookies mitgehen.
// Standard ist eine leere Allowlist, denn die Staff-PWA laeuft same-origin. Fremde Herkuenfte bekommen
// keine CORS-Header, der Browser blockt dann.

export interface SecurityHeadersOptions {
  readonly allowedOrigins: ReadonlySet<string>;
}

export function corsOriginsFromEnv(value: string | undefined): ReadonlySet<string> {
  if (value === undefined) return new Set();
  return new Set(
    value
      .split(',')
      .map((origin) => origin.trim())
      .filter((origin) => origin.length > 0),
  );
}

// Nur eigene Quellen (ADR 0035 Punkt 6). Die App hat kein Inline-Skript und keinen Inline-Stil
// (vite-plugin-pwa mit `injectRegister: false`, ADR 0034); `data:` nur fuer Bilder.
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
].join('; ');

const ALLOWED_METHODS = 'POST, GET, OPTIONS';
// Nur Content-Type: der Betreiber-Schluessel wird Server-zu-Server gesendet, nie aus dem Browser —
// also kein Grund, X-Operator-Key fuer Browser-Herkuenfte freizugeben.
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
    reply.header('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    return payload;
  });
};

// Die Hooks muessen fuer alle Routen gelten; das Symbol hebt Fastifys Kapselung auf wie
// `fastify-plugin`, ohne die Zusatzabhaengigkeit.
Object.defineProperty(securityHeadersPlugin, Symbol.for('skip-override'), { value: true });
