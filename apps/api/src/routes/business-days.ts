import type { FastifyPluginAsync } from 'fastify';
import { closeBusinessDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { CloseBusinessDayBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Der Kern prueft die Rolle selbst; die Rollenpruefung hier erspart nur die Transaktion.

export interface BusinessDayRoutesOptions {
  readonly deps: ApiDeps;
}

export const businessDayRoutes: FastifyPluginAsync<BusinessDayRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);

  app.post('/business-days/close', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CloseBusinessDayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await withTenant(auth.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { ...body, role: auth.role, actor: actorOf(auth), closed_by: auth.userId },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
