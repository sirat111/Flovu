import type { FastifyPluginAsync } from 'fastify';
import { closeBusinessDay, readDaySummary } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { CloseBusinessDayBodySchema, DaySummaryResponseSchema } from '@fluvo/schemas';
import type { ApiDeps } from '../deps.js';
import { parseBody, sendOutcome } from '../http-result.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { actorOf, authOf, requireOwner } from '../plugins/auth.js';

// Abschliessen: Der Kern prueft die Rolle selbst; die Rollenpruefung hier erspart nur die Transaktion. Lesen: Das
// Gate `requireOwner` ist die Rollenpruefung, die Leseabfrage selbst kennt keine Rollen.

export interface BusinessDayRoutesOptions {
  readonly deps: ApiDeps;
}

export const businessDayRoutes: FastifyPluginAsync<BusinessDayRoutesOptions> = async (
  app,
  opts,
) => {
  app.addHook('preHandler', app.requireSession);

  app.post('/business-days/close', async (request, reply) => {
    const auth = authOf(request);
    const body = await parseBody(CloseBusinessDayBodySchema, request.body, reply);
    if (body === undefined) return reply;
    if (auth.role !== 'owner') return reply.code(403).send({ error: 'forbidden' });
    const result = await withTenant(auth.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        { ...body, role: auth.role, actor: actorOf(auth), closed_by: auth.userId },
        opts.deps,
      ),
    );
    await sendOutcome(reply, result);
    return reply;
  });

  // Tageszahlen und Oeffnungsstand fuer die Inhaber-Uebersicht (FA-16, ADR 0033): nur Anzahlen, kein Betrag.
  // Nur der Inhaber; Tenant aus der Sitzung. Die Antwort wird vor dem Senden gegen das Schema geprueft.
  app.get('/business-days/today', { preHandler: requireOwner }, async (request, reply) => {
    const auth = authOf(request);
    const summary = await withTenant(auth.tenantId, (tx) => readDaySummary(tx, opts.deps.now()));
    const checked = DaySummaryResponseSchema.safeParse(summary);
    if (!checked.success) {
      logInvalidResponse(request, 'invalid_day_summary_response', auth.tenantId, checked.error);
      throw new Error('GET /business-days/today: Antwort entspricht nicht dem Lese-Schema');
    }
    return reply.code(200).send(checked.data);
  });
};
