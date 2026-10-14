import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify';
import {
  createStaffUser,
  deactivateUser,
  registerDevice,
  revokeDevice,
  setStaffPin,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  CreateStaffUserBodySchema,
  DeactivateUserBodySchema,
  RegisterDeviceBodySchema,
  RevokeDeviceBodySchema,
  SetStaffPinBodySchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Inhaber-Verwaltung (ADR 0026). Tenant, Rolle und Akteur kommen nur aus der Sitzung; die strict
// Body-Schemas kennen diese Felder nicht, ein `role` im Body ist also ein Fremdfeld (400) — so laesst
// sich kein zweiter Inhaber anlegen. Der Kern prueft die Rolle selbst; das Gate hier erspart nur die
// Transaktion. Fremde Personen und Geraete sind per RLS unsichtbar → 404.

export interface StaffAdminRoutesOptions {
  readonly deps: ApiDeps;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

// Vor der Body-Pruefung, damit Nicht-Inhaber nichts ueber die Body-Form erfahren.
const requireOwner: preHandlerAsyncHookHandler = async (request, reply) => {
  if (authOf(request).role !== 'owner') {
    await reply.code(403).send({ error: 'forbidden' });
  }
};

export const staffAdminRoutes: FastifyPluginAsync<StaffAdminRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);

  app.post('/users', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateStaffUserBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      createStaffUser(tx, { ...body, role_of_caller: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/users/:id/pin', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetStaffPinBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      setStaffPin(
        tx,
        { ...body, userId: request.params.id, role_of_caller: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/users/:id/deactivate', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(DeactivateUserBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      deactivateUser(
        tx,
        { ...body, userId: request.params.id, role_of_caller: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post<IdParams>('/devices/:id/revoke', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RevokeDeviceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      revokeDevice(
        tx,
        { ...body, deviceId: request.params.id, role_of_caller: auth.role, actor: actorOf(auth) },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  app.post('/devices', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(RegisterDeviceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await registerDevice(
      { tenantId: auth.tenantId, kind: body.kind, label: body.label, actor: actorOf(auth) },
      opts.deps,
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });
};
