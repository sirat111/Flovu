import type { FastifyPluginAsync } from 'fastify';
import { reviewIncompleteOrders } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { ReviewIncompleteOrdersBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen (ADR 0041, Ergänzung
// 2026-11-10). Nur der Inhaber; das Gate läuft noch vor dem Body. Tenant, Rolle und Akteur kommen nur aus der
// Sitzung, der strict Body kennt nur die Bestell-IDs. Fremd und unbekannt sind dasselbe 404. Der Kern prüft die
// Rolle zusätzlich selbst. Im Log stehen höchstens IDs.

export interface IncompleteOrderRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die übrige Pflege des Inhabers: ein Budget je Gerät für alles, was er schreibt.
  readonly throttle: KeyedThrottle;
}

export const incompleteOrderRoutes: FastifyPluginAsync<IncompleteOrderRoutesOptions> = async (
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
      'throttle.owner_incomplete_orders',
    ),
  );

  app.post('/incomplete-orders/review', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ReviewIncompleteOrdersBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      reviewIncompleteOrders(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
