import type { FastifyPluginAsync } from 'fastify';
import { confirmSettlement } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { ConfirmSettlementBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Abschluss-Bestaetigung hinter der Sitzung (AP-026, Plan B5).
//  - `POST /settlements/:id/confirm` → confirmSettlement (NUR `owner`, sonst 403 noch VOR dem DB-Zugriff;
//    confirmed_by/role/actor aus der Sitzung; settlement_id im Pfad). Der Kern prueft die Rolle zusaetzlich
//    selbst — die Route erspart nur die Transaktion.

export interface SettlementRoutesOptions {
  readonly deps: ApiDeps;
}

interface SettlementParams {
  readonly Params: { readonly id: string };
}

export const settlementRoutes: FastifyPluginAsync<SettlementRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  app.post<SettlementParams>('/settlements/:id/confirm', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ConfirmSettlementBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await withTenant(auth.tenantId, (tx) =>
      confirmSettlement(
        tx,
        {
          ...body,
          settlement_id: request.params.id,
          role: auth.role,
          actor: actorOf(auth),
          confirmed_by: auth.userId,
        },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
