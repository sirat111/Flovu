import type { FastifyPluginAsync } from 'fastify';
import { readTenantProfile, setTenantContact } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { SetTenantContactBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Profil des eigenen Restaurants im Inhaberbereich (ADR 0019): Name und Zeitzone lesen, Adresse und Telefon fuer den
// Bon-Fuss setzen. Tenant, Akteur und Rolle kommen nur aus der Sitzung; der strict Body kennt diese Felder nicht, ein
// mitgeschicktes ist 400. Das Gate laesst nur den Inhaber durch, noch vor dem Body. Die Werte stehen nie im Log.

export interface OwnerTenantProfileRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

export const ownerTenantProfileRoutes: FastifyPluginAsync<OwnerTenantProfileRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  app.addHook(
    'preHandler',
    throttlePreHandler(
      opts.throttle,
      (request) => {
        const auth = authOf(request);
        return { tenantId: auth.tenantId, deviceId: auth.deviceId };
      },
      opts.deps.now,
      'throttle.owner_tenant_profile',
    ),
  );

  // Der Kern prueft die Lese-Form schon; eine Abweichung ist unerwartet und wirft.
  app.get('/tenant-profile', async (request, reply) => {
    const auth = authOf(request);
    const profile = await withTenant(auth.tenantId, (tx) => readTenantProfile(tx));
    return reply.code(200).send(profile);
  });

  app.post('/tenant-profile', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetTenantContactBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      setTenantContact(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
