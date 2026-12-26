import type { FastifyPluginAsync } from 'fastify';
import { beginShift, settleShift } from '@fluvo/core';
import {
  BeginShiftBodySchema,
  SettleShiftBodySchema,
  BeginShiftResultSchema,
  SettleShiftResultSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, requireStaff, staffAuthOf } from '../plugins/auth.js';

// STILLGELEGT (ADR 0033): fluvo kassiert vorerst nicht; diese Routen sind in api-routes.ts bewusst
// nicht registriert. Rueckkehr = in api-routes.ts wieder registrieren und die ruhenden HTTP-Tests
// (shifts-begin, shifts-settle) entsperren.

// Person, Geraet und Akteur kommen aus der Sitzung, nie aus dem Body.

export interface ShiftRoutesOptions {
  readonly deps: ApiDeps;
}

interface ShiftParams {
  readonly Params: { readonly id: string };
}

export const shiftRoutes: FastifyPluginAsync<ShiftRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireStaff);

  app.post('/shifts', async (request, reply) => {
    const auth = staffAuthOf(request);
    const body = await parseBody(BeginShiftBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [BeginShiftResultSchema], (tx) =>
      beginShift(
        tx,
        { user_id: auth.userId, device_id: auth.deviceId, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<ShiftParams>('/shifts/:id/settle', async (request, reply) => {
    const auth = staffAuthOf(request);
    const body = await parseBody(SettleShiftBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [SettleShiftResultSchema], (tx) =>
      settleShift(
        tx,
        { ...body, shift_id: request.params.id, reported_by: auth.userId, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
};
