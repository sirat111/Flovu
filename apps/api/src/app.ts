import { fastify, type FastifyInstance } from 'fastify';
import { defaultDeps, type ApiDeps } from './deps.js';
import { authPlugin } from './plugins/auth.js';
import { corsOriginsFromEnv, securityHeadersPlugin } from './plugins/security-headers.js';
import { nullMailProvider } from './mail/null-mail-provider.js';
import { authRoutes } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { invitationRoutes } from './routes/invitations.js';
import { orderRoutes } from './routes/orders.js';
import { staffAdminRoutes } from './routes/staff-admin.js';

// Baut die App ohne zu lauschen, damit Tests ueber inject() ohne Netz laufen.
// Logger bleibt aus, bis ein Logger ohne Personendaten konfiguriert ist.
// Fehlerantworten tragen nie etwas aus dem Request, damit keine Personendaten zurueckgespiegelt werden.
function clientError(
  error: unknown,
): { readonly status: number; readonly code: string } | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if (!('statusCode' in error) || typeof error.statusCode !== 'number') return undefined;
  if (error.statusCode < 400 || error.statusCode >= 500) return undefined;
  const code = 'code' in error && typeof error.code === 'string' ? error.code : 'unknown';
  return { status: error.statusCode, code };
}

export interface BuildAppOptions {
  readonly deps?: ApiDeps;
  readonly corsOrigins?: ReadonlySet<string>;
}

export function buildApp(options: BuildAppOptions = {}): FastifyInstance {
  const deps = options.deps ?? defaultDeps();
  const allowedOrigins = options.corsOrigins ?? corsOriginsFromEnv(process.env.FLUVO_CORS_ORIGINS);
  const app = fastify({ logger: false });

  // Fastify-eigene Client-Fehler behalten ihren Status und Code, aber nie Meldung oder Eingabe.
  app.setErrorHandler(async (error: unknown, _request, reply) => {
    const client = clientError(error);
    if (client === undefined) return reply.code(500).send({ error: 'internal_error' });
    return reply.code(client.status).send({ error: 'bad_request', code: client.code });
  });
  // Der Standard-404 wuerde Methode und Pfad zurueckspiegeln.
  app.setNotFoundHandler(async (_request, reply) => reply.code(404).send({ error: 'not_found' }));

  app.register(securityHeadersPlugin, { allowedOrigins });
  app.register(authPlugin, { now: deps.now });

  app.get('/health', async () => ({ ok: true }));
  app.register(authRoutes, { deps });
  app.register(invitationRoutes, { deps, mail: deps.mail ?? nullMailProvider });
  app.register(orderRoutes, { deps });
  // Schicht- und Abschluss-Routen (routes/shifts.ts, routes/settlements.ts) sind stillgelegt
  // (ADR 0033, fluvo kassiert nicht) und bewusst nicht registriert; Rueckkehr = hier wieder registrieren.
  app.register(businessDayRoutes, { deps });
  app.register(staffAdminRoutes, { deps });

  return app;
}
