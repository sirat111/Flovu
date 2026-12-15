import { ClientErrorReportBatchSchema, MAX_CLIENT_REPORTS_PER_REQUEST } from '@fluvo/schemas';
import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify';
import type { ApiDeps } from '../deps.js';
import type { ErrorReportPoint } from '../error-report/point.js';
import { deviceThrottleKey, requireStaff, staffAuthOf } from '../plugins/auth.js';
import type { KeyedThrottle, KeyedThrottleDecision } from '../throttle.js';

// Meldungen der Tablet-App (ADR 0060 Abschnitt 4, Q76): nur ein angemeldetes Geraet, Tenant und Geraet allein
// aus der Anmeldung, strenge Pruefung gegen feste Listen (kein Freitext), eigene Drossel, die Meldungen zaehlt
// statt Anfragen, eine kleine Groessengrenze. Die Antwort traegt keinen Inhalt und sagt nichts darueber, ob
// gebuendelt, verworfen oder weitergeleitet wurde. Fehler vor der Anmeldung werden nicht angenommen; so bleibt
// der Endpunkt aus dem offenen Internet geschlossen.

// Deutlich unter der allgemeinen Grenze: fuenf Meldungen aus festen Listen passen in rund 1 KB.
export const CLIENT_ERROR_BODY_LIMIT = 4_096;

export interface ClientErrorRoutesOptions {
  readonly deps: ApiDeps;
  readonly throttle: KeyedThrottle;
  readonly point: ErrorReportPoint;
}

// Zahl der Meldungen fuer die Drossel, vor der Pruefung des Bodys: so verbraucht auch ungueltiger Inhalt
// Budget. Mehr als die erlaubte Zahl wird spaeter abgewiesen und zaehlt hier wie die Obergrenze.
function reportCount(body: unknown): number {
  if (typeof body !== 'object' || body === null) return 1;
  const reports: unknown = Reflect.get(body, 'reports');
  if (!Array.isArray(reports)) return 1;
  return Math.min(Math.max(reports.length, 1), MAX_CLIENT_REPORTS_PER_REQUEST);
}

export const clientErrorRoutes: FastifyPluginAsync<ClientErrorRoutesOptions> = async (
  app,
  opts,
) => {
  const throttleReports: preHandlerAsyncHookHandler = async (request, reply) => {
    const key = deviceThrottleKey(request);
    const count = reportCount(request.body);
    let blocked: KeyedThrottleDecision | undefined;
    for (let i = 0; i < count && blocked === undefined; i += 1) {
      const decision = opts.throttle.hit(key, opts.deps.now());
      if (!decision.allowed) blocked = decision;
    }
    if (blocked === undefined) return;
    // Je Stufe eine Warnung je Fenster; nur der Tenant, nie Geraet oder Inhalt.
    if (blocked.logKeyLimited || blocked.logTenantCap || blocked.logGlobalCap) {
      request.log.warn(
        {
          event: `throttle.client_errors.${blocked.reason ?? 'limited'}`,
          ...blocked.logFields,
        },
        'throttle: client error reports limited',
      );
    }
    reply.header('Retry-After', String(blocked.retryAfterSeconds));
    await reply.code(429).send({ error: 'too_many_requests' });
    return reply;
  };

  app.post(
    '/client-errors',
    {
      bodyLimit: CLIENT_ERROR_BODY_LIMIT,
      preHandler: [app.requireSession, requireStaff, throttleReports],
    },
    async (request, reply) => {
      const parsed = ClientErrorReportBatchSchema.safeParse(request.body);
      // Ungueltiges wird abgewiesen und nicht gemeldet, sonst liesse sich der Alarmkanal ueber den Endpunkt fuellen.
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_input' });
      const auth = staffAuthOf(request);
      const origin = { tenantId: auth.tenantId, deviceId: auth.deviceId };
      for (const report of parsed.data.reports) opts.point.client(origin, report);
      return reply.code(204).send();
    },
  );
};
