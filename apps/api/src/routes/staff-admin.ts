import type { FastifyPluginAsync, preHandlerAsyncHookHandler } from 'fastify';
import {
  createStaffUser,
  deactivateUser,
  listStaffDevices,
  listStaffPeople,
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
  RegisterDeviceResultSchema,
  StaffDevicesResponseSchema,
  StaffPeopleResponseSchema,
  CreateStaffUserResultSchema,
  DeactivateUserResultSchema,
  RevokeDeviceResultSchema,
  SetStaffPinResultSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkOutcome, parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import {
  actorOf,
  authOf,
  deviceThrottleKey,
  requireOwner,
  requireStaff,
  staffAuthOf,
} from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Inhaber-Verwaltung (ADR 0026). Tenant, Rolle und Akteur kommen nur aus der Sitzung; die strict
// Body-Schemas kennen diese Felder nicht, ein `role` im Body ist also ein Fremdfeld (400) — so laesst
// sich kein zweiter Inhaber anlegen. Der Kern prueft die Rolle selbst; das Gate hier erspart nur die
// Transaktion. Fremde Personen und Geraete sind per RLS unsichtbar → 404.
//
// Lesen (`GET /users`, `GET /devices`): Das Gate ist die Rollenpruefung. Die Antwort traegt nie PIN, Hash oder
// Token und wird vor dem Senden gegen das strikte Lese-Schema geprueft; geloggt werden dann nur Feldpfade. Auch der
// Betreiber im Betrieb liest beide Listen wie der Inhaber; fuer ihn ist kein Geraet das eigene.
//
// Anlegen verlangt einen Idempotenz-Schluessel (Body-Schema). Alle Wege laufen hinter der Drossel der
// Inhaber-Pflege, je Geraet, je Tenant und global, gezaehlt erst nach dem Gate.

export interface StaffAdminRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Instanz wie die uebrige Inhaber-Pflege: ein Budget fuer alle Pflegewege des Inhabers.
  readonly throttle: KeyedThrottle;
}

interface IdParams {
  readonly Params: { readonly id: string };
}

const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD']);

// Personen anlegen, PINs setzen, deaktivieren, Geraete registrieren und sperren stehen auf der Sperrliste des
// Betreibers (ADR 0075 Punkt 3). Zusaetzlich zum Riegel „nur lesen“ des Sitzungs-Hooks, damit eine spaetere
// Freischaltung des Schreibens diese Wege nicht mitoeffnet.
const requireStaffToChange: preHandlerAsyncHookHandler = async function (request, reply) {
  if (READ_METHODS.has(request.method)) return;
  await requireStaff.call(this, request, reply);
};

export const staffAdminRoutes: FastifyPluginAsync<StaffAdminRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Vor der Drossel, damit die Abweisung kein Budget des Restaurants verbraucht.
  app.addHook('preHandler', requireStaffToChange);
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.staff_admin'),
  );

  app.get('/users', async (request, reply) => {
    const auth = authOf(request);
    const people = await withTenant(auth.tenantId, (tx) => listStaffPeople(tx));
    const checked = StaffPeopleResponseSchema.safeParse(people);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_staff_response', auth.tenantId, checked.error);
      throw new Error('GET /users: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.get('/devices', async (request, reply) => {
    const auth = authOf(request);
    const currentDeviceId = auth.kind === 'staff' ? auth.deviceId : null;
    const devices = await withTenant(auth.tenantId, (tx) => listStaffDevices(tx, currentDeviceId));
    const checked = StaffDevicesResponseSchema.safeParse(devices);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_staff_response', auth.tenantId, checked.error);
      throw new Error('GET /devices: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/users', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CreateStaffUserBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [CreateStaffUserResultSchema], (tx) =>
      createStaffUser(tx, { ...body, role_of_caller: auth.role, actor: actorOf(auth) }, opts.deps),
    );
    await sendOutcome(reply, result, 201);
    return reply;
  });

  app.post<IdParams>('/users/:id/pin', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(SetStaffPinBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [SetStaffPinResultSchema], (tx) =>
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
    const result = await commandInTenant(auth.tenantId, [DeactivateUserResultSchema], (tx) =>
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
    const auth = staffAuthOf(request);
    const body = await parseBody(RevokeDeviceBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await commandInTenant(auth.tenantId, [RevokeDeviceResultSchema], (tx) =>
      revokeDevice(
        tx,
        {
          ...body,
          deviceId: request.params.id,
          session_device_id: auth.deviceId,
          role_of_caller: auth.role,
          actor: actorOf(auth),
        },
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
      {
        tenantId: auth.tenantId,
        kind: body.kind,
        label: body.label,
        idempotency_key: body.idempotency_key,
        actor: actorOf(auth),
      },
      opts.deps,
    );
    await sendOutcome(reply, checkOutcome(result, RegisterDeviceResultSchema), 201);
    return reply;
  });
};
