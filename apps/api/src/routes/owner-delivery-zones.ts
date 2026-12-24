import type { FastifyPluginAsync } from 'fastify';
import {
  archiveDeliveryZone,
  createDeliveryZone,
  readDeliveryZones,
  setPickupTime,
  updateDeliveryZone,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  ArchiveDeliveryZoneInputSchema,
  CreateDeliveryZoneBodySchema,
  DeliveryZonesResponseSchema,
  EmptyCommandBodySchema,
  fieldIssuesOf,
  SetPickupTimeBodySchema,
  UpdateDeliveryZoneBodySchema,
  type FieldIssue,
  CreateDeliveryZoneResponseSchema,
  DeliveryZoneCommandResponseSchema,
  DeliveryZoneNameTakenResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { createTenantNotes } from '../maintenance-notes.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

const OPERATOR_MAY = operatorMay('delivery_zones');

// Lieferzonen und Abholzeit im Inhaberbereich (FA-17, Q47, ADR 0053). Eine Zone ist ein benannter Ortsteil mit genau
// einer PLZ; ein doppelter Name ist 409 `name_taken` mit der Zone, die ihn hat. Tenant, Akteur und Rolle kommen nur
// aus der Sitzung; die strict Bodies kennen diese Felder nicht, ein mitgeschicktes ist 400. Der Kern prueft die Rolle
// selbst; das Gate hier erspart die Transaktion und laesst die Annahme nichts ueber die Form der Bodies lernen.
// Fremdes ist per RLS unsichtbar → 404, eine ungueltige ID antwortet genauso. Annahme und KI lesen dieselben Tabellen
// weiter ueber `/delivery-places` und die Vorschau.

export interface OwnerDeliveryZoneRoutesOptions {
  readonly deps: ApiDeps;
  // Die Pflege nimmt der Annahme kein Budget; dieselbe Instanz wie die uebrige Pflege des Inhabers.
  readonly throttle: KeyedThrottle;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const ZoneIdSchema = ArchiveDeliveryZoneInputSchema.shape.zone_id;

export const ownerDeliveryZoneRoutes: FastifyPluginAsync<OwnerDeliveryZoneRoutesOptions> = async (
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
      'throttle.owner_delivery_zones',
    ),
  );
  const noteFor = createTenantNotes(opts.notesPerTenant);

  // Eine Zone, die ihre Lese-Form verletzt, faellt einzeln heraus und steht einmal je Tenant im Log — mit
  // Feldpfaden, nie mit Werten (ADR 0041).
  app.get('/delivery-zones', async (request, reply) => {
    const auth = authOf(request);
    const skipped: { readonly zoneId: string; readonly issues: readonly FieldIssue[] }[] = [];
    const result = await withTenant(auth.tenantId, (tx) =>
      readDeliveryZones(tx, { onInvalid: (zoneId, issues) => skipped.push({ zoneId, issues }) }),
    );
    for (const { zoneId, issues } of skipped) {
      const key = `zone:${zoneId}:${issues.map((i) => `${i.path}:${i.code}`).join(',')}`;
      const decision = noteFor(auth.tenantId, key);
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: auth.tenantId, limit: opts.notesPerTenant },
          'delivery zones: further maintenance notes suppressed',
        );
      }
      if (decision === 'log') {
        request.log.warn(
          { tenant_id: auth.tenantId, zone_id: zoneId, problem: 'invalid_zone', issues },
          'delivery zones: zone skipped',
        );
      }
    }
    const checked = DeliveryZonesResponseSchema.safeParse(result);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'delivery zones: response does not match the schema',
      );
      throw new Error('GET /delivery-zones: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/delivery-zones', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateDeliveryZoneBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [CreateDeliveryZoneResponseSchema, DeliveryZoneNameTakenResponseSchema],
      (tx) => createDeliveryZone(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/delivery-zones/:id', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(UpdateDeliveryZoneBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const zoneId = ZoneIdSchema.safeParse(request.params.id);
    if (!zoneId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(
      auth.tenantId,
      [DeliveryZoneCommandResponseSchema, DeliveryZoneNameTakenResponseSchema],
      (tx) =>
        updateDeliveryZone(
          tx,
          { ...body, zone_id: zoneId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/delivery-zones/:id/archive', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(EmptyCommandBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const zoneId = ZoneIdSchema.safeParse(request.params.id);
    if (!zoneId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [DeliveryZoneCommandResponseSchema], (tx) =>
      archiveDeliveryZone(
        tx,
        { zone_id: zoneId.data, role: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post('/pickup-time', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetPickupTimeBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [DeliveryZoneCommandResponseSchema], (tx) =>
      setPickupTime(tx, { ...body, role: auth.role, actor: actorOf(auth) }),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
