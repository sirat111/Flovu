import type { FastifyPluginAsync } from 'fastify';
import { readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  fieldIssuesOf,
  OWNER_LOG_PAGE_LIMIT,
  OwnerLogQuerySchema,
  OwnerLogResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody } from '../http-result.js';
import { authOf, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Protokoll des Inhabers (FA-12, FA-13, FA-17, FA-18, FA-23): nur lesen, nur der Inhaber, noch vor der Query. Tenant
// kommt nur aus der Sitzung; die strict Query kennt kein Tenant-Feld. Die Antwort traegt Namen des Personals
// (ADR 0052) und wird nie geloggt. Ein Ereignis, dessen Payload nicht passt, faellt einzeln heraus; im Log steht nur
// seine ID.

export interface OwnerLogRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die Pflege des Inhabers: ein Budget je Geraet.
  readonly throttle: KeyedThrottle;
}

export const ownerLogRoutes: FastifyPluginAsync<OwnerLogRoutesOptions> = async (app, opts) => {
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
};
