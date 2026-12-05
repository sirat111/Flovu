import type { FastifyPluginAsync } from 'fastify';
import { ConcurrentKeyUseError, isChangedBonRequested, requestChangedBon } from '@fluvo/core';
import { withTenant, type Tx } from '@fluvo/db';
import { hasActivePrinter, readChangedBonReadiness } from '@fluvo/module-printing';
import {
  OrderIdSchema,
  RequestChangedBonBodySchema,
  type RequestChangedBonBody,
  type RequestChangedBonRefusal,
  type RequestChangedBonRequested,
  type RequestChangedBonResult,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { actorOf, authOf, deviceThrottleKey, type RequestAuth } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Geänderter Bon auf Wunsch des Personals (FA-06 4e, FA-11: nach einer Änderung nur angeboten, nie von selbst).
// Annahme und Inhaber dürfen beide, wie beim Nachdruck; Restaurant und Akteur kommen nur aus der Sitzung, der Body ist
// strict. Die Route legt keinen Auftrag an: Der Kern-Befehl protokolliert den Wunsch als `order.changed_bon_requested`,
// die Aufträge legt das Druck-Modul über den Verteiler an (Regel 2, ADR 0056). Vorher sagt die Route, was dort sonst
// still entfiele oder doppelt käme: kein aktiver Drucker, ein Bon der Bestellung gerade abgeholt, noch nichts auf
// Papier (ein wartender Bon druckt ohnehin die neue Fassung, sonst gibt es keinen). Eine fremde oder unbekannte
// Bestellung geht an den Kern und antwortet 404 wie eine ungültige ID; ohne aktiven Drucker antworten beide gleich
// `no_printer`.

export interface OrderChangedBonRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene Instanz neben „Ändern“, „Notiz“ und „Nachdruck“: ein Gerät, das eine Route ausschöpft, bremst die anderen
  // nicht.
  readonly throttle: KeyedThrottle;
}

type ChangedBonOutcome =
  | RequestChangedBonResult
  | {
      readonly ok: false;
      readonly error: Extract<
        RequestChangedBonRefusal,
        'no_printer' | 'changed_bon_copy_busy' | 'bon_waiting' | 'nothing_printed'
      >;
    };

const REQUESTED: RequestChangedBonRequested = { ok: true, requested: true };
// Derselbe Schlüssel lief im selben Augenblick in einer zweiten Anfrage; wiederholbar wie beim Nachdruck.
const IN_PROGRESS: {
  readonly ok: false;
  readonly error: Extract<RequestChangedBonRefusal, 'request_in_progress'>;
} = { ok: false, error: 'request_in_progress' };
const RETRY_AFTER_SECONDS = '1';

// Alles in der einen Transaktion des Aufrufers. Eine Wiederholung desselben Tipps geht direkt an den Kern-Befehl: Nach
// dem ersten Tipp sind die eigenen Aufträge offen oder abgeholt, die Wiederholung soll trotzdem dieselbe Antwort
// bekommen. Die Vorab-Prüfungen schreiben nichts.
async function changedBonInTenant(
  tx: Tx,
  auth: RequestAuth,
  orderId: string,
  body: RequestChangedBonBody,
  deps: ApiDeps,
): Promise<ChangedBonOutcome> {
  const repeated = await isChangedBonRequested(tx, {
    orderId,
    idempotencyKey: body.idempotency_key,
  });
  if (!repeated) {
    if (!(await hasActivePrinter(tx, { tenantId: auth.tenantId }))) {
      return { ok: false, error: 'no_printer' };
    }
    const readiness = await readChangedBonReadiness(
      tx,
      { tenantId: auth.tenantId, orderId },
      deps.now(),
    );
    if (readiness === 'busy') return { ok: false, error: 'changed_bon_copy_busy' };
    if (readiness === 'waiting') return { ok: false, error: 'bon_waiting' };
    if (readiness === 'nothing_printed') return { ok: false, error: 'nothing_printed' };
  }
  return requestChangedBon(tx, { ...body, order_id: orderId, actor: actorOf(auth) }, deps);
}

export const orderChangedBonRoutes: FastifyPluginAsync<OrderChangedBonRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  // Gezählt wird vor der Body-Prüfung, damit auch ungültige Versuche Budget kosten.
  const throttle = throttlePreHandler(
    opts.throttle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.changed_bon',
  );

  app.post<{ readonly Params: { readonly id: string } }>(
    '/orders/:id/changed-bon',
    { preHandler: throttle },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(RequestChangedBonBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const orderId = OrderIdSchema.safeParse(request.params.id);
      if (!orderId.success) return reply.code(404).send({ error: 'not_found' });
      let result: ChangedBonOutcome;
      try {
        result = await withTenant(auth.tenantId, (tx) =>
          changedBonInTenant(tx, auth, orderId.data, body, opts.deps),
        );
      } catch (error) {
        if (error instanceof ConcurrentKeyUseError) {
          return reply.code(409).header('Retry-After', RETRY_AFTER_SECONDS).send(IN_PROGRESS);
        }
        // Damit ein Serverfehler auffindbar bleibt: nur IDs. Der Fehler selbst geht an den Fehler-Handler.
        request.log.error(
          { event: 'request_changed_bon_failed', tenant_id: auth.tenantId, order_id: orderId.data },
          'request changed bon: command failed',
        );
        throw error;
      }
      // Nur „angefordert“; eine Wiederholung antwortet gleich.
      if (result.ok) return reply.code(200).send(REQUESTED);
      await sendOutcome(reply, result);
      return reply;
    },
  );
};
