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

// Inhaber-Verwaltungsrouten (AP-027, Plan B4/B5; ADR 0026 Teilentscheidung 5/6). Alle Routen liegen
// hinter `requireSession` UND dem Rollen-Gate `role === 'owner'` (sonst 403 VOR der Body-Pruefung und VOR
// jedem DB-Zugriff). `tenant`/`role_of_caller`/`actor` kommen AUSSCHLIESSLICH aus `request.auth`, nie aus
// dem Body; die Body-Schemas sind `.omit(...).strict()`-Projektionen ohne diese Felder und ohne die
// Pfad-ID (Q40: Fremdfeld → 400). Der Kern prueft die Rolle zusaetzlich selbst — das Gate hier erspart
// nur die Transaktion.
//  - `POST /users`                → createStaffUser,  201 `{ user_id }`.          Body `{ displayName, pin? }`
//    (immer `annahme`; ein `role` im Body ist ein Fremdfeld → 400 — Sirat 2026-10-13: ein Inhaber je Restaurant).
//  - `POST /users/:id/pin`        → setStaffPin,      200 `{ user_id }`.          Body `{ pin }`; Ziel `owner` → 403.
//  - `POST /users/:id/deactivate` → deactivateUser,   200 `{ user_id, changed }`; Ziel `owner` → 409 `last_owner`. Body `{}`.
//  - `POST /devices/:id/revoke`   → revokeDevice,     200 `{ device_id, changed }`. Body `{}`.
//  - `POST /devices` (B5)         → registerDevice,   201 `{ device_id, token }` (Klartext-Token nur hier).
//    Body `{ kind, label? }`; Tenant aus der Sitzung. Loest den Betreiber-Schluessel-Pfad (ADR 0025 P9) ab.
// Fremde/unbekannte Person bzw. Geraet (RLS: fremd == unbekannt) → 404. Ereignisse `staff.*`/`device.*`
// personenfrei mit `actor` aus der Sitzung.

export interface StaffAdminRoutesOptions {
  readonly deps: ApiDeps;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

// Rollen-Gate nach dem Sitzungs-Hook: nur `owner` erreicht die Handler.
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
