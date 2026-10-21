import type { FastifyPluginAsync } from 'fastify';
import {
  advanceOrder,
  amendOrder,
  cancelOrder,
  createOrder,
  readOrderDetail,
  readTodayOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AdvanceOrderBodySchema,
  AmendOrderBodySchema,
  CancelOrderBodySchema,
  CreateOrderBodySchema,
  DoneOrdersResponseSchema,
  OpenOrdersResponseSchema,
  OrderDetailSchema,
  OrderListViewSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Tenant, Rolle und Akteur kommen nur aus der Sitzung; die Body-Schemas sind strict und kennen diese
// Felder nicht, sodass ein Client sie nicht unterschieben kann. `channel='manual'` setzt der Server,
// weil diese Routen die manuelle Annahme sind. Fremde Bestellungen sind per RLS unsichtbar → 404.
// `POST /orders/:id/collect` ist stillgelegt (ADR 0033, fluvo kassiert nicht): uebergeben wird per
// `advance` nach `handed_over`. Der Kern-Befehl `recordCollection` bleibt fuer eine spaetere Rueckkehr.

export interface OrderRoutesOptions {
  readonly deps: ApiDeps;
}

interface OrderParams {
  readonly Params: { readonly id: string };
}

interface OrdersQuery {
  readonly Querystring: { readonly view?: string };
}

export const orderRoutes: FastifyPluginAsync<OrderRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  // Uebersicht: offene Bestellungen oder „erledigt heute". `view` ist Pflicht; fehlt sie oder ist sie
  // ungueltig → 400. Inkonsistente Belege kippen die Liste nicht (Decision D): sie stehen im
  // `incomplete`-Feld und werden hier personenfrei protokolliert (nur ID + Problemart). Die Antwort
  // wird vor dem Senden gegen das Lese-Schema geprueft.
  app.get<OrdersQuery>('/orders', async (request, reply) => {
    const auth = authOf(request);
    const view = OrderListViewSchema.safeParse(request.query.view);
    if (!view.success) {
      return reply
        .code(400)
        .send({ error: 'invalid_input', issues: [{ path: 'view', code: 'invalid' }] });
    }
    const now = opts.deps.now();
    const page =
      view.data === 'open'
        ? await withTenant(auth.tenantId, (tx) => readTodayOrders(tx, 'open', now))
        : await withTenant(auth.tenantId, (tx) => readTodayOrders(tx, 'done', now));
    // Personenfrei: nur Bestell-ID und Problemart (kein Name/keine Adresse) — IDs duerfen geloggt werden.
    for (const item of page.incomplete) {
      request.log.error(
        { order_id: item.id, problem: item.problem },
        'order overview: incomplete order skipped',
      );
    }
    const schema = view.data === 'open' ? OpenOrdersResponseSchema : DoneOrdersResponseSchema;
    const checked = schema.safeParse(page);
    if (!checked.success) throw new Error('GET /orders: Antwort entspricht nicht dem Lese-Schema');
    return reply.code(200).send(checked.data);
  });

  // Detail einer Bestellung. Fremd/unbekannt/ungueltige ID → identisches 404 (kein Orakel; RLS macht
  // fremd == unbekannt, der Leser behandelt eine ungueltige UUID ebenso als `not_found`).
  app.get<OrderParams>('/orders/:id', async (request, reply) => {
    const auth = authOf(request);
    const result = await withTenant(auth.tenantId, (tx) => readOrderDetail(tx, request.params.id));
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    const checked = OrderDetailSchema.safeParse(result.detail);
    if (!checked.success) {
      throw new Error('GET /orders/:id: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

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
};
