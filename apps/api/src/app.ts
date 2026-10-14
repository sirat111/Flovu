import { fastify, type FastifyInstance } from 'fastify';
import { defaultDeps, type ApiDeps } from './deps.js';
import { authPlugin } from './plugins/auth.js';
import { corsOriginsFromEnv, securityHeadersPlugin } from './plugins/security-headers.js';
import { nullMailProvider } from './mail/null-mail-provider.js';
import { authRoutes } from './routes/auth.js';
import { businessDayRoutes } from './routes/business-days.js';
import { invitationRoutes } from './routes/invitations.js';
import { orderRoutes } from './routes/orders.js';
import { settlementRoutes } from './routes/settlements.js';
import { shiftRoutes } from './routes/shifts.js';
import { staffAdminRoutes } from './routes/staff-admin.js';

// Baut die App ohne zu lauschen, damit Tests ueber inject() ohne Netz laufen.
// Logger bleibt aus, bis ein Logger ohne Personendaten konfiguriert ist.
//
// Aufbau (AP-026 B4/B5, AP-027 B4/B5): Sicherheits-Header + enge CORS auf jeder Antwort, Cookie-Handling
// und der Sitzungs-Hook (`request.auth`, nur serverseitig), dann die Routen — offen: `/health`,
// `/auth/*`, `/invitations/redeem` (Token im Body); nur Betreiber-Schluessel: `/invitations` (Einladung
// und Inhaber-Reset — ADR 0026 N1, keine Sitzung oeffnet sie); geschuetzt (Sitzung noetig): `/orders*`, `/shifts*`,
// `/settlements*`, `/business-days*`; nur `owner`: `/users*`, `/devices*` (der Betreiber-Schluessel
// oeffnet `/devices` seit ADR 0026 Teilentscheidung 6 nicht mehr). Fehlerantworten tragen nie etwas aus
// dem Request.
// Erkennt einen von Fastify selbst erzeugten Client-Fehler (4xx mit `statusCode`/`code`) — ohne Cast,
// per schrittweiser Eingrenzung des `unknown`.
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

  // Unerwartetes → 500 ohne Details; Fastify-eigene Client-Fehler (Body nicht lesbar, falscher
  // Content-Type …) → ihr Status mit dem Fastify-Fehlercode, aber nie mit Meldung oder Eingabe.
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
  // Mail-Port fuer den Einladungsversand: fehlt er in den Deps (Tests), gilt der Null-Adapter des Piloten.
  app.register(invitationRoutes, { deps, mail: deps.mail ?? nullMailProvider });
  app.register(orderRoutes, { deps });
  app.register(shiftRoutes, { deps });
  app.register(settlementRoutes, { deps });
  app.register(businessDayRoutes, { deps });
  app.register(staffAdminRoutes, { deps });

  return app;
}
