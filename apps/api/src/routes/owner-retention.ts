import type { FastifyPluginAsync } from 'fastify';
import { readRetentionSettings, setRetentionSettings } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  SetRetentionSettingsBodySchema,
  SetRetentionSettingsResponseSchema,
  RetentionSettingsSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Loeschfristen im Inhaberbereich (ADR 0066, „Loeschfrist im Inhaber-Bereich"): die zwei Monatszahlen lesen
// (`GET /api/owner/retention`, Antwort `RetentionSettingsSchema`) und aendern (`PUT`, Body
// `SetRetentionSettingsBodySchema`, Antwort `SetRetentionSettingsResponseSchema`). Den Ausloeser der Frist gibt es hier
// nicht, er steht im Code der Durchsicht. Tenant, Akteur und Rolle kommen nur aus der Sitzung; der strikte Body kennt
// diese Felder nicht, ein mitgeschicktes ist 400. Das Gate laesst nur den Inhaber durch, noch vor dem Body.

export interface OwnerRetentionRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

export const ownerRetentionRoutes: FastifyPluginAsync<OwnerRetentionRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.owner_retention'),
  );

  // Der Kern prueft die Lese-Form schon; eine Abweichung ist unerwartet und wirft.
  app.get('/owner/retention', async (request, reply) => {
    const auth = authOf(request);
    const settings = await withTenant(auth.tenantId, (tx) => readRetentionSettings(tx));
    return reply.code(200).send(checkReply(RetentionSettingsSchema, settings));
  });

  app.put('/owner/retention', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetRetentionSettingsBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [SetRetentionSettingsResponseSchema],
      (tx) => setRetentionSettings(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
