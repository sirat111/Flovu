import type { FastifyPluginAsync } from 'fastify';
import { eraseCustomerData, readCustomerData } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  CustomerDataLookupBodySchema,
  CustomerDataReportSchema,
  EraseCustomerDataBodySchema,
  EraseCustomerDataResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { checkReply, parseBody } from '../http-result.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { actorOf, authOf, deviceThrottleKey, requireOwner } from '../plugins/auth.js';
import { retryErasure } from '../retry-erasure.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

export interface PrivacyRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene, strenge Instanz fuer Auskunft und Loeschung zusammen (ADR 0066 Abschnitt 9): Ueber alle Zeitraeume liesse
  // sich der Kundenbestand sonst Nummer fuer Nummer abfragen.
  readonly throttle: KeyedThrottle;
}

const RETRY_AFTER_SECONDS = 2;

// Auskunft und Loeschung (Art. 15 und 17 DSGVO; ADR 0066 Abschnitte 3b, 4, 5 und 9). Nur der Inhaber, noch vor der
// Drossel und dem Body. Rufnummer und Bestellnummer stehen nur im Body (ADR 0038), ein Query-Parameter wird nicht
// gelesen. Die Auskunft traegt die Kundendaten, weil sie an den Verantwortlichen geht; sie wird nie geloggt, auch keine
// Trefferzahl. Geloescht wird nur ueber die eine Kern-Funktion: `not_found` (auch fremd, kein Orakel) ist 404,
// `order_open` 409; kam der Betrieb zweimal dazwischen, 503 — in allen drei Faellen ist nichts geloescht. Den Bestaetigungsschritt fuehrt die Oberflaeche.
export const privacyRoutes: FastifyPluginAsync<PrivacyRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  app.addHook('preHandler', requireOwner);
  // Gezaehlt wird vor der Body-Pruefung, damit auch ungueltige Versuche Budget kosten.
  app.addHook(
    'preHandler',
    throttlePreHandler(opts.throttle, deviceThrottleKey, opts.deps.now, 'throttle.privacy'),
  );

  app.post('/privacy/search', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CustomerDataLookupBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const report = await withTenant(auth.tenantId, (tx) => readCustomerData(tx, body));
    const checked = CustomerDataReportSchema.safeParse(report);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_privacy_response', auth.tenantId, checked.error);
      throw new Error('POST /privacy/search: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  app.post('/privacy/erase', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(EraseCustomerDataBodySchema, request.body, reply);
    if (body === undefined) return reply;
    // In der Transaktion geprueft: Verletzt die Antwort ihr Schema, ist nichts geloescht.
    const checked = await retryErasure(() =>
      withTenant(auth.tenantId, async (tx) => {
        const result = await eraseCustomerData(tx, { ...body, actor: actorOf(auth) }, opts.deps);
        return result.ok
          ? { ok: true as const, data: checkReply(EraseCustomerDataResponseSchema, result) }
          : result;
      }),
    );
    if (checked === undefined) {
      request.log.warn(
        { event: 'privacy.erase_busy', tenant_id: auth.tenantId },
        'erasure was overtaken twice, nothing erased',
      );
      return reply.code(503).header('Retry-After', RETRY_AFTER_SECONDS).send({ error: 'busy' });
    }
    if (!checked.ok) {
      switch (checked.error) {
        case 'not_found':
          return reply.code(404).send({ error: 'not_found' });
        case 'order_open':
          return reply.code(409).send({ error: 'order_open' });
        case 'invalid_input':
          // Der Body ist schon geprueft; ein Akteur aus der Sitzung, der nicht passt, ist ein Programmierfehler.
          throw new Error('POST /privacy/erase: Kern lehnt eine gepruefte Eingabe ab');
      }
    }
    return reply.code(200).send(checked.data);
  });
};
