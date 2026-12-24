import { readCallbackTickets, resolveCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  CallbackTicketListSchema,
  ResolveCallbackTicketBodySchema,
  ResolveCallbackTicketInputSchema,
  ResolveCallbackTicketResponseSchema,
} from '@fluvo/schemas';
import type { FastifyPluginAsync } from 'fastify';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody } from '../http-result.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { actorOf, authOf, deviceThrottleKey } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

export interface CallbackTicketRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Drossel wie die Lesewege der Uebersicht: Die Annahme fragt die Zettel im selben Takt ab.
  readonly throttle: KeyedThrottle;
}

interface TicketParams {
  readonly Params: { readonly id: string };
}

// Rueckruf-Zettel (ADR 0074): Annahme und Inhaber sehen und erledigen sie. Beide Rollen haben das Rufnummern-Recht, eine
// Rollenpruefung braucht es darum erst mit weiteren Rollen. Restaurant und Person nur aus der Sitzung. Nummer, Name und
// Adresse stehen in der Antwort, nie im Log. Fremd, unbekannt und ungueltig antworten gleich (kein Orakel).
export const callbackTicketRoutes: FastifyPluginAsync<CallbackTicketRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);

  const throttled = {
    preHandler: throttlePreHandler(
      opts.throttle,
      deviceThrottleKey,
      opts.deps.now,
      'throttle.order_read',
    ),
  };

  app.get('/callback-tickets', throttled, async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    const list = await withTenant(auth.tenantId, (tx) => readCallbackTickets(tx, now));
    const checked = CallbackTicketListSchema.safeParse(list);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_callback_response', auth.tenantId, checked.error);
      throw new Error('GET /callback-tickets: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Ungedrosselt wie das Quittieren: Ein Zettel muss sich auch dann erledigen lassen, wenn das Lesebudget verbraucht ist.
  app.post<TicketParams>('/callback-tickets/:id/resolve', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(ResolveCallbackTicketBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const ticketId = ResolveCallbackTicketInputSchema.shape.ticket_id.safeParse(request.params.id);
    if (!ticketId.success) return reply.code(404).send({ error: 'not_found' });
    // In der Transaktion geprueft: Verletzt die Antwort ihr Schema, bleibt der Zettel offen.
    const checked = await withTenant(auth.tenantId, async (tx) => {
      const result = await resolveCallbackTicket(
        tx,
        { ticket_id: ticketId.data, actor: actorOf(auth) },
        opts.deps,
      );
      return result.ok
        ? { ok: true as const, data: checkReply(ResolveCallbackTicketResponseSchema, result) }
        : result;
    });
    if (!checked.ok) {
      if (checked.error === 'not_found') return reply.code(404).send({ error: 'not_found' });
      // Kennung und Akteur kommen geprueft herein; eine Ablehnung ist ein Programmierfehler.
      throw new Error('POST /callback-tickets/:id/resolve: Kern lehnt eine gepruefte Eingabe ab');
    }
    return reply.code(200).send(checked.data);
  });
};
