import type { FastifyPluginAsync } from 'fastify';
import { readTenantTransferPhone, setTenantTransferPhone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  SetTenantTransferPhoneBodySchema,
  type TenantTransferPhone,
  SetTenantTransferPhoneResultSchema,
  TenantTransferPhoneSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Zweite Nummer zum Durchstellen im Inhaberbereich (Nachtrag ADR 0013): lesen (`GET /api/owner/transfer-phone`,
// Antwort `TenantTransferPhoneSchema`) und setzen oder ersetzen (`PUT`, Body `SetTenantTransferPhoneBodySchema`).
// Leeren geht nicht. Tenant, Akteur und Rolle kommen nur aus der Sitzung; der strikte Body kennt diese Felder nicht, ein
// mitgeschicktes ist 400. Das Gate laesst nur den Inhaber durch, noch vor dem Body. Die Nummer kann ein privates Handy
// sein: Keine Ablehnung nennt sie, und der Log nennt nur das Routen-Muster.

export interface OwnerTransferPhoneRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

export const ownerTransferPhoneRoutes: FastifyPluginAsync<OwnerTransferPhoneRoutesOptions> = async (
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
      'throttle.owner_transfer_phone',
    ),
  );

  app.get('/owner/transfer-phone', async (request, reply) => {
    const auth = authOf(request);
    const transferPhone = await withTenant(auth.tenantId, (tx) => readTenantTransferPhone(tx));
    const body: TenantTransferPhone = { transfer_phone: transferPhone };
    return reply.code(200).send(checkReply(TenantTransferPhoneSchema, body));
  });

  app.put('/owner/transfer-phone', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetTenantTransferPhoneBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [SetTenantTransferPhoneResultSchema],
      (tx) => setTenantTransferPhone(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
