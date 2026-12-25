import type { FastifyPluginAsync } from 'fastify';
import { readRestaurantHead, readSessionHead } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  OPERATOR_CUSTOMERS_PATH,
  type OperatorPermission,
  OperatorSessionInfoSchema,
  type SessionInfo,
  SessionInfoSchema,
} from '@fluvo/schemas';
import { checkReply } from '../http-result.js';
import type { ApiDeps } from '../deps.js';
import { logInvalidResponse } from '../maintenance-notes.js';
import { authOf } from '../plugins/auth.js';
import { clearStaffAccessMark } from '../staff-access/access-mark.js';
import { STAFF_ACCESS_ABSOLUTE_MS } from '../staff-access/session-store.js';

// „Wer ist angemeldet" fuer die laufende Sitzung (ADR 0025/0036). Hinter `requireSession`: Tenant und
// Person kommen aus der Sitzung, nie aus dem Request. `signed_in_at` ist der created_at der Sitzung,
// `server_time` und der Geschaeftstag stammen aus der hereingereichten Uhr.
//
// Der Betreiber im Betrieb eines Restaurants bekommt eine eigene Form ohne Person und ohne Konto (ADR 0075
// Punkt 2), dazu den Rueckweg zur Seite dieses Restaurants im Betreiber-Bereich und was er
// hier aendern darf (Nachtrag 2026-12-19); die Form der Personen-Sitzung bleibt
// Feld fuer Feld, wie sie war. Bringt eine Personen-Sitzung den Merker
// des Zugriffs mit, ist er liegen geblieben und geht mit dieser Antwort weg; sonst hielte sich die App der Person fuer
// einen Zugriff des Betreibers.

export interface SessionRoutesOptions {
  readonly deps: ApiDeps;
  // Herkunft des Betreiber-Bereichs, nur wenn der Zugriff an ist. Daraus, dem festen Pfad der Kundenseite und dem
  // Restaurant der Sitzung entsteht der Rueckweg des Betreibers (`operator_return_url`).
  readonly operatorOrigin?: string;
  // Was die Routen der App dem Betreiber freischalten (`collectOperatorPermissions`), nur wenn der Zugriff an ist.
  readonly operatorPermissions?: () => readonly OperatorPermission[];
}

export const sessionRoutes: FastifyPluginAsync<SessionRoutesOptions> = async (app, opts) => {
  app.addHook('preHandler', app.requireSession);

  app.get('/session', { config: { readableWithoutAccessName: true } }, async (request, reply) => {
    const auth = authOf(request);
    const now = opts.deps.now();
    if (auth.kind === 'operator') {
      const head = await withTenant(auth.tenantId, (tx) => readRestaurantHead(tx, now));
      const checked = OperatorSessionInfoSchema.safeParse({
        access: 'operator',
        tenant_id: auth.tenantId,
        role: auth.role,
        restaurant: head.restaurant,
        timezone: head.timezone,
        business_day: head.business_day,
        server_time: now.toISOString(),
        access_started_at: auth.signedInAt.toISOString(),
        access_ends_at: new Date(
          auth.signedInAt.getTime() + STAFF_ACCESS_ABSOLUTE_MS,
        ).toISOString(),
        // Das Restaurant kommt aus der Sitzung, nie aus der Anfrage.
        ...(opts.operatorOrigin === undefined
          ? {}
          : {
              operator_return_url: `${opts.operatorOrigin}${OPERATOR_CUSTOMERS_PATH}/${auth.tenantId}`,
            }),
        permissions: [...(opts.operatorPermissions?.() ?? [])],
      });
      if (!checked.success) {
        logInvalidResponse(request, 'invalid_session_response', auth.tenantId, checked.error);
        throw new Error('GET /session: Antwort entspricht nicht dem Lese-Schema');
      }
      return reply.code(200).send(checked.data);
    }
    const head = await withTenant(auth.tenantId, (tx) => readSessionHead(tx, auth.userId, now));
    const body: SessionInfo = {
      tenant_id: auth.tenantId,
      user: head.user,
      signed_in_at: auth.signedInAt.toISOString(),
      restaurant: head.restaurant,
      timezone: head.timezone,
      business_day: head.business_day,
      server_time: now.toISOString(),
    };
    clearStaffAccessMark(request, reply);
    return reply.code(200).send(checkReply(SessionInfoSchema, body));
  });
};
