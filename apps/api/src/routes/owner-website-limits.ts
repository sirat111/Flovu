import type { FastifyPluginAsync } from 'fastify';
import { readWebsiteOrderLimits, setWebsiteOrderLimits } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { SetWebsiteOrderLimitsResponseSchema, WebsiteOrderLimitsSchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Grenzen fuer unbezahlte Website-Bestellungen im Inhaberbereich (ADR 0081 Punkt 6): lesen
// (`GET /api/owner/website-limits`) und aendern (`PUT`, alle Werte Pflicht). Tenant, Akteur und Rolle kommen nur aus der
// Sitzung; der strikte Body kennt diese Felder nicht, ein mitgeschicktes ist 400. Das Gate laesst nur den Inhaber durch,
// noch vor dem Body.

export interface OwnerWebsiteLimitsRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

export const ownerWebsiteLimitsRoutes: FastifyPluginAsync<OwnerWebsiteLimitsRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  app.addHook(
    'preHandler',
    throttlePreHandler(
      opts.throttle,
      deviceThrottleKey,
      opts.deps.now,
      'throttle.owner_website_limits',
    ),
  );

  app.get('/owner/website-limits', async (request, reply) => {
    const auth = authOf(request);
    const limits = await withTenant(auth.tenantId, (tx) => readWebsiteOrderLimits(tx));
    return reply.code(200).send(checkReply(WebsiteOrderLimitsSchema, limits));
  });

  app.put('/owner/website-limits', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(WebsiteOrderLimitsSchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [SetWebsiteOrderLimitsResponseSchema],
      (tx) => setWebsiteOrderLimits(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
