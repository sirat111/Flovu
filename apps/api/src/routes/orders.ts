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

// Bestell-Routen hinter der Sitzung (AP-026, Plan B4/B5). Jede Route nimmt `tenant`/`role`/`actor`
// ausschliesslich aus `request.auth` und baut daraus den Kern-Input; die Body-Schemas sind engere
// `.strict()`-Projektionen OHNE `role`/`actor`/`tenant_id` (Q40 → 400 bei Fremdfeld, bevor irgendetwas
// geschrieben wird). Die Bestell-ID steht im Pfad.
//  - `POST /orders`               → createOrder (201); `channel='manual'` setzt der Server — diese
//                                   Route ist die manuelle Annahme (Review AP-026 R1, C2)
//  - `POST /orders/:id/advance`   → advanceOrder
//  - `POST /orders/:id/cancel`    → cancelOrder   (Storno aus Endzustand nur `owner` — das Gate liegt im
//                                   Kern und sieht die Rolle der Sitzung)
//  - `POST /orders/:id/amend`     → amendOrder
//  - `POST /orders/:id/collect`   → recordCollection (collected_by = Sitzungs-Person)
// Fremde Bestellungen sind durch RLS unsichtbar → `not_found` → 404 ohne Information.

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
