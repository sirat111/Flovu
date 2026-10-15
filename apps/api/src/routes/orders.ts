import type { FastifyPluginAsync } from 'fastify';
import { advanceOrder, amendOrder, cancelOrder, createOrder, recordCollection } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AdvanceOrderBodySchema,
  AmendOrderBodySchema,
  CancelOrderBodySchema,
  CreateOrderBodySchema,
  RecordCollectionBodySchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Tenant, Rolle und Akteur kommen nur aus der Sitzung; die Body-Schemas sind strict und kennen diese
// Felder nicht, sodass ein Client sie nicht unterschieben kann. `channel='manual'` setzt der Server,
// weil diese Routen die manuelle Annahme sind. Fremde Bestellungen sind per RLS unsichtbar → 404.

export interface OrderRoutesOptions {
  readonly deps: ApiDeps;
}

interface OrderParams {
  readonly Params: { readonly id: string };
}

export const orderRoutes: FastifyPluginAsync<OrderRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  app.post('/orders', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      createOrder(tx, { ...body, channel: 'manual', actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/advance', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AdvanceOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      advanceOrder(
        tx,
        { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/cancel', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CancelOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      cancelOrder(
        tx,
        { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/amend', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AmendOrderBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      amendOrder(
        tx,
        { ...body, order_id: request.params.id, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<OrderParams>('/orders/:id/collect', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RecordCollectionBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      recordCollection(
        tx,
        {
          ...body,
          order_id: request.params.id,
          collected_by: auth.userId,
          actor: actorOf(auth),
        },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
