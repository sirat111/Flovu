import type { FastifyPluginAsync } from 'fastify';
import { beginShift, settleShift } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { BeginShiftBodySchema, SettleShiftBodySchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Schicht-Routen hinter der Sitzung (AP-026, Plan B5).
//  - `POST /shifts`            → beginShift  (201; user_id/device_id/actor aus der Sitzung; Body leer-strict)
//  - `POST /shifts/:id/settle` → settleShift (reported_by/actor aus der Sitzung; shift_id im Pfad)

export interface ShiftRoutesOptions {
  readonly deps: ApiDeps;
}

interface ShiftParams {
  readonly Params: { readonly id: string };
}

export const shiftRoutes: FastifyPluginAsync<ShiftRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  app.post('/shifts', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(BeginShiftBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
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
    const auth = authOf(request);
    const body = await parseBody(SettleShiftBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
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
