import type { FastifyPluginAsync } from 'fastify';
import { findRememberedCustomerByPhone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { CustomerSearchBodySchema, CustomerSearchResponseSchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody } from '../http-result.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { authOf, deviceThrottleKey } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

export interface CustomerRoutesOptions {
  readonly deps: ApiDeps;
  // Eigene Instanz neben der Suche der Seite „Heute": wer dort tippt, nimmt der Uebernahme kein Budget, und der
  // Kundenstamm bekommt eine engere Bremse als die Tagesseite.
  readonly searchThrottle: KeyedThrottle;
}

// Gemerkter Kunde bei der Uebernahme (ADR 0066 Abschnitt 3a; ADR 0038). Annahme und Inhaber duerfen suchen; beide
// Rollen haben das Rufnummern-Recht, eine Rollenpruefung braucht es darum erst mit weiteren Rollen. Die Rufnummer
// steht nur im Body, ein Query-Parameter wird nicht gelesen; ohne Body-Feld ist es 400 mit Feldpfad und Code. Die
// Antwort traegt Name und Adresse (bewusste Abweichung von ADR 0038 Punkt 4, begruendet in ADR 0066). Geloggt wird
// nur, was der Request-Logger ohnehin schreibt — weder Body noch Treffer noch Trefferzahl.
//
// Gedrosselt je Geraet, je Tenant und global (ADR 0036): ohne Bremse liesse sich der Kundenstamm Nummer fuer Nummer
// abfragen. Gezaehlt wird vor der Body-Pruefung, damit auch ungueltige Versuche Budget kosten.
export const customerRoutes: FastifyPluginAsync<CustomerRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  const throttleSearch = throttlePreHandler(
    opts.searchThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.customer_search',
  );

  app.post('/customers/search', { preHandler: throttleSearch }, async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CustomerSearchBodySchema, request.body, reply);
    if (body === undefined) return reply;
    const result = await withTenant(auth.tenantId, (tx) =>
      findRememberedCustomerByPhone(tx, body.phone),
    );
    const checked = CustomerSearchResponseSchema.safeParse(result);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_response', auth.tenantId, checked.error);
      throw new Error('POST /customers/search: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
