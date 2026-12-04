import { withTenant } from '@fluvo/db';
import { readOrderPrintCopies, readPrintingStatus } from '@fluvo/module-printing';
import {
  OrderIdSchema,
  OrderPrintCopiesResponseSchema,
  PrintingStatusResponseSchema,
} from '@fluvo/schemas';
import type { FastifyPluginAsync } from 'fastify';
import type { ApiDeps } from '../deps.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { authOf, deviceThrottleKey } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Druckzustand fuer Annahme und Inhaber: `GET /printing/status` (Drucker und wartende Bons) und
// `GET /orders/:id/print-copies` (Zustand je Exemplar einer Bestellung). Restaurant nur aus der Sitzung; eine
// ungueltige oder fremde Bestell-ID antwortet 404. Keine Personendaten in der Antwort (Regel 8).

export interface PrintingStatusRoutesOptions {
  readonly deps: ApiDeps;
  // Dieselbe Drossel wie die Lesewege der Uebersicht.
  readonly throttle: KeyedThrottle;
}

interface OrderParams {
  readonly Params: { readonly id: string };
}

export const printingStatusRoutes: FastifyPluginAsync<PrintingStatusRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  // Beide Wege werden laufend nachgefragt wie die Uebersicht und zaehlen in deren Budget: ein Geraet, das den Druck
  // beobachtet, liest nicht zusaetzlich zu seiner Uebersicht ohne Grenze. Gezaehlt wird vor jeder Datenbankarbeit.
  const throttled = {
    preHandler: throttlePreHandler(
      opts.throttle,
      deviceThrottleKey,
      opts.deps.now,
      'throttle.order_read',
    ),
  };

  app.get('/printing/status', throttled, async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    const status = await withTenant(auth.tenantId, (tx) =>
      readPrintingStatus(tx, auth.tenantId, now),
    );
    const checked = PrintingStatusResponseSchema.safeParse(status);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /printing/status: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Fremd, unbekannt und ungueltig antworten gleich (kein Orakel): RLS und die Bindung an das Restaurant machen fremd
  // zu unbekannt.
  app.get<OrderParams>('/orders/:id/print-copies', throttled, async (request, reply) => {
    const auth = authOf(request);
    const orderId = OrderIdSchema.safeParse(request.params.id);
    if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
    const now = opts.deps.now();
    const copies = await withTenant(auth.tenantId, (tx) =>
      readOrderPrintCopies(tx, auth.tenantId, orderId.data, now),
    );
    if (copies === null) return reply.code(404).send({ error: 'not_found' });
    const checked = OrderPrintCopiesResponseSchema.safeParse(copies);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('GET /orders/:id/print-copies: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
