import type { FastifyPluginAsync } from 'fastify';
import {
  listDeliveryPlaces,
  suggestDeliveryStreets,
  type PlaceIssue,
  type PlaceNote,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  DeliveryPlacesResponseSchema,
  StreetSearchBodySchema,
  StreetSearchResponseSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody } from '../http-result.js';
import { createTenantNotes, logInvalidResponse } from '../maintenance-notes.js';
import { authOf, deviceThrottleKey, operatorMay } from '../plugins/auth.js';
import { throttlePreHandler, type KeyedThrottle } from '../throttle.js';

// Lesewege der Annahme fuer die Lieferadresse: die Orte des eigenen Liefergebiets (je Lieferzone einer, ADR 0053)
// und Strassenvorschlaege. Tenant kommt nur aus der Sitzung; Annahme und Inhaber lesen gleich. Ein Ort ist
// nur Hilfe fuer die Oberflaeche: Anlegen und Vorschau bestimmen die Zone weiter ueber PLZ und Ortsteil.

export interface DeliveryRoutesOptions {
  readonly deps: ApiDeps;
  // Drossel der Strassensuche, eigene Instanz neben Rufnummern- und Artikelsuche (ADR 0036 D2).
  readonly searchThrottle: KeyedThrottle;
  // Drossel der Stammdaten, eine Instanz mit der Karte geteilt (ADR 0061 Punkt 8, Q52).
  readonly masterDataThrottle: KeyedThrottle;
  // Wie viele Pflege-Hinweise sich die Route je Tenant merkt (einmal loggen).
  readonly notesPerTenant: number;
}

export const deliveryRoutes: FastifyPluginAsync<DeliveryRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);
  const noteFor = createTenantNotes(opts.notesPerTenant);
  // Nach der Sitzungspruefung (der Schluessel kommt aus der Sitzung) und vor dem Lesen der Orte.
  const throttleMasterData = throttlePreHandler(
    opts.masterDataThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.master_data',
  );

  // Eine mehrdeutige oder kaputt gepflegte Zone faellt einzeln heraus (`incomplete`, nur ID und Grund) und
  // steht einmal je Tenant und Grund als Warnung im Log — mit Feldpfaden, nie mit Werten. Die Feldpfade
  // gehoeren zum Grund: ein neuer Fehler an derselben Zone wird wieder gemeldet.
  app.get('/delivery-places', { preHandler: throttleMasterData }, async (request, reply) => {
    const auth = authOf(request);
    const notes: { readonly entry: PlaceNote; readonly issues: readonly PlaceIssue[] }[] = [];
    const result = await withTenant(auth.tenantId, (tx) =>
      listDeliveryPlaces(tx, { onInvalid: (entry, issues) => notes.push({ entry, issues }) }),
    );
    const warnOnce = (
      entry: { readonly zone_id: string; readonly problem: string },
      issues: readonly PlaceIssue[] | undefined,
      message: string,
    ): void => {
      const paths = (issues ?? []).map((i) => `${i.path}:${i.code}`).join(',');
      const key = `${entry.zone_id}:${entry.problem}:${paths}`;
      const decision = noteFor(auth.tenantId, key);
      if (decision === 'suppress_first') {
        request.log.warn(
          { tenant_id: auth.tenantId, limit: opts.notesPerTenant },
          'delivery places: further maintenance notes suppressed',
        );
      }
      if (decision !== 'log') return;
      request.log.warn(
        {
          tenant_id: auth.tenantId,
          zone_id: entry.zone_id,
          problem: entry.problem,
          ...(issues === undefined ? {} : { issues }),
        },
        message,
      );
    };
    for (const entry of result.incomplete) {
      const issues = notes.find(
        (n) => n.entry.zone_id === entry.zone_id && n.entry.problem === entry.problem,
      )?.issues;
      warnOnce(entry, issues, 'delivery places: zone skipped');
    }
    const checked = DeliveryPlacesResponseSchema.safeParse(result);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_delivery_response', auth.tenantId, checked.error);
      throw new Error('GET /delivery-places: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Gedrosselt je Geraet, je Tenant und global; gezaehlt wird vor der Body-Pruefung, damit auch Bodies,
  // die das Schema verletzen, Budget kosten. Die Geraete-ID lebt nur im Speicher der Drossel.
  const throttleSearch = throttlePreHandler(
    opts.searchThrottle,
    deviceThrottleKey,
    opts.deps.now,
    'throttle.street_search',
  );

  // Der Praefix ist Teil einer Kundenadresse: nur im Body (ADR 0038); ein Query-Parameter wird nicht
  // gelesen. Kuerzer als zwei Zeichen → leere Liste.
  app.post(
    '/streets/search',
    { ...operatorMay('orders'), preHandler: throttleSearch },
    async (request, reply) => {
      const auth = authOf(request);
      const body = await parseBody(StreetSearchBodySchema, request.body, reply);
      if (body === undefined) return reply;
      const skipped: (readonly PlaceIssue[])[] = [];
      const suggestions = await withTenant(auth.tenantId, (tx) =>
        suggestDeliveryStreets(tx, body.prefix, { onInvalid: (issues) => skipped.push(issues) }),
      );
      // Ein verworfener Vorschlag hat keine eigene ID in der Antwort; entprellt wird ueber die Art des
      // Fehlers (Feldpfade und Codes), je Tenant einmal. Keine Werte, kein Praefix.
      for (const issues of skipped) {
        const key = `street:${issues.map((i) => `${i.path}:${i.code}`).join(',')}`;
        const decision = noteFor(auth.tenantId, key);
        if (decision === 'suppress_first') {
          request.log.warn(
            { tenant_id: auth.tenantId, limit: opts.notesPerTenant },
            'streets: further maintenance notes suppressed',
          );
        }
        if (decision === 'log') {
          request.log.warn({ tenant_id: auth.tenantId, issues }, 'streets: suggestion skipped');
        }
      }
      const checked = StreetSearchResponseSchema.safeParse({ suggestions });
      if (!checked.success) {
        logInvalidResponse(request, 'invalid_street_response', auth.tenantId, checked.error);
        throw new Error('POST /streets/search: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    },
  );
};
