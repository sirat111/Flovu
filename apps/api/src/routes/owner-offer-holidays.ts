import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { addOfferHoliday, removeOfferHoliday } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  AddOfferHolidayBodySchema,
  EmptyCommandBodySchema,
  RemoveOfferHolidayInputSchema,
  type AddOfferHolidayResponse,
  type OfferCommandResponse,
  type OfferHolidayRejectionResponse,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf } from '../plugins/auth.js';

// Feiertage der Angebote (ADR 0065, Variante B): eintragen und entfernen, nur der Inhaber auf der Seite der Angebote.
// Die Routen haengen im Plugin der Angebote und erben dort Sitzung, Inhaber-Gate und Drossel. Tenant, Akteur und Rolle
// kommen nur aus der Sitzung; die strict Bodies kennen sie nicht. Fremdes und Unbekanntes ist 404, eine ungueltige ID
// antwortet genauso. Geloggt wird nie eine Bezeichnung.

// Was die Befehle ergeben duerfen, abgeleitet aus den Antwort-Schemas wie bei den Angeboten.
export type OfferHolidayOutcome =
  | AddOfferHolidayResponse
  | OfferCommandResponse
  | OfferHolidayRejectionResponse
  | { readonly ok: false; readonly error: 'forbidden' | 'invalid_input' | 'not_found' };

// Ein Befehl mit Idempotenz-Schluessel; derselbe Sender wie bei den Angeboten (gleichzeitig benutzter Schluessel → 409
// `request_in_progress`).
export type KeyedOfferHolidaySend = (
  request: FastifyRequest,
  reply: FastifyReply,
  tenantId: string,
  run: () => Promise<OfferHolidayOutcome>,
  okStatus?: 200 | 201,
) => Promise<void>;

interface IdParams {
  readonly Params: { readonly id: string };
}

const HolidayIdSchema = RemoveOfferHolidayInputSchema.shape.holiday_id;

export function registerOfferHolidayRoutes(
  app: FastifyInstance,
  deps: ApiDeps,
  sendKeyed: KeyedOfferHolidaySend,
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
        withTenant(auth.tenantId, (tx) =>
          addOfferHoliday(tx, { ...body, role: auth.role, actor: actorOf(auth) }, deps),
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
    const result: OfferHolidayOutcome = await withTenant(auth.tenantId, (tx) =>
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
