import type { FastifyPluginAsync } from 'fastify';
import { readSessionHead } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { SessionInfo } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { authOf } from '../plugins/auth.js';

// „Wer ist angemeldet" fuer die laufende Sitzung (ADR 0025/0036). Hinter `requireSession`: Tenant und
// Person kommen aus der Sitzung, nie aus dem Request. `signed_in_at` ist der created_at der Sitzung,
// `server_time` und der Geschaeftstag stammen aus der hereingereichten Uhr.

export interface SessionRoutesOptions {
  readonly deps: ApiDeps;
}

export const sessionRoutes: FastifyPluginAsync<SessionRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  app.get('/session', async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    const head = await withTenant(auth.tenantId, (tx) => readSessionHead(tx, auth.userId, now));
    const body: SessionInfo = {
      tenant_id: auth.tenantId,
      user: head.user,
      signed_in_at: auth.signedInAt.toISOString(),
      restaurant: head.restaurant,
      timezone: head.timezone,
      business_day: head.business_day,
      server_time: now.toISOString(),
    };
    return reply.code(200).send(body);
  });
};
