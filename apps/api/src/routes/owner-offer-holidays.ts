import type { FastifyInstance } from 'fastify';
import { addOfferHoliday, removeOfferHoliday } from '@fluvo/core';
import {
  AddOfferHolidayBodySchema,
  EmptyCommandBodySchema,
  RemoveOfferHolidayInputSchema,
  AddOfferHolidayResponseSchema,
  OfferHolidayRejectionResponseSchema,
  OfferCommandResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { actorOf, authOf } from '../plugins/auth.js';
import type { KeyedSend } from './owner-offer-keyed-send.js';

// Feiertage der Angebote (ADR 0065, Variante B): eintragen und entfernen, nur der Inhaber auf der Seite der Angebote.
// Die Routen haengen im Plugin der Angebote und erben dort Sitzung, Inhaber-Gate und Drossel. Tenant, Akteur und Rolle
// kommen nur aus der Sitzung; die strict Bodies kennen sie nicht. Fremdes und Unbekanntes ist 404, eine ungueltige ID
// antwortet genauso. Geloggt wird nie eine Bezeichnung.

interface IdParams {
  readonly Params: { readonly id: string };
}

const HolidayIdSchema = RemoveOfferHolidayInputSchema.shape.holiday_id;

export function registerOfferHolidayRoutes(
  app: FastifyInstance,
  deps: ApiDeps,
  sendKeyed: KeyedSend,
): void {
  app.post('/offer-holidays', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(AddOfferHolidayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    await sendKeyed(
      request,
      reply,
      auth.tenantId,
      () =>
        commandInTenant(
          auth.tenantId,
          [AddOfferHolidayResponseSchema, OfferHolidayRejectionResponseSchema],
          (tx) => addOfferHoliday(tx, { ...body, role: auth.role, actor: actorOf(auth) }, deps),
        ),
      201,
    );
    return reply;
  });

  app.post<IdParams>('/offer-holidays/:id/archive', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(EmptyCommandBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const holidayId = HolidayIdSchema.safeParse(request.params.id);
    if (!holidayId.success) return reply.code(404).send({ error: 'not_found' });
    const result = await commandInTenant(auth.tenantId, [OfferCommandResponseSchema], (tx) =>
      removeOfferHoliday(
        tx,
        { holiday_id: holidayId.data, role: auth.role, actor: actorOf(auth) },
        deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });
}
