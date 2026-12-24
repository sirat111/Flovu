import type { FastifyPluginAsync } from 'fastify';
import { ConcurrentKeyUseError, isReprintRequested, requestReprint } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import { hasActivePrinter, isCopyHeld } from '@fluvo/module-printing';
import {
  OrderIdSchema,
  RequestReprintBodySchema,
  type RequestReprintBody,
  type RequestReprintRefusal,
  type RequestReprintRequested,
  type RequestReprintResult,
  RequestReprintResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkOutcome, parseBody, sendOutcome, type CheckedOutcome } from '../http-result.js';
import {
  actorOf,
  authOf,
  deviceThrottleKey,
  operatorMay,
  type RequestAuth,
} from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Nachdruck eines Exemplars (FA-06 4d). Annahme und Inhaber duerfen beide, wie beim Aendern und bei der Notiz; Restaurant
// und Akteur kommen nur aus der Sitzung, der Body ist strict. Die Route legt keinen Druckauftrag an: Der Kern-Befehl
// protokolliert den Wunsch als `order.reprinted`, den Auftrag legt das Druck-Modul ueber den Verteiler an (Regel 2,
// ADR 0056). Vorher sagt die Route, was dort sonst still entfiele: kein aktiver Drucker, oder fuer das Exemplar ist schon
// ein Auftrag offen. Eine ungueltige ID antwortet immer 404, eine fremde oder unbekannte nur mit aktivem Drucker: Die
// Drucker-Pruefung kommt vor dem Nachschlagen der Bestellung, ohne aktiven Drucker antworten beide gleich `no_printer`.

export interface OrderReprintRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene Instanz neben „Ändern“ und „Notiz“: ein Geraet, das eine Route ausschoepft, bremst die anderen nicht.
  readonly throttle: KeyedThrottle;
}

type ReprintOutcome =
  | RequestReprintResult
  | {
      readonly ok: false;
      readonly error: Extract<RequestReprintRefusal, 'no_printer' | 'reprint_copy_busy'>;
    };

const REQUESTED: RequestReprintRequested = { ok: true, requested: true };

// Derselbe Schluessel lief im selben Augenblick in einer zweiten Anfrage: Der Kern hat zurueckgerollt. Wiederholbar wie
// bei der Angebotspflege, statt 500; die Wiederholung bekommt die Antwort des ersten Tipps. Ein gutartiger Zufall,
// darum ohne Fehler-Log und ohne Meldung.
const IN_PROGRESS: {
  readonly ok: false;
  readonly error: Extract<RequestReprintRefusal, 'request_in_progress'>;
} = { ok: false, error: 'request_in_progress' };
const RETRY_AFTER_SECONDS = '1';

// Alles in der einen Transaktion des Aufrufers. Eine Wiederholung desselben Tipps geht direkt an den Kern-Befehl: Nach
// dem ersten Tipp ist der eigene Auftrag offen (oder der Drucker inzwischen widerrufen), die Wiederholung soll trotzdem
// dieselbe Antwort bekommen; ob der Schluessel zum selben Exemplar gehoert, entscheidet der Befehl. Die Vorab-Pruefungen
// schreiben nichts, eine Ablehnung dort hinterlaesst also kein Ereignis.
async function reprintInTenant(
  tx: Tx,
  auth: RequestAuth,
  orderId: string,
  body: RequestReprintBody,
  deps: ApiDeps,
): Promise<ReprintOutcome> {
  const order = { tenantId: auth.tenantId, orderId };
  const repeated = await isReprintRequested(tx, { orderId, idempotencyKey: body.idempotency_key });
  if (!repeated) {
    if (!(await hasActivePrinter(tx, { tenantId: auth.tenantId }))) {
      return { ok: false, error: 'no_printer' };
    }
    if (await isCopyHeld(tx, { ...order, copyLabel: body.copy_label }, deps.now())) {
      return { ok: false, error: 'reprint_copy_busy' };
    }
  }
  return requestReprint(tx, { ...body, order_id: orderId, actor: actorOf(auth) }, deps);
}

export const orderReprintRoutes: FastifyPluginAsync<OrderReprintRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  // Gezaehlt wird vor der Body-Pruefung, damit auch ungueltige Versuche Budget kosten.
  const throttle = throttlePreHandler(
    opts.throttle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.reprint',
  );

  app.post<{ readonly Params: { readonly id: string } }>(
    '/orders/:id/reprint',
    { ...operatorMay('receipt'), preHandler: throttle },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(RequestReprintBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      let result: CheckedOutcome;
      try {
        result = await withTenant(auth.tenantId, async (tx) => {
          const outcome = await reprintInTenant(tx, auth, orderId.data, body, opts.deps);
          // Nur „angefordert“: Den Druckzustand kennt die Route nicht, und eine Wiederholung antwortet gleich.
          return checkOutcome(outcome.ok ? REQUESTED : outcome, RequestReprintResponseSchema);
        });
      } catch (error) {
        if (error instanceof ConcurrentKeyUseError) {
          return reply.code(409).header('Retry-After', RETRY_AFTER_SECONDS).send(IN_PROGRESS);
        }
        // Damit ein Serverfehler auffindbar bleibt: nur IDs. Der Fehler selbst geht an den Fehler-Handler.
        request.log.error(
          { event: 'request_reprint_failed', tenant_id: auth.tenantId, order_id: orderId.data },
          'request reprint: command failed',
        );
        throw error;
      }
      await sendOutcome(reply, result);
      return reply;
    },
  );
};
