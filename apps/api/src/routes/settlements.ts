import type { FastifyPluginAsync } from 'fastify';
import { confirmSettlement } from '@fluvo/core';
import { ConfirmSettlementBodySchema, ConfirmSettlementResultSchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, requireStaff, staffAuthOf } from '../plugins/auth.js';

// STILLGELEGT (ADR 0033): fluvo kassiert vorerst nicht; diese Route ist in api-routes.ts bewusst
// nicht registriert. Rueckkehr = in api-routes.ts wieder registrieren und den ruhenden HTTP-Test
// (settlements-confirm) entsperren.

// Der Kern prueft die Rolle selbst; die Rollenpruefung hier erspart nur die Transaktion.

export interface SettlementRoutesOptions {
  readonly deps: ApiDeps;
}

interface SettlementParams {
  readonly Params: { readonly id: string };
}

export const settlementRoutes: FastifyPluginAsync<SettlementRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireStaff);

  app.post<SettlementParams>('/settlements/:id/confirm', async (request, reply) => {
    const auth = staffAuthOf(request);
    const body = await parseBody(ConfirmSettlementBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await commandInTenant(auth.tenantId, [ConfirmSettlementResultSchema], (tx) =>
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
