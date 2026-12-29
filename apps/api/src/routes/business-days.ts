import type { FastifyPluginAsync } from 'fastify';
import {
  closeBusinessDay,
  readBusinessDayClosing,
  readDaySummary,
  reopenBusinessDay,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  BusinessDayClosingQuerySchema,
  BusinessDayClosingResponseSchema,
  CloseBusinessDayBodySchema,
  DaySummaryResponseSchema,
  CloseBusinessDayResultSchema,
  ReopenBusinessDayBodySchema,
  ReopenBusinessDayResultSchema,
} from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { commandInTenant } from '../command-in-tenant.js';
import { unreadableSourceLogger } from '../incomplete-source-log.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { actorOf, authOf, requireOwner, requireStaff, staffAuthOf } from '../plugins/auth.js';
import { createSeenOnce } from '../seen-once.js';

// So viele Ursachen merkt sich der Prozess, bevor die älteste wieder als neu gilt.
const LOG_ONCE_MEMORY = 1000;

// Abschliessen und Wieder-Oeffnen: Der Kern prueft die Rolle selbst; die Rollenpruefung hier erspart nur die Transaktion. Lesen: Das
// Gate `requireOwner` ist die Rollenpruefung, die Leseabfrage selbst kennt keine Rollen.

export interface BusinessDayRoutesOptions {
  readonly deps: ApiDeps;
}

export const businessDayRoutes: FastifyPluginAsync<BusinessDayRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);
  // Je App-Instanz; die Schlüssel tragen den Tenant, damit sich Restaurants nie gegenseitig beeinflussen.
  const firstTime = createSeenOnce(LOG_ONCE_MEMORY);

  app.post('/business-days/close', { preHandler: [requireStaff] }, async (request, reply) => {
    const auth = staffAuthOf(request);
    const body = await parseBody(CloseBusinessDayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await commandInTenant(auth.tenantId, [CloseBusinessDayResultSchema], (tx) =>
      closeBusinessDay(
        tx,
        { ...body, role: auth.role, actor: actorOf(auth), closed_by: auth.userId },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Einen versehentlichen Abschluss wieder oeffnen (ADR 0082). Der Body nennt nur den Abschluss und den Grund; ob es der
  // laufende Tag ist, entscheidet der Kern.
  app.post('/business-days/reopen', { preHandler: [requireStaff] }, async (request, reply) => {
    const auth = staffAuthOf(request);
    const body = await parseBody(ReopenBusinessDayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await commandInTenant(auth.tenantId, [ReopenBusinessDayResultSchema], (tx) =>
      reopenBusinessDay(
        tx,
        { ...body, role: auth.role, actor: actorOf(auth), reopened_by: auth.userId },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Tageszahlen und Oeffnungsstand fuer die Inhaber-Uebersicht (FA-16): Anzahlen und Summe laut Bons, nur Anzeige
  // (ADR 0033). Nur der Inhaber; Tenant aus der Sitzung. Die Antwort wird vor dem Senden gegen das Schema geprueft.
  app.get('/business-days/today', { preHandler: requireOwner }, async (request, reply) => {
    const auth = authOf(request);
    const summary = await withTenant(auth.tenantId, (tx) =>
      readDaySummary(
        tx,
        opts.deps.now(),
        unreadableSourceLogger(request.log, firstTime, auth.tenantId),
      ),
    );
    const checked = DaySummaryResponseSchema.safeParse(summary);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_day_summary_response', auth.tenantId, checked.error);
      throw new Error('GET /business-days/today: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });

  // Seite Tagesabschluss (FA-16 Schritt b, ADR 0033): ohne `date` der laufende Geschäftstag, sonst ein Tag bis heute;
  // ein künftiger Tag ist 404. Nur der Inhaber, Tenant aus der Sitzung, kein Betrag je Bestellung. Das Datum steht
  // in der Query, es ist kein Personendatum. Die Antwort wird vor dem Senden gegen das Schema geprüft.
  app.get('/business-days/closing', { preHandler: requireOwner }, async (request, reply) => {
    const auth = authOf(request);
    const query = BusinessDayClosingQuerySchema.safeParse(request.query);
    if (!query.success) {
      return reply
        .code(400)
        .send({ error: 'invalid_input', issues: [{ path: 'date', code: 'invalid' }] });
    }
    const result = await withTenant(auth.tenantId, (tx) =>
      readBusinessDayClosing(
        tx,
        opts.deps.now(),
        query.data.date ?? null,
        unreadableSourceLogger(request.log, firstTime, auth.tenantId),
      ),
    );
    if (!result.ok) return reply.code(404).send({ error: 'not_found' });
    const checked = BusinessDayClosingResponseSchema.safeParse(result.closing);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_day_closing_response', auth.tenantId, checked.error);
      throw new Error('GET /business-days/closing: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
