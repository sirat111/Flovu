import type { FastifyPluginAsync } from 'fastify';
import { readLargeOrderSettings, setLargeOrderSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { LargeOrderSettingsSchema, SetLargeOrderSettingsResponseSchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Grossbestellung am Telefon im Inhaberbereich (FA-01 9b): Grenze in Artikeln und Vorlauf in Stunden lesen
// (`GET /api/owner/large-order`) und aendern (`PUT`, beide Werte Pflicht). Tenant, Akteur und Rolle kommen nur aus der
// Sitzung; der strikte Body kennt diese Felder nicht, ein mitgeschicktes ist 400. Das Gate laesst nur den Inhaber durch,
// noch vor dem Body.

export interface OwnerLargeOrderRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

export const ownerLargeOrderRoutes: FastifyPluginAsync<OwnerLargeOrderRoutesOptions> = async (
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
      'throttle.owner_large_order',
    ),
  );

  app.get('/owner/large-order', async (request, reply) => {
    const auth = authOf(request);
    const settings = await withTenant(auth.tenantId, (tx) => readLargeOrderSettings(tx));
    return reply.code(200).send(checkReply(LargeOrderSettingsSchema, settings));
  });

  app.put('/owner/large-order', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(LargeOrderSettingsSchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [SetLargeOrderSettingsResponseSchema],
      (tx) => setLargeOrderSettings(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
