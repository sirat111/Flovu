import type { FastifyPluginAsync } from 'fastify';
import { readOwnerLog, readOwnerOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  fieldIssuesOf,
  OWNER_LOG_PAGE_LIMIT,
  OwnerLogQuerySchema,
  OwnerLogResponseSchema,
  OwnerOrderViewSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody } from '../http-result.js';
import { createSeenOnce } from '../seen-once.js';
import { authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Protokoll des Inhabers (FA-12, FA-13, FA-17, FA-18, FA-23): nur lesen, nur der Inhaber, noch vor der Query. Tenant
// kommt nur aus der Sitzung; die strict Query kennt kein Tenant-Feld. Die Antwort traegt Namen des Personals
// (ADR 0052) und wird nie geloggt. Ein Ereignis, dessen Payload nicht passt, faellt einzeln heraus; im Log steht nur
// seine ID. Eine Bestellung aus dem Protokoll oeffnet `GET /owner-log/orders/:id` nur zum Lesen: Detail und Verlauf
// ueber die Lesewege der Annahme, je Schritt die Person. In der Adresse steht nur die ID der Bestellung.

export interface OwnerLogRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die Pflege des Inhabers: ein Budget je Geraet.
  readonly throttle: KeyedThrottle;
}

// Wie viele Log-Anlaesse (ausgelassene oder verkuerzte Schritte eines Verlaufs) sich die Route merkt, um jeden nur
// einmal zu protokollieren; wie bei den Bestell-Routen.
const LOG_ONCE_MEMORY = 5000;

interface OrderParams {
  readonly Params: { readonly id: string };
}

export const ownerLogRoutes: FastifyPluginAsync<OwnerLogRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Je App-Instanz; die Schluessel tragen den Tenant, damit sich Restaurants nie gegenseitig beeinflussen.
  const firstTime = createSeenOnce(LOG_ONCE_MEMORY);
  app.addHook(
    'preHandler',
    throttlePreHandler(
      opts.throttle,
      (request) => {
        const auth = authOf(request);
        return { tenantId: auth.tenantId, deviceId: auth.deviceId };
      },
      opts.deps.now,
      'throttle.owner_log',
    ),
  );

  app.get('/owner-log', async (request, reply) => {
    const auth = authOf(request);
    const query = await parseBody(OwnerLogQuerySchema, request.query, reply);
    if (query === undefined) return reply;
    const read = await withTenant(auth.tenantId, (tx) =>
      readOwnerLog(tx, {
        ...(query.area === undefined ? {} : { area: query.area }),
        ...(query.role === undefined ? {} : { role: query.role }),
        ...(query.before_at === undefined || query.before_id === undefined
          ? {}
          : { before: { at: query.before_at, id: query.before_id } }),
        limit: query.limit ?? OWNER_LOG_PAGE_LIMIT,
      }),
    );
    for (const eventId of read.brokenEventIds) {
      request.log.warn(
        { tenant_id: auth.tenantId, event_id: eventId },
        'owner log: event payload does not match its read form',
      );
    }
    const checked = OwnerLogResponseSchema.safeParse(read.page);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'owner log: response does not match the schema',
      );
      throw new Error('GET /owner-log: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Fremd, unbekannt und ungueltig: dasselbe 404 wie in der Annahme (kein Orakel; RLS macht fremd == unbekannt).
  // Ausgelassene oder verkuerzte Schritte des Verlaufs stehen personenfrei im Log: Bestell-ID, Folgenummer, Art und
  // die Ursache als Feldpfad und Code.
  app.get<OrderParams>('/owner-log/orders/:id', async (request, reply) => {
    const auth = authOf(request);
    const orderId = request.params.id;
    const result = await withTenant(auth.tenantId, (tx) => readOwnerOrder(tx, orderId));
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    for (const entry of result.skipped) {
      if (!firstTime(`${auth.tenantId}:owner-history:${orderId}:${entry.seq}`)) continue;
      request.log.warn(
        {
          tenant_id: auth.tenantId,
          order_id: orderId,
          seq: entry.seq,
          type: entry.type,
          issues: entry.issues,
        },
        'owner order: history entry skipped',
      );
    }
    for (const entry of result.degraded) {
      const key = `${auth.tenantId}:owner-history:${orderId}:${entry.seq}:degraded:${entry.field}`;
      if (!firstTime(key)) continue;
      request.log.warn(
        {
          tenant_id: auth.tenantId,
          order_id: orderId,
          seq: entry.seq,
          type: entry.type,
          field: entry.field,
        },
        'owner order: history entry degraded',
      );
    }
    const checked = OwnerOrderViewSchema.safeParse(result.view);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'owner order: response does not match the schema',
      );
      throw new Error('GET /owner-log/orders/:id: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
