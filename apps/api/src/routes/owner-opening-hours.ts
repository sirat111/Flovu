import type { FastifyPluginAsync } from 'fastify';
import { addClosure, readOpeningHours, removeClosure, setOpeningDay } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AddClosureBodySchema,
  fieldIssuesOf,
  OpeningHoursResponseSchema,
  RemoveClosureBodySchema,
  RemoveClosureInputSchema,
  SetOpeningDayBodySchema,
  AddClosureResponseSchema,
  ClosureOverlapResponseSchema,
  InvalidWindowsResponseSchema,
  OpeningCommandResponseSchema,
  PreordersAffectedResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf, deviceThrottleKey, operatorMay, requireOwner } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

const OPERATOR_MAY = operatorMay('opening_hours');

// Oeffnungszeiten und datierte Ausnahmen im Inhaberbereich (FA-18, Q47). Tenant, Akteur und Rolle kommen nur aus der
// Sitzung; die strict Bodies kennen diese Felder nicht, ein mitgeschicktes ist 400. Das Gate laesst nur den Inhaber
// durch, noch vor dem Body. Fremdes ist per RLS unsichtbar → 404, eine ungueltige ID oder ein unbekannter Wochentag
// antwortet genauso. Trifft eine Aenderung Vorbestellungen, antwortet der Kern mit der Liste (409); die Antwort traegt
// Namen wie die Bestellliste und wird nie geloggt.

export interface OwnerOpeningHoursRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Pflege des Inhabers: ein Budget je Geraet fuer alles Pflegen.
  readonly throttle: KeyedThrottle;
}

interface WeekdayParams {
  readonly Params: { readonly weekday: string };
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const ClosureIdSchema = RemoveClosureInputSchema.shape.closure_id;
const WEEKDAY_PARAM = /^[0-6]$/;

export const ownerOpeningHoursRoutes: FastifyPluginAsync<OwnerOpeningHoursRoutesOptions> = async (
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
      'throttle.owner_opening_hours',
    ),
  );

  app.get('/opening-hours', async (request, reply) => {
    const auth = authOf(request);
    const result = await withTenant(auth.tenantId, (tx) => readOpeningHours(tx, opts.deps.now()));
    const checked = OpeningHoursResponseSchema.safeParse(result);
    if (!checked.success) {
      request.log.error(
        { tenant_id: auth.tenantId, issues: fieldIssuesOf(checked.error) },
        'opening hours: response does not match the schema',
      );
      throw new Error('GET /opening-hours: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post<WeekdayParams>('/opening-hours/:weekday', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetOpeningDayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (!WEEKDAY_PARAM.test(request.params.weekday)) {
      return reply.code(404).send({ error: 'not_found' });
    }
    const weekday = Number(request.params.weekday);
    const result = await commandInTenant(
      auth.tenantId,
      [OpeningCommandResponseSchema, PreordersAffectedResponseSchema, InvalidWindowsResponseSchema],
      (tx) =>
        setOpeningDay(tx, { ...body, weekday, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post('/closures', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AddClosureBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(
      auth.tenantId,
      [
        AddClosureResponseSchema,
        ClosureOverlapResponseSchema,
        PreordersAffectedResponseSchema,
        InvalidWindowsResponseSchema,
      ],
      (tx) => addClosure(tx, { ...body, role: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/closures/:id/remove', OPERATOR_MAY, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RemoveClosureBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const closureId = ClosureIdSchema.safeParse(request.params.id);
    if (!closureId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(
      auth.tenantId,
      [OpeningCommandResponseSchema, PreordersAffectedResponseSchema],
      (tx) =>
        removeClosure(
          tx,
          { ...body, closure_id: closureId.data, role: auth.role, actor: actorOf(auth) },
          opts.deps,
        ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
